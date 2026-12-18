import { useState } from "react";
import { api } from "../lib/api";
import { formatClock } from "../lib/format";

const SECTIONS = [
  ["subjective", "Subjective"],
  ["objective", "Objective"],
  ["assessment", "Assessment"],
  ["plan", "Plan"],
];

const PROVIDERS = [
  ["extractive", "Rules only (private, nothing leaves this computer)"],
  ["ollama", "Local AI model (private, needs Ollama running)"],
  ["gemini", "Google Gemini (sends the transcript to Google)"],
];

/** SOAP note draft. Every line cites the transcript and unsupported lines are flagged. */
export default function NotePanel({ encounterId, note, segments, onCreated, onSeek }) {
  const [provider, setProvider] = useState("extractive");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const startOf = (idx) => segments.find((s) => s.idx === idx)?.start ?? 0;

  async function create() {
    setBusy(true);
    setError("");
    try {
      await api.post(`/encounters/${encounterId}/note`, { provider });
      onCreated();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    await api.download(`/encounters/${encounterId}/note?format=text`, `note-${encounterId}.txt`);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const content = note?.content;
  return (
    <section className="card stack" aria-labelledby="note-heading">
      <h2 id="note-heading">Draft note</h2>
      <p className="muted">A SOAP summary drafted from the transcript. A clinician must check it before it is used.</p>

      <div className="row wrap">
        <label className="inline">
          Method
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            {PROVIDERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <button type="button" onClick={create} disabled={busy}>{busy ? "Working…" : content ? "Create again" : "Create draft"}</button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}

      {content && (
        <>
          {content.warnings.map((w) => <p key={w} className="warning" role="status">⚠ {w}</p>)}
          {SECTIONS.map(([key, title]) => (
            <div key={key}>
              <h3>{title}</h3>
              {content.sections[key].length === 0 ? <p className="muted">Nothing recorded.</p> : (
                <ul>
                  {content.sections[key].map((b, i) => (
                    <li key={i} className={b.supported ? "" : "unverified"}>
                      {b.text}
                      {!b.supported && <strong className="flag"> Unverified: not found in the transcript</strong>}
                      {b.sources.map((s) => (
                        <button key={s} type="button" className="chip small" onClick={() => { onSeek(startOf(s)); document.getElementById(`seg-${s}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); }} title="Show the source line">
                          {formatClock(startOf(s))}
                        </button>
                      ))}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {[["Medicines", content.medicines], ["Conditions and symptoms", content.conditions], ["Tests", content.tests]].map(
            ([label, list]) => list?.length > 0 && <p key={label}><strong>{label} mentioned:</strong> {list.map((m) => m.term).join(", ")}</p>,
          )}
          <div className="row">
            <button type="button" className="secondary" onClick={copy}>{copied ? "Downloaded" : "Download as text"}</button>
            <small className="muted">Made with “{content.provider}” on {new Date(content.generatedAt).toLocaleString()}</small>
          </div>
        </>
      )}
    </section>
  );
}
