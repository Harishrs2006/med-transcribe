import { useState } from "react";
import { api } from "../lib/api";

export default function Account({ user, onDeleted }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function exportData() {
    setError("");
    try {
      await api.download("/me/export", "my-data.json");
    } catch (e) {
      setError(e.message);
    }
  }

  async function deleteAccount(event) {
    event.preventDefault();
    if (!window.confirm("Delete your account, every recording and every transcript? This cannot be undone.")) return;
    try {
      await api.delete("/me", { password });
      onDeleted();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="stack">
      <h1>Account and privacy</h1>
      <p>Signed in as <strong>{user.email}</strong>.</p>

      <section className="card stack">
        <h2>How your data is handled</h2>
        <ul>
          <li>Audio is transcribed by a model running on this computer. It is not sent to a cloud service.</li>
          <li>Audio files are deleted automatically after the retention period set on the server (30 days by default). Transcripts stay until you delete them.</li>
          <li>The optional Gemini note method sends the transcript to Google. The other methods do not.</li>
          <li>This is a learning project and is not approved for real patient data.</li>
        </ul>
      </section>

      <section className="card stack">
        <h2>Download my data</h2>
        <p className="muted">Patients, transcripts, notes and an activity log, as one file.</p>
        <button type="button" onClick={exportData}>Download everything</button>
      </section>

      <form onSubmit={deleteAccount} className="card stack">
        <h2>Delete my account</h2>
        <p className="muted">Removes your account, patients, recordings, audio and notes for good.</p>
        <label>Confirm with your password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" className="danger">Delete account</button>
      </form>
    </div>
  );
}
