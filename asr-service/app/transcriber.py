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
        )
        segments = [
            Segment(
                id=i,
                start=round(s.start, 2),
                end=round(s.end, 2),
                text=s.text.strip(),
                avg_logprob=None if s.avg_logprob is None else round(s.avg_logprob, 3),
                no_speech_prob=None if s.no_speech_prob is None else round(s.no_speech_prob, 3),
            )
            for i, s in enumerate(raw_segments)
            if s.text.strip()
        ]
        return Transcription(
            language=info.language,
            language_probability=round(info.language_probability, 3),
            duration=round(info.duration, 2),
            model=self.model_name,
            segments=segments,
        )
