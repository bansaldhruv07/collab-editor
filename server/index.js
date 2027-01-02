const express = require("express");
const http = require("http");
const cors = require("cors");
const mongoose = require("mongoose");
const { Server } = require("socket.io");
const morgan = require("morgan");
const helmet = require("helmet");
const mongoSanitize = require("express-mongo-sanitize");
require("dotenv").config();
const userRoutes = require("./routes/users");
const connectDB = require("./config/db");
const authRoutes = require("./routes/auth");
const documentRoutes = require("./routes/documents");
const notificationRoutes = require("./routes/notifications");
const shareLinkRoutes = require("./routes/shareLinks");
const { initializeSocket } = require("./src/socket");
const { flushAll } = require("./src/persistence");
const { errorHandler, notFound } = require("./middleware/errorHandler");
const { apiLimiter, authLimiter } = require("./middleware/rateLimiter");
const cleanupTrash = require("./jobs/cleanupTrash");
const { migrateVersions } = require("./utils/migrateVersions");
const { migratePlainText } = require("./utils/migratePlainText");
const folderRoutes = require("./routes/folders");
const assetRoutes = require("./routes/assets");
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  // Largest single message a client may send. A bigger one closes that connection, so one client cannot
  // make the server buffer megabytes at a time. Edits are small; this only bounds saves and pasted content.
  maxHttpBufferSize: 1_000_000,
  cors: {
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    methods: ["GET", "POST"],
    credentials: true,
  },
});
const connected = connectDB();
app.use(helmet());
if (process.env.NODE_ENV !== "production") {
  app.use(morgan("dev"));
}
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173",
    credentials: true,
  }),
);
app.use(express.json({ limit: "10mb" }));
app.use(mongoSanitize());
app.use("/api", apiLimiter);
app.use("/api/auth", authLimiter);
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),
    environment: process.env.NODE_ENV || "development",
    database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
  });
});
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/documents", documentRoutes(io));
app.use("/api/folders", folderRoutes);
app.use("/api", assetRoutes);
app.use("/api", shareLinkRoutes(io));
app.use("/api/notifications", notificationRoutes);
initializeSocket(io);
app.use(notFound);
app.use(errorHandler);

setInterval(cleanupTrash, 24 * 60 * 60 * 1000);

const PORT = process.env.PORT || 5000;
// No request is taken until data written by an earlier release has been brought up to date.
connected
  .then(migrateVersions)
  .then(migratePlainText)
  .then(() => {
    // After the move above, so that it never deletes a document whose versions are being copied.
    void cleanupTrash();
    server.listen(PORT, () => {
      console.log(
        `Server running in ${process.env.NODE_ENV || "development"} mode on port ${PORT}`,
      );
    });
  })
  .catch((error) => {
    console.error(`Startup failed: ${error.message}`);
    process.exit(1);
  });
// A deploy or restart sends SIGTERM. Edits are saved a couple of seconds after typing stops, so without this the
// last few seconds of everyone's typing would be lost every time the server is replaced.
// Only when run directly: importing this file (as the tests do) must not install process-wide handlers.
if (require.main === module) {
  let stopping = false;
  const shutDown = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal} received: saving open documents before exiting`);
    const failed = await flushAll();
    if (failed > 0) console.error(`${failed} document(s) could not be saved`);
    server.close();
    process.exit(failed > 0 ? 1 : 0);
  };
  process.once("SIGTERM", () => void shutDown("SIGTERM"));
  process.once("SIGINT", () => void shutDown("SIGINT"));
}

module.exports = { app, server, io };
