"""
Guitar Tuning (Drop D / Alternate Tunings) & Capo (0–7) Ergonomic Advisor.

Analyzes transcribed note events and fretboard voicings to detect:
1. Whether Drop D tuning (6th string = D2, MIDI 38) improves playability, eliminates
   awkward 6th-string 1st/2nd fret stretches, or unlocks sub-E2 bass notes (D2/Eb2).
2. Which Capo position (0–7) maximizes open-string resonance (0-fret ratio), minimizes
   left-hand chord stretch, and converts low-register fretted bass notes (e.g., F2=41,
   F#2=42, G2=43, Ab2=44) into natural open-string bass notes.
"""

from __future__ import annotations

import collections
from typing import Any, Dict, List, Optional, Tuple

from .models import FingeredNote, QuantizedNote, RawNoteEvent, TuningConfig, midi_to_note_name

STANDARD_OPEN_6TO1 = [40, 45, 50, 55, 59, 64]       # E2, A2, D3, G3, B3, E4
DROP_D_OPEN_6TO1 = [38, 45, 50, 55, 59, 64]         # D2, A2, D3, G3, B3, E4
DADGAD_OPEN_6TO1 = [38, 45, 50, 55, 57, 62]         # D2, A2, D3, G3, A3, D4
OPEN_G_OPEN_6TO1 = [38, 43, 50, 55, 59, 62]         # D2, G2, D3, G3, B3, D4
OPEN_D_OPEN_6TO1 = [38, 45, 50, 54, 57, 62]         # D2, A2, D3, F#3, A3, D4
HALF_STEP_DOWN_OPEN_6TO1 = [39, 44, 49, 54, 58, 63] # D#2, G#2, C#3, F#3, A#3, D#4

KNOWN_TUNING_PRESETS: Dict[Tuple[int, ...], Tuple[str, List[str]]] = {
    tuple(STANDARD_OPEN_6TO1): ("Standard", ["E2", "A2", "D3", "G3", "B3", "E4"]),
    tuple(DROP_D_OPEN_6TO1): ("Drop D", ["D2", "A2", "D3", "G3", "B3", "E4"]),
    tuple(DADGAD_OPEN_6TO1): ("DADGAD", ["D2", "A2", "D3", "G3", "A3", "D4"]),
    tuple(OPEN_G_OPEN_6TO1): ("Open G", ["D2", "G2", "D3", "G3", "B3", "D4"]),
    tuple(OPEN_D_OPEN_6TO1): ("Open D", ["D2", "A2", "D3", "F#3", "A3", "D4"]),
    tuple(HALF_STEP_DOWN_OPEN_6TO1): ("Half-Step Down (Eb)", ["D#2", "G#2", "C#3", "F#3", "A#3", "D#4"]),
}


def get_base_tuning_6to1(tuning: TuningConfig) -> Tuple[List[int], str, List[str]]:
    """Returns (base_midi_6to1_without_capo, preset_name, note_names_6to1)."""
    capo = int(getattr(tuning, "capo", 0) or 0)
    # tuning.string_midi_notes is ordered String 1 (high) down to String 6 (low)
    base_1to6 = [int(m) - capo for m in tuning.string_midi_notes]
    base_6to1 = list(reversed(base_1to6))
    preset = KNOWN_TUNING_PRESETS.get(tuple(base_6to1))
    if preset:
        return base_6to1, preset[0], list(preset[1])
    names_6to1 = [midi_to_note_name(m) for m in base_6to1]
    return base_6to1, "Custom", names_6to1


def _evaluate_voicing_ergonomics(
    slices: List[List[int]],
    open_6to1: List[int],
) -> Dict[str, Any]:
    """
    Evaluates ergonomic playability of a set of simultaneous pitch slices on a 6-string guitar
    with open-string pitches `open_6to1` (ordered String 6 to String 1).
    """
    lowest_open = min(open_6to1)
    total_notes = 0
    out_of_range_notes = 0
    open_notes = 0
    low_pos_notes = 0
    str6_fret12_notes = 0
    bass_notes = 0
    rel_frets_all: List[int] = []
    chord_stretches: List[int] = []

    # open_1to6: index 0 is String 1 (highest), index 5 is String 6 (lowest)
    open_1to6 = list(reversed(open_6to1))

    for sl in slices:
        used_strings = set()
        slice_fretted: List[int] = []
        # Assign from lowest pitch to highest pitch so bass notes get String 6/5 naturally
        for pitch in sorted(sl):
            total_notes += 1
            if pitch <= 52:
                bass_notes += 1
            if pitch < lowest_open:
                out_of_range_notes += 1
                continue

            best_str: Optional[int] = None
            best_fret: Optional[int] = None
            best_cost = 1e9

            for s_idx, open_pitch in enumerate(open_1to6, start=1):
                if s_idx in used_strings:
                    continue
                rel_fret = pitch - open_pitch
                if 0 <= rel_fret <= 22:
                    # Prefer open strings first, then low frets (frets 1..5), avoid String 6 fret 1-2 if another string is open
                    cost = float(rel_fret) * 1.15
                    if rel_fret == 0:
                        cost = -2.5
                    elif s_idx == 6 and rel_fret in (1, 2):
                        cost += 2.2
                    if slice_fretted and rel_fret > 0:
                        anchor = sum(slice_fretted) / len(slice_fretted)
                        cost += 0.65 * abs(rel_fret - anchor)
                    if cost < best_cost:
                        best_cost = cost
                        best_str = s_idx
                        best_fret = rel_fret

            if best_str is None or best_fret is None:
                # Fallback without string uniqueness if slice is dense
                candidates = [
                    (s_idx, pitch - open_pitch)
                    for s_idx, open_pitch in enumerate(open_1to6, start=1)
                    if 0 <= (pitch - open_pitch) <= 24
                ]
                if not candidates:
                    out_of_range_notes += 1
                    continue
                best_str, best_fret = min(candidates, key=lambda x: x[1])

            used_strings.add(best_str)
            rel_frets_all.append(best_fret)
            if best_fret == 0:
                open_notes += 1
                low_pos_notes += 1
            else:
                slice_fretted.append(best_fret)
                if best_fret <= 4:
                    low_pos_notes += 1
                if best_str == 6 and best_fret in (1, 2):
                    str6_fret12_notes += 1

        if len(slice_fretted) >= 2:
            chord_stretches.append(max(slice_fretted) - min(slice_fretted))

    playable_notes = max(1, total_notes - out_of_range_notes)
    open_ratio = open_notes / playable_notes
    low_pos_ratio = low_pos_notes / playable_notes
    out_of_range_ratio = out_of_range_notes / max(1, total_notes)
    str6_fret12_ratio = str6_fret12_notes / max(1, bass_notes)
    mean_fret = sum(rel_frets_all) / max(1, len(rel_frets_all))
    mean_stretch = sum(chord_stretches) / max(1, len(chord_stretches)) if chord_stretches else 0.0

    # Composite playability score (higher = easier to play on guitar)
    score = (
        50.0
        + open_ratio * 55.0
        + low_pos_ratio * 28.0
        - str6_fret12_ratio * 22.0
        - mean_fret * 1.35
        - mean_stretch * 2.8
        - (out_of_range_ratio * 240.0 if out_of_range_ratio > 0.015 else out_of_range_ratio * 35.0)
    )

    return {
        "score": round(float(score), 2),
        "open_notes": int(open_notes),
        "open_ratio": round(float(open_ratio), 4),
        "low_pos_ratio": round(float(low_pos_ratio), 4),
        "str6_low_fret_count": int(str6_fret12_notes),
        "out_of_range_count": int(out_of_range_notes),
        "out_of_range_ratio": round(float(out_of_range_ratio), 4),
        "mean_fret": round(float(mean_fret), 2),
        "mean_stretch": round(float(mean_stretch), 2),
    }


def analyze_tuning_and_capo(
    raw_events: Optional[List[RawNoteEvent]],
    quantized_notes: Optional[List[QuantizedNote]],
    fingered_notes: Optional[List[FingeredNote]],
    current_tuning: TuningConfig,
    key_signature: str = "C Major",
) -> Dict[str, Any]:
    """
    Computes Drop D and Capo (0–7) recommendations with musician-friendly Japanese explanations.
    """
    base_6to1, current_tuning_name, current_tuning_names = get_base_tuning_6to1(current_tuning)
    current_capo = int(getattr(current_tuning, "capo", 0) or 0)

    raw_list = raw_events or []
    q_list = quantized_notes or []
    f_list = fingered_notes or []

    # Build simultaneous pitch slices from quantized_notes (or raw_events fallback)
    slice_map: Dict[Tuple[int, float], List[int]] = collections.defaultdict(list)
    if q_list:
        for n in q_list:
            if getattr(n, "is_rest", False):
                continue
            slice_map[(int(n.measure_index), round(float(n.beat_position), 2))].append(int(n.pitch_midi))
    elif f_list:
        for n in f_list:
            if getattr(n, "is_rest", False):
                continue
            slice_map[(int(n.measure_index), round(float(n.beat_position), 2))].append(int(n.pitch_midi))

    slices: List[List[int]] = [ sorted(set(pitches)) for _, pitches in sorted(slice_map.items()) if pitches ]
    all_pitches: List[int] = [p for sl in slices for p in sl]

    if not all_pitches and raw_list:
        all_pitches = [int(e.pitch_midi) for e in raw_list]
        slices = [[p] for p in all_pitches]

    # Count sub-E2 notes (D2=38, Eb2=39) from both raw_events and quantized_notes
    sub_e2_raw = sum(1 for e in raw_list if 38 <= int(e.pitch_midi) <= 39)
    sub_e2_quant = sum(1 for p in all_pitches if 38 <= p <= 39)
    sub_e2_count = max(sub_e2_raw, sub_e2_quant)

    # Count 6th-string Fret 1 / Fret 2 notes in the actual current FingeredNote output
    actual_str6_low_fret = sum(
        1 for n in f_list if int(getattr(n, "string_index", 0)) == 6 and int(getattr(n, "fret", 0)) in (1, 2)
    )
    actual_open_count = sum(1 for n in f_list if int(getattr(n, "fret", -1)) == 0)
    actual_open_ratio = actual_open_count / max(1, len(f_list)) if f_list else 0.0

    if not slices:
        return {
            "current_tuning": current_tuning_names,
            "current_tuning_name": current_tuning_name,
            "current_capo": current_capo,
            "drop_d_recommended": False,
            "drop_d_reason": "ノートが検出されていないため、標準チューニング (Standard) を維持します。",
            "recommended_tuning": current_tuning_names,
            "recommended_tuning_name": current_tuning_name,
            "recommended_capo": current_capo,
            "capo_reason": "Capo なし (Capo 0) が標準設定です。",
            "has_recommendation": False,
            "str6_low_fret_count": 0,
            "sub_e2_count": 0,
            "open_string_ratio_current": 0.0,
            "open_string_ratio_recommended": 0.0,
            "capo_scores": [],
        }

    # 1. Evaluate Standard vs Drop D at current_capo (and Capo 0)
    std_open = [p + current_capo for p in STANDARD_OPEN_6TO1]
    drop_d_open = [p + current_capo for p in DROP_D_OPEN_6TO1]
    std_eval = _evaluate_voicing_ergonomics(slices, std_open)
    drop_d_eval = _evaluate_voicing_ergonomics(slices, drop_d_open)

    # Bass pitch-class statistics (notes <= MIDI 52, i.e., E3 and below)
    bass_pitches = [p for p in all_pitches if p <= 52]
    d_bass_pitch_class = (2 + current_capo) % 12  # D shifted by current_capo
    d_bass_count = sum(1 for p in bass_pitches if (p % 12) == d_bass_pitch_class or p in (38, 50))
    d_bass_ratio = d_bass_count / max(1, len(bass_pitches))
    is_d_key = any(k in (key_signature or "") for k in ("D Major", "D Minor", "B Minor", "G Major"))

    str6_low_fret_count = max(actual_str6_low_fret, std_eval["str6_low_fret_count"])

    drop_d_recommended = False
    drop_d_reason = "現在のチューニングで低音弦の運指は安定しています。"

    if sub_e2_count >= 1:
        drop_d_recommended = True
        drop_d_reason = (
            f"標準チューニングの最低音 E2 (MIDI 40) より低い D2/Eb2 音が {sub_e2_count} 音検出されました。"
            f"Drop D (6弦=D) に変更すると 6弦開放弦 (0フレット) で原曲通りの重低音を自然に演奏できます。"
        )
    elif str6_low_fret_count >= 2 and (d_bass_ratio >= 0.16 or is_d_key or drop_d_eval["score"] >= std_eval["score"] + 0.8):
        drop_d_recommended = True
        drop_d_reason = (
            f"6弦 1〜2フレットの押弦が {str6_low_fret_count} 箇所あり、低音域に D 音 ({d_bass_count} 音) が頻出しています。"
            f"Drop D (6弦=D) にすると開放弦率が {std_eval['open_ratio']*100:.0f}% → {drop_d_eval['open_ratio']*100:.0f}% に向上し、左手のストレッチが大幅に軽減されます。"
        )
    elif d_bass_ratio >= 0.28 and drop_d_eval["score"] >= std_eval["score"] + 1.2:
        drop_d_recommended = True
        drop_d_reason = (
            f"ベース音の {d_bass_ratio*100:.0f}% ({d_bass_count} 音) が D 音で構成されています ({key_signature})。"
            f"Drop D (6弦=D) に切り替えると 6弦・4弦のオクターブ開放弦が活用でき、運指コストが改善します。"
        )

    # 2. Evaluate Capo 0..7 on both current base tuning and Drop D
    active_base_6to1 = DROP_D_OPEN_6TO1 if (current_tuning_name == "Drop D") else base_6to1
    capo_scores: List[Dict[str, Any]] = []
    for c in range(0, 8):
        shifted_open = [p + c for p in active_base_6to1]
        ev = _evaluate_voicing_ergonomics(slices, shifted_open)
        capo_scores.append({
            "capo": c,
            "score": ev["score"],
            "open_ratio": ev["open_ratio"],
            "low_pos_ratio": ev["low_pos_ratio"],
            "str6_low_fret_count": ev["str6_low_fret_count"],
            "out_of_range_ratio": ev["out_of_range_ratio"],
            "mean_fret": ev["mean_fret"],
        })

    current_capo_entry = next((x for x in capo_scores if x["capo"] == current_capo), capo_scores[0])
    # Filter candidate capos that don't drop > 3% of bass notes
    valid_capo_entries = [x for x in capo_scores if x["out_of_range_ratio"] <= 0.03] or capo_scores
    best_capo_entry = max(valid_capo_entries, key=lambda x: x["score"])

    recommended_capo = current_capo
    capo_reason = f"現在の Capo {current_capo} 設定で開放弦とローポジションのバランスは良好です。"

    score_gain = best_capo_entry["score"] - current_capo_entry["score"]
    eliminates_str6_fret12 = (
        str6_low_fret_count >= 1
        and best_capo_entry["str6_low_fret_count"] < str6_low_fret_count
        and best_capo_entry["open_ratio"] > current_capo_entry["open_ratio"]
    )

    if best_capo_entry["capo"] != current_capo and (score_gain >= 2.0 or eliminates_str6_fret12):
        recommended_capo = int(best_capo_entry["capo"])
        if str6_low_fret_count > best_capo_entry["str6_low_fret_count"]:
            capo_reason = (
                f"Capo {recommended_capo} を装着すると、不自然な 6弦 1〜2フレットの押弦 ({str6_low_fret_count} 箇所 → "
                f"{best_capo_entry['str6_low_fret_count']} 箇所) が開放弦に置き換わり、開放弦率が "
                f"{current_capo_entry['open_ratio']*100:.0f}% → {best_capo_entry['open_ratio']*100:.0f}% に向上して格段に弾きやすくなります。"
            )
        else:
            capo_reason = (
                f"Capo {recommended_capo} に変更すると、開放弦率が {current_capo_entry['open_ratio']*100:.0f}% → "
                f"{best_capo_entry['open_ratio']*100:.0f}%、ローポジション率が "
                f"{current_capo_entry['low_pos_ratio']*100:.0f}% → {best_capo_entry['low_pos_ratio']*100:.0f}% に向上し、"
                f"平均フレット位置が {current_capo_entry['mean_fret']:.1f}F → {best_capo_entry['mean_fret']:.1f}F に下がります。"
            )
    elif str6_low_fret_count >= 1 and not drop_d_recommended:
        # Even if score gain is modest, if 6th-string fret 1 or 2 exists, suggest the capo or Drop D that clears it
        alt_capos = [
            x for x in valid_capo_entries
            if x["capo"] > 0 and x["str6_low_fret_count"] < str6_low_fret_count
        ]
        if alt_capos:
            best_alt = max(alt_capos, key=lambda x: x["score"])
            recommended_capo = int(best_alt["capo"])
            capo_reason = (
                f"6弦 1〜2フレットの押弦が {str6_low_fret_count} 箇所あります。Capo {recommended_capo}（または Drop D）"
                f"に切り替えると 6弦開放弦として自然に鳴らせるようになります。"
            )

    rec_tuning_names = ["D2", "A2", "D3", "G3", "B3", "E4"] if drop_d_recommended else current_tuning_names
    rec_tuning_name = "Drop D" if drop_d_recommended else current_tuning_name

    # Compute recommended open_string_ratio under (rec_tuning, recommended_capo)
    rec_base = DROP_D_OPEN_6TO1 if drop_d_recommended else active_base_6to1
    rec_eval = _evaluate_voicing_ergonomics(slices, [p + recommended_capo for p in rec_base])

    has_recommendation = (
        (drop_d_recommended and current_tuning_name != "Drop D")
        or (recommended_capo != current_capo)
    )

    return {
        "current_tuning": current_tuning_names,
        "current_tuning_name": current_tuning_name,
        "current_capo": current_capo,
        "drop_d_recommended": bool(drop_d_recommended),
        "drop_d_reason": drop_d_reason,
        "recommended_tuning": rec_tuning_names,
        "recommended_tuning_name": rec_tuning_name,
        "recommended_capo": int(recommended_capo),
        "capo_reason": capo_reason,
        "has_recommendation": bool(has_recommendation),
        "str6_low_fret_count": int(str6_low_fret_count),
        "sub_e2_count": int(sub_e2_count),
        "open_string_ratio_current": round(float(actual_open_ratio or current_capo_entry["open_ratio"]), 4),
        "open_string_ratio_recommended": round(float(rec_eval["open_ratio"]), 4),
        "capo_scores": capo_scores,
    }
