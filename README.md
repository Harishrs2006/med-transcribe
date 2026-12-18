# Medical Transcription App (prototype)

A small React and Express prototype for a medical transcription tool. You pick an audio recording in the browser, it is uploaded to an API, and the server stores it. Turning the audio into text is the next step and is not built yet.

## Status

| Works | Not built yet |
| --- | --- |
| Choose an audio file and upload it from the React page | Speech-to-text |
| Express API stores the file with Multer and returns its URL | Medical term correction |
| Create and list patients (kept in memory) | Database, sign-in, reports |

This is a learning project. Do not use real patient data with it: there is no authentication and no encryption, and patient records disappear when the server restarts.

## Tech

- Frontend: React 19, Vite
- Backend: Node.js, Express 5, Multer, CORS

## Run it

Backend (http://localhost:5000):

```bash
cd backend
npm install
node index.js
```

Frontend (http://localhost:5173):

```bash
cd frontend
npm install
npm run dev
```

The page calls `http://localhost:5000`, so start the backend first.

## API

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/health` | Returns `{ ok: true }` and the server time |
| POST | `/api/patients` | Adds a patient (`name` required, `age` and `phone` optional); stored in memory |
| GET | `/api/patients` | Lists patients |
| POST | `/api/upload-audio` | Accepts one file in the `audio` field, saves it to `backend/uploads`, returns `filename` and `url` |
| GET | `/uploads/<filename>` | Serves an uploaded file |

The page only offers audio files, but the server does not check the file type yet.

## Next steps

- Add speech-to-text and show the transcript in place of the file link
- Store patients and transcripts in a database
- Validate file type and size on the server
- Add sign-in before any real use

## Author

Harish R S, B.Tech CS student.
