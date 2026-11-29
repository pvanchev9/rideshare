const assert = require("node:assert/strict");
const test = require("node:test");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = "test-switch-role-secret";
const dbCon = require("../app/db");
const { switchUserType } = require("../app/controllers/loginController");

function response() {
  return { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } };
}

function token(userType = "passenger") {
  return jwt.sign({ accountId: 1, userId: 7, userType, email: "rider@example.com" }, process.env.JWT_SECRET);
}

test("role switching creates only a profile and keeps the same shared account", async () => {
  const originalQuery = dbCon.query;
  const queries = [];
  dbCon.query = async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes("FROM user_accounts WHERE id")) return [[{ id: 1, email: "rider@example.com", phone_num: "70000000", name: "Rider", surname: null }]];
    if (sql.includes("FROM driver_accounts WHERE user_id")) return [[]];
    if (sql.includes("INSERT INTO driver_accounts")) return [{ insertId: 12 }];
    throw new Error(`Unexpected query: ${sql}`);
  };
  try {
    const res = response();
    await switchUserType({ headers: { authorization: token() }, body: { userType: "driver" } }, res);
    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET);
    assert.equal(res.statusCode, 200);
    assert.equal(decoded.accountId, 1);
    assert.equal(decoded.userId, 12);
    assert.equal(decoded.userType, "driver");
    assert.equal(queries.some(({ sql }) => sql.includes("INSERT INTO driver_accounts")), true);
  } finally { dbCon.query = originalQuery; }
});

test("role switching reuses an existing role profile", async () => {
  const originalQuery = dbCon.query;
  const queries = [];
  dbCon.query = async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes("FROM user_accounts WHERE id")) return [[{ id: 1, email: "rider@example.com", phone_num: "70000000", name: "Rider", surname: null }]];
    if (sql.includes("FROM passenger_accounts WHERE user_id")) return [[{ id: 7 }]];
    throw new Error(`Unexpected query: ${sql}`);
  };
  try {
    const res = response();
    await switchUserType({ headers: { authorization: token("driver") }, body: { userType: "passenger" } }, res);
    const decoded = jwt.verify(res.body.token, process.env.JWT_SECRET);
    assert.equal(res.statusCode, 200);
    assert.equal(decoded.accountId, 1);
    assert.equal(decoded.userId, 7);
    assert.equal(decoded.userType, "passenger");
    assert.equal(queries.some(({ sql }) => sql.includes("INSERT INTO")), false);
  } finally { dbCon.query = originalQuery; }
});
