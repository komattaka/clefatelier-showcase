"""
Piano Score Serializers: 2-Stave Grand Staff AlphaTex, MusicXML 3.1, and Standard MIDI w/ CC64 (AR-6).

Completely decoupled from Guitar TAB exporters so classical/acoustic guitar outputs remain bit-for-bit intact.
"""

from __future__ import annotations

from dataclasses import replace as _dc_replace
import math as _math
import os
from typing import Dict, List, Optional, Tuple
from xml.sax.saxutils import escape as xml_escape

import pretty_midi

from .models import FingeredNote, Measure, NOTE_NAMES, ScoreAST, TimeSignature, TuningConfig
from .musicxml_exporter import (
    DIVISIONS_PER_QUARTER,
    _ALTER_VALS,
    _KEY_TO_FIFTHS,
    _STEP_NAMES,
    _divs_to_note_type,
)
from .tempo_tracker import beat_to_sec_from_map, stabilize_notated_measure_bpms

_KEY_TO_ALPHATEX = {
    "C Major": "C", "A Minor": "Am",
    "G Major": "G", "E Minor": "Em",
    "D Major": "D", "B Minor": "Bm",
    "A Major": "A", "F# Minor": "F#m",
    "E Major": "E", "C# Minor": "C#m",
    "B Major": "B", "G# Minor": "G#m",
    "F# Major": "F#", "D# Minor": "D#m",
    "C# Major": "C#", "A# Minor": "A#m",
    "F Major": "F", "D Minor": "Dm",
    "Bb Major": "Bb", "G Minor": "Gm",
    "Eb Major": "Eb", "C Minor": "Cm",
    "Ab Major": "Ab", "F Minor": "Fm",
    "Db Major": "Db", "Bb Minor": "Bbm",
    "Gb Major": "Gb", "Eb Minor": "Ebm",
    "Cb Major": "Cb", "Ab Minor": "Abm",
}


def _midi_to_alphatex_pitch(midi: int) -> str:
    safe = max(0, min(127, int(midi)))
    name = NOTE_NAMES[safe % 12]
    octave = (safe // 12) - 1
    return f"{name}{octave}"


def _dur_beats_to_alphatex(dur_beats: float, is_triplet: bool = False) -> Tuple[str, str, bool]:
    """Return `(base_dur, effect_suffix, is_triplet)` compatible with @coderline/alphatab pitch syntax."""
    if is_triplet or (0.29 <= dur_beats <= 0.37):
        return ("8", "{tu 3}", True)
    if 0.62 <= dur_beats <= 0.71:
        return ("4", "{tu 3}", True)
    if 0.14 <= dur_beats <= 0.19:
        return ("16", "{tu 3}", True)
    if dur_beats >= 3.5:
        return ("1", "", False)
    if abs(dur_beats - 3.0) < 0.15:
        return ("2", "{d}", False)
    if dur_beats >= 1.75:
        return ("2", "", False)
    if abs(dur_beats - 1.5) < 0.12:
        return ("4", "{d}", False)
    if dur_beats >= 0.85:
        return ("4", "", False)
    if abs(dur_beats - 0.75) < 0.08:
        return ("8", "{d}", False)
    if dur_beats >= 0.42:
        return ("8", "", False)
    if abs(dur_beats - 0.375) < 0.04:
        return ("16", "{d}", False)
    if dur_beats >= 0.21:
        return ("16", "", False)
    return ("32", "", False)


def _quantized_beats_for_dur_token(base_dur: str, effect: str) -> float:
    base_map = {"1": 4.0, "2": 2.0, "4": 1.0, "8": 0.5, "16": 0.25, "32": 0.125}
    q = base_map.get(base_dur, 0.5)
    if "{d}" in effect:
        q *= 1.5
    if "{tu 3}" in effect:
        q *= 2.0 / 3.0
    return q


def _append_pitch_rests(tokens: List[str], gap_beats: float) -> float:
    rem = float(gap_beats)
    added = 0.0
    for val, tok in ((4.0, "r.1"), (3.0, "r.2{d}"), (2.0, "r.2"), (1.5, "r.4{d}"), (1.0, "r.4"), (0.75, "r.8{d}"), (0.5, "r.8"), (0.25, "r.16"), (0.125, "r.32")):
        while rem >= val - 0.04:
            tokens.append(tok)
            rem -= val
            added += val
    return added


def _format_empty_pitch_bar(num: int, den: int) -> str:
    if num == 6 and den == 8:
        return "r.2{d}"
    if num == 3 and den == 4:
        return "r.2{d}"
    if num == 2 and den == 4:
        return "r.2"
    if num == 5 and den == 4:
        return "r.1 r.4"
    return "r.1"


def _emit_piano_staff_bars(
    measures: List[Measure],
    staff_num: int,
    default_clef: str,
    ks_tok: str,
    num: int,
    den: int,
    empty_bar: str,
    beats_per_measure: float,
    initial_bpm: Optional[int] = None,
) -> str:
    """Serialize one piano staff (`staff=1` Treble or `staff=2` Bass) into valid AlphaTex bars."""
    bar_lines: List[str] = []
    current_clef = default_clef
    active_bpm = int(initial_bpm) if initial_bpm is not None else None

    for idx, m in enumerate(measures):
        prefix_cmds: List[str] = []
        if idx == 0:
            prefix_cmds.append(f"\\ks {ks_tok} \\clef {default_clef} \\ts {num} {den}")
        else:
            desired_clef = (getattr(m, "staff_clefs", None) or {}).get(staff_num, default_clef)
            if desired_clef != current_clef:
                prefix_cmds.append(f"\\clef {desired_clef}")
                current_clef = desired_clef
            if staff_num == 1 and active_bpm is not None and getattr(m, "bpm", None):
                bar_bpm_int = max(20, int(round(float(m.bpm))))
                if bar_bpm_int != active_bpm:
                    prefix_cmds.append(f"\\tempo {bar_bpm_int}")
                    active_bpm = bar_bpm_int

        staff_notes = [
            n
            for n in (m.notes or [])
            if int(getattr(n, "staff", getattr(n, "voice", 1)) or 1) == staff_num
            and not getattr(n, "is_rest", False)
        ]

        if not staff_notes:
            bar_body = empty_bar
            bar_str = f"{' '.join(prefix_cmds)} {bar_body}" if prefix_cmds else bar_body
            bar_lines.append(bar_str)
            continue

        groups: Dict[float, List[FingeredNote]] = {}
        for n in staff_notes:
            groups.setdefault(round(float(n.beat_position), 3), []).append(n)

        sorted_beats = sorted(groups.keys())
        tokens: List[str] = []
        cursor = 0.0

        for b_idx, b_pos in enumerate(sorted_beats):
            if b_pos > cursor + 0.04:
                cursor += _append_pitch_rests(tokens, b_pos - cursor)

            grp = sorted(groups[b_pos], key=lambda x: x.pitch_midi)
            # Deduplicate identical pitch in same slice
            dedup: Dict[int, FingeredNote] = {}
            for gn in grp:
                dedup[int(gn.pitch_midi)] = gn
            grp = [dedup[p] for p in sorted(dedup.keys())]

            next_beat = sorted_beats[b_idx + 1] if (b_idx + 1) < len(sorted_beats) else beats_per_measure
            max_step = max(0.125, min(float(next_beat - b_pos), float(beats_per_measure - cursor)))
            raw_dur = float(grp[0].duration_beats or 0.5)
            eff_dur = max(0.125, min(raw_dur, max_step))

            base_d, eff, is_trip = _dur_beats_to_alphatex(
                eff_dur, is_triplet=bool(getattr(grp[0], "is_triplet", False))
            )
            q_advance = _quantized_beats_for_dur_token(base_d, eff)
            if cursor + q_advance > beats_per_measure + 0.05:
                avail = max(0.125, beats_per_measure - cursor)
                base_d, eff, is_trip = _dur_beats_to_alphatex(avail, is_triplet=False)
                q_advance = _quantized_beats_for_dur_token(base_d, eff)

            # Build note tokens with verified AlphaTex pitch-mode tie syntax (`Pitch{t}`)
            note_parts: List[str] = []
            for gn in grp:
                p_name = _midi_to_alphatex_pitch(gn.pitch_midi)
                if getattr(gn, "tie_stop", False):
                    note_parts.append(f"{p_name}{{t}}")
                else:
                    note_parts.append(p_name)

            if len(note_parts) == 1:
                tok = f"{note_parts[0]}.{base_d}{eff}"
            else:
                tok = f"({' '.join(note_parts)}).{base_d}{eff}"
            tokens.append(tok)
            cursor += q_advance

        if beats_per_measure - cursor > 0.08:
            _append_pitch_rests(tokens, beats_per_measure - cursor)

        bar_body = " ".join(tokens) if tokens else empty_bar
        bar_str = f"{' '.join(prefix_cmds)} {bar_body}" if prefix_cmds else bar_body
        bar_lines.append(bar_str)

    return " |\n    ".join(bar_lines) + " |"


def generate_piano_alphatex(score_ast: ScoreAST, *, fold_repeats: bool = True) -> str:
    """Serialize a 2-stave Piano `ScoreAST` into verified `@coderline/alphatab` Grand Staff AlphaTex."""
    _ = fold_repeats
    clean_title = str(score_ast.title or "Transcribed Piano Score").replace('"', "").replace("\n", " ")
    bpm_int = max(20, int(round(float(score_ast.tempo_bpm or 120.0))))
    ts_num = int(score_ast.time_signature.numerator)
    ts_den = int(score_ast.time_signature.denominator)
    beats_per_m = score_ast.time_signature.quarter_beats_per_measure
    ks_tok = _KEY_TO_ALPHATEX.get(str(getattr(score_ast, "key_signature", "C Major")), "C")
    empty_bar = _format_empty_pitch_bar(ts_num, ts_den)

    measures = list(score_ast.measures or [Measure(index=0, time_signature=score_ast.time_signature)])
    rh_bars = _emit_piano_staff_bars(measures, 1, "G2", ks_tok, ts_num, ts_den, empty_bar, beats_per_m, initial_bpm=bpm_int)
    lh_bars = _emit_piano_staff_bars(measures, 2, "F4", ks_tok, ts_num, ts_den, empty_bar, beats_per_m)

    lines = [
        f'\\title "{clean_title}"',
        f"\\tempo {bpm_int}",
        '\\track "Piano"',
        "  \\instrument acousticgrandpiano",
        "  \\staff{score}",
        f"    {rh_bars}",
        "  \\staff{score}",
        f"    {lh_bars}",
    ]
    return "\n".join(lines) + "\n"


def _emit_piano_musicxml_staff(
    lines: List[str],
    staff_notes: List[FingeredNote],
    staff_num: int,
    measure_divs: int,
    divisions: int,
) -> None:
    """Emit notes and rests for a single piano staff (`<staff>1|2</staff>`, `<voice>1|2</voice>`)."""
    voice_num = staff_num
    groups: Dict[int, List[FingeredNote]] = {}
    for n in staff_notes:
        start_divs = max(0, min(measure_divs - 1, int(round(float(n.beat_position) * divisions))))
        groups.setdefault(start_divs, []).append(n)

    cursor_divs = 0
    for start_divs in sorted(groups.keys()):
        if start_divs > cursor_divs:
            gap_divs = start_divs - cursor_divs
            r_type, r_dot, _ = _divs_to_note_type(gap_divs, divisions)
            lines.extend(
                [
                    "      <note>",
                    "        <rest/>",
                    f"        <duration>{gap_divs}</duration>",
                    f"        <voice>{voice_num}</voice>",
                    f"        <type>{r_type}</type>",
                ]
            )
            if r_dot:
                lines.append("        <dot/>")
            lines.extend([f"        <staff>{staff_num}</staff>", "      </note>"])
            cursor_divs = start_divs

        chord_group = sorted(groups[start_divs], key=lambda x: x.pitch_midi)
        max_advance = 1
        for idx_c, n in enumerate(chord_group):
            midi = int(n.pitch_midi)
            octave = (midi // 12) - 1
            pc = midi % 12
            step = _STEP_NAMES[pc]
            alter = _ALTER_VALS[pc]
            raw_divs = max(1, int(round(float(n.duration_beats) * divisions)))
            dur_divs = min(raw_divs, max(1, measure_divs - start_divs))
            if idx_c == 0:
                max_advance = dur_divs

            n_type, is_dot, is_trip = _divs_to_note_type(dur_divs, divisions)
            tie_start = bool(getattr(n, "tie_start", False))
            tie_stop = bool(getattr(n, "tie_stop", False))

            lines.append("      <note>")
            if idx_c > 0:
                lines.append("        <chord/>")
            lines.extend(
                [
                    "        <pitch>",
                    f"          <step>{step}</step>",
                ]
            )
            if alter != 0:
                lines.append(f"          <alter>{alter}</alter>")
            lines.extend(
                [
                    f"          <octave>{octave}</octave>",
                    "        </pitch>",
                    f"        <duration>{dur_divs}</duration>",
                ]
            )
            if tie_stop:
                lines.append('        <tie type="stop"/>')
            if tie_start:
                lines.append('        <tie type="start"/>')
            lines.extend(
                [
                    f"        <voice>{voice_num}</voice>",
                    f"        <type>{n_type}</type>",
                ]
            )
            if is_dot and not is_trip:
                lines.append("        <dot/>")
            if is_trip or bool(getattr(n, "is_triplet", False)):
                lines.extend(
                    [
                        "        <time-modification>",
                        "          <actual-notes>3</actual-notes>",
                        "          <normal-notes>2</normal-notes>",
                        "        </time-modification>",
                    ]
                )
            lines.append(f"        <staff>{staff_num}</staff>")
            if tie_start or tie_stop:
                lines.append("        <notations>")
                if tie_stop:
                    lines.append('          <tied type="stop"/>')
                if tie_start:
                    lines.append('          <tied type="start"/>')
                lines.append("        </notations>")
            lines.append("      </note>")

        cursor_divs = max(cursor_divs, start_divs + max_advance)

    if cursor_divs < measure_divs:
        rem_divs = measure_divs - cursor_divs
        r_type, r_dot, _ = _divs_to_note_type(rem_divs, divisions)
        lines.extend(
            [
                "      <note>",
                "        <rest/>",
                f"        <duration>{rem_divs}</duration>",
                f"        <voice>{voice_num}</voice>",
                f"        <type>{r_type}</type>",
            ]
        )
        if r_dot:
            lines.append("        <dot/>")
        lines.extend([f"        <staff>{staff_num}</staff>", "      </note>"])


def export_piano_musicxml_str(score_ast: ScoreAST, fold_repeats: bool = True) -> str:
    """Serialize a Piano `ScoreAST` into MusicXML 3.1 2-stave Grand Staff (`<staves>2</staves>`)."""
    _ = fold_repeats
    divisions = DIVISIONS_PER_QUARTER
    title_xml = xml_escape(score_ast.title or "Transcribed Piano Score")
    lines: List[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
        '<score-partwise version="3.1">',
        f"  <work><work-title>{title_xml}</work-title></work>",
        "  <part-list>",
        '    <score-part id="P1">',
        "      <part-name>Piano</part-name>",
        "    </score-part>",
        "  </part-list>",
        '  <part id="P1">',
    ]

    ts_num = int(score_ast.time_signature.numerator)
    ts_den = int(score_ast.time_signature.denominator)
    measure_divs = int(round(score_ast.time_signature.quarter_beats_per_measure * divisions))
    fifths = _KEY_TO_FIFTHS.get(str(getattr(score_ast, "key_signature", "C Major")), 0)
    measures: List[Optional[Measure]] = list(score_ast.measures) if score_ast.measures else [None]

    # Map pedal events to measures by measure start/end times
    pedals = list(getattr(score_ast, "pedal_events", None) or [])
    prev_clefs: Dict[int, str] = {1: "G2", 2: "F4"}

    active_bpm = max(20, int(round(float(score_ast.tempo_bpm or 120.0))))
    for m_idx, m_data in enumerate(measures):
        lines.append(f'    <measure number="{m_idx + 1}">')
        cur_clefs = dict(getattr(m_data, "staff_clefs", None) or {1: "G2", 2: "F4"})
        c1 = cur_clefs.get(1, "G2")
        c2 = cur_clefs.get(2, "F4")
        if m_idx == 0:
            lines.extend(
                [
                    "      <attributes>",
                    f"        <divisions>{divisions}</divisions>",
                    f"        <key><fifths>{fifths}</fifths></key>",
                    f"        <time><beats>{ts_num}</beats><beat-type>{ts_den}</beat-type></time>",
                    "        <staves>2</staves>",
                    f'        <clef number="1"><sign>{"F" if c1 == "F4" else "G"}</sign><line>{"4" if c1 == "F4" else "2"}</line></clef>',
                    f'        <clef number="2"><sign>{"G" if c2 == "G2" else "F"}</sign><line>{"2" if c2 == "G2" else "4"}</line></clef>',
                    "      </attributes>",
                    f'      <direction placement="above"><sound tempo="{active_bpm}"/></direction>',
                ]
            )
            prev_clefs = {1: c1, 2: c2}
        elif c1 != prev_clefs[1] or c2 != prev_clefs[2]:
            lines.append("      <attributes>")
            if c1 != prev_clefs[1]:
                lines.append(f'        <clef number="1"><sign>{"F" if c1 == "F4" else "G"}</sign><line>{"4" if c1 == "F4" else "2"}</line></clef>')
            if c2 != prev_clefs[2]:
                lines.append(f'        <clef number="2"><sign>{"G" if c2 == "G2" else "F"}</sign><line>{"2" if c2 == "G2" else "4"}</line></clef>')
            lines.append("      </attributes>")
            prev_clefs = {1: c1, 2: c2}

        if m_idx > 0 and m_data is not None and getattr(m_data, "bpm", None):
            bar_bpm_int = max(20, int(round(float(m_data.bpm))))
            if bar_bpm_int != active_bpm:
                lines.append(f'      <direction placement="above"><sound tempo="{bar_bpm_int}"/></direction>')
                active_bpm = bar_bpm_int

        if m_data is not None and pedals:
            m_start_s = float(m_data.start_time_ms) / 1000.0
            m_end_s = m_start_s + float(m_data.duration_ms) / 1000.0
            has_ped_start = any(m_start_s <= float(p["onset"]) < m_end_s for p in pedals)
            has_ped_stop = any(m_start_s < float(p["offset"]) <= m_end_s for p in pedals)
            if has_ped_start:
                lines.extend(
                    [
                        '      <direction placement="below">',
                        '        <direction-type><pedal type="start" line="yes"/></direction-type>',
                        "      </direction>",
                    ]
                )
            if has_ped_stop:
                lines.extend(
                    [
                        '      <direction placement="below">',
                        '        <direction-type><pedal type="stop" line="yes"/></direction-type>',
                        "      </direction>",
                    ]
                )

        all_notes = list(m_data.notes) if (m_data and m_data.notes) else []
        s1_notes = [n for n in all_notes if int(getattr(n, "staff", getattr(n, "voice", 1)) or 1) == 1]
        s2_notes = [n for n in all_notes if int(getattr(n, "staff", getattr(n, "voice", 1)) or 1) == 2]

        _emit_piano_musicxml_staff(lines, s1_notes, 1, measure_divs, divisions)
        lines.extend(
            [
                "      <backup>",
                f"        <duration>{measure_divs}</duration>",
                "      </backup>",
            ]
        )
        _emit_piano_musicxml_staff(lines, s2_notes, 2, measure_divs, divisions)
        lines.append("    </measure>")

    lines.extend(["  </part>", "</score-partwise>"])
    return "\n".join(lines) + "\n"


def export_piano_midi(score_ast: ScoreAST, output_filepath: str) -> str:
    """Export a Piano `ScoreAST` to a Standard MIDI File (`.mid`) with CC64 damper pedal."""
    os.makedirs(os.path.dirname(os.path.abspath(output_filepath)), exist_ok=True)
    bpm = max(20.0, float(score_ast.tempo_bpm or 120.0))
    pm = pretty_midi.PrettyMIDI(initial_tempo=bpm)
    piano_inst = pretty_midi.Instrument(program=0, is_drum=False, name="Acoustic Grand Piano")

    beats_per_m = score_ast.time_signature.quarter_beats_per_measure
    beat_map = [float(x) for x in (score_ast.beat_times_sec or [])]
    unit = max(1e-3, float(getattr(score_ast, "beat_unit_quarters", 1.0) or 1.0))

    # Merge tied cross-barline segments cleanly when writing MIDI notes
    open_ties: Dict[Tuple[int, int], pretty_midi.Note] = {}
    for m in sorted(score_ast.measures or [], key=lambda x: x.index):
        for n in sorted(m.notes or [], key=lambda x: (x.beat_position, x.staff, x.pitch_midi)):
            if getattr(n, "is_rest", False):
                continue
            pitch = max(21, min(108, int(n.pitch_midi)))
            staff_num = int(getattr(n, "staff", getattr(n, "voice", 1)) or 1)
            tie_stop = bool(getattr(n, "tie_stop", False))
            tie_start = bool(getattr(n, "tie_start", False))

            if float(getattr(n, "raw_start_time_sec", 0.0)) >= 0.0 and float(getattr(n, "raw_duration_sec", 0.0)) > 0.0 and not tie_stop:
                t_on = float(n.raw_start_time_sec)
                t_off = max(t_on + 0.03, t_on + float(n.raw_duration_sec))
                vel = max(1, min(127, int(round(float(n.velocity or 0.75) * 127.0))))
                note_obj = pretty_midi.Note(velocity=vel, pitch=pitch, start=t_on, end=t_off)
                piano_inst.notes.append(note_obj)
                if tie_start:
                    open_ties[(staff_num, pitch)] = note_obj
                continue

            g_on = float(m.index) * beats_per_m + float(n.beat_position)
            g_off = g_on + max(1.0 / 48.0, float(n.duration_beats or 0.5))
            t_on = beat_to_sec_from_map(g_on / unit, beat_map, fallback_bpm=bpm / unit)
            t_off = max(t_on + 0.03, beat_to_sec_from_map(g_off / unit, beat_map, fallback_bpm=bpm / unit))

            key = (staff_num, pitch)
            if tie_stop and key in open_ties:
                prev_note = open_ties[key]
                prev_note.end = max(prev_note.end, t_off)
                if not tie_start:
                    del open_ties[key]
            else:
                vel = max(1, min(127, int(round(float(n.velocity or 0.75) * 127.0))))
                note_obj = pretty_midi.Note(velocity=vel, pitch=pitch, start=t_on, end=t_off)
                piano_inst.notes.append(note_obj)
                if tie_start:
                    open_ties[key] = note_obj

    for ped in (getattr(score_ast, "pedal_events", None) or []):
        p_on = max(0.0, float(ped.get("onset", 0.0)))
        p_off = max(p_on + 0.02, float(ped.get("offset", p_on + 0.1)))
        piano_inst.control_changes.append(pretty_midi.ControlChange(number=64, value=127, time=p_on))
        piano_inst.control_changes.append(pretty_midi.ControlChange(number=64, value=0, time=p_off))

    piano_inst.notes.sort(key=lambda x: (x.start, x.pitch))
    piano_inst.control_changes.sort(key=lambda x: x.time)
    pm.instruments.append(piano_inst)
    pm.write(output_filepath)
    return output_filepath


def build_piano_score_ast(
    *,
    fingered_notes: List[FingeredNote],
    title: str = "Transcribed Piano Score",
    bpm: float = 120.0,
    time_signature: Optional[TimeSignature] = None,
    key_signature: str = "C Major",
    beat_times_sec: Optional[List[float]] = None,
    downbeat_times_sec: Optional[List[float]] = None,
    beat_unit_quarters: float = 1.0,
    pedal_events: Optional[List[Dict[str, float]]] = None,
    clef_map: Optional[Dict[int, Dict[int, str]]] = None,
) -> ScoreAST:
    """
    Build a high-resolution (1/48-beat) 2-staff Grand Staff `ScoreAST` for AR-6 Piano.
    Preserves exact acoustic durations (`rem_beats >= 1/48`) and allows up to 6 simultaneous notes per hand
    without mutating the Guitar `ScoreBuilder`.
    """
    ts = time_signature or TimeSignature(numerator=4, denominator=4)
    tun = TuningConfig(name="Piano 88-Key", string_midi_notes=[64, 59, 55, 50, 45, 40], capo=0)
    b_map = list(beat_times_sec) if beat_times_sec else []
    db_map = list(downbeat_times_sec) if downbeat_times_sec else []
    tracked_unit = max(1e-3, float(beat_unit_quarters or 1.0))
    quarter_bpm = round(float(bpm) * tracked_unit, 1)
    c_map = clef_map or {}
    pedals = list(pedal_events or [])

    if not fingered_notes:
        return ScoreAST(
            title=title,
            tempo_bpm=quarter_bpm,
            time_signature=ts,
            tuning=tun,
            key_signature=key_signature,
            instrument="piano",
            measures=[],
            beat_times_sec=b_map,
            downbeat_times_sec=db_map,
            beat_unit_quarters=tracked_unit,
            pedal_events=pedals,
        )

    beats_per_m = ts.quarter_beats_per_measure
    measures_dict: Dict[int, List[FingeredNote]] = {}

    for n in fingered_notes:
        n.raw_start_time_sec = round(float(getattr(n, "raw_start_time_sec", 0.0)), 4)
        n.raw_duration_sec = round(float(getattr(n, "raw_duration_sec", 0.0)), 4)
        staff_val = int(getattr(n, "staff", getattr(n, "voice", 1)) or 1)
        voice_val = 1 if staff_val == 1 else 2
        cur_m = int(n.measure_index)
        cur_b = float(n.beat_position)
        rem_beats = max(1.0 / 48.0, float(n.duration_beats))
        incoming_tie_stop = bool(getattr(n, "tie_stop", False))
        explicit_tie_start = bool(getattr(n, "tie_start", False))

        global_start_b = cur_m * beats_per_m + cur_b
        global_end_b = global_start_b + rem_beats
        t_on_sec = beat_to_sec_from_map(global_start_b / tracked_unit, b_map, fallback_bpm=bpm)
        t_off_sec = beat_to_sec_from_map(global_end_b / tracked_unit, b_map, fallback_bpm=bpm)
        if n.start_time_ms == 0.0 or b_map:
            n.start_time_ms = round(t_on_sec * 1000.0, 2)
        if n.duration_ms == 0.0 or b_map:
            n.duration_ms = round(max(10.0, (t_off_sec - t_on_sec) * 1000.0), 2)

        first_seg = True
        while rem_beats > 1e-4:
            avail_in_m = round(beats_per_m - cur_b, 4)
            if avail_in_m <= 1e-3:
                cur_m += 1
                cur_b = 0.0
                avail_in_m = beats_per_m

            if rem_beats > avail_in_m + 0.015:
                seg_dur = avail_in_m
                seg_tie_start = True
            else:
                seg_dur = min(rem_beats, avail_in_m)
                seg_tie_start = explicit_tie_start if (rem_beats <= avail_in_m + 0.015 and first_seg) else False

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
                staff=staff_val,
                tie_start=seg_tie_start,
                tie_stop=seg_tie_stop,
            )
            measures_dict.setdefault(cur_m, []).append(seg_note)

            rem_beats = round(rem_beats - seg_dur, 4)
            cur_m += 1
            cur_b = 0.0
            first_seg = False
            if rem_beats <= 0.015:
                break

    max_measure = max(measures_dict.keys()) if measures_dict else 0
    for i in range(max_measure + 1):
        measures_dict.setdefault(i, [])

    measure_objects: List[Measure] = []
    for m_idx in sorted(measures_dict.keys()):
        staff_beat_groups: Dict[Tuple[int, float], List[FingeredNote]] = {}
        for n in measures_dict[m_idx]:
            s_idx = int(getattr(n, "staff", getattr(n, "voice", 1)) or 1)
            staff_beat_groups.setdefault((s_idx, round(n.beat_position, 4)), []).append(n)

        clamped_notes: List[FingeredNote] = []
        for (_, _), group in sorted(staff_beat_groups.items()):
            by_pitch: Dict[int, FingeredNote] = {}
            for gn in group:
                pm = int(gn.pitch_midi)
                if pm not in by_pitch or float(gn.velocity) > float(by_pitch[pm].velocity):
                    by_pitch[pm] = gn
            u_group = list(by_pitch.values())
            if len(u_group) > 6:
                u_group.sort(key=lambda x: x.velocity, reverse=True)
                u_group = u_group[:6]
            clamped_notes.extend(u_group)

        notes = sorted(clamped_notes, key=lambda x: (x.beat_position, x.staff, x.pitch_midi))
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
                repeat_open=False,
                repeat_close=0,
                is_folded_repeat=False,
                canonical_measure_index=m_idx,
                staff_clefs=c_map.get(m_idx, {1: "G2", 2: "F4"}),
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
        key_signature=key_signature,
        instrument="piano",
        measures=measure_objects,
        beat_times_sec=b_map,
        downbeat_times_sec=db_map,
        beat_unit_quarters=tracked_unit,
        pedal_events=pedals,
    )
    from .chord_stroke_detector import ChordSymbolDetector

    ast = ChordSymbolDetector.annotate_score_ast(ast)
    return ast
