const express = require("express");
const dotenv = require("dotenv");
const cors = require("cors");

const dbCon = require("./db");

// Route imports
const geoLocationRoutes = require("./routes/geoLocationRoutes");
const authRoutes = require("./routes/authRoutes");
const ridesRoutes = require("./routes/ridesRoutes");
const walletRoutes = require("./routes/walletRoutes");
const reviewsRoutes = require("./routes/reviewsRoutes");
const reservationRoutes = require("./routes/reservationRoutes");
const complaintRoutes = require("./routes/complaintRoutes");
const supportRoutes = require("./routes/supportRoutes");

dotenv.config();

const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "PUT", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
const port = process.env.PORT || 3000;

// Test the pool without holding a connection for the lifetime of the process.
dbCon
  .getConnection()
  .then((connection) => {
    connection.release();
    console.log("Database connected successfully");
  })
  .catch((error) => console.error("Error connecting to database:", error.message));

app.get("/health", async (_req, res) => {
  try {
    await dbCon.query("SELECT 1");
    res.status(200).json({ status: "ok" });
  } catch (error) {
    res.status(503).json({ status: "unavailable" });
  }
});

// Routes
app.use("/locations", geoLocationRoutes);
app.use("/auth", authRoutes);
app.use("/rides", ridesRoutes);
app.use("/wallet", walletRoutes);
app.use("/reviews", reviewsRoutes);
app.use("/reservations", reservationRoutes);
app.use("/complaints", complaintRoutes);
app.use("/support", supportRoutes);
app.use("/chat", require("./routes/chatRoutes").createChatRouter(dbCon));

app.listen(port, () => {
  console.log(`[server]: Server is running at http://localhost:${port}`);
});
