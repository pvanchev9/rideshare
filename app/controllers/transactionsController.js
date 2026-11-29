const dbCon = require("../db");
const jwt = require("jsonwebtoken");

const ridesController = require("./ridesController");

async function getTransactionsForRide(req, res) {
  const token = req.headers.authorization;

  if (!token) {
    return res.status(401).json({ error: "Unauthorized: Token missing" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const userId = decoded.userId;
    const userType = decoded.userType;

    const rideId = req.query.rideId;

    let query = `
    SELECT transactions.*, passenger_accounts.name AS from_passenger_name
    FROM transactions
    INNER JOIN passenger_accounts ON transactions.from_passenger_id = passenger_accounts.id
    WHERE ride_id = ? AND to_driver_id = ?    
  `;
    if (userType == "driver" && !ridesController.isDriverAssociatedWithRide) {
      return res.status(403).json({
        error: "This ride does not belong to the current driver",
      });
    } else if (userType == "passenger") {
      return res.status(403).json({ error: "This is an endpoint for drivers" });
    }

    const [transactions] = await dbCon.query(query, [rideId, userId]);
    if (transactions.length === 0) {
      return res
        .status(404)
        .json({ error: "No transactions for provided ride" });
    }
    return res.status(200).json(transactions);
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res
        .status(401)
        .json({ error: "Unauthorized: Invalid or expired token" });
    } else {
      console.error("Error when getting transactions for ride:", error);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  }
}

async function getPassengerTransactions(req, res) {
  const token = req.headers.authorization;

  if (!token) {
    return res.status(401).json({ error: "Unauthorized: Token missing" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const userId = decoded.userId;
    const userType = decoded.userType;

    // What left the wallet, including amounts still held for open reservations.
    // The second part keeps payments from before charges were stored.
    const query = `
    SELECT payments.*, fromLocation.name AS from_location_name, toLocation.name AS to_location_name,
      rides.date_time, rides.ride_duration, rides.cash_payment
    FROM (
      SELECT CONCAT('r', id) AS id, ride_id, charged_amount AS amount, status
      FROM reservations
      WHERE passenger_id = ? AND charged_amount > 0
      UNION ALL
      SELECT CONCAT('t', id), ride_id, amount, 'C'
      FROM transactions
      WHERE from_passenger_id = ? AND reservation_id IS NULL
    ) AS payments
    INNER JOIN rides ON payments.ride_id = rides.id
    INNER JOIN locations AS fromLocation ON rides.from_loc_id = fromLocation.id
    INNER JOIN locations AS toLocation ON rides.to_loc_id = toLocation.id
    ORDER BY rides.date_time DESC
  `;
    if (userType == "driver") {
      return res.status(403).json({
        error: "This endpoint is only for passengers",
      });
    }

    const [payments] = await dbCon.query(query, [userId, userId]);
    if (payments.length === 0) {
      return res.status(404).json({ error: "No transactions found" });
    }

    return res.status(200).json(payments);
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res
        .status(401)
        .json({ error: "Unauthorized: Invalid or expired token" });
    } else {
      console.error("Error when getting passenger transactions:", error);
      return res.status(500).json({ error: "Internal Server Error" });
    }
  }
}

module.exports = {
  getTransactionsForRide,
  getPassengerTransactions,
};
