# Research notes

What was looked up before building this, what it implies for the design, and how sure each point is.
Searched in December 2026. Where a claim comes from one blog or a preprint, it says so.

## 1. Which speech model, and can it run on a laptop?

**faster-whisper** is a re-implementation of OpenAI's Whisper on the CTranslate2 engine. Its own benchmark
table shows 8-bit (int8) decoding is faster than 32-bit on a CPU and uses less memory (for example, the `small`
model at int8 used about 1 GB of RAM in the project's Xeon test). It can load distilled Whisper checkpoints too.
The project also warns that feeding earlier text back into the decoder (`condition_on_previous_text`) can make
distilled models repeat themselves on long audio.

- Design choice: run faster-whisper locally, int8 on the CPU, so no recording has to leave the machine. The
  model is configurable (`base.en` by default, `small.en` for accuracy, `small` for non-English).
- Design choice: `condition_on_previous_text=False`, because consultations are long.
- Measured here, not taken from the benchmarks: see [EVALUATION.md](EVALUATION.md).
- Limit: the published benchmark numbers are general speech, not medical. They say nothing about drug names.

Sources: [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [PyPI page](https://pypi.org/project/faster-whisper/).

## 2. Whisper and medical vocabulary

Several sources agree that general speech models make more mistakes on medicine names and clinical terms than on
ordinary words:

- An EACL 2026 industry paper reports high word error rates for Whisper on medication names and clinical
  vocabulary, and trains models on synthetic data to reduce them ([paper](https://aclanthology.org/2026.eacl-industry.40.pdf)).
- Giving the model a list of expected terms in its prompt ("contextual biasing") is a known remedy
  ([arXiv 2502.11572](https://arxiv.org/html/2502.11572v2)). One practitioner write-up on German medical speech
  reports that supplying a target term recovered most otherwise-missed terms. That is a single account, not a
  controlled benchmark ([article](https://pub.towardsai.net/optimizing-self-hosted-whisper-on-german-medical-speech-6e8e057037e6)).
- A single overall word error rate can look good while drug and diagnosis words are wrong, so clinical-term
  accuracy should be checked separately. This is argued in a vendor article, so treat it as an argument, not a
  finding ([Gladia](https://www.gladia.io/blog/speech-to-text-for-ai-medical-scribes-why-clinical-vocabulary-breaks-generic-stt)).
- Language-model post-processing of the transcript has been reported to help with medical terms and acronyms
  ([CEUR workshop paper](https://ceur-ws.org/Vol-3900/Paper14.pdf)).

Design choices that followed, and what the measurements then did to them:

1. **Planned:** send a medical term list to Whisper as its initial prompt (`asr-service/app/medical_terms.py`), with terms the
   user supplies (a patient's medicines) first, because the prompt only holds about 150 tokens.
   **Outcome:** measured on PriMock57, this did not help reliably. With `small.en` it lowered term recall (81 to 78 of 92) and
   on one track the model skipped about 90 words of a reply. So it is **off by default** and kept as an option
   ([EVALUATION.md](EVALUATION.md)).
2. A second, cheaper step fixes near-miss spellings after transcription. It only touches words that are **not** normal English
   (checked with a word-frequency table), so "hypertensive" is never changed to "hypertension". Every change is stored with its
   position and can be undone in the interface. **Outcome:** it never made a track worse, but its effect is small (one
   correction with `small.en`). It stays on.
3. The evaluation reports **two** numbers, word error rate and medical-term recall, because one hides the other.
4. The larger `small.en` model beat `base.en` clearly (15.8% against 17.6% WER; 82 against 72 of 92 terms with the fix), so it
   is now the default.

Not found: any study that tests the prompt trick against drug-name error rates on a named clinical dataset.
The evidence for it here was indirect, which is why this project measured it on PriMock57. The measurement did not support it.

## 3. Test data

**PriMock57** has 57 mock GP consultations (7 clinicians, 57 role-playing patients), with audio, human
transcripts and clinician-written notes. It is described in the ACL 2022 paper and the repository carries a
**CC BY 4.0** licence (checked in the repository's `LICENSE.md`), so it can be used with credit.
It is mock data, not real patients, and the doctor and patient are on separate tracks.

- Design choice: use it for the accuracy test, download it on demand, and never commit audio to this repository.
- Limit: scripted mock consultations in British English are easier than a noisy clinic. Treat the numbers as
  an upper bound for this setup.

Sources: [paper](https://arxiv.org/abs/2204.00333), [ACL Anthology](https://aclanthology.org/2022.acl-short.65), [data](https://github.com/babylonhealth/primock57).

## 4. Machine-written clinical notes and invented facts

- A clinician-labelled study (CREOLA) used 25 PriMock transcripts and about 13,000 note sentences to catalogue
  hallucinations and omissions in model-written notes ([paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC12075489/)).
- A study with a general chat model found note accuracy fell as transcripts got longer and as there were more
  facts to capture ([paper](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11074889/)).
- Even the human reference notes in some datasets contain medical terms that never appear in the conversation
  ([arXiv 2406.02826](https://arxiv.org/pdf/2406.02826)), so "matches the reference" is a weak test.
- A 2026 preprint argues that counting every sentence not literally in the transcript as a hallucination
  overstates the problem, because some are valid clinical inferences. The preprint is not peer reviewed
  ([arXiv 2604.14829](https://arxiv.org/abs/2604.14829)).

Design choices that follow (`backend/src/services/notes.js`):

1. The default note writer is **rule-based and extractive**: it only copies sentences that were said, so it cannot
   invent anything. A language model (local Ollama, or Gemini) is optional.
2. Whoever writes the draft, **every bullet must cite transcript lines**, and the interface lets the reader jump to
   each source.
3. A **grounding check** compares each bullet with the lines it cites. It flags the bullet when too few of its
   words appear there, and it always flags a number (a dose, a reading) that is not in the cited text.
   Flagged bullets are kept and marked "Unverified", not silently removed, so a reviewer sees what was doubtful.
4. The note always carries a "clinician must review" notice.

Limit: a word-overlap check catches invented facts but will also flag valid inferences, which the preprint above
warns about. It is a safety net for a human reviewer, not a judge of clinical correctness.

## 5. Removing personal identifiers

Microsoft Presidio is the usual open-source tool for this. Its supported-entities page lists an Indian GST
number but no Aadhaar recogniser, and the clinical de-identification extension it documents is an Azure service
([supported entities](https://microsoft.github.io/presidio/supported_entities)). Aadhaar numbers carry a
Verhoeff check digit, which makes a reliable pattern possible.

Design choice (`backend/src/services/redact.js`): a small rule-based redactor with real checksums for Aadhaar
(Verhoeff) and NHS numbers (modulus 11), so random 10 or 12 digit numbers are not flagged. It also covers phone
numbers (including digits read aloud), email, PAN, dates, postcodes, record numbers and names people give for
themselves ("my name is ...", "Dr ..."). It cannot find a name that is only mentioned in passing, so the interface
says to check redacted text before sharing it.

## 6. Not built, and why

| Idea | Why not |
| --- | --- |
| Telling doctor and patient apart (diarisation) | The common open tool needs a model licence token and a lot of memory. The PriMock57 tracks are already separate, so the evaluation does not need it. A worthwhile next step. |
| Fine-tuning Whisper on medical audio | Needs far more medical audio and compute than a laptop, and licensed data. The prompt and correction steps were measured first. |
| Word-level timestamps and confidence | Slower decoding for little gain at the line level the editor works at. |
| Cloud transcription APIs | The point of the design is that audio stays on the machine. |
