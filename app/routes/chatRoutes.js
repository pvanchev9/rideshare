const express = require("express");
const jwt = require("jsonwebtoken");

// Shared identity determines membership, never a client-supplied sender/role.
const membership = `FROM reservations r
  JOIN rides ride ON ride.id = r.ride_id
  JOIN passenger_accounts p ON p.id = r.passenger_id
  JOIN driver_accounts d ON d.id = ride.driver_id
  JOIN user_accounts passenger ON passenger.id = p.user_id
  JOIN user_accounts driver ON driver.id = d.user_id`;
const allowed = `(p.user_id = ? OR d.user_id = ?)`;
const positiveID = value => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0;

function createChatRouter(db) {
  const router = express.Router();
  router.use((req, res, next) => {
    try {
      const token = (req.headers.authorization || "").replace(/^Bearer /i, "");
      const claims = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
      if (!positiveID(claims.accountId)) throw new Error("Missing shared identity");
      req.accountId = Number(claims.accountId);
      res.set("Cache-Control", "no-store");
      next();
    } catch {
      res.status(401).json({ error: "Please log in again to use chat." });
    }
  });

  router.get("/", async (req, res) => {
    const id = req.accountId;
    const [rows] = await db.query(`SELECT r.id, ride.id AS ride_id, r.status,
      CASE WHEN p.user_id = ? THEN driver.name ELSE passenger.name END AS partner_name,
      (SELECT body FROM ride_chat_messages WHERE reservation_id = r.id ORDER BY id DESC LIMIT 1) AS preview,
      (SELECT COUNT(*) FROM ride_chat_messages m WHERE m.reservation_id = r.id
        AND m.sender_id <> ? AND m.id > COALESCE(cr.last_message_id, 0)) AS unread
      ${membership}
      LEFT JOIN ride_chat_reads cr ON cr.reservation_id = r.id AND cr.user_id = ?
      WHERE ${allowed} AND r.status IN ('P', 'R', 'C')
      ORDER BY COALESCE((SELECT MAX(id) FROM ride_chat_messages WHERE reservation_id = r.id), 0) DESC, r.id DESC`, [id, id, id, id, id]);
    res.json(rows.map(row => ({ ...row, id: Number(row.id), ride_id: Number(row.ride_id), unread: Number(row.unread) })));
  });

  router.use("/:id", async (req, res, next) => {
    if (!positiveID(req.params.id)) return res.status(400).json({ error: "Invalid conversation." });
    const [rows] = await db.query(`SELECT r.status ${membership}
      WHERE r.id = ? AND ${allowed} AND r.status IN ('P', 'R', 'C')`, [req.params.id, req.accountId, req.accountId]);
    if (!rows.length) return res.status(404).json({ error: "Conversation is unavailable." });
    req.chatId = Number(req.params.id);
    next();
  });

  router.get("/:id/messages", async (req, res) => {
    const after = req.query.after ?? "0";
    if (after !== "0" && !positiveID(after)) return res.status(400).json({ error: "Invalid message cursor." });
    const [rows] = await db.query(`SELECT id, body, created_at, sender_id = ? AS mine
      FROM ride_chat_messages WHERE reservation_id = ? AND id > ? ORDER BY id LIMIT 100`, [req.accountId, req.chatId, Number(after)]);
    res.json(rows.map(row => ({ ...row, mine: Boolean(row.mine), created_at: new Date(row.created_at).toISOString() })));
  });

  router.post("/:id/messages", async (req, res) => {
    const { body, client_id: clientId } = req.body || {};
    if (typeof body !== "string" || !body.trim() || body.length > 2000 ||
        typeof clientId !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(clientId)) {
      return res.status(400).json({ error: "Enter a message of 1–2000 characters and a valid message ID." });
    }
    // Same client ID can be safely retried after a timeout without duplicate text.
    await db.query(`INSERT INTO ride_chat_messages (reservation_id, sender_id, client_id, body)
      VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = LAST_INSERT_ID(id)`, [req.chatId, req.accountId, clientId, body.trim()]);
    res.status(201).json({ message: "Message sent." });
  });

  router.post("/:id/read", async (req, res) => {
    const last = req.body?.last_message_id;
    if (!positiveID(last)) return res.status(400).json({ error: "Invalid message ID." });
    // Only acknowledge a real message in this conversation, never a future ID.
    await db.query(`INSERT INTO ride_chat_reads (reservation_id, user_id, last_message_id)
      SELECT reservation_id, ?, id FROM ride_chat_messages WHERE reservation_id = ? AND id = ?
      ON DUPLICATE KEY UPDATE last_message_id = GREATEST(last_message_id, VALUES(last_message_id))`, [req.accountId, req.chatId, Number(last)]);
    res.json({ message: "Read status updated." });
  });
  router.use((error, req, res, next) => {
    console.error("Chat request failed:", error.code || error.name);
    res.status(500).json({ error: "Chat is unavailable. Please try again." });
  });
  return router;
}
module.exports = { createChatRouter };
