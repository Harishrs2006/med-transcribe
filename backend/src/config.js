"use strict";

const crypto = require("node:crypto");
const path = require("node:path");

function int(name, fallback) {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) ? value : fallback;
}

/** Read settings from the environment. Pass overrides in tests. */
function loadConfig(overrides = {}) {
  const production = process.env.NODE_ENV === "production";
  let jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    if (production) throw new Error("JWT_SECRET must be set when NODE_ENV=production");
    // A fresh random secret per run: fine for development, tokens stop working after a restart.
    jwtSecret = crypto.randomBytes(32).toString("hex");
  }

  return {
    production,
    port: int("PORT", 5000),
    jwtSecret,
    tokenHours: int("TOKEN_HOURS", 12),
    dataDir: process.env.DATA_DIR || path.join(__dirname, "..", "data"),
    dbFile: process.env.DB_FILE || null, // null means <dataDir>/app.db
    asrUrl: process.env.ASR_URL || "http://127.0.0.1:8000",
    asrTimeoutMs: int("ASR_TIMEOUT_MS", 30 * 60 * 1000),
    maxAudioMb: int("MAX_AUDIO_MB", 100),
    retentionDays: int("RETENTION_DAYS", 30), // audio older than this is deleted; transcripts stay
    corsOrigins: (process.env.CORS_ORIGINS || "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean),
    noteProvider: process.env.NOTE_PROVIDER || "extractive", // extractive | ollama | gemini
    ollamaUrl: process.env.OLLAMA_URL || "http://127.0.0.1:11434",
    ollamaModel: process.env.OLLAMA_MODEL || "llama3.1:8b",
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    termsFile: process.env.TERMS_FILE || path.join(__dirname, "..", "..", "asr-service", "data", "medical_terms.txt"),
    rateLimit: true,
    startWorker: true,
    ...overrides,
  };
}

module.exports = { loadConfig };
