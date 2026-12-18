"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { generateNote, extractiveNote, groundBullet, parseModelJson, buildPrompt } = require("../src/services/notes");

const segments = [
  { idx: 0, text: "Good morning, how can I help you today?" },
  { idx: 1, text: "I've had a dry cough for three days and my chest hurts when I breathe in." },
  { idx: 2, text: "Your temperature is 38.5 and your blood pressure is 120 over 80." },
  { idx: 3, text: "I think it is probably a chest infection." },
  { idx: 4, text: "I will prescribe amoxicillin, take one three times a day for five days. Come back if it gets worse." },
];

test("extractive note sorts sentences into sections and cites segments", async () => {
  const terms = [
    { term: "amoxicillin", kind: "medicine" },
    { term: "metformin", kind: "medicine" },
    { term: "chest infection", kind: "condition" },
    { term: "cough", kind: "symptom" },
    { term: "ECG", kind: "test" },
  ];
  const note = await generateNote({ provider: "extractive", segments, terms });
  assert.equal(note.sections.subjective[0].sources[0], 1);
  assert.match(note.sections.objective.map((b) => b.text).join(" "), /38\.5/);
  assert.match(note.sections.assessment[0].text, /chest infection/);
  assert.match(note.sections.plan.map((b) => b.text).join(" "), /amoxicillin/);
  assert.deepEqual(note.medicines, [{ term: "amoxicillin", sources: [4] }]);
  assert.deepEqual(note.conditions, [{ term: "chest infection", sources: [3] }, { term: "cough", sources: [1] }]);
  assert.deepEqual(note.tests, []);
});

test("a sentence that runs across lines is rejoined and cites every line it touches", () => {
  const split = [
    { idx: 0, text: "If you mention the tummy pain, you mention diarrhea," },
    { idx: 1, text: "you mention the vomiting. I have had a cough for three days." },
  ];
  const { sections } = extractiveNote(split);
  assert.equal(sections.subjective[0].text, "If you mention the tummy pain, you mention diarrhea, you mention the vomiting.");
  assert.deepEqual(sections.subjective[0].sources, [0, 1]);
  assert.deepEqual(sections.subjective[1].sources, [1]);
});

test("decimal numbers do not end a sentence and filler words are dropped", () => {
  const { sections } = extractiveNote([{ idx: 0, text: "Okay, so your temperature is 38.5 degrees today." }]);
  assert.equal(sections.objective[0].text, "Your temperature is 38.5 degrees today.");
});

test("bullets made from filler-trimmed sentences still pass the grounding check", async () => {
  const note = await generateNote({ provider: "extractive", segments: [{ idx: 0, text: "Okay, and you've had a dry cough for three days." }] });
  assert.equal(note.sections.subjective[0].supported, true);
  assert.equal(note.warnings.length, 0);
});

test("questions are not treated as findings", () => {
  const { sections } = extractiveNote([{ idx: 0, text: "Do you have any pain or a cough?" }]);
  assert.equal(Object.values(sections).flat().length, 0);
});

test("a bullet is supported when the cited text contains its facts", () => {
  const result = groundBullet("Dry cough for three days", ["I've had a dry cough for three days"]);
  assert.equal(result.supported, true);
  assert.equal(result.score, 1);
});

test("a bullet with invented content is unsupported", () => {
  const result = groundBullet("Patient has a history of asthma and smokes daily", ["I've had a dry cough for three days"]);
  assert.equal(result.supported, false);
  assert.ok(result.missing.includes("asthma"));
});

test("an invented number makes an otherwise matching bullet unsupported", () => {
  const source = ["I will prescribe amoxicillin, take one three times a day"];
  assert.equal(groundBullet("Prescribe amoxicillin three times a day", source).supported, true);
  const result = groundBullet("Prescribe amoxicillin 500 three times a day", source);
  assert.equal(result.supported, false);
  assert.ok(result.missing.includes("500"));
});

test("parseModelJson accepts fenced JSON and drops malformed bullets", () => {
  const raw = '```json\n{"subjective":[{"text":"Cough","sources":[1]},{"nope":1}],"plan":"bad"}\n```';
  const sections = parseModelJson(raw);
  assert.deepEqual(sections.subjective, [{ text: "Cough", sources: [1] }]);
  assert.deepEqual(sections.plan, []);
});

test("prompt lists numbered transcript lines and forbids guessing", () => {
  const prompt = buildPrompt(segments);
  assert.match(prompt, /\[1\] I've had a dry cough/);
  assert.match(prompt, /Never guess/);
});

function fakeFetch(content, capture = {}) {
  return async (url, init) => {
    Object.assign(capture, { url, init });
    const body = url.includes("generativelanguage")
      ? { candidates: [{ content: { parts: [{ text: content }] } }] }
      : { message: { content } };
    return { ok: true, status: 200, json: async () => body };
  };
}

test("ollama notes are checked against the transcript and invented bullets are flagged", async () => {
  const reply = JSON.stringify({
    subjective: [{ text: "Dry cough for three days", sources: [1] }, { text: "Smokes twenty cigarettes a day", sources: [1] }],
    objective: [], assessment: [{ text: "Likely chest infection", sources: [3] }], plan: [],
  });
  const capture = {};
  const note = await generateNote({ provider: "ollama", segments, config: { ollamaUrl: "http://llm:11434", ollamaModel: "m" }, fetchImpl: fakeFetch(reply, capture) });
  assert.equal(capture.url, "http://llm:11434/api/chat");
  assert.equal(note.sections.subjective[0].supported, true);
  assert.equal(note.sections.subjective[1].supported, false);
  assert.equal(note.sections.assessment[0].supported, true);
  assert.match(note.warnings[0], /1 bullet could not be matched/);
});

test("a bullet that cites a line that does not exist is flagged", async () => {
  const reply = JSON.stringify({ subjective: [{ text: "Dry cough", sources: [99] }], objective: [], assessment: [], plan: [] });
  const note = await generateNote({ provider: "ollama", segments, config: {}, fetchImpl: fakeFetch(reply) });
  assert.equal(note.sections.subjective[0].supported, false);
  assert.deepEqual(note.sections.subjective[0].missing, ["no valid source cited"]);
});

test("gemini needs a key and sends it in a header, not the URL", async () => {
  await assert.rejects(generateNote({ provider: "gemini", segments, config: {}, fetchImpl: fakeFetch("{}") }), /GEMINI_API_KEY/);
  const capture = {};
  const reply = JSON.stringify({ subjective: [], objective: [], assessment: [], plan: [] });
  await generateNote({ provider: "gemini", segments, config: { geminiApiKey: "k", geminiModel: "m" }, fetchImpl: fakeFetch(reply, capture) });
  assert.equal(capture.init.headers["x-goog-api-key"], "k");
  assert.ok(!capture.url.includes("k="));
});

test("bad model output and unknown providers are rejected", async () => {
  await assert.rejects(generateNote({ provider: "ollama", segments, config: {}, fetchImpl: fakeFetch("not json") }), /expected format/);
  await assert.rejects(generateNote({ provider: "magic", segments }), /Unknown note provider/);
});
