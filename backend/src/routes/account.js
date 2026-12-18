"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Router } = require("express");
const { hashPassword, verifyPassword, signToken, validateCredentials } = require("../auth");
const { HttpError, audit } = require("../http");

function accountRoutes({ db, config, auth, limiter }) {
  const router = Router();

  router.post("/auth/register", limiter, async (req, res) => {
    const creds = validateCredentials(req.body);
    if (creds.error) throw new HttpError(400, creds.error);
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(creds.email)) throw new HttpError(409, "An account with this email already exists");
    const hash = await hashPassword(creds.password);
    const { lastInsertRowid } = db.prepare("INSERT INTO users (email, password_hash) VALUES (?, ?)").run(creds.email, hash);
    const user = { id: Number(lastInsertRowid), email: creds.email };
    audit(db, user.id, "register");
    res.status(201).json({ token: signToken(user, config), user });
  });

  router.post("/auth/login", limiter, async (req, res) => {
    const email = String(req.body?.email ?? "").trim().toLowerCase();
    const row = db.prepare("SELECT id, email, password_hash FROM users WHERE email = ?").get(email);
    // Run the same work whether or not the account exists, so timing does not reveal which emails are registered.
    const ok = await verifyPassword(String(req.body?.password ?? ""), row ? row.password_hash : "scrypt$00$00");
    if (!row || !ok) throw new HttpError(401, "Email or password is incorrect");
    audit(db, row.id, "login");
    res.json({ token: signToken(row, config), user: { id: row.id, email: row.email } });
  });

  router.get("/me", auth, (req, res) => res.json({ user: req.user }));

  /** Everything the account holds, as one JSON file. */
  router.get("/me/export", auth, (req, res) => {
    const uid = req.user.id;
    const encounters = db.prepare("SELECT * FROM encounters WHERE user_id = ?").all(uid).map((e) => {
      const { audio_path, ...rest } = e;
      return {
        ...rest,
        segments: db.prepare("SELECT idx, start, end, text, raw_text, edited FROM segments WHERE encounter_id = ? ORDER BY idx").all(e.id),
        corrections: db.prepare("SELECT segment_idx, original, replacement, accepted FROM corrections WHERE encounter_id = ?").all(e.id),
        notes: db.prepare("SELECT provider, content, created_at FROM notes WHERE encounter_id = ?").all(e.id).map((n) => ({ ...n, content: JSON.parse(n.content) })),
      };
    });
    audit(db, uid, "export_account");
    res.setHeader("Content-Disposition", 'attachment; filename="my-data.json"');
    res.json({
      exportedAt: new Date().toISOString(),
      user: req.user,
      patients: db.prepare("SELECT id, name, age, sex, medications, created_at FROM patients WHERE user_id = ?").all(uid),
      encounters,
      activity: db.prepare("SELECT action, entity, entity_id, at FROM audit_log WHERE user_id = ? ORDER BY id").all(uid),
    });
  });

  /** Delete the account, every record and every audio file. Needs the password again. */
  router.delete("/me", auth, async (req, res) => {
    const row = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(req.user.id);
    if (!(await verifyPassword(String(req.body?.password ?? ""), row.password_hash))) throw new HttpError(403, "Password is incorrect");
    for (const e of db.prepare("SELECT audio_path FROM encounters WHERE user_id = ? AND audio_path IS NOT NULL").all(req.user.id)) {
      fs.rmSync(path.join(config.dataDir, "audio", e.audio_path), { force: true });
    }
    audit(db, req.user.id, "delete_account");
    db.prepare("DELETE FROM users WHERE id = ?").run(req.user.id);
    res.status(204).end();
  });

  return router;
}

module.exports = { accountRoutes };
