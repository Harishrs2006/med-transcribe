"""Thin wrapper around faster-whisper so the rest of the service does not depend on it."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from typing import Protocol

from .config import Settings


@dataclass
class Segment:
    id: int
    start: float
    end: float
    text: str
    avg_logprob: float | None = None
    no_speech_prob: float | None = None


@dataclass
class Transcription:
    language: str
    language_probability: float
    duration: float
    model: str
    segments: list[Segment] = field(default_factory=list)


SENTENCE_END = (".", "?", "!")


def split_by_words(words, *, min_seconds=5.0, min_chars=90, max_seconds=20.0, max_chars=300):
    """Cut one long run of speech into sentence-sized lines using word timings.

    ``words`` is a list of ``(start, end, text)``. A line ends at the end of a sentence once it is
    at least ``min_seconds`` or ``min_chars`` long, and is cut at any word once it passes
    ``max_seconds`` or ``max_chars``. Returns a list of ``(start, end, text)``.
    """
    lines: list[tuple[float, float, str]] = []
    current: list[tuple[float, float, str]] = []

    def flush():
        if current:
            text = "".join(w[2] for w in current).strip()
            if text:
                lines.append((current[0][0], current[-1][1], text))
            current.clear()

    for start, end, text in words:
        current.append((start, end, text))
        length = sum(len(w[2]) for w in current)
        span = end - current[0][0]
        sentence_over = text.rstrip().endswith(SENTENCE_END)
        if (sentence_over and (span >= min_seconds or length >= min_chars)) or span >= max_seconds or length >= max_chars:
            flush()
    flush()
    return lines


class Transcriber(Protocol):
    model_name: str

    def transcribe(
        self,
        audio_path: str,
        *,
        language: str | None = None,
        initial_prompt: str | None = None,
    ) -> Transcription: ...

    def is_loaded(self) -> bool: ...


class WhisperTranscriber:
    """Runs a local Whisper model. The model is loaded on first use and then kept in memory."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.model_name = settings.model
        self._model = None
        self._lock = threading.Lock()

    def is_loaded(self) -> bool:
        return self._model is not None

    def _load(self):
        if self._model is None:
            with self._lock:
                if self._model is None:
                    from faster_whisper import WhisperModel

                    self._model = WhisperModel(
                        self.settings.model,
                        device=self.settings.device,
                        compute_type=self.settings.compute_type,
                        cpu_threads=self.settings.cpu_threads,
                        download_root=self.settings.model_dir,
                    )
        return self._model

    def transcribe(
        self,
        audio_path: str,
        *,
        language: str | None = None,
        initial_prompt: str | None = None,
    ) -> Transcription:
        model = self._load()
        if self.settings.model.endswith(".en"):
            language = "en"  # English-only models cannot decode anything else

        raw_segments, info = model.transcribe(
            audio_path,
            language=language,
            initial_prompt=initial_prompt,
            beam_size=5,
            vad_filter=self.settings.vad_filter,
            vad_parameters={"min_silence_duration_ms": 500},
            # Feeding earlier text back in can make Whisper repeat itself on long recordings.
            condition_on_previous_text=False,
            word_timestamps=True,  # lets long runs of speech be cut into sentence-sized lines
        )
        segments: list[Segment] = []
        for raw in raw_segments:
            if not raw.text.strip():
                continue
            words = [(w.start, w.end, w.word) for w in (raw.words or [])]
            pieces = split_by_words(words) if words else [(raw.start, raw.end, raw.text.strip())]
            for start, end, text in pieces:
                segments.append(
                    Segment(
                        id=len(segments),
                        start=round(start, 2),
                        end=round(end, 2),
                        text=text,
                        avg_logprob=None if raw.avg_logprob is None else round(raw.avg_logprob, 3),
                        no_speech_prob=None if raw.no_speech_prob is None else round(raw.no_speech_prob, 3),
                    )
                )
        return Transcription(
            language=info.language,
            language_probability=round(info.language_probability, 3),
            duration=round(info.duration, 2),
            model=self.model_name,
            segments=segments,
        )
