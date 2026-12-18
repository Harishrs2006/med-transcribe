"use strict";

/**
 * Draft a SOAP note (Subjective, Objective, Assessment, Plan) from a transcript.
 *
 * Three providers:
 *   extractive  rule-based, no AI, nothing leaves the machine (default)
 *   ollama      a local language model
 *   gemini      Google's API (the transcript is sent to Google: check your privacy rules first)
 *
 * Whatever writes the draft, every bullet must cite the transcript segments it came from, and
 * `groundBullet` checks the wording and any numbers against those segments. A bullet the cited
 * text does not support is kept but flagged, so a person can see and remove it. A draft is a
 * starting point for a clinician to review, never a finished record.
 */

const SECTIONS = ["subjective", "objective", "assessment", "plan"];

const CUES = {
  plan: /\b(prescrib\w*|prescription|take (?:one|two|three|\d+)|once a day|twice a day|three times a day|review (?:you|in|it)|follow[- ]?up|come back|see you|refer\w*|advis\w*|recommend\w*|blood tests?|x-?ray|scan|ultrasound|book\w*|appointment|stop taking|start taking|increase|decrease|plenty of fluids|get some rest|avoid|if it gets worse|if (?:you|it) (?:don't|doesn't|do not)|call (?:us|111|999))\b/i,
  objective: /\b(examin\w*|blood pressure|temperature|pulse|heart rate|oxygen|sats|saturations?|respiratory rate|weigh\w*|bmi|tender\w*|auscultat\w*|listen(?:ing)? to your chest|reading|result|\d{2,3} over \d{2,3}|\d+(?:\.\d+)? ?(?:degrees|celsius|bpm|kg))\b/i,
  assessment: /\b(diagnos\w*|likely|probably|suspect\w*|looks like|sounds like|could be|may be|might be|i think (?:it|you|this|that)|consistent with|rule out|differential)\b/i,
  subjective: /\b(pain|ache|aching|cough\w*|fever\w*|nausea|vomit\w*|diarrh\w*|dizz\w*|tired|fatigue\w*|headache|short of breath|breathless\w*|rash|itch\w*|sore|swell\w*|swollen|bleed\w*|appetite|sleep\w*|since|started|worse|better|history|allerg\w*|smok\w*|alcohol|i take|i'm taking|i have|i've had|my \w+ (?:hurts?|is|has)|for (?:the last )?\w+ (?:days?|weeks?|months?|hours?))\b/i,
};

const STOPWORDS = new Set((
  "the and for that this with have has had was were are you your they them their from what when which would could should " +
  "will been being not but all any can did does doing get got just like more much now off one our out over than then there " +
  "these those too very who why how also into its about after before because while where yes okay well right"
).split(" "));

function tokens(text) {
  return (text.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g) || []).filter((t) => /\d/.test(t) || (t.length >= 3 && !STOPWORDS.has(t)));
}

function stem(word) {
  if (/\d/.test(word)) return word;
  return word.replace(/(ing|ed|es|s|ly)$/, "");
}

/**
 * Score how well `text` is supported by the cited source texts.
 * Returns { score, supported, missing }. A number in the bullet that is not in the sources
 * always makes the bullet unsupported, so a made-up dose or reading cannot slip through.
 */
function groundBullet(text, sourceTexts) {
  const source = sourceTexts.join(" ");
  const sourceSet = new Set(tokens(source).map(stem));
  const own = tokens(text);
  const content = own.filter((t) => !/^\d/.test(t));
  const numbers = own.filter((t) => /^\d/.test(t));

  const missing = content.filter((t) => !sourceSet.has(stem(t)));
  const numbersMissing = numbers.filter((n) => !tokens(source).includes(n));
  const score = content.length ? (content.length - missing.length) / content.length : 1;
  return {
    score: Math.round(score * 100) / 100,
    supported: score >= 0.6 && numbersMissing.length === 0,
    missing: [...missing, ...numbersMissing],
  };
}

const FILLER = /^(?:(?:okay|ok|right|so|and|but|well|yeah|yes|alright|now|um|uh|erm)\b[,.]?\s*)+/i;

/**
 * Join the transcript lines back into continuous text and split it into real sentences.
 * Whisper starts a new line wherever it likes, so a sentence can run across several lines;
 * each sentence keeps the numbers of every line it touches as its sources.
 */
function sentenceUnits(segments) {
  let text = "";
  const spans = [];
  for (const seg of segments) {
    const t = seg.text.trim();
    if (!t) continue;
    if (text) text += " ";
    spans.push({ from: text.length, to: text.length + t.length, idx: seg.idx });
    text += t;
  }
  const units = [];
  // A sentence ends at . ? or ! followed by a space or the end, so "38.5" stays in one piece.
  for (const match of text.matchAll(/\S[\s\S]*?(?:[.?!]+(?=\s|$)|$)/g)) {
    const end = match.index + match[0].length;
    const cleaned = match[0].trim().replace(FILLER, "").trim();
    if (cleaned.length < 3) continue;
    const sources = spans.filter((sp) => sp.from < end && sp.to > match.index).map((sp) => sp.idx);
    units.push({ text: cleaned.charAt(0).toUpperCase() + cleaned.slice(1), sources });
  }
  return units;
}

/** Rule-based draft. Each sentence goes to the first section whose cue it matches. */
function extractiveNote(segments, terms = []) {
  const sections = Object.fromEntries(SECTIONS.map((s) => [s, []]));
  for (const unit of sentenceUnits(segments)) {
    if (unit.text.endsWith("?") && !CUES.plan.test(unit.text)) continue; // questions are not findings
    const section = ["plan", "objective", "assessment", "subjective"].find((name) => CUES[name].test(unit.text));
    if (section) sections[section].push(unit);
  }

  // Terms the speaker mentioned, grouped by kind. A plain string counts as a medicine.
  const mentioned = { medicine: [], condition: [], test: [] };
  for (const entry of terms) {
    const { term, kind } = typeof entry === "string" ? { term: entry, kind: "medicine" } : entry;
    const group = kind === "symptom" ? "condition" : kind;
    if (!mentioned[group]) continue;
    const re = new RegExp(`(?<![\\w-])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "i");
    const sources = segments.filter((s) => re.test(s.text)).map((s) => s.idx);
    if (sources.length) mentioned[group].push({ term, sources });
  }
  const medicines = mentioned.medicine;
  const conditions = mentioned.condition;
  const tests = mentioned.test;
  return { sections, medicines, conditions, tests };
}

// --- language-model providers -------------------------------------------------------------

function buildPrompt(segments) {
  const transcript = segments.map((s) => `[${s.idx}] ${s.text}`).join("\n");
  return [
    "You are a clinical documentation assistant. Write a draft SOAP note from the consultation transcript below.",
    "Rules:",
    "- Use ONLY facts that are stated in the transcript. Do not add diagnoses, doses, tests or advice that were not said.",
    "- If something is unclear or missing, leave it out. Never guess.",
    "- Every bullet must cite the transcript line numbers it came from.",
    'Reply with JSON only, in this shape: {"subjective":[{"text":"...","sources":[1,2]}],"objective":[],"assessment":[],"plan":[]}',
    "",
    "Transcript:",
    transcript,
  ].join("\n");
}

function parseModelJson(raw) {
  const cleaned = String(raw).trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const data = JSON.parse(cleaned);
  const sections = {};
  for (const name of SECTIONS) {
    const list = Array.isArray(data[name]) ? data[name] : [];
    sections[name] = list
      .filter((b) => b && typeof b.text === "string" && b.text.trim())
      .map((b) => ({
        text: b.text.trim(),
        sources: (Array.isArray(b.sources) ? b.sources : []).map(Number).filter(Number.isInteger),
      }));
  }
  return sections;
}

async function callOllama(prompt, config, fetchImpl) {
  const response = await fetchImpl(`${config.ollamaUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: config.ollamaModel,
      stream: false,
      format: "json",
      options: { temperature: 0.1 },
      messages: [{ role: "user", content: prompt }],
    }),
    signal: AbortSignal.timeout(5 * 60 * 1000),
  });
  if (!response.ok) throw new Error(`Ollama returned ${response.status}`);
  return (await response.json()).message.content;
}

async function callGemini(prompt, config, fetchImpl) {
  if (!config.geminiApiKey) throw new Error("GEMINI_API_KEY is not set");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": config.geminiApiKey },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
    }),
    signal: AbortSignal.timeout(2 * 60 * 1000),
  });
  if (!response.ok) throw new Error(`Gemini returned ${response.status}`);
  const body = await response.json();
  return body.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
}

/** Create the note, then check every bullet against the transcript it cites. */
async function generateNote({ provider = "extractive", segments, terms = [], config = {}, fetchImpl = fetch }) {
  const byIdx = new Map(segments.map((s) => [s.idx, s.text]));
  let sections;
  let medicines = [];
  let conditions = [];
  let tests = [];
  const warnings = [];

  if (provider === "extractive") {
    ({ sections, medicines, conditions, tests } = extractiveNote(segments, terms));
  } else if (provider === "ollama" || provider === "gemini") {
    const prompt = buildPrompt(segments);
    const raw = provider === "ollama" ? await callOllama(prompt, config, fetchImpl) : await callGemini(prompt, config, fetchImpl);
    try {
      sections = parseModelJson(raw);
    } catch {
      throw new Error("The language model did not return a note in the expected format");
    }
    ({ medicines, conditions, tests } = extractiveNote(segments, terms));
  } else {
    throw new Error(`Unknown note provider: ${provider}`);
  }

  let flagged = 0;
  for (const name of SECTIONS) {
    sections[name] = sections[name].map((bullet) => {
      const cited = bullet.sources.filter((i) => byIdx.has(i));
      const check = cited.length
        ? groundBullet(bullet.text, cited.map((i) => byIdx.get(i)))
        : { score: 0, supported: false, missing: ["no valid source cited"] };
      if (!check.supported) flagged++;
      return { text: bullet.text, sources: cited, supported: check.supported, support: check.score, missing: check.missing };
    });
  }
  if (flagged) warnings.push(`${flagged} bullet${flagged === 1 ? "" : "s"} could not be matched to the transcript. Check them before use.`);
  if (SECTIONS.every((s) => sections[s].length === 0)) warnings.push("No findings were detected in this transcript.");

  return {
    version: 1,
    provider,
    generatedAt: new Date().toISOString(),
    disclaimer: "Draft generated from a transcript. A clinician must review it before it is used.",
    sections,
    medicines,
    conditions,
    tests,
    warnings,
  };
}

module.exports = { generateNote, extractiveNote, groundBullet, buildPrompt, parseModelJson, SECTIONS };
