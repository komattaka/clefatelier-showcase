"""
Piano 2-Hand Spatial Dynamic Programming Grand Staff Voice Separator (AR-6).

Implements `docs/algorithms/piano-voice-separation.md`:
- Partitions simultaneous piano notes into Left Hand (`staff=2, voice=2`, Bass) and
  Right Hand (`staff=1, voice=1`, Treble).
- Enforces intra-hand span <= 14 semitones (soft fallback if exceeded), hand monotonicity
  (`min(R) >= min(L)` and `max(R) >= max(L)`), middle-C pitch priors, and lateral continuity.
- Detects > 4-measure register excursions to emit Treble/Bass clef auto-switching hints.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

from .models import FingeredNote, QuantizedNote


@dataclass
class _PartitionCandidate:
    left: List[QuantizedNote]
    right: List[QuantizedNote]
    left_center: Optional[float]
    right_center: Optional[float]
    emission_cost: float


class PianoVoiceSeparator:
    """Separates polyphonic 88-key QuantizedNotes into RH (staff=1) and LH (staff=2)."""

    def __init__(
        self,
        *,
        max_hand_span: int = 14,
        move_weight: float = 0.65,
        slice_window_sec: float = 0.035,
        middle_c_midi: int = 60,
        clef_switch_measures: int = 4,
    ) -> None:
        self.max_hand_span = int(max_hand_span)
        self.move_weight = float(move_weight)
        self.slice_window_sec = float(slice_window_sec)
        self.middle_c_midi = int(middle_c_midi)
        self.clef_switch_measures = int(clef_switch_measures)

    def _group_slices(
        self,
        quantized_notes: List[QuantizedNote],
        *,
        use_acoustic_times: bool,
    ) -> List[List[QuantizedNote]]:
        if not quantized_notes:
            return []
        if use_acoustic_times:
            ordered = sorted(quantized_notes, key=lambda n: (n.start_time_sec, n.pitch_midi))
            slices: List[List[QuantizedNote]] = [[ordered[0]]]
            slice_anchor = float(ordered[0].start_time_sec)
            for qn in ordered[1:]:
                if (float(qn.start_time_sec) - slice_anchor) <= self.slice_window_sec and len(slices[-1]) < 12:
                    slices[-1].append(qn)
                else:
                    slices.append([qn])
                    slice_anchor = float(qn.start_time_sec)
            return slices

        ordered = sorted(quantized_notes, key=lambda n: (n.measure_index, n.beat_position, n.pitch_midi))
        slices = [[ordered[0]]]
        cur_key = (ordered[0].measure_index, round(float(ordered[0].beat_position), 3))
        for qn in ordered[1:]:
            k = (qn.measure_index, round(float(qn.beat_position), 3))
            if k == cur_key and len(slices[-1]) < 12:
                slices[-1].append(qn)
            else:
                slices.append([qn])
                cur_key = k
        return slices

    def _pitch_prior_cost(self, left: List[QuantizedNote], right: List[QuantizedNote]) -> float:
        cost = 0.0
        for qn in left:
            if qn.pitch_midi > 65:
                diff = qn.pitch_midi - 65
                cost += 0.1 * (diff * diff)
        for qn in right:
            if qn.pitch_midi < 55:
                diff = 55 - qn.pitch_midi
                cost += 0.1 * (diff * diff)
        return cost

    def _span_penalty(self, hand_notes: List[QuantizedNote]) -> float:
        if len(hand_notes) <= 1:
            return 0.0
        pitches = [n.pitch_midi for n in hand_notes]
        span = max(pitches) - min(pitches)
        if span <= self.max_hand_span:
            return 0.0
        return 50.0 * float(span - self.max_hand_span)

    def _enumerate_partitions(self, slice_notes: List[QuantizedNote]) -> List[_PartitionCandidate]:
        sorted_notes = sorted(slice_notes, key=lambda n: n.pitch_midi)
        m = len(sorted_notes)
        candidates: List[_PartitionCandidate] = []

        # Enumerate sorted pitch split indices (strictly preserves min(R) >= min(L) and max(R) >= max(L))
        for split_idx in range(m + 1):
            left = sorted_notes[:split_idx]
            right = sorted_notes[split_idx:]
            if left and right:
                if min(n.pitch_midi for n in right) < min(n.pitch_midi for n in left):
                    continue
                if max(n.pitch_midi for n in right) < max(n.pitch_midi for n in left):
                    continue
            l_cent = (sum(n.pitch_midi for n in left) / float(len(left))) if left else None
            r_cent = (sum(n.pitch_midi for n in right) / float(len(right))) if right else None
            emit = self._pitch_prior_cost(left, right) + self._span_penalty(left) + self._span_penalty(right)
            candidates.append(
                _PartitionCandidate(
                    left=left,
                    right=right,
                    left_center=l_cent,
                    right_center=r_cent,
                    emission_cost=emit,
                )
            )

        return candidates

    def separate(
        self,
        quantized_notes: List[QuantizedNote],
        *,
        bpm: float = 120.0,
        beats_per_measure: float = 4.0,
    ) -> List[FingeredNote]:
        """Partition `quantized_notes` into RH (`staff=1, voice=1`) & LH (`staff=2, voice=2`)."""
        if not quantized_notes:
            return []

        has_acoustic_times = any(float(n.start_time_sec) > 0.0 for n in quantized_notes)
        slices = self._group_slices(quantized_notes, use_acoustic_times=has_acoustic_times)
        T = len(slices)

        cands_per_t: List[List[_PartitionCandidate]] = [self._enumerate_partitions(sl) for sl in slices]
        init_left = 48.0
        init_right = 67.0

        # DP tuple: (cum_cost, prev_cand_idx, active_left_center, active_right_center)
        dp: List[List[Tuple[float, int, float, float]]] = []
        dp0: List[Tuple[float, int, float, float]] = []
        for cand in cands_per_t[0]:
            lc = cand.left_center if cand.left_center is not None else init_left
            rc = cand.right_center if cand.right_center is not None else init_right
            move0 = 0.0
            if cand.left_center is not None:
                move0 += 0.25 * self.move_weight * (abs(cand.left_center - init_left) ** 1.4)
            if cand.right_center is not None:
                move0 += 0.25 * self.move_weight * (abs(cand.right_center - init_right) ** 1.4)
            dp0.append((cand.emission_cost + move0, -1, lc, rc))
        dp.append(dp0)

        for t in range(1, T):
            dp_t: List[Tuple[float, int, float, float]] = []
            prev_row = dp[t - 1]
            for cand in cands_per_t[t]:
                best_cost = float("inf")
                best_pi = 0
                best_lc = init_left
                best_rc = init_right
                for pi, (pcost, _, plc, prc) in enumerate(prev_row):
                    trans = 0.0
                    if cand.left_center is not None:
                        trans += self.move_weight * (abs(cand.left_center - plc) ** 1.4)
                    if cand.right_center is not None:
                        trans += self.move_weight * (abs(cand.right_center - prc) ** 1.4)
                    tot = pcost + trans + cand.emission_cost
                    if tot < best_cost:
                        best_cost = tot
                        best_pi = pi
                        best_lc = cand.left_center if cand.left_center is not None else plc
                        best_rc = cand.right_center if cand.right_center is not None else prc
                dp_t.append((best_cost, best_pi, best_lc, best_rc))
            dp.append(dp_t)

        best_last = min(range(len(dp[T - 1])), key=lambda i: dp[T - 1][i][0])
        chosen_idxs = [best_last]
        for t in range(T - 1, 0, -1):
            chosen_idxs.append(dp[t][chosen_idxs[-1]][1])
        chosen_idxs.reverse()

        spb = 60.0 / max(20.0, float(bpm or 120.0))
        beat_ms = spb * 1000.0
        output: List[FingeredNote] = []

        for t, c_idx in enumerate(chosen_idxs):
            cand = cands_per_t[t][c_idx]
            for staff_num, hand_list in ((1, cand.right), (2, cand.left)):
                for qn in hand_list:
                    g_beat = float(qn.measure_index) * float(beats_per_measure) + float(qn.beat_position)
                    start_ms = round(g_beat * beat_ms, 2)
                    dur_ms = round(max(20.0, float(qn.duration_beats) * beat_ms), 2)
                    output.append(
                        FingeredNote(
                            measure_index=int(qn.measure_index),
                            beat_position=float(qn.beat_position),
                            duration_beats=float(qn.duration_beats),
                            pitch_midi=int(qn.pitch_midi),
                            string_index=0,
                            fret=0,
                            finger=0,
                            velocity=float(qn.velocity),
                            is_rest=bool(qn.is_rest),
                            start_time_ms=start_ms,
                            duration_ms=dur_ms,
                            raw_start_time_sec=float(qn.start_time_sec),
                            raw_duration_sec=float(qn.duration_sec),
                            spelled_pitch=qn.spelled_pitch,
                            voice=staff_num,
                            tie_start=bool(qn.tie_start),
                            tie_stop=bool(qn.tie_stop),
                            is_triplet=bool(qn.is_triplet),
                            staff=staff_num,
                        )
                    )

        output.sort(key=lambda fn: (fn.measure_index, fn.beat_position, fn.staff, fn.pitch_midi))
        return output

    def compute_clef_map(self, fingered_notes: List[FingeredNote]) -> Dict[int, Dict[int, str]]:
        """Detect > `clef_switch_measures` excursions above/below Middle C for Staff 2 / Staff 1 clef switches."""
        if not fingered_notes:
            return {}
        max_m = max(int(n.measure_index) for n in fingered_notes)
        by_m_staff: Dict[Tuple[int, int], List[int]] = {}
        for n in fingered_notes:
            st = int(getattr(n, "staff", getattr(n, "voice", 1)) or 1)
            by_m_staff.setdefault((int(n.measure_index), st), []).append(int(n.pitch_midi))

        clef_by_measure: Dict[int, Dict[int, str]] = {m: {1: "G2", 2: "F4"} for m in range(max_m + 1)}

        # Staff 2 above Middle C (> 60) -> Treble Clef (G2) when sustained > 4 consecutive measures
        run_lh_high: List[int] = []
        for m in range(max_m + 1):
            ps = by_m_staff.get((m, 2), [])
            if ps and min(ps) > self.middle_c_midi:
                run_lh_high.append(m)
            else:
                if len(run_lh_high) > self.clef_switch_measures:
                    for rm in run_lh_high:
                        clef_by_measure[rm][2] = "G2"
                run_lh_high = []
        if len(run_lh_high) > self.clef_switch_measures:
            for rm in run_lh_high:
                clef_by_measure[rm][2] = "G2"

        # Staff 1 below Middle C (< 60) -> Bass Clef (F4) when sustained > 4 consecutive measures
        run_rh_low: List[int] = []
        for m in range(max_m + 1):
            ps = by_m_staff.get((m, 1), [])
            if ps and max(ps) < self.middle_c_midi:
                run_rh_low.append(m)
            else:
                if len(run_rh_low) > self.clef_switch_measures:
                    for rm in run_rh_low:
                        clef_by_measure[rm][1] = "F4"
                run_rh_low = []
        if len(run_rh_low) > self.clef_switch_measures:
            for rm in run_rh_low:
                clef_by_measure[rm][1] = "F4"

        return clef_by_measure
