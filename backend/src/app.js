"use strict";

const cors = require("cors");
const express = require("express");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const multer = require("multer");
const { asrHealth } = require("./asr");
const { HttpError, requireAuth } = require("./http");
const { accountRoutes } = require("./routes/account");
const { encounterRoutes } = require("./routes/encounters");
const { patientRoutes } = require("./routes/patients");

/** Build the Express app. Dependencies are passed in so tests can supply their own. */
function createApp({ config, db, worker, fetchImpl = fetch }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.production ? 1 : false);

  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        // Allow tools without an Origin header (curl, tests) and the configured web app origins.
        cb(null, !origin || config.corsOrigins.includes(origin));
      },
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  const passThrough = (_req, _res, next) => next();
  const limiter = (max) => (config.rateLimit ? rateLimit({ windowMs: 15 * 60 * 1000, max, standardHeaders: "draft-7", legacyHeaders: false, message: { error: "Too many requests. Try again later." } }) : passThrough);
  const auth = requireAuth(db, config);

  const api = express.Router();
  api.use(limiter(1000));

  api.get("/health", async (_req, res) => {
    res.json({ status: "ok", asr: await asrHealth(config.asrUrl, fetchImpl) });
  });
  api.use(accountRoutes({ db, config, auth, limiter: limiter(30) }));
  api.use("/patients", patientRoutes({ db, auth }));
  api.use("/encounters", encounterRoutes({ db, config, auth, worker, fetchImpl }));
  app.use("/api", api);

  app.use((_req, _res, next) => next(new HttpError(404, "Not found")));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    let status = err.status || 500;
    let message = err.message;
    if (err instanceof multer.MulterError) status = 400;
    if (err.type === "entity.parse.failed") {
      status = 400;
      message = "The request body is not valid JSON";
    }
    if (status >= 500) {
      console.error(err);
      message = "Something went wrong on the server";
    }
    res.status(status).json({ error: message });
  });

  return app;
}

module.exports = { createApp };
