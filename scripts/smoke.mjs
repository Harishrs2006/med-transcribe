// End-to-end check against a running system: sign up, upload a recording, wait for the
// transcript, draft a note, download a redacted copy.
//
//   node scripts/smoke.mjs path/to/recording.wav [http://localhost:5000/api]
//
// Start the speech service and the API first (see the README).
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

const [file, base = "http://localhost:5000/api"] = process.argv.slice(2);
if (!file) {
  console.error("Usage: node scripts/smoke.mjs <audio file> [api url]");
  process.exit(2);
}

const email = `smoke-${Date.now()}@example.com`;
const password = "smoke-test-password-1";

async function call(method, path, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: form ?? (body ? JSON.stringify(body) : undefined) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const health = await call("GET", "/health");
console.log("health:", JSON.stringify(health));
if (!health.asr?.reachable) throw new Error("The speech service is not reachable. Start it first.");

const { token } = await call("POST", "/auth/register", { body: { email, password } });
const patient = (await call("POST", "/patients", { token, body: { name: "Test Patient", medications: "metformin, ramipril" } })).patient;

const form = new FormData();
form.append("title", "Smoke test");
form.append("patientId", String(patient.id));
form.append("audio", new Blob([await readFile(file)]), basename(file));
const started = Date.now();
const { encounter } = await call("POST", "/encounters", { token, form });
console.log(`uploaded #${encounter.id} (${encounter.status})`);

let detail;
for (;;) {
  detail = await call("GET", `/encounters/${encounter.id}`, { token });
  const { status, error } = detail.encounter;
  if (status === "done") break;
  if (status === "failed") throw new Error(`transcription failed: ${error}`);
  process.stdout.write(`\r${status}… ${Math.round((Date.now() - started) / 1000)}s`);
  await new Promise((r) => setTimeout(r, 2000));
}
const seconds = (Date.now() - started) / 1000;
console.log(`\ndone in ${seconds.toFixed(0)}s: ${detail.segments.length} lines, ${detail.encounter.duration}s of audio, model ${detail.encounter.model}`);
console.log("first lines:\n  " + detail.segments.slice(0, 4).map((s) => s.text).join("\n  "));
console.log("corrections:", detail.corrections.map((c) => `${c.original} -> ${c.replacement}`).join(", ") || "none");

const { note } = await call("POST", `/encounters/${encounter.id}/note`, { token, body: { provider: "extractive" } }).then((r) => ({ note: r.note.content }));
const count = Object.values(note.sections).flat().length;
console.log(`note: ${count} bullets, ${note.warnings.length} warnings, medicines: ${note.medicines.map((m) => m.term).join(", ") || "none"}`);

const srt = await call("GET", `/encounters/${encounter.id}/transcript?format=srt&redact=1`, { token });
console.log("redacted srt starts:\n" + srt.split("\n").slice(0, 4).join("\n"));
const hits = await call("GET", `/encounters/search?q=${encodeURIComponent("pain")}`, { token });
console.log(`search "pain": ${hits.results.length} matching lines`);

await call("DELETE", "/me", { token, body: { password } });
console.log("cleaned up the test account. OK");
