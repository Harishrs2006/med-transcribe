import { useState } from "react";
import { api } from "../lib/api";
import { STATUS_LABEL, formatClock, formatDate, parseSnippet } from "../lib/format";
import { useLoad } from "../lib/hooks";

export default function Recordings() {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");

  const list = useLoad(() => api.get(`/encounters${submitted ? `?q=${encodeURIComponent(submitted)}` : ""}`), [submitted]);
  const hits = useLoad(() => (submitted ? api.get(`/encounters/search?q=${encodeURIComponent(submitted)}`) : Promise.resolve({ results: [] })), [submitted]);

  const encounters = list.data?.encounters ?? [];
  return (
    <div className="stack">
      <div className="row between">
        <h1>Recordings</h1>
        <a className="button" href="#/new">+ New recording</a>
      </div>

      <form role="search" className="row" onSubmit={(e) => { e.preventDefault(); setSubmitted(query.trim()); }}>
        <input type="search" aria-label="Search all transcripts" placeholder="Search what was said, e.g. metformin" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="submit" className="secondary">Search</button>
        {submitted && <button type="button" className="link" onClick={() => { setQuery(""); setSubmitted(""); }}>Clear</button>}
      </form>

      {list.error && <p role="alert" className="error">{list.error.message}</p>}
      {list.loading && <p className="muted">Loading…</p>}
      {!list.loading && !encounters.length && (
        <p className="card muted">{submitted ? "Nothing matched that search." : "No recordings yet. Start with “New recording”."}</p>
      )}

      {submitted && hits.data?.results.length > 0 && (
        <section aria-label="Matching lines" className="card stack">
          <h2>Matching lines</h2>
          <ul className="plain">
            {hits.data.results.map((r) => (
              <li key={`${r.encounter_id}-${r.idx}`}>
                <a href={`#/recording/${r.encounter_id}`}>
                  <strong>{r.title}</strong> <span className="muted">at {formatClock(r.start)}</span>
                </a>
                <div>{parseSnippet(r.snippet).map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <ul className="plain stack">
        {encounters.map((e) => (
          <li key={e.id} className="card">
            <a href={`#/recording/${e.id}`} className="row between">
              <span>
                <strong>{e.title}</strong>
                {e.patient_name && <span className="muted"> · {e.patient_name}</span>}
                <br />
                <small className="muted">{formatDate(e.created_at)}{e.duration ? ` · ${formatClock(e.duration)}` : ""}</small>
              </span>
              <span className={`badge ${e.status}`}>{STATUS_LABEL[e.status]}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
