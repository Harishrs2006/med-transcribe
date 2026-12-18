"use strict";

const fs = require("node:fs");

/** Read the medical term list (one term per line, "#" starts a comment). Missing file gives an empty list. */
function loadTerms(file) {
  try {
    return fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
  } catch {
    return [];
  }
}

module.exports = { loadTerms };
