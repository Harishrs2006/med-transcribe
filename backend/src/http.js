"use strict";

const { verifyToken } = require("./auth");

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Read a positive integer id from a route parameter. */
function parseId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, "Not found");
  return id;
}

/** Express middleware: require "Authorization: Bearer <token>" and load the user. */
function requireAuth(db, config) {
  const find = db.prepare("SELECT id, email, created_at FROM users WHERE id = ?");
  return (req, _res, next) => {
    const header = req.get("authorization") || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    if (!token) throw new HttpError(401, "Sign in to continue");
    let id;
    try {
      id = verifyToken(token, config);
    } catch {
      throw new HttpError(401, "Your session has expired. Sign in again.");
    }
    const user = find.get(id);
    if (!user) throw new HttpError(401, "Your session has expired. Sign in again.");
    req.user = user;
    next();
  };
}

/** Record who did what. Never store transcript text or patient details here. */
function audit(db, userId, action, entity = null, entityId = null) {
  db.prepare("INSERT INTO audit_log (user_id, action, entity, entity_id) VALUES (?, ?, ?, ?)").run(userId, action, entity, entityId);
}

function cleanText(value, { max, required = false, label }) {
  const text = String(value ?? "").trim();
  if (required && !text) throw new HttpError(400, `${label} is required`);
  if (text.length > max) throw new HttpError(400, `${label} must be ${max} characters or fewer`);
  return text;
}

/** Turn a user's search text into a safe SQLite full-text query, or null if there is nothing to search. */
function ftsQuery(text) {
  const words = String(text ?? "").match(/[\p{L}\p{N}']+/gu);
  if (!words || !words.length) return null;
  return words.slice(0, 8).map((w) => `"${w.replace(/"/g, "")}"*`).join(" ");
}

module.exports = { HttpError, parseId, requireAuth, audit, cleanText, ftsQuery };
