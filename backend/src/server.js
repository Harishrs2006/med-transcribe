"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createApp } = require("./app");
const { loadConfig } = require("./config");
const { openDatabase } = require("./db");
const { Worker } = require("./worker");

const config = loadConfig();
fs.mkdirSync(path.join(config.dataDir, "audio"), { recursive: true });
const db = openDatabase(config.dbFile || path.join(config.dataDir, "app.db"));
const worker = new Worker({ db, config });
const app = createApp({ config, db, worker });

const server = app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port}`);
  console.log(`Speech service: ${config.asrUrl}`);
  if (!process.env.JWT_SECRET) console.warn("JWT_SECRET is not set: using a random secret, so sign-ins end when the server restarts.");
  if (config.noteProvider === "gemini") console.warn("Notes are sent to Google's API. Do not use real patient data.");
  worker.start();
});

function shutdown() {
  worker.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
