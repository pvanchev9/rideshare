const dbCon = require("./db");

const ONLINE_FEE_RATE = 0.2;
const CASH_FEE = 40;

// MySQL DECIMAL values arrive as strings, so do arithmetic in whole cents.
const toCents = (value) => Math.round(Number(value) * 100);
const fromCents = (cents) => (cents / 100).toFixed(2);

function priceWithFee(driverPrice, cashPayment) {
  const serviceFee = cashPayment
    ? CASH_FEE
    : Math.floor(driverPrice * ONLINE_FEE_RATE);
  return { price: driverPrice + serviceFee, serviceFee };
}

// Online rides are paid in full from the wallet, cash rides only the fee.
function amountDue(ride, seats) {
  const perSeat = ride.cash_payment ? ride.service_fee : ride.price;
  return fromCents(toCents(perSeat) * seats);
}

// False when the balance is too low. Checked and deducted in one statement.
async function chargePassenger(connection, passengerId, amount) {
  const [result] = await connection.query(
    "UPDATE passenger_accounts SET balance = balance - ? WHERE id = ? AND balance >= ?",
    [amount, passengerId, amount]
  );
  return result.affectedRows === 1;
}

async function creditPassenger(connection, passengerId, amount) {
  await connection.query(
    "UPDATE passenger_accounts SET balance = balance + ? WHERE id = ?",
    [amount, passengerId]
  );
}

// Records the driver's income for a completed reservation. Cash was already paid
// in the car, so only online income is added to the balance.
async function payDriver(connection, ride, reservation) {
  const feeCents = toCents(ride.service_fee) * reservation.num_seats;
  const chargedCents = toCents(reservation.charged_amount);
  const incomeCents = ride.cash_payment
    ? toCents(ride.price) * reservation.num_seats - feeCents
    : chargedCents - feeCents;
  // Online reservations from before the wallet was enabled were never charged.
  if (incomeCents <= 0) return;

  const amount = fromCents(incomeCents);
  await connection.query(
    `INSERT INTO transactions (from_passenger_id, to_driver_id, ride_id, reservation_id, amount, date_time, cash_payment)
     VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(), ?)`,
    [
      reservation.passenger_id,
      ride.driver_id,
      ride.id,
      reservation.id,
      amount,
      ride.cash_payment,
    ]
  );
  if (!ride.cash_payment) {
    await connection.query(
      "UPDATE driver_accounts SET balance = balance + ? WHERE id = ?",
      [amount, ride.driver_id]
    );
  }
}

async function inTransaction(work) {
  const connection = await dbCon.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  amountDue,
  chargePassenger,
  creditPassenger,
  fromCents,
  inTransaction,
  payDriver,
  priceWithFee,
  toCents,
};
