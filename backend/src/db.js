"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

// Each migration runs once, in order. Add new ones to the end; never edit an old one.
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE patients (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    age INTEGER,
    sex TEXT,
    medications TEXT NOT NULL DEFAULT '',  -- comma separated; used as speech hints
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE encounters (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
    title TEXT NOT NULL DEFAULT 'Consultation',
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','done','failed')),
    error TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    audio_path TEXT,
    audio_bytes INTEGER,
    audio_mime TEXT,
    audio_deleted_at TEXT,
    language_hint TEXT,
    terms_hint TEXT NOT NULL DEFAULT '',
    language TEXT,
    duration REAL,
    model TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX encounters_user ON encounters(user_id, created_at DESC);
  CREATE INDEX encounters_status ON encounters(status, created_at);

  CREATE TABLE segments (
    id INTEGER PRIMARY KEY,
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    idx INTEGER NOT NULL,
    start REAL NOT NULL,
    end REAL NOT NULL,
    text TEXT NOT NULL,
    raw_text TEXT NOT NULL,
    edited INTEGER NOT NULL DEFAULT 0,
    UNIQUE (encounter_id, idx)
  );

  CREATE TABLE corrections (
    id INTEGER PRIMARY KEY,
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    segment_idx INTEGER NOT NULL,
    original TEXT NOT NULL,
    replacement TEXT NOT NULL,
    start INTEGER NOT NULL,   -- character offsets inside the segment's raw_text
    end INTEGER NOT NULL,
    score REAL NOT NULL,
    accepted INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    encounter_id INTEGER NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    content TEXT NOT NULL,    -- JSON
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    user_id INTEGER,
    action TEXT NOT NULL,
    entity TEXT,
    entity_id INTEGER,
    at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX audit_user ON audit_log(user_id, at DESC);

  CREATE VIRTUAL TABLE segments_fts USING fts5(text, content='segments', content_rowid='id');
  CREATE TRIGGER segments_ai AFTER INSERT ON segments BEGIN
    INSERT INTO segments_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER segments_ad AFTER DELETE ON segments BEGIN
    INSERT INTO segments_fts(segments_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  CREATE TRIGGER segments_au AFTER UPDATE OF text ON segments BEGIN
    INSERT INTO segments_fts(segments_fts, rowid, text) VALUES ('delete', old.id, old.text);
    INSERT INTO segments_fts(rowid, text) VALUES (new.id, new.text);
  END;
  `,
];

/** Open the database (a file, or ":memory:") and bring it up to date. */
function openDatabase(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)");
  const row = db.prepare("SELECT version FROM schema_version").get();
  let version = row ? row.version : 0;
  if (!row) db.prepare("INSERT INTO schema_version (version) VALUES (0)").run();

  for (; version < MIGRATIONS.length; version++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[version]);
      db.prepare("UPDATE schema_version SET version = ?").run(version + 1);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return db;
}

/** Run fn inside a transaction; roll back if it throws. */
function transaction(db, fn) {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

module.exports = { openDatabase, transaction, MIGRATIONS };
