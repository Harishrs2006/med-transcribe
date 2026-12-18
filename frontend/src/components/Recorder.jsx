import { useEffect, useRef, useState } from "react";
import { formatClock } from "../lib/format";

const TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"];

function pickType() {
  if (typeof MediaRecorder === "undefined") return "";
  return TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

/** Record from the microphone. Calls onRecorded(File) when the user stops. */
export default function Recorder({ onRecorded, disabled }) {
  const [state, setState] = useState("idle"); // idle | recording | paused
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const recorder = useRef(null);
  const chunks = useRef([]);
  const stream = useRef(null);
  const timer = useRef(null);

  useEffect(() => () => {
    clearInterval(timer.current);
    stream.current?.getTracks().forEach((t) => t.stop());
  }, []);

  const supported = typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

  async function start() {
    setError("");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setError(e.name === "NotAllowedError" ? "Microphone access was blocked. Allow it in your browser and try again." : "No microphone was found.");
      return;
    }
    const mimeType = pickType();
    chunks.current = [];
    recorder.current = new MediaRecorder(stream.current, mimeType ? { mimeType } : undefined);
    recorder.current.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    recorder.current.onstop = () => {
      const type = recorder.current.mimeType || mimeType || "audio/webm";
      const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
      onRecorded(new File([new Blob(chunks.current, { type })], `recording.${ext}`, { type }));
      stream.current?.getTracks().forEach((t) => t.stop());
    };
    recorder.current.start(1000);
    setSeconds(0);
    setState("recording");
    timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
  }

  function togglePause() {
    if (state === "recording") {
      recorder.current.pause();
      clearInterval(timer.current);
      setState("paused");
    } else {
      recorder.current.resume();
      timer.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      setState("recording");
    }
  }

  function stop() {
    clearInterval(timer.current);
    recorder.current.stop();
    setState("idle");
  }

  if (!supported) return <p className="muted">Recording is not available in this browser. Upload a file instead.</p>;

  return (
    <div className="recorder">
      {state === "idle" ? (
        <button type="button" onClick={start} disabled={disabled}>● Record</button>
      ) : (
        <>
          <span className={`dot ${state}`} aria-hidden="true" />
          <output aria-live="off" className="clock">{formatClock(seconds)}</output>
          <button type="button" className="secondary" onClick={togglePause}>{state === "recording" ? "Pause" : "Resume"}</button>
          <button type="button" onClick={stop}>■ Stop</button>
        </>
      )}
      {error && <p role="alert" className="error">{error}</p>}
    </div>
  );
}
