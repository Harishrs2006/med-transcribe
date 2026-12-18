import { useEffect, useState } from "react";
import Account from "./components/Account";
import Login from "./components/Login";
import NewRecording from "./components/NewRecording";
import Patients from "./components/Patients";
import Recording from "./components/Recording";
import Recordings from "./components/Recordings";
import { api, getToken, onUnauthorized, setToken } from "./lib/api";
import { go, useRoute } from "./lib/hooks";

export default function App() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(Boolean(getToken()));
  const [notice, setNotice] = useState("");
  const route = useRoute();

  useEffect(() => {
    onUnauthorized(() => {
      setToken("");
      setUser(null);
      setNotice("Your session ended. Sign in again.");
    });
    if (!getToken()) return;
    api.get("/me").then((r) => setUser(r.user)).catch(() => setToken("")).finally(() => setChecking(false));
  }, []);

  function signOut() {
    setToken("");
    setUser(null);
    go("");
  }

  if (checking) return <p className="muted center">Loading…</p>;
  if (!user) {
    return (
      <>
        {notice && <p role="status" className="notice center">{notice}</p>}
        <Login onSignedIn={(u) => { setNotice(""); setUser(u); }} />
      </>
    );
  }

  const nav = [
    ["recordings", "Recordings"],
    ["new", "New recording"],
    ["patients", "Patients"],
    ["account", "Account"],
  ];
  const current = route.name === "recording" ? "recordings" : route.name;

  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <nav className="topbar" aria-label="Main">
        <strong>Medical Transcription</strong>
        <ul className="plain row">
          {nav.map(([name, label]) => (
            <li key={name}><a href={name === "recordings" ? "#/" : `#/${name}`} aria-current={current === name ? "page" : undefined}>{label}</a></li>
          ))}
        </ul>
        <button type="button" className="link" onClick={signOut}>Sign out</button>
      </nav>
      <main id="main" className="page">
        {route.name === "recordings" && <Recordings />}
        {route.name === "new" && <NewRecording />}
        {route.name === "recording" && <Recording id={route.id} key={route.id} />}
        {route.name === "patients" && <Patients />}
        {route.name === "account" && <Account user={user} onDeleted={signOut} />}
        {!["recordings", "new", "recording", "patients", "account"].includes(route.name) && <p>Page not found. <a href="#/">Go to recordings</a></p>}
      </main>
    </>
  );
}
