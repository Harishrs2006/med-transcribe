"""HTTP API for the local speech-to-text service."""

from __future__ import annotations

import asyncio
import os
import tempfile
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool

from .config import Settings
from .medical_terms import Lexicon, build_initial_prompt, load_terms
from .transcriber import Transcriber, WhisperTranscriber

CHUNK = 1024 * 1024


def sniff_audio(header: bytes) -> str | None:
    """Recognise common audio and video containers from their first bytes."""
    if header[:4] == b"RIFF" and header[8:12] == b"WAVE":
        return "wav"
    if header[:3] == b"ID3" or (len(header) > 1 and header[0] == 0xFF and header[1] & 0xE0 == 0xE0):
        return "mp3"
    if header[:4] == b"OggS":
        return "ogg"
    if header[:4] == b"fLaC":
        return "flac"
    if header[4:8] == b"ftyp":
        return "mp4"
    if header[:4] == b"\x1a\x45\xdf\xa3":
        return "webm"
    return None


def split_terms(value: str | None) -> list[str]:
    return [t.strip() for t in (value or "").replace("\n", ",").split(",") if t.strip()]


def create_app(settings: Settings | None = None, transcriber: Transcriber | None = None) -> FastAPI:
    settings = settings or Settings.from_env()
    transcriber = transcriber or WhisperTranscriber(settings)
    terms = load_terms(settings.terms_file())
    lexicon = Lexicon(terms, min_score=settings.min_correction_score)
    busy = asyncio.Semaphore(1)  # one recording at a time: transcription uses every CPU core

    app = FastAPI(title="Medical transcription speech service", version="1.0.0")

    @app.get("/health")
    def health():
        return {
            "status": "ok",
            "model": transcriber.model_name,
            "model_loaded": transcriber.is_loaded(),
            "terms": len(terms),
        }

    @app.post("/transcribe")
    async def transcribe(
        file: Annotated[UploadFile, File(description="Audio recording")],
        language: Annotated[str | None, Form()] = None,
        use_vocabulary: Annotated[bool | None, Form(description="Send the term list as the model prompt (default: server setting, off)")] = None,
        correct: Annotated[bool, Form()] = True,
        terms_hint: Annotated[str | None, Form(description="Extra terms, comma separated, listed first")] = None,
    ):
        fd, path = tempfile.mkstemp(suffix=".audio")
        try:
            size = 0
            first = True
            with os.fdopen(fd, "wb") as out:
                while chunk := await file.read(CHUNK):
                    if first:
                        if sniff_audio(chunk[:16]) is None:
                            raise HTTPException(415, "The file is not a supported audio format")
                        first = False
                    size += len(chunk)
                    if size > settings.max_audio_bytes:
                        raise HTTPException(413, f"Audio is larger than {settings.max_audio_mb} MB")
                    out.write(chunk)
            if size == 0:
                raise HTTPException(400, "The file is empty")

            extra = split_terms(terms_hint)
            use_prompt = settings.use_prompt if use_vocabulary is None else use_vocabulary
            prompt = build_initial_prompt(terms, extra=extra, max_chars=settings.prompt_max_chars) if use_prompt else None

            async with busy:
                result = await run_in_threadpool(
                    transcriber.transcribe, path, language=language or None, initial_prompt=prompt
                )

            lex = Lexicon(load_terms(settings.terms_file(), extra=extra), min_score=settings.min_correction_score) if extra else lexicon
            segments, corrections = [], []
            for seg in result.segments:
                text = seg.text
                if correct:
                    text, changes = lex.correct(text)
                    corrections += [{**c.to_dict(), "segment_id": seg.id} for c in changes]
                segments.append({**seg.__dict__, "text": text, "raw_text": seg.text})

            return {
                "language": result.language,
                "language_probability": result.language_probability,
                "duration": result.duration,
                "model": result.model,
                "vocabulary_used": use_prompt,
                "text": " ".join(s["text"] for s in segments),
                "segments": segments,
                "corrections": corrections,
            }
        finally:
            try:
                os.remove(path)
            except OSError:
                pass

    return app


app = create_app() if os.getenv("ASR_AUTOSTART", "1") == "1" else None
