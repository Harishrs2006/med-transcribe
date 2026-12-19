"""Measure transcription accuracy on PriMock57 mock GP consultations.

For each selected consultation the doctor and patient tracks are transcribed three ways:

  plain      Whisper with no help
  plain+fix  the plain output plus the logged spelling corrections (the shipped default)
  vocab      Whisper with the medical vocabulary as its initial prompt
  vocab+fix  the vocab output plus the logged spelling corrections

and compared with the human transcript using:

  WER           word error rate over the whole track (lower is better)
  term recall   share of medical terms in the human transcript that also appear in the
                machine transcript (higher is better)

Run from the repository root with the speech service's virtual environment:

  asr-service/.venv/Scripts/python eval/run_eval.py --model base.en --count 6

The dataset (CC BY 4.0, Babylon Health) is downloaded to eval/data and is never committed.
Dataset: https://github.com/babylonhealth/primock57
Paper:   Korfiatis et al., "PriMock57: A Dataset Of Primary Care Mock Consultations", ACL 2022.
"""

from __future__ import annotations

import argparse
import json
import platform
import re
import sys
import time
import urllib.request
from collections import Counter
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "asr-service"))

import jiwer  # noqa: E402

from app.config import Settings  # noqa: E402
from app.medical_terms import Lexicon, build_initial_prompt, load_terms  # noqa: E402
from app.transcriber import WhisperTranscriber  # noqa: E402

DATA = ROOT / "eval" / "data"
CACHE = ROOT / "eval" / "cache"
RESULTS = ROOT / "eval" / "results"
MEDIA = "https://media.githubusercontent.com/media/babylonhealth/primock57/main"
RAW = "https://raw.githubusercontent.com/babylonhealth/primock57/main"
LISTING = "https://api.github.com/repos/babylonhealth/primock57/contents/audio"

FILLERS = {"um", "uh", "erm", "er", "mm", "hmm", "mhm", "mmm", "uhm", "ah"}
VARIANTS = ("plain", "plain+fix", "vocab", "vocab+fix")


def fetch(url: str, dest: Path) -> None:
    if dest.exists() and dest.stat().st_size > 0:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(url, headers={"User-Agent": "med-transcribe-eval"})
    with urllib.request.urlopen(request, timeout=120) as response, open(dest, "wb") as out:
        out.write(response.read())


def list_consultations() -> list[str]:
    request = urllib.request.Request(LISTING, headers={"User-Agent": "med-transcribe-eval"})
    with urllib.request.urlopen(request, timeout=60) as response:
        names = [item["name"] for item in json.load(response)]
    ids = sorted({n.rsplit("_", 1)[0] for n in names if n.endswith("_doctor.wav")})
    return ids


def pick(ids: list[str], count: int) -> list[str]:
    """Evenly spaced consultations, so the choice does not depend on how hard they look."""
    if count >= len(ids):
        return ids
    step = len(ids) / count
    return [ids[int(i * step)] for i in range(count)]


def read_textgrid(path: Path) -> str:
    texts = []
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.match(r'\s*text = "(.*)"\s*$', line)
        if match and match.group(1).strip():
            texts.append(match.group(1).replace('""', '"'))
    return " ".join(texts)


def normalise(text: str) -> str:
    text = re.sub(r"</?UNSURE>", " ", text)
    text = re.sub(r"<UNIN\s*/>", " ", text)
    text = text.lower().replace("’", "'")
    text = re.sub(r"[^a-z0-9' ]+", " ", text)
    words = [w for w in text.split() if w not in FILLERS]
    return " ".join(words)


def term_counts(text: str, terms: list[str]) -> Counter:
    counts: Counter = Counter()
    for term in terms:
        key = normalise(term)
        if not key:
            continue
        n = len(re.findall(rf"(?<![a-z0-9']){re.escape(key)}(?![a-z0-9'])", text))
        if n:
            counts[key] = n
    return counts


def term_recall(reference: str, hypothesis: str, terms: list[str]) -> tuple[int, int]:
    ref, hyp = term_counts(reference, terms), term_counts(hypothesis, terms)
    total = sum(ref.values())
    found = sum(min(n, hyp.get(t, 0)) for t, n in ref.items())
    return found, total


def transcribe_track(transcriber: WhisperTranscriber, audio: Path, variant: str, prompt: str, model: str) -> tuple[str, float]:
    """Return the raw machine transcript for the 'plain' or 'vocab' variant, with caching."""
    cache = CACHE / model / f"{audio.stem}_{variant}.json"
    if cache.exists():
        data = json.loads(cache.read_text(encoding="utf-8"))
        return data["text"], data["seconds"]
    start = time.time()
    result = transcriber.transcribe(str(audio), initial_prompt=prompt if variant == "vocab" else None)
    seconds = time.time() - start
    text = " ".join(s.text for s in result.segments)
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps({"text": text, "seconds": seconds, "duration": result.duration}), encoding="utf-8")
    return text, seconds


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="base.en")
    parser.add_argument("--count", type=int, default=6, help="number of consultations (evenly spaced)")
    args = parser.parse_args()

    terms = load_terms()
    prompt = build_initial_prompt(terms)
    lexicon = Lexicon(terms)
    transcriber = WhisperTranscriber(Settings(model=args.model))

    ids = pick(list_consultations(), args.count)
    print(f"model={args.model}  consultations={len(ids)}  terms={len(terms)}")

    tracks = []
    audio_seconds = 0.0
    decode_seconds = {"plain": 0.0, "vocab": 0.0}
    for cid in ids:
        for role in ("doctor", "patient"):
            name = f"{cid}_{role}"
            audio = DATA / f"{name}.wav"
            grid = DATA / f"{name}.TextGrid"
            fetch(f"{MEDIA}/audio/{name}.wav", audio)
            fetch(f"{RAW}/transcripts/{name}.TextGrid", grid)
            reference = normalise(read_textgrid(grid))

            hypotheses: dict[str, str] = {}
            for variant in ("plain", "vocab"):
                text, seconds = transcribe_track(transcriber, audio, variant, prompt, args.model)
                hypotheses[variant] = text
                decode_seconds[variant] += seconds
            hypotheses["plain+fix"], plain_changes = lexicon.correct(hypotheses["plain"])
            hypotheses["vocab+fix"], changes = lexicon.correct(hypotheses["vocab"])

            row = {"track": name, "reference_words": len(reference.split()), "corrections": [c.to_dict() for c in plain_changes], "corrections_vocab": [c.to_dict() for c in changes], "hyp_words": {}}
            for variant in VARIANTS:
                hyp = normalise(hypotheses[variant])
                row["hyp_words"][variant] = len(hyp.split())
                found, total = term_recall(reference, hyp, terms)
                row[variant] = {"wer": jiwer.wer(reference, hyp), "terms_found": found, "terms_total": total}
            with wave_open(audio) as seconds_of_audio:
                audio_seconds += seconds_of_audio
            tracks.append(row)
            print(f"  {name}: " + "  ".join(f"{v} WER {row[v]['wer']:.3f}" for v in VARIANTS) + f"  terms {row['plain']['terms_found']}/{row['plain']['terms_total']} -> {row['plain+fix']['terms_found']}/{row['plain+fix']['terms_total']}")

    summary = {}
    ref_words = sum(t["reference_words"] for t in tracks)
    for variant in VARIANTS:
        found = sum(t[variant]["terms_found"] for t in tracks)
        total = sum(t[variant]["terms_total"] for t in tracks)
        summary[variant] = {
            # word-weighted average, so long tracks count for more than short ones
            "wer": sum(t[variant]["wer"] * t["reference_words"] for t in tracks) / ref_words,
            "term_recall": found / total if total else None,
            "terms_found": found,
            "terms_total": total,
        }

    report = {
        "date": date.today().isoformat(),
        "model": args.model,
        "compute_type": "int8",
        "hardware": f"{platform.processor() or platform.machine()} ({platform.system()}), CPU only",
        "consultations": ids,
        "tracks": len(tracks),
        "audio_minutes": round(audio_seconds / 60, 1),
        "reference_words": ref_words,
        "decode_seconds": {k: round(v, 1) for k, v in decode_seconds.items()},
        "speed_x_realtime": round(audio_seconds / decode_seconds["vocab"], 2) if decode_seconds["vocab"] else None,
        "summary": summary,
        "total_corrections": sum(len(t["corrections"]) for t in tracks),
        "total_corrections_vocab": sum(len(t["corrections_vocab"]) for t in tracks),
        "tracks_detail": tracks,
        "dataset": "PriMock57 (CC BY 4.0), https://github.com/babylonhealth/primock57",
    }
    RESULTS.mkdir(parents=True, exist_ok=True)
    out = RESULTS / f"{args.model}.json"
    out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print("\nSUMMARY")
    for variant in VARIANTS:
        s = summary[variant]
        print(f"  {variant:10s} WER {s['wer']:.3f}   term recall {s['term_recall']:.3f} ({s['terms_found']}/{s['terms_total']})")
    print(f"  corrections applied: {report['total_corrections']}   audio: {report['audio_minutes']} min   speed: {report['speed_x_realtime']}x realtime")
    print(f"  saved {out}")


class wave_open:
    """Context manager returning the length of a WAV file in seconds."""

    def __init__(self, path: Path):
        import wave

        self.wave = wave.open(str(path))

    def __enter__(self) -> float:
        return self.wave.getnframes() / self.wave.getframerate()

    def __exit__(self, *exc) -> None:
        self.wave.close()


if __name__ == "__main__":
    main()
