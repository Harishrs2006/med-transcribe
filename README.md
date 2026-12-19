# Medical Transcription

[![CI](https://github.com/Harishrs2006/med-transcribe/actions/workflows/ci.yml/badge.svg)](https://github.com/Harishrs2006/med-transcribe/actions/workflows/ci.yml)

Turn a consultation recording into an editable, searchable transcript, with the speech recognition running on your own
computer. Record or upload audio, get timed text, fix it while the audio plays, and draft a SOAP note in which every
line points back to the words it came from.

> **This is a learning project and not a medical device.** It has not had a security or clinical review. Use made-up
> data only. Do not use it with real patient information.

![A transcript beside its audio player](docs/screenshots/03-transcript.jpg)

## What it does

- **Transcribes on your machine.** [faster-whisper](https://github.com/SYSTRAN/faster-whisper) runs on the CPU, so audio
  never goes to a cloud service. On a laptop CPU a 7.6 minute consultation went from upload to finished transcript in 58 seconds
  with the default `small.en` model (24 seconds with the lighter `base.en`), measured end to end on a quiet machine.
- **Helps with medical words.** A list of about 270 medical terms fixes near-miss spellings after transcription (for example
  `trimethopyrin` to `trimethoprim`), but only for words that are not normal English, so real words like "hypertensive"
  are never rewritten. Every fix is logged and can be undone with one click. The same list can also be sent to the model as a
  hint (the patient's own medicines first), but **that is off by default**: measured, it did not help reliably and once made
  the model skip part of a reply (see the accuracy section).
- **Edits against the audio.** Click a time to play from there; the line being spoken is highlighted. Edit any line.
- **Drafts a note you can check.** A SOAP summary where each bullet cites the transcript lines it came from. An automatic
  check flags any bullet its sources do not support, and any dose or number that is not in the cited text. The default
  method is rule-based and cannot invent anything; a local model (Ollama) or Gemini is optional.
  ![A draft note with source chips](docs/screenshots/04-draft-note.jpg)
- **Searches everything.** Full-text search across all transcripts, including your edits.
- **Protects identifiers.** "Hide personal details" and redacted downloads remove names, phone numbers, emails, dates,
  postcodes, record numbers and Aadhaar, NHS and PAN numbers. Aadhaar and NHS numbers are recognised by their real
  check digits, so ordinary digits are left alone.
- **Exports** to text, subtitles (VTT, SRT), web page and JSON.
- **Respects privacy by default.** Audio is deleted automatically after 30 days (the transcript stays), users can download
  or delete all their data, and the audit log never stores transcript text.

## How accurate is it?

Measured on real recordings, not guessed: 12 tracks (110 minutes) from the open PriMock57 set of mock GP consultations.

<!-- eval:start -->

| Model | Setup | Word error rate | Medical-term recall | Terms found |
| --- | --- | --- | --- | --- |
| `base.en` | Whisper alone | 17.6% | 78.3% | 72 / 92 |
| `base.en` | + spelling fix (shipped default) | 17.6% | 80.4% | 74 / 92 |
| `base.en` | + medical term prompt | 17.6% | 80.4% | 74 / 92 |
| `base.en` | + prompt + spelling fix | 17.5% | 82.6% | 76 / 92 |
| `small.en` | Whisper alone | 15.8% | 88.0% | 81 / 92 |
| `small.en` | + spelling fix (shipped default) | 15.8% | 89.1% | 82 / 92 |
| `small.en` | + medical term prompt | 16.1% | 84.8% | 78 / 92 |
| `small.en` | + prompt + spelling fix | 16.1% | 88.0% | 81 / 92 |

| Model | Audio decoded | Speed |
| --- | --- | --- |
| `base.en` | 110.6 min | 11.27x real time |
| `small.en` | 110.6 min | 4.82x real time |

Word error rate: lower is better. Medical-term recall: higher is better. The shipped default is `small.en` with the spelling fix. 12 tracks, 9,345 words, 92 medical-term occurrences. Full method, per-track results and the errors themselves are in [docs/EVALUATION.md](docs/EVALUATION.md).

<!-- eval:end -->

**Read this before quoting any number.** The test set holds only 92 medical-term occurrences, so a difference of a few terms
is noise. What the measurements do support: the larger `small.en` model is clearly better than `base.en`; the spelling fix
never made anything worse but also changed almost nothing; and the medical-term prompt, which was the original plan, did
**not** help reliably (with `small.en` it lost terms and on one track the model skipped 90 words), so it ships switched off.
Every error type, the per-track results and how to reproduce the run are in [docs/EVALUATION.md](docs/EVALUATION.md).

## Quick start

You need Node.js 22.13 or newer (24 recommended) and Python 3.10 or newer. Start three programs, each in its own terminal.

**1. Speech service** (downloads the model, about 480 MB for `small.en`, the first time it is used)

```bash
cd asr-service
python -m venv .venv
.venv/Scripts/activate          # macOS or Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --port 8000
```

**2. API**

```bash
cd backend
npm install
npm start                       # http://localhost:5000
```

**3. Web app**

```bash
cd frontend
npm install
npm run dev                     # http://localhost:5173
```

Open http://localhost:5173, create an account, and add a recording. To try the whole pipeline from the command line:

```bash
node scripts/smoke.mjs path/to/recording.wav
```

With Docker: `cp .env.example .env`, set `JWT_SECRET`, then `docker compose up --build` and open http://localhost:8080.
(The Docker files are provided and the compose file validates, but they have not been run on a clean machine.)

### Settings

Speech service (environment variables):

| Variable | Default | Meaning |
| --- | --- | --- |
| `WHISPER_MODEL` | `small.en` | `small.en` is the most accurate tested, `base.en` is faster, `small` is multilingual (Hindi, Kannada and others) |
| `USE_VOCABULARY_PROMPT` | `false` | Send the term list to the model as a hint. Off because it did not help reliably |
| `WHISPER_COMPUTE_TYPE` | `int8` | Use `float16` on a GPU |
| `MAX_AUDIO_MB` | `100` | Largest accepted recording |
| `MEDICAL_TERMS_PATH` | built-in list | Your own term list (one per line) |
| `PROMPT_MAX_CHARS` | `700` | How much of the term list is sent as the hint |
| `MIN_CORRECTION_SCORE` | `88` | How close a word must be to a term before it is fixed |

API:

| Variable | Default | Meaning |
| --- | --- | --- |
| `JWT_SECRET` | random per run | **Required** when `NODE_ENV=production` |
| `ASR_URL` | `http://127.0.0.1:8000` | Where the speech service is |
| `RETENTION_DAYS` | `30` | Audio older than this is deleted; transcripts stay |
| `NOTE_PROVIDER` | `extractive` | `extractive`, `ollama` (local) or `gemini` (sends the transcript to Google) |
| `OLLAMA_URL`, `OLLAMA_MODEL` | `http://127.0.0.1:11434`, `llama3.1:8b` | For the local model option |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | empty | For the Gemini option |
| `CORS_ORIGINS` | `http://localhost:5173` | Allowed web app origins |
| `DATA_DIR` | `backend/data` | Database and audio files |

## Tests

```bash
cd asr-service && python -m pytest          # speech service
cd backend && npm test                      # API (uses Node's built-in test runner and SQLite)
cd frontend && npm run lint && npm test     # web app
```

GitHub Actions runs all three on every push. The API tests run the whole system against an in-memory database with a
stand-in speech service. They cover sign-up, uploads, the job queue, retries, crash recovery, editing, search, exports,
notes, redaction, retention, account deletion, and the rule that one user can never see another's data.

## How it is built

```
Browser (React)  <->  API (Node, Express 5, SQLite)  <->  Speech service (Python, FastAPI, faster-whisper)
```

Three programs that can be tested and run on their own. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data flow,
failure handling and security decisions, and [docs/RESEARCH.md](docs/RESEARCH.md) for what was researched first and
which design choices came from it (including claims that rest on a single source).

```
asr-service/   speech service, medical term list, spelling correction
backend/       API, job queue, notes, redaction, exports
frontend/      web app
eval/          accuracy evaluation on PriMock57
docs/          architecture, research, evaluation, screenshots
scripts/       end-to-end smoke test
```

## Limits and what is next

- **Not for real patients.** No clinical validation, no security review, no formal de-identification guarantee.
- **The redactor is rule-based.** It cannot find a name that is only mentioned in passing. Review before sharing.
- **Notes are drafts.** The grounding check catches invented facts but also flags valid inferences, and it cannot judge
  clinical correctness.
- **One speaker track.** It does not yet tell doctor and patient apart (diarisation). A good next step.
- **English works best.** Other languages need a multilingual model and have not been evaluated here.
- **Audio plays from a downloaded copy**, so very long recordings use browser memory.
- Ideas not built: speaker separation, phonetic matching for drug names, a larger evaluation with more medicines,
  fine-tuning on licensed medical audio.

## Credits and licences

- Evaluation data: [PriMock57](https://github.com/babylonhealth/primock57) by Babylon Health, CC BY 4.0
  (Korfiatis et al., "PriMock57: A Dataset Of Primary Care Mock Consultations", ACL 2022). Not redistributed here.
- Speech model: OpenAI Whisper via faster-whisper and CTranslate2 (MIT).
- Word-frequency data for the spelling guard: [wordfreq](https://github.com/rspeer/wordfreq) (code Apache-2.0, data CC BY-SA 4.0).
- This project: MIT, see [LICENSE](LICENSE).

Built by Harish R S.
