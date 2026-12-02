"""
Chord Symbol & Strumming Direction Detector for Guitar Transcription (AR5-2)

Provides:
1. `ChordSymbolDetector.detect_chord_symbol(pitches_midi)`:
   - Analyzes pitch-class sets and bass root inversions from simultaneous guitar chord slices
     (>= 3 notes, or 2-note root+fifth power chords).
   - Recognizes Major (`C`), Minor (`Am`), Dominant 7th (`G7`), Major 7th (`Fmaj7`),
     Minor 7th (`Dm7`), Suspended (`Asus4`, `Dsus2`, `G7sus4`), Diminished (`Bdim`, `Bdim7`, `Bm7b5`),
     Augmented (`Caug`), 6th (`C6`, `Am6`), `add9` (`Cadd9`), Power chords (`E5`), and
     Slash/Inversion chords (`D/F#`, `C/G`).
2. `ChordSymbolDetector.detect_stroke_direction(slice_notes)`:
   - Analyzes micro-timing onset gradients across guitar strings (`string_index` 6 -> 1) within
     a 35-60ms acoustic chord slice to classify downstrokes (`"down"`, low-to-high string sweep)
     and upstrokes (`"up"`, high-to-low string sweep).
3. `ChordSymbolDetector.annotate_fingered_notes(fingered_notes, raw_events=None)` and
   `ChordSymbolDetector.annotate_score_ast(score_ast)`:
   - Enriches `FingeredNote` and `Measure` objects with `chord_symbol` and `stroke_direction`.
"""

from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass
import math
from typing import Any, Callable, Dict, List, Optional, Sequence, Set, Tuple
import numpy as np

from .models import FingeredNote, RawNoteEvent, ScoreAST


def _local_sec_per_beat_at(
    t_sec: float,
    beat_times_sec: Optional[Sequence[float]],
    *,
    unit_q: float = 1.0,
    fallback_spb: float = 0.6,
) -> float:
    """
    Estimate local quarter-note seconds-per-beat around `t_sec` from `beat_times_sec`
    so rubato/ritardando cadences adapt without collapsing across unrelated tempo zones.
    """
    fb = max(0.25, float(fallback_spb))
    if beat_times_sec is None or len(beat_times_sec) < 2:
        return fb

    uq = max(1e-3, float(unit_q or 1.0))
    idx = bisect_right(beat_times_sec, float(t_sec)) - 1
    if idx < 0:
        idx = 0
    elif idx >= len(beat_times_sec) - 1:
        idx = len(beat_times_sec) - 2

    interval = float(beat_times_sec[idx + 1]) - float(beat_times_sec[idx])
    if not math.isfinite(interval) or interval <= 1e-3:
        return fb

    local_spb = interval / uq
    return min(max(local_spb, 0.55 * fb), 1.85 * fb)


def _arpeggio_spread_limits(local_spb: float) -> Tuple[float, float, float, float]:
    """
    Compute `(std_max_spread, adapt_max_spread, std_max_ioi, adapt_max_ioi)` in seconds
    from local quarter-note duration.
    - Standard tier preserves the proven <=140ms / <=55ms ceiling (shrinking only above ~150 BPM).
    - Slow-roll tier opens proportionally below ~103 BPM (`spb >= 0.58s`) up to 265ms / 95ms.
    """
    spb = max(0.25, float(local_spb))
    std_max_spread = min(0.140, 0.35 * spb)
    std_max_ioi = min(0.055, 0.14 * spb)
    if spb >= 0.58:
        adapt_max_spread = min(0.275, max(std_max_spread, 0.33 * spb))
        adapt_max_ioi = min(0.105, max(0.072, 0.115 * spb))
    else:
        adapt_max_spread = std_max_spread
        adapt_max_ioi = std_max_ioi
    return std_max_spread, adapt_max_spread, std_max_ioi, adapt_max_ioi


@dataclass
class RolledArpeggioCluster:
    """Pre-quantization rolled-chord arpeggio cluster detected on raw note events."""

    indices: List[int]
    direction: str  # "arpeggio_up" (low->high, ↑) or "arpeggio_down" (high->low, ↓)
    anchor_beat: float
    spread_sec: float


def _kendall_tau_for_times_and_pitches(
    ordered_times: Sequence[float],
    ordered_pitches: Sequence[int],
    *,
    time_eps: float = 1e-4,
) -> Tuple[float, int]:
    """Computes Kendall's tau between pitch and onset time (`+1` low->high, `-1` high->low)."""
    n_p = len(ordered_times)
    concordant = 0
    discordant = 0
    for i in range(n_p):
        for j in range(i + 1, n_p):
            dt = float(ordered_times[j]) - float(ordered_times[i])
            dp = int(ordered_pitches[j]) - int(ordered_pitches[i])
            if abs(dt) <= time_eps or dp == 0:
                continue
            if (dt > 0 and dp > 0) or (dt < 0 and dp < 0):
                concordant += 1
            else:
                discordant += 1
    total_pairs = concordant + discordant
    if total_pairs == 0:
        return 0.0, 0
    return float(concordant - discordant) / float(total_pairs), total_pairs


def detect_rolled_arpeggio_clusters(
    events: Sequence[RawNoteEvent],
    *,
    time_warp_func: Callable[[float], float],
    unit_q: float = 1.0,
    sec_per_beat: float = 0.6,
    beat_times_sec: Optional[Sequence[float]] = None,
    classical_mode: bool = False,
) -> Dict[int, RolledArpeggioCluster]:
    """
    Detects classical rolled-chord arpeggios ("ジャラララーン") on raw onset events
    BEFORE voice separation and grid quantization so individual notes stay aligned as one vertical chord.
    Uses a two-tier tempo-adaptive gate (standard tier + stricter slow-roll tier keyed to local BPM/rubato)
    and an explicit classical tremolo guard (Recuerdos de la Alhambra p-a-m-i protection).
    """
    n_ev = len(events)
    if n_ev < 3 or not classical_mode:
        return {}

    # Classical Tremolo Guard: rapid same-pitch repeats (e.g. a-m-i, 20-220ms) and +/-350ms zones
    # around >=3-note tremolo runs must never be collapsed into rolled chords.
    is_rapid_repeat: List[bool] = [False] * n_ev
    tremolo_windows: List[Tuple[float, float, int]] = []
    by_pitch: Dict[int, List[Tuple[float, int]]] = {}
    for idx, ev in enumerate(events):
        by_pitch.setdefault(int(ev.pitch_midi), []).append((float(ev.start_time), idx))
    for pitch_midi, plist in by_pitch.items():
        if len(plist) < 2:
            continue
        plist.sort(key=lambda x: x[0])
        run: List[Tuple[float, int]] = [plist[0]]
        for k in range(1, len(plist)):
            dt_rep = plist[k][0] - plist[k - 1][0]
            if 0.020 <= dt_rep <= 0.220:
                is_rapid_repeat[plist[k - 1][1]] = True
                is_rapid_repeat[plist[k][1]] = True
                run.append(plist[k])
            else:
                if len(run) >= 3:
                    tremolo_windows.append((run[0][0] - 0.35, run[-1][0] + 0.35, pitch_midi))
                run = [plist[k]]
        if len(run) >= 3:
            tremolo_windows.append((run[0][0] - 0.35, run[-1][0] + 0.35, pitch_midi))

    MIN_NOTES = 3
    MAX_NOTES = 6
    MIN_TOTAL_SPREAD_SEC = 0.040
    clean_beats: Optional[List[float]] = (
        [float(b) for b in beat_times_sec if math.isfinite(float(b))]
        if beat_times_sec is not None and len(beat_times_sec) >= 2
        else None
    )
    if clean_beats is not None and len(clean_beats) < 2:
        clean_beats = None

    sorted_order = sorted(range(n_ev), key=lambda i: (float(events[i].start_time), int(events[i].pitch_midi)))
    claimed_positions: Set[int] = set()
    arpeggio_map: Dict[int, RolledArpeggioCluster] = {}

    pos = 0
    while pos < n_ev:
        if pos in claimed_positions or is_rapid_repeat[sorted_order[pos]]:
            pos += 1
            continue

        i0 = sorted_order[pos]
        t0 = float(events[i0].start_time)
        local_spb = _local_sec_per_beat_at(
            t0,
            clean_beats,
            unit_q=unit_q,
            fallback_spb=sec_per_beat,
        )
        std_max_spread, adapt_max_spread, std_max_ioi, adapt_max_ioi = _arpeggio_spread_limits(local_spb)
        if adapt_max_spread < MIN_TOTAL_SPREAD_SEC:
            pos += 1
            continue

        cand: List[int] = [pos]
        seen_pitches: Set[int] = {int(events[i0].pitch_midi)}

        q = pos + 1
        while q < n_ev and len(cand) < MAX_NOTES:
            iq = sorted_order[q]
            if q in claimed_positions or is_rapid_repeat[iq]:
                break
            pq = int(events[iq].pitch_midi)
            if pq in seen_pitches:
                break
            tq = float(events[iq].start_time)
            t_prev = float(events[sorted_order[cand[-1]]].start_time)
            if (tq - t_prev) > adapt_max_ioi or (tq - t0) > adapt_max_spread:
                break
            cand.append(q)
            seen_pitches.add(pq)
            q += 1

        matched_cluster: Optional[RolledArpeggioCluster] = None
        matched_positions: List[int] = []

        if len(cand) >= MIN_NOTES:
            for end_k in range(len(cand), MIN_NOTES - 1, -1):
                sub = cand[:end_k]
                sub_idxs = [sorted_order[p] for p in sub]
                times = [float(events[idx].start_time) for idx in sub_idxs]
                ends = [float(events[idx].end_time) for idx in sub_idxs]
                pitches = [int(events[idx].pitch_midi) for idx in sub_idxs]

                if any(
                    (w0 <= times[m] <= w1 and pitches[m] == wp)
                    for m in range(len(sub))
                    for (w0, w1, wp) in tremolo_windows
                ):
                    continue

                total_spread = times[-1] - times[0]
                if not (MIN_TOTAL_SPREAD_SEC <= total_spread <= adapt_max_spread):
                    continue

                dts = [times[m + 1] - times[m] for m in range(len(times) - 1)]
                mean_ioi = sum(dts) / float(len(dts))
                if mean_ioi < 0.008:
                    continue

                is_slow_tier = (total_spread > std_max_spread) or (max(dts) > std_max_ioi)
                if is_slow_tier:
                    if min(dts) < 0.015 or max(dts) > min(adapt_max_ioi, 2.2 * mean_ioi):
                        continue
                    if max(pitches) - min(pitches) > 32:
                        continue
                else:
                    if max(dts) > max(std_max_ioi, 2.5 * mean_ioi):
                        continue
                    if len(sub) == 3:
                        if min(dts) < 0.010:
                            continue
                    elif sum(1 for d in dts if d >= 0.010) < 2:
                        continue
                    if max(pitches) - min(pitches) > 36:
                        continue

                tau, total_pairs = _kendall_tau_for_times_and_pitches(times, pitches)
                if len(sub) == 3:
                    if total_pairs < 2 or abs(tau) < 0.999:
                        continue
                else:
                    min_pairs = max(3, (len(sub) * (len(sub) - 1)) // 3)
                    min_tau = 0.85 if is_slow_tier else 0.70
                    if total_pairs < min_pairs or abs(tau) < min_tau:
                        continue

                t_last = times[-1]
                durs = [max(0.02, ends[m] - times[m]) for m in range(len(sub))]
                median_dur = float(np.median(durs))

                next_pos = sub[-1] + 1
                prev_pos = sub[0] - 1
                post_gap = (float(events[sorted_order[next_pos]].start_time) - t_last) if next_pos < n_ev else float("inf")
                pre_gap = (times[0] - float(events[sorted_order[prev_pos]].start_time)) if prev_pos >= 0 else float("inf")

                if is_slow_tier:
                    sustained = sum(1 for end_t in ends[:-1] if end_t >= t_last + 0.040)
                    overlap_ratio = sustained / float(len(ends) - 1)
                    if overlap_ratio < 0.80 or median_dur < max(0.30, 2.2 * total_spread):
                        continue
                    if post_gap < max(0.20, 0.48 * local_spb, 2.2 * mean_ioi):
                        continue
                    if math.isfinite(pre_gap) and pre_gap < max(0.14, 1.8 * mean_ioi):
                        continue
                else:
                    sustained = sum(1 for end_t in ends[:-1] if end_t >= t_last + 0.025)
                    overlap_ratio = sustained / float(len(ends) - 1)
                    if overlap_ratio < 0.65 or median_dur < max(0.14, 1.8 * total_spread):
                        continue
                    if post_gap < max(0.085, 1.55 * mean_ioi):
                        continue
                    if math.isfinite(pre_gap) and abs(pre_gap - mean_ioi) <= 0.35 * mean_ioi and (
                        not math.isfinite(post_gap) or post_gap < 2.2 * mean_ioi
                    ):
                        continue

                b_vals = [float(time_warp_func(events[idx].start_time)) * float(unit_q) for idx in sub_idxs]
                b_med = float(np.median(b_vals))

                direction = "arpeggio_up" if tau > 0 else "arpeggio_down"
                matched_cluster = RolledArpeggioCluster(
                    indices=list(sub_idxs),
                    direction=direction,
                    anchor_beat=b_med,
                    spread_sec=round(total_spread, 4),
                )
                matched_positions = list(sub)
                break

        if matched_cluster is not None:
            for p_idx in matched_positions:
                claimed_positions.add(p_idx)
            for ev_idx in matched_cluster.indices:
                arpeggio_map[ev_idx] = matched_cluster
            pos = matched_positions[-1] + 1
        else:
            pos += 1

    return arpeggio_map


def refine_rolled_chord_from_audio(
    slice_notes: Sequence[Any],
    audio_y: np.ndarray,
    sr: int,
    sec_per_beat: Optional[float] = None,
) -> Optional[str]:
    """
    Harmonic sub-band onset refinement on 2ms-hop STFT to detect rolled-chord sweeps
    when AMT frame resolution flattens multiple notes to one slice (adapts spread up to 240ms
    at slow classical tempi).
    """
    if audio_y is None or sr <= 0 or len(slice_notes) < 3:
        return None

    y_arr = np.asarray(audio_y, dtype=np.float32)
    if y_arr.ndim > 1:
        y_arr = np.mean(y_arr, axis=-1)
    n_samples = int(y_arr.shape[0])
    if n_samples < 1024:
        return None

    # Deduplicate by string & pitch, require >= 3 distinct notes
    unique_notes: List[Tuple[int, int, float]] = []
    seen_pitches: Set[int] = set()
    seen_strings: Set[int] = set()
    for n in slice_notes:
        p = getattr(n, "pitch_midi", None) if not isinstance(n, dict) else n.get("pitch_midi")
        s_idx = getattr(n, "string_index", None) if not isinstance(n, dict) else n.get("string_index")
        t_sec = getattr(n, "raw_start_time_sec", None) if not isinstance(n, dict) else n.get("raw_start_time_sec")
        if t_sec is None or float(t_sec) <= 0.0:
            t_sec = getattr(n, "start_time_sec", None) if not isinstance(n, dict) else n.get("start_time_sec")
        if t_sec is None or float(t_sec) <= 0.0:
            t_ms = getattr(n, "start_time_ms", None) if not isinstance(n, dict) else n.get("start_time_ms")
            t_sec = float(t_ms) / 1000.0 if t_ms is not None else 0.0
        if p is None or s_idx is None:
            continue
        p_i, s_i, t_f = int(p), int(s_idx), float(t_sec or 0.0)
        if p_i in seen_pitches or s_i in seen_strings:
            continue
        seen_pitches.add(p_i)
        seen_strings.add(s_i)
        unique_notes.append((p_i, s_i, t_f))

    if len(unique_notes) < 3:
        return None

    max_spread = (
        min(0.240, _arpeggio_spread_limits(sec_per_beat)[1])
        if sec_per_beat is not None
        else 0.180
    )

    t_center = min(t for _, _, t in unique_notes)
    win_start_s = max(0.0, t_center - 0.060)
    win_end_s = min(float(n_samples) / float(sr), t_center + max(0.160, max_spread + 0.040))
    s0 = int(round(win_start_s * sr))
    s1 = int(round(win_end_s * sr))
    win_len = 512
    n_fft = 4096
    hop = max(16, int(round(sr * 0.002)))
    if s1 - s0 < win_len + hop * 8:
        return None

    seg = y_arr[s0:s1]
    n_frames = 1 + (len(seg) - win_len) // hop
    if n_frames < 12:
        return None

    window = np.hanning(win_len).astype(np.float32)
    idx_grid = np.arange(n_frames)[:, None] * hop + np.arange(win_len)[None, :]
    frames = seg[idx_grid] * window[None, :]
    mag2 = np.abs(np.fft.rfft(frames, n=n_fft, axis=1)) ** 2
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / float(sr))
    frame_times = (float(s0) / float(sr)) + (np.arange(n_frames) * hop + 0.5 * win_len) / float(sr)

    all_f0s = [440.0 * (2.0 ** ((p - 69) / 12.0)) for p, _, _ in unique_notes]
    pre_mask = frame_times <= (t_center - 0.025)
    if int(np.sum(pre_mask)) < 4:
        pre_mask = np.zeros(n_frames, dtype=bool)
        pre_mask[: min(6, n_frames // 3)] = True
    search_mask = (frame_times >= (t_center - 0.040)) & (
        frame_times <= (t_center + max(0.140, max_spread + 0.020))
    )
    if not np.any(search_mask):
        return None
    search_indices = np.where(search_mask)[0]

    detected_pairs: List[Tuple[float, int]] = []
    for idx_n, (p_i, _s_i, _) in enumerate(unique_notes):
        f0 = all_f0s[idx_n]
        b0 = int(np.argmin(np.abs(freqs - f0)))
        energy = mag2[:, b0]
        baseline = float(np.median(energy[pre_mask]))
        peak_p = float(np.max(energy[search_indices]))
        if peak_p < 4.0 * max(baseline, 1e-10):
            continue

        flux = np.zeros(n_frames, dtype=np.float32)
        flux[1:] = np.maximum(0.0, energy[1:] - energy[:-1])
        peak_flux = float(np.max(flux[search_indices]))
        if peak_flux <= 0.0:
            continue

        cands = search_indices[(flux[search_indices] >= 0.35 * peak_flux) & (energy[search_indices] >= 4.0 * max(baseline, 1e-10))]
        if len(cands) == 0:
            continue
        k_on = int(cands[0])
        detected_pairs.append((float(frame_times[k_on]), p_i))

    if len(detected_pairs) < 3:
        return None

    t_dsps = [t for t, _ in detected_pairs]
    spread = max(t_dsps) - min(t_dsps)
    if spread < 0.036 or spread > max_spread:
        return None

    detected_pairs.sort(key=lambda item: item[1])  # low pitch -> high pitch
    ordered_t = [item[0] for item in detected_pairs]
    ordered_p = [item[1] for item in detected_pairs]
    tau, total_pairs = _kendall_tau_for_times_and_pitches(ordered_t, ordered_p, time_eps=1e-4)
    if len(detected_pairs) == 3:
        if total_pairs < 2 or abs(tau) < 0.999:
            return None
    elif total_pairs < 3 or abs(tau) < 0.75:
        return None

    return "arpeggio_up" if tau > 0 else "arpeggio_down"

# Enharmonically natural guitar root names per pitch class (0 = C .. 11 = B)
CHORD_ROOT_NAMES: Dict[int, str] = {
    0: "C",
    1: "C#",
    2: "D",
    3: "Eb",
    4: "E",
    5: "F",
    6: "F#",
    7: "G",
    8: "Ab",
    9: "A",
    10: "Bb",
    11: "B",
}

# MusicXML <kind> mapping for <harmony> elements
CHORD_QUALITY_TO_MUSICXML_KIND: Dict[str, str] = {
    "": "major",
    "m": "minor",
    "7": "dominant",
    "maj7": "major-seventh",
    "m7": "minor-seventh",
    "m7b5": "half-diminished",
    "dim": "diminished",
    "dim7": "diminished-seventh",
    "aug": "augmented",
    "sus4": "suspended-fourth",
    "sus2": "suspended-second",
    "7sus4": "dominant",
    "6": "major-sixth",
    "m6": "minor-sixth",
    "add9": "major",
    "5": "power",
}

# Templates: (suffix, required_intervals, optional_intervals, base_priority)
_CHORD_TEMPLATES: List[Tuple[str, Set[int], Set[int], float]] = [
    ("", {0, 4, 7}, set(), 3.2),
    ("m", {0, 3, 7}, set(), 3.2),
    ("7", {0, 4, 10}, {7}, 3.4),
    ("maj7", {0, 4, 11}, {7}, 3.4),
    ("m7", {0, 3, 10}, {7}, 3.4),
    ("sus4", {0, 5, 7}, set(), 3.0),
    ("sus2", {0, 2, 7}, set(), 2.9),
    ("7sus4", {0, 5, 10}, {7}, 3.2),
    ("dim", {0, 3, 6}, set(), 3.0),
    ("dim7", {0, 3, 6, 9}, set(), 3.5),
    ("m7b5", {0, 3, 6, 10}, set(), 3.5),
    ("aug", {0, 4, 8}, set(), 3.0),
    ("6", {0, 4, 7, 9}, set(), 3.1),
    ("m6", {0, 3, 7, 9}, set(), 3.1),
    ("add9", {0, 2, 4, 7}, set(), 3.3),
    # Partial guitar voicings (5th omitted)
    ("", {0, 4}, {7}, 2.1),
    ("m", {0, 3}, {7}, 2.1),
]


class ChordSymbolDetector:
    """Detects guitar chord symbols, pick strums, and rolled-chord arpeggio directions."""

    MIN_STRUM_SPREAD_SEC: float = 0.002   # 2ms minimum spread across strings for a fast strum
    MAX_STRUM_SPREAD_SEC: float = 0.075   # 75ms legacy max fast-strum constant (kept for compatibility)
    MIN_ARPEGGIO_SPREAD_SEC: float = 0.036
    MAX_ARPEGGIO_SPREAD_SEC: float = 0.140
    MAX_FAST_STRUM_SPREAD_SEC: float = 0.036

    @classmethod
    def detect_chord_symbol(
        cls,
        pitches_midi: Sequence[int],
        allow_power_chord: bool = True,
    ) -> Optional[str]:
        """
        Estimate a standard guitar chord symbol (e.g. 'C', 'Am', 'G7', 'Fmaj7', 'Dm7', 'D/F#')
        from a collection of simultaneous MIDI note numbers.
        """
        if not pitches_midi:
            return None

        clean_pitches = [int(p) for p in pitches_midi if p is not None]
        if len(clean_pitches) < 3:
            return None

        bass_midi = min(clean_pitches)
        bass_pc = bass_midi % 12
        pcs: Set[int] = {p % 12 for p in clean_pitches}

        # Power chord check (3+ notes spanning Root + Perfect 5th with octave doubling, e.g. E2+B2+E3)
        if len(pcs) == 2:
            if allow_power_chord and ((bass_pc + 7) % 12 in pcs):
                return f"{CHORD_ROOT_NAMES[bass_pc]}5"
            return None


        best_score = -1e9
        best_root = bass_pc
        best_suffix = ""

        for root in range(12):
            rel_pcs = {(pc - root) % 12 for pc in pcs}
            for suffix, req, opt, base_prio in _CHORD_TEMPLATES:
                if not req.issubset(rel_pcs):
                    continue
                allowed = req | opt
                extra = rel_pcs - allowed
                matched_opt = len(rel_pcs & opt)

                score = base_prio + 0.55 * matched_opt - 1.35 * len(extra)

                if root == bass_pc:
                    # Strong preference when lowest note is the chord root
                    score += 2.4
                elif (bass_pc - root) % 12 in (3, 4, 7):
                    # Valid 1st/2nd inversion bass note (3rd or 5th in bass)
                    score += 0.6
                else:
                    score -= 1.2

                if score > best_score:
                    best_score = score
                    best_root = root
                    best_suffix = suffix

        if best_score < 2.2:
            return None

        root_name = CHORD_ROOT_NAMES[best_root]
        if best_root != bass_pc:
            bass_name = CHORD_ROOT_NAMES[bass_pc]
            return f"{root_name}{best_suffix}/{bass_name}"
        return f"{root_name}{best_suffix}"

    @staticmethod
    def parse_chord_for_musicxml(chord_symbol: str) -> Tuple[str, int, str, Optional[Tuple[str, int]]]:
        """
        Parse a chord symbol like 'F#m7' or 'D/F#' into
        `(root_step, root_alter, kind_str, Optional[(bass_step, bass_alter)])` for MusicXML `<harmony>`.
        """
        s = chord_symbol.strip()
        bass_part: Optional[str] = None
        if "/" in s:
            s, bass_part = s.split("/", 1)

        def _parse_pitch_token(tok: str) -> Tuple[str, int, str]:
            step = tok[0].upper()
            alter = 0
            rest = tok[1:]
            if rest.startswith("#"):
                alter = 1
                rest = rest[1:]
            elif rest.startswith("b"):
                alter = -1
                rest = rest[1:]
            return step, alter, rest

        root_step, root_alter, suffix = _parse_pitch_token(s)
        kind = CHORD_QUALITY_TO_MUSICXML_KIND.get(suffix, "major")

        bass_info: Optional[Tuple[str, int]] = None
        if bass_part:
            b_step, b_alter, _ = _parse_pitch_token(bass_part)
            bass_info = (b_step, b_alter)

        return root_step, root_alter, kind, bass_info

    @classmethod
    def detect_stroke_direction(
        cls,
        slice_notes: Sequence[Any],
        classical_mode: bool = False,
        sec_per_beat: Optional[float] = None,
    ) -> Optional[str]:
        """
        Estimate guitar stroke or rolled-arpeggio direction from micro-onset timing across strings.
        - Monotonic roll in `[36 ms, max_arp_spread]` (where `max_arp_spread` adapts up to 265 ms
          for slow classical tempi when `classical_mode=True`) -> `"arpeggio_up"` / `"arpeggio_down"`.
        - 2-36 ms fast pick strum (when `classical_mode=False`) -> `"down"` / `"up"`.
        """
        if len(slice_notes) < 3:
            return None

        pairs: List[Tuple[int, float]] = []
        seen_strings: Set[int] = set()
        for n in slice_notes:
            s_idx = getattr(n, "string_index", None)
            if s_idx is None and isinstance(n, dict):
                s_idx = n.get("string_index")
            if s_idx is None:
                continue
            s_idx = int(s_idx)
            if s_idx in seen_strings:
                continue

            if isinstance(n, dict):
                raw_t = n.get("raw_start_time_sec")
                alt_t = n.get("start_time_sec", n.get("start_time"))
            else:
                raw_t = getattr(n, "raw_start_time_sec", None)
                alt_t = getattr(n, "start_time_sec", None)
                if alt_t is None:
                    alt_t = getattr(n, "start_time", None)

            if raw_t is not None and (float(raw_t) > 0.0 or alt_t is None or float(alt_t) == 0.0):
                t_sec = float(raw_t)
            elif alt_t is not None:
                t_sec = float(alt_t)
            else:
                continue

            seen_strings.add(s_idx)
            pairs.append((s_idx, t_sec))

        if len(pairs) < 3:
            return None

        max_arp_spread = (
            _arpeggio_spread_limits(sec_per_beat)[1]
            if (classical_mode and sec_per_beat is not None)
            else cls.MAX_ARPEGGIO_SPREAD_SEC
        )

        times = [t for _, t in pairs]
        spread = max(times) - min(times)
        if spread < cls.MIN_STRUM_SPREAD_SEC or spread > max_arp_spread:
            return None

        # Sort from lowest-pitched string (6) to highest-pitched string (1)
        pairs.sort(key=lambda x: -x[0])
        ordered_times = [t for _, t in pairs]

        concordant = 0
        discordant = 0
        n_p = len(ordered_times)
        for i in range(n_p):
            for j in range(i + 1, n_p):
                dt = ordered_times[j] - ordered_times[i]
                if dt > 1e-4:
                    concordant += 1
                elif dt < -1e-4:
                    discordant += 1

        total_pairs = concordant + discordant
        if total_pairs == 0:
            return None

        tau = float(concordant - discordant) / float(total_pairs)
        if cls.MIN_ARPEGGIO_SPREAD_SEC <= spread <= max_arp_spread:
            if len(pairs) == 3:
                if abs(tau) >= 0.999:
                    return "arpeggio_up" if tau > 0 else "arpeggio_down"
                return None
            if tau >= 0.75:
                return "arpeggio_up"
            if tau <= -0.75:
                return "arpeggio_down"
            return None

        if not classical_mode and cls.MIN_STRUM_SPREAD_SEC <= spread < cls.MIN_ARPEGGIO_SPREAD_SEC:
            if tau >= 0.60:
                return "down"
            if tau <= -0.60:
                return "up"
        return None

    @classmethod
    def annotate_score_ast(
        cls,
        score_ast: ScoreAST,
        audio_source: Optional[Any] = None,
        classical_mode: bool = False,
        enable_audio_refinement: bool = False,
    ) -> ScoreAST:
        """
        Annotates every measure and chord slice in `score_ast` with `chord_symbol`,
        `stroke_direction`, and measure-level `chord_symbols` list.
        """
        loaded_audio: Optional[Tuple[np.ndarray, int]] = None
        audio_load_attempted = False
        fallback_spb = 60.0 / max(30.0, float(getattr(score_ast, "tempo_bpm", 120.0) or 120.0))
        beat_map = getattr(score_ast, "beat_times_sec", None)
        unit_q = max(1e-3, float(getattr(score_ast, "beat_unit_quarters", 1.0) or 1.0))

        last_chord: Optional[str] = None
        for m in score_ast.measures:
            by_beat: Dict[float, List[FingeredNote]] = {}
            for n in m.notes:
                if getattr(n, "is_rest", False) or getattr(n, "tie_stop", False):
                    continue
                b_key = round(float(n.beat_position), 2)
                by_beat.setdefault(b_key, []).append(n)

            measure_chords: Dict[float, str] = {}
            for b_key in sorted(by_beat.keys()):
                group = by_beat[b_key]
                pitches = [int(n.pitch_midi) for n in group]
                chord_sym = cls.detect_chord_symbol(pitches)

                preset_arp = next(
                    (
                        getattr(n, "stroke_direction", None)
                        for n in group
                        if getattr(n, "stroke_direction", None) in ("arpeggio_up", "arpeggio_down")
                    ),
                    None,
                )
                ref_times = [
                    float(t)
                    for n in group
                    for t in (getattr(n, "raw_start_time_sec", None) or getattr(n, "start_time_sec", None),)
                    if t is not None and math.isfinite(float(t))
                ]
                local_spb = (
                    _local_sec_per_beat_at(min(ref_times), beat_map, unit_q=unit_q, fallback_spb=fallback_spb)
                    if ref_times
                    else fallback_spb
                )
                stroke_dir = preset_arp or cls.detect_stroke_direction(
                    group,
                    classical_mode=classical_mode,
                    sec_per_beat=local_spb,
                )

                if enable_audio_refinement and classical_mode and stroke_dir is None and audio_source is not None and len(group) >= 3:
                    if not audio_load_attempted:
                        audio_load_attempted = True
                        try:
                            from .acoustic_string_prior import _load_audio_mono_native

                            loaded_audio = _load_audio_mono_native(audio_source)
                        except Exception:
                            loaded_audio = None
                    if loaded_audio is not None:
                        stroke_dir = refine_rolled_chord_from_audio(
                            group,
                            loaded_audio[0],
                            loaded_audio[1],
                            sec_per_beat=local_spb,
                        )

                if chord_sym and chord_sym != last_chord:
                    measure_chords[b_key] = chord_sym
                    last_chord = chord_sym

                for n in group:
                    if chord_sym:
                        n.chord_symbol = chord_sym
                    if stroke_dir:
                        n.stroke_direction = stroke_dir

            m.chord_symbols = measure_chords
        return score_ast
