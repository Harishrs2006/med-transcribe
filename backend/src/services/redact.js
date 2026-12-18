"use strict";

/**
 * Remove personal identifiers from transcript text before it is shared.
 *
 * This is a rule-based helper, not a guarantee. It finds structured identifiers
 * (phone, email, Aadhaar, NHS number, PAN, dates, postcodes, record numbers) and names that
 * people introduce themselves with ("my name is ...", "Dr Smith"). It cannot find a name
 * that is only mentioned in passing. Always review a redacted transcript before sharing it.
 */

// --- checksums, so that random digits are not mistaken for identifiers -------------------

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const VERHOEFF_INV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];

/** True when the digit string passes the Verhoeff check used by Aadhaar numbers. */
function verhoeffValid(digits) {
  let c = 0;
  [...digits].reverse().forEach((ch, i) => {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][Number(ch)]];
  });
  return c === 0;
}

/** Check digit to append to `digits` so the result passes verhoeffValid. */
function verhoeffCheckDigit(digits) {
  let c = 0;
  [...digits].reverse().forEach((ch, i) => {
    c = VERHOEFF_D[c][VERHOEFF_P[(i + 1) % 8][Number(ch)]];
  });
  return VERHOEFF_INV[c];
}

/** NHS numbers use a modulus-11 check digit. */
function nhsValid(digits) {
  if (digits.length !== 10) return false;
  const sum = [...digits.slice(0, 9)].reduce((acc, ch, i) => acc + Number(ch) * (10 - i), 0);
  let check = 11 - (sum % 11);
  if (check === 11) check = 0;
  return check !== 10 && check === Number(digits[9]);
}

// --- patterns ---------------------------------------------------------------------------

const MONTHS = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DIGIT_WORDS = "(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)";
const NOT_NAMES = new Set([
  "sorry", "fine", "good", "okay", "ok", "not", "sure", "glad", "afraid", "just", "also", "still", "here", "back",
  "going", "taking", "feeling", "having", "really", "very", "worried", "concerned", "calling", "wondering",
]);

const RULES = [
  { type: "EMAIL", re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi },
  { type: "AADHAAR", re: /(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)/g, valid: (m) => verhoeffValid(m.replace(/\D/g, "")) },
  { type: "PHONE", re: /(?<!\d)(?:\+?91[ -]?|0)?[6-9]\d{4}[ -]?\d{5}(?!\d)/g },
  { type: "NHS_NUMBER", re: /(?<!\d)\d{3}[ -]?\d{3}[ -]?\d{4}(?!\d)/g, valid: (m) => nhsValid(m.replace(/\D/g, "")) },
  { type: "PAN", re: /\b[A-Z]{5}\d{4}[A-Z]\b/g },
  { type: "PHONE", re: /\+\d{1,3}[ -]?\d[\d -]{7,12}\d/g },
  { type: "PHONE", re: new RegExp(`\\b(?:${DIGIT_WORDS}[ ,.-]+){6,}${DIGIT_WORDS}\\b`, "gi") }, // digits read out loud
  { type: "DATE", re: /\b\d{1,2}[/.-]\d{1,2}[/.-](?:\d{4}|\d{2})\b/g },
  { type: "DATE", re: new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?(?: of)? ${MONTHS}\\.?,? (?:19|20)\\d{2}\\b`, "gi") },
  { type: "DATE", re: new RegExp(`\\b${MONTHS}\\.? \\d{1,2}(?:st|nd|rd|th)?,? (?:19|20)\\d{2}\\b`, "gi") },
  { type: "POSTCODE", re: /\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/g },
  { type: "POSTCODE", re: /\b(?:pin ?code|pincode|postcode|zip(?: code)?)\s*(?:is|:)?\s*\d[\d -]{3,8}\d\b/gi },
  { type: "RECORD_ID", re: /\b(?:MRN|patient id|hospital number|record number)\s*(?:is|:|number)?\s*[A-Z0-9][A-Z0-9-]{3,}\b/gi },
  { type: "NAME", re: /\b(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof)\.?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?/g },
  {
    type: "NAME",
    re: /\b(?:my name is|my name's|name is|this is|call me|I am|I'm)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/g,
    group: 1,
    valid: (m) => !NOT_NAMES.has(m.toLowerCase().split(/\s+/)[0]),
  },
];

/**
 * Find identifiers. Returns spans sorted by position, with no overlaps
 * (an earlier rule wins over a later one on the same characters).
 */
function findIdentifiers(text) {
  const found = [];
  for (const rule of RULES) {
    for (const match of text.matchAll(rule.re)) {
      let value = match[0];
      let start = match.index;
      if (rule.group) {
        value = match[rule.group];
        start = match.index + match[0].lastIndexOf(value);
      }
      if (rule.valid && !rule.valid(value)) continue;
      found.push({ type: rule.type, start, end: start + value.length, text: value, rank: RULES.indexOf(rule) });
    }
  }
  found.sort((a, b) => a.start - b.start || a.rank - b.rank || b.end - a.end);
  const spans = [];
  for (const span of found) {
    const last = spans[spans.length - 1];
    if (last && span.start < last.end) continue;
    spans.push({ type: span.type, start: span.start, end: span.end, text: span.text });
  }
  return spans;
}

/** Replace each identifier with a label such as [PHONE]. */
function redact(text) {
  const spans = findIdentifiers(text);
  let out = "";
  let cursor = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start) + `[${span.type}]`;
    cursor = span.end;
  }
  return { text: out + text.slice(cursor), spans };
}

module.exports = { redact, findIdentifiers, verhoeffValid, verhoeffCheckDigit, nhsValid };
