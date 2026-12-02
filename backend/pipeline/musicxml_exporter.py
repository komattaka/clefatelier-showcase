"""
2-Voice Polyphonic Guitar MusicXML Exporter & Round-Trip Parser (AR4-3)

Supports:
- 2-voice polyphonic guitar notation (`<voice>1</voice>` upper melody/arpeggio with `<stem>up</stem>`,
  `<backup>`, and `<voice>2</voice>` lower sustained bass with `<stem>down</stem>`).
- Cross-barline and intra-measure ties (`<tie type="start|stop"/>` and `<notations><tied type="start|stop"/></notations>`).
- Triplet / tuplet rhythmic notation (`<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>`).
- 6-string guitar TAB technical annotations (`<technical><string>...</string><fret>...</fret></technical>`).
- Lossless round-trip parser `parse_musicxml_to_notes(xml_source)` reconstructing all sounding notes
  (with tied chains merged back into full durations).
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape as xml_escape

from .models import FingeredNote, Measure, ScoreAST

DIVISIONS_PER_QUARTER = 24  # LCM(8, 3) -> exact integers for 32nd notes (3) and 16th/8th triplets (4, 8, 16)

_STEP_NAMES = ["C", "C", "D", "D", "E", "F", "F", "G", "G", "A", "A", "B"]
_ALTER_VALS = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0]
_STEP_TO_PC = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
_KEY_TO_FIFTHS = {
    "Cb Major": -7, "Ab Minor": -7,
    "Gb Major": -6, "Eb Minor": -6,
    "Db Major": -5, "Bb Minor": -5,
    "Ab Major": -4, "F Minor": -4,
    "Eb Major": -3, "C Minor": -3,
    "Bb Major": -2, "G Minor": -2,
    "F Major": -1, "D Minor": -1,
    "C Major": 0, "A Minor": 0,
    "G Major": 1, "E Minor": 1,
    "D Major": 2, "B Minor": 2,
    "A Major": 3, "F# Minor": 3,
    "E Major": 4, "C# Minor": 4,
    "B Major": 5, "G# Minor": 5,
    "F# Major": 6, "D# Minor": 6,
    "C# Major": 7, "A# Minor": 7,
}


def _divs_to_note_type(dur_divs: int, divisions: int = DIVISIONS_PER_QUARTER) -> Tuple[str, bool, bool]:
    """Return (musicxml_type_str, is_dotted, is_triplet) for a given duration in divisions."""
    beats = float(dur_divs) / float(divisions)
    # Check triplet durations: 1/6 (4 divs), 1/3 (8 divs), 2/3 (16 divs), 4/3 (32 divs)
    if dur_divs in (4, 8, 16, 32):
        if dur_divs == 4:
            return ("16th", False, True)
        if dur_divs == 8:
            return ("eighth", False, True)
        if dur_divs == 16:
            return ("quarter", False, True)
        return ("half", False, True)

    if beats >= 3.5:
        return ("whole", False, False)
    if abs(beats - 3.0) < 0.05:
        return ("half", True, False)
    if beats >= 1.8:
        return ("half", False, False)
    if abs(beats - 1.5) < 0.05:
        return ("quarter", True, False)
    if beats >= 0.9:
        return ("quarter", False, False)
    if abs(beats - 0.75) < 0.05:
        return ("eighth", True, False)
    if beats >= 0.45:
        return ("eighth", False, False)
    if abs(beats - 0.375) < 0.03:
        return ("16th", True, False)
    if beats >= 0.22:
        return ("16th", False, False)
    return ("32nd", False, False)


def _emit_voice_notes(
    lines: List[str],
    voice_notes: List[FingeredNote],
    voice_num: int,
    measure_divs: int,
    divisions: int,
    has_two_voices: bool,
) -> None:
    """Emit all notes and rests for a single voice within a measure."""
    groups: Dict[int, List[FingeredNote]] = {}
    for n in voice_notes:
        start_divs = max(0, min(measure_divs - 1, int(round(float(n.beat_position) * divisions))))
        groups.setdefault(start_divs, []).append(n)

    cursor_divs = 0
    stem_dir = "up" if voice_num == 1 else "down"
    sorted_starts = sorted(groups.keys())

    # Precompute triplet group membership per chord slice so <tuplet type="start|stop"/> pairs cleanly
    slice_is_triplet: List[bool] = []
    for s_divs in sorted_starts:
        cg = groups[s_divs]
        n0 = cg[0]
        raw_d0 = max(1, int(round(float(n0.duration_beats) * divisions)))
        dur_d0 = min(raw_d0, max(1, measure_divs - s_divs))
        _, _, inferred_t = _divs_to_note_type(dur_d0, divisions)
        slice_is_triplet.append(bool(getattr(n0, "is_triplet", False)) or inferred_t)

    tuplet_pos_by_idx: List[Optional[str]] = [None] * len(sorted_starts)
    idx_s = 0
    while idx_s < len(sorted_starts):
        if not slice_is_triplet[idx_s]:
            idx_s += 1
            continue
        run_end = idx_s
        while (
            run_end + 1 < len(sorted_starts)
            and slice_is_triplet[run_end + 1]
            and (run_end - idx_s + 1) < 3
            and (sorted_starts[run_end + 1] - sorted_starts[run_end]) <= divisions
        ):
            run_end += 1
        if run_end > idx_s:
            tuplet_pos_by_idx[idx_s] = "start"
            tuplet_pos_by_idx[run_end] = "stop"
        else:
            tuplet_pos_by_idx[idx_s] = "single"
        idx_s = run_end + 1

    for group_idx, start_divs in enumerate(sorted_starts):
        if start_divs > cursor_divs:
            gap_divs = start_divs - cursor_divs
            r_type, r_dot, _ = _divs_to_note_type(gap_divs, divisions)
            lines.append("      <note>")
            lines.append("        <rest/>")
            lines.append(f"        <duration>{gap_divs}</duration>")
            lines.append(f"        <voice>{voice_num}</voice>")
            lines.append(f"        <type>{r_type}</type>")
            if r_dot:
                lines.append("        <dot/>")
            lines.append("      </note>")
            cursor_divs = start_divs

        chord_group = sorted(groups[start_divs], key=lambda x: (x.string_index, -x.pitch_midi))
        max_advance_divs = 1
        tuplet_marker = tuplet_pos_by_idx[group_idx]

        if voice_num == 1:
            chord_sym = next((getattr(cn, "chord_symbol", None) for cn in chord_group if getattr(cn, "chord_symbol", None)), None)
            if chord_sym:
                from .chord_stroke_detector import ChordSymbolDetector

                r_step, r_alter, kind_str, bass_info = ChordSymbolDetector.parse_chord_for_musicxml(chord_sym)
                lines.append("      <harmony>")
                lines.append("        <root>")
                lines.append(f"          <root-step>{r_step}</root-step>")
                if r_alter != 0:
                    lines.append(f"          <root-alter>{r_alter}</root-alter>")
                lines.append("        </root>")
                lines.append(f'        <kind text="{xml_escape(chord_sym)}">{kind_str}</kind>')
                if bass_info is not None:
                    b_step, b_alter = bass_info
                    lines.append("        <bass>")
                    lines.append(f"          <bass-step>{b_step}</bass-step>")
                    if b_alter != 0:
                        lines.append(f"          <bass-alter>{b_alter}</bass-alter>")
                    lines.append("        </bass>")
                lines.append("      </harmony>")

        for idx_in_chord, n in enumerate(chord_group):
            midi = int(n.pitch_midi)
            octave = (midi // 12) - 1
            pc = midi % 12
            step = _STEP_NAMES[pc]
            alter = _ALTER_VALS[pc]
            raw_divs = max(1, int(round(float(n.duration_beats) * divisions)))
            dur_divs = min(raw_divs, max(1, measure_divs - start_divs))
            if idx_in_chord == 0:
                max_advance_divs = dur_divs

            n_type, is_dot, inferred_triplet = _divs_to_note_type(dur_divs, divisions)
            is_trip = bool(getattr(n, "is_triplet", False)) or inferred_triplet
            tie_start = bool(getattr(n, "tie_start", False))
            tie_stop = bool(getattr(n, "tie_stop", False))
            stroke_dir = getattr(n, "stroke_direction", None)

            lines.append("      <note>")
            if idx_in_chord > 0:
                lines.append("        <chord/>")
            lines.append("        <pitch>")
            lines.append(f"          <step>{step}</step>")
            if alter != 0:
                lines.append(f"          <alter>{alter}</alter>")
            lines.append(f"          <octave>{octave}</octave>")
            lines.append("        </pitch>")
            lines.append(f"        <duration>{dur_divs}</duration>")
            if tie_stop:
                lines.append('        <tie type="stop"/>')
            if tie_start:
                lines.append('        <tie type="start"/>')
            lines.append(f"        <voice>{voice_num}</voice>")
            lines.append(f"        <type>{n_type}</type>")
            if is_dot and not is_trip:
                lines.append("        <dot/>")
            if is_trip:
                lines.append("        <time-modification>")
                lines.append("          <actual-notes>3</actual-notes>")
                lines.append("          <normal-notes>2</normal-notes>")
                lines.append("        </time-modification>")
            if has_two_voices:
                lines.append(f"        <stem>{stem_dir}</stem>")
            lines.append("        <notations>")
            if tie_stop:
                lines.append('          <tied type="stop"/>')
            if tie_start:
                lines.append('          <tied type="start"/>')
            if stroke_dir == "arpeggio_up":
                lines.append('          <arpeggiate direction="up"/>')
            elif stroke_dir == "arpeggio_down":
                lines.append('          <arpeggiate direction="down"/>')
            if is_trip and idx_in_chord == 0:
                if tuplet_marker == "start":
                    lines.append('          <tuplet type="start" bracket="yes"/>')
                elif tuplet_marker == "stop":
                    lines.append('          <tuplet type="stop"/>')
                elif tuplet_marker == "single":
                    lines.append('          <tuplet type="start" bracket="yes"/>')
                    lines.append('          <tuplet type="stop"/>')
            lines.append("          <technical>")
            if stroke_dir == "down":
                lines.append("            <down-bow/>")
            elif stroke_dir == "up":
                lines.append("            <up-bow/>")
            if getattr(n, "is_harmonic", False):
                h_type = getattr(n, "harmonic_type", None) or "natural"
                if h_type == "artificial":
                    lines.append("            <harmonic><artificial/></harmonic>")
                else:
                    lines.append("            <harmonic><natural/></harmonic>")
            lines.append(f"            <string>{int(n.string_index)}</string>")
            lines.append(f"            <fret>{int(n.fret)}</fret>")
            lines.append("          </technical>")
            lines.append("        </notations>")
            lines.append("      </note>")

        cursor_divs = max(cursor_divs, start_divs + max_advance_divs)

    if cursor_divs < measure_divs:
        rem_divs = measure_divs - cursor_divs
        r_type, r_dot, _ = _divs_to_note_type(rem_divs, divisions)
        lines.append("      <note>")
        lines.append("        <rest/>")
        lines.append(f"        <duration>{rem_divs}</duration>")
        lines.append(f"        <voice>{voice_num}</voice>")
        lines.append(f"        <type>{r_type}</type>")
        if r_dot:
            lines.append("        <dot/>")
        lines.append("      </note>")


def export_musicxml_str(score_ast: ScoreAST, fold_repeats: bool = True) -> str:
    """Serialize ScoreAST into a MusicXML 3.1 string with 2-voice, tie, tuplet, repeat, and TAB support."""
    if str(getattr(score_ast, "instrument", "guitar")).lower().strip() == "piano":
        from .piano_score_exporter import export_piano_musicxml_str

        return export_piano_musicxml_str(score_ast, fold_repeats=fold_repeats)
    divisions = DIVISIONS_PER_QUARTER
    title_xml = xml_escape(score_ast.title or "AutoTranscribed Classical Guitar")
    lines: List[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
        '<score-partwise version="3.1">',
        f"  <work><work-title>{title_xml}</work-title></work>",
        "  <part-list>",
        '    <score-part id="P1">',
        "      <part-name>Classical Guitar</part-name>",
        "    </score-part>",
        "  </part-list>",
        '  <part id="P1">',
    ]

    ts_num = int(score_ast.time_signature.numerator)
    ts_den = int(score_ast.time_signature.denominator)
    measure_divs = int(round(score_ast.time_signature.quarter_beats_per_measure * divisions))
    fifths = _KEY_TO_FIFTHS.get(str(getattr(score_ast, "key_signature", "C Major")), 0)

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

    active_bpm = max(20, int(round(float(score_ast.tempo_bpm))))
    for out_idx, measure_data in enumerate(target_measures):
        lines.append(f'    <measure number="{out_idx + 1}">')
        if out_idx == 0:
            lines.extend(
                [
                    "      <attributes>",
                    f"        <divisions>{divisions}</divisions>",
                    f"        <key><fifths>{fifths}</fifths></key>",
                    f"        <time><beats>{ts_num}</beats><beat-type>{ts_den}</beat-type></time>",
                    "        <clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>",
                    "      </attributes>",
                    f'      <direction placement="above"><sound tempo="{active_bpm}"/></direction>',
                ]
            )
        elif measure_data and measure_data.bpm:
            bar_bpm_int = max(20, int(round(float(measure_data.bpm))))
            if bar_bpm_int != active_bpm:
                lines.append(f'      <direction placement="above"><sound tempo="{bar_bpm_int}"/></direction>')
                active_bpm = bar_bpm_int
        if fold_repeats and measure_data and getattr(measure_data, "repeat_open", False):
            lines.extend(
                [
                    '      <barline location="left">',
                    "        <bar-style>heavy-light</bar-style>",
                    '        <repeat direction="forward"/>',
                    "      </barline>",
                ]
            )

        if measure_data and measure_data.notes:
            v1_notes = [n for n in measure_data.notes if int(getattr(n, "voice", 1) or 1) == 1]
            v2_notes = [n for n in measure_data.notes if int(getattr(n, "voice", 1) or 1) == 2]
            has_two_voices = bool(v1_notes and v2_notes)

            if v1_notes:
                _emit_voice_notes(lines, v1_notes, 1, measure_divs, divisions, has_two_voices)
            else:
                lines.extend(
                    [
                        "      <note>",
                        "        <rest/>",
                        f"        <duration>{measure_divs}</duration>",
                        "        <voice>1</voice>",
                        "      </note>",
                    ]
                )

            if v2_notes:
                lines.extend(
                    [
                        "      <backup>",
                        f"        <duration>{measure_divs}</duration>",
                        "      </backup>",
                    ]
                )
                _emit_voice_notes(lines, v2_notes, 2, measure_divs, divisions, has_two_voices)
        else:
            lines.extend(
                [
                    "      <note>",
                    "        <rest/>",
                    f"        <duration>{measure_divs}</duration>",
                    "        <voice>1</voice>",
                    "      </note>",
                ]
            )
        if fold_repeats and measure_data and int(getattr(measure_data, "repeat_close", 0) or 0) > 0:
            lines.extend(
                [
                    '      <barline location="right">',
                    "        <bar-style>light-heavy</bar-style>",
                    f'        <repeat direction="backward" times="{int(measure_data.repeat_close)}"/>',
                    "      </barline>",
                ]
            )
        lines.append("    </measure>")

    lines.extend(
        [
            "  </part>",
            "</score-partwise>",
        ]
    )
    return "\n".join(lines) + "\n"


def export_musicxml(score_ast: ScoreAST, output_filepath: str, fold_repeats: bool = True) -> str:
    """Write MusicXML 3.1 representation of ScoreAST to `output_filepath`."""
    os.makedirs(os.path.dirname(os.path.abspath(output_filepath)), exist_ok=True)
    xml_content = export_musicxml_str(score_ast, fold_repeats=fold_repeats)
    with open(output_filepath, "w", encoding="utf-8") as f:
        f.write(xml_content)
    return output_filepath


def parse_musicxml_to_notes(xml_source: Union[str, Path]) -> List[Dict[str, Any]]:
    """
    Parse a MusicXML string or file into sounding note events, resolving `<backup>`, `<voice>`,
    `<time-modification>`, `<technical>`, and merging cross-barline `<tie type="start|stop"/>` chains.
    """
    if isinstance(xml_source, Path) or (
        isinstance(xml_source, str) and not xml_source.lstrip().startswith("<") and os.path.exists(xml_source)
    ):
        xml_text = Path(xml_source).read_text(encoding="utf-8")
    else:
        xml_text = str(xml_source)

    root = ET.fromstring(xml_text)
    part = root.find("part")
    if part is None:
        return []

    divisions = DIVISIONS_PER_QUARTER
    ts_beats = 4
    ts_beat_type = 4
    measure_quarter_beats = 4.0
    raw_segments: List[Dict[str, Any]] = []

    for m_idx, measure_el in enumerate(part.findall("measure")):
        attr_el = measure_el.find("attributes")
        if attr_el is not None:
            div_el = attr_el.find("divisions")
            if div_el is not None and div_el.text:
                divisions = int(div_el.text.strip())
            time_el = attr_el.find("time")
            if time_el is not None:
                beats_el = time_el.find("beats")
                beat_type_el = time_el.find("beat-type")
                if beats_el is not None and beats_el.text:
                    ts_beats = int(beats_el.text.strip())
                if beat_type_el is not None and beat_type_el.text:
                    ts_beat_type = max(1, int(beat_type_el.text.strip()))
                measure_quarter_beats = float(ts_beats) * (4.0 / float(ts_beat_type))

        cursor_divs = 0
        last_chord_start_divs = 0
        last_chord_dur_divs = 0
        pending_chord_symbol: str | None = None
        active_beat_chord_symbol: str | None = None

        for child in measure_el:
            tag = child.tag
            if tag == "backup":
                d_el = child.find("duration")
                if d_el is not None and d_el.text:
                    cursor_divs = max(0, cursor_divs - int(d_el.text.strip()))
                pending_chord_symbol = None
                active_beat_chord_symbol = None
            elif tag == "forward":
                d_el = child.find("duration")
                if d_el is not None and d_el.text:
                    cursor_divs += int(d_el.text.strip())
                pending_chord_symbol = None
                active_beat_chord_symbol = None
            elif tag == "harmony":
                kind_el = child.find("kind")
                if kind_el is not None and kind_el.attrib.get("text"):
                    pending_chord_symbol = kind_el.attrib["text"]
                else:
                    r_step = (child.findtext("./root/root-step") or "C").strip()
                    r_alt = int((child.findtext("./root/root-alter") or "0").strip())
                    acc = "#" if r_alt > 0 else ("b" if r_alt < 0 else "")
                    pending_chord_symbol = f"{r_step}{acc}"
            elif tag == "note":
                is_rest = child.find("rest") is not None
                is_chord = child.find("chord") is not None
                d_el = child.find("duration")
                dur_divs = int(d_el.text.strip()) if (d_el is not None and d_el.text) else 0
                v_el = child.find("voice")
                voice = int(v_el.text.strip()) if (v_el is not None and v_el.text) else 1
                st_el = child.find("staff")
                staff = int(st_el.text.strip()) if (st_el is not None and st_el.text) else 1

                if is_chord:
                    note_start_divs = last_chord_start_divs
                else:
                    note_start_divs = cursor_divs
                    last_chord_start_divs = cursor_divs
                    last_chord_dur_divs = dur_divs
                    cursor_divs += dur_divs
                    active_beat_chord_symbol = pending_chord_symbol
                    pending_chord_symbol = None

                if is_rest:
                    active_beat_chord_symbol = None
                    continue

                pitch_el = child.find("pitch")
                if pitch_el is None:
                    continue
                step = (pitch_el.findtext("step") or "C").strip()
                alter = int((pitch_el.findtext("alter") or "0").strip())
                octave = int((pitch_el.findtext("octave") or "4").strip())
                pitch_midi = (octave + 1) * 12 + _STEP_TO_PC.get(step, 0) + alter

                string_idx = 1
                fret_val = 0
                stroke_dir = None
                is_harmonic = False
                harmonic_type = None
                arp_el = child.find("./notations/arpeggiate")
                if arp_el is not None:
                    arp_dir = str(arp_el.attrib.get("direction", "up")).strip().lower()
                    stroke_dir = "arpeggio_down" if arp_dir == "down" else "arpeggio_up"
                tech_el = child.find("./notations/technical")
                if tech_el is not None:
                    s_txt = tech_el.findtext("string")
                    f_txt = tech_el.findtext("fret")
                    if s_txt:
                        string_idx = int(s_txt.strip())
                    if f_txt:
                        fret_val = int(f_txt.strip())
                    if stroke_dir is None:
                        if tech_el.find("down-bow") is not None:
                            stroke_dir = "down"
                        elif tech_el.find("up-bow") is not None:
                            stroke_dir = "up"
                    harm_el = tech_el.find("harmonic")
                    if harm_el is not None:
                        is_harmonic = True
                        harmonic_type = "artificial" if harm_el.find("artificial") is not None else "natural"

                tie_types = {t.attrib.get("type", "") for t in child.findall("tie")}
                tied_types = {t.attrib.get("type", "") for t in child.findall("./notations/tied")}
                all_ties = tie_types | tied_types
                tie_start = "start" in all_ties
                tie_stop = "stop" in all_ties
                is_triplet = child.find("time-modification") is not None

                beat_pos = round(float(note_start_divs) / float(divisions), 4)
                dur_beats = round(float(dur_divs) / float(divisions), 4)
                global_start = round(m_idx * measure_quarter_beats + beat_pos, 4)
                global_end = round(global_start + dur_beats, 4)

                raw_segments.append(
                    {
                        "measure_index": m_idx,
                        "beat_position": beat_pos,
                        "duration_beats": dur_beats,
                        "global_start_beat": global_start,
                        "global_end_beat": global_end,
                        "pitch_midi": pitch_midi,
                        "string_index": string_idx,
                        "fret": fret_val,
                        "voice": voice,
                        "staff": staff,
                        "tie_start": tie_start,
                        "tie_stop": tie_stop,
                        "is_triplet": is_triplet,
                        "chord_symbol": active_beat_chord_symbol,
                        "stroke_direction": stroke_dir,
                        "is_harmonic": is_harmonic,
                        "harmonic_type": harmonic_type,
                    }
                )

    # Merge tied note chains (tie_start -> tie_stop)
    merged: List[Dict[str, Any]] = []
    open_ties: Dict[Tuple[int, int, int], Dict[str, Any]] = {}

    for seg in sorted(
        raw_segments,
        key=lambda s: (s["global_start_beat"], s["voice"], s["pitch_midi"], s["string_index"]),
    ):
        key = (seg["voice"], seg["pitch_midi"], seg["string_index"])
        if seg["tie_stop"] and key in open_ties:
            prev = open_ties[key]
            prev["duration_beats"] = round(prev["duration_beats"] + seg["duration_beats"], 4)
            prev["global_end_beat"] = round(prev["global_end_beat"] + seg["duration_beats"], 4)
            prev["tied_segments"] = prev.get("tied_segments", 1) + 1
            if not seg["tie_start"]:
                del open_ties[key]
        else:
            entry = dict(seg)
            entry["tied_segments"] = 1
            merged.append(entry)
            if seg["tie_start"]:
                open_ties[key] = entry

    merged.sort(key=lambda n: (n["measure_index"], n["beat_position"], n["voice"], n["pitch_midi"]))
    return merged
