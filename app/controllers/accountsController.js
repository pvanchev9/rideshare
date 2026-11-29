const jwt = require("jsonwebtoken");
const dbCon = require("../db");

const registerController = require("./registerController");

async function getUserEmail(userId, userType) {
  const tableName = registerController.userTypeToDbTableName(userType);
  const userSql = `SELECT u.email FROM user_accounts u INNER JOIN ${tableName} p ON p.user_id = u.id WHERE p.id = ? LIMIT 1;`;
  const [user] = await dbCon.query(userSql, [userId]);

  if (user.length === 0) {
    return null; // User not found
  }

  return user[0].email;
}

async function changePhone(req, res) {
  const token = req.headers.authorization;

  if (!token) {
    return res
      .status(401)
      .json({ error: "Неавторизирано: Недостига токен за најава" });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const userId = decoded.accountId;
    if (!userId) {
      return res.status(401).json({
        error: "Please log in again to update your account",
      });
    }

    const newPhone = req.body.phone;

    if (await registerController.userPhoneExists(newPhone)) {
      return res
        .status(409)
        .json({ message: "Телефонскиот број е веќе искористен" });
    }

    await dbCon.query("UPDATE user_accounts SET phone_num = ? WHERE id = ?", [newPhone, userId]);
    await dbCon.query("UPDATE passenger_accounts SET phone_num = ? WHERE user_id = ?", [newPhone, userId]);
    await dbCon.query("UPDATE driver_accounts SET phone_num = ? WHERE user_id = ?", [newPhone, userId]);
    return res
      .status(200)
      .json({ message: "Успешно е променет телефонскиот број" });
  } catch (error) {
    if (
      error.name === "JsonWebTokenError" ||
      error.name === "TokenExpiredError"
    ) {
      return res.status(401).json({
        error: "Неавторизирано: Токенот за најава е невалиден",
      });
    } else {
      console.error("Error when changing phone", error);
      return res.status(500).json({ error: "Дојде до грешка во серверот" });
    }
  }
}
module.exports = { getUserEmail, changePhone };
