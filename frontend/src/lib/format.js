/** Seconds as m:ss, or h:mm:ss for long recordings. */
export function formatClock(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Split a search snippet such as "I take [[metformin]] daily" into plain and highlighted parts. */
export function parseSnippet(snippet) {
  const parts = [];
  const re = /\[\[(.*?)\]\]/g;
  let last = 0;
  for (const match of String(snippet ?? "").matchAll(re)) {
    if (match.index > last) parts.push({ text: snippet.slice(last, match.index), mark: false });
    parts.push({ text: match[1], mark: true });
    last = match.index + match[0].length;
  }
  if (last < snippet.length) parts.push({ text: snippet.slice(last), mark: false });
  return parts;
}

export const STATUS_LABEL = {
  queued: "Waiting",
  processing: "Transcribing",
  done: "Ready",
  failed: "Failed",
};

/** Index of the segment being spoken at `time`, or -1 before the first one. */
export function activeSegmentIndex(segments, time) {
  let found = -1;
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].start <= time + 0.05) found = i;
    else break;
  }
  return found;
}

export function formatDate(sqliteUtc) {
  if (!sqliteUtc) return "";
  const date = new Date(sqliteUtc.replace(" ", "T") + "Z");
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function formatBytes(bytes) {
  if (!bytes) return "";
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
