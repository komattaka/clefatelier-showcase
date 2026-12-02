"""
2-Voice Polyphonic Score Builder & PyGuitarPro / MusicXML / JSON Serializer (AR4-1, AR4-2, AR4-3)

Constructs:
- 2-voice polyphonic ScoreAST with cross-barline tie splitting (`tie_start`/`tie_stop`), triplet support,
  and Piecewise-Linear Beat Time Map (`beat_times_sec`, `downbeat_times_sec`).
- Native binary Guitar Pro 5 (`.gp5`) files with 2-voice and tie support.
- MusicXML 3.1 (`.musicxml`) files via `musicxml_exporter`.
- JSON AST with full acoustic and score-quantized millisecond note events.
"""

from __future__ import annotations

from dataclasses import asdict as _asdict, replace as _dc_replace
import json
import math
import os
import re
from typing import Any, Dict, List, Optional
import guitarpro

from .models import (
    BendType,
    FingeredNote,
    LegatoType,
    Measure,
    ScoreAST,
    SlideType,
    TimeSignature,
    TuningConfig,
)
from .musicxml_exporter import export_musicxml as _export_musicxml, export_musicxml_str, parse_musicxml_to_notes
from .tempo_tracker import beat_to_sec_from_map, stabilize_notated_measure_bpms


def _sanitize_gp5_text(text: Optional[str], fallback: str = "Transcribed Guitar Track") -> str:
    """Sanitizes text for Guitar Pro 5's 8-bit cp1252 string table without mutating UTF-8 AST fields."""
    raw = str(text or "")
    cleaned = raw.encode("cp1252", errors="ignore").decode("cp1252")
    cleaned = re.sub(r"\(\s*[:;,\-/\s]*\)", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return (cleaned or fallback)[:250]


def duration_beats_to_gp_duration(duration_beats: float, is_triplet: bool = False) -> guitarpro.Duration:
    """Maps beat duration (e.g. 1.0 = quarter, 0.5 = 8th, 0.25 = 16th, 0.333 = triplet 8th) to GuitarPro Duration."""
    gp_dur = guitarpro.Duration()
    if is_triplet or (0.30 <= duration_beats <= 0.36) or (0.15 <= duration_beats <= 0.18) or (0.64 <= duration_beats <= 0.69):
        if duration_beats >= 0.60:
            gp_dur.value = guitarpro.Duration.quarter
        elif duration_beats >= 0.28:
            gp_dur.value = guitarpro.Duration.eighth
        else:
            gp_dur.value = guitarpro.Duration.sixteenth
        gp_dur.tuplet.enters = 3
        gp_dur.tuplet.times = 2
        return gp_dur

    if duration_beats >= 3.5:
        gp_dur.value = guitarpro.Duration.whole
    elif abs(duration_beats - 3.0) < 0.1:
        gp_dur.value = guitarpro.Duration.half
        gp_dur.isDotted = True
    elif duration_beats >= 1.8:
        gp_dur.value = guitarpro.Duration.half
    elif abs(duration_beats - 1.5) < 0.1:
        gp_dur.value = guitarpro.Duration.quarter
        gp_dur.isDotted = True
    elif duration_beats >= 0.9:
        gp_dur.value = guitarpro.Duration.quarter
    elif abs(duration_beats - 0.75) < 0.06:
        gp_dur.value = guitarpro.Duration.eighth
        gp_dur.isDotted = True
    elif duration_beats >= 0.45:
        gp_dur.value = guitarpro.Duration.eighth
    elif duration_beats >= 0.22:
        gp_dur.value = guitarpro.Duration.sixteenth
    else:
        gp_dur.value = guitarpro.Duration.thirtySecond
    return gp_dur


class ScoreBuilder:
    """Converts structured FingeredNotes into 2-voice ScoreAST, GP5, MusicXML, and JSON."""

    @staticmethod
    def build_score_ast(
        fingered_notes: List[FingeredNote],
        title: str = "Transcribed Guitar Score",
        bpm: float = 120.0,
        time_signature: Optional[TimeSignature] = None,
        tuning: Optional[TuningConfig] = None,
        beat_times_sec: Optional[List[float]] = None,
        downbeat_times_sec: Optional[List[float]] = None,
        beat_unit_quarters: float = 1.0,
        audio_source: Optional[Any] = None,
        classical_mode: bool = False,
        enable_audio_refinement: bool = False,
    ) -> ScoreAST:
        ts = time_signature or TimeSignature(numerator=4, denominator=4)
        tun = tuning or TuningConfig()
        b_map = list(beat_times_sec) if beat_times_sec else []
        db_map = list(downbeat_times_sec) if downbeat_times_sec else []
        tracked_unit = max(1e-3, float(beat_unit_quarters or 1.0))
        quarter_bpm = round(float(bpm) * tracked_unit, 1)

        if not fingered_notes:
            return ScoreAST(
                title=title,
                tempo_bpm=quarter_bpm,
                time_signature=ts,
                tuning=tun,
                measures=[],
                beat_times_sec=b_map,
                downbeat_times_sec=db_map,
                beat_unit_quarters=tracked_unit,
            )

        beats_per_m = ts.quarter_beats_per_measure
        measures_dict: Dict[int, List[FingeredNote]] = {}

        # Split cross-barline notes into tied segments (tie_start -> tie_stop) while computing exact ms via beat_to_sec_from_map
        for n in fingered_notes:
            n.raw_start_time_sec = round(float(getattr(n, "raw_start_time_sec", 0.0)), 4)
            n.raw_duration_sec = round(float(getattr(n, "raw_duration_sec", 0.0)), 4)
            voice_val = int(getattr(n, "voice", 1) or 1)
            cur_m = int(n.measure_index)
            cur_b = float(n.beat_position)
            rem_beats = max(0.125, float(n.duration_beats))
            incoming_tie_stop = bool(getattr(n, "tie_stop", False))
            explicit_tie_start = bool(getattr(n, "tie_start", False))

            # Populate original sounding note's full start_time_ms and duration_ms using the beat map
            global_start_b = cur_m * beats_per_m + cur_b
            global_end_b = global_start_b + rem_beats
            t_on_sec = beat_to_sec_from_map(global_start_b / tracked_unit, b_map, fallback_bpm=bpm)
            t_off_sec = beat_to_sec_from_map(global_end_b / tracked_unit, b_map, fallback_bpm=bpm)
            if n.start_time_ms == 0.0 or b_map:
                n.start_time_ms = round(t_on_sec * 1000.0, 2)
            if n.duration_ms == 0.0 or b_map:
                n.duration_ms = round(max(10.0, (t_off_sec - t_on_sec) * 1000.0), 2)

            first_seg = True
            while rem_beats > 1e-3:
                avail_in_m = round(beats_per_m - cur_b, 4)
                if avail_in_m <= 1e-3:
                    cur_m += 1
                    cur_b = 0.0
                    avail_in_m = beats_per_m

                if rem_beats > avail_in_m + 0.04:
                    seg_dur = avail_in_m
                    seg_tie_start = True
                else:
                    seg_dur = min(rem_beats, avail_in_m)
                    seg_tie_start = explicit_tie_start if (rem_beats <= avail_in_m + 0.04 and first_seg) else False

                seg_tie_stop = incoming_tie_stop if first_seg else True
                seg_g_start = cur_m * beats_per_m + cur_b
                seg_g_end = seg_g_start + seg_dur
                seg_on_s = beat_to_sec_from_map(seg_g_start / tracked_unit, b_map, fallback_bpm=bpm)
                seg_off_s = beat_to_sec_from_map(seg_g_end / tracked_unit, b_map, fallback_bpm=bpm)

                seg_note = _dc_replace(
                    n,
                    measure_index=cur_m,
                    beat_position=round(cur_b, 4),
                    duration_beats=round(seg_dur, 4),
                    start_time_ms=round(seg_on_s * 1000.0, 2),
                    duration_ms=round(max(10.0, (seg_off_s - seg_on_s) * 1000.0), 2),
                    voice=voice_val,
                    tie_start=seg_tie_start,
                    tie_stop=seg_tie_stop,
                )
                measures_dict.setdefault(cur_m, []).append(seg_note)

                rem_beats = round(rem_beats - seg_dur, 4)
                cur_m += 1
                cur_b = 0.0
                first_seg = False
                if rem_beats <= 0.04:
                    break

        max_measure = max(measures_dict.keys()) if measures_dict else 0
        for i in range(max_measure + 1):
            measures_dict.setdefault(i, [])

        measure_objects: List[Measure] = []
        for m_idx in sorted(measures_dict.keys()):
            # Group per (voice, beat_position) and clamp each voice's simultaneous chord to <= 4 notes
            voice_beat_groups: Dict[ tuple[int, float], List[FingeredNote] ] = {}
            for n in measures_dict[m_idx]:
                v_idx = int(getattr(n, "voice", 1) or 1)
                voice_beat_groups.setdefault((v_idx, round(n.beat_position, 4)), []).append(n)

            clamped_notes: List[FingeredNote] = []
            for (_, _), group in sorted(voice_beat_groups.items()):
                # Deduplicate identical (string_index, pitch_midi) within the same (voice, beat)
                by_str: Dict[tuple[int, int], FingeredNote] = {}
                for gn in group:
                    k_sp = (gn.string_index, gn.pitch_midi)
                    if k_sp not in by_str or gn.velocity > by_str[k_sp].velocity:
                        by_str[k_sp] = gn
                u_group = list(by_str.values())
                if len(u_group) > 6:
                    group_sorted = sorted(u_group, key=lambda x: x.pitch_midi)
                    melody = group_sorted[-1]
                    bass = group_sorted[0]
                    inner = sorted(group_sorted[1:-1], key=lambda x: x.velocity, reverse=True)
                    u_group = [bass] + inner[:4] + [melody]
                clamped_notes.extend(u_group)

            notes = sorted(clamped_notes, key=lambda x: (x.beat_position, getattr(x, "voice", 1), x.string_index))
            m_start_s = beat_to_sec_from_map((m_idx * beats_per_m) / tracked_unit, b_map, fallback_bpm=bpm)
            m_end_s = beat_to_sec_from_map(((m_idx + 1) * beats_per_m) / tracked_unit, b_map, fallback_bpm=bpm)
            m_dur_s = max(0.1, m_end_s - m_start_s)
            local_bpm = round(60.0 * beats_per_m / m_dur_s, 1) if b_map else quarter_bpm

            measure_objects.append(
                Measure(
                    index=m_idx,
                    time_signature=ts,
                    bpm=local_bpm,
                    start_time_ms=round(m_start_s * 1000.0, 2),
                    duration_ms=round(m_dur_s * 1000.0, 2),
                    notes=notes,
                )
            )

        if b_map and measure_objects:
            unified_initial_bpm, stable_bpms = stabilize_notated_measure_bpms(
                [float(m.bpm) for m in measure_objects],
                default_bpm=quarter_bpm,
            )
            for m_obj, s_bpm in zip(measure_objects, stable_bpms):
                m_obj.bpm = s_bpm
            quarter_bpm = unified_initial_bpm

        if not db_map and measure_objects:
            db_map = [round(m.start_time_ms / 1000.0, 4) for m in measure_objects]
        if not b_map and measure_objects:
            tracked_steps = max(1, int(round(beats_per_m / tracked_unit)))
            for m in measure_objects:
                m_s = m.start_time_ms / 1000.0
                b_step = (m.duration_ms / 1000.0) / tracked_steps
                for b_i in range(tracked_steps):
                    b_map.append(round(m_s + b_i * b_step, 4))

        ast = ScoreAST(
            title=title,
            tempo_bpm=quarter_bpm,
            time_signature=ts,
            tuning=tun,
            measures=measure_objects,
            beat_times_sec=b_map,
            downbeat_times_sec=db_map,
            beat_unit_quarters=tracked_unit,
        )
        from .chord_stroke_detector import ChordSymbolDetector
        from .repeat_detector import RepeatDetector

        ast = ChordSymbolDetector.annotate_score_ast(
            ast,
            audio_source=audio_source,
            classical_mode=classical_mode,
            enable_audio_refinement=enable_audio_refinement,
        )
        RepeatDetector().annotate_repeats_on_score_ast(ast)
        return ast

    @staticmethod
    def _populate_gp_voice(
        voice: guitarpro.Voice,
        voice_notes: List[FingeredNote],
        beats_per_measure: float,
    ) -> None:
        beat_groups: Dict[float, List[FingeredNote]] = {}
        for note in voice_notes:
            key = round(float(note.beat_position), 4)
            beat_groups.setdefault(key, []).append(note)

        beat_cursor = 0.0
        for beat_pos in sorted(beat_groups.keys()):
            gap = beat_pos - beat_cursor
            if gap > 0.08:
                rest_beat = guitarpro.Beat(voice)
                rest_beat.status = guitarpro.BeatStatus.rest
                rest_beat.duration = duration_beats_to_gp_duration(gap)
                rest_beat.start = int(beat_cursor * 960)
                voice.beats.append(rest_beat)
                beat_cursor += gap

            notes_in_beat = beat_groups[beat_pos]
            first_note = notes_in_beat[0]

            gp_beat = guitarpro.Beat(voice)
            gp_beat.status = guitarpro.BeatStatus.normal
            gp_beat.duration = duration_beats_to_gp_duration(
                first_note.duration_beats,
                is_triplet=bool(getattr(first_note, "is_triplet", False)),
            )
            gp_beat.start = int(beat_pos * 960)
            stroke_dir = next((getattr(n, "stroke_direction", None) for n in notes_in_beat if getattr(n, "stroke_direction", None)), None)
            if stroke_dir == "arpeggio_up":
                gp_beat.effect.stroke = guitarpro.BeatStroke(guitarpro.BeatStrokeDirection.down, 32)
            elif stroke_dir == "arpeggio_down":
                gp_beat.effect.stroke = guitarpro.BeatStroke(guitarpro.BeatStrokeDirection.up, 32)
            elif stroke_dir == "down":
                gp_beat.effect.pickStroke = guitarpro.BeatStrokeDirection.down
            elif stroke_dir == "up":
                gp_beat.effect.pickStroke = guitarpro.BeatStrokeDirection.up

            used_strings = set()
            for n in notes_in_beat:
                if n.string_index in used_strings:
                    continue
                used_strings.add(n.string_index)

                gp_note = guitarpro.Note(gp_beat)
                gp_note.value = n.fret
                gp_note.string = n.string_index
                gp_note.velocity = guitarpro.Velocities.default
                if getattr(n, "tie_stop", False):
                    gp_note.type = guitarpro.NoteType.tie
                else:
                    gp_note.type = guitarpro.NoteType.normal

                if n.slide == SlideType.LEGATO:
                    gp_note.effect.slides.append(guitarpro.SlideType.shiftSlideTo)
                if n.legato in (LegatoType.HAMMER_ON, LegatoType.PULL_OFF):
                    gp_note.effect.hammer = True
                if n.is_palm_muted:
                    gp_note.effect.palmMute = True
                if getattr(n, "is_harmonic", False):
                    if getattr(n, "harmonic_type", None) == "artificial":
                        h_fret = getattr(n, "harmonic_fret", None)
                        node_diff = (int(h_fret) - int(n.fret)) if h_fret is not None else 12
                        octave_val = (
                            guitarpro.Octave.quindicesima
                            if node_diff == 5
                            else guitarpro.Octave.ottava
                        )
                        gp_note.effect.harmonic = guitarpro.ArtificialHarmonic(
                            pitch=guitarpro.PitchClass(int(n.pitch_midi) % 12),
                            octave=octave_val,
                        )
                    else:
                        gp_note.effect.harmonic = guitarpro.NaturalHarmonic()

                gp_beat.notes.append(gp_note)

            voice.beats.append(gp_beat)
            beat_cursor += first_note.duration_beats

        remaining = beats_per_measure - beat_cursor
        if remaining > 0.08:
            tail_rest = guitarpro.Beat(voice)
            tail_rest.status = guitarpro.BeatStatus.rest
            tail_rest.duration = duration_beats_to_gp_duration(remaining)
            tail_rest.start = int(beat_cursor * 960)
            voice.beats.append(tail_rest)

    @staticmethod
    def export_gp5(score_ast: ScoreAST, output_filepath: str, fold_repeats: bool = True) -> str:
        """Builds and serializes a native binary Guitar Pro (.gp5) file with 2-voice, tie, and repeat support."""
        song = guitarpro.Song()
        song.title = _sanitize_gp5_text(score_ast.title)
        song.tempo = int(round(score_ast.tempo_bpm))

        if not song.tracks:
            track = guitarpro.Track(song)
            song.tracks.append(track)
        else:
            track = song.tracks[0]

        track.name = _sanitize_gp5_text("Classical Guitar", fallback="Classical Guitar")
        track.isPercussionTrack = False
        track.channel.instrument = 24  # Acoustic Nylon Guitar
        track.strings = [
            guitarpro.GuitarString(number=i + 1, value=pitch)
            for i, pitch in enumerate(score_ast.tuning.string_midi_notes)
        ]

        song.measureHeaders = []
        track.measures = []

        key_map = {
            "C Major": guitarpro.KeySignature.CMajor,
            "A Minor": guitarpro.KeySignature.AMinor,
            "G Major": guitarpro.KeySignature.GMajor,
            "E Minor": guitarpro.KeySignature.EMinor,
            "D Major": guitarpro.KeySignature.DMajor,
            "B Minor": guitarpro.KeySignature.BMinor,
            "A Major": guitarpro.KeySignature.AMajor,
            "F# Minor": guitarpro.KeySignature.FMinorSharp,
            "E Major": guitarpro.KeySignature.EMajor,
            "C# Minor": guitarpro.KeySignature.CMinorSharp,
            "B Major": guitarpro.KeySignature.BMajor,
            "G# Minor": guitarpro.KeySignature.GMinorSharp,
            "F# Major": guitarpro.KeySignature.FMajorSharp,
            "D# Minor": guitarpro.KeySignature.DMinorSharp,
            "F Major": guitarpro.KeySignature.FMajor,
            "D Minor": guitarpro.KeySignature.DMinor,
            "Bb Major": guitarpro.KeySignature.BMajorFlat,
            "G Minor": guitarpro.KeySignature.GMinor,
            "Eb Major": guitarpro.KeySignature.EMajorFlat,
            "C Minor": guitarpro.KeySignature.CMinor,
            "Ab Major": guitarpro.KeySignature.AMajorFlat,
            "F Minor": guitarpro.KeySignature.FMinor,
            "Db Major": guitarpro.KeySignature.DMajorFlat,
            "Bb Minor": guitarpro.KeySignature.BMinorFlat,
            "Gb Major": guitarpro.KeySignature.GMajorFlat,
            "Eb Minor": guitarpro.KeySignature.EMinorFlat,
            "Cb Major": guitarpro.KeySignature.CMajorFlat,
            "Ab Minor": guitarpro.KeySignature.AMinorFlat,
        }

        gp_key = key_map.get(score_ast.key_signature, guitarpro.KeySignature.CMajor)
        active_bpm = score_ast.tempo_bpm
        beats_per_measure = score_ast.time_signature.quarter_beats_per_measure

        if score_ast.measures:
            if fold_repeats:
                target_measures: List[Optional[Measure]] = [
                    m for m in score_ast.measures if not getattr(m, "is_folded_repeat", False)
                ]
            else:
                target_measures = list(score_ast.measures)
        else:
            target_measures = [None]
        if not target_measures:
            target_measures = [None]

        for out_idx, measure_data in enumerate(target_measures):
            header = guitarpro.MeasureHeader()
            header.number = out_idx + 1
            header.timeSignature.numerator = score_ast.time_signature.numerator
            header.timeSignature.denominator.value = score_ast.time_signature.denominator
            header.keySignature = gp_key

            if measure_data and measure_data.bpm and measure_data.bpm != active_bpm:
                if hasattr(header, "tempo") and header.tempo is not None:
                    header.tempo.value = int(round(measure_data.bpm))
                active_bpm = measure_data.bpm
            if fold_repeats and measure_data and getattr(measure_data, "repeat_open", False):
                header.isRepeatOpen = True
            if fold_repeats and measure_data and int(getattr(measure_data, "repeat_close", 0) or 0) > 0:
                header.repeatClose = int(measure_data.repeat_close)

            song.measureHeaders.append(header)
            measure = guitarpro.Measure(track, header)

            if measure_data and measure_data.notes:
                v1_notes = [n for n in measure_data.notes if int(getattr(n, "voice", 1) or 1) == 1]
                v2_notes = [n for n in measure_data.notes if int(getattr(n, "voice", 1) or 1) == 2]
                if v1_notes:
                    ScoreBuilder._populate_gp_voice(measure.voices[0], v1_notes, beats_per_measure)
                else:
                    rest_beat = guitarpro.Beat(measure.voices[0])
                    rest_beat.status = guitarpro.BeatStatus.rest
                    rest_beat.duration = duration_beats_to_gp_duration(beats_per_measure)
                    measure.voices[0].beats.append(rest_beat)

                if v2_notes and len(measure.voices) > 1:
                    ScoreBuilder._populate_gp_voice(measure.voices[1], v2_notes, beats_per_measure)
            else:
                rest_beat = guitarpro.Beat(measure.voices[0])
                rest_beat.status = guitarpro.BeatStatus.rest
                rest_beat.duration = duration_beats_to_gp_duration(beats_per_measure)
                measure.voices[0].beats.append(rest_beat)

            track.measures.append(measure)

        os.makedirs(os.path.dirname(os.path.abspath(output_filepath)), exist_ok=True)
        guitarpro.write(song, output_filepath)
        return output_filepath

    @staticmethod
    def export_json(score_ast: ScoreAST, output_filepath: str, alpha_tex: Optional[str] = None) -> str:
        """Exports ScoreAST as JSON with full millisecond note events, beat_times_sec, and AlphaTex."""
        os.makedirs(os.path.dirname(os.path.abspath(output_filepath)), exist_ok=True)
        data = score_ast.model_dump()
        if alpha_tex:
            data["alphaTex"] = alpha_tex
        all_notes = []
        for m in score_ast.measures:
            for n in m.notes:
                note_dict = _asdict(n)
                for k, v in note_dict.items():
                    if hasattr(v, "value"):
                        note_dict[k] = v.value
                note_dict["raw_start_time_sec"] = round(float(getattr(n, "raw_start_time_sec", 0.0)), 4)
                note_dict["raw_duration_sec"] = round(float(getattr(n, "raw_duration_sec", 0.0)), 4)
                all_notes.append(note_dict)
        data["notes"] = all_notes
        data["bpm"] = score_ast.tempo_bpm
        data["beat_times_sec"] = list(score_ast.beat_times_sec)
        data["downbeat_times_sec"] = list(score_ast.downbeat_times_sec)
        with open(output_filepath, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, default=str)
        return output_filepath

    @staticmethod
    def export_musicxml(score_ast: ScoreAST, output_filepath: str, fold_repeats: bool = True) -> str:
        """Exports ScoreAST to MusicXML (.musicxml) with 2-voice, tie, tuplet, repeat, and TAB technical tags."""
        return _export_musicxml(score_ast, output_filepath, fold_repeats=fold_repeats)
