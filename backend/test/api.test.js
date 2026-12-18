"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { startTestApp, fakeTranscribe } = require("./helpers");
const { AsrError } = require("../src/asr");

const audioFiles = (ctx) => fs.readdirSync(path.join(ctx.dataDir, "audio"));

test("accounts: register, sign in, and reject bad input", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);

  assert.equal((await ctx.api("POST", "/auth/register", { body: { email: "nope", password: "correct horse battery" } })).status, 400);
  assert.equal((await ctx.api("POST", "/auth/register", { body: { email: "a@b.co", password: "short" } })).status, 400);

  const reg = await ctx.api("POST", "/auth/register", { body: { email: "Doc@Example.com", password: "correct horse battery" } });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.user.email, "doc@example.com");
  assert.equal((await ctx.api("POST", "/auth/register", { body: { email: "doc@example.com", password: "another long password" } })).status, 409);

  const login = await ctx.api("POST", "/auth/login", { body: { email: "doc@example.com", password: "correct horse battery" } });
  assert.equal(login.status, 200);
  assert.equal((await ctx.api("GET", "/me", { token: login.data.token })).data.user.email, "doc@example.com");
  assert.equal((await ctx.api("POST", "/auth/login", { body: { email: "doc@example.com", password: "wrong password here" } })).status, 401);
  assert.equal((await ctx.api("POST", "/auth/login", { body: { email: "nobody@example.com", password: "wrong password here" } })).status, 401);
  assert.equal((await ctx.api("GET", "/me")).status, 401);
  assert.equal((await ctx.api("GET", "/me", { token: "garbage" })).status, 401);
});

test("passwords are stored hashed", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  await ctx.register("doc@example.com", "correct horse battery");
  const { password_hash } = ctx.db.prepare("SELECT password_hash FROM users").get();
  assert.ok(password_hash.startsWith("scrypt$"));
  assert.ok(!password_hash.includes("correct horse battery"));
});

test("patients: create, validate, update, delete, and stay private", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const a = await ctx.register("a@example.com");
  const b = await ctx.register("b@example.com");

  assert.equal((await ctx.api("POST", "/patients", { token: a, body: { name: "" } })).status, 400);
  assert.equal((await ctx.api("POST", "/patients", { token: a, body: { name: "X", age: 200 } })).status, 400);
  const created = await ctx.api("POST", "/patients", { token: a, body: { name: "Asha Rao", age: 54, sex: "female", medications: "metformin, ramipril" } });
  assert.equal(created.status, 201);
  const id = created.data.patient.id;

  assert.equal((await ctx.api("GET", "/patients", { token: a })).data.patients.length, 1);
  assert.equal((await ctx.api("GET", "/patients", { token: b })).data.patients.length, 0);
  assert.equal((await ctx.api("PATCH", `/patients/${id}`, { token: b, body: { name: "Hacked" } })).status, 404);
  assert.equal((await ctx.api("DELETE", `/patients/${id}`, { token: b })).status, 404);

  const updated = await ctx.api("PATCH", `/patients/${id}`, { token: a, body: { age: 55 } });
  assert.equal(updated.data.patient.age, 55);
  assert.equal(updated.data.patient.name, "Asha Rao");
  assert.equal((await ctx.api("DELETE", `/patients/${id}`, { token: a })).status, 204);
});

test("upload is queued, transcribed with patient medicines as hints, and saved", async (t) => {
  const calls = [];
  const ctx = await startTestApp({ transcribe: fakeTranscribe(calls) });
  t.after(ctx.close);
  const token = await ctx.register();
  const patient = (await ctx.api("POST", "/patients", { token, body: { name: "Asha Rao", medications: "ticagrelor, ramipril" } })).data.patient;

  const up = await ctx.uploadAndWait(token, { fields: { title: "Follow up", patientId: String(patient.id), terms: "atorvastatin" } });
  assert.equal(up.status, 202);
  assert.ok(["queued", "processing"].includes(up.data.encounter.status)); // the worker may already have started
  assert.equal(up.data.encounter.has_audio, true);
  assert.equal(up.data.encounter.audio_path, undefined); // the server path is never exposed

  assert.equal(calls.length, 1);
  assert.equal(calls[0].termsHint, "ticagrelor, ramipril, atorvastatin");

  const got = await ctx.api("GET", `/encounters/${up.data.encounter.id}`, { token });
  assert.equal(got.data.encounter.status, "done");
  assert.equal(got.data.encounter.language, "en");
  assert.equal(got.data.segments.length, 2);
  assert.equal(got.data.segments[0].text, "I take metformin every day.");
  assert.equal(got.data.segments[0].raw_text, "I take metformen every day.");
  assert.equal(got.data.corrections[0].replacement, "metformin");
});

test("audio can be streamed back, with range requests", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const token = await ctx.register();
  const { data } = await ctx.uploadAndWait(token);
  const full = await ctx.api("GET", `/encounters/${data.encounter.id}/audio`, { token });
  assert.equal(full.status, 200);
  assert.equal(full.data.length, ctx.WAV.length);
  const part = await ctx.api("GET", `/encounters/${data.encounter.id}/audio`, { token, headers: { range: "bytes=0-9" } });
  assert.equal(part.status, 206);
  assert.equal(part.data.length, 10);
});

test("bad uploads are refused and leave no file behind", async (t) => {
  const ctx = await startTestApp({ config: { maxAudioMb: 1 } });
  t.after(ctx.close);
  const token = await ctx.register();

  assert.equal((await ctx.api("POST", "/encounters", { token, form: new FormData() })).status, 400);
  const notAudio = await ctx.api("POST", "/encounters", { token, form: ctx.uploadForm({ bytes: Buffer.from("%PDF-1.7 not audio at all") }) });
  assert.equal(notAudio.status, 415);
  const big = await ctx.api("POST", "/encounters", { token, form: ctx.uploadForm({ bytes: Buffer.concat([ctx.WAV, Buffer.alloc(1.5 * 1024 * 1024)]) }) });
  assert.equal(big.status, 413);
  assert.equal((await ctx.api("POST", "/encounters", { token, form: ctx.uploadForm({ fields: { language: "english!" } }) })).status, 400);
  assert.equal((await ctx.api("POST", "/encounters", { token, form: ctx.uploadForm({ fields: { patientId: "999" } }) })).status, 404);
  assert.equal(audioFiles(ctx).length, 0);
  assert.equal((await ctx.api("POST", "/encounters", { form: ctx.uploadForm() })).status, 401);
});

test("temporary speech-service failures are retried, then succeed", async (t) => {
  let attempts = 0;
  const ok = fakeTranscribe();
  const ctx = await startTestApp({
    transcribe: async (args) => {
      if (++attempts < 3) throw new AsrError("down", { retryable: true });
      return ok(args);
    },
  });
  t.after(ctx.close);
  const token = await ctx.register();
  const { data } = await ctx.uploadAndWait(token);
  for (let i = 0; i < 100 && ctx.db.prepare("SELECT status FROM encounters").get().status !== "done"; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(attempts, 3);
  assert.equal((await ctx.api("GET", `/encounters/${data.encounter.id}`, { token })).data.encounter.status, "done");
});

test("a permanent failure is recorded and can be retried by hand", async (t) => {
  let fail = true;
  const ok = fakeTranscribe();
  const ctx = await startTestApp({
    transcribe: async (args) => {
      if (fail) throw new AsrError("Speech service returned 415", { status: 415 });
      return ok(args);
    },
  });
  t.after(ctx.close);
  const token = await ctx.register();
  const { data } = await ctx.uploadAndWait(token);
  const failed = await ctx.api("GET", `/encounters/${data.encounter.id}`, { token });
  assert.equal(failed.data.encounter.status, "failed");
  assert.match(failed.data.encounter.error, /415/);

  fail = false;
  assert.equal((await ctx.api("POST", `/encounters/${data.encounter.id}/retry`, { token })).status, 202);
  await ctx.worker.kick();
  assert.equal((await ctx.api("GET", `/encounters/${data.encounter.id}`, { token })).data.encounter.status, "done");
  assert.equal((await ctx.api("POST", `/encounters/${data.encounter.id}/retry`, { token })).status, 202); // done recordings can be redone
});

test("recordings left 'processing' by a crash are picked up again on start", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const token = await ctx.register();
  await ctx.uploadAndWait(token);
  ctx.db.prepare("UPDATE encounters SET status = 'processing'").run();
  ctx.worker.start();
  await ctx.worker.kick();
  assert.equal(ctx.db.prepare("SELECT status FROM encounters").get().status, "done");
});

test("editing a line, and accepting or rejecting a spelling correction", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const token = await ctx.register();
  const id = (await ctx.uploadAndWait(token)).data.encounter.id;
  const corrId = (await ctx.api("GET", `/encounters/${id}`, { token })).data.corrections[0].id;

  const rejected = await ctx.api("PATCH", `/encounters/${id}/corrections/${corrId}`, { token, body: { accepted: false } });
  assert.equal(rejected.data.segment.text, "I take metformen every day.");
  const accepted = await ctx.api("PATCH", `/encounters/${id}/corrections/${corrId}`, { token, body: { accepted: true } });
  assert.equal(accepted.data.segment.text, "I take metformin every day.");

  const edited = await ctx.api("PATCH", `/encounters/${id}/segments/0`, { token, body: { text: "I take metformin twice a day." } });
  assert.equal(edited.data.segment.edited, 1);
  assert.equal((await ctx.api("PATCH", `/encounters/${id}/corrections/${corrId}`, { token, body: { accepted: false } })).status, 409);
  assert.equal((await ctx.api("PATCH", `/encounters/${id}/segments/9`, { token, body: { text: "x" } })).status, 404);
  assert.equal((await ctx.api("PATCH", `/encounters/${id}/segments/0`, { token, body: { text: "  " } })).status, 400);
});

test("search finds words in edited transcripts, only for the signed-in user", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const a = await ctx.register("a@example.com");
  const b = await ctx.register("b@example.com");
  const idA = (await ctx.uploadAndWait(a, { fields: { title: "Alpha" } })).data.encounter.id;
  await ctx.uploadAndWait(b, { fields: { title: "Beta" } });

  const hit = await ctx.api("GET", "/encounters/search?q=metform", { token: a });
  assert.equal(hit.data.results.length, 1);
  assert.equal(hit.data.results[0].encounter_id, idA);
  assert.match(hit.data.results[0].snippet, /\[\[metformin\]\]/);

  await ctx.api("PATCH", `/encounters/${idA}/segments/0`, { token: a, body: { text: "Patient takes warfarin." } });
  assert.equal((await ctx.api("GET", "/encounters/search?q=warfarin", { token: a })).data.results.length, 1);
  assert.equal((await ctx.api("GET", "/encounters/search?q=metformin", { token: a })).data.results.length, 0);
  assert.equal((await ctx.api("GET", "/encounters/search?q=%22%20OR%20%27", { token: a })).status, 200); // odd characters cannot break the query
  assert.equal((await ctx.api("GET", "/encounters?q=warfarin", { token: a })).data.encounters.length, 1);
  assert.equal((await ctx.api("GET", "/encounters?q=warfarin", { token: b })).data.encounters.length, 0);
});

test("transcript downloads, with optional redaction", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const token = await ctx.register();
  const id = (await ctx.uploadAndWait(token, { fields: { title: "Visit" } })).data.encounter.id;

  const txt = await ctx.api("GET", `/encounters/${id}/transcript?format=txt`, { token });
  assert.equal(txt.status, 200);
  assert.match(txt.data.toString(), /9876543210/);
  assert.match(txt.headers.get("content-disposition"), /attachment; filename="visit-\d+\.txt"/);

  const red = await ctx.api("GET", `/encounters/${id}/transcript?format=srt&redact=1`, { token });
  const body = red.data.toString();
  assert.ok(!body.includes("9876543210") && !body.includes("Priya"));
  assert.match(body, /\[PHONE\]/);

  assert.equal((await ctx.api("GET", `/encounters/${id}/transcript?format=pdf`, { token })).status, 400);
});

test("a transcript that is not ready cannot be downloaded or summarised", async (t) => {
  const ctx = await startTestApp({ transcribe: () => new Promise(() => {}) });
  t.after(ctx.close);
  const token = await ctx.register();
  const id = (await ctx.api("POST", "/encounters", { token, form: ctx.uploadForm() })).data.encounter.id;
  await new Promise((r) => setTimeout(r, 20));
  assert.equal((await ctx.api("GET", `/encounters/${id}/transcript`, { token })).status, 409);
  assert.equal((await ctx.api("POST", `/encounters/${id}/note`, { token, body: {} })).status, 409);
  assert.equal((await ctx.api("DELETE", `/encounters/${id}`, { token })).status, 409);
});

test("SOAP note: create, fetch as text, and refuse unavailable providers", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const token = await ctx.register();
  const id = (await ctx.uploadAndWait(token)).data.encounter.id;

  const made = await ctx.api("POST", `/encounters/${id}/note`, { token, body: {} });
  assert.equal(made.status, 201);
  assert.equal(made.data.note.provider, "extractive");
  assert.deepEqual(Object.keys(made.data.note.content.sections), ["subjective", "objective", "assessment", "plan"]);

  assert.equal((await ctx.api("GET", `/encounters/${id}`, { token })).data.note.content.provider, "extractive");
  const text = await ctx.api("GET", `/encounters/${id}/note?format=text`, { token });
  assert.match(text.data.toString(), /Subjective/);
  assert.equal((await ctx.api("POST", `/encounters/${id}/note`, { token, body: { provider: "gemini" } })).status, 400); // no key configured
  assert.equal((await ctx.api("POST", `/encounters/${id}/note`, { token, body: { provider: "bogus" } })).status, 400);
});

test("one user can never read, change or delete another user's recording", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const a = await ctx.register("a@example.com");
  const b = await ctx.register("b@example.com");
  const id = (await ctx.uploadAndWait(a)).data.encounter.id;

  for (const [method, url, body] of [
    ["GET", `/encounters/${id}`], ["GET", `/encounters/${id}/audio`], ["GET", `/encounters/${id}/transcript`],
    ["PATCH", `/encounters/${id}`, { title: "x" }], ["PATCH", `/encounters/${id}/segments/0`, { text: "x" }],
    ["POST", `/encounters/${id}/note`, {}], ["POST", `/encounters/${id}/retry`], ["DELETE", `/encounters/${id}`],
  ]) {
    assert.equal((await ctx.api(method, url, { token: b, body })).status, 404, `${method} ${url}`);
  }
  assert.equal((await ctx.api("GET", "/encounters", { token: b })).data.encounters.length, 0);
});

test("deleting a recording removes its audio file and rows", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const token = await ctx.register();
  const id = (await ctx.uploadAndWait(token)).data.encounter.id;
  assert.equal(audioFiles(ctx).length, 1);
  assert.equal((await ctx.api("DELETE", `/encounters/${id}`, { token })).status, 204);
  assert.equal(audioFiles(ctx).length, 0);
  assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM segments").get().n, 0);
  assert.equal(ctx.db.prepare("SELECT COUNT(*) AS n FROM segments_fts WHERE segments_fts MATCH 'metformin'").get().n, 0);
});

test("old audio is purged after the retention period but the transcript stays", async (t) => {
  const ctx = await startTestApp({ config: { retentionDays: 30 } });
  t.after(ctx.close);
  const token = await ctx.register();
  const fresh = (await ctx.uploadAndWait(token)).data.encounter.id;
  const old = (await ctx.uploadAndWait(token)).data.encounter.id;
  ctx.db.prepare("UPDATE encounters SET created_at = datetime('now', '-40 days') WHERE id = ?").run(old);

  assert.equal(ctx.worker.purgeExpiredAudio(), 1);
  assert.equal(audioFiles(ctx).length, 1);
  assert.equal((await ctx.api("GET", `/encounters/${old}/audio`, { token })).status, 404);
  assert.equal((await ctx.api("GET", `/encounters/${old}`, { token })).data.segments.length, 2);
  assert.equal((await ctx.api("GET", `/encounters/${old}`, { token })).data.encounter.has_audio, false);
  assert.equal((await ctx.api("GET", `/encounters/${fresh}/audio`, { token })).status, 200);
  assert.equal((await ctx.api("POST", `/encounters/${old}/retry`, { token })).status, 409);
});

test("account export and account deletion", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const token = await ctx.register("doc@example.com", "correct horse battery");
  await ctx.api("POST", "/patients", { token, body: { name: "Asha Rao" } });
  await ctx.uploadAndWait(token);

  const exp = await ctx.api("GET", "/me/export", { token });
  assert.equal(exp.status, 200);
  assert.equal(exp.data.patients.length, 1);
  assert.equal(exp.data.encounters[0].segments.length, 2);
  assert.ok(!JSON.stringify(exp.data).includes("audio_path"));
  assert.ok(exp.data.activity.some((a) => a.action === "upload_recording"));

  assert.equal((await ctx.api("DELETE", "/me", { token, body: { password: "wrong password here" } })).status, 403);
  assert.equal((await ctx.api("DELETE", "/me", { token, body: { password: "correct horse battery" } })).status, 204);
  assert.equal(audioFiles(ctx).length, 0);
  for (const table of ["users", "patients", "encounters", "segments", "corrections"]) {
    assert.equal(ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
  assert.equal((await ctx.api("GET", "/me", { token })).status, 401);
});

test("the audit log records actions but never transcript text", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  const token = await ctx.register();
  const id = (await ctx.uploadAndWait(token)).data.encounter.id;
  await ctx.api("GET", `/encounters/${id}/transcript?format=txt`, { token });
  const rows = ctx.db.prepare("SELECT action FROM audit_log").all().map((r) => r.action);
  assert.ok(rows.includes("upload_recording") && rows.includes("download_transcript"));
  assert.ok(!JSON.stringify(ctx.db.prepare("SELECT * FROM audit_log").all()).includes("metformin"));
});

test("health reports whether the speech service is reachable", async (t) => {
  const ctx = await startTestApp({
    fetchImpl: async (url) => (String(url).endsWith("/health") ? { ok: true, json: async () => ({ status: "ok", model: "base.en" }) } : { ok: false }),
  });
  t.after(ctx.close);
  const res = await ctx.api("GET", "/health");
  assert.equal(res.status, 200);
  assert.equal(res.data.asr.reachable, true);
  assert.equal(res.data.asr.model, "base.en");
});

test("unknown routes and malformed JSON return clean errors", async (t) => {
  const ctx = await startTestApp();
  t.after(ctx.close);
  assert.equal((await ctx.api("GET", "/nothing")).status, 404);
  const bad = await ctx.api("POST", "/auth/login", { headers: { "content-type": "application/json" }, form: "{not json" });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error, "The request body is not valid JSON");
});
