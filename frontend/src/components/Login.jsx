import { useState } from "react";
import { api, setToken } from "../lib/api";

export default function Login({ onSignedIn }) {
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { token, user } = await api.post(mode === "login" ? "/auth/login" : "/auth/register", { email, password });
      setToken(token);
      onSignedIn(user);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <h1>Medical Transcription</h1>
      <p className="muted">Turn consultation recordings into text on your own computer.</p>

      <form onSubmit={submit} className="card stack">
        <h2>{mode === "login" ? "Sign in" : "Create an account"}</h2>
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            minLength={mode === "register" ? 10 : undefined}
            required
          />
          {mode === "register" && <small className="muted">At least 10 characters.</small>}
        </label>
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>
          {mode === "login" ? "New here? Create an account" : "Already have an account? Sign in"}
        </button>
      </form>

      <p className="notice">
        This is a learning project, not a medical device. Do not use it with real patient information.
      </p>
    </main>
  );
}
