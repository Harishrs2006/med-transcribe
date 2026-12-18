"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { redact, verhoeffCheckDigit, verhoeffValid, nhsValid } = require("../src/services/redact");

// Build numbers that pass the real checksums, so no real person's number appears in the tests.
function aadhaarLike(prefix11) {
  return prefix11 + verhoeffCheckDigit(prefix11);
}
function nhsLike(prefix9) {
  const sum = [...prefix9].reduce((acc, ch, i) => acc + Number(ch) * (10 - i), 0);
  let check = 11 - (sum % 11);
  if (check === 11) check = 0;
  return prefix9 + check;
}
const types = (text) => redact(text).spans.map((s) => s.type);

test("checksums accept valid numbers and reject changed ones", () => {
  const good = aadhaarLike("23456789012");
  assert.equal(verhoeffValid(good), true);
  assert.equal(verhoeffValid(good.slice(0, 11) + ((Number(good[11]) + 1) % 10)), false);
  const nhs = nhsLike("943476591");
  assert.equal(nhsValid(nhs), true);
  assert.equal(nhsValid(nhs.slice(0, 9) + ((Number(nhs[9]) + 1) % 10)), false);
});

test("Aadhaar numbers with a valid checksum are redacted, with or without spaces", () => {
  const n = aadhaarLike("23456789012");
  const spaced = `${n.slice(0, 4)} ${n.slice(4, 8)} ${n.slice(8)}`;
  assert.equal(redact(`My Aadhaar is ${spaced}.`).text, "My Aadhaar is [AADHAAR].");
  assert.equal(redact(`number ${n} ok`).text, "number [AADHAAR] ok");
});

test("twelve random digits that fail the checksum are left alone", () => {
  const n = aadhaarLike("23456789012");
  const wrong = n.slice(0, 11) + ((Number(n[11]) + 3) % 10);
  assert.deepEqual(types(`reference ${wrong}`), []);
});

test("NHS numbers are redacted only when the check digit is right", () => {
  const n = nhsLike("943476591");
  assert.equal(redact(`NHS number ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`).text.includes("[NHS_NUMBER]"), true);
  const wrong = n.slice(0, 9) + ((Number(n[9]) + 1) % 10);
  assert.equal(types(`value ${wrong}`).includes("NHS_NUMBER"), false);
});

test("phone numbers: Indian mobile, international and digits read aloud", () => {
  assert.equal(redact("Call me on 9876543210 please").text, "Call me on [PHONE] please");
  assert.equal(redact("it is +91 98765 43210").text, "it is [PHONE]");
  assert.equal(redact("or +44 7700 900123 anytime").text, "or [PHONE] anytime");
  assert.deepEqual(types("it's seven zero one nine two eight two zero one eight"), ["PHONE"]);
});

test("email, PAN and record numbers", () => {
  assert.equal(redact("write to anita.rao@example.com").text, "write to [EMAIL]");
  assert.equal(redact("PAN ABCDE1234F here").text, "PAN [PAN] here");
  assert.equal(redact("MRN 884213 on file").text, "[RECORD_ID] on file");
});

test("dates in numeric and spoken forms", () => {
  assert.equal(redact("born 12/03/1985").text, "born [DATE]");
  assert.equal(redact("born on 12th of March 1985").text, "born on [DATE]");
  assert.equal(redact("born March 12, 1985").text, "born [DATE]");
});

test("postcodes", () => {
  assert.equal(redact("I live at SW1A 1AA now").text, "I live at [POSTCODE] now");
  assert.equal(redact("my pincode is 560037").text, "my [POSTCODE]");
});

test("names the speaker gives and titled names", () => {
  assert.equal(redact("Hello, my name is Priya Nair and I have a cough").text, "Hello, my name is [NAME] and I have a cough");
  assert.equal(redact("You will see Dr Mehta next week").text, "You will see [NAME] next week");
});

test("ordinary sentences are not changed", () => {
  const text = "I'm Sorry about that. My blood pressure was 120 over 80 and my temperature was 38.5 for 3 days.";
  const result = redact(text);
  assert.equal(result.text, text);
  assert.deepEqual(result.spans, []);
});

test("spans point at the original characters", () => {
  const text = "Email bob@example.com now";
  const [span] = redact(text).spans;
  assert.equal(text.slice(span.start, span.end), "bob@example.com");
});
