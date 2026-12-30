const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const nodeSchedule = require("node-schedule");

// Needs an empty, disposable MySQL server: TEST_DB_PORT=33999 npm test
const port = process.env.TEST_DB_PORT;
const name = "rideshare_reservations_test";
const options = { skip: port ? false : "set TEST_DB_PORT to a disposable MySQL server" };

if (port) {
  Object.assign(process.env, {
    DB_HOST: process.env.TEST_DB_HOST || "127.0.0.1",
    DB_PORT: port,
    DB_USER: process.env.TEST_DB_USER || "root",
    DB_PASSWORD: process.env.TEST_DB_PASSWORD || "",
    DB_NAME: name,
  });
}
process.env.JWT_SECRET = "reservations-test-secret";

// Must be replaced before the controllers load.
const emails = [];
let failEmails = false;
nodemailer.createTransport = () => ({
  sendMail: async (mail) => {
    if (failEmails) throw new Error("mail server unavailable");
    emails.push(mail);
  },
});
let jobs = [];
nodeSchedule.scheduleJob = (date, run) => jobs.push(run);

const db = require("../app/db");
const reservations = require("../app/controllers/reservationsController");
const passwords = require("../app/controllers/passwordResetController");

const query = async (sql, params) => (await db.query(sql, params))[0];
const token = (id, userType) => jwt.sign({ accountId: id, userId: id, userType }, process.env.JWT_SECRET);
async function call(handler, req) {
  const res = { code: 200, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await handler(req, res);
  return res;
}
const asDriver = (handler, id) => call(handler, { headers: { authorization: token(9, "driver") }, query: { reservationId: id } });
const reserve = (passenger, ride, seats, custom) => call(reservations.handleReservation, {
  headers: { authorization: token(passenger, "passenger") },
  query: { rideId: ride, seats: String(seats) },
  body: custom ? { custom_pick_up: { location_lat: "41.12345", location_lon: "21.12345" } } : {},
});
const accept = (id) => asDriver(reservations.acceptReservationProposal, id);
const withdraw = (passenger, id) => call(reservations.deleteProposedReservation, {
  headers: { authorization: token(passenger, "passenger") }, query: { proposalId: id },
});
const newRide = async (seats) => (await query(
  `INSERT INTO rides (driver_id, from_loc_id, to_loc_id, date_time, ride_duration, type, flexible_departure, total_seats, free_seats, price, cash_payment)
   VALUES (9, 1, 2, '2099-01-01 10:00', '01:00:00', 'C', 1, ?, ?, 300, 1)`, [seats, seats])).insertId;
const depart = (ride) => query("UPDATE rides SET date_time = NOW() - INTERVAL 1 DAY WHERE id = ?", [ride]);
const list = (ride) => query("SELECT id, status, num_seats FROM reservations WHERE ride_id = ? ORDER BY id", [ride]);
const freeSeats = async (ride) => (await query("SELECT free_seats FROM rides WHERE id = ?", [ride]))[0].free_seats;

before(async () => {
  if (!port) return;
  const admin = await require("mysql2/promise").createConnection({
    host: process.env.DB_HOST, port, user: process.env.DB_USER, password: process.env.DB_PASSWORD, multipleStatements: true,
  });
  await admin.query(`DROP DATABASE IF EXISTS ${name}; CREATE DATABASE ${name}; USE ${name}`);
  const dir = path.join(__dirname, "../app/migrations");
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort())
    await admin.query(fs.readFileSync(path.join(dir, file), "utf8"));
  await admin.end();
  for (const id of [1, 2, 3, 9]) {
    const values = [String(id), `u${id}@example.com`, `User ${id}`];
    await query("INSERT INTO user_accounts (id, phone_num, email, name, password) VALUES (?, ?, ?, ?, 'old-hash')", [id, ...values]);
    await query(`INSERT INTO ${id === 9 ? "driver" : "passenger"}_accounts (id, user_id, phone_num, email, name) VALUES (?, ?, ?, ?, ?)`, [id, id, ...values]);
  }
});
after(() => db.end());

test("password reset never returns the token and rejects object tokens", options, async () => {
  const requested = await call(passwords.requestPassengerPasswordReset, { body: { email: "u1@example.com" } });
  assert.equal(requested.code, 200);
  assert.equal("token" in requested.body, false);
  const attack = await call(passwords.resetPassengerPassword, { body: { resetToken: { token: 1 }, newPassword: "Hacked123" } });
  assert.equal(attack.code, 400);
  assert.equal((await query("SELECT password FROM user_accounts WHERE id = 1"))[0].password, "old-hash");

  const [{ token: resetToken }] = await query("SELECT token FROM password_reset_tokens");
  const valid = { body: { resetToken, newPassword: "NewPassword1" } };
  assert.equal((await call(passwords.resetPassengerPassword, valid)).code, 200);
  assert.equal((await call(passwords.resetPassengerPassword, valid)).code, 400);
});

test("status filter cannot return another passenger's reservations", options, async () => {
  await reserve(2, await newRide(4), 1);
  const get = (passenger, status) => call(reservations.getMyReservations, { headers: { authorization: token(passenger, "passenger") }, query: { status } });
  assert.equal((await get(2, "R")).body.length, 1);
  assert.equal((await get(2)).body.length, 1);
  assert.deepEqual((await get(1, "x' OR '1'='1")).body, []);
});

test("simultaneous bookings cannot take the same seat", options, async () => {
  for (let i = 0; i < 20; i++) {
    const ride = await newRide(1);
    const results = await Promise.all([reserve(1, ride, 1), reserve(2, ride, 1)]);
    assert.deepEqual(results.map((r) => r.code).sort(), [201, 403]);
    assert.equal(await freeSeats(ride), 0);
  }
});

test("simultaneous accepts cannot overbook", options, async () => {
  for (let i = 0; i < 10; i++) {
    const ride = await newRide(1);
    await reserve(1, ride, 1, true);
    await reserve(2, ride, 1, true);
    const results = await Promise.all((await list(ride)).map((r) => accept(r.id)));
    assert.deepEqual(results.map((r) => r.code).sort(), [200, 409]);
    assert.equal(await freeSeats(ride), 0);
    assert.deepEqual((await list(ride)).map((r) => r.status), ["R"]);
  }
});

test("a proposal is accepted once and cannot be withdrawn afterwards", options, async () => {
  const ride = await newRide(4);
  await reserve(1, ride, 1, true);
  const [{ id }] = await list(ride);
  const codes = (await Promise.all([accept(id), accept(id)])).map((r) => r.code).sort();
  assert.deepEqual(codes, [200, 409]);
  assert.equal(await freeSeats(ride), 3);
  assert.equal((await withdraw(1, id)).code, 409);
});

test("accept racing with withdraw leaves seats consistent", options, async () => {
  for (let i = 0; i < 10; i++) {
    const ride = await newRide(2);
    await reserve(1, ride, 1, true);
    const [{ id }] = await list(ride);
    const codes = (await Promise.all([accept(id), withdraw(1, id)])).map((r) => r.code);
    assert.equal(codes.filter((c) => c === 200).length, 1, codes.join());
    assert.equal(await freeSeats(ride), 2 - (await list(ride)).length);
  }
});

test("larger confirmed reservations survive and only unfitting proposals are removed", options, async () => {
  const ride = await newRide(4);
  assert.equal((await reserve(1, ride, 2)).code, 201);
  await reserve(2, ride, 2, true);
  await reserve(3, ride, 1, true);
  assert.equal((await reserve(3, ride, 1)).code, 201);
  assert.deepEqual((await list(ride)).map((r) => [r.status, r.num_seats]), [["R", 2], ["P", 1], ["R", 1]]);
  assert.equal(await freeSeats(ride), 1);
});

test("expiry removes open proposals but not accepted ones", options, async () => {
  const ride = await newRide(4);
  jobs = [];
  await reserve(3, ride, 1, true);
  await reserve(2, ride, 1, true);
  const [expire, expireAccepted] = jobs;
  const [, second] = await list(ride);
  await accept(second.id);
  const balance = "SELECT balance FROM passenger_accounts WHERE id = 3";
  const [before] = await query(balance);
  await expire();
  await expireAccepted();
  assert.deepEqual((await list(ride)).map((r) => [r.id, r.status]), [[second.id, "R"]]);
  assert.deepEqual((await query(balance))[0], before);
});

test("a failed email does not fail a saved proposal or accept", options, async () => {
  failEmails = true;
  try {
    const ride = await newRide(2);
    assert.equal((await reserve(1, ride, 1, true)).code, 201);
    assert.equal((await accept((await list(ride))[0].id)).code, 200);
  } finally { failEmails = false; }
});

test("confirming arrival and the closing job complete a reservation", options, async () => {
  const ride = await newRide(2);
  jobs = [];
  await reserve(1, ride, 1);
  await reserve(2, ride, 1);
  const [first] = await list(ride);
  await depart(ride);
  const res = await call(reservations.confirmArrival, { headers: { authorization: token(1, "passenger") }, query: { reservationId: first.id } });
  assert.equal(res.code, 200);
  await jobs[1]();
  assert.deepEqual((await list(ride)).map((r) => r.status), ["C", "C"]);
});

// Wallet and payments
process.env.PAY_CLIENT_ID = "test-client";
process.env.PAY_STORE_KEY = "test-store-key";
const crypto = require("node:crypto");
const rides = require("../app/controllers/ridesController");
const deposits = require("../app/controllers/depositController");
const withdrawals = require("../app/controllers/withdrawalController");
const complaints = require("../app/controllers/complaintsController");
const history = require("../app/controllers/transactionsController");

const auth = (id, type) => ({ authorization: token(id, type) });
const balance = async (id, type = "passenger") => (await query(`SELECT balance FROM ${type}_accounts WHERE id = ?`, [id]))[0].balance;
const fund = (id, amount) => query("UPDATE passenger_accounts SET balance = ? WHERE id = ?", [amount, id]);
const confirm = (passenger, id) => call(reservations.confirmArrival, { headers: auth(passenger, "passenger"), query: { reservationId: id } });
const complain = (passenger, id) => call(complaints.sendComplaint, { headers: auth(passenger, "passenger"), body: { reservationId: id, text: "Late" } });
async function postRide(price, cash, seats = 4) {
  const res = await call(rides.postRide, { headers: auth(9, "driver"), body: {
    from_loc_id: 1, to_loc_id: 2, date_time: "2099-01-01 10:00", ride_duration: "01:00:00", flexible_departure: true,
    total_seats: seats, price, cash_payment: cash, additional_info: "", car_model: null, car_color: null } });
  assert.equal(res.code, 201, JSON.stringify(res.body));
  return (await query("SELECT MAX(id) id FROM rides"))[0].id;
}
// Independent copy of the bank's ver3 signature.
const sign = (data) => {
  const escape = (v) => String(v ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
  const keys = Object.keys(data).filter((k) => !["hash", "encoding", "countdown"].includes(k.toLowerCase())).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  return crypto.createHash("sha512").update(keys.map((k) => escape(data[k]) + "|").join("") + process.env.PAY_STORE_KEY).digest("base64");
};
const startDeposit = (id, amount, extra = {}) => call(deposits.startDeposit, { headers: auth(id, "passenger"), body: { amount, ...extra } });
async function bankResult(body, q = {}) {
  let url;
  await deposits.deposit({ body, query: q }, { redirect: (_code, to) => { url = to; }, status() { return this; }, json() {} });
  return url;
}
const approved = (request, extra = {}) => {
  const data = { amount: String(request.amount), oid: request.oid, currency: "807", Response: "Approved", ...extra };
  return { ...data, HASH: sign(data) };
};

test("online ride: charged with the fee, held, then paid to the driver once", options, async () => {
  await fund(1, 1000);
  const ride = await postRide(255, false);
  const [stored] = await query("SELECT price, service_fee FROM rides WHERE id = ?", [ride]);
  assert.deepEqual(stored, { price: "306.00", service_fee: "51.00" });
  const driver = Number(await balance(9, "driver"));
  assert.equal((await reserve(1, ride, 2)).code, 201);
  assert.equal(await balance(1), "388.00");
  assert.equal(Number(await balance(9, "driver")), driver);

  const held = await call(history.getPassengerTransactions, { headers: auth(1, "passenger"), query: {} });
  assert.ok(held.body.some((p) => p.ride_id === ride && p.amount === "612.00" && p.status === "R"));

  const [{ id }] = await list(ride);
  await depart(ride);
  const codes = (await Promise.all([confirm(1, id), confirm(1, id)])).map((r) => r.code).sort();
  assert.deepEqual(codes, [200, 409]);
  assert.equal(Number(await balance(9, "driver")), driver + 510);
  const paid = await call(history.getTransactionsForRide, { headers: auth(9, "driver"), query: { rideId: ride } });
  assert.deepEqual(paid.body.map((t) => t.amount), ["510.00"]);
});

test("cash ride: only the fee is charged and the driver's balance is unchanged", options, async () => {
  await fund(1, 100);
  const ride = await postRide(300, true);
  const driver = await balance(9, "driver");
  assert.equal((await reserve(1, ride, 2)).code, 201);
  assert.equal(await balance(1), "20.00");
  const [{ id }] = await list(ride);
  await depart(ride);
  assert.equal((await confirm(1, id)).code, 200);
  assert.equal(await balance(9, "driver"), driver);
  assert.equal((await query("SELECT amount FROM transactions WHERE reservation_id = ?", [id]))[0].amount, "600.00");
});

test("insufficient funds change nothing and concurrent bookings cannot overdraw", options, async () => {
  const first = await postRide(100, false), second = await postRide(100, false);
  await fund(1, 119.99);
  const refused = await reserve(1, first, 1);
  assert.equal(refused.code, 402);
  assert.match(refused.body.error, /0\.01 MKD/);
  assert.equal(await freeSeats(first), 4);
  assert.deepEqual(await list(first), []);
  await fund(1, 120);
  const codes = (await Promise.all([reserve(1, first, 1), reserve(1, second, 1)])).map((r) => r.code).sort();
  assert.deepEqual(codes, [201, 402]);
  assert.equal(await balance(1), "0.00");
});

test("every way a proposal ends refunds exactly what was charged", options, async () => {
  for (const cash of [false, true]) {
    const endings = {
      decline: (ride, id) => asDriver(reservations.declineReservationProposal, id),
      withdraw: (ride, id) => withdraw(1, id),
      expire: () => jobs[0](),
      "ride deleted": (ride) => call(rides.deleteRide, { headers: auth(9, "driver"), params: { rideId: ride } }),
      "seats taken": async (ride) => { await fund(2, 1000); return reserve(2, ride, 3); },
    };
    for (const [name, end] of Object.entries(endings)) {
      await fund(1, 1000);
      const ride = await postRide(100, cash);
      jobs = [];
      await reserve(1, ride, 2, true);
      assert.equal(await balance(1), cash ? "920.00" : "760.00", name);
      const [{ id }] = await list(ride);
      await end(ride, id);
      assert.equal(await balance(1), "1000.00", `${name}, cash ${cash}`);
      assert.equal((await list(ride)).some((r) => r.id === id), false, name);
    }
  }
});

test("accepting a proposal does not charge twice", options, async () => {
  await fund(1, 500);
  const ride = await postRide(100, false);
  await reserve(1, ride, 1, true);
  await accept((await list(ride))[0].id);
  assert.equal(await balance(1), "380.00");
});

test("reservations from before the wallet refund and pay out nothing", options, async () => {
  const ride = await newRide(4);
  await query("UPDATE rides SET cash_payment = 0 WHERE id = ?", [ride]);
  await query("INSERT INTO reservations (ride_id, passenger_id, num_seats, status) VALUES (?, 1, 1, 'P'), (?, 2, 1, 'R')", [ride, ride]);
  const [proposal, reservation] = await list(ride);
  const before = [await balance(1), await balance(9, "driver")];
  assert.equal((await asDriver(reservations.declineReservationProposal, proposal.id)).code, 200);
  await depart(ride);
  assert.equal((await confirm(2, reservation.id)).code, 200);
  assert.deepEqual([await balance(1), await balance(9, "driver")], before);
});

test("a complaint keeps the payment held and proposals cannot be confirmed", options, async () => {
  await fund(1, 1000);
  const ride = await postRide(100, false);
  const driver = await balance(9, "driver");
  jobs = [];
  await reserve(1, ride, 1);
  await reserve(1, ride, 1, true);
  const [booked, proposal] = await list(ride);
  await depart(ride);
  assert.equal((await confirm(1, proposal.id)).code, 409);
  assert.equal((await complain(2, booked.id)).code, 403);
  assert.equal((await complain(1, booked.id)).code, 200);
  await jobs[0]();
  assert.equal((await confirm(1, booked.id)).code, 409);
  assert.equal(await balance(9, "driver"), driver);
});

test("arrival and complaints are refused before the departure time", options, async () => {
  await fund(1, 1000);
  const ride = await postRide(100, false);
  const driver = await balance(9, "driver");
  await reserve(1, ride, 1);
  const [{ id }] = await list(ride);
  assert.equal((await confirm(1, id)).code, 409);
  assert.equal((await complain(1, id)).code, 409);
  assert.equal((await list(ride))[0].status, "R");
  assert.deepEqual(await query("SELECT id FROM complaints WHERE ride_id = ?", [ride]), []);
  assert.equal(await balance(9, "driver"), driver);
  await depart(ride);
  assert.equal((await complain(1, id)).code, 200);
  assert.equal((await list(ride))[0].status, "I");
});

test("deposit is credited once, to the passenger who started it", options, async () => {
  await fund(1, 10.5); await fund(2, 0);
  const { body: request } = await startDeposit(1, 300);
  assert.equal(request.hash, sign(request));
  const result = approved(request);
  // The query no longer decides who is credited.
  const urls = await Promise.all([bankResult(result, { userId: "2" }), bankResult(result)]);
  for (const url of urls) assert.match(url, /deposit-success/);
  await bankResult(result);
  assert.equal(await balance(1), "310.50");
  assert.equal(await balance(2), "0.00");
  const shown = await call(deposits.getDeposits, { headers: auth(1, "passenger") });
  assert.deepEqual(shown.body.map((d) => d.amount), ["300.00"]);
});

test("forged, declined, altered and unknown payment results are rejected", options, async () => {
  await fund(1, 0);
  const { body: request } = await startDeposit(1, 300, { Response: "Approved", oid: "chosen", currency: 1 });
  assert.equal("Response" in request, false);
  assert.notEqual(request.oid, "chosen");
  const bad = [
    {}, { ...request, HASH: request.hash }, { ...approved(request), HASH: "x" },
    { ...approved(request), amount: "3000" }, approved(request, { Response: "Declined" }),
    approved(request, { currency: "840" }), approved(request, { amount: "600" }), approved(request, { oid: "unknown" }),
  ];
  for (const body of bad) assert.match(await bankResult(body), /deposit-failed/);
  assert.match(await bankResult(undefined), /deposit-failed/);
  assert.equal(await balance(1), "0.00");
  for (const amount of [-300, 0, 10, "abc", 300.5]) assert.equal((await startDeposit(1, amount)).code, 403);
});

test("withdrawals validate the amount and cannot overdraw", options, async () => {
  await query("UPDATE driver_accounts SET balance = 1000.50, bank_acc_num = '123' WHERE id = 9");
  const take = (amount) => call(withdrawals.requestWithdraw, { headers: auth(9, "driver"), body: { amount } });
  for (const amount of [-5, 0, "abc", null]) assert.equal((await take(amount)).code, 400);
  assert.equal((await take("1000.51")).code, 402);
  // 9 < 1000.50 must be compared as numbers, not text.
  assert.equal((await take(9)).code, 201);
  const codes = (await Promise.all([take(600), take(600)])).map((r) => r.code).sort();
  assert.deepEqual(codes, [201, 402]);
  assert.equal(await balance(9, "driver"), "391.50");
});

test("ride price must be a positive whole number", options, async () => {
  for (const price of [0, -10, 10.5, "abc", undefined])
    assert.equal((await call(rides.postRide, { headers: auth(9, "driver"), body: { date_time: "2099-01-01 10:00", price } })).code, 400);
});

test("saved times are read back as the current time", options, async () => {
  const recent = (value) => assert.ok(Math.abs(new Date(value) - Date.now()) < 60000, String(value));
  await fund(1, 1000);
  const ride = await postRide(100, false);
  assert.equal(new Date((await query("SELECT date_time FROM rides WHERE id = ?", [ride]))[0].date_time).getHours(), 10);
  await reserve(1, ride, 1);
  await depart(ride);
  assert.equal((await confirm(1, (await list(ride))[0].id)).code, 200);
  await startDeposit(1, 300);
  await query("UPDATE driver_accounts SET balance = 1000, bank_acc_num = '1' WHERE id = 9");
  const withdrawal = await call(withdrawals.requestWithdraw, { headers: auth(9, "driver"), body: { amount: 100 } });
  assert.equal(withdrawal.code, 201, JSON.stringify(withdrawal.body));
  for (const table of ["transactions", "deposits", "withdrawals"])
    recent((await query(`SELECT date_time FROM ${table} ORDER BY id DESC LIMIT 1`))[0].date_time);
});
