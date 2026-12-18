"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("../src/app");
const { loadConfig } = require("../src/config");
const { openDatabase } = require("../src/db");
const { Worker } = require("../src/worker");

const WAV = Buffer.concat([Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1"), Buffer.alloc(64)]);

/** A speech-service stand-in that returns two segments and one spelling correction. */
function fakeTranscribe(calls = []) {
  return async (args) => {
    calls.push(args);
    return {
      language: "en",
      duration: 6,
      model: "fake",
      segments: [
        { start: 0, end: 3, text: "I take metformin every day.", raw_text: "I take metformen every day." },
        { start: 3, end: 6, text: "Call me on 9876543210, my name is Priya Nair.", raw_text: "Call me on 9876543210, my name is Priya Nair." },
      ],
      corrections: [{ segment_id: 0, original: "metformen", replacement: "metformin", start: 7, end: 16, score: 94 }],
    };
  };
}

/** Start the app on a random port with a fresh in-memory database. */
async function startTestApp({ transcribe = fakeTranscribe(), config: overrides = {}, retryDelayMs = 5, fetchImpl } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "medtx-"));
  const config = loadConfig({ dataDir, rateLimit: false, jwtSecret: "test-secret", noteProvider: "extractive", ...overrides });
  const db = openDatabase(":memory:");
  const worker = new Worker({ db, config, transcribe, retryDelayMs });
  const app = createApp({ config, db, worker, fetchImpl });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;

  async function api(method, url, { token, body, form, headers = {} } = {}) {
    const init = { method, headers: { ...headers } };
    if (token) init.headers.authorization = `Bearer ${token}`;
    if (form) init.body = form;
    else if (body !== undefined) {
      init.headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    const res = await fetch(base + url, init);
    const type = res.headers.get("content-type") || "";
    const data = type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }

  async function register(email = "doc@example.com", password = "correct horse battery") {
    const { data } = await api("POST", "/auth/register", { body: { email, password } });
    return data.token;
  }

  function uploadForm({ bytes = WAV, fields = {}, name = "visit.wav" } = {}) {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    form.append("audio", new Blob([bytes]), name);
    return form;
  }

  /** Upload a recording and wait until the worker has finished with it. */
  async function uploadAndWait(token, options) {
    const res = await api("POST", "/encounters", { token, form: uploadForm(options) });
    await worker.kick();
    return res;
  }

  async function close() {
    worker.stop();
    await new Promise((resolve) => server.close(resolve));
    db.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  return { api, register, uploadForm, uploadAndWait, close, db, worker, config, dataDir, WAV };
}

module.exports = { startTestApp, fakeTranscribe, WAV };
