"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { exportTranscript, noteToText, clock } = require("../src/services/exporters");
const { sniffAudio, applyCorrections } = require("../src/services/audio");

const encounter = { id: 7, title: "Visit <1>", language: "en", duration: 12, model: "base.en" };
const segments = [
  { idx: 0, start: 0, end: 2.5, text: "Hello, my name is Priya Nair." },
  { idx: 1, start: 3725.123, end: 3727, text: "Call 9876543210 & see Dr Mehta." },
];

test("clock formats hours, minutes, seconds and milliseconds", () => {
  assert.equal(clock(3725.123, "."), "01:02:05.123");
  assert.equal(clock(0, ","), "00:00:00,000");
});

test("txt with and without timestamps", () => {
  assert.equal(exportTranscript(encounter, segments, { format: "txt" }).body.split("\n")[1], "[62:05] Call 9876543210 & see Dr Mehta.");
  assert.equal(exportTranscript(encounter, segments, { format: "txt", timestamps: false }).body.split("\n")[0], "Hello, my name is Priya Nair.");
});

test("vtt and srt use their own timestamp styles", () => {
  const vtt = exportTranscript(encounter, segments, { format: "vtt" }).body;
  assert.ok(vtt.startsWith("WEBVTT\n\n00:00:00.000 --> 00:00:02.500\nHello"));
  const srt = exportTranscript(encounter, segments, { format: "srt" }).body;
  assert.ok(srt.startsWith("1\n00:00:00,000 --> 00:00:02,500\nHello"));
  assert.match(srt, /\n2\n01:02:05,123 --> 01:02:07,000/);
});

test("redaction is applied to every format and flagged in the file name", () => {
  const out = exportTranscript(encounter, segments, { format: "txt", redactIds: true });
  assert.ok(out.filename.endsWith("-redacted.txt"));
  assert.ok(!out.body.includes("Priya") && !out.body.includes("9876543210") && !out.body.includes("Mehta"));
  assert.match(out.body, /\[NAME\]/);
  const json = JSON.parse(exportTranscript(encounter, segments, { format: "json", redactIds: true }).body);
  assert.equal(json.redacted, true);
  assert.ok(!JSON.stringify(json).includes("9876543210"));
});

test("html escapes text and the title", () => {
  const { body } = exportTranscript(encounter, segments, { format: "html" });
  assert.ok(body.includes("Visit &lt;1&gt;"));
  assert.ok(body.includes("&amp; see"));
  assert.ok(!body.includes("<1>"));
});

test("unknown format is a 400 error", () => {
  assert.throws(() => exportTranscript(encounter, segments, { format: "pdf" }), (e) => e.status === 400);
});

test("note text marks unverified bullets", () => {
  const text = noteToText({
    sections: { subjective: [{ text: "Cough", supported: true }, { text: "Asthma", supported: false }], objective: [], assessment: [], plan: [] },
    medicines: [{ term: "amoxicillin" }],
    conditions: [{ term: "cough" }],
    tests: [],
    disclaimer: "Review first.",
  });
  assert.match(text, /- Cough\n/);
  assert.match(text, /- Asthma {2}\[UNVERIFIED\]/);
  assert.match(text, /Medicines mentioned: amoxicillin/);
  assert.match(text, /Conditions and symptoms mentioned: cough/);
  assert.doesNotMatch(text, /Tests mentioned/);
});

test("sniffAudio recognises containers and rejects other files", () => {
  const pad = (b) => Buffer.concat([Buffer.from(b, "latin1"), Buffer.alloc(16)]);
  assert.equal(sniffAudio(Buffer.concat([Buffer.from("RIFF\0\0\0\0WAVE", "latin1"), Buffer.alloc(8)])), "audio/wav");
  assert.equal(sniffAudio(pad("OggS")), "audio/ogg");
  assert.equal(sniffAudio(pad("ID3")), "audio/mpeg");
  assert.equal(sniffAudio(pad("\0\0\0\x20ftypM4A ")), "audio/mp4");
  assert.equal(sniffAudio(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(16)])), "audio/webm");
  assert.equal(sniffAudio(pad("%PDF-1.7")), null);
  assert.equal(sniffAudio(Buffer.from("MZ")), null);
});

test("applyCorrections applies only accepted corrections by offset", () => {
  const raw = "I take metformen and omeprazol";
  const corrections = [
    { start: 7, end: 16, replacement: "metformin", accepted: 1 },
    { start: 21, end: 30, replacement: "omeprazole", accepted: 0 },
  ];
  assert.equal(applyCorrections(raw, corrections), "I take metformin and omeprazol");
  corrections[1].accepted = 1;
  assert.equal(applyCorrections(raw, corrections), "I take metformin and omeprazole");
});
