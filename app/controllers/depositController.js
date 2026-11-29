const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const dbCon = require("../db");

const paymentController = require("./paymentController.js");
const wallet = require("../wallet");

async function startDeposit(req, res) {
  // Set denomination amount here
  const denomination = 300;

  const token = req.headers.authorization;

  if (!token) {
    // return res.status(401).json({ error: "Unauthorized: Token missing" });
    return res
      .status(401)
      .json({ error: "Неавторизирано: Недостига токен за најава" });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const amount = Number(req.body.amount);

    if (
      amount !== 50 &&
      !(Number.isInteger(amount) && amount > 0 && amount % denomination === 0)
    ) {
      // return res.status(403).json({
      //   error: "You can only deposit in denominations of " + denomination,
      // });
      return res.status(403).json({
        error: "Можите да надополните само 50 или производи на " + denomination,
      });
    }

    const userType = decoded.userType;
    const passengerId = decoded.userId;

    if (userType != "passenger") {
      // return res.status(403).json({ error: "Only passengers can deposit" });
      return res
        .status(403)
        .json({ error: "Само патниците можат да надополнуваат средства" });
    }

    if (!paymentController.isConfigured()) {
      return res
        .status(503)
        .json({ error: "Card payments are not available at the moment" });
    }

    // The bank returns only the order reference, which identifies the passenger.
    const orderId = crypto.randomUUID();
    await dbCon.query(
      "INSERT INTO deposits (passenger_id, amount, date_time, order_id, status) VALUES (?, ?, UTC_TIMESTAMP(), ?, 'P')",
      [passengerId, amount, orderId]
    );
    const response = paymentController.processPayment({
      amount,
      orderId,
      okUrl: `${process.env.BACKEND_URL}/wallet/deposit`,
      failUrl: `${process.env.BACKEND_URL}/wallet/payment-failed`,
    });
    return res.status(200).json(response);
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      // return res
      //   .status(401)
      //   .json({ error: "Unauthorized: Invalid or expired token" });
      return res.status(401).json({
        error: "Неавторизирано: Токенот за најава е невалиден",
      });
    } else {
      console.error("Error when starting deposit", error);
      // return res.status(500).json({ error: "Internal Server Error" });
      return res.status(500).json({ error: "Дојде до грешка во серверот" });
    }
  }
}

async function deposit(req, res) {
  const failed = (code) =>
    res.redirect(
      303,
      `${process.env.CLIENT_URL}/wallet/deposit-failed?error=${code}`
    );

  try {
    const payment = paymentController.readApprovedPayment(req.body);
    if (!payment) return failed(402);

    const credited = await wallet.inTransaction(async (connection) => {
      const [rows] = await connection.query(
        "SELECT id, passenger_id, amount, status FROM deposits WHERE order_id = ? FOR UPDATE",
        [String(payment.orderId)]
      );
      const pending = rows[0];
      if (
        !pending ||
        wallet.toCents(pending.amount) !== wallet.toCents(payment.amount)
      ) {
        return false;
      }
      // The bank may send the same result again.
      if (pending.status === "C") return true;

      await wallet.creditPassenger(
        connection,
        pending.passenger_id,
        pending.amount
      );
      await connection.query("UPDATE deposits SET status = 'C' WHERE id = ?", [
        pending.id,
      ]);
      return true;
    });

    if (!credited) {
      console.error("Approved payment without a matching deposit:", payment);
      return failed(404);
    }
    return res.redirect(
      303,
      `${process.env.CLIENT_URL}/wallet/deposit-success`
    );
  } catch (error) {
    console.error("Error when depositing:", error);
    return failed(500);
  }
}

async function getDeposits(req, res) {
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
    const userId = decoded.userId;

    if (userType != "passenger") {
      // return res.status(403).json({ error: "Only passengers have deposits" });
      return res
        .status(403)
        .json({ error: "Само патниците имаат надополнувања" });
    }

    const query =
      "SELECT id, amount, date_time FROM deposits WHERE passenger_id = ? AND status = 'C' ORDER BY date_time DESC";
    const [deposits] = await dbCon.query(query, [userId]);

    if (deposits.length === 0) {
      // return res.status(404).json({ error: "No withdrawals found" });
      return res.status(404).json({ error: "Сеуште немате надополнувања" });
    }

    return res.status(200).json(deposits);
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      // return res
      //   .status(401)
      //   .json({ error: "Unauthorized: Invalid or expired token" });
      return res.status(401).json({
        error: "Неавторизирано: Токенот за најава е невалиден",
      });
    } else {
      console.error("Error when withdrawing:", error);
      // return res.status(500).json({ error: "Internal Server Error" });
      return res.status(500).json({ error: "Дојде до грешка во серверот" });
    }
  }
}

module.exports = { deposit, startDeposit, getDeposits };
