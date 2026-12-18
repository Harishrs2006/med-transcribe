"use strict";

const { Router } = require("express");
const { HttpError, parseId, audit, cleanText } = require("../http");

const SEX = new Set(["", "female", "male", "other"]);

function readPatient(body, existing = {}) {
  const name = body.name !== undefined ? cleanText(body.name, { max: 120, required: true, label: "Name" }) : existing.name;
  let age = existing.age ?? null;
  if (body.age !== undefined) {
    if (body.age === null || body.age === "") age = null;
    else {
      age = Number(body.age);
      if (!Number.isInteger(age) || age < 0 || age > 130) throw new HttpError(400, "Age must be a whole number from 0 to 130");
    }
  }
  const sex = body.sex !== undefined ? String(body.sex) : existing.sex ?? "";
  if (!SEX.has(sex)) throw new HttpError(400, "Sex must be female, male, other or blank");
  const medications = body.medications !== undefined ? cleanText(body.medications, { max: 500, label: "Medications" }) : existing.medications ?? "";
  return { name, age, sex, medications };
}

function patientRoutes({ db, auth }) {
  const router = Router();
  router.use(auth);

  const owned = (req) => {
    const row = db.prepare("SELECT * FROM patients WHERE id = ? AND user_id = ?").get(parseId(req.params.id), req.user.id);
    if (!row) throw new HttpError(404, "Patient not found");
    return row;
  };

  router.get("/", (req, res) => {
    const rows = db
      .prepare(
        `SELECT p.id, p.name, p.age, p.sex, p.medications, p.created_at,
                (SELECT COUNT(*) FROM encounters e WHERE e.patient_id = p.id) AS encounters
         FROM patients p WHERE p.user_id = ? ORDER BY p.name COLLATE NOCASE`,
      )
      .all(req.user.id);
    res.json({ patients: rows });
  });

  router.post("/", (req, res) => {
    const p = readPatient(req.body ?? {});
    if (!p.name) throw new HttpError(400, "Name is required");
    const { lastInsertRowid } = db
      .prepare("INSERT INTO patients (user_id, name, age, sex, medications) VALUES (?, ?, ?, ?, ?)")
      .run(req.user.id, p.name, p.age, p.sex, p.medications);
    audit(db, req.user.id, "create_patient", "patient", Number(lastInsertRowid));
    res.status(201).json({ patient: { id: Number(lastInsertRowid), ...p } });
  });

  router.patch("/:id", (req, res) => {
    const existing = owned(req);
    const p = readPatient(req.body ?? {}, existing);
    db.prepare("UPDATE patients SET name = ?, age = ?, sex = ?, medications = ? WHERE id = ?").run(p.name, p.age, p.sex, p.medications, existing.id);
    res.json({ patient: { id: existing.id, ...p } });
  });

  router.delete("/:id", (req, res) => {
    const existing = owned(req);
    db.prepare("DELETE FROM patients WHERE id = ?").run(existing.id); // recordings stay, unlinked
    audit(db, req.user.id, "delete_patient", "patient", existing.id);
    res.status(204).end();
  });

  return router;
}

module.exports = { patientRoutes };
