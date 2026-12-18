"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { transaction } = require("./db");
const { transcribeFile } = require("./asr");

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 15_000;

/**
 * Works through queued recordings one at a time (transcription uses every CPU core).
 * Safe to restart: anything left "processing" by a crash is put back in the queue.
 */
class Worker {
  constructor({ db, config, transcribe = transcribeFile, retryDelayMs = RETRY_DELAY_MS }) {
    this.db = db;
    this.config = config;
    this.transcribe = transcribe;
    this.retryDelayMs = retryDelayMs;
    this.running = false;
    this.again = false;
    this.timers = new Set();
    this.stopped = false;
  }

  start() {
    this.db.prepare("UPDATE encounters SET status = 'queued', updated_at = datetime('now') WHERE status = 'processing'").run();
    this.purgeExpiredAudio();
    const daily = setInterval(() => this.purgeExpiredAudio(), 6 * 60 * 60 * 1000);
    daily.unref();
    this.timers.add(daily);
    this.kick();
  }

  stop() {
    this.stopped = true;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
  }

  /** Ask the worker to look for work. Returns a promise that settles when the queue is empty. */
  kick() {
    if (this.stopped) return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.current;
    }
    this.running = true;
    this.current = (async () => {
      try {
        do {
          this.again = false;
          let id;
          while ((id = this.claim())) await this.process(id);
        } while (this.again && !this.stopped);
      } finally {
        this.running = false;
      }
    })();
    return this.current;
  }

  claim() {
    const row = this.db
      .prepare(
        `UPDATE encounters SET status = 'processing', attempts = attempts + 1, error = NULL, updated_at = datetime('now')
         WHERE id = (SELECT id FROM encounters WHERE status = 'queued' ORDER BY id LIMIT 1)
         RETURNING id`,
      )
      .get();
    return row ? row.id : null;
  }

  async process(id) {
    const enc = this.db.prepare("SELECT * FROM encounters WHERE id = ?").get(id);
    if (!enc || !enc.audio_path) return this.fail(id, "The audio file is missing");
    const filePath = path.join(this.config.dataDir, "audio", enc.audio_path);
    if (!fs.existsSync(filePath)) return this.fail(id, "The audio file is missing");

    try {
      const result = await this.transcribe({
        asrUrl: this.config.asrUrl,
        filePath,
        mime: enc.audio_mime,
        language: enc.language_hint,
        termsHint: enc.terms_hint,
        timeoutMs: this.config.asrTimeoutMs,
      });
      this.save(id, result);
    } catch (error) {
      if (error.retryable && enc.attempts < MAX_ATTEMPTS) {
        this.db.prepare("UPDATE encounters SET status = 'queued', error = ?, updated_at = datetime('now') WHERE id = ?").run(String(error.message).slice(0, 500), id);
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          this.kick();
        }, this.retryDelayMs);
        timer.unref();
        this.timers.add(timer);
        return;
      }
      this.fail(id, error.message);
    }
  }

  save(id, result) {
    transaction(this.db, () => {
      this.db.prepare("DELETE FROM segments WHERE encounter_id = ?").run(id);
      this.db.prepare("DELETE FROM corrections WHERE encounter_id = ?").run(id);
      const insertSegment = this.db.prepare("INSERT INTO segments (encounter_id, idx, start, end, text, raw_text) VALUES (?, ?, ?, ?, ?, ?)");
      const insertCorrection = this.db.prepare("INSERT INTO corrections (encounter_id, segment_idx, original, replacement, start, end, score) VALUES (?, ?, ?, ?, ?, ?, ?)");
      result.segments.forEach((s, idx) => insertSegment.run(id, idx, s.start, s.end, s.text, s.raw_text ?? s.text));
      for (const c of result.corrections ?? []) {
        insertCorrection.run(id, c.segment_id, c.original, c.replacement, c.start, c.end, c.score);
      }
      this.db
        .prepare("UPDATE encounters SET status = 'done', error = NULL, language = ?, duration = ?, model = ?, updated_at = datetime('now') WHERE id = ?")
        .run(result.language ?? null, result.duration ?? null, result.model ?? null, id);
    });
  }

  fail(id, message) {
    this.db.prepare("UPDATE encounters SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?").run(String(message).slice(0, 500), id);
  }

  /** Delete audio files older than the retention period. The transcript is kept. */
  purgeExpiredAudio() {
    const days = this.config.retentionDays;
    if (!days || days <= 0) return 0;
    const rows = this.db
      .prepare("SELECT id, audio_path FROM encounters WHERE audio_path IS NOT NULL AND created_at < datetime('now', ?) AND status IN ('done','failed')")
      .all(`-${days} days`);
    for (const row of rows) {
      fs.rmSync(path.join(this.config.dataDir, "audio", row.audio_path), { force: true });
      this.db.prepare("UPDATE encounters SET audio_path = NULL, audio_deleted_at = datetime('now') WHERE id = ?").run(row.id);
    }
    return rows.length;
  }
}

module.exports = { Worker, MAX_ATTEMPTS };
