const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const nodeSchedule = require("node-schedule");
const dbCon = require("../db");

const emailTemplates = require("../emailTemplates");

const ridesController = require("./ridesController");
const wallet = require("../wallet");
const locationsController = require("./geoLocationController");
const reviewsController = require("./reviewsController");
const accountsController = require("./accountsController");

const { inTransaction } = wallet;
const isDriverAssociatedWithRide = ridesController.isDriverAssociatedWithRide;

const transporter = nodemailer.createTransport({
  name: "mail.rideshare.mk",
  host: "mail.rideshare.mk",
  port: 465,
  secure: true,
  auth: {
    user: "donotreply@rideshare.mk",
    pass: process.env.EMAIL_PASSWORD,
  },
});

async function checkReservationOwnership(
  connection,
  reservationId,
  passengerId
) {
  const checkReservationQuery =
    "SELECT COUNT(*) AS count FROM reservations WHERE id = ? AND passenger_id = ?";
  const [result] = await connection.query(checkReservationQuery, [
    reservationId,
    passengerId,
  ]);
  return result[0].count > 0;
}

async function hasReservationDeparted(connection, reservationId) {
  const [rows] = await connection.query(
    "SELECT rides.date_time FROM reservations JOIN rides ON rides.id = reservations.ride_id WHERE reservations.id = ?",
    [reservationId]
  );
  return rows.length > 0 && ridesController.hasDeparted(rows[0]);
}

async function updateReservationStatus(connection, reservationId, status) {
  const updateReservationQuery =
    "UPDATE reservations SET status = ? WHERE id = ?";
  await connection.query(updateReservationQuery, [status, reservationId]);
}

// Returns false if the reservation is not open, for example after a complaint.
async function closeReservation(connection, reservationId) {
  const [rows] = await connection.query(
    "SELECT * FROM reservations WHERE id = ? AND status = 'R' FOR UPDATE",
    [reservationId]
  );
  if (rows.length === 0) return false;

  const ride = await ridesController.getRide(connection, rows[0].ride_id);
  if (!ride) throw new Error("Ride not found");
  await updateReservationStatus(connection, reservationId, "C");
  await wallet.payDriver(connection, ride, rows[0]);
  return true;
}

async function getPassengerBalance(connection, passengerId) {
  const checkBalanceQuery =
    "SELECT balance FROM passenger_accounts WHERE id = ?";
  const [passengerRows] = await connection.query(checkBalanceQuery, [
    passengerId,
  ]);
  return passengerRows.length > 0 ? passengerRows[0] : null;
}

// Every change to a ride's seats or proposals locks the ride row first, so
// concurrent requests run one after another. Call before any other query in the
// transaction, otherwise later reads use a snapshot from before the lock.
async function lockRide(connection, rideId) {
  await connection.query("SELECT id FROM rides WHERE id = ? FOR UPDATE", [
    rideId,
  ]);
  return await ridesController.getRide(connection, rideId);
}

// Emails go out after the commit, so a failed email must not fail the request.
async function sendEmail(userId, userType, subject, html) {
  try {
    const to = await accountsController.getUserEmail(userId, userType);
    await transporter.sendMail({
      from: "donotreply@rideshare.mk",
      to,
      subject,
      html,
    });
  } catch (error) {
    console.error("Error when sending email:", error.message);
  }
}

async function notifyProposalDeclined(proposal, ride) {
  await sendEmail(
    proposal.passenger_id,
    "passenger",
    "Одбиен предлог за патување",
    emailTemplates.proposalDeclinedEmail(ride)
  );
}

function scheduleClosing(reservationId, ride) {
  const oneDayLater = new Date(ride.date_time);
  oneDayLater.setDate(oneDayLater.getDate() + 1);
  nodeSchedule.scheduleJob(oneDayLater, () =>
    inTransaction((connection) =>
      closeReservation(connection, reservationId)
    ).catch((error) =>
      console.error("Error when closing reservation:", error.message)
    )
  );
}

async function updateFreeSeats(connection, rideId, newFreeSeats) {
  const updateFreeSeatsQuery = "UPDATE rides SET free_seats = ? WHERE id = ?";
  await connection.query(updateFreeSeatsQuery, [newFreeSeats, rideId]);
}

async function getLocationInfo(connection, locationId) {
  const selectLocationQuery =
    "SELECT location_lat, location_lon FROM locations WHERE id = ?";
  const [locationRows] = await connection.query(selectLocationQuery, [
    locationId,
  ]);
  return locationRows.length > 0 ? locationRows[0] : null;
}

async function insertReservation(
  connection,
  rideId,
  passengerId,
  seatsNeeded,
  pickUpLocationLat,
  pickUpLocationLon,
  dropOffLocationLat,
  dropOffLocationLon,
  status,
  custom_pick_up,
  custom_drop_off,
  chargedAmount
) {
  const insertReservationQuery =
    "INSERT INTO reservations (ride_id, passenger_id, num_seats, status, pick_up_lat, pick_up_lon, drop_off_lat, drop_off_lon, custom_pick_up, custom_drop_off, charged_amount) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
  const [result] = await connection.query(insertReservationQuery, [
    rideId,
    passengerId,
    seatsNeeded,
    status,
    pickUpLocationLat,
    pickUpLocationLon,
    dropOffLocationLat,
    dropOffLocationLon,
    custom_pick_up,
    custom_drop_off,
    chargedAmount,
  ]);

  return result.insertId;
}

async function isDriverAssociatedWithReservation(driverId, reservationId) {
  const checkDriverQuery = `
    SELECT COUNT(*) AS count
    FROM rides r
    INNER JOIN reservations rs ON r.id = rs.ride_id
    WHERE r.driver_id = ? AND rs.id = ?;
  `;
  const [result] = await dbCon.query(checkDriverQuery, [
    driverId,
    reservationId,
  ]);
  return result[0].count > 0;
}

async function updateDriverLocationAndStatus(
  latitude,
  longitude,
  reservationId
) {
  const updateQuery = `
    UPDATE reservations
    SET driver_lat = ?, driver_lon = ?, driver_arrived = true
    WHERE id = ?;
  `;

  await dbCon.query(updateQuery, [latitude, longitude, reservationId]);
}

const confirmDriverAtPickupForRide = async (
  driverLatitude,
  driverLongitude,
  rideId
) => {
  const updateQuery = `
      UPDATE rides
      SET driver_lat = ?,
          driver_lon = ?,
          driver_arrived = 1
      WHERE id = ?
    `;

  await dbCon.query(updateQuery, [driverLatitude, driverLongitude, rideId]);
};

function isValidCoordinates(lat, lon) {
  if (!lat || !lon) {
    return false;
  }

  const latitude = parseFloat(lat);
  const longitude = parseFloat(lon);

  if (isNaN(latitude) || isNaN(longitude)) {
    return false;
  }

  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return false;
  }

  const latStr = lat.toString();
  const lonStr = lon.toString();
  if (
    !hasMinimumDecimalPlaces(latStr, 5) ||
    !hasMinimumDecimalPlaces(lonStr, 5)
  ) {
    return false;
  }

  return true;
}

function hasMinimumDecimalPlaces(str, minDecimals) {
  const decimalIndex = str.indexOf(".");
  if (decimalIndex === -1) {
    return false;
  }

  const decimalPartLength = str.length - 1 - decimalIndex;
  return decimalPartLength >= minDecimals;
}

// Refunds exactly what was charged. The caller must hold the ride lock and know
// that the proposal is still open.
async function deleteReservationProposal(connection, proposal) {
  await wallet.creditPassenger(
    connection,
    proposal.passenger_id,
    proposal.charged_amount
  );
  await connection.query("DELETE FROM reservations WHERE id = ?", [
    proposal.id,
  ]);
}

// Deletes the proposals that need more seats than are left and returns them, so
// that the passengers can be notified after the commit.
async function removeExcessProposals(connection, ride, freeSeats) {
  const [proposals] = await connection.query(
    `SELECT id, passenger_id, num_seats, charged_amount
     FROM reservations
     WHERE ride_id = ? AND status = 'P' AND num_seats > ?
     FOR UPDATE`,
    [ride.id, freeSeats]
  );
  for (const proposal of proposals) {
    await deleteReservationProposal(connection, proposal);
  }
  return proposals;
}

async function lockOpenProposal(connection, proposalId) {
  const [rows] = await connection.query(
    "SELECT * FROM reservations WHERE id = ? AND status = 'P' FOR UPDATE",
    [proposalId]
  );
  return rows[0] || null;
}

// Returns the deleted proposal and its ride, or null if it is no longer open.
async function removeProposal(rideId, proposalId) {
  return await inTransaction(async (connection) => {
    const ride = await lockRide(connection, rideId);
    const proposal = await lockOpenProposal(connection, proposalId);
    if (!ride || !proposal) return null;
    await deleteReservationProposal(connection, proposal);
    return { proposal, ride };
  });
}

async function expireProposal(rideId, proposalId) {
  try {
    const expired = await removeProposal(rideId, proposalId);
    if (expired) await notifyProposalDeclined(expired.proposal, expired.ride);
  } catch (error) {
    console.error("Error when expiring proposal:", error.message);
  }
}

async function getProposal(proposalId) {
  const query = `
  SELECT p.*, r.driver_id, r.price AS ride_price
  FROM reservations p
  JOIN rides r ON p.ride_id = r.id
  WHERE p.id = ?
  `;

  const [proposalRows] = await dbCon.query(query, [proposalId]);

  // If proposal exists, return the first row
  if (proposalRows.length > 0) {
    return proposalRows[0];
  }

  // If proposal does not exist, return null
  return null;
}

async function handleReservation(req, res) {
  const token = req.headers.authorization;

  if (!token) {
    // return res.status(401).json({ error: "Unauthorized: Token missing" });
    return res
      .status(401)
      .json({ error: "Неавторизирано: Недостига токен за најава" });
  }

  let connection;

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const userType = decoded.userType;
    const passengerId = decoded.userId;

    const rideId = req.query.rideId;
    const seatsNeeded = parseInt(req.query.seats);

    let customPickUp = req.body.custom_pick_up;
    let customDropOff = req.body.custom_drop_off;

    if (!(seatsNeeded >= 1)) {
      // return res
      //   .status(403)
      //   .json({ error: "You can't reserve less than 1 seat" });
      return res.status(403).json({ error: "Резервирајте минимум 1 место" });
    }

    if (userType !== "passenger") {
      return res
        .status(403)
        .json({ error: "Only passengers can reserve seats" });
    }

    connection = await dbCon.getConnection();
    await connection.beginTransaction();

    const ride = await lockRide(connection, rideId);

    if (!ride) {
      await connection.rollback();
      return res.status(404).json({ error: "Ride not found" });
    }

    if (ride.free_seats < seatsNeeded) {
      await connection.rollback();
      return res.status(403).json({
        error: "Возењето нема доволно места, освежете ја страната",
        freeSeats: ride.free_seats,
      });
    }

    let pickUpLocation, dropOffLocation;

    if (!customPickUp && !customDropOff) {
      pickUpLocation = await getLocationInfo(connection, ride.from_loc_id);
      dropOffLocation = await getLocationInfo(connection, ride.to_loc_id);
    } else {
      if (customPickUp) {
        if (!ride.flexible_departure) {
          await connection.rollback();
          return res
            .status(400)
            .json({ error: "Flexible pick up not allowed for ride" });
        }
        if (
          !isValidCoordinates(
            customPickUp.location_lat,
            customPickUp.location_lon
          )
        ) {
          await connection.rollback();
          return res
            .status(400)
            .json({ error: "Pick up coordinates are not valid" });
        }
        pickUpLocation = customPickUp;
      } else {
        pickUpLocation = await getLocationInfo(connection, ride.from_loc_id);
      }

      if (customDropOff) {
        if (!ride.flexible_arrival) {
          await connection.rollback();
          return res
            .status(400)
            .json({ error: "Flexible drop off not allowed for ride" });
        }
        if (
          !isValidCoordinates(
            customDropOff.location_lat,
            customDropOff.location_lon
          )
        ) {
          await connection.rollback();
          return res
            .status(400)
            .json({ error: "Drop off coordinates are not valid" });
        }
        dropOffLocation = customDropOff;
      } else {
        dropOffLocation = await getLocationInfo(connection, ride.to_loc_id);
      }
    }

    const passenger = await getPassengerBalance(connection, passengerId);

    if (!passenger) {
      await connection.rollback();
      return res.status(404).json({ error: "Passenger not found" });
    }

    const due = wallet.amountDue(ride, seatsNeeded);
    if (!(await wallet.chargePassenger(connection, passengerId, due))) {
      await connection.rollback();
      const missing = wallet.fromCents(
        wallet.toCents(due) - wallet.toCents(passenger.balance)
      );
      return res.status(402).json({
        error: `Insufficient funds. Add at least ${missing} MKD to your wallet.`,
      });
    }

    const reservationType = customPickUp || customDropOff ? "P" : "R";

    const reservationId = await insertReservation(
      connection,
      rideId,
      passengerId,
      seatsNeeded,
      pickUpLocation.location_lat,
      pickUpLocation.location_lon,
      dropOffLocation.location_lat,
      dropOffLocation.location_lon,
      reservationType,
      !!customPickUp,
      !!customDropOff,
      due
    );

    let removedProposals = [];
    if (reservationType === "R") {
      const freeSeats = ride.free_seats - seatsNeeded;
      await updateFreeSeats(connection, ride.id, freeSeats);
      removedProposals = await removeExcessProposals(
        connection,
        ride,
        freeSeats
      );
    }
    await connection.commit();

    if (reservationType === "R") {
      scheduleClosing(reservationId, ride);
      for (const proposal of removedProposals) {
        await notifyProposalDeclined(proposal, ride);
      }
    } else {
      nodeSchedule.scheduleJob(new Date(ride.date_time), () =>
        expireProposal(ride.id, reservationId)
      );
      await sendEmail(
        ride.driver_id,
        "driver",
        "Нов предлог за патување",
        emailTemplates.proposalRecievedEmail(ride)
      );
    }

    const message =
      reservationType === "R"
        ? "Reservation successful"
        : "Reservation proposed successfully";

    return res.status(201).json({ message });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    if (error.name === "JsonWebTokenError") {
      return res.status(401).json({ error: "Unauthorized: Invalid token" });
    } else if (error.code === "ER_LOCK_DEADLOCK") {
      // Nothing was saved, so the passenger can safely retry.
      return res.status(409).json({ error: "Please try again" });
    } else {
      console.error("Error when reserving ride:", error);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  } finally {
    if (connection) {
      connection.release();
    }
  }
}

async function confirmArrival(req, res) {
  let connection = null;
  try {
    const token = req.headers.authorization;

    if (!token) {
      return res.status(401).json({ error: "Unauthorized: Token missing" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const userType = decoded.userType;
    const passengerId = decoded.userId;

    const reservationId = req.query.reservationId;

    if (userType !== "passenger") {
      return res
        .status(403)
        .json({ error: "Only passengers can confirm arrival" });
    }

    connection = await dbCon.getConnection();
    await connection.beginTransaction();

    const isReservationValid = await checkReservationOwnership(
      connection,
      reservationId,
      passengerId
    );

    if (!isReservationValid) {
      await connection.rollback();
      return res.status(403).json({
        error: "This reservation does not belong to the current passenger",
      });
    }

    // Only here: the scheduled job runs a day after departure anyway.
    if (!(await hasReservationDeparted(connection, reservationId))) {
      await connection.rollback();
      return res
        .status(409)
        .json({ error: "Arrival can only be confirmed after the departure time" });
    }

    if (!(await closeReservation(connection, reservationId))) {
      await connection.rollback();
      return res
        .status(409)
        .json({ error: "Only an active reservation can be completed" });
    }

    await connection.commit();

    return res
      .status(200)
      .json({ message: "Arrival confirmed" });
  } catch (error) {
    if (connection) {
      await connection.rollback();
    }

    console.error("Error when confirming arrival:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  } finally {
    if (connection) {
      connection.release();
    }
  }
}

async function getMyReservations(req, res) {
  const token = req.headers.authorization;

  if (!token) {
    return res.status(401).json({ error: "Unauthorized: Token missing" });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const userType = decoded.userType;
    const passengerId = decoded.userId;

    if (userType !== "passenger") {
      return res
        .status(403)
        .json({ error: "Only passengers can view reservations" });
    }

    const status = req.query.status;
    const queryParams = [passengerId];
    let statusFilter = "";

    if (status) {
      statusFilter = " AND reservations.status = ?";
      queryParams.push(String(status));
    }

    const getReservationsQuery = `
      SELECT
        reservations.id as reservation_id,
        reservations.status,
        reservations.num_seats,
        rides.*, 
        driver_accounts.name AS driver_name,
        CASE
          WHEN reservations.status = 'R' THEN driver_accounts.phone_num
          ELSE NULL
        END AS phone_num
      FROM 
        reservations 
      INNER JOIN 
        rides ON reservations.ride_id = rides.id 
      INNER JOIN 
        driver_accounts ON rides.driver_id = driver_accounts.id
      WHERE 
        reservations.passenger_id = ? ${statusFilter}
      ORDER BY
       rides.date_time ASC
    `;
    const [reservations] = await dbCon.query(
      getReservationsQuery,
      queryParams
    );

    // Separate reservations, rides, and drivers into individual objects
    const formattedReservations = await Promise.all(
      reservations.map(async (reservation) => {
        const [fromLocation] = await locationsController.getLocation(
          reservation.from_loc_id
        );
        const [toLocation] = await locationsController.getLocation(
          reservation.to_loc_id
        );
        const reviewsAverage = await reviewsController.getDriverReviewsAverage(
          reservation.driver_id
        );

        return {
          reservation: {
            id: reservation.reservation_id,
            status: reservation.status,
            num_seats: reservation.num_seats,
            price: reservation.num_seats * reservation.price,
            // Add other reservation properties as needed
          },
          ride: {
            id: reservation.id,
            from_loc_id: reservation.from_loc_id,
            from_location_name: fromLocation.name,
            to_loc_id: reservation.to_loc_id,
            to_location_name: toLocation.name,
            date_time: reservation.date_time,
            ride_duration: reservation.ride_duration,
            // Add other ride properties as needed
          },
          driver: {
            id: reservation.driver_id,
            name: reservation.driver_name,
            phone_num:
              reservation.status === "R" ? reservation.phone_num : null,
            reviews_average: reviewsAverage,
            // Add other driver properties as needed
          },
        };
      })
    );

    return res.status(200).json(formattedReservations);
  } catch (error) {
    console.error("Error when fetching passenger reservations:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}

async function declineReservationProposal(req, res) {
  const token = req.headers.authorization;

  if (!token) {
    // return res.status(401).json({ error: "Unauthorized: Token missing" });
    return res
      .status(401)
      .json({ error: "Неавторизирано: Недостига токен за најава" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const userType = decoded.userType;
    const driverId = decoded.userId;

    if (userType !== "driver") {
      return res
        .status(403)
        .json({ error: "Only drivers can decline reservations" });
    }

    const proposalId = req.query.reservationId;

    const proposal = await getProposal(proposalId);

    if (!proposal) {
      return res.status(404).json({ error: "Proposal not found" });
    }

    if (proposal.driver_id !== driverId) {
      return res
        .status(403)
        .json({ error: "You are not authorized to decline this proposal" });
    }

    const removed = await removeProposal(proposal.ride_id, proposal.id);
    if (!removed) {
      return res.status(409).json({ error: "The proposal is no longer open" });
    }
    await notifyProposalDeclined(removed.proposal, removed.ride);

    return res
      .status(200)
      .json({ message: "Reservation proposal declined successfully" });
  } catch (error) {
    console.error("Error when declining reservation proposal:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}

async function acceptReservationProposal(req, res) {
  const token = req.headers.authorization;

  if (!token) {
    // return res.status(401).json({ error: "Unauthorized: Token missing" });
    return res
      .status(401)
      .json({ error: "Неавторизирано: Недостига токен за најава" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const userType = decoded.userType;
    const driverId = decoded.userId;

    if (userType !== "driver") {
      return res
        .status(403)
        .json({ error: "Only drivers can accept reservations" });
    }

    const proposalId = req.query.reservationId;

    const proposal = await getProposal(proposalId);

    if (!proposal) {
      return res.status(404).json({ error: "Proposal not found" });
    }

    if (proposal.driver_id !== driverId) {
      return res
        .status(403)
        .json({ error: "You are not authorized to accept this proposal" });
    }

    const result = await inTransaction(async (connection) => {
      const ride = await lockRide(connection, proposal.ride_id);
      const openProposal = await lockOpenProposal(connection, proposal.id);
      if (!ride || !openProposal) return { closed: true };

      const freeSeats = ride.free_seats - openProposal.num_seats;
      if (freeSeats < 0) return { noSeats: true };

      await updateReservationStatus(connection, proposal.id, "R");
      await updateFreeSeats(connection, ride.id, freeSeats);
      const removedProposals = await removeExcessProposals(
        connection,
        ride,
        freeSeats
      );
      return { ride, removedProposals };
    });

    if (result.closed) {
      return res.status(409).json({ error: "The proposal is no longer open" });
    }
    if (result.noSeats) {
      return res
        .status(409)
        .json({ error: "There are not enough free seats for this proposal" });
    }

    const { ride, removedProposals } = result;
    scheduleClosing(proposal.id, ride);
    await sendEmail(
      proposal.passenger_id,
      "passenger",
      "Прифатен предлог за патување",
      emailTemplates.proposalАcceptedEmail(ride)
    );
    for (const removed of removedProposals) {
      await notifyProposalDeclined(removed, ride);
    }

    return res
      .status(200)
      .json({ message: "Reservation proposal accepted successfully" });
  } catch (error) {
    console.error("Error when accepting reservation proposal:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}

async function confirmDriverAtPickup(req, res) {
  try {
    const token = req.headers.authorization;

    if (!token) {
      // return res.status(401).json({ error: "Unauthorized: Token missing" });
      return res
        .status(401)
        .json({ error: "Неавторизирано: Недостига токен за најава" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const userType = decoded.userType;
    const driverId = decoded.userId;

    const reservationId = req.query.reservationId;
    const rideId = req.query.rideId;
    const driverLatitude = req.body.latitude;
    const driverLongitude = req.body.longitude;

    if (reservationId && rideId) {
      return res.status(400).json({ error: "Provide reservationId or rideId" });
    }

    if (userType !== "driver") {
      return res
        .status(403)
        .json({ error: "Only drivers can confirm arrival at pick-up" });
    }

    const isValidLocation = isValidCoordinates(driverLatitude, driverLongitude);
    if (!isValidLocation) {
      // return res.status(403).json({
      //   error:
      //     "You must provide valid location to confirm that you are at pick-up",
      // });
      return res.status(403).json({
        error:
          "Вашата локација не е валидна, дозволете пристап до вашата локација",
      });
    }

    if (reservationId) {
      const isAssociated = await isDriverAssociatedWithReservation(
        driverId,
        reservationId
      );
      if (!isAssociated) {
        return res.status(403).json({
          error: "This reservation is not associated with the driver",
        });
      }

      await updateDriverLocationAndStatus(
        driverLatitude,
        driverLongitude,
        reservationId
      );

      return res.status(200).json({
        message: "Driver successfully confirmed that they are at pick-up",
      });
    } else if (rideId) {
      const isAssociated = await isDriverAssociatedWithRide(driverId, rideId);
      if (!isAssociated) {
        return res.status(403).json({
          error: "This ride is not associated with the driver",
        });
      }

      await confirmDriverAtPickupForRide(
        driverLatitude,
        driverLongitude,
        rideId
      );

      return res.status(200).json({
        message: "Driver successfully confirmed arrival at pick-up for ride",
      });
    } else {
      return res
        .status(400)
        .json({ error: "Provide either reservationId or rideId" });
    }
  } catch (error) {
    console.error("Error when updating driver location and status:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
}

async function deleteProposedReservation(req, res) {
  const token = req.headers.authorization;

  if (!token) {
    // return res.status(401).json({ error: "Unauthorized: Token missing" });
    return res
      .status(401)
      .json({ error: "Неавторизирано: Недостига токен за најава" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const userType = decoded.userType;
    const passengerId = decoded.userId;

    if (userType != "passenger") {
      return res
        .status(403)
        .json({ error: "This endpoint is only for passengers" });
    }

    const { proposalId } = req.query;

    if (!proposalId) {
      return res.status(404).json({ error: "You must provide proposal id" });
    }

    if (!(await checkReservationOwnership(dbCon, proposalId, passengerId))) {
      return res
        .status(403)
        .json({ error: "You can only cancel your proposals" });
    }

    const proposal = await getProposal(proposalId);

    const removed = await removeProposal(proposal.ride_id, proposal.id);
    if (!removed) {
      return res.status(409).json({ error: "The proposal is no longer open" });
    }
    await notifyProposalDeclined(removed.proposal, removed.ride);

    return res.status(200).json({ message: "Successfuly deleted proposal" });
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res
        .status(401)
        .json({ error: "Unauthorized: Invalid or expired token" });
    } else {
      console.error("Error when removing proposal", error);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  }
}

module.exports = {
  handleReservation,
  acceptReservationProposal,
  declineReservationProposal,
  deleteProposedReservation,
  confirmArrival,
  getMyReservations,
  confirmDriverAtPickup,
};
