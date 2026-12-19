# Architecture

```
 Browser (React)                Node API (Express 5)                    Speech service (FastAPI)
┌────────────────┐   HTTPS    ┌───────────────────────────┐   HTTP    ┌──────────────────────────┐
│ record / upload │──────────▶│ accounts, patients         │          │ faster-whisper (CPU,int8)│
│ transcript edit │◀──────────│ recordings + job queue ────┼─────────▶│ medical term prompt      │
│ notes, search   │   JSON    │ SQLite (node:sqlite, FTS5) │◀─────────┼─ spelling correction     │
└────────────────┘            │ audio files on disk        │  segments └──────────────────────────┘
                              └─────────────┬─────────────┘
                                            │ optional: local Ollama, or Gemini (cloud)
                                            ▼
                                     SOAP note drafts
```

Three programs, each testable on its own:

| Part | Folder | Stack | Job |
| --- | --- | --- | --- |
| Web app | `frontend/` | React 19, Vite | Recording, editing, search, downloads |
| API | `backend/` | Node 24, Express 5, `node:sqlite` | Accounts, storage, queue, exports, notes |
| Speech service | `asr-service/` | Python, FastAPI, faster-whisper | Audio to text, medical vocabulary |

## What happens to a recording

1. The browser uploads audio to `POST /api/encounters` (multipart). The API checks the file's **first bytes** (not its
   name) to confirm it is wav, mp3, ogg, flac, m4a or webm, enforces the size limit, saves it under a random name
   outside any public folder, and creates a row with status `queued`. It answers `202` straight away.
2. The **worker** (in the API process) takes the oldest queued recording, marks it `processing`, and sends the file to
   the speech service together with a list of terms: the patient's medicines first, then anything typed in; these are used to correct spellings, and as the prompt only if that option is on.
3. The speech service transcribes the audio (the medical term list can optionally be sent as Whisper's initial prompt, but that is off by default because it did not help reliably). Whisper sometimes returns one
   very long block, so word timings are used to cut it into sentence-sized lines (`split_by_words`), which keeps click-to-play
   and editing usable. It then fixes near-miss spellings and returns the lines plus a list of every correction
   (text, position, score).
4. The API stores segments and corrections in one transaction and sets the status to `done`.
5. The browser polls every 3 seconds while the status is `queued` or `processing`.

Failure handling:

- A speech service that is down or too slow is retried up to 3 times, 15 seconds apart.
- A clear refusal (for example, unsupported audio) fails at once with the reason, and the user can press "Try again".
- If the API crashes mid-job, anything left `processing` goes back to `queued` on the next start.
- One recording is transcribed at a time, because Whisper uses every CPU core.

## Data model

`users` → `patients` and `encounters` (a recording) → `segments` (timed lines), `corrections`, `notes`.
`audit_log` records who did what. `segments_fts` is an SQLite FTS5 index kept in sync by triggers, so search
reflects hand edits.

- `segments.raw_text` always keeps what the model produced. `text` is what is shown. Accepting or rejecting a
  correction recomputes `text` from `raw_text` and the accepted corrections. A line edited by hand is locked
  against this (`edited = 1`) so manual work is never overwritten.
- Migrations are an ordered list in `backend/src/db.js`, applied once each inside a transaction.

## Security and privacy decisions

| Concern | What is done |
| --- | --- |
| Passwords | scrypt with a per-user salt; minimum 10 characters; the same work is done for unknown emails so response time does not reveal which emails exist |
| Sessions | Signed tokens (HS256) that expire after 12 hours, kept in `sessionStorage` rather than `localStorage`; sign-in and register are rate limited |
| Access control | Every query is scoped by `user_id`; another user's recording returns 404, not 403 (tests cover every route) |
| Uploads | Type checked by magic bytes, size capped, random file names, never served statically, removed if validation fails |
| Transport headers | `helmet`, restricted CORS origins, JSON body limit |
| Retention | Audio is deleted after `RETENTION_DAYS` (default 30). The transcript stays |
| User control | Download everything as JSON; delete the account, which removes every row and audio file; delete single recordings |
| Audit log | Records actions and ids, never transcript text (a test asserts this) |
| Cloud use | Off by default. Choosing Gemini for notes sends the transcript to Google, and the interface says so |

This is a learning project, not a medical device, and it has not had a security review. It is not approved for
real patient information.

## Notes with citations

See [RESEARCH.md](RESEARCH.md) section 4. In short: bullets carry source line numbers, a grounding check flags any
bullet its sources do not support (and any number not in them), and flagged bullets stay visible.

The rule-based writer first rejoins the transcript lines into continuous text and splits it into real sentences, because
Whisper starts new lines wherever it likes. Each sentence keeps the numbers of every line it spans, so one bullet can cite
several lines. Leading filler ("okay, so") is dropped and questions are skipped. Medicines, conditions and tests that were
mentioned are listed separately, using the kind recorded for each term in `medical_terms.txt`.

## Deployment

`docker-compose.yml` builds the three parts (nginx serves the web app and proxies `/api`). The Docker files are
provided and the compose file validates, but they have not been run end to end on a clean machine. Local
development without Docker is described in the main README.
