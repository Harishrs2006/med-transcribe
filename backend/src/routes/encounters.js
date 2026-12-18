"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Router } = require("express");
const multer = require("multer");
const { HttpError, parseId, audit, cleanText, ftsQuery } = require("../http");
const { sniffAudio, applyCorrections } = require("../services/audio");
const { exportTranscript, noteToText } = require("../services/exporters");
const { generateNote } = require("../services/notes");
const { loadTerms } = require("../services/terms");

const FORMATS = new Set(["txt", "vtt", "srt", "json", "html"]);
const NOTE_PROVIDERS = new Set(["extractive", "ollama", "gemini"]);

function encounterRoutes({ db, config, auth, worker, fetchImpl = fetch }) {
  const router = Router();
  router.use(auth);

  const audioDir = path.join(config.dataDir, "audio");
  fs.mkdirSync(audioDir, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({
      destination: audioDir,
      filename: (_req, _file, cb) => cb(null, `${crypto.randomUUID()}.bin`),
    }),
    limits: { fileSize: config.maxAudioMb * 1024 * 1024, files: 1 },
  }).single("audio");

  const owned = (req, id = req.params.id) => {
    const row = db.prepare("SELECT * FROM encounters WHERE id = ? AND user_id = ?").get(parseId(id), req.user.id);
    if (!row) throw new HttpError(404, "Recording not found");
    return row;
  };
  const publicEncounter = ({ audio_path, ...rest }) => ({ ...rest, has_audio: Boolean(audio_path) });
  const segmentsOf = (id) => db.prepare("SELECT idx, start, end, text, raw_text, edited FROM segments WHERE encounter_id = ? ORDER BY idx").all(id);
  const termsFile = config.termsFile;

  // ---- upload -------------------------------------------------------------------------

  router.post("/", (req, res, next) => {
    upload(req, res, (error) => {
      if (error) return next(error.code === "LIMIT_FILE_SIZE" ? new HttpError(413, `Audio is larger than ${config.maxAudioMb} MB`) : error);
      try {
        const file = req.file;
        if (!file) throw new HttpError(400, "Attach an audio recording in the 'audio' field");
        const discard = () => fs.rmSync(file.path, { force: true });
        try {
          const fd = fs.openSync(file.path, "r");
          const head = Buffer.alloc(16);
          fs.readSync(fd, head, 0, 16, 0);
          fs.closeSync(fd);
          const mime = sniffAudio(head);
          if (!mime) throw new HttpError(415, "That file is not a supported audio recording (use wav, mp3, ogg, flac, m4a or webm)");

          const title = cleanText(req.body.title, { max: 120, label: "Title" }) || "Consultation";
          const language = String(req.body.language ?? "").trim().toLowerCase();
          if (language && !/^[a-z]{2,3}$/.test(language)) throw new HttpError(400, "Language must be a short code such as en or hi");
          let patientId = null;
          let hints = cleanText(req.body.terms, { max: 500, label: "Terms" });
          if (req.body.patientId) {
            const patient = db.prepare("SELECT id, medications FROM patients WHERE id = ? AND user_id = ?").get(parseId(req.body.patientId), req.user.id);
            if (!patient) throw new HttpError(404, "Patient not found");
            patientId = patient.id;
            hints = [patient.medications, hints].filter(Boolean).join(", ");
          }

          const { lastInsertRowid } = db
            .prepare(
              `INSERT INTO encounters (user_id, patient_id, title, audio_path, audio_bytes, audio_mime, language_hint, terms_hint)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(req.user.id, patientId, title, path.basename(file.path), file.size, mime, language || null, hints);
          const id = Number(lastInsertRowid);
          audit(db, req.user.id, "upload_recording", "encounter", id);
          worker.kick();
          res.status(202).json({ encounter: publicEncounter(db.prepare("SELECT * FROM encounters WHERE id = ?").get(id)) });
        } catch (inner) {
          discard();
          throw inner;
        }
      } catch (e) {
        next(e);
      }
    });
  });

  // ---- list and search ------------------------------------------------------------------

  router.get("/", (req, res) => {
    const where = ["e.user_id = ?"];
    const params = [req.user.id];
    if (req.query.patientId) {
      where.push("e.patient_id = ?");
      params.push(parseId(req.query.patientId));
    }
    if (req.query.status) {
      where.push("e.status = ?");
      params.push(String(req.query.status));
    }
    const q = ftsQuery(req.query.q);
    if (req.query.q && q) {
      where.push("e.id IN (SELECT s.encounter_id FROM segments s JOIN segments_fts ON segments_fts.rowid = s.id WHERE segments_fts MATCH ?)");
      params.push(q);
    }
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const rows = db
      .prepare(
        `SELECT e.*, p.name AS patient_name FROM encounters e LEFT JOIN patients p ON p.id = e.patient_id
         WHERE ${where.join(" AND ")} ORDER BY e.created_at DESC, e.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset);
    res.json({ encounters: rows.map(publicEncounter) });
  });

  router.get("/search", (req, res) => {
    const q = ftsQuery(req.query.q);
    if (!q) return res.json({ results: [] });
    const results = db
      .prepare(
        `SELECT s.encounter_id, s.idx, s.start, e.title,
                snippet(segments_fts, 0, '[[', ']]', '…', 14) AS snippet
         FROM segments_fts
         JOIN segments s ON s.id = segments_fts.rowid
         JOIN encounters e ON e.id = s.encounter_id
         WHERE segments_fts MATCH ? AND e.user_id = ?
         ORDER BY rank LIMIT 50`,
      )
      .all(q, req.user.id);
    res.json({ results });
  });

  // ---- one recording ------------------------------------------------------------------------

  router.get("/:id", (req, res) => {
    const enc = owned(req);
    const note = db.prepare("SELECT id, provider, content, created_at FROM notes WHERE encounter_id = ? ORDER BY id DESC LIMIT 1").get(enc.id);
    res.json({
      encounter: publicEncounter(enc),
      segments: segmentsOf(enc.id),
      corrections: db.prepare("SELECT id, segment_idx, original, replacement, start, end, score, accepted FROM corrections WHERE encounter_id = ? ORDER BY segment_idx, start").all(enc.id),
      note: note ? { ...note, content: JSON.parse(note.content) } : null,
    });
  });

  router.get("/:id/audio", (req, res) => {
    const enc = owned(req);
    if (!enc.audio_path) throw new HttpError(404, "The audio for this recording has been deleted");
    res.setHeader("Cache-Control", "private, no-store");
    res.type(enc.audio_mime || "application/octet-stream");
    res.sendFile(path.join(audioDir, enc.audio_path), { dotfiles: "allow" });
  });

  router.patch("/:id", (req, res) => {
    const enc = owned(req);
    const title = req.body?.title !== undefined ? cleanText(req.body.title, { max: 120, required: true, label: "Title" }) : enc.title;
    let patientId = enc.patient_id;
    if (req.body?.patientId !== undefined) {
      if (req.body.patientId === null || req.body.patientId === "") patientId = null;
      else {
        const p = db.prepare("SELECT id FROM patients WHERE id = ? AND user_id = ?").get(parseId(req.body.patientId), req.user.id);
        if (!p) throw new HttpError(404, "Patient not found");
        patientId = p.id;
      }
    }
    db.prepare("UPDATE encounters SET title = ?, patient_id = ?, updated_at = datetime('now') WHERE id = ?").run(title, patientId, enc.id);
    res.json({ encounter: publicEncounter(db.prepare("SELECT * FROM encounters WHERE id = ?").get(enc.id)) });
  });

  router.delete("/:id", (req, res) => {
    const enc = owned(req);
    if (enc.status === "processing") throw new HttpError(409, "This recording is being transcribed right now. Try again in a minute.");
    if (enc.audio_path) fs.rmSync(path.join(audioDir, enc.audio_path), { force: true });
    db.prepare("DELETE FROM encounters WHERE id = ?").run(enc.id);
    audit(db, req.user.id, "delete_recording", "encounter", enc.id);
    res.status(204).end();
  });

  router.post("/:id/retry", (req, res) => {
    const enc = owned(req);
    if (!["failed", "done"].includes(enc.status)) throw new HttpError(409, "This recording is already waiting or being transcribed");
    if (!enc.audio_path) throw new HttpError(409, "The audio has been deleted, so it cannot be transcribed again");
    db.prepare("UPDATE encounters SET status = 'queued', attempts = 0, error = NULL, updated_at = datetime('now') WHERE id = ?").run(enc.id);
    worker.kick();
    res.status(202).json({ encounter: publicEncounter(db.prepare("SELECT * FROM encounters WHERE id = ?").get(enc.id)) });
  });

  // ---- editing the transcript -------------------------------------------------------------------

  router.patch("/:id/segments/:idx", (req, res) => {
    const enc = owned(req);
    const idx = Number(req.params.idx);
    const text = cleanText(req.body?.text, { max: 5000, required: true, label: "Text" });
    const seg = db.prepare("SELECT idx FROM segments WHERE encounter_id = ? AND idx = ?").get(enc.id, idx);
    if (!seg) throw new HttpError(404, "Segment not found");
    db.prepare("UPDATE segments SET text = ?, edited = 1 WHERE encounter_id = ? AND idx = ?").run(text, enc.id, idx);
    audit(db, req.user.id, "edit_transcript", "encounter", enc.id);
    res.json({ segment: db.prepare("SELECT idx, start, end, text, raw_text, edited FROM segments WHERE encounter_id = ? AND idx = ?").get(enc.id, idx) });
  });

  /** Accept or reject an automatic spelling correction. */
  router.patch("/:id/corrections/:cid", (req, res) => {
    const enc = owned(req);
    const corr = db.prepare("SELECT * FROM corrections WHERE id = ? AND encounter_id = ?").get(parseId(req.params.cid), enc.id);
    if (!corr) throw new HttpError(404, "Correction not found");
    const seg = db.prepare("SELECT * FROM segments WHERE encounter_id = ? AND idx = ?").get(enc.id, corr.segment_idx);
    if (seg.edited) throw new HttpError(409, "This line was edited by hand. Change its text directly.");
    db.prepare("UPDATE corrections SET accepted = ? WHERE id = ?").run(req.body?.accepted ? 1 : 0, corr.id);
    const all = db.prepare("SELECT * FROM corrections WHERE encounter_id = ? AND segment_idx = ?").all(enc.id, corr.segment_idx);
    db.prepare("UPDATE segments SET text = ? WHERE encounter_id = ? AND idx = ?").run(applyCorrections(seg.raw_text, all), enc.id, corr.segment_idx);
    res.json({ segment: db.prepare("SELECT idx, start, end, text, raw_text, edited FROM segments WHERE encounter_id = ? AND idx = ?").get(enc.id, corr.segment_idx) });
  });

  // ---- downloads ------------------------------------------------------------------------------------

  router.get("/:id/transcript", (req, res) => {
    const enc = owned(req);
    if (enc.status !== "done") throw new HttpError(409, "The transcript is not ready yet");
    const format = String(req.query.format || "txt");
    if (!FORMATS.has(format)) throw new HttpError(400, "Format must be txt, vtt, srt, json or html");
    const out = exportTranscript(enc, segmentsOf(enc.id), {
      format,
      redactIds: req.query.redact === "1" || req.query.redact === "true",
      timestamps: req.query.timestamps !== "0",
    });
    audit(db, req.user.id, "download_transcript", "encounter", enc.id);
    res.setHeader("Content-Disposition", `attachment; filename="${out.filename}"`);
    res.type(out.contentType).send(out.body);
  });

  // ---- notes --------------------------------------------------------------------------------------------

  router.post("/:id/note", async (req, res) => {
    const enc = owned(req);
    if (enc.status !== "done") throw new HttpError(409, "The transcript is not ready yet");
    const provider = String(req.body?.provider || config.noteProvider);
    if (!NOTE_PROVIDERS.has(provider)) throw new HttpError(400, "Provider must be extractive, ollama or gemini");
    if (provider === "gemini" && !config.geminiApiKey) throw new HttpError(400, "Gemini is not configured on this server");
    const segments = segmentsOf(enc.id);
    if (!segments.length) throw new HttpError(409, "There is no speech in this recording to summarise");

    let note;
    try {
      note = await generateNote({ provider, segments, terms: loadTerms(termsFile), config, fetchImpl });
    } catch (error) {
      throw new HttpError(502, `Could not create the note: ${error.message}`);
    }
    const { lastInsertRowid } = db.prepare("INSERT INTO notes (encounter_id, provider, content) VALUES (?, ?, ?)").run(enc.id, provider, JSON.stringify(note));
    audit(db, req.user.id, "generate_note", "encounter", enc.id);
    res.status(201).json({ note: { id: Number(lastInsertRowid), provider, content: note } });
  });

  router.get("/:id/note", (req, res) => {
    const enc = owned(req);
    const row = db.prepare("SELECT content FROM notes WHERE encounter_id = ? ORDER BY id DESC LIMIT 1").get(enc.id);
    if (!row) throw new HttpError(404, "No note has been created for this recording yet");
    const content = JSON.parse(row.content);
    if (req.query.format === "text") {
      res.setHeader("Content-Disposition", `attachment; filename="note-${enc.id}.txt"`);
      return res.type("text/plain; charset=utf-8").send(noteToText(content));
    }
    res.json({ note: content });
  });

  return router;
}

module.exports = { encounterRoutes };
