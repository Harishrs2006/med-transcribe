"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadTerms } = require("../src/services/terms");

test("terms take the kind from the heading above them", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "terms-")), "t.txt");
  fs.writeFileSync(file, "# intro\n\n# --- [medicine] Pain\nparacetamol\n\n# --- [condition] Chest\nasthma\n# a plain comment\nwheeze\n\n# --- [test] Tests\nECG\n");
  assert.deepEqual(loadTerms(file), [
    { term: "paracetamol", kind: "medicine" },
    { term: "asthma", kind: "condition" },
    { term: "wheeze", kind: "condition" },
    { term: "ECG", kind: "test" },
  ]);
});

test("a missing file gives an empty list", () => {
  assert.deepEqual(loadTerms("/no/such/file.txt"), []);
});

test("the real term list has all the kinds and no blank terms", () => {
  const terms = loadTerms(path.join(__dirname, "..", "..", "asr-service", "data", "medical_terms.txt"));
  const kinds = new Set(terms.map((t) => t.kind));
  for (const kind of ["medicine", "condition", "symptom", "test"]) assert.ok(kinds.has(kind), kind);
  assert.ok(!kinds.has("term"));
  assert.ok(terms.length > 250);
  assert.ok(terms.every((t) => t.term.trim() === t.term && t.term.length > 1));
  assert.equal(terms.find((t) => t.term === "metformin").kind, "medicine");
  assert.equal(terms.find((t) => t.term === "asthma").kind, "condition");
});
