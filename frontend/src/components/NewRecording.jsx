import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { formatBytes } from "../lib/format";
import { go } from "../lib/hooks";
import Recorder from "./Recorder";

const LANGUAGES = [
  ["", "Detect automatically"],
  ["en", "English"],
  ["hi", "Hindi"],
  ["kn", "Kannada"],
  ["ta", "Tamil"],
  ["te", "Telugu"],
];

export default function NewRecording() {
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState("");
  const [patientId, setPatientId] = useState("");
  const [language, setLanguage] = useState("");
  const [terms, setTerms] = useState("");
  const [patients, setPatients] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get("/patients").then((r) => setPatients(r.patients)).catch(() => {});
  }, []);

  const preview = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  async function submit(event) {
    event.preventDefault();
    if (!file) return;
    setBusy(true);
    setError("");
    const form = new FormData();
    form.append("title", title || "Consultation");
    if (patientId) form.append("patientId", patientId);
    if (language) form.append("language", language);
    if (terms) form.append("terms", terms);
    form.append("audio", file, file.name);
    try {
      const { encounter } = await api.upload("/encounters", form);
      go(`recording/${encounter.id}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="stack">
      <h1>New recording</h1>

      <section className="card stack">
        <h2>1. Add the audio</h2>
        <Recorder onRecorded={setFile} disabled={busy} />
        <p className="muted">or</p>
        <label>
          Upload a file
          <input type="file" accept="audio/*,video/webm,video/mp4" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        </label>
        {file && (
          <div>
            <p>{file.name} <span className="muted">({formatBytes(file.size)})</span></p>
            <audio controls src={preview} aria-label="Preview of the recording" />
          </div>
        )}
      </section>

      <section className="card stack">
        <h2>2. Details</h2>
        <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Consultation" maxLength={120} /></label>
        <label>
          Patient
          <select value={patientId} onChange={(e) => setPatientId(e.target.value)}>
            <option value="">No patient</option>
            {patients.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <small className="muted">The patient's medicines help the speech model spell drug names correctly.</small>
        </label>
        <label>
          Language
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
          </select>
          <small className="muted">Non-English recordings need a multilingual model on the server (see the README).</small>
        </label>
        <label>
          Words to expect <small className="muted">(optional)</small>
          <input value={terms} onChange={(e) => setTerms(e.target.value)} placeholder="ticagrelor, atorvastatin" maxLength={500} />
        </label>
      </section>

      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" disabled={!file || busy}>{busy ? "Uploading…" : "Transcribe"}</button>
    </form>
  );
}
