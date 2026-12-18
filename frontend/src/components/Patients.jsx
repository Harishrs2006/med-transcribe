import { useState } from "react";
import { api } from "../lib/api";
import { useLoad } from "../lib/hooks";

const EMPTY = { name: "", age: "", sex: "", medications: "" };

export default function Patients() {
  const { data, error, reload } = useLoad(() => api.get("/patients"), []);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [formError, setFormError] = useState("");

  async function save(event) {
    event.preventDefault();
    setFormError("");
    const body = { ...form, age: form.age === "" ? null : Number(form.age) };
    try {
      if (editingId) await api.patch(`/patients/${editingId}`, body);
      else await api.post("/patients", body);
      setForm(EMPTY);
      setEditingId(null);
      reload();
    } catch (e) {
      setFormError(e.message);
    }
  }

  async function remove(patient) {
    if (!window.confirm(`Delete ${patient.name}? Their recordings are kept but no longer linked.`)) return;
    try {
      await api.delete(`/patients/${patient.id}`);
      reload();
    } catch (e) {
      setFormError(e.message);
    }
  }

  return (
    <div className="stack">
      <h1>Patients</h1>
      <p className="notice">Use made-up names only. This app is not approved for real patient data.</p>

      <form onSubmit={save} className="card stack">
        <h2>{editingId ? "Edit patient" : "Add a patient"}</h2>
        <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} required /></label>
        <div className="row wrap">
          <label>Age<input type="number" min="0" max="130" value={form.age} onChange={(e) => setForm({ ...form, age: e.target.value })} /></label>
          <label>
            Sex
            <select value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })}>
              <option value="">Not stated</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="other">Other</option>
            </select>
          </label>
        </div>
        <label>
          Current medicines
          <input value={form.medications} onChange={(e) => setForm({ ...form, medications: e.target.value })} placeholder="metformin, ramipril" maxLength={500} />
          <small className="muted">Comma separated. These help the speech model spell the names correctly.</small>
        </label>
        {formError && <p role="alert" className="error">{formError}</p>}
        <div className="row">
          <button type="submit">{editingId ? "Save changes" : "Add patient"}</button>
          {editingId && <button type="button" className="secondary" onClick={() => { setEditingId(null); setForm(EMPTY); }}>Cancel</button>}
        </div>
      </form>

      {error && <p role="alert" className="error">{error.message}</p>}
      <ul className="plain stack">
        {(data?.patients ?? []).map((p) => (
          <li key={p.id} className="card row between wrap">
            <span>
              <strong>{p.name}</strong>
              <span className="muted">{p.age != null ? ` · ${p.age}` : ""}{p.sex ? ` · ${p.sex}` : ""} · {p.encounters} recording{p.encounters === 1 ? "" : "s"}</span>
              {p.medications && <><br /><small className="muted">Medicines: {p.medications}</small></>}
            </span>
            <span className="row">
              <button type="button" className="secondary" onClick={() => { setEditingId(p.id); setForm({ name: p.name, age: p.age ?? "", sex: p.sex ?? "", medications: p.medications ?? "" }); }}>Edit</button>
              <button type="button" className="danger" onClick={() => remove(p)}>Delete</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
