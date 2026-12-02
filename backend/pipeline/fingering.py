"""
Ergonomic Guitar Fingering & Fretboard Optimizer (AR3-3 Stateful Anchor + GuitarSet Train Priors)

Uses Dynamic Programming / Viterbi Algorithm combining:
1. Biomechanical physical constraints (no duplicate strings in a chord, max hand stretch <= max_hand_span,
   24-fret standard guitar compass [40, 88]).
2. Stateful left-hand anchor position (`anchor_fret`) preserved across open-string (`fret == 0`) plucks.
3. Context-conditioned empirical emission priors P(string, fret | pitch_midi, register_context),
   intra-chord pair priors P(s1, f1, s2, f2 | p1, p2), and bigram transition priors P(s_t, f_t | s_{t-1}, f_{t-1})
   learned strictly from GuitarSet `train` (240 tracks, Performers 00-03, 43,508 notes) and calibrated on
   GuitarSet `validation` (60 tracks, Performer 04).
"""

from __future__ import annotations

import itertools
import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple, Union

from .models import FingeredNote, FretPosition, QuantizedNote, TuningConfig

_PRIORS_PATH: Optional[Path] = None
_MOE_PRIORS_PATH: Optional[Path] = None
_CACHED_PRIORS: Optional[Dict[str, Any]] = None
_CACHED_MOE_PRIORS: Optional[Dict[str, Any]] = None


def _load_json_cached(path: Optional[Path]) -> Dict[str, Any]:
    if path is not None and path.is_file():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _load_guitarset_priors() -> Dict[str, Any]:
    global _CACHED_PRIORS
    if _CACHED_PRIORS is None:
        _CACHED_PRIORS = _load_json_cached(_PRIORS_PATH)
    return _CACHED_PRIORS


def _load_position_moe_priors() -> Dict[str, Any]:
    """Loads train-only latent position MoE priors for GuitarSet/acoustic mode."""
    global _CACHED_MOE_PRIORS
    if _CACHED_MOE_PRIORS is None:
        _CACHED_MOE_PRIORS = _load_json_cached(_MOE_PRIORS_PATH)
    return _CACHED_MOE_PRIORS


class FretboardModel:
    """Represents a physical guitar fretboard and valid position lookup."""

    def __init__(self, tuning: TuningConfig, max_frets: int = 24):
        self.tuning = tuning
        self.max_frets = max_frets
        # string_midi_notes is ordered String 1 (highest E4=64) to String 6 (lowest E2=40)
        self.string_base_pitches = {
            i + 1: tuning.string_midi_notes[i] for i in range(len(tuning.string_midi_notes))
        }

    def get_valid_positions(self, pitch_midi: int) -> List[FretPosition]:
        """Finds all standard (string, fret) coordinates that can produce the given pitch."""
        positions: List[FretPosition] = []
        for string_idx, base_pitch in self.string_base_pitches.items():
            fret = pitch_midi - base_pitch
            if 0 <= fret <= self.max_frets:
                finger = 0 if fret == 0 else min(4, max(1, ((fret - 1) % 4) + 1))
                positions.append(
                    FretPosition(
                        string_index=string_idx,
                        fret=fret,
                        finger=finger,
                    )
                )
        return positions

    def get_harmonic_positions(
        self,
        pitch_midi: int,
        include_artificial: bool = True,
    ) -> List[FretPosition]:
        """
        Finds natural and artificial harmonic coordinates that produce `pitch_midi`:
        - Natural Harmonics (`harmonic_type="natural"`):
          * +12 semitones (2nd partial, octave) at node fret 12
          * +19 semitones (3rd partial, octave + 5th) at node fret 7
          * +24 semitones (4th partial, 2 octaves) at node fret 5
          * +28 semitones (5th partial, 2 octaves + major 3rd) at node fret 4 (and 9)
        - Artificial Harmonics (`harmonic_type="artificial"`):
          * 12-fret octave artificial harmonic: left hand frets `f = pitch_midi - base_pitch - 12`
            (`1 <= f <= 12`), right hand touches `f + 12` and plucks (`harmonic_fret = f + 12`).
          * 19-semitone (7-fret) artificial harmonic: left hand frets `f = pitch_midi - base_pitch - 19`
            (`1 <= f <= 12`), right hand touches `f + 7` (`harmonic_fret = f + 7`).
          * 24-semitone (5-fret) artificial harmonic: left hand frets `f = pitch_midi - base_pitch - 24`
            (`1 <= f <= 12`), right hand touches `f + 5` (`harmonic_fret = f + 5`).
        """
        harmonics: List[FretPosition] = []
        natural_nodes = {
            12: [12],
            19: [7],
            24: [5],
            28: [4, 9],
        }
        for string_idx, base_pitch in self.string_base_pitches.items():
            diff = pitch_midi - base_pitch
            if diff in natural_nodes:
                for node_fret in natural_nodes[diff]:
                    harmonics.append(
                        FretPosition(
                            string_index=string_idx,
                            fret=node_fret,
                            finger=0,
                            is_harmonic=True,
                            harmonic_type="natural",
                            harmonic_fret=node_fret,
                        )
                    )
            if include_artificial:
                for semitone_shift, node_offset in ((12, 12), (19, 7), (24, 5)):
                    stopped_fret = diff - semitone_shift
                    if 1 <= stopped_fret <= 12 and (stopped_fret + node_offset) <= self.max_frets:
                        finger = min(4, max(1, ((stopped_fret - 1) % 4) + 1))
                        harmonics.append(
                            FretPosition(
                                string_index=string_idx,
                                fret=stopped_fret,
                                finger=finger,
                                is_harmonic=True,
                                harmonic_type="artificial",
                                harmonic_fret=stopped_fret + node_offset,
                            )
                        )
        return harmonics


def get_hand_position_range(fret: int) -> Tuple[int, int]:
    """Returns the 4-fret span of the hand centered/anchored around a given fret."""
    if fret <= 0:
        return (0, 0)
    anchor = max(1, fret - 1)
    return (anchor, anchor + 3)


def calculate_slice_internal_cost(positions: List[FretPosition], max_hand_span: int = 5) -> float:
    """Calculates the physical biomechanical strain of playing multiple notes simultaneously."""
    if not positions:
        return 0.0

    if len(positions) == 1:
        p = positions[0]
        cost = 0.0
        if p.fret > 15:
            cost += (p.fret - 15) * 4.0
        return cost

    # 1. Hard physical constraint: Two simultaneous notes CANNOT share the same string
    strings_used = [p.string_index for p in positions]
    if len(strings_used) != len(set(strings_used)):
        return 100000.0

    # 2. Fret span stretch penalty (ignoring open strings)
    fretted_frets = [p.fret for p in positions if p.fret > 0]
    if not fretted_frets:
        return 0.0

    min_fret = min(fretted_frets)
    max_fret = max(fretted_frets)
    span = max_fret - min_fret

    if span <= 3:
        span_cost = 0.0
    elif span == 4:
        span_cost = 1.5 if max_hand_span >= 4 else 100.0
    elif span == 5:
        span_cost = 6.0 if max_hand_span >= 5 else 100.0
    else:
        span_cost = 100.0 + (span - max_hand_span) * 50.0

    # 3. Ultra-high position penalty for chords (above fret 15, or bass strings 5-6 above fret 11 in chords)
    avg_fret = sum(fretted_frets) / len(fretted_frets)
    high_fret_penalty = max(0.0, avg_fret - 15.0) * 4.0
    for p in positions:
        if not p.is_harmonic and p.string_index >= 5 and p.fret >= 12:
            high_fret_penalty += (p.fret - 11) * 3.5

    return span_cost + high_fret_penalty


def calculate_transition_cost(
    state_a: List[FretPosition],
    state_b: List[FretPosition],
    prev_anchor_fret: Optional[float] = None,
) -> float:
    """Biomechanical cost function C(S_t, S_{t+1}) between consecutive time slices."""
    frets_a = [p.fret for p in state_a if p.fret > 0]
    frets_b = [p.fret for p in state_b if p.fret > 0]

    anchor_a = (
        prev_anchor_fret
        if (prev_anchor_fret is not None and prev_anchor_fret > 0)
        else ((sum(frets_a) / len(frets_a)) if frets_a else 0.0)
    )
    anchor_b = (sum(frets_b) / len(frets_b)) if frets_b else anchor_a

    cost = 0.0
    if anchor_a > 0 and frets_b:
        shift = abs(anchor_b - anchor_a)
        if shift <= 3.0:
            cost += shift * 0.25
        elif shift <= 5.0:
            cost += 0.75 + (shift - 3.0) * 0.6
        else:
            cost += 1.95 + ((shift - 5.0) ** 1.3) * 0.9
    elif not frets_a and not frets_b:
        cost += 0.0
    else:
        cost += 0.15

    return max(0.0, cost)


_STANDARD_TUNING_MIDI = [64, 59, 55, 50, 45, 40]


def _build_coord_priors(priors: Dict[str, Any]) -> Dict[Tuple[int, int], float]:
    """Aggregates marginal empirical counts over physical `(string_index, fret)` coordinates."""
    coord_counts: Dict[Tuple[int, int], float] = {}
    for _pitch_str, sf_map in (priors.get("unary_global", {}) or {}).items():
        if not isinstance(sf_map, dict):
            continue
        for sf_key, cnt in sf_map.items():
            try:
                s_str, f_str = str(sf_key).split(",", 1)
                key = (int(s_str), int(f_str))
                coord_counts[key] = coord_counts.get(key, 0.0) + float(cnt)
            except Exception:
                continue
    return coord_counts


class FingeringOptimizer:
    """Dynamic Programming / Viterbi Optimizer for guitar tablature generation (AR3-3)."""

    def __init__(
        self,
        tuning: TuningConfig,
        max_hand_span: int = 5,
        max_candidates: int = 48,
        sort_candidates_by_cost: bool = True,
        unary_weight: float = 1.5,
        pair_weight: float = 2.0,
        transition_weight: float = 1.2,
        shift_weight: float = 0.4,
        acoustic_slice_window_sec: float = 0.035,
        style: str = "guitarset",
        acoustic_string_weight: float = 0.0,
        ring_out_penalty: float = 0.0,
        classical_sustain_penalty: float = 2.5,
        moe_enabled: bool = True,
        moe_ac_prop_weight: float = 12.0,
        moe_hmm_switch_penalty: float = 55.0,
        moe_prior_weight: float = 5.0,
        moe_global_pair_weight: float = 1.5,
        moe_ctx_anchor_weight: float = 0.0,
        moe_include_baseline_expert: bool = False,
        moe_overlap_poly_threshold: float = 0.30,
        moe_solo_box_penalty: float = 0.30,
        moe_open_regime_penalty: float = 3.0,
        moe_lam_solo: float = 0.60,
        moe_lam_comp: float = 0.0,
        moe_soft_temp: float = 0.80,
        moe_section_window: int = 16,
        classical_moe_med_thresh: float = 5.5,
        classical_moe_mu_pull: float = 0.14,
        classical_moe_upper_scale: float = 0.8,
        classical_moe_window: int = 20,
    ):
        self.fretboard = FretboardModel(tuning, max_frets=24)
        self.max_hand_span = max_hand_span
        self.max_candidates = max_candidates
        self.sort_candidates_by_cost = sort_candidates_by_cost
        self.unary_weight = float(unary_weight)
        self.pair_weight = float(pair_weight)
        self.transition_weight = float(transition_weight)
        self.shift_weight = float(shift_weight)
        self.acoustic_slice_window_sec = float(acoustic_slice_window_sec)
        self.style = str(style or "guitarset").lower().strip()
        self.acoustic_string_weight = float(acoustic_string_weight)
        self.ring_out_penalty = float(ring_out_penalty)
        self.classical_sustain_penalty = float(classical_sustain_penalty)
        self.moe_enabled = bool(moe_enabled)
        self.moe_ac_prop_weight = float(moe_ac_prop_weight)
        self.moe_hmm_switch_penalty = float(moe_hmm_switch_penalty)
        self.moe_prior_weight = float(moe_prior_weight)
        self.moe_global_pair_weight = float(moe_global_pair_weight)
        self.moe_ctx_anchor_weight = float(moe_ctx_anchor_weight)
        self.moe_include_baseline_expert = bool(moe_include_baseline_expert)
        self.moe_overlap_poly_threshold = float(moe_overlap_poly_threshold)
        self.moe_solo_box_penalty = float(moe_solo_box_penalty)
        self.moe_open_regime_penalty = float(moe_open_regime_penalty)
        self.moe_lam_solo = max(0.0, min(1.0, float(moe_lam_solo)))
        self.moe_lam_comp = max(0.0, min(1.0, float(moe_lam_comp)))
        self.moe_soft_temp = max(1e-3, float(moe_soft_temp))
        self.moe_section_window = int(moe_section_window)
        self.classical_moe_med_thresh = float(classical_moe_med_thresh)
        self.classical_moe_mu_pull = float(classical_moe_mu_pull)
        self.classical_moe_upper_scale = float(classical_moe_upper_scale)
        self.classical_moe_window = max(4, int(classical_moe_window))
        self.last_viterbi_cost: float = 0.0
        self.last_moe_summary: Dict[str, Any] = {}
        self._priors = {} if self.style == "classical" else _load_guitarset_priors()
        self._moe_priors = {} if self.style == "classical" else _load_position_moe_priors()
        self._uniform_shift = self._compute_uniform_shift()
        self._coord_priors = _build_coord_priors(self._priors) if self._priors else {}

    def _is_standard_tuning(self) -> bool:
        return list(self.fretboard.tuning.string_midi_notes) == _STANDARD_TUNING_MIDI

    def _compute_uniform_shift(self) -> Optional[int]:
        """Returns integer semitone shift relative to Standard EADGBE if all 6 strings shift uniformly (e.g., Capo), else None."""
        notes = list(self.fretboard.tuning.string_midi_notes)
        if len(notes) != len(_STANDARD_TUNING_MIDI):
            return None
        diffs = {int(notes[i]) - int(_STANDARD_TUNING_MIDI[i]) for i in range(6)}
        if len(diffs) == 1:
            return next(iter(diffs))
        return None

    def _unary_nll(
        self,
        pitch: int,
        pos: FretPosition,
        ctx: Tuple[int, int, int, int, int],
        n_cand: int,
    ) -> float:
        if not self._priors:
            return pos.fret * 0.15

        if self._uniform_shift is None:
            # Non-uniform alternate tunings (Drop D, DADGAD, Open G): score physical (string, fret) ergonomics
            # from empirical open-string / low-position distributions in GuitarSet train priors.
            valid = self.fretboard.get_valid_positions(pitch)
            cand_w = self._coord_priors.get((pos.string_index, pos.fret), 0.0) + 1.0
            tot_w = sum(self._coord_priors.get((c.string_index, c.fret), 0.0) + 1.0 for c in valid)
            if (pos.string_index, pos.fret) not in {(c.string_index, c.fret) for c in valid}:
                tot_w += cand_w
            prob = cand_w / max(1.0, tot_w)
            return -math.log(max(1e-4, prob)) + max(0, pos.fret - 5) * 0.25

        eff_pitch = int(pitch) - int(self._uniform_shift)
        p_str = str(eff_pitch)
        sf_key = f"{pos.string_index},{pos.fret}"
        c4_key = f"{ctx[0]},{ctx[1]},{ctx[2]},{ctx[3]},{ctx[4]}"
        c2_key = f"{ctx[0]},{ctx[1]},{ctx[4]}"

        cg = self._priors.get("unary_global", {}).get(p_str, {})
        c2 = self._priors.get("unary_ctx2", {}).get(p_str, {}).get(c2_key, {})
        c4 = self._priors.get("unary_ctx4", {}).get(p_str, {}).get(c4_key, {})

        tot_g = sum(cg.values())
        p_g = (cg.get(sf_key, 0) + 0.5) / (tot_g + 0.5 * max(1, n_cand))
        if c2:
            tot_2 = sum(c2.values())
            p_2 = (c2.get(sf_key, 0) + 1.0 * p_g) / (tot_2 + 1.0)
        else:
            p_2 = p_g
        if c4:
            tot_4 = sum(c4.values())
            p_4 = (c4.get(sf_key, 0) + 2.0 * p_2) / (tot_4 + 2.0)
        else:
            p_4 = p_2
        return -math.log(max(1e-4, p_4))

    @staticmethod
    def _classical_note_cost(pos: FretPosition) -> float:
        """Ergonomic classical guitar note preference: open strings + smooth mid/high position transitions."""
        if pos.harmonic_type == "natural":
            return 0.4
        if pos.is_harmonic:
            node_off = (int(pos.harmonic_fret) - int(pos.fret)) if pos.harmonic_fret is not None else 12
            return 0.6 if node_off == 12 else (2.2 if node_off == 7 else 2.8)
        f = int(pos.fret)
        if f == 0:
            return -0.30
        c = 0.15 * f
        if int(pos.string_index) >= 4:
            c += 0.12 * f
        if f > 5:
            c += 0.20 * (f - 5)
        return c

    def _classical_note_cost_section(
        self,
        pos: FretPosition,
        w_upper: float = 0.0,
        mu_target: float = 2.0,
    ) -> float:
        """Blends open-position classical cost with upper-position cantabile expert cost."""
        c_low = self._classical_note_cost(pos)
        if w_upper <= 0.02 or pos.is_harmonic:
            return c_low
        f = int(pos.fret)
        c_up = -0.15 if f == 0 else (0.05 * f + self.classical_moe_mu_pull * abs(f - mu_target))
        return (1.0 - w_upper) * c_low + w_upper * c_up

    @staticmethod
    def _harmonic_cost(pos: FretPosition, fallback: bool = False) -> float:
        if pos.harmonic_type == "natural":
            return 1.2 if fallback else 0.4
        if pos.is_harmonic:
            node_off = (int(pos.harmonic_fret) - int(pos.fret)) if pos.harmonic_fret is not None else 12
            if fallback:
                return 1.8 if node_off == 12 else (3.2 if node_off == 7 else 3.8)
            return 0.6 if node_off == 12 else (2.2 if node_off == 7 else 2.8)
        return 0.0

    def _slice_emission_cost(
        self,
        pitches: List[int],
        state: List[FretPosition],
        ctx: Tuple[int, int, int, int, int],
        n_cands_per_pitch: List[int],
        use_priors: bool,
        classical_section_weight: Optional[Tuple[float, float]] = None,
    ) -> float:
        bio_cost = calculate_slice_internal_cost(state, max_hand_span=self.max_hand_span)
        if bio_cost >= 100.0:
            return bio_cost

        if self.style == "classical":
            if classical_section_weight is not None:
                w_up, mu_sec = classical_section_weight
                cost = bio_cost + sum(
                    self._classical_note_cost_section(pos, w_up, mu_sec) for pos in state
                )
            else:
                cost = bio_cost + sum(self._classical_note_cost(pos) for pos in state)
            if len(state) >= 2:
                for i in range(len(state)):
                    for j in range(i + 1, len(state)):
                        if state[i].string_index < state[j].string_index:
                            cost += 8.0
            return cost

        if not use_priors:
            # First-position ergonomic preference for short synthetic snippets without priors
            frets = [p.fret for p in state if p.fret > 0]
            return bio_cost + sum(max(0, f - 4) * 0.8 + f * 0.05 for f in frets)

        cost = bio_cost
        for p, pos, n_cand in zip(pitches, state, n_cands_per_pitch):
            cost += self.unary_weight * self._unary_nll(p, pos, ctx, n_cand)
            cost += self._harmonic_cost(pos, fallback=False)

        if len(state) >= 2:
            pair_map = self._priors.get("pair_counts", {})
            shift = self._uniform_shift
            for i in range(len(state)):
                for j in range(i + 1, len(state)):
                    if shift is not None:
                        pk = f"{int(pitches[i]) - shift},{int(pitches[j]) - shift}"
                        pc = pair_map.get(pk)
                        if pc:
                            sfk = f"{state[i].string_index},{state[i].fret},{state[j].string_index},{state[j].fret}"
                            tot = sum(pc.values())
                            prob = (pc.get(sfk, 0) + 0.2) / (tot + 1.2)
                            cost += self.pair_weight * (-math.log(max(1e-4, prob)))
                    # Lower pitch should reside on a thicker string (higher string_index)
                    if state[i].string_index < state[j].string_index:
                        cost += 8.0
        return cost

    def _step_transition_cost(
        self,
        prev_fretted_state: List[FretPosition],
        prev_anchor: float,
        curr_state: List[FretPosition],
        use_priors: bool,
    ) -> float:
        if self.style == "classical":
            curr_frets = [p.fret for p in curr_state if p.fret > 0]
            if not curr_frets:
                return 0.05
            if prev_anchor > 0:
                curr_anchor = sum(curr_frets) / len(curr_frets)
                return 0.60 * abs(curr_anchor - prev_anchor)
            return 0.10

        if not use_priors:
            return calculate_transition_cost(prev_fretted_state, curr_state, prev_anchor_fret=prev_anchor)

        curr_frets = [p.fret for p in curr_state if p.fret > 0]
        if not curr_frets:
            # Plucking an open string requires zero left-hand movement from the current anchor
            return 0.05

        trans_map = self._priors.get("trans_sf", {})
        n_pairs = 0
        emp_nll = 0.0
        fretted_prev = [p for p in prev_fretted_state if p.fret > 0] or prev_fretted_state
        for p1 in fretted_prev:
            k1 = f"{p1.string_index},{p1.fret}"
            tc = trans_map.get(k1)
            tot = sum(tc.values()) if tc else 0
            for p2 in curr_state:
                if tot > 0:
                    k2 = f"{p2.string_index},{p2.fret}"
                    prob = (tc.get(k2, 0) + 0.2) / (tot + 4.0)
                    emp_nll += -math.log(max(1e-4, prob))
                else:
                    emp_nll += 3.0
                n_pairs += 1

        cost = self.transition_weight * (emp_nll / n_pairs) if n_pairs > 0 else 0.0
        if prev_anchor > 0:
            curr_anchor = sum(curr_frets) / len(curr_frets)
            cost += self.shift_weight * abs(curr_anchor - prev_anchor)
        return cost

    def _group_into_slices(
        self,
        quantized_notes: List[QuantizedNote],
        use_acoustic_slices: bool,
    ) -> List[List[QuantizedNote]]:
        if use_acoustic_slices:
            sorted_n = sorted(
                quantized_notes,
                key=lambda n: (n.start_time_sec, n.pitch_midi, -n.velocity),
            )
            slices: List[List[QuantizedNote]] = []
            for n in sorted_n:
                same_arp_chord = (
                    bool(slices)
                    and getattr(n, "stroke_direction", None) in ("arpeggio_up", "arpeggio_down")
                    and getattr(slices[-1][0], "stroke_direction", None) == getattr(n, "stroke_direction", None)
                    and n.measure_index == slices[-1][0].measure_index
                    and abs(float(n.beat_position) - float(slices[-1][0].beat_position)) < 1e-3
                    and not any(x.pitch_midi == n.pitch_midi for x in slices[-1])
                    and len(slices[-1]) < 6
                )
                if same_arp_chord:
                    slices[-1].append(n)
                elif (
                    not slices
                    or (n.start_time_sec - slices[-1][0].start_time_sec) > self.acoustic_slice_window_sec
                    or any(x.pitch_midi == n.pitch_midi for x in slices[-1])
                    or len(slices[-1]) >= 6
                ):
                    slices.append([n])
                else:
                    slices[-1].append(n)
            for idx in range(len(slices)):
                slices[idx].sort(key=lambda x: x.pitch_midi)
            return slices

        # Fallback for synthetic grid-only QuantizedNote inputs (start_time_sec == 0)
        time_slices: Dict[Tuple[int, float], List[QuantizedNote]] = {}
        for note in quantized_notes:
            key = (note.measure_index, note.beat_position)
            if key not in time_slices:
                time_slices[key] = []
            time_slices[key].append(note)

        result: List[List[QuantizedNote]] = []
        for key in sorted(time_slices.keys()):
            raw_slice = time_slices[key]
            pitch_dict: Dict[int, QuantizedNote] = {}
            for n in raw_slice:
                if n.pitch_midi not in pitch_dict or n.velocity > pitch_dict[n.pitch_midi].velocity:
                    pitch_dict[n.pitch_midi] = n
            result.append(sorted(pitch_dict.values(), key=lambda n: n.pitch_midi)[:6])
        return result

    @staticmethod
    def _compute_slice_context(
        slices: List[List[QuantizedNote]],
        t: int,
        poly_ratio: float,
        pitch_shift: int = 0,
    ) -> Tuple[int, int, int, int, int]:
        mode_bin = 1 if poly_ratio > 0.18 else 0
        is_chord = 1 if len(slices[t]) >= 2 else 0
        lo = max(0, t - 8)
        hi = min(len(slices), t + 9)
        win_pitches = [int(n.pitch_midi) - int(pitch_shift) for s in slices[lo:hi] for n in s]
        min_p = min(win_pitches)
        max_p = max(win_pitches)
        mean_p = sum(win_pitches) / len(win_pitches)
        min_bin = 0 if min_p <= 47 else (1 if min_p <= 54 else 2)
        max_bin = 0 if max_p <= 63 else (1 if max_p <= 70 else 2)
        mean_bin = 0 if mean_p <= 54 else (1 if mean_p <= 61 else 2)
        return (mode_bin, is_chord, min_bin, max_bin, mean_bin)

    @staticmethod
    def _normalize_pinned_positions(
        pinned_positions: Optional[
            Union[Dict[Tuple[int, float, int], Tuple[int, int]], Sequence[Dict[str, Any]]]
        ],
    ) -> List[Tuple[int, float, int, int, int, Optional[float]]]:
        """Normalizes dict or list-of-dict pin entries into `(m, beat, pitch, string, fret, raw_sec)`."""
        if not pinned_positions:
            return []
        entries: List[Tuple[int, float, int, int, int, Optional[float]]] = []
        if isinstance(pinned_positions, dict):
            for key, val in pinned_positions.items():
                if not isinstance(key, (tuple, list)) or len(key) < 3 or not isinstance(val, (tuple, list)) or len(val) < 2:
                    continue
                entries.append(
                    (int(key[0]), float(key[1]), int(key[2]), int(val[0]), int(val[1]), None)
                )
            return entries

        for item in pinned_positions:
            if not isinstance(item, dict):
                continue
            raw_sec_val = item.get("raw_start_time_sec")
            raw_sec = float(raw_sec_val) if raw_sec_val is not None else None
            entries.append(
                (
                    int(item["measure_index"]),
                    float(item.get("beat_position", 0.0)),
                    int(item["pitch_midi"]),
                    int(item["string_index"]),
                    int(item["fret"]),
                    raw_sec,
                )
            )
        return entries

    @staticmethod
    def _match_pin_for_note(
        note: Any,
        pins: Sequence[Tuple[int, float, int, int, int, Optional[float]]],
    ) -> Optional[Tuple[int, int]]:
        """Matches a pin first by `(raw_start_time_sec, pitch_midi)` then by `(measure_index, beat_position, pitch_midi)`."""
        if not pins:
            return None
        note_pitch = int(getattr(note, "pitch_midi", -1))
        note_sec = float(getattr(note, "start_time_sec", getattr(note, "raw_start_time_sec", 0.0)) or 0.0)
        if note_sec > 0.0:
            best_dt = 0.0251
            best_pos: Optional[Tuple[int, int]] = None
            for _m, _b, p_midi, s_idx, f_idx, p_sec in pins:
                if p_sec is not None and p_sec > 0.0 and p_midi == note_pitch:
                    dt = abs(note_sec - p_sec)
                    if dt <= 0.025 and dt < best_dt:
                        best_dt = dt
                        best_pos = (s_idx, f_idx)
            if best_pos is not None:
                return best_pos

        note_m = int(getattr(note, "measure_index", -1))
        note_b = float(getattr(note, "beat_position", 0.0))
        best_db = 0.0301
        best_grid_pos: Optional[Tuple[int, int]] = None
        for p_m, p_b, p_midi, s_idx, f_idx, _p_sec in pins:
            if p_m == note_m and p_midi == note_pitch:
                db = abs(note_b - p_b)
                if db <= 0.03 and db < best_db:
                    best_db = db
                    best_grid_pos = (s_idx, f_idx)
        return best_grid_pos

    def _build_slice_ring_preds(
        self,
        slices: List[List[QuantizedNote]],
        has_acoustic_times: bool,
        beats_per_measure: Optional[float],
        ring_out_links: Optional[Dict[Tuple[float, int], List[Tuple[float, int]]]],
    ) -> Tuple[List[List[Tuple[int, int, int, float]]], bool]:
        """Collects same-string ring-out / classical sustain predecessor links per slice."""
        T = len(slices)
        use_ring_out = bool(ring_out_links) and self.ring_out_penalty > 0.0
        use_classical_sustain = (
            self.style == "classical" and float(getattr(self, "classical_sustain_penalty", 0.0)) > 0.0
        )
        slice_ring_preds: List[List[Tuple[int, int, int, float]]] = [[] for _ in range(T)]
        if use_ring_out and ring_out_links is not None:
            note_key_to_slice: Dict[Tuple[float, int], Tuple[int, int]] = {}
            for t_s, sl in enumerate(slices):
                for n_i, qn in enumerate(sl):
                    note_key_to_slice[(round(float(qn.start_time_sec), 4), int(qn.pitch_midi))] = (t_s, n_i)
            for t_s, sl in enumerate(slices):
                for j_idx, qn in enumerate(sl):
                    kj = (round(float(qn.start_time_sec), 4), int(qn.pitch_midi))
                    for ki in ring_out_links.get(kj, ()):
                        if ki in note_key_to_slice:
                            prev_t, prev_n_idx = note_key_to_slice[ki]
                            if 0 <= prev_t < t_s:
                                slice_ring_preds[t_s].append(
                                    (j_idx, prev_t, prev_n_idx, float(self.ring_out_penalty))
                                )
        if use_classical_sustain:
            inferred_bpms = (
                float(beats_per_measure)
                if beats_per_measure is not None
                else (4.0 if max((float(n.beat_position) for sl in slices for n in sl), default=3.0) >= 3.0 else 3.0)
            )
            cls_pen = float(self.classical_sustain_penalty)
            for t_s, sl in enumerate(slices):
                for j_idx, qn in enumerate(sl):
                    s_cur = (
                        float(qn.start_time_sec)
                        if has_acoustic_times
                        else float(qn.measure_index) * inferred_bpms + float(qn.beat_position)
                    )
                    for prev_t in range(max(0, t_s - 6), t_s):
                        for prev_n_idx, pn in enumerate(slices[prev_t]):
                            if int(pn.pitch_midi) == int(qn.pitch_midi):
                                continue
                            e_prev = (
                                float(pn.start_time_sec) + max(0.05, float(pn.duration_sec or 0.05))
                                if has_acoustic_times
                                else float(pn.measure_index) * inferred_bpms
                                + float(pn.beat_position)
                                + max(0.05, float(pn.duration_beats))
                            )
                            if e_prev > s_cur + 0.05:
                                slice_ring_preds[t_s].append((j_idx, prev_t, prev_n_idx, cls_pen))
        return slice_ring_preds, (self.ring_out_penalty > 0.0 or use_classical_sustain)

    def _resolve_slice_pos_lists(
        self,
        notes_in_slice: List[QuantizedNote],
        norm_pins: Sequence[Tuple[int, float, int, int, int, Optional[float]]],
        clamped_note_targets: Set[Tuple[float, int, float, int]],
    ) -> Tuple[List[List[FretPosition]], Dict[int, FretPosition]]:
        """Resolves candidate FretPositions per note in a slice while enforcing AR5-8U pins."""
        pitches = [n.pitch_midi for n in notes_in_slice]
        min_slice_pitch = min(pitches)
        max_slice_pitch = max(pitches)
        wide_chord = len(pitches) >= 2 and (max_slice_pitch >= 76 and (max_slice_pitch - min_slice_pitch) >= 20)
        pos_lists: List[List[FretPosition]] = []
        pinned_map_in_slice: Dict[int, FretPosition] = {}
        claimed_pin_strings: Set[int] = set()
        for j_idx, (qn, p) in enumerate(zip(notes_in_slice, pitches)):
            base_pos = self.fretboard.get_valid_positions(p)
            if wide_chord and p >= 74:
                base_pos = base_pos + self.fretboard.get_harmonic_positions(p, include_artificial=True)
            elif p >= 79:
                base_pos = base_pos + self.fretboard.get_harmonic_positions(p, include_artificial=False)
            if norm_pins:
                matched_pin = self._match_pin_for_note(qn, norm_pins)
                if matched_pin is not None:
                    pin_s, pin_f = matched_pin
                    if pin_s not in claimed_pin_strings:
                        matched_pos = next(
                            (pos for pos in base_pos if pos.string_index == pin_s and pos.fret == pin_f),
                            None,
                        )
                        if matched_pos is None:
                            harm_pos = self.fretboard.get_harmonic_positions(p, include_artificial=True)
                            matched_pos = next(
                                (pos for pos in harm_pos if pos.string_index == pin_s and pos.fret == pin_f),
                                None,
                            )
                        if matched_pos is not None:
                            claimed_pin_strings.add(pin_s)
                            pinned_map_in_slice[j_idx] = matched_pos
                            base_pos = [matched_pos]
                            clamped_note_targets.add(
                                (
                                    round(float(qn.start_time_sec), 4),
                                    int(qn.measure_index),
                                    round(float(qn.beat_position), 3),
                                    int(qn.pitch_midi),
                                )
                            )
            pos_lists.append(base_pos)
        return pos_lists, pinned_map_in_slice

    def _run_viterbi_dp(
        self,
        slice_candidate_states: List[List[Tuple[float, List[FretPosition]]]],
        slice_ring_preds: List[List[Tuple[int, int, int, float]]],
        use_ring_constraint: bool,
        default_init_anchor: float,
        step_trans_fn: Any,
    ) -> Tuple[List[List[Tuple[float, int, float, List[FretPosition]]]], List[int], float]:
        """Executes forward Viterbi DP with stateful anchor + ring-out lookback and backtraces optimal indices."""
        T = len(slice_candidate_states)
        dp: List[List[Tuple[float, int, float, List[FretPosition]]]] = []
        dp_0: List[Tuple[float, int, float, List[FretPosition]]] = []
        for sc, state in slice_candidate_states[0]:
            frets = [p.fret for p in state if p.fret > 0]
            anc = (sum(frets) / len(frets)) if frets else default_init_anchor
            dp_0.append((sc, -1, anc, state))
        dp.append(dp_0)

        def _trace_string_at(step_idx: int, cand_idx: int, target_t: int, note_pos_idx: int) -> Optional[int]:
            cur_t = step_idx
            cur_ci = cand_idx
            while cur_t > target_t and cur_t > 0:
                cur_ci = dp[cur_t][cur_ci][1]
                cur_t -= 1
            if cur_t == target_t and 0 <= cur_ci < len(slice_candidate_states[target_t]):
                st_target = slice_candidate_states[target_t][cur_ci][1]
                if 0 <= note_pos_idx < len(st_target):
                    return st_target[note_pos_idx].string_index
            return None

        for t in range(1, T):
            prev_cands = slice_candidate_states[t - 1]
            curr_cands = slice_candidate_states[t]
            preds_t = slice_ring_preds[t]
            dp_t: List[Tuple[float, int, float, List[FretPosition]]] = []

            prev_pred_strings: List[List[Tuple[int, int, float]]] = []
            if preds_t and use_ring_constraint:
                for p_idx in range(len(prev_cands)):
                    pairs: List[Tuple[int, int, float]] = []
                    for j_idx, pt, pni, pen_val in preds_t:
                        s_prev = _trace_string_at(t - 1, p_idx, pt, pni)
                        if s_prev is not None:
                            pairs.append((j_idx, s_prev, pen_val))
                    prev_pred_strings.append(pairs)

            for sc, curr_state in curr_cands:
                curr_frets = [p.fret for p in curr_state if p.fret > 0]
                best_cost = float("inf")
                best_prev_idx = 0
                best_anchor = default_init_anchor
                best_fretted_state = curr_state

                for prev_idx, _ in enumerate(prev_cands):
                    prev_cost, _, prev_anchor, prev_fretted_state = dp[t - 1][prev_idx]
                    trans_cost = step_trans_fn(t, prev_fretted_state, prev_anchor, curr_state)
                    if preds_t and use_ring_constraint:
                        for j_idx, s_ring, pen_val in prev_pred_strings[prev_idx]:
                            if curr_state[j_idx].string_index == s_ring:
                                trans_cost += pen_val
                    total_cost = prev_cost + trans_cost + sc
                    if total_cost < best_cost:
                        best_cost = total_cost
                        best_prev_idx = prev_idx
                        if curr_frets:
                            c_anc = sum(curr_frets) / len(curr_frets)
                            best_anchor = 0.7 * c_anc + 0.3 * prev_anchor
                            best_fretted_state = curr_state
                        else:
                            best_anchor = prev_anchor
                            best_fretted_state = prev_fretted_state

                dp_t.append((best_cost, best_prev_idx, best_anchor, best_fretted_state))
            dp.append(dp_t)

        best_final_idx = min(range(len(dp[T - 1])), key=lambda i: dp[T - 1][i][0])
        optimal_state_indices = [best_final_idx]
        for t in range(T - 1, 0, -1):
            prev_idx = dp[t][optimal_state_indices[-1]][1]
            optimal_state_indices.append(prev_idx)
        optimal_state_indices.reverse()

        accumulated_trans_cost = 0.0
        for t in range(1, T):
            curr_state = slice_candidate_states[t][optimal_state_indices[t]][1]
            _, _, prev_anc, prev_fretted = dp[t - 1][optimal_state_indices[t - 1]]
            accumulated_trans_cost += step_trans_fn(t, prev_fretted, prev_anc, curr_state)

        return dp, optimal_state_indices, round(accumulated_trans_cost, 2)

    def _finalize_fingered_notes(
        self,
        slices: List[List[QuantizedNote]],
        chosen_states: List[List[FretPosition]],
        has_acoustic_times: bool,
        beats_per_measure: Optional[float],
        clamped_note_targets: Set[Tuple[float, int, float, int]],
    ) -> List[FingeredNote]:
        """Materializes FingeredNotes, sorts stably, and enforces post-Viterbi ergonomic invariants."""
        fingered_notes: List[FingeredNote] = []
        for notes_in_slice, chosen_state in zip(slices, chosen_states):
            for note, pos in zip(notes_in_slice, chosen_state):
                fingered_notes.append(
                    FingeredNote(
                        measure_index=note.measure_index,
                        beat_position=note.beat_position,
                        duration_beats=note.duration_beats,
                        pitch_midi=note.pitch_midi,
                        string_index=pos.string_index,
                        fret=pos.fret,
                        finger=pos.finger,
                        velocity=note.velocity,
                        is_rest=False,
                        raw_start_time_sec=note.start_time_sec,
                        raw_duration_sec=note.duration_sec,
                        spelled_pitch=getattr(note, "spelled_pitch", None),
                        voice=int(getattr(note, "voice", 1) or 1),
                        tie_start=bool(getattr(note, "tie_start", False)),
                        tie_stop=bool(getattr(note, "tie_stop", False)),
                        is_triplet=bool(getattr(note, "is_triplet", False)),
                        stroke_direction=getattr(note, "stroke_direction", None),
                        is_harmonic=bool(getattr(pos, "is_harmonic", False)),
                        harmonic_type=getattr(pos, "harmonic_type", None),
                        harmonic_fret=getattr(pos, "harmonic_fret", None),
                    )
                )

        if has_acoustic_times:
            fingered_notes.sort(key=lambda n: (n.raw_start_time_sec, n.pitch_midi))
        else:
            fingered_notes.sort(key=lambda n: (n.measure_index, n.beat_position, n.pitch_midi))

        self._enforce_same_beat_and_leap_constraints(
            fingered_notes,
            beats_per_measure=beats_per_measure,
            pinned_note_targets=clamped_note_targets,
        )
        return fingered_notes

    def _compute_classical_section_targets(
        self,
        slices: List[List[QuantizedNote]],
        pass1_notes: List[FingeredNote],
        has_acoustic_times: bool,
    ) -> Tuple[List[float], List[float]]:
        """Pass-1 EM E-step for classical guitar: estimates local upper-position weights and fret centers."""
        p1_map: Dict[tuple, List[int]] = {}
        for fn in pass1_notes:
            key = (
                (round(float(fn.raw_start_time_sec), 4), int(fn.pitch_midi))
                if has_acoustic_times
                else (int(fn.measure_index), round(float(fn.beat_position), 3), int(fn.pitch_midi))
            )
            p1_map.setdefault(key, []).append(0 if fn.is_harmonic else int(fn.fret))

        slice_frets: List[List[int]] = []
        for sl in slices:
            fs: List[int] = []
            for qn in sl:
                key = (
                    (round(float(qn.start_time_sec), 4), int(qn.pitch_midi))
                    if has_acoustic_times
                    else (int(qn.measure_index), round(float(qn.beat_position), 3), int(qn.pitch_midi))
                )
                vals = p1_map.get(key)
                if vals:
                    f = vals.pop(0)
                    if f > 0:
                        fs.append(f)
            slice_frets.append(fs)

        T = len(slices)
        w = self.classical_moe_window
        w_upper: List[float] = []
        mu_targets: List[float] = []
        for t in range(T):
            lo, hi = max(0, t - w), min(T, t + w + 1)
            wf = sorted(f for fs in slice_frets[lo:hi] for f in fs)
            if len(wf) >= 8:
                n_w = len(wf)
                med = float(wf[n_w // 2]) if (n_w % 2 == 1) else 0.5 * (wf[n_w // 2 - 1] + wf[n_w // 2])
                p75 = float(wf[min(n_w - 1, int(round(0.75 * (n_w - 1))))])
                if med >= self.classical_moe_med_thresh:
                    wu = min(
                        1.0,
                        self.classical_moe_upper_scale * (med - self.classical_moe_med_thresh + 0.5) / 2.5,
                    )
                    mu = max(med, 0.5 * (med + p75))
                else:
                    wu = 0.0
                    mu = 2.0
            else:
                wu = 0.0
                mu = 2.0
            w_upper.append(wu)
            mu_targets.append(mu)
        return w_upper, mu_targets

    def _optimize_standard(
        self,
        slices: List[List[QuantizedNote]],
        poly_ratio: float,
        ctx_shift: int,
        use_priors: bool,
        use_acoustic_nll: bool,
        has_acoustic_times: bool,
        beats_per_measure: Optional[float],
        acoustic_string_nll: Optional[Dict[Tuple[float, int], Dict[Tuple[int, int], float]]],
        slice_ring_preds: List[List[Tuple[int, int, int, float]]],
        use_ring_constraint: bool,
        norm_pins: Sequence[Tuple[int, float, int, int, int, Optional[float]]],
        classical_section_targets: Optional[Tuple[List[float], List[float]]] = None,
    ) -> Tuple[List[FingeredNote], float]:
        """Standard single-pass Viterbi decoder (also serves as Pass 1 / Pass 2 for Classical EM)."""
        T = len(slices)
        clamped_note_targets: Set[Tuple[float, int, float, int]] = set()
        slice_candidate_states: List[List[Tuple[float, List[FretPosition]]]] = []

        for t in range(T):
            notes_in_slice = slices[t]
            pitches = [n.pitch_midi for n in notes_in_slice]
            ctx = self._compute_slice_context(slices, t, poly_ratio, pitch_shift=ctx_shift)
            pos_lists, pinned_map_in_slice = self._resolve_slice_pos_lists(
                notes_in_slice, norm_pins, clamped_note_targets
            )
            n_cands_per_pitch = [len(pl) for pl in pos_lists]
            cls_wt = (
                (classical_section_targets[0][t], classical_section_targets[1][t])
                if classical_section_targets is not None
                else None
            )

            valid: List[Tuple[float, List[FretPosition]]] = []
            for comb in itertools.product(*pos_lists):
                st = list(comb)
                sc = self._slice_emission_cost(
                    pitches, st, ctx, n_cands_per_pitch, use_priors, classical_section_weight=cls_wt
                )
                if sc < 100.0:
                    if use_acoustic_nll and acoustic_string_nll is not None:
                        for qn, pos in zip(notes_in_slice, st):
                            nk = (round(float(qn.start_time_sec), 4), int(qn.pitch_midi))
                            amap = acoustic_string_nll.get(nk)
                            if amap:
                                sc += self.acoustic_string_weight * amap.get((pos.string_index, pos.fret), 0.0)
                    valid.append((sc, st))
                    if not self.sort_candidates_by_cost and self.max_candidates > 0 and len(valid) >= self.max_candidates:
                        break

            if not valid:
                aug_pos_lists = [
                    [pinned_map_in_slice[j_idx]]
                    if j_idx in pinned_map_in_slice
                    else (pl + self.fretboard.get_harmonic_positions(p, include_artificial=True))
                    for j_idx, (p, pl) in enumerate(zip(pitches, pos_lists))
                ]
                aug_n_cands = [len(pl) for pl in aug_pos_lists]
                for comb in itertools.product(*aug_pos_lists):
                    st = list(comb)
                    bio_cost = calculate_slice_internal_cost(st, max_hand_span=self.max_hand_span)
                    if bio_cost < 100.0:
                        unary_sum = 0.0
                        for p, pos, nc in zip(pitches, st, aug_n_cands):
                            if self.style == "classical":
                                unary_sum += (
                                    self._classical_note_cost_section(pos, cls_wt[0], cls_wt[1])
                                    if cls_wt is not None
                                    else self._classical_note_cost(pos)
                                )
                            else:
                                unary_sum += self._unary_nll(p, pos, ctx, nc) + self._harmonic_cost(pos, fallback=True)
                        valid.append((bio_cost + unary_sum, st))

                if not valid:
                    ranked_fallback: List[Tuple[float, List[FretPosition]]] = []
                    for comb in itertools.product(*aug_pos_lists):
                        st = list(comb)
                        if len({p.string_index for p in st}) == len(st):
                            bio_cost = calculate_slice_internal_cost(st, max_hand_span=self.max_hand_span)
                            unary_sum = sum(
                                (
                                    self._classical_note_cost_section(pos, cls_wt[0], cls_wt[1])
                                    if cls_wt is not None
                                    else self._classical_note_cost(pos)
                                )
                                if self.style == "classical"
                                else self._unary_nll(p, pos, ctx, nc)
                                for p, pos, nc in zip(pitches, st, aug_n_cands)
                            )
                            ranked_fallback.append((bio_cost + unary_sum, st))
                    if ranked_fallback:
                        ranked_fallback.sort(key=lambda item: item[0])
                        valid = ranked_fallback[: max(1, self.max_candidates)]
                    else:
                        valid = [(0.0, [pl[0] for pl in pos_lists])]

            if self.sort_candidates_by_cost:
                valid.sort(key=lambda item: (item[0], sum(p.fret for p in item[1])))
                if self.max_candidates > 0:
                    valid = valid[: self.max_candidates]

            slice_candidate_states.append(valid)

        default_init_anchor = (
            2.0 if self.style == "classical" else (6.0 if (use_priors and poly_ratio <= 0.18) else 3.0)
        )
        _dp, opt_idxs, trans_cost = self._run_viterbi_dp(
            slice_candidate_states,
            slice_ring_preds,
            use_ring_constraint,
            default_init_anchor,
            lambda _t, prev_f, prev_anc, curr_st: self._step_transition_cost(
                prev_f, prev_anc, curr_st, use_priors
            ),
        )
        chosen_states = [slice_candidate_states[t][opt_idxs[t]][1] for t in range(T)]
        fingered_notes = self._finalize_fingered_notes(
            slices, chosen_states, has_acoustic_times, beats_per_measure, clamped_note_targets
        )
        return fingered_notes, trans_cost

    @staticmethod
    def _compute_overlap_poly_ratio(
        slices: List[List[QuantizedNote]],
        min_overlap_sec: float = 0.04,
    ) -> float:
        """Fraction of notes overlapping in acoustic duration with at least one different-pitch note."""
        intervals: List[Tuple[float, float, int]] = []
        for sl in slices:
            for qn in sl:
                s = float(qn.start_time_sec)
                e = s + max(0.05, float(qn.duration_sec or 0.05))
                intervals.append((s, e, int(qn.pitch_midi)))
        n = len(intervals)
        if n <= 1:
            return 0.0
        intervals.sort(key=lambda item: item[0])
        overlapped = [False] * n
        for i in range(n):
            _si, ei, pi = intervals[i]
            cutoff = ei - min_overlap_sec
            for j in range(i + 1, n):
                sj, ej, pj = intervals[j]
                if sj > cutoff:
                    break
                if pj != pi and (min(ei, ej) - sj) >= min_overlap_sec:
                    overlapped[i] = True
                    overlapped[j] = True
        return sum(1 for flag in overlapped if flag) / float(n)

    def _optimize_acoustic_moe(
        self,
        slices: List[List[QuantizedNote]],
        poly_ratio: float,
        ctx_shift: int,
        has_acoustic_times: bool,
        beats_per_measure: Optional[float],
        acoustic_string_nll: Dict[Tuple[float, int], Dict[Tuple[int, int], float]],
        slice_ring_preds: List[List[Tuple[int, int, int, float]]],
        use_ring_constraint: bool,
        norm_pins: Sequence[Tuple[int, float, int, int, int, Optional[float]]],
    ) -> Tuple[List[FingeredNote], float]:
        """
        AR5-10 Soft Section-Windowed Residual MoE over Latent Position Experts.
        Shares valid slice state enumeration once, scores global & section-windowed physical
        evidence over training position experts, and decodes a residual mixture
        (1 - lam) * Cost_ctx4 + lam * sum_k w[t][k] * Cost_k.
        """
        T = len(slices)
        moe = self._moe_priors
        expert_names: List[str] = list(moe.get("expert_names", []))
        K = len(expert_names)
        if K == 0:
            return self._optimize_standard(
                slices, poly_ratio, ctx_shift, True, True, has_acoustic_times, beats_per_measure,
                acoustic_string_nll, slice_ring_preds, use_ring_constraint, norm_pins,
            )

        overlap_poly = self._compute_overlap_poly_ratio(slices, min_overlap_sec=0.04)
        mbin = 1 if (poly_ratio > 0.18 or overlap_poly > self.moe_overlap_poly_threshold) else 0
        lam = self.moe_lam_comp if mbin == 1 else self.moe_lam_solo
        if lam <= 1e-6:
            fingered_notes, trans_cost = self._optimize_standard(
                slices, poly_ratio, ctx_shift, True, True, has_acoustic_times, beats_per_measure,
                acoustic_string_nll, slice_ring_preds, use_ring_constraint, norm_pins,
            )
            self.last_moe_summary = {
                "mode": "acoustic_dense_comp_expert" if mbin == 1 else "standard",
                "lambda_blend": 0.0,
                "mode_bin": mbin,
                "overlap_poly_ratio": round(overlap_poly, 4),
                "dominant_expert": "dense_global_comp" if mbin == 1 else "baseline_ctx4",
                "expert_shares": {"dense_global_comp": 1.0} if mbin == 1 else {"baseline_ctx4": 1.0},
                "switches": 0,
            }
            return fingered_notes, trans_cost
        m_str = str(mbin)
        eff_all = [int(qn.pitch_midi) - ctx_shift for sl in slices for qn in sl]
        max_eff_p = max(eff_all, default=64)
        mode_counts = [int(x) for x in moe.get("mode_track_counts", {}).get(m_str, [1] * K)]
        active_experts = [
            k for k in range(K) if not (mbin == 1 and mode_counts[k] == 0 and max_eff_p < 76)
        ]
        if not active_experts:
            active_experts = list(range(K))

        min_eff_p = min(eff_all, default=48)
        avg_eff_p = (sum(eff_all) / float(len(eff_all))) if eff_all else 58.0
        b_min = 0 if min_eff_p <= 44 else (1 if min_eff_p <= 50 else 2)
        b_avg = 0 if avg_eff_p <= 55 else (1 if avg_eff_p <= 61 else 2)
        reg_key = f"{mbin},{b_min},{b_avg}"
        reg_counts = [int(x) for x in moe.get("register_track_counts", {}).get(reg_key, [0] * K)]
        tot_mode = sum(mode_counts) + 0.5 * K
        tot_reg = sum(reg_counts) + 3.0
        log_pis: Dict[int, float] = {}
        k_probs: List[float] = []
        for k in range(K):
            p_m = (mode_counts[k] + 0.5) / tot_mode
            p_r = (reg_counts[k] + 3.0 * p_m) / tot_reg
            k_probs.append(p_r)
            log_pis[k] = math.log(max(1e-4, p_r))
        if self.moe_include_baseline_expert and -1 not in log_pis:
            p_base = max(0.20, 1.0 / float(max(1, len(active_experts) + 1)))
            log_pis[-1] = math.log(min(0.9, p_base))

        # Shared priors & per-track fast cached expert lookups
        glob_unary = self._priors.get("unary_global", {})
        glob_pair = self._priors.get("pair_counts", {})
        glob_trans = self._priors.get("trans_sf", {})
        exp_unary_all = moe.get("unary_k", [])
        exp_unary_mode_all = moe.get("unary_mode_k", {}).get(m_str, [])
        exp_pair_all = moe.get("pair_k", [])
        exp_trans_all = moe.get("trans_k", [])
        exp_mu = [float(x) for x in moe.get("expert_mu", [4.5] * K)]

        u_cache: Dict[Tuple[int, int, int, int, int], float] = {}
        p_cache: Dict[Tuple[int, int, int, int, int, int, int], float] = {}
        t_cache: Dict[Tuple[int, int, int, int, int], float] = {}
        gp_sum_cache: Dict[str, Tuple[Dict[str, int], int]] = {}
        ep_sum_cache: Dict[Tuple[int, str], Tuple[Dict[str, int], int]] = {}

        def _exp_unary_nll(k: int, eff_p: int, pos: FretPosition, n_cand: int) -> float:
            ck = (k, eff_p, pos.string_index, pos.fret, n_cand)
            cached = u_cache.get(ck)
            if cached is not None:
                return cached
            p_str = str(eff_p)
            sf_key = f"{pos.string_index},{pos.fret}"
            mg = glob_unary.get(p_str, {})
            p_g = (mg.get(sf_key, 0) + 0.5) / (sum(mg.values()) + 0.5 * max(1, n_cand))
            me = exp_unary_all[k].get(p_str, {}) if k < len(exp_unary_all) else {}
            p_e = (me.get(sf_key, 0) + 1.5 * p_g) / (sum(me.values()) + 1.5) if me else p_g
            mm = exp_unary_mode_all[k].get(p_str, {}) if k < len(exp_unary_mode_all) else {}
            p_m = (mm.get(sf_key, 0) + 2.0 * p_e) / (sum(mm.values()) + 2.0) if mm else p_e
            val = -math.log(max(1e-4, p_m))
            u_cache[ck] = val
            return val

        def _exp_pair_nll(k: int, ep1: int, ep2: int, pos1: FretPosition, pos2: FretPosition) -> float:
            ck = (k, ep1, ep2, pos1.string_index, pos1.fret, pos2.string_index, pos2.fret)
            cached = p_cache.get(ck)
            if cached is not None:
                return cached
            pk = f"{ep1},{ep2}"
            g_entry = gp_sum_cache.get(pk)
            if g_entry is None:
                mg = glob_pair.get(pk, {})
                g_entry = (mg, sum(mg.values()))
                gp_sum_cache[pk] = g_entry
            mg, tot_g = g_entry
            if tot_g == 0:
                p_cache[ck] = 0.0
                return 0.0
            sfk = f"{pos1.string_index},{pos1.fret},{pos2.string_index},{pos2.fret}"
            p_g = (mg.get(sfk, 0) + 0.2) / (tot_g + 1.2)
            if k < 0:
                val = -math.log(max(1e-4, p_g))
            else:
                e_entry = ep_sum_cache.get((k, pk))
                if e_entry is None:
                    me = exp_pair_all[k].get(pk, {}) if k < len(exp_pair_all) else {}
                    e_entry = (me, sum(me.values()))
                    ep_sum_cache[(k, pk)] = e_entry
                me, tot_e = e_entry
                p_e = (me.get(sfk, 0) + 1.5 * p_g) / (tot_e + 1.5) if tot_e > 0 else p_g
                val = -math.log(max(1e-4, p_e))
            p_cache[ck] = val
            return val

        def _exp_trans_nll(k: int, s1: int, f1: int, s2: int, f2: int) -> float:
            ck = (k, s1, f1, s2, f2)
            cached = t_cache.get(ck)
            if cached is not None:
                return cached
            k1 = f"{s1},{f1}"
            k2 = f"{s2},{f2}"
            tg = glob_trans.get(k1)
            tot_g = sum(tg.values()) if tg else 0
            p_g = ((tg.get(k2, 0) + 0.2) / (tot_g + 4.0)) if tot_g > 0 else 0.05
            if k < 0:
                val = -math.log(max(1e-4, p_g))
            else:
                te = exp_trans_all[k].get(k1) if k < len(exp_trans_all) else None
                tot_e = sum(te.values()) if te else 0
                p_e = ((te.get(k2, 0) + 2.0 * p_g) / (tot_e + 2.0)) if tot_e > 0 else p_g
                val = -math.log(max(1e-4, p_e))
            t_cache[ck] = val
            return val

        def _exp_step_trans(k: int, prev_f: List[FretPosition], prev_anc: float, curr_st: List[FretPosition]) -> float:
            if k < 0:
                return self._step_transition_cost(prev_f, prev_anc, curr_st, True)
            curr_frets = [p.fret for p in curr_st if p.fret > 0]
            if not curr_frets:
                return 0.05
            fretted_prev = [p for p in prev_f if p.fret > 0] or prev_f
            n_pairs = 0
            emp_nll = 0.0
            for p1 in fretted_prev:
                for p2 in curr_st:
                    emp_nll += _exp_trans_nll(k, p1.string_index, p1.fret, p2.string_index, p2.fret)
                    n_pairs += 1
            cost = self.transition_weight * (emp_nll / n_pairs) if n_pairs > 0 else 0.0
            if prev_anc > 0:
                curr_anc = sum(curr_frets) / len(curr_frets)
                cost += self.shift_weight * abs(curr_anc - prev_anc)
            return cost

        # 1. Shared candidate enumeration ONCE per slice
        clamped_note_targets: Set[Tuple[float, int, float, int]] = set()
        slice_shared: List[
            Tuple[
                List[int],
                Tuple[int, int, int, int, int],
                List[int],
                List[Tuple[List[FretPosition], float, float, float, float, float, float]],
            ]
        ] = []
        # Precomputed per-state tuple: (state, bio_cost, harm_cost, inv_str_cost, ac_cost, gp_cost, ctx_u_cost)
        for t in range(T):
            notes_in_slice = slices[t]
            pitches = [n.pitch_midi for n in notes_in_slice]
            ctx = self._compute_slice_context(slices, t, poly_ratio, pitch_shift=ctx_shift)
            pos_lists, pinned_map_in_slice = self._resolve_slice_pos_lists(
                notes_in_slice, norm_pins, clamped_note_targets
            )
            n_cands_per_pitch = [len(pl) for pl in pos_lists]

            def _score_shared_state(st: List[FretPosition], nc_list: List[int], fallback_h: bool) -> Optional[
                Tuple[List[FretPosition], float, float, float, float, float, float]
            ]:
                bio_cost = calculate_slice_internal_cost(st, max_hand_span=self.max_hand_span)
                if bio_cost >= 100.0:
                    return None
                harm_c = sum(self._harmonic_cost(pos, fallback=fallback_h) for pos in st)
                inv_c = 0.0
                gp_c = 0.0
                if len(st) >= 2:
                    for i in range(len(st)):
                        for j in range(i + 1, len(st)):
                            if st[i].string_index < st[j].string_index:
                                inv_c += 8.0
                            gp_c += _exp_pair_nll(-1, pitches[i] - ctx_shift, pitches[j] - ctx_shift, st[i], st[j])
                ac_c = 0.0
                for qn, pos in zip(notes_in_slice, st):
                    amap = acoustic_string_nll.get((round(float(qn.start_time_sec), 4), int(qn.pitch_midi)))
                    if amap:
                        ac_c += amap.get((pos.string_index, pos.fret), 0.0)
                ctx_u_c = sum(self._unary_nll(p, pos, ctx, nc) for p, pos, nc in zip(pitches, st, nc_list))
                return (st, bio_cost, harm_c, inv_c, ac_c, gp_c, ctx_u_c)

            raw_entries: List[Tuple[List[FretPosition], float, float, float, float, float, float]] = []
            for comb in itertools.product(*pos_lists):
                row = _score_shared_state(list(comb), n_cands_per_pitch, False)
                if row is not None:
                    raw_entries.append(row)

            if not raw_entries:
                aug_pos_lists = [
                    [pinned_map_in_slice[j_idx]]
                    if j_idx in pinned_map_in_slice
                    else (pl + self.fretboard.get_harmonic_positions(p, include_artificial=True))
                    for j_idx, (p, pl) in enumerate(zip(pitches, pos_lists))
                ]
                aug_nc = [len(pl) for pl in aug_pos_lists]
                for comb in itertools.product(*aug_pos_lists):
                    row = _score_shared_state(list(comb), aug_nc, True)
                    if row is not None:
                        raw_entries.append(row)
                if not raw_entries:
                    ranked_fb: List[Tuple[float, List[FretPosition], float, float, float, float, float, float]] = []
                    for comb in itertools.product(*aug_pos_lists):
                        st = list(comb)
                        if len({p.string_index for p in st}) == len(st):
                            bc = calculate_slice_internal_cost(st, max_hand_span=self.max_hand_span)
                            hc = sum(self._harmonic_cost(pos, fallback=True) for pos in st)
                            cu = sum(self._unary_nll(p, pos, ctx, nc) for p, pos, nc in zip(pitches, st, aug_nc))
                            ac_c = sum(
                                (acoustic_string_nll.get((round(float(qn.start_time_sec), 4), int(qn.pitch_midi))) or {}).get(
                                    (pos.string_index, pos.fret), 0.0
                                )
                                for qn, pos in zip(notes_in_slice, st)
                            )
                            ranked_fb.append((bc + cu, st, bc, hc, 0.0, ac_c, 0.0, cu))
                    if ranked_fb:
                        ranked_fb.sort(key=lambda item: item[0])
                        cap_fb = self.max_candidates if self.max_candidates > 0 else 48
                        raw_entries = [row[1:] for row in ranked_fb[: max(1, cap_fb)]]
                    else:
                        st0 = [pl[0] for pl in pos_lists]
                        raw_entries = [(st0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)]
                n_cands_per_pitch = aug_nc

            slice_shared.append((pitches, ctx, n_cands_per_pitch, raw_entries))

        def _score_state_for_expert(
            k: int,
            pitches: List[int],
            n_cands: List[int],
            row: Tuple[List[FretPosition], float, float, float, float, float, float],
            ac_w: float,
            box_w: float = 0.0,
        ) -> float:
            st, bio_c, harm_c, inv_c, ac_c, gp_c, ctx_u_c = row
            if k < 0:
                return bio_c + self.unary_weight * ctx_u_c + harm_c + self.pair_weight * gp_c + inv_c + ac_w * ac_c
            u_c = sum(
                _exp_unary_nll(k, p - ctx_shift, pos, nc) for p, pos, nc in zip(pitches, st, n_cands)
            )
            p_c = 0.0
            if len(st) >= 2:
                for i in range(len(st)):
                    for j in range(i + 1, len(st)):
                        p_c += _exp_pair_nll(k, pitches[i] - ctx_shift, pitches[j] - ctx_shift, st[i], st[j])
            b_c = 0.0
            if box_w > 0.0:
                fr = [pos.fret for pos in st if pos.fret > 0]
                if fr:
                    b_c = box_w * abs((sum(fr) / float(len(fr))) - exp_mu[k])
            return bio_c + self.unary_weight * u_c + harm_c + self.pair_weight * p_c + inv_c + ac_w * ac_c + b_c

        # 2. E-step: evaluate each active expert proposal & record per-slice physical evidence
        prop_cap = min(24, self.max_candidates) if self.max_candidates > 0 else 24
        slice_ev: Dict[int, List[float]] = {}
        default_init_anchor = 6.0 if mbin == 0 else 3.0
        box_w_estep = self.moe_solo_box_penalty if mbin == 0 else 0.0

        for k in active_experts:
            init_anc = exp_mu[k]
            cands_k: List[List[Tuple[float, Tuple[List[FretPosition], float, float, float, float, float, float]]]] = []
            for t in range(T):
                pitches, _ctx, nc_list, raw_entries = slice_shared[t]
                scored_k = [
                    (
                        _score_state_for_expert(
                            k, pitches, nc_list, row, self.moe_ac_prop_weight, box_w=box_w_estep
                        ),
                        row,
                    )
                    for row in raw_entries
                ]
                scored_k.sort(key=lambda item: (item[0], sum(p.fret for p in item[1][0])))
                cands_k.append(scored_k[:prop_cap])

            dp_k: List[List[Tuple[float, int, float, List[FretPosition]]]] = []
            dp_k0: List[Tuple[float, int, float, List[FretPosition]]] = []
            for sc, row in cands_k[0]:
                st = row[0]
                frets = [p.fret for p in st if p.fret > 0]
                anc = (sum(frets) / len(frets)) if frets else init_anc
                dp_k0.append((sc, -1, anc, st))
            dp_k.append(dp_k0)

            for t in range(1, T):
                prev_ck = cands_k[t - 1]
                curr_ck = cands_k[t]
                dp_kt: List[Tuple[float, int, float, List[FretPosition]]] = []
                for sc, row in curr_ck:
                    cst = row[0]
                    cfr = [p.fret for p in cst if p.fret > 0]
                    best_c = float("inf")
                    best_pi = 0
                    best_anc = init_anc
                    best_fs = cst
                    for pi in range(len(prev_ck)):
                        pc, _, panc, pfs = dp_k[t - 1][pi]
                        tot_v = pc + _exp_step_trans(k, pfs, panc, cst) + sc
                        if tot_v < best_c:
                            best_c = tot_v
                            best_pi = pi
                            if cfr:
                                best_anc = 0.7 * (sum(cfr) / len(cfr)) + 0.3 * panc
                                best_fs = cst
                            else:
                                best_anc = panc
                                best_fs = pfs
                    dp_kt.append((best_c, best_pi, best_anc, best_fs))
                dp_k.append(dp_kt)

            bi = min(range(len(dp_k[T - 1])), key=lambda i: dp_k[T - 1][i][0])
            idxs = [bi]
            for t in range(T - 1, 0, -1):
                idxs.append(dp_k[t][idxs[-1]][1])
            idxs.reverse()

            path_rows = [cands_k[t][idxs[t]][1] for t in range(T)]
            ev_list: List[float] = []
            prev_anc_stat = init_anc
            n_notes_k = 0
            n_open_k = 0
            for t in range(T):
                st, bio_c, harm_c, inv_c, ac_c, gp_c, ctx_u_c = path_rows[t]
                for p in st:
                    n_notes_k += 1
                    if p.fret == 0:
                        n_open_k += 1
                cfr = [p.fret for p in st if p.fret > 0]
                sh_c = abs((sum(cfr) / len(cfr)) - prev_anc_stat) if (cfr and t > 0) else 0.0
                if cfr:
                    prev_anc_stat = 0.7 * (sum(cfr) / len(cfr)) + 0.3 * prev_anc_stat
                rv_c = 0.0
                if use_ring_constraint and slice_ring_preds[t]:
                    for j_idx, pt, pni, _pen in slice_ring_preds[t]:
                        if st[j_idx].string_index == path_rows[pt][0][pni].string_index:
                            rv_c += 1.0
                ev_t = (
                    self.acoustic_string_weight * ac_c
                    + (bio_c + harm_c + inv_c)
                    + self.moe_global_pair_weight * gp_c
                    + self.moe_ctx_anchor_weight * ctx_u_c
                    + 0.5 * sh_c
                    + self.ring_out_penalty * rv_c
                )
                ev_list.append(ev_t)
            if self.moe_open_regime_penalty > 0.0 and k == 0 and (n_open_k / float(max(1, n_notes_k))) < 0.05:
                ev_list = [v + self.moe_open_regime_penalty for v in ev_list]
            slice_ev[k] = ev_list

        # 3. Soft Section-Windowed Posterior over Active Experts
        def _softmax_dict(logits: Dict[int, float]) -> Dict[int, float]:
            max_l = max(logits.values())
            exps = {ek: math.exp(max(-60.0, lv - max_l)) for ek, lv in logits.items()}
            z = sum(exps.values())
            return {ek: val / z for ek, val in exps.items()}

        denom_g = max(1.0, self.moe_soft_temp * float(T))
        wg = _softmax_dict(
            {
                k: -(-self.moe_prior_weight * log_pis[k] + sum(slice_ev[k])) / denom_g
                for k in active_experts
            }
        )

        w_per_t: List[List[Tuple[int, float]]] = []
        win = self.moe_section_window
        for t in range(T):
            if win <= 0:
                w_raw = wg
            else:
                lo = max(0, t - win)
                hi = min(T, t + win + 1)
                denom_l = max(1.0, self.moe_soft_temp * float(hi - lo))
                wl = _softmax_dict(
                    {
                        k: -(sum(slice_ev[k][lo:hi]) - 0.5 * self.moe_prior_weight * log_pis[k]) / denom_l
                        for k in active_experts
                    }
                )
                w_raw = {k: 0.5 * wg[k] + 0.5 * wl[k] for k in active_experts}
            w_act = [(k, v) for k, v in w_raw.items() if v > 0.01]
            if not w_act:
                w_act = list(w_raw.items())
            z_act = sum(v for _, v in w_act)
            w_per_t.append([(k, v / z_act) for k, v in w_act])

        # 4. M-step: re-score shared slice candidates under soft residual MoE blend
        m_cap = self.max_candidates if self.max_candidates > 0 else 48
        slice_candidate_states: List[List[Tuple[float, List[FretPosition]]]] = []
        for t in range(T):
            wt = w_per_t[t]
            pitches, _ctx, nc_list, raw_entries = slice_shared[t]
            valid_t: List[Tuple[float, List[FretPosition]]] = []
            for row in raw_entries:
                base_sc = _score_state_for_expert(-1, pitches, nc_list, row, self.acoustic_string_weight, 0.0)
                exp_sc = sum(
                    v * _score_state_for_expert(k, pitches, nc_list, row, self.acoustic_string_weight, 0.0)
                    for k, v in wt
                )
                valid_t.append(((1.0 - lam) * base_sc + lam * exp_sc, row[0]))
            if self.sort_candidates_by_cost:
                valid_t.sort(key=lambda item: (item[0], sum(p.fret for p in item[1])))
            slice_candidate_states.append(valid_t[:m_cap])

        m_init_anc = (1.0 - lam) * default_init_anchor + lam * sum(v * exp_mu[k] for k, v in w_per_t[0])
        _dp_f, opt_idxs, trans_cost = self._run_viterbi_dp(
            slice_candidate_states,
            slice_ring_preds,
            use_ring_constraint,
            m_init_anc,
            lambda t_idx, prev_f, prev_anc, curr_st: (
                (1.0 - lam) * _exp_step_trans(-1, prev_f, prev_anc, curr_st)
                + lam * sum(v * _exp_step_trans(k, prev_f, prev_anc, curr_st) for k, v in w_per_t[t_idx])
            ),
        )
        chosen_states = [slice_candidate_states[t][opt_idxs[t]][1] for t in range(T)]
        fingered_notes = self._finalize_fingered_notes(
            slices, chosen_states, has_acoustic_times, beats_per_measure, clamped_note_targets
        )

        soft_acc: Dict[str, float] = {}
        dom_k_seq: List[int] = []
        switches = 0
        for t_idx in range(T):
            wt = w_per_t[t_idx]
            for k_val, w_val in wt:
                nm = expert_names[k_val]
                soft_acc[nm] = soft_acc.get(nm, 0.0) + w_val
            dom_k = max(wt, key=lambda kv: kv[1])[0]
            dom_k_seq.append(dom_k)
            if t_idx > 0 and dom_k != dom_k_seq[t_idx - 1]:
                switches += 1
        dom_name = max(soft_acc.items(), key=lambda kv: kv[1])[0]
        self.last_moe_summary = {
            "mode": "acoustic_soft_section_moe",
            "lambda_blend": round(lam, 4),
            "mode_bin": mbin,
            "overlap_poly_ratio": round(overlap_poly, 4),
            "dominant_expert": dom_name,
            "expert_shares": {nm: round(acc / float(T), 4) for nm, acc in soft_acc.items()},
            "switches": switches,
        }
        return fingered_notes, trans_cost

    def optimize(
        self,
        quantized_notes: List[QuantizedNote],
        return_cost: bool = False,
        beats_per_measure: Optional[float] = None,
        acoustic_string_nll: Optional[Dict[Tuple[float, int], Dict[Tuple[int, int], float]]] = None,
        ring_out_links: Optional[Dict[Tuple[float, int], List[Tuple[float, int]]]] = None,
        pinned_positions: Optional[
            Union[Dict[Tuple[int, float, int], Tuple[int, int]], Sequence[Dict[str, Any]]]
        ] = None,
    ) -> Union[List[FingeredNote], Tuple[List[FingeredNote], float]]:
        if not quantized_notes:
            self.last_viterbi_cost = 0.0
            self.last_moe_summary = {}
            return ([], 0.0) if return_cost else []

        norm_pins = self._normalize_pinned_positions(pinned_positions)
        has_acoustic_times = any(n.start_time_sec > 0.0 for n in quantized_notes)
        use_priors = bool(self._priors) and (has_acoustic_times or len(quantized_notes) > 5)

        raw_slices = self._group_into_slices(quantized_notes, use_acoustic_slices=has_acoustic_times)
        slices: List[List[QuantizedNote]] = []
        for sl in raw_slices:
            playable = [n for n in sl if len(self.fretboard.get_valid_positions(n.pitch_midi)) > 0]
            if playable:
                slices.append(playable)

        if not slices:
            self.last_viterbi_cost = 0.0
            self.last_moe_summary = {}
            return ([], 0.0) if return_cost else []

        T = len(slices)
        poly_ratio = sum(1 for s in slices if len(s) >= 2) / max(1, T)
        ctx_shift = int(self._uniform_shift) if self._uniform_shift is not None else 0
        use_acoustic_nll = bool(acoustic_string_nll) and self.acoustic_string_weight > 0.0
        slice_ring_preds, use_ring_constraint = self._build_slice_ring_preds(
            slices, has_acoustic_times, beats_per_measure, ring_out_links
        )

        if (
            self.style != "classical"
            and self.moe_enabled
            and use_priors
            and use_acoustic_nll
            and acoustic_string_nll is not None
            and self._uniform_shift is not None
            and bool(self._moe_priors)
            and T >= 6
        ):
            fingered_notes, trans_cost = self._optimize_acoustic_moe(
                slices=slices,
                poly_ratio=poly_ratio,
                ctx_shift=ctx_shift,
                has_acoustic_times=has_acoustic_times,
                beats_per_measure=beats_per_measure,
                acoustic_string_nll=acoustic_string_nll,
                slice_ring_preds=slice_ring_preds,
                use_ring_constraint=use_ring_constraint,
                norm_pins=norm_pins,
            )
            self.last_viterbi_cost = trans_cost
            return (fingered_notes, self.last_viterbi_cost) if return_cost else fingered_notes

        fingered_notes, trans_cost = self._optimize_standard(
            slices=slices,
            poly_ratio=poly_ratio,
            ctx_shift=ctx_shift,
            use_priors=use_priors,
            use_acoustic_nll=use_acoustic_nll,
            has_acoustic_times=has_acoustic_times,
            beats_per_measure=beats_per_measure,
            acoustic_string_nll=acoustic_string_nll,
            slice_ring_preds=slice_ring_preds,
            use_ring_constraint=use_ring_constraint,
            norm_pins=norm_pins,
        )

        if self.style == "classical" and self.moe_enabled and T >= 12:
            w_upper, mu_targets = self._compute_classical_section_targets(
                slices, fingered_notes, has_acoustic_times
            )
            max_wu = max(w_upper, default=0.0)
            if max_wu > 0.02:
                fingered_notes, trans_cost = self._optimize_standard(
                    slices=slices,
                    poly_ratio=poly_ratio,
                    ctx_shift=ctx_shift,
                    use_priors=use_priors,
                    use_acoustic_nll=False,
                    has_acoustic_times=has_acoustic_times,
                    beats_per_measure=beats_per_measure,
                    acoustic_string_nll=None,
                    slice_ring_preds=slice_ring_preds,
                    use_ring_constraint=use_ring_constraint,
                    norm_pins=norm_pins,
                    classical_section_targets=(w_upper, mu_targets),
                )
                self.last_moe_summary = {
                    "mode": "classical_em",
                    "upper_slices": sum(1 for w in w_upper if w > 0.02),
                    "total_slices": T,
                    "max_w_upper": round(max_wu, 4),
                }
            else:
                self.last_moe_summary = {"mode": "classical_pass1_low", "total_slices": T}
        else:
            self.last_moe_summary = {"mode": "standard", "total_slices": T}

        self.last_viterbi_cost = trans_cost
        if return_cost:
            return fingered_notes, self.last_viterbi_cost
        return fingered_notes

    def _enforce_same_beat_and_leap_constraints(
        self,
        fingered_notes: List[FingeredNote],
        beats_per_measure: Optional[float] = None,
        pinned_note_targets: Optional[Set[Tuple[float, int, float, int]]] = None,
    ) -> None:
        """
        Post-Viterbi ergonomic invariant enforcement:
        1. Guarantees that any notes sharing the same quantized `(measure_index, round(beat_position, 2))`
           (which are rendered as a simultaneous chord in TAB/AlphaTex/MusicXML/GP5) NEVER exceed
           `self.max_hand_span` across fretted notes (eliminating impossible chords like Fret 5 + Fret 17)
           by resolving high notes as Natural (`{nh}`) or Artificial (`{ah}`) harmonics.
        2. Converts isolated ultra-high fretted notes (`fret >= 14`, `pitch_midi >= 76`) that require
           an impossible `>= 8`-fret jump within `<= 1.0` beat from a low hand position (`fret <= 8`)
           into natural or artificial harmonics anchored near the hand position.
        """
        if not fingered_notes:
            return

        pinned_ids: Set[int] = set()
        if pinned_note_targets:
            for fn in fingered_notes:
                k_fn = (
                    round(float(getattr(fn, "raw_start_time_sec", 0.0)), 4),
                    int(fn.measure_index),
                    round(float(fn.beat_position), 3),
                    int(fn.pitch_midi),
                )
                if k_fn in pinned_note_targets:
                    pinned_ids.add(id(fn))

        from collections import defaultdict

        beat_groups: Dict[Tuple[int, float], List[FingeredNote]] = defaultdict(list)
        for n in fingered_notes:
            if not getattr(n, "is_rest", False):
                beat_groups[(int(n.measure_index), round(float(n.beat_position), 2))].append(n)

        # Pass 1: Isolated ultra-high note leap (>= 8-fret jump to fret >= 14 within <= 1.25 beats) -> Harmonic
        max_obs_beat = max(
            (float(x.beat_position) for x in fingered_notes if not getattr(x, "is_rest", False)),
            default=0.0,
        )
        m_beats = (
            float(beats_per_measure)
            if beats_per_measure is not None and beats_per_measure > 0
            else (4.0 if max_obs_beat >= 3.0 else (3.0 if max_obs_beat >= 2.0 else 4.0))
        )
        ordered_notes = sorted(
            [n for n in fingered_notes if not getattr(n, "is_rest", False)],
            key=lambda x: (int(x.measure_index), round(float(x.beat_position), 4)),
        )
        n_total = len(ordered_notes)
        for i, n in enumerate(ordered_notes):
            if id(n) in pinned_ids or n.is_harmonic or n.fret < 14 or n.pitch_midi < 76:
                continue

            n_pos = (int(n.measure_index), round(float(n.beat_position), 4))
            neighbor_frets: List[int] = []
            for j in range(max(0, i - 4), min(n_total, i + 5)):
                if i == j:
                    continue
                other = ordered_notes[j]
                if other.fret <= 0 or other.fret >= 11:
                    continue
                other_pos = (int(other.measure_index), round(float(other.beat_position), 4))
                if other_pos == n_pos:
                    continue
                if other.measure_index == n.measure_index:
                    beat_dist = abs(float(other.beat_position) - float(n.beat_position))
                else:
                    beat_dist = abs(
                        (int(other.measure_index) - int(n.measure_index)) * m_beats
                        + (float(other.beat_position) - float(n.beat_position))
                    )
                if 0.01 < beat_dist <= 1.25 and (n.fret - other.fret) >= 8:
                    neighbor_frets.append(other.fret)

            if not neighbor_frets:
                continue

            target_anchor = sum(neighbor_frets) / len(neighbor_frets)
            bkey = (int(n.measure_index), round(float(n.beat_position), 2))
            occupied_strings = {
                other.string_index for other in beat_groups.get(bkey, []) if other is not n
            }
            harm_cands = self.fretboard.get_harmonic_positions(n.pitch_midi, include_artificial=True)
            best_h: Optional[FretPosition] = None
            best_h_cost = float("inf")
            for hc in harm_cands:
                if hc.string_index in occupied_strings:
                    continue
                dist = abs(hc.fret - target_anchor)
                if dist <= self.max_hand_span:
                    if hc.harmonic_type == "natural":
                        h_pen = 0.0
                    else:
                        node_off = (int(hc.harmonic_fret) - int(hc.fret)) if hc.harmonic_fret is not None else 12
                        h_pen = 1.5 if node_off == 12 else (2.0 if node_off == 7 else 2.5)
                    h_cost = dist + h_pen
                    if h_cost < best_h_cost:
                        best_h_cost = h_cost
                        best_h = hc

            if best_h is not None:
                n.string_index = best_h.string_index
                n.fret = best_h.fret
                n.finger = best_h.finger
                n.is_harmonic = best_h.is_harmonic
                n.harmonic_type = best_h.harmonic_type
                n.harmonic_fret = best_h.harmonic_fret

        # Pass 2: Same-beat simultaneous chord stretch & string collision resolution (hard invariant: span <= max_hand_span)
        for _bkey, b_notes in beat_groups.items():
            if len(b_notes) < 2:
                continue
            fretted = [n.fret for n in b_notes if n.fret > 0]
            strings = [n.string_index for n in b_notes]
            has_span_violation = len(fretted) >= 2 and (max(fretted) - min(fretted)) > self.max_hand_span
            has_string_collision = len(strings) != len(set(strings))
            if not has_span_violation and not has_string_collision:
                continue

            active_notes = b_notes[:6]
            pass2_pinned_strings: Set[int] = set()
            cand_lists = []
            for n in active_notes:
                if id(n) in pinned_ids and int(n.string_index) not in pass2_pinned_strings:
                    pass2_pinned_strings.add(int(n.string_index))
                    cand_lists.append([
                        FretPosition(
                            string_index=int(n.string_index),
                            fret=int(n.fret),
                            finger=int(getattr(n, "finger", 0) or 0),
                            is_harmonic=bool(getattr(n, "is_harmonic", False)),
                            harmonic_type=getattr(n, "harmonic_type", None),
                            harmonic_fret=getattr(n, "harmonic_fret", None),
                        )
                    ])
                else:
                    cand_lists.append(
                        self.fretboard.get_valid_positions(n.pitch_midi)
                        + self.fretboard.get_harmonic_positions(n.pitch_midi, include_artificial=True)
                    )
            best_combo: Optional[List[FretPosition]] = None
            best_score = float("inf")
            for comb in itertools.product(*cand_lists):
                st = list(comb)
                if len({p.string_index for p in st}) != len(st):
                    continue
                bio_cost = calculate_slice_internal_cost(st, max_hand_span=self.max_hand_span)
                if bio_cost >= 100.0:
                    continue
                score = bio_cost
                for n, pos in zip(active_notes, st):
                    if pos.string_index != n.string_index or pos.fret != n.fret:
                        score += 1.5
                    if pos.is_harmonic:
                        if pos.harmonic_type == "natural":
                            score += 1.0
                        else:
                            node_off = (int(pos.harmonic_fret) - int(pos.fret)) if pos.harmonic_fret is not None else 12
                            score += 2.0 if node_off == 12 else (2.5 if node_off == 7 else 3.0)
                    score += pos.fret * 0.12
                if score < best_score:
                    best_score = score
                    best_combo = st

            if best_combo is not None:
                for n, pos in zip(active_notes, best_combo):
                    n.string_index = pos.string_index
                    n.fret = pos.fret
                    n.finger = pos.finger
                    n.is_harmonic = pos.is_harmonic
                    n.harmonic_type = pos.harmonic_type
                    n.harmonic_fret = pos.harmonic_fret
            else:
                non_zero = [n.fret for n in active_notes if n.fret > 0]
                anchor_fret = min(non_zero) if non_zero else 1
                used_strings = {
                    n.string_index
                    for n in active_notes
                    if id(n) in pinned_ids or n.fret <= anchor_fret + self.max_hand_span
                }
                for n in active_notes:
                    if id(n) in pinned_ids:
                        continue
                    if n.fret > anchor_fret + self.max_hand_span:
                        cands = (
                            self.fretboard.get_valid_positions(n.pitch_midi)
                            + self.fretboard.get_harmonic_positions(n.pitch_midi, include_artificial=True)
                        )
                        if not cands:
                            continue
                        unused_cands = [p for p in cands if p.string_index not in used_strings]
                        pool = unused_cands if unused_cands else cands
                        best_pos = min(
                            pool,
                            key=lambda p: (
                                0 if p.string_index not in used_strings else 1,
                                abs(p.fret - anchor_fret) if p.fret > 0 else 0.5,
                                1.0 if p.is_harmonic else 0.0,
                                p.fret,
                            ),
                        )
                        used_strings.add(best_pos.string_index)
                        n.string_index = best_pos.string_index
                        n.fret = best_pos.fret
                        n.finger = best_pos.finger
                        n.is_harmonic = best_pos.is_harmonic
                        n.harmonic_type = best_pos.harmonic_type
                        n.harmonic_fret = best_pos.harmonic_fret
