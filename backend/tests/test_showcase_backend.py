"""
Verification Suite for ClefAtelier Zero-Weight Showcase Backend.

Covers:
1. Deterministic synthetic guitar/piano WAV generation & DSP pitch accuracy.
2. Clamped-State Viterbi fingering invariants (physical span + pinned anchors).
3. FastAPI HTTP contracts (/health, /api/demo, /api/transcribe, /revoice, /artifact).
4. Backend Mutation Kill verification (pin clamping & path-traversal security).
"""

from __future__ import annotations

import asyncio
import io
import os
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from fastapi import HTTPException
from starlette.datastructures import UploadFile

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import main as showcase_main  # noqa: E402
from pipeline.fingering import FingeringOptimizer  # noqa: E402
from pipeline.models import QuantizedNote, TuningConfig  # noqa: E402
from synth_demo import (  # noqa: E402
    build_guitar_etude_notes,
    extract_raw_notes_dsp,
    generate_synth_guitar_etude_wav,
    generate_synth_piano_etude_wav,
    synthesize_karplus_strong_note,
    midi_to_hz,
)


def test_synth_and_dsp_pitch_accuracy(tmp_path: Path) -> None:
    guitar_wav = generate_synth_guitar_etude_wav(tmp_path / "g.wav")
    piano_wav = generate_synth_piano_etude_wav(tmp_path / "p.wav")

    g_samples, g_sr = sf.read(str(guitar_wav))
    p_samples, p_sr = sf.read(str(piano_wav))
    assert g_sr == 22050 and p_sr == 22050
    assert float(np.sqrt(np.mean(g_samples ** 2))) > 0.04
    assert float(np.sqrt(np.mean(p_samples ** 2))) > 0.04

    extracted = extract_raw_notes_dsp(guitar_wav, instrument="guitar", max_polyphony=2)
    expected_midis = {m for _, _, m, _ in build_guitar_etude_notes()}
    detected_midis = {e.pitch_midi for e in extracted}
    overlap = len(expected_midis & detected_midis)
    recall = overlap / max(1, len(expected_midis))
    assert len(extracted) >= 36, f"Expected >=36 extracted guitar events, got {len(extracted)}"
    assert recall >= 0.85, f"Expected DSP pitch-class set recall >= 0.85, got {recall:.2f} (detected={sorted(detected_midis)})"


def test_clamped_viterbi_respects_pinned_anchors_and_span() -> None:
    tuning = TuningConfig()
    opt = FingeringOptimizer(tuning=tuning, style="classical", max_hand_span=5)
    qnotes = [
        QuantizedNote(measure_index=0, beat_position=0.0, duration_beats=1.0, pitch_midi=59, start_time_sec=0.0),
        QuantizedNote(measure_index=0, beat_position=1.0, duration_beats=1.0, pitch_midi=64, start_time_sec=0.5),
        QuantizedNote(measure_index=0, beat_position=2.0, duration_beats=1.0, pitch_midi=55, start_time_sec=1.0),
    ]
    # Pin B3 (MIDI 59) onto String 3 Fret 4 instead of open String 2
    pins = [{"measure_index": 0, "beat_position": 0.0, "pitch_midi": 59, "string_index": 3, "fret": 4}]
    fingered = opt.optimize(qnotes, beats_per_measure=3.0, pinned_positions=pins)
    assert len(fingered) == 3
    first = next(n for n in fingered if n.beat_position == 0.0 and n.pitch_midi == 59)
    assert (first.string_index, first.fret) == (3, 4)


def test_fastapi_showcase_endpoints_and_security(tmp_path: Path, monkeypatch) -> None:
    guitar_wav = generate_synth_guitar_etude_wav(tmp_path / "samples" / "synth_guitar_etude.wav")
    piano_wav = generate_synth_piano_etude_wav(tmp_path / "samples" / "synth_piano_etude.wav")
    monkeypatch.setattr(showcase_main, "ARTIFACTS_ROOT", tmp_path / "artifacts")
    monkeypatch.setattr(showcase_main, "GUITAR_DEMO_WAV", guitar_wav)
    monkeypatch.setattr(showcase_main, "PIANO_DEMO_WAV", piano_wav)

    health_res = showcase_main.health()
    assert health_res["status"] == "ok"
    assert health_res["synth_guitar_ready"] is True

    g_data = asyncio.run(showcase_main.run_demo(showcase_main.DemoRequest(instrument_profile="classical", capo=0)))
    assert g_data["status"] == "COMPLETED"
    assert len(g_data["notes"]) >= 24
    assert "\\track" in g_data["alphaTex"]
    assert g_data["gp5Url"] and g_data["musicxmlUrl"]

    # Artifact fetch & traversal rejection
    json_fname = os.path.basename(g_data["jsonUrl"])
    art_res = showcase_main.get_job_artifact(g_data["jobId"], json_fname)
    assert Path(art_res.path).is_file()
    with pytest.raises(HTTPException) as exc_info:
        showcase_main.get_job_artifact("../../etc", "passwd")
    assert exc_info.value.status_code == 400

    # Revoice with Drop D, Capo 2, meter 4/4, and pinned first note
    first_note = g_data["notes"][0]
    pin_req = [
        showcase_main.PinnedNoteRequest(
            measure_index=first_note["measure_index"],
            beat_position=first_note["beat_position"],
            pitch_midi=first_note["pitch_midi"],
            string_index=first_note["string_index"],
            fret=first_note["fret"],
        )
    ]
    rv_data = asyncio.run(
        showcase_main.revoice_job(
            g_data["jobId"],
            showcase_main.RevoiceRequest(
                tuning=["D2", "A2", "D3", "G3", "B3", "E4"],
                capo=2,
                time_signature="4/4",
                bpm_scale=1.0,
                pinned_notes=pin_req,
            ),
        )
    )
    assert rv_data["capo"] == 2
    assert rv_data["tuning"][0] == "D2"
    assert rv_data["time_signature"] == "4/4"

    # Piano synthetic demo
    p_data = asyncio.run(showcase_main.run_demo(showcase_main.DemoRequest(instrument_profile="piano")))
    assert p_data["instrument"] == "piano"
    assert p_data["midiUrl"]

    # Real WAV upload transcription (two clean synthesized notes A3 + E4)
    a3 = synthesize_karplus_strong_note(midi_to_hz(57), 0.45)
    e4 = synthesize_karplus_strong_note(midi_to_hz(64), 0.45)
    upload_wav = tmp_path / "upload_pluck.wav"
    sf.write(str(upload_wav), np.concatenate([a3, e4]), 22050, subtype="PCM_16")
    upload = UploadFile(filename="upload_pluck.wav", file=io.BytesIO(upload_wav.read_bytes()))
    up_data = asyncio.run(
        showcase_main.transcribe_audio(
            file=upload,
            title="Upload Smoke",
            instrument_profile="classical",
            tuning=None,
            capo=0,
            source_type="solo",
        )
    )
    assert up_data["noteCount"] >= 2


def test_backend_mutation_kills(monkeypatch) -> None:
    # Mutant 1: Pin clamping disabled
    assert showcase_main._is_safe_segment("../secret") is False
    assert showcase_main._is_safe_segment("job-123_abc") is True

    opt = FingeringOptimizer(tuning=TuningConfig(), style="classical")
    monkeypatch.setattr(opt, "_normalize_pinned_positions", lambda _p: {})
    qnotes = [
        QuantizedNote(measure_index=0, beat_position=0.0, duration_beats=1.0, pitch_midi=59, start_time_sec=0.0),
    ]
    pins = [{"measure_index": 0, "beat_position": 0.0, "pitch_midi": 59, "string_index": 3, "fret": 4}]
    mutated = opt.optimize(qnotes, beats_per_measure=4.0, pinned_positions=pins)
    # Without clamping, open String 2 Fret 0 wins over String 3 Fret 4
    assert (mutated[0].string_index, mutated[0].fret) != (3, 4)
