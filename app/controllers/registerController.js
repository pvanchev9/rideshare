const bcrypt = require("bcrypt");
const dbCon = require("../db");

const accountTypes = new Set(["passenger", "driver"]);

function userTypeToDbTableName(userType) {
  if (userType === "passenger") return "passenger_accounts";
  if (userType === "driver") return "driver_accounts";
  throw new Error("Invalid account type");
}

async function userEmailExists(email) {
  const [results] = await dbCon.query("SELECT id FROM user_accounts WHERE email = ? LIMIT 1", [email]);
  return results.length > 0;
}

async function userPhoneExists(phoneNum) {
  const [results] = await dbCon.query("SELECT id FROM user_accounts WHERE phone_num = ? LIMIT 1", [phoneNum]);
  return results.length > 0;
}

async function getRoleProfile(userId, userType, connection = dbCon) {
  const [profiles] = await connection.query(
    `SELECT id FROM ${userTypeToDbTableName(userType)} WHERE user_id = ? LIMIT 1`,
    [userId]
  );
  return profiles[0] || null;
}

async function createRoleProfile(user, userType, connection = dbCon) {
  const [result] = await connection.query(
    `INSERT INTO ${userTypeToDbTableName(userType)} (user_id, phone_num, email, name, surname) VALUES (?, ?, ?, ?, ?)`,
    [user.id, user.phone_num, user.email, user.name, user.surname || null]
  );
  return { id: result.insertId };
}

async function registerUser(userType, req, res) {
  const { phone_num, email, name, surname, password } = req.body;
  if (!accountTypes.has(userType)) return res.status(400).json({ message: "Invalid account type" });
  let connection;
  try {
    if (await userEmailExists(email)) return res.status(409).json({ message: "Email already has an account" });
    if (await userPhoneExists(phone_num)) return res.status(409).json({ message: "Phone number already has an account" });
    const passwordHash = await bcrypt.hash(password, 10);
    connection = await dbCon.getConnection();
    await connection.beginTransaction();
    const [result] = await connection.query(
      "INSERT INTO user_accounts (phone_num, email, name, surname, password) VALUES (?, ?, ?, ?, ?)",
      [phone_num, email, name, surname || null, passwordHash]
    );
    await createRoleProfile({ id: result.insertId, phone_num, email, name, surname }, userType, connection);
    await connection.commit();
    return res.status(201).json({ message: "Account registered successfully" });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error("Error during registration:", error);
    return res.status(500).json({ message: "Internal Server Error" });
  } finally {
    if (connection) connection.release();
  }
}

module.exports = {
  accountTypes,
  createRoleProfile,
  getRoleProfile,
  registerPassenger: (req, res) => registerUser("passenger", req, res),
  registerDriver: (req, res) => registerUser("driver", req, res),
  userEmailExists,
  userPhoneExists,
  userTypeToDbTableName,
};
