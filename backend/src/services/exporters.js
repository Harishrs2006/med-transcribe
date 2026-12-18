"use strict";

const { redact } = require("./redact");

const pad = (n, width = 2) => String(n).padStart(width, "0");

/** Seconds to a clock string: HH:MM:SS<sep>mmm (VTT uses ".", SRT uses ","). */
function clock(seconds, sep) {
  const total = Math.max(0, Math.round(seconds * 1000));
  const ms = total % 1000;
  const s = Math.floor(total / 1000) % 60;
  const m = Math.floor(total / 60000) % 60;
  const h = Math.floor(total / 3600000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms, 3)}`;
}

function short(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function slug(text) {
  return String(text || "transcript").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "transcript";
}

/**
 * Build a downloadable transcript.
 * format: txt | vtt | srt | json | html
 * options.redact removes personal identifiers; options.timestamps adds [mm:ss] to txt output.
 */
function exportTranscript(encounter, segments, { format = "txt", redactIds = false, timestamps = true } = {}) {
  const rows = segments.map((s) => ({ ...s, text: redactIds ? redact(s.text).text : s.text }));
  const name = `${slug(encounter.title)}-${encounter.id}${redactIds ? "-redacted" : ""}`;

  switch (format) {
    case "txt":
      return {
        contentType: "text/plain; charset=utf-8",
        filename: `${name}.txt`,
        body: rows.map((r) => (timestamps ? `[${short(r.start)}] ${r.text}` : r.text)).join("\n") + "\n",
      };
    case "vtt":
      return {
        contentType: "text/vtt; charset=utf-8",
        filename: `${name}.vtt`,
        body: "WEBVTT\n\n" + rows.map((r) => `${clock(r.start, ".")} --> ${clock(r.end, ".")}\n${r.text}\n`).join("\n"),
      };
    case "srt":
      return {
        contentType: "application/x-subrip; charset=utf-8",
        filename: `${name}.srt`,
        body: rows.map((r, i) => `${i + 1}\n${clock(r.start, ",")} --> ${clock(r.end, ",")}\n${r.text}\n`).join("\n"),
      };
    case "json":
      return {
        contentType: "application/json; charset=utf-8",
        filename: `${name}.json`,
        body: JSON.stringify(
          {
            id: encounter.id,
            title: encounter.title,
            language: encounter.language,
            duration: encounter.duration,
            model: encounter.model,
            redacted: redactIds,
            segments: rows.map(({ idx, start, end, text }) => ({ idx, start, end, text })),
          },
          null,
          2,
        ),
      };
    case "html":
      return {
        contentType: "text/html; charset=utf-8",
        filename: `${name}.html`,
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(encounter.title)}</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#111}
h1{font-size:1.4rem}p{margin:.4rem 0}time{color:#666;font-variant-numeric:tabular-nums;margin-right:.6rem}
.note{color:#666;font-size:.85rem;border-top:1px solid #ddd;margin-top:2rem;padding-top:.6rem}</style></head><body>
<h1>${escapeHtml(encounter.title)}</h1>
${rows.map((r) => `<p><time>${short(r.start)}</time>${escapeHtml(r.text)}</p>`).join("\n")}
<p class="note">Machine-generated transcript${redactIds ? " with personal identifiers removed" : ""}. Check it before relying on it.</p>
</body></html>`,
      };
    default:
      throw Object.assign(new Error(`Unsupported format: ${format}`), { status: 400 });
  }
}

/** Plain-text version of a SOAP note, for copy and paste. */
function noteToText(note) {
  const titles = { subjective: "Subjective", objective: "Objective", assessment: "Assessment", plan: "Plan" };
  const lines = [];
  for (const key of Object.keys(titles)) {
    lines.push(titles[key]);
    const bullets = note.sections[key] || [];
    if (!bullets.length) lines.push("  (nothing recorded)");
    for (const b of bullets) lines.push(`  - ${b.text}${b.supported ? "" : "  [UNVERIFIED]"}`);
    lines.push("");
  }
  const mention = (label, list) => list?.length && lines.push(`${label}: ${list.map((m) => m.term).join(", ")}`);
  mention("Medicines mentioned", note.medicines);
  mention("Conditions and symptoms mentioned", note.conditions);
  mention("Tests mentioned", note.tests);
  if (note.medicines?.length || note.conditions?.length || note.tests?.length) lines.push("");
  lines.push(note.disclaimer);
  return lines.join("\n") + "\n";
}

module.exports = { exportTranscript, noteToText, clock, escapeHtml };
