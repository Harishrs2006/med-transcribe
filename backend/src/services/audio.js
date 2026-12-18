"use strict";

/** Recognise common audio and video containers from their first bytes. Returns a MIME type or null. */
function sniffAudio(buf) {
  if (!buf || buf.length < 12) return null;
  const ascii = (a, b) => buf.toString("latin1", a, b);
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WAVE") return "audio/wav";
  if (ascii(0, 3) === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) return "audio/mpeg";
  if (ascii(0, 4) === "OggS") return "audio/ogg";
  if (ascii(0, 4) === "fLaC") return "audio/flac";
  if (ascii(4, 8) === "ftyp") return "audio/mp4";
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return "audio/webm";
  return null;
}

/** Apply the accepted corrections to a segment's raw text. Offsets refer to rawText. */
function applyCorrections(rawText, corrections) {
  let text = rawText;
  const accepted = corrections.filter((c) => c.accepted).sort((a, b) => b.start - a.start);
  for (const c of accepted) text = text.slice(0, c.start) + c.replacement + text.slice(c.end);
  return text;
}

module.exports = { sniffAudio, applyCorrections };
