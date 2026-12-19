import os

from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app, sniff_audio, split_terms
from app.transcriber import Segment, Transcription

WAV = b"RIFF\x24\x00\x00\x00WAVEfmt " + b"\x00" * 40


class FakeTranscriber:
    model_name = "fake-model"

    def __init__(self, texts):
        self.texts = texts
        self.calls = []

    def is_loaded(self):
        return True

    def transcribe(self, audio_path, *, language=None, initial_prompt=None):
        self.calls.append({"path": audio_path, "language": language, "prompt": initial_prompt, "existed": os.path.exists(audio_path)})
        segments = [Segment(id=i, start=i * 2.0, end=i * 2.0 + 1.5, text=t) for i, t in enumerate(self.texts)]
        return Transcription(language="en", language_probability=0.99, duration=len(self.texts) * 2.0, model="fake-model", segments=segments)


def client_for(texts=("Are you taking metformen?", "Yes, and omeprazol too."), **settings):
    fake = FakeTranscriber(list(texts))
    app = create_app(Settings(**settings), transcriber=fake)
    return TestClient(app), fake


def post_audio(client, data=WAV, **form):
    return client.post("/transcribe", files={"file": ("visit.wav", data, "audio/wav")}, data=form)


def test_health_reports_model_and_term_count():
    client, _ = client_for()
    body = client.get("/health").json()
    assert body["status"] == "ok" and body["model"] == "fake-model" and body["terms"] > 100


def test_transcribe_corrects_terms_and_keeps_the_raw_text():
    client, _ = client_for()
    body = post_audio(client).json()
    assert body["text"] == "Are you taking metformin? Yes, and omeprazole too."
    assert body["segments"][0]["raw_text"] == "Are you taking metformen?"
    assert [(c["original"], c["replacement"], c["segment_id"]) for c in body["corrections"]] == [
        ("metformen", "metformin", 0),
        ("omeprazol", "omeprazole", 1),
    ]
    assert body["segments"][1]["start"] == 2.0 and body["language"] == "en"


def test_correction_can_be_switched_off():
    client, _ = client_for()
    body = post_audio(client, correct="false").json()
    assert body["text"] == "Are you taking metformen? Yes, and omeprazol too."
    assert body["corrections"] == []


def test_vocabulary_prompt_is_off_by_default_and_can_be_switched_on():
    client, fake = client_for()
    post_audio(client)
    post_audio(client, use_vocabulary="true")
    post_audio(client, use_vocabulary="false")
    assert fake.calls[0]["prompt"] is None
    assert "metformin" in fake.calls[1]["prompt"]
    assert fake.calls[2]["prompt"] is None


def test_server_setting_can_turn_the_prompt_on_for_every_request():
    client, fake = client_for(use_prompt=True)
    post_audio(client)
    post_audio(client, use_vocabulary="false")
    assert fake.calls[0]["prompt"] is not None
    assert fake.calls[1]["prompt"] is None


def test_hint_terms_come_first_in_the_prompt():
    client, fake = client_for()
    post_audio(client, terms_hint="ticagrelor, ramipril", use_vocabulary="true")
    prompt = fake.calls[0]["prompt"]
    assert prompt.index("ticagrelor") < prompt.index("metformin")


def test_hint_terms_are_also_used_for_correction():
    client, _ = client_for(texts=("He takes ticagrelar.",))
    body = post_audio(client, terms_hint="ticagrelor").json()
    assert body["text"] == "He takes ticagrelor."


def test_non_audio_file_is_rejected():
    client, fake = client_for()
    response = post_audio(client, data=b"%PDF-1.7 not audio at all")
    assert response.status_code == 415
    assert fake.calls == []


def test_empty_file_is_rejected():
    client, _ = client_for()
    assert post_audio(client, data=b"").status_code in (400, 415)


def test_oversized_file_is_rejected():
    client, fake = client_for(max_audio_mb=0)
    assert post_audio(client).status_code == 413
    assert fake.calls == []


def test_temporary_file_is_deleted_after_transcription():
    client, fake = client_for()
    post_audio(client)
    assert fake.calls[0]["existed"] is True
    assert not os.path.exists(fake.calls[0]["path"])


def test_sniff_audio_recognises_common_containers():
    assert sniff_audio(b"RIFF\x00\x00\x00\x00WAVE") == "wav"
    assert sniff_audio(b"OggS\x00\x02") == "ogg"
    assert sniff_audio(b"ID3\x04") == "mp3"
    assert sniff_audio(b"\x00\x00\x00\x20ftypM4A ") == "mp4"
    assert sniff_audio(b"\x1a\x45\xdf\xa3") == "webm"
    assert sniff_audio(b"MZ\x90\x00") is None


def test_split_terms():
    assert split_terms(" a, b\nc ,, ") == ["a", "b", "c"]
    assert split_terms(None) == []
