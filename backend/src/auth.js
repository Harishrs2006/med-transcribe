"use strict";

const crypto = require("node:crypto");
const { promisify } = require("node:util");
const jwt = require("jsonwebtoken");

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

/** Hash a password as "scrypt$<salt>$<hash>" (hex). */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

async function verifyPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function signToken(user, config) {
  return jwt.sign({ sub: String(user.id) }, config.jwtSecret, { expiresIn: `${config.tokenHours}h`, algorithm: "HS256" });
}

function verifyToken(token, config) {
  const payload = jwt.verify(token, config.jwtSecret, { algorithms: ["HS256"] });
  return Number(payload.sub);
}

function validateCredentials(body) {
  const email = String(body?.email ?? "").trim().toLowerCase();
  const password = String(body?.password ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { error: "Enter a valid email address" };
  if (password.length < 10) return { error: "Password must be at least 10 characters" };
  if (password.length > 200) return { error: "Password is too long" };
  return { email, password };
}

module.exports = { hashPassword, verifyPassword, signToken, verifyToken, validateCredentials };
