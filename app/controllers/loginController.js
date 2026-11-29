const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const dbCon = require("../db");
const { accountTypes, createRoleProfile, getRoleProfile, userTypeToDbTableName } = require("./registerController");
const getReviewsAverage = require("./reviewsController").getDriverReviewsAverage;

function createAuthToken(user, profile, userType) {
  return jwt.sign({ accountId: user.id, userId: profile.id, userType, email: user.email }, process.env.JWT_SECRET, { expiresIn: "90d" });
}

async function findUserByEmail(email) {
  const [results] = await dbCon.query(
    "SELECT id, email, phone_num, name, surname, password FROM user_accounts WHERE email = ? LIMIT 1", [email]
  );
  return results[0];
}

async function loginUser(req, res) {
  try {
    const { email, password, userType: requestedUserType } = req.body;
    const user = await findUserByEmail(email);
    if (!user || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ message: "Invalid email or password" });
    let userType = accountTypes.has(requestedUserType) ? requestedUserType : "passenger";
    let profile = await getRoleProfile(user.id, userType);
    if (!profile) {
      const otherType = userType === "passenger" ? "driver" : "passenger";
      profile = await getRoleProfile(user.id, otherType);
      if (profile) userType = otherType;
    }
    if (!profile) return res.status(409).json({ message: "Account has no active role profile" });
    return res.status(200).json({ token: createAuthToken(user, profile, userType), userType });
  } catch (error) {
    console.error("Error during login:", error);
    return res.status(500).json({ error: "Unable to log in" });
  }
}

async function switchUserType(req, res) {
  const token = req.headers.authorization;
  const targetUserType = req.body.userType;
  if (!token) return res.status(401).json({ error: "Authentication token is required" });
  if (!accountTypes.has(targetUserType)) return res.status(400).json({ error: "Invalid account type" });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!decoded.accountId || !accountTypes.has(decoded.userType)) return res.status(401).json({ error: "Please log in again to update your account" });
    const [users] = await dbCon.query(
      "SELECT id, email, phone_num, name, surname FROM user_accounts WHERE id = ? AND email = ? LIMIT 1", [decoded.accountId, decoded.email]
    );
    const user = users[0];
    if (!user) return res.status(401).json({ error: "Account no longer exists" });
    let profile = await getRoleProfile(user.id, targetUserType);
    if (!profile) profile = await createRoleProfile(user, targetUserType);
    return res.status(200).json({ token: createAuthToken(user, profile, targetUserType), userType: targetUserType });
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") return res.status(401).json({ error: "Invalid or expired authentication token" });
    console.error("Error switching account type:", error);
    return res.status(500).json({ error: "Unable to switch account type" });
  }
}

async function getUserFromToken(req, res) {
  const token = req.headers.authorization;
  if (!token) return res.status(401).json({ error: "Authentication token is required" });
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const tableName = userTypeToDbTableName(decoded.userType);
    const [userInfo] = await dbCon.query(
      `SELECT u.name, u.phone_num, u.email FROM user_accounts u INNER JOIN ${tableName} p ON p.user_id = u.id WHERE u.id = ? AND p.id = ? LIMIT 1`,
      [decoded.accountId, decoded.userId]
    );
    if (!userInfo[0]) return res.status(401).json({ error: "Account no longer exists" });
    userInfo[0].averageReviewScore = await getReviewsAverage(decoded.userId);
    return res.status(200).json(userInfo[0]);
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") return res.status(401).json({ error: "Invalid or expired authentication token" });
    console.error("Error retrieving profile:", error);
    return res.status(500).json({ error: "Unable to retrieve profile" });
  }
}

module.exports = { createAuthToken, findUserByEmail, getUserFromToken, loginUser, switchUserType };
