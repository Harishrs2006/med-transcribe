import { useState } from "react";
import { api } from "../lib/api";
import { formatClock } from "../lib/format";

/**
 * The transcript, one line per speech segment. Lines can be edited, spelling corrections
 * made by the server can be undone, and clicking a time jumps the audio there.
 */
export default function Transcript({ encounterId, segments, corrections, activeIndex, redacted, onSeek, onChanged }) {
  const [editing, setEditing] = useState(null); // { idx, text }
  const [error, setError] = useState("");

  async function save() {
    try {
      await api.patch(`/encounters/${encounterId}/segments/${editing.idx}`, { text: editing.text });
      setEditing(null);
      setError("");
      onChanged();
    } catch (e) {
      setError(e.message);
    }
  }

  async function toggleCorrection(correction) {
    try {
      await api.patch(`/encounters/${encounterId}/corrections/${correction.id}`, { accepted: !correction.accepted });
      setError("");
      onChanged();
    } catch (e) {
      setError(e.message);
    }
  }

  if (!segments.length) return <p className="muted">No speech was found in this recording.</p>;

  return (
    <div>
      {error && <p role="alert" className="error">{error}</p>}
      <ol className="transcript">
        {segments.map((seg, i) => {
          const fixes = corrections.filter((c) => c.segment_idx === seg.idx);
          const isEditing = editing?.idx === seg.idx;
          return (
            <li key={seg.idx} id={`seg-${seg.idx}`} className={i === activeIndex ? "active" : ""}>
              <button type="button" className="time" onClick={() => onSeek(seg.start)} aria-label={`Play from ${formatClock(seg.start)}`}>
                {formatClock(seg.start)}
              </button>
              <div className="line">
                {isEditing ? (
                  <>
                    <textarea
                      aria-label={`Edit line at ${formatClock(seg.start)}`}
                      value={editing.text}
                      onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                      rows={Math.max(2, Math.ceil(editing.text.length / 70))}
                    />
                    <div className="row">
                      <button type="button" onClick={save}>Save</button>
                      <button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p>
                      {seg.text}
                      {seg.edited ? <small className="muted"> (edited)</small> : null}
                    </p>
                    {!redacted && (
                      <div className="row wrap">
                        {fixes.map((c) => (
                          <button key={c.id} type="button" className={`chip ${c.accepted ? "on" : "off"}`} onClick={() => toggleCorrection(c)} title={c.accepted ? "Click to undo this spelling fix" : "Click to apply this spelling fix"}>
                            {c.accepted ? `${c.original} → ${c.replacement}` : `kept “${c.original}”`}
                          </button>
                        ))}
                        <button type="button" className="link small" onClick={() => setEditing({ idx: seg.idx, text: seg.text })}>Edit</button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
