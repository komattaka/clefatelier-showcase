"""
Zero-Weight ClefAtelier Showcase Pipeline Orchestrator (MIT License).

Wires the genuine OSS components together end-to-end:
  WAV Audio -> Deterministic DSP Note Extractor -> TempoTracker ->
  FingeringOptimizer (Clamped-State Viterbi HMM) / PianoVoiceSeparator ->
  RepeatDetector + TuningAdvisor + AlphaTex / GP5 / MusicXML / MIDI / JSON.
"""

from __future__ import annotations

import collections
import json
import os
from typing import Any, Dict, List, Optional, Sequence, Tuple

from pipeline.fingering import FingeringOptimizer
from pipeline.gp_builder import ScoreBuilder
from pipeline.models import (
    FingeredNote,
    QuantizedNote,
    RawNoteEvent,
    ScoreAST,
    TimeSignature,
    TuningConfig,
    midi_to_note_name as midi_to_pitch_name,
)
from pipeline.piano_score_exporter import (
    build_piano_score_ast,
    export_piano_midi,
    generate_piano_alphatex,
)
from pipeline.piano_voice_separator import PianoVoiceSeparator
from pipeline.repeat_detector import RepeatDetector
from pipeline.tempo_tracker import TempoTracker
from pipeline.theory import KrumhanslSchmuckler
from pipeline.tuning_advisor import analyze_tuning_and_capo, get_base_tuning_6to1
from synth_demo import extract_raw_notes_dsp


def _is_piano_profile(instrument_profile: Optional[str]) -> bool:
    return "piano" in str(instrument_profile or "").lower()


def _estimate_key(notes: Sequence[QuantizedNote]) -> str:
    ks = KrumhanslSchmuckler()
    for n in notes:
        ks.add_note(int(n.pitch_midi), float(n.duration_beats), float(getattr(n, "velocity", 0.8)))
    return ks.estimate_key()


def _best_notation_dur(dur_beats: float, *, allow_triplet: bool = False) -> Tuple[str, bool, bool, float]:
    if allow_triplet and 0.27 <= dur_beats <= 0.40:
        return ("8", True, False, 1.0 / 3.0)
    notation_table = [
        (3.60, "1", False, 4.0),
        (2.60, "2", True, 3.0),
        (1.75, "2", False, 2.0),
        (1.25, "4", True, 1.5),
        (0.78, "4", False, 1.0),
        (0.62, "8", True, 0.75),
        (0.36, "8", False, 0.5),
        (0.18, "16", False, 0.25),
    ]
    for threshold, tok, is_dotted, beats_val in notation_table:
        if dur_beats >= threshold:
            return (tok, False, is_dotted, beats_val)
    return ("32", False, False, 0.125)


def _format_empty_measure_rest(ts: TimeSignature) -> str:
    if ts.numerator == 6 and ts.denominator == 8:
        return ":2 r{d}"
    if ts.numerator == 3 and ts.denominator == 4:
        return ":2 r :4 r"
    if abs(ts.quarter_beats_per_measure - 2.0) < 1e-3:
        return ":2 r"
    return ":1 r"


def generate_guitar_alphatex(
    score_ast: ScoreAST,
    title: str = "Transcribed Guitar Score",
    fold_repeats: bool = True,
) -> str:
    """Renders 2-voice AlphaTex markup from a ScoreAST."""
    beats_per_measure = score_ast.time_signature.quarter_beats_per_measure
    empty_rest_bar = _format_empty_measure_rest(score_ast.time_signature)
    visible_measures = [
        m for m in (score_ast.measures or [])
        if not (fold_repeats and getattr(m, "is_folded_repeat", False))
    ]
    has_two_voices = any(
        int(getattr(n, "voice", 1) or 1) == 2
        for m in visible_measures
        for n in (m.notes or [])
    )

    def _note_tok(n: FingeredNote) -> str:
        props: List[str] = []
        if getattr(n, "tie_stop", False):
            props.append("t")
        if getattr(n, "is_harmonic", False):
            props.append("nh")
        base = f"{n.fret}.{n.string_index}"
        return f"{base}{{{' '.join(props)}}}" if props else base

    def _render_voice(voice_num: int, *, include_meta: bool) -> List[str]:
        bars: List[str] = []
        active_bpm = int(round(float(score_ast.tempo_bpm)))
        last_chord = ""
        rest_units = (("1", False, 4.0), ("2", False, 2.0), ("4", False, 1.0), ("8", False, 0.5), ("16", False, 0.25))

        for m in visible_measures:
            prefix_bar = ""
            if include_meta:
                if fold_repeats and getattr(m, "repeat_open", False):
                    prefix_bar += "\\ro "
                if fold_repeats and int(getattr(m, "repeat_close", 0) or 0) > 0:
                    prefix_bar += f"\\rc {int(m.repeat_close)} "
                if m.bpm and int(round(float(m.bpm))) != active_bpm:
                    active_bpm = int(round(float(m.bpm)))
                    prefix_bar += f"\\tempo {active_bpm} "

            v_notes = (
                [n for n in (m.notes or []) if int(getattr(n, "voice", 1) or 1) == voice_num]
                if has_two_voices
                else list(m.notes or [])
            )
            if not v_notes:
                bars.append(prefix_bar + empty_rest_bar)
                continue

            beat_groups: Dict[float, List[FingeredNote]] = collections.defaultdict(list)
            for n in v_notes:
                beat_groups[round(float(n.beat_position), 2)].append(n)

            tokens: List[str] = []
            beat_cursor = 0.0
            cur_dur_tok = ""
            cur_triplet = False

            def _emit(
                dur_tok: str,
                is_triplet: bool,
                content: str,
                chord_sym: Optional[str] = None,
                stroke_dir: Optional[str] = None,
                is_dotted: bool = False,
            ) -> str:
                nonlocal cur_dur_tok, cur_triplet, last_chord
                hdr = ""
                if dur_tok != cur_dur_tok or is_triplet != cur_triplet:
                    hdr = f":{dur_tok}{{tu 3}} " if is_triplet else f":{dur_tok} "
                    cur_dur_tok = dur_tok
                    cur_triplet = is_triplet
                b_props: List[str] = []
                if is_dotted:
                    b_props.append("d")
                if include_meta and chord_sym and chord_sym != last_chord:
                    b_props.append(f'ch "{chord_sym.replace(chr(34), "")}"')
                    last_chord = chord_sym
                if stroke_dir == "arpeggio_up":
                    b_props.append("ad")
                elif stroke_dir == "arpeggio_down":
                    b_props.append("au")
                return f"{hdr}{content}{{{' '.join(b_props)}}}" if b_props else f"{hdr}{content}"

            def _rests_until(target_b: float) -> None:
                nonlocal beat_cursor
                for _ in range(16):
                    if target_b - beat_cursor <= 0.14:
                        break
                    rem = target_b - beat_cursor
                    fit = [r for r in rest_units if r[2] <= rem + 0.06]
                    r_tok, r_dot, r_b = fit[0] if fit else ("16", False, 0.25)
                    tokens.append(_emit(r_tok, False, "r", is_dotted=r_dot))
                    beat_cursor += r_b

            sorted_beats = sorted(beat_groups.keys())
            bar_triplets = sum(1 for vn in v_notes if bool(getattr(vn, "is_triplet", False))) >= 2
            for idx, b_pos in enumerate(sorted_beats):
                if b_pos - beat_cursor > 0.14:
                    _rests_until(b_pos)
                notes_here = beat_groups[b_pos]
                rep_dur = min(float(n.duration_beats) for n in notes_here)
                next_gap = (
                    max(0.125, sorted_beats[idx + 1] - b_pos)
                    if idx + 1 < len(sorted_beats)
                    else max(0.125, beats_per_measure - b_pos)
                )
                step_dur = (
                    next_gap
                    if next_gap > rep_dur and (next_gap - rep_dur) <= 0.28 and next_gap <= 2.0
                    else min(rep_dur, next_gap)
                )
                allow_trip = bar_triplets and any(bool(getattr(n, "is_triplet", False)) for n in notes_here)
                d_tok, is_trip, is_dot, eff_b = _best_notation_dur(step_dur, allow_triplet=allow_trip)

                used_str = set()
                c_toks: List[str] = []
                b_chord = m.chord_symbols.get(b_pos) if (include_meta and m.chord_symbols) else None
                b_stroke: Optional[str] = None
                for n in sorted(notes_here, key=lambda x: x.string_index):
                    if n.string_index in used_str:
                        continue
                    used_str.add(n.string_index)
                    c_toks.append(_note_tok(n))
                    if include_meta and b_chord is None and getattr(n, "chord_symbol", None):
                        b_chord = n.chord_symbol
                    if b_stroke is None and getattr(n, "stroke_direction", None):
                        b_stroke = n.stroke_direction

                content = f"({' '.join(c_toks)})" if len(c_toks) > 1 else (c_toks[0] if c_toks else "r")
                tokens.append(
                    _emit(
                        d_tok,
                        is_trip,
                        content,
                        chord_sym=b_chord,
                        stroke_dir=b_stroke if len(c_toks) > 1 else None,
                        is_dotted=is_dot,
                    )
                )
                beat_cursor = max(beat_cursor + eff_b, b_pos + eff_b)

            if beats_per_measure - beat_cursor > 0.14:
                _rests_until(beats_per_measure)
            bars.append(prefix_bar + " ".join(tokens))
        return bars

    bpm_int = int(round(score_ast.tempo_bpm))
    clean_title = title.replace('"', "").replace("\n", " ")
    lines = [
        f'\\title "{clean_title}"',
        f"\\tempo {bpm_int}",
        f"\\ts {score_ast.time_signature.numerator} {score_ast.time_signature.denominator}",
    ]
    tun = getattr(score_ast, "tuning", None)
    if tun and getattr(tun, "string_midi_notes", None):
        capo_v = int(getattr(tun, "capo", 0) or 0)
        base_m = [int(m) - capo_v for m in tun.string_midi_notes]
        if base_m != [64, 59, 55, 50, 45, 40] or capo_v > 0:
            lines.append("\\tuning " + " ".join(midi_to_pitch_name(m) for m in base_m))
        if capo_v > 0:
            lines.append(f"\\capo {capo_v}")
    lines.extend([".", '\\track "Guitar"'])

    if not visible_measures:
        return "\n".join(lines) + "\n" + empty_rest_bar + "\n"
    if has_two_voices:
        lines.append("\\staff{score tabs}")
        v1 = _render_voice(1, include_meta=True)
        v2 = _render_voice(2, include_meta=False)
        return "\n".join(lines) + "\n\\voice\n" + " |\n".join(v1) + "\n\\voice\n" + " |\n".join(v2) + "\n"
    return "\n".join(lines) + "\n" + " |\n".join(_render_voice(1, include_meta=True)) + "\n"


class ShowcasePipeline:
    """Zero-weight audio-to-score and live re-voicing pipeline."""

    def __init__(self, tuning: Optional[TuningConfig] = None):
        self.tuning = tuning or TuningConfig()

    def _serialize_guitar_result(
        self,
        *,
        raw_events: List[RawNoteEvent],
        quantized_notes: List[QuantizedNote],
        estimated_bpm: float,
        active_ts: TimeSignature,
        estimated_key: str,
        beat_times_sec: List[float],
        downbeat_times_sec: List[float],
        beat_unit_quarters: float,
        tuning: TuningConfig,
        title: str,
        output_dir: str,
        job_id: str,
        pinned_positions: Optional[Sequence[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        style = "classical"
        optimizer = FingeringOptimizer(tuning=tuning, style=style, max_hand_span=5)
        fingered_notes, viterbi_cost = optimizer.optimize(
            quantized_notes,
            return_cost=True,
            beats_per_measure=active_ts.quarter_beats_per_measure,
            pinned_positions=pinned_positions,
        )

        repeat_detector = RepeatDetector(max_hand_span=5)
        protected_measures = None
        if pinned_positions and fingered_notes:
            norm_pins = FingeringOptimizer._normalize_pinned_positions(pinned_positions)
            if norm_pins:
                matched = {
                    int(n.measure_index)
                    for n in fingered_notes
                    if FingeringOptimizer._match_pin_for_note(n, norm_pins) is not None
                }
                if matched:
                    protected_measures = matched
        fingered_notes, repeat_summary = repeat_detector.unify_repeated_measure_fingerings(
            fingered_notes,
            protected_measures=protected_measures,
        )

        score_ast = ScoreBuilder.build_score_ast(
            fingered_notes=fingered_notes,
            title=title,
            bpm=estimated_bpm,
            time_signature=active_ts,
            tuning=tuning,
            beat_times_sec=beat_times_sec,
            downbeat_times_sec=downbeat_times_sec,
            beat_unit_quarters=beat_unit_quarters,
            classical_mode=True,
            enable_audio_refinement=False,
        )
        score_ast.key_signature = estimated_key

        canonical_by_m: Dict[int, int] = {}
        folded_by_m: Dict[int, int] = {}
        folded_counter = 0
        for m in score_ast.measures:
            canon = int(m.canonical_measure_index if m.canonical_measure_index is not None else m.index)
            canonical_by_m[m.index] = canon
            if not m.is_folded_repeat:
                folded_by_m[m.index] = folded_counter
                folded_counter += 1
        for m in score_ast.measures:
            if m.is_folded_repeat:
                folded_by_m[m.index] = folded_by_m.get(canonical_by_m[m.index], 0)

        chords: List[str] = []
        for m in score_ast.measures:
            for _b, ch_sym in sorted((m.chord_symbols or {}).items()):
                if not chords or chords[-1] != ch_sym:
                    chords.append(ch_sym)

        alpha_tex = generate_guitar_alphatex(score_ast, title=title, fold_repeats=True)
        alpha_tex_unfolded = generate_guitar_alphatex(score_ast, title=title, fold_repeats=False)

        gp5_path = os.path.join(output_dir, f"score_{job_id}.gp5")
        json_path = os.path.join(output_dir, f"score_{job_id}.json")
        musicxml_path = os.path.join(output_dir, f"score_{job_id}.musicxml")
        ScoreBuilder.export_gp5(score_ast, gp5_path)
        ScoreBuilder.export_json(score_ast, json_path, alpha_tex=alpha_tex)
        ScoreBuilder.export_musicxml(score_ast, musicxml_path)

        frontend_notes = [
            {
                "measure_index": n.measure_index,
                "canonical_measure_index": canonical_by_m.get(n.measure_index, n.measure_index),
                "folded_measure_index": folded_by_m.get(n.measure_index, n.measure_index),
                "beat_position": n.beat_position,
                "duration_beats": n.duration_beats,
                "pitch_midi": n.pitch_midi,
                "string_index": n.string_index,
                "fret": n.fret,
                "voice": int(getattr(n, "voice", 1) or 1),
                "tie_start": bool(getattr(n, "tie_start", False)),
                "tie_stop": bool(getattr(n, "tie_stop", False)),
                "is_triplet": bool(getattr(n, "is_triplet", False)),
                "is_harmonic": bool(getattr(n, "is_harmonic", False)),
                "harmonic_type": getattr(n, "harmonic_type", None),
                "harmonic_fret": getattr(n, "harmonic_fret", None),
                "chord_symbol": getattr(n, "chord_symbol", None),
                "stroke_direction": getattr(n, "stroke_direction", None),
                "start_time_ms": getattr(n, "start_time_ms", 0.0),
                "duration_ms": getattr(n, "duration_ms", 250.0),
                "raw_start_time_sec": round(float(getattr(n, "raw_start_time_sec", 0.0)), 4),
                "raw_duration_sec": round(float(getattr(n, "raw_duration_sec", 0.0)), 4),
            }
            for n in fingered_notes
        ]

        tuning_analysis = analyze_tuning_and_capo(
            raw_events=raw_events,
            quantized_notes=quantized_notes,
            fingered_notes=fingered_notes,
            current_tuning=tuning,
            key_signature=estimated_key,
        )
        _, tuning_name, tuning_6to1 = get_base_tuning_6to1(tuning)

        return {
            "job_id": job_id,
            "instrument": "guitar",
            "title": title,
            "bpm": round(float(score_ast.tempo_bpm), 1),
            "time_signature": f"{active_ts.numerator}/{active_ts.denominator}",
            "key_signature": estimated_key,
            "tuning": tuning_6to1,
            "tuning_name": tuning_name,
            "capo": int(getattr(tuning, "capo", 0) or 0),
            "tuning_analysis": tuning_analysis,
            "repeat_summary": repeat_summary,
            "harmonics_count": 0,
            "chords": chords,
            "pedal_events": [],
            "alpha_tex": alpha_tex,
            "alpha_tex_unfolded": alpha_tex_unfolded,
            "notes": frontend_notes,
            "gp5_path": gp5_path,
            "midi_path": None,
            "json_path": json_path,
            "musicxml_path": musicxml_path,
            "score_ast": score_ast,
            "viterbi_cost": round(float(viterbi_cost), 3),
            "note_count": len(frontend_notes),
        }

    def process(
        self,
        *,
        audio_source: str,
        output_dir: str,
        job_id: str,
        title: str,
        instrument_profile: str = "classical",
        tuning: Optional[TuningConfig] = None,
        source_type: str = "solo",
    ) -> Dict[str, Any]:
        os.makedirs(output_dir, exist_ok=True)
        is_piano = _is_piano_profile(instrument_profile)
        instrument_key = "piano" if is_piano else "guitar"

        raw_events = extract_raw_notes_dsp(
            audio_source,
            instrument=instrument_key,
            max_polyphony=2,
        )
        tracker = TempoTracker(classical_mode=(not is_piano))
        quantized_notes = tracker.quantize_to_grid(raw_events, audio_source=audio_source)
        estimated_bpm = float(tracker.estimated_bpm or 90.0)
        active_ts = tracker.time_signature or TimeSignature(numerator=4, denominator=4)
        beat_times_sec = [float(x) for x in (tracker.beat_times_sec or [])]
        downbeat_times_sec = [float(x) for x in (tracker.downbeat_times_sec or [])]
        beat_unit_quarters = float(getattr(tracker, "beat_unit_quarters", 1.0) or 1.0)
        estimated_key = _estimate_key(quantized_notes)

        cache_payload = {
            "instrument": instrument_key,
            "instrument_profile": instrument_profile,
            "title": title,
            "bpm": estimated_bpm,
            "time_signature": {"numerator": active_ts.numerator, "denominator": active_ts.denominator},
            "beat_unit_quarters": beat_unit_quarters,
            "key_signature": estimated_key,
            "beat_times_sec": beat_times_sec,
            "downbeat_times_sec": downbeat_times_sec,
            "raw_events": [
                {
                    "start_time": e.start_time,
                    "end_time": e.end_time,
                    "pitch_midi": e.pitch_midi,
                    "velocity": e.velocity,
                    "onset_energy": e.onset_energy,
                }
                for e in raw_events
            ],
            "quantized_notes": [
                {
                    "measure_index": q.measure_index,
                    "beat_position": q.beat_position,
                    "duration_beats": q.duration_beats,
                    "pitch_midi": q.pitch_midi,
                    "velocity": q.velocity,
                    "start_time_sec": q.start_time_sec,
                    "duration_sec": q.duration_sec,
                    "voice": q.voice,
                    "is_triplet": q.is_triplet,
                }
                for q in quantized_notes
            ],
        }
        with open(os.path.join(output_dir, "raw_events.json"), "w", encoding="utf-8") as f:
            json.dump(cache_payload, f, indent=2)

        if is_piano:
            sep = PianoVoiceSeparator()
            fingered_piano = sep.separate(
                quantized_notes,
                bpm=estimated_bpm,
                beats_per_measure=active_ts.quarter_beats_per_measure,
            )
            clef_map = sep.compute_clef_map(fingered_piano)
            score_ast = build_piano_score_ast(
                fingered_notes=fingered_piano,
                title=title,
                bpm=estimated_bpm,
                time_signature=active_ts,
                key_signature=estimated_key,
                beat_times_sec=beat_times_sec,
                downbeat_times_sec=downbeat_times_sec,
                beat_unit_quarters=beat_unit_quarters,
                clef_map=clef_map,
            )
            alpha_tex = generate_piano_alphatex(score_ast, fold_repeats=True)
            json_path = os.path.join(output_dir, f"score_{job_id}.json")
            musicxml_path = os.path.join(output_dir, f"score_{job_id}.musicxml")
            midi_path = os.path.join(output_dir, f"score_{job_id}.mid")
            ScoreBuilder.export_json(score_ast, json_path, alpha_tex=alpha_tex)
            ScoreBuilder.export_musicxml(score_ast, musicxml_path)
            export_piano_midi(score_ast, midi_path)
            frontend_notes = [
                {
                    "measure_index": n.measure_index,
                    "canonical_measure_index": n.measure_index,
                    "folded_measure_index": n.measure_index,
                    "beat_position": n.beat_position,
                    "duration_beats": n.duration_beats,
                    "pitch_midi": n.pitch_midi,
                    "string_index": n.string_index,
                    "fret": n.fret,
                    "voice": int(getattr(n, "voice", 1) or 1),
                    "staff": int(getattr(n, "staff", 1) or 1),
                    "tie_start": bool(getattr(n, "tie_start", False)),
                    "tie_stop": bool(getattr(n, "tie_stop", False)),
                    "start_time_ms": getattr(n, "start_time_ms", 0.0),
                    "duration_ms": getattr(n, "duration_ms", 250.0),
                    "raw_start_time_sec": round(float(getattr(n, "raw_start_time_sec", 0.0)), 4),
                    "raw_duration_sec": round(float(getattr(n, "raw_duration_sec", 0.0)), 4),
                }
                for n in fingered_piano
            ]
            return {
                "job_id": job_id,
                "instrument": "piano",
                "title": title,
                "bpm": round(float(score_ast.tempo_bpm), 1),
                "time_signature": f"{active_ts.numerator}/{active_ts.denominator}",
                "key_signature": estimated_key,
                "tuning": ["E2", "A2", "D3", "G3", "B3", "E4"],
                "tuning_name": "Standard",
                "capo": 0,
                "tuning_analysis": None,
                "repeat_summary": None,
                "harmonics_count": 0,
                "chords": [],
                "pedal_events": [],
                "alpha_tex": alpha_tex,
                "alpha_tex_unfolded": alpha_tex,
                "notes": frontend_notes,
                "gp5_path": None,
                "midi_path": midi_path,
                "json_path": json_path,
                "musicxml_path": musicxml_path,
                "score_ast": score_ast,
                "viterbi_cost": 0.0,
                "note_count": len(frontend_notes),
            }

        active_tuning = tuning or self.tuning
        return self._serialize_guitar_result(
            raw_events=raw_events,
            quantized_notes=quantized_notes,
            estimated_bpm=estimated_bpm,
            active_ts=active_ts,
            estimated_key=estimated_key,
            beat_times_sec=beat_times_sec,
            downbeat_times_sec=downbeat_times_sec,
            beat_unit_quarters=beat_unit_quarters,
            tuning=active_tuning,
            title=title,
            output_dir=output_dir,
            job_id=job_id,
            pinned_positions=None,
        )

    def revoice_job(
        self,
        *,
        output_dir: str,
        job_id: str,
        tuning: TuningConfig,
        title: Optional[str] = None,
        time_signature: Optional[str] = None,
        bpm_scale: Optional[float] = None,
        pinned_positions: Optional[Sequence[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        cache_path = os.path.join(output_dir, "raw_events.json")
        if not os.path.isfile(cache_path):
            raise FileNotFoundError(f"Cached raw_events.json not found for job {job_id}")
        with open(cache_path, "r", encoding="utf-8") as f:
            data = json.load(f)

        raw_events = [
            RawNoteEvent(
                start_time=float(e["start_time"]),
                end_time=float(e["end_time"]),
                pitch_midi=int(e["pitch_midi"]),
                velocity=float(e.get("velocity", 0.8)),
                onset_energy=float(e.get("onset_energy", 0.8)),
            )
            for e in data.get("raw_events", [])
        ]
        ts_raw = data.get("time_signature", {"numerator": 4, "denominator": 4})
        orig_ts = TimeSignature(numerator=int(ts_raw["numerator"]), denominator=int(ts_raw["denominator"]))
        target_ts = orig_ts
        if time_signature:
            num_s, den_s = time_signature.strip().split("/", 1)
            target_ts = TimeSignature(numerator=int(num_s), denominator=int(den_s))

        scale = float(bpm_scale) if bpm_scale is not None else 1.0
        base_bpm = float(data.get("bpm", 90.0)) * scale
        beat_unit = float(data.get("beat_unit_quarters", 1.0) or 1.0)
        beat_times = [float(x) / scale for x in data.get("beat_times_sec", [])]
        downbeat_times = [float(x) / scale for x in data.get("downbeat_times_sec", [])]
        resolved_title = title or str(data.get("title", "ClefAtelier Score"))

        needs_rebar = (
            target_ts.numerator != orig_ts.numerator
            or target_ts.denominator != orig_ts.denominator
            or abs(scale - 1.0) > 1e-6
        )
        if needs_rebar:
            tracker = TempoTracker(classical_mode=True)
            tracker.time_signature = target_ts
            tracker.estimated_bpm = base_bpm
            quantized = tracker.quantize_to_grid(raw_events, bpm=base_bpm)
        else:
            quantized = [
                QuantizedNote(
                    measure_index=int(q["measure_index"]),
                    beat_position=float(q["beat_position"]),
                    duration_beats=float(q["duration_beats"]),
                    pitch_midi=int(q["pitch_midi"]),
                    velocity=float(q.get("velocity", 0.8)),
                    start_time_sec=float(q.get("start_time_sec", 0.0)),
                    duration_sec=float(q.get("duration_sec", 0.25)),
                    voice=int(q.get("voice", 1)),
                    is_triplet=bool(q.get("is_triplet", False)),
                )
                for q in data.get("quantized_notes", [])
            ]

        return self._serialize_guitar_result(
            raw_events=raw_events,
            quantized_notes=quantized,
            estimated_bpm=base_bpm,
            active_ts=target_ts,
            estimated_key=str(data.get("key_signature", "C Major")),
            beat_times_sec=beat_times,
            downbeat_times_sec=downbeat_times,
            beat_unit_quarters=beat_unit,
            tuning=tuning,
            title=resolved_title,
            output_dir=output_dir,
            job_id=job_id,
            pinned_positions=pinned_positions,
        )
