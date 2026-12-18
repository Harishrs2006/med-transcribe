"use strict";

const fs = require("node:fs");

/**
 * Read the medical term list. One term per line; "#" starts a comment, and a comment such as
 * "# --- [medicine] Pain relief" sets the kind for the terms below it.
 * Returns [{ term, kind }]. A missing file gives an empty list.
 */
function loadTerms(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const terms = [];
  let kind = "term";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#")) {
      const header = /^#\s*---\s*\[(\w+)\]/.exec(line);
      if (header) kind = header[1];
      continue;
    }
    terms.push({ term: line, kind });
  }
  return terms;
}

module.exports = { loadTerms };
