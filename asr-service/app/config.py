"""Settings read from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _flag(name: str, default: bool) -> bool:
    value = os.getenv(name)
    return default if value is None else value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    # Whisper model name. "small.en" was the most accurate in the evaluation and still runs about
    # 5x faster than real time on a laptop CPU; "base.en" is faster and less accurate; a model
    # without ".en" (for example "small") is needed for Hindi, Kannada and other languages.
    model: str = "small.en"
    device: str = "cpu"
    compute_type: str = "int8"
    cpu_threads: int = 0  # 0 lets the library choose
    model_dir: str | None = None
    max_audio_mb: int = 100
    terms_path: str | None = None
    prompt_max_chars: int = 700
    min_correction_score: float = 88.0
    vad_filter: bool = True
    # Sending the medical term list as Whisper's prompt was measured and did not help reliably:
    # with small.en it lowered term recall and, on one track, made the model skip the start of a
    # reply. It is off by default and can be turned on per request or here.
    use_prompt: bool = False

    @property
    def max_audio_bytes(self) -> int:
        return self.max_audio_mb * 1024 * 1024

    @classmethod
    def from_env(cls) -> "Settings":
        defaults = cls()
        return cls(
            model=os.getenv("WHISPER_MODEL", defaults.model),
            device=os.getenv("WHISPER_DEVICE", defaults.device),
            compute_type=os.getenv("WHISPER_COMPUTE_TYPE", defaults.compute_type),
            cpu_threads=int(os.getenv("WHISPER_THREADS", defaults.cpu_threads)),
            model_dir=os.getenv("WHISPER_MODEL_DIR") or None,
            max_audio_mb=int(os.getenv("MAX_AUDIO_MB", defaults.max_audio_mb)),
            terms_path=os.getenv("MEDICAL_TERMS_PATH") or None,
            prompt_max_chars=int(os.getenv("PROMPT_MAX_CHARS", defaults.prompt_max_chars)),
            min_correction_score=float(os.getenv("MIN_CORRECTION_SCORE", defaults.min_correction_score)),
            vad_filter=_flag("VAD_FILTER", defaults.vad_filter),
            use_prompt=_flag("USE_VOCABULARY_PROMPT", defaults.use_prompt),
        )

    def terms_file(self) -> Path | None:
        return Path(self.terms_path) if self.terms_path else None
