from app.transcriber import split_by_words


def words(text, start=0.0, step=0.4):
    """Make (start, end, word) tuples for a sentence, 0.4 s per word, words carry their leading space."""
    out, t = [], start
    for i, w in enumerate(text.split()):
        out.append((round(t, 2), round(t + step, 2), ("" if i == 0 else " ") + w))
        t += step
    return out


def test_short_speech_stays_as_one_line():
    line = split_by_words(words("Any chest pain?"))
    assert line == [(0.0, 1.2, "Any chest pain?")]


def test_long_run_is_cut_at_sentence_ends():
    run = words("I have had a cough for three days now. It is worse at night and I feel hot. I have taken paracetamol twice today.")
    lines = split_by_words(run, min_seconds=3.0)
    assert [t for _, _, t in lines] == [
        "I have had a cough for three days now.",
        "It is worse at night and I feel hot.",
        "I have taken paracetamol twice today.",
    ]
    assert lines[0][0] == 0.0 and lines[1][0] > lines[0][1] - 0.001


def test_short_sentences_are_kept_together_until_long_enough():
    run = words("Okay. Okay. Yes. And how many times a day are you going to the toilet? Six or seven times a day.")
    lines = split_by_words(run, min_seconds=5.0, min_chars=200)
    assert len(lines) == 2
    assert lines[0][2] == "Okay. Okay. Yes. And how many times a day are you going to the toilet?"
    assert lines[1][2] == "Six or seven times a day."


def test_speech_without_punctuation_is_cut_at_the_limit():
    run = words(" ".join(["word"] * 100))
    lines = split_by_words(run, max_seconds=10.0)
    assert len(lines) >= 4
    assert all(end - start <= 10.5 for start, end, _ in lines)
    assert "".join(t for _, _, t in lines).replace(" ", "") == "word" * 100


def test_nothing_is_lost_or_reordered():
    text = "One. Two three four five six seven eight nine ten eleven twelve. Thirteen!"
    lines = split_by_words(words(text), min_seconds=1.0, min_chars=10)
    assert " ".join(t for _, _, t in lines) == text


def test_empty_input():
    assert split_by_words([]) == []
