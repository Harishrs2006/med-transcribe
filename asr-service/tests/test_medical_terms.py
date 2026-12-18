from app.medical_terms import Lexicon, build_initial_prompt, load_terms


def make_lexicon(**kwargs) -> Lexicon:
    return Lexicon(load_terms(), **kwargs)


def test_load_terms_skips_comments_and_blank_lines(tmp_path):
    path = tmp_path / "terms.txt"
    path.write_text("# header\n\nmetformin\n  Asthma  \nmetformin\n", encoding="utf-8")
    assert load_terms(path) == ["metformin", "Asthma"]


def test_load_terms_puts_extra_terms_first(tmp_path):
    path = tmp_path / "terms.txt"
    path.write_text("metformin\n", encoding="utf-8")
    assert load_terms(path, extra=["ticagrelor"]) == ["ticagrelor", "metformin"]


def test_prompt_lists_terms_and_respects_the_length_limit():
    terms = [f"term{i:03d}" for i in range(500)]
    prompt = build_initial_prompt(terms, max_chars=200)
    assert prompt.startswith("This is a medical consultation")
    assert len(prompt) <= 200
    assert not prompt.rstrip(".").endswith(",")
    assert "term000" in prompt and "term499" not in prompt


def test_prompt_puts_caller_terms_before_the_list():
    prompt = build_initial_prompt(["metformin"], extra=["ticagrelor"], max_chars=400)
    assert prompt.index("ticagrelor") < prompt.index("metformin")


def test_misspelt_drugs_are_corrected():
    fixed, changes = make_lexicon().correct("I take metformen and omeprazol every day.")
    assert fixed == "I take metformin and omeprazole every day."
    assert [(c.original, c.replacement) for c in changes] == [("metformen", "metformin"), ("omeprazol", "omeprazole")]


def test_phrase_is_corrected():
    fixed, changes = make_lexicon().correct("She has atrial fibrilation.")
    assert fixed == "She has atrial fibrillation."
    assert changes[0].original == "atrial fibrilation"


def test_term_split_in_two_by_the_model_is_joined():
    fixed, changes = make_lexicon(min_score=85).correct("Are you on met forman?")
    assert fixed == "Are you on metformin?"
    assert changes[0].original == "met forman"


def test_a_valid_term_followed_by_a_word_is_not_merged():
    text = "She has had vomiting at night and diarrhoea in the morning."
    fixed, changes = make_lexicon().correct(text)
    assert fixed == text and changes == []


def test_real_english_words_are_not_touched():
    text = "He is hypertensive and diabetic, and the tablet made him dizzy."
    fixed, changes = make_lexicon().correct(text)
    assert fixed == text
    assert changes == []


def test_exact_terms_are_left_alone():
    text = "Continue metformin and amlodipine."
    fixed, changes = make_lexicon().correct(text)
    assert fixed == text and changes == []


def test_case_is_kept():
    fixed, _ = make_lexicon().correct("Amoxicilin was prescribed.")
    assert fixed == "Amoxicillin was prescribed."


def test_corrections_report_positions_in_the_original_text():
    text = "Take ibuprofin now"
    fixed, changes = make_lexicon().correct(text)
    change = changes[0]
    assert text[change.start:change.end] == "ibuprofin"
    assert fixed == "Take ibuprofen now"


def test_short_words_are_never_corrected():
    fixed, changes = make_lexicon().correct("gout senna ecg")
    assert changes == []
