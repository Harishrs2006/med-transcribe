"""Medical vocabulary: bias the speech model and fix near-miss spellings.

Two separate jobs:

1. ``build_initial_prompt`` produces a short text that is given to Whisper as its
   initial prompt, which nudges decoding toward the listed terms.
2. ``Lexicon.correct`` fixes words in the finished transcript that look like a
   medical term but are not a word in ordinary English ("metformen" becomes
   "metformin"). Real English words such as "hypertensive" are never touched, and
   every change is returned as a ``Correction`` so it can be shown and undone.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from pathlib import Path

from rapidfuzz import fuzz, process
from wordfreq import zipf_frequency

DEFAULT_TERMS_PATH = Path(__file__).resolve().parent.parent / "data" / "medical_terms.txt"

WORD_RE = re.compile(r"[A-Za-z][A-Za-z'\-]*[A-Za-z]|[A-Za-z]")

# A word with a general-English frequency below this is treated as "not a normal word".
UNKNOWN_ZIPF = 1.5
DEFAULT_CONTEXT = "This is a medical consultation between a doctor and a patient."


def load_terms(path: Path | str | None = None, extra: list[str] | None = None) -> list[str]:
    """Read the term list (one per line, ``#`` comments) and append any extra terms."""
    source = Path(path) if path else DEFAULT_TERMS_PATH
    terms: list[str] = []
    seen: set[str] = set()
    lines = source.read_text(encoding="utf-8").splitlines() if source.exists() else []
    for raw in list(extra or []) + lines:
        term = raw.strip()
        if not term or term.startswith("#"):
            continue
        key = term.lower()
        if key not in seen:
            seen.add(key)
            terms.append(term)
    return terms


def build_initial_prompt(
    terms: list[str],
    extra: list[str] | None = None,
    max_chars: int = 700,
    context: str = DEFAULT_CONTEXT,
) -> str:
    """Build the Whisper initial prompt, putting caller-supplied terms first.

    Whisper reads at most about 224 tokens of prompt, so the list is cut at ``max_chars``
    (roughly 150 tokens) and never ends in the middle of a term.
    """
    ordered: list[str] = []
    seen: set[str] = set()
    for term in list(extra or []) + terms:
        key = term.strip().lower()
        if key and key not in seen:
            seen.add(key)
            ordered.append(term.strip())

    prompt = f"{context} Terms: "
    used = len(prompt)
    chosen: list[str] = []
    for term in ordered:
        cost = len(term) + 2
        if used + cost > max_chars:
            break
        chosen.append(term)
        used += cost
    return prompt + ", ".join(chosen) + "." if chosen else context


@dataclass(frozen=True)
class Correction:
    original: str
    replacement: str
    start: int
    end: int
    score: float

    def to_dict(self) -> dict:
        return asdict(self)


def _is_unknown(word: str) -> bool:
    return zipf_frequency(word.lower(), "en") < UNKNOWN_ZIPF


def _match_case(original: str, replacement: str) -> str:
    if original.isupper() and len(original) > 1:
        return replacement.upper()
    if original[0].isupper() and replacement[0].islower():
        return replacement[0].upper() + replacement[1:]
    return replacement


class Lexicon:
    """Fuzzy matcher for medical terms."""

    def __init__(self, terms: list[str], min_score: float = 88.0, min_length: int = 6):
        self.min_score = min_score
        self.min_length = min_length
        self.single = {t.lower(): t for t in terms if " " not in t}
        self.multi = {t.lower(): t for t in terms if " " in t}
        self._single_keys = list(self.single)
        self._multi_keys = list(self.multi)

    def _best_single(self, token: str) -> tuple[str, float] | None:
        match = process.extractOne(token, self._single_keys, scorer=fuzz.ratio, score_cutoff=self.min_score)
        if not match:
            return None
        key, score, _ = match
        # A genuine misspelling keeps its first letter and its length stays close.
        if key[0] != token[0] or abs(len(key) - len(token)) > 2:
            return None
        return key, float(score)

    def _best_multi(self, phrase: str) -> tuple[str, float] | None:
        if not self._multi_keys:
            return None
        match = process.extractOne(phrase, self._multi_keys, scorer=fuzz.ratio, score_cutoff=self.min_score + 4)
        if not match:
            return None
        key, score, _ = match
        if key[0] != phrase[0]:
            return None
        return key, float(score)

    def correct(self, text: str) -> tuple[str, list[Correction]]:
        """Return the corrected text and the list of changes that were made."""
        words = [(m.group(), m.start(), m.end()) for m in WORD_RE.finditer(text)]
        corrections: list[Correction] = []
        taken: set[int] = set()  # word indexes already covered by a correction

        def adjacent(i: int, n: int) -> bool:
            return all(text[words[j][2]:words[j + 1][1]].strip() == "" for j in range(i, i + n - 1))

        # Phrases first: "atrial fibrilation" -> "atrial fibrillation".
        for size in (3, 2):
            for i in range(len(words) - size + 1):
                span = range(i, i + size)
                if any(j in taken for j in span) or not adjacent(i, size):
                    continue
                parts = [words[j][0] for j in span]
                phrase = " ".join(parts).lower()
                if phrase in self.multi or not any(_is_unknown(p) for p in parts):
                    continue
                found = self._best_multi(phrase)
                if found:
                    key, score = found
                    start, end = words[i][1], words[i + size - 1][2]
                    corrections.append(Correction(text[start:end], _match_case(parts[0], self.multi[key]), start, end, score))
                    taken.update(span)

        # A term the model split in two: "met forman" -> "metformin".
        for i in range(len(words) - 1):
            if i in taken or i + 1 in taken or not adjacent(i, 2):
                continue
            joined = (words[i][0] + words[i + 1][0]).lower()
            if len(joined) < self.min_length or not _is_unknown(joined) or joined in self.single:
                continue
            # "vomiting at" is a valid term followed by a word, not a split term.
            if words[i][0].lower() in self.single or words[i + 1][0].lower() in self.single:
                continue
            found = self._best_single(joined)
            if found:
                key, score = found
                start, end = words[i][1], words[i + 1][2]
                corrections.append(Correction(text[start:end], _match_case(words[i][0], self.single[key]), start, end, score))
                taken.update((i, i + 1))

        # Single misspelt words.
        for i, (word, start, end) in enumerate(words):
            token = word.lower()
            if i in taken or len(token) < self.min_length or token in self.single or not _is_unknown(token):
                continue
            found = self._best_single(token)
            if found:
                key, score = found
                corrections.append(Correction(word, _match_case(word, self.single[key]), start, end, score))
                taken.add(i)

        corrections.sort(key=lambda c: c.start)
        corrected = text
        for c in reversed(corrections):
            corrected = corrected[: c.start] + c.replacement + corrected[c.end:]
        return corrected, corrections
