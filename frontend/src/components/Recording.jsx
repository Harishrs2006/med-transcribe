import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { STATUS_LABEL, activeSegmentIndex, formatClock, formatDate } from "../lib/format";
import { go, useLoad } from "../lib/hooks";
import NotePanel from "./NotePanel";
import Transcript from "./Transcript";

const FORMATS = [
  ["txt", "Text (.txt)"],
  ["vtt", "Subtitles (.vtt)"],
  ["srt", "Subtitles (.srt)"],
  ["html", "Web page (.html)"],
  ["json", "Data (.json)"],
];

export default function Recording({ id }) {
  const { data, error, reload } = useLoad(() => api.get(`/encounters/${id}`), [id]);
  const patients = useLoad(() => api.get("/patients"), []);
  const [audioUrl, setAudioUrl] = useState("");
  const [time, setTime] = useState(0);
  const [redactedView, setRedactedView] = useState(false);
  const [redactedText, setRedactedText] = useState(null);
  const [format, setFormat] = useState("txt");
  const [redactDownload, setRedactDownload] = useState(true);
  const [actionError, setActionError] = useState("");
  const audio = useRef(null);

  const status = data?.encounter.status;
  const hasAudio = data?.encounter.has_audio;

  // Poll while the server is still working on it.
  useEffect(() => {
    if (status !== "queued" && status !== "processing") return undefined;
    const timer = setInterval(reload, 3000);
    return () => clearInterval(timer);
  }, [status, reload]);

  // Load the audio through the API so the sign-in token is sent.
  useEffect(() => {
    if (!hasAudio) return undefined;
    let alive = true;
    let url = "";
    api.blob(`/encounters/${id}/audio`).then((blob) => {
      if (!alive) return;
      url = URL.createObjectURL(blob);
      setAudioUrl(url);
    }).catch(() => {});
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, hasAudio]);

  // A read-only view with personal identifiers removed.
  useEffect(() => {
    if (!redactedView || status !== "done") return undefined;
    let alive = true;
    api.blob(`/encounters/${id}/transcript?format=json&redact=1`).then(async (blob) => {
      const json = JSON.parse(await blob.text());
      if (alive) setRedactedText(new Map(json.segments.map((s) => [s.idx, s.text])));
    }).catch(() => alive && setActionError("Could not load the redacted view."));
    return () => {
      alive = false;
    };
  }, [redactedView, status, id, data?.segments]);

  const shownSegments = useMemo(() => {
    const segments = data?.segments ?? [];
    return redactedView && redactedText ? segments.map((s) => ({ ...s, text: redactedText.get(s.idx) ?? s.text })) : segments;
  }, [data?.segments, redactedView, redactedText]);

  if (error && !data) return <p role="alert" className="error">{error.message} <a href="#/">Back to recordings</a></p>;
  if (!data) return <p className="muted">Loading…</p>;

  const { encounter, segments, corrections, note } = data;

  function seek(seconds) {
    if (!audio.current) return;
    audio.current.currentTime = seconds;
    audio.current.play().catch(() => {});
  }

  async function run(action) {
    setActionError("");
    try {
      await action();
    } catch (e) {
      setActionError(e.message);
    }
  }

  const rename = () => {
    const title = window.prompt("Title", encounter.title);
    if (title?.trim()) run(async () => { await api.patch(`/encounters/${id}`, { title: title.trim() }); reload(); });
  };
  const remove = () => {
    if (window.confirm("Delete this recording, its audio and its transcript? This cannot be undone.")) {
      run(async () => { await api.delete(`/encounters/${id}`); go(""); });
    }
  };

  return (
    <div className="stack">
      <p><a href="#/">← All recordings</a></p>
      <header className="row between wrap">
        <div>
          <h1>{encounter.title}</h1>
          <p className="muted">
            {formatDate(encounter.created_at)}
            {encounter.duration ? ` · ${formatClock(encounter.duration)}` : ""}
            {encounter.language ? ` · ${encounter.language}` : ""}
            {encounter.model ? ` · model ${encounter.model}` : ""}
          </p>
        </div>
        <span className={`badge ${status}`} role="status">{STATUS_LABEL[status]}</span>
      </header>

      {actionError && <p role="alert" className="error">{actionError}</p>}
      {(status === "queued" || status === "processing") && (
        <p className="card" role="status">
          {status === "queued" ? "Waiting for the speech service…" : "Transcribing. This page updates by itself. A long recording can take a few minutes."}
        </p>
      )}
      {status === "failed" && (
        <div className="card stack">
          <p role="alert" className="error">Transcription failed: {encounter.error}</p>
          {hasAudio && <button type="button" onClick={() => run(async () => { await api.post(`/encounters/${id}/retry`); reload(); })}>Try again</button>}
        </div>
      )}

      <div className="row wrap">
        <label className="inline">
          Patient
          <select value={encounter.patient_id ?? ""} onChange={(e) => run(async () => { await api.patch(`/encounters/${id}`, { patientId: e.target.value || null }); reload(); })}>
            <option value="">No patient</option>
            {(patients.data?.patients ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <button type="button" className="secondary" onClick={rename}>Rename</button>
        <button type="button" className="danger" onClick={remove}>Delete</button>
      </div>

      {hasAudio ? (
        audioUrl ? <audio ref={audio} controls src={audioUrl} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} aria-label="Recording audio" /> : <p className="muted">Loading audio…</p>
      ) : (
        <p className="muted">The audio for this recording was deleted after the retention period. The transcript is kept.</p>
      )}

      {status === "done" && (
        <>
          <section className="card stack" aria-labelledby="transcript-heading">
            <div className="row between wrap">
              <h2 id="transcript-heading">Transcript</h2>
              <label className="inline">
                <input type="checkbox" checked={redactedView} onChange={(e) => setRedactedView(e.target.checked)} />
                Hide personal details
              </label>
            </div>
            {redactedView && <p className="muted">Names, phone numbers, dates and ID numbers are hidden in this view. The search is rule-based and can miss things, so check before sharing.</p>}
            <Transcript
              encounterId={id}
              segments={shownSegments}
              corrections={corrections}
              activeIndex={activeSegmentIndex(segments, time)}
              redacted={redactedView}
              onSeek={seek}
              onChanged={reload}
            />
          </section>

          <section className="card stack" aria-labelledby="download-heading">
            <h2 id="download-heading">Download</h2>
            <div className="row wrap">
              <label className="inline">
                Format
                <select value={format} onChange={(e) => setFormat(e.target.value)}>
                  {FORMATS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="inline">
                <input type="checkbox" checked={redactDownload} onChange={(e) => setRedactDownload(e.target.checked)} />
                Remove personal details
              </label>
              <button type="button" onClick={() => run(() => api.download(`/encounters/${id}/transcript?format=${format}${redactDownload ? "&redact=1" : ""}`, `transcript.${format}`))}>Download</button>
            </div>
          </section>

          <NotePanel encounterId={id} note={note} segments={segments} onCreated={reload} onSeek={seek} />
        </>
      )}
    </div>
  );
}
