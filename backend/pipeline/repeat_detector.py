"""
Automatic Repeat Section Detector, Fretboard Fingering Unifier, and Repeat Barline Annotator.

Solves two core guitar transcription problems:
1. Fingering Consistency Across Repeats:
   When a phrase/riff repeats (either consecutively or later in the piece), note-by-note Viterbi
   decoding or slight onset variations can assign the same musical phrase to different strings/frets.
   `RepeatDetector.unify_repeated_measure_fingerings` detects repeated measure blocks and unifies
   their `(string_index, fret, is_harmonic, harmonic_type, harmonic_fret)` assignments to the more
   ergonomic canonical voicing while guaranteeing zero string collisions and hand-span compliance.
2. Repeat Barline Notation (`|: ... :|`):
   `RepeatDetector.annotate_repeats_on_score_ast` marks consecutive repeated blocks with
   `repeat_open = True` (`|:`) on the first measure, `repeat_close = K` (`:|`) on the last measure
   of the first pass, and `is_folded_repeat = True` + `canonical_measure_index` on subsequent passes
   so AlphaTex (`\\ro` / `\\rc K`), MusicXML, and Guitar Pro 5 export compact repeat notation while
   preserving all physical notes in `ScoreAST.measures` for evaluation and MIDI playback.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

from .models import FingeredNote, Measure, ScoreAST


@dataclass
class RepeatBlock:
    """Represents a detected repeated phrase between two measure ranges."""
    start_measure_a: int
    start_measure_b: int
    length: int
    similarity: float
    is_consecutive: bool = False
    repeat_count: int = 2  # Total plays (e.g. 2 means 1st play + 1 repeat)


@dataclass
class _MeasureFeature:
    measure_index: int
    note_count: int
    grid_pitches: Counter  # Counter of (quantized_half_beat, pitch_midi)
    pitches: Counter       # Counter of pitch_midi
    mean_fret: float
    ergonomic_cost: float


class RepeatDetector:
    """Detects repeated measure blocks, unifies fretboard fingerings, and annotates `|: ... :|` barlines."""

    def __init__(
        self,
        similarity_threshold: float = 0.78,
        block_similarity_threshold: float = 0.80,
        single_measure_threshold: float = 0.85,
        min_notes_per_measure: int = 2,
        min_notes_single_measure_repeat: int = 2,
        max_hand_span: int = 5,
    ):
        self.similarity_threshold = float(similarity_threshold)
        self.block_similarity_threshold = float(block_similarity_threshold)
        self.single_measure_threshold = float(single_measure_threshold)
        self.min_notes_per_measure = int(min_notes_per_measure)
        self.min_notes_single_measure_repeat = int(min_notes_single_measure_repeat)
        self.max_hand_span = int(max_hand_span)

    @staticmethod
    def _counter_dice(c1: Counter, c2: Counter) -> float:
        tot = sum(c1.values()) + sum(c2.values())
        if tot == 0:
            return 0.0
        inter = sum((c1 & c2).values())
        return (2.0 * inter) / tot

    @classmethod
    def _extract_measure_features(
        cls,
        notes_by_measure: Dict[int, List[FingeredNote]],
        max_measure: int,
    ) -> List[_MeasureFeature]:
        features: List[_MeasureFeature] = []
        for m_idx in range(max_measure + 1):
            m_notes = [
                n for n in notes_by_measure.get(m_idx, [])
                if not getattr(n, "is_rest", False) and not getattr(n, "tie_stop", False)
            ]
            grid_pitches: Counter = Counter()
            pitches: Counter = Counter()
            frets: List[int] = []
            for n in m_notes:
                q_beat = round(float(n.beat_position) * 2.0) / 2.0
                grid_pitches[(q_beat, int(n.pitch_midi))] += 1
                pitches[int(n.pitch_midi)] += 1
                if int(n.fret) > 0:
                    frets.append(int(n.fret))

            mean_fret = (sum(frets) / len(frets)) if frets else 0.0
            # Ergonomic cost: prefer lower positions and compact fret range within the measure
            fret_spread = (max(frets) - min(frets)) if len(frets) >= 2 else 0
            erg_cost = mean_fret * 0.4 + max(0, fret_spread - 4) * 2.5
            features.append(
                _MeasureFeature(
                    measure_index=m_idx,
                    note_count=len(m_notes),
                    grid_pitches=grid_pitches,
                    pitches=pitches,
                    mean_fret=mean_fret,
                    ergonomic_cost=erg_cost,
                )
            )
        return features

    def measure_similarity(self, f1: _MeasureFeature, f2: _MeasureFeature) -> float:
        if f1.note_count < self.min_notes_per_measure or f2.note_count < self.min_notes_per_measure:
            return 0.0
        grid_sim = self._counter_dice(f1.grid_pitches, f2.grid_pitches)
        pitch_sim = self._counter_dice(f1.pitches, f2.pitches)
        return 0.65 * grid_sim + 0.35 * pitch_sim

    def detect_repeat_blocks(
        self,
        fingered_notes: List[FingeredNote],
    ) -> Tuple[List[RepeatBlock], List[RepeatBlock]]:
        """
        Returns `(consecutive_blocks, all_repeat_pairs)`:
        - `consecutive_blocks`: non-overlapping adjacent repeat sections suitable for `|: ... :|` folding.
        - `all_repeat_pairs`: both consecutive and distant repeated phrase pairs for fingering unification.
        """
        if not fingered_notes:
            return [], []

        notes_by_measure: Dict[int, List[FingeredNote]] = defaultdict(list)
        max_measure = 0
        for n in fingered_notes:
            m_idx = int(n.measure_index)
            notes_by_measure[m_idx].append(n)
            if m_idx > max_measure:
                max_measure = m_idx

        total_measures = max_measure + 1
        if total_measures < 2:
            return [], []

        feats = self._extract_measure_features(notes_by_measure, max_measure)

        # Precompute pairwise similarity matrix
        sim_matrix = [[0.0] * total_measures for _ in range(total_measures)]
        for i in range(total_measures):
            sim_matrix[i][i] = 1.0 if feats[i].note_count >= self.min_notes_per_measure else 0.0
            for j in range(i + 1, total_measures):
                s = self.measure_similarity(feats[i], feats[j])
                sim_matrix[i][j] = s
                sim_matrix[j][i] = s

        candidate_lengths = [16, 12, 8, 6, 4, 3, 2, 1]
        claimed_consecutive = [False] * total_measures
        consecutive_blocks: List[RepeatBlock] = []
        all_repeat_pairs: List[RepeatBlock] = []

        # Pass 1: Detect consecutive repeats [m, m+L-1] == [m+L, m+2L-1] (and K >= 2 repetitions)
        for L in candidate_lengths:
            if 2 * L > total_measures:
                continue
            m = 0
            while m + 2 * L <= total_measures:
                if any(claimed_consecutive[m : m + 2 * L]):
                    m += 1
                    continue

                # Check if block [m, m+L-1] has enough active measures
                active_count = sum(1 for k in range(L) if feats[m + k].note_count >= self.min_notes_per_measure)
                if active_count < max(1, int(round(0.75 * L))):
                    m += 1
                    continue
                if L == 1 and feats[m].note_count < self.min_notes_single_measure_repeat:
                    m += 1
                    continue

                sims = [sim_matrix[m + k][m + L + k] for k in range(L)]
                mean_sim = sum(sims) / L
                min_sim = min(sims)
                req_mean = self.single_measure_threshold if L == 1 else self.block_similarity_threshold
                req_min = self.single_measure_threshold if L == 1 else (self.similarity_threshold - 0.06)

                if mean_sim >= req_mean and min_sim >= req_min:
                    # Check if there are additional consecutive repetitions (K = 3, 4, ...)
                    K = 2
                    sim_accum = list(sims)
                    while m + (K + 1) * L <= total_measures and not any(
                        claimed_consecutive[m + K * L : m + (K + 1) * L]
                    ):
                        next_sims = [sim_matrix[m + k][m + K * L + k] for k in range(L)]
                        if (sum(next_sims) / L) >= req_mean and min(next_sims) >= req_min:
                            sim_accum.extend(next_sims)
                            K += 1
                        else:
                            break

                    overall_sim = round(sum(sim_accum) / len(sim_accum), 4)
                    block = RepeatBlock(
                        start_measure_a=m,
                        start_measure_b=m + L,
                        length=L,
                        similarity=overall_sim,
                        is_consecutive=True,
                        repeat_count=K,
                    )
                    consecutive_blocks.append(block)
                    for r in range(1, K):
                        all_repeat_pairs.append(
                            RepeatBlock(
                                start_measure_a=m,
                                start_measure_b=m + r * L,
                                length=L,
                                similarity=overall_sim,
                                is_consecutive=True,
                                repeat_count=K,
                            )
                        )
                    for idx in range(m, m + K * L):
                        claimed_consecutive[idx] = True
                    m += K * L
                else:
                    m += 1

        consecutive_blocks.sort(key=lambda b: b.start_measure_a)

        # Pass 2: Detect non-adjacent repeated blocks (e.g. Verse 1 vs Verse 2) for fingering unification
        claimed_distant = [False] * total_measures
        for b in consecutive_blocks:
            for r in range(1, b.repeat_count):
                for idx in range(b.start_measure_a + r * b.length, b.start_measure_a + (r + 1) * b.length):
                    claimed_distant[idx] = True

        for L in [16, 12, 8, 6, 4, 2]:
            if 2 * L > total_measures:
                continue
            for m1 in range(0, total_measures - 2 * L + 1):
                active_count = sum(1 for k in range(L) if feats[m1 + k].note_count >= self.min_notes_per_measure)
                if active_count < max(1, int(round(0.75 * L))):
                    continue
                for m2 in range(m1 + L + 1, total_measures - L + 1):
                    if any(claimed_distant[m2 : m2 + L]):
                        continue
                    sims = [sim_matrix[m1 + k][m2 + k] for k in range(L)]
                    mean_sim = sum(sims) / L
                    if mean_sim >= 0.82 and min(sims) >= 0.74:
                        all_repeat_pairs.append(
                            RepeatBlock(
                                start_measure_a=m1,
                                start_measure_b=m2,
                                length=L,
                                similarity=round(mean_sim, 4),
                                is_consecutive=False,
                                repeat_count=2,
                            )
                        )
                        for idx in range(m2, m2 + L):
                            claimed_distant[idx] = True

        return consecutive_blocks, all_repeat_pairs

    def unify_repeated_measure_fingerings(
        self,
        fingered_notes: List[FingeredNote],
        protected_measures: Optional[set[int]] = None,
    ) -> Tuple[List[FingeredNote], Dict[str, Any]]:
        """
        Unifies string/fret/harmonic assignments across all detected repeated measure blocks
        so repeated phrases always use the exact same ergonomic fretboard positions.
        Measures listed in `protected_measures` (e.g., containing user-pinned AR5-8U anchors)
        are preferred as templates and are never overwritten.
        """
        consecutive_blocks, all_repeat_pairs = self.detect_repeat_blocks(fingered_notes)
        if not all_repeat_pairs:
            return fingered_notes, {
                "has_repeats": False,
                "repeat_block_count": 0,
                "consecutive_repeat_count": 0,
                "folded_measure_count": 0,
                "unified_note_count": 0,
                "blocks": [],
            }

        notes_by_measure: Dict[int, List[FingeredNote]] = defaultdict(list)
        max_measure = 0
        for n in fingered_notes:
            m_idx = int(n.measure_index)
            notes_by_measure[m_idx].append(n)
            if m_idx > max_measure:
                max_measure = m_idx

        feats = self._extract_measure_features(notes_by_measure, max_measure)
        protected = {int(m) for m in protected_measures} if protected_measures else set()
        unified_note_count = 0

        for pair in all_repeat_pairs:
            # Decide whether block A or block B has better overall ergonomic fingering
            cost_a = sum(feats[pair.start_measure_a + k].ergonomic_cost for k in range(pair.length))
            cost_b = sum(feats[pair.start_measure_b + k].ergonomic_cost for k in range(pair.length))
            a_has_protected = any((pair.start_measure_a + k) in protected for k in range(pair.length))
            b_has_protected = any((pair.start_measure_b + k) in protected for k in range(pair.length))
            if a_has_protected and not b_has_protected:
                use_b_as_template = False
            elif b_has_protected and not a_has_protected:
                use_b_as_template = True
            else:
                # Prefer A unless B is strictly better by a meaningful margin (AND A is not already canonical for another repeat)
                use_b_as_template = (cost_b + 0.75 < cost_a) and pair.repeat_count == 2

            for k in range(pair.length):
                m_a = pair.start_measure_a + k
                m_b = pair.start_measure_b + k
                if use_b_as_template:
                    dst_m = m_a
                    src_notes = notes_by_measure.get(m_b, [])
                    dst_notes = notes_by_measure.get(m_a, [])
                else:
                    dst_m = m_b
                    src_notes = notes_by_measure.get(m_a, [])
                    dst_notes = notes_by_measure.get(m_b, [])

                if dst_m in protected:
                    continue

                unified_note_count += self._unify_measure_pair(src_notes, dst_notes)

        folded_measure_count = sum(
            b.length * (b.repeat_count - 1) for b in consecutive_blocks
        )
        summary = {
            "has_repeats": len(consecutive_blocks) > 0,
            "repeat_block_count": len(all_repeat_pairs),
            "consecutive_repeat_count": len(consecutive_blocks),
            "folded_measure_count": folded_measure_count,
            "unified_note_count": unified_note_count,
            "blocks": [
                {
                    "start_measure": b.start_measure_a,
                    "end_measure": b.start_measure_a + b.length - 1,
                    "length": b.length,
                    "repeat_count": b.repeat_count,
                    "similarity": b.similarity,
                    "is_consecutive": b.is_consecutive,
                }
                for b in consecutive_blocks
            ],
        }
        return fingered_notes, summary

    def _unify_measure_pair(
        self,
        src_notes: List[FingeredNote],
        dst_notes: List[FingeredNote],
    ) -> int:
        """Copies `(string_index, fret, finger, is_harmonic, harmonic_type, harmonic_fret)` from `src_notes` to matching `dst_notes`."""
        if not src_notes or not dst_notes:
            return 0

        changed = 0
        # Group destination notes by quantized beat slice so we can validate no string collision or span violation occurs
        dst_by_beat: Dict[float, List[FingeredNote]] = defaultdict(list)
        for dn in dst_notes:
            if not getattr(dn, "is_rest", False):
                dst_by_beat[round(float(dn.beat_position), 2)].append(dn)

        used_src_ids = set()
        for b_key, beat_dst_notes in sorted(dst_by_beat.items()):
            # Find candidate source matches for each note in this beat
            proposed_updates: List[Tuple[FingeredNote, FingeredNote]] = []
            for dn in beat_dst_notes:
                best_sn: Optional[FingeredNote] = None
                best_dist = 0.51
                for sn in src_notes:
                    if id(sn) in used_src_ids or getattr(sn, "is_rest", False):
                        continue
                    if int(sn.pitch_midi) != int(dn.pitch_midi):
                        continue
                    dist = abs(float(sn.beat_position) - float(dn.beat_position))
                    if dist <= best_dist:
                        best_dist = dist
                        best_sn = sn
                if best_sn is not None:
                    used_src_ids.add(id(best_sn))
                    proposed_updates.append((dn, best_sn))

            if not proposed_updates:
                continue

            # Simulate applying all proposed updates in this beat slice and verify physical validity
            sim_strings: List[int] = []
            sim_frets: List[int] = []
            update_map = {id(dn): sn for dn, sn in proposed_updates}
            for dn in beat_dst_notes:
                sn = update_map.get(id(dn), dn)
                sim_strings.append(int(sn.string_index))
                if int(sn.fret) > 0 and getattr(sn, "harmonic_type", None) != "natural":
                    sim_frets.append(int(sn.fret))

            # Check no duplicate string in the beat slice and span <= max_hand_span
            if len(sim_strings) == len(set(sim_strings)):
                span = (max(sim_frets) - min(sim_frets)) if len(sim_frets) >= 2 else 0
                if span <= self.max_hand_span:
                    for dn, sn in proposed_updates:
                        if (
                            dn.string_index != sn.string_index
                            or dn.fret != sn.fret
                            or getattr(dn, "is_harmonic", False) != getattr(sn, "is_harmonic", False)
                        ):
                            changed += 1
                        dn.string_index = sn.string_index
                        dn.fret = sn.fret
                        dn.finger = sn.finger
                        dn.is_harmonic = getattr(sn, "is_harmonic", False)
                        dn.harmonic_type = getattr(sn, "harmonic_type", None)
                        dn.harmonic_fret = getattr(sn, "harmonic_fret", None)

        return changed

    def annotate_repeats_on_score_ast(
        self,
        score_ast: ScoreAST,
        consecutive_blocks: Optional[List[RepeatBlock]] = None,
    ) -> List[RepeatBlock]:
        """
        Marks `repeat_open`, `repeat_close`, `is_folded_repeat`, and `canonical_measure_index`
        on `score_ast.measures` (and on their contained `FingeredNote`s).
        """
        if consecutive_blocks is None:
            all_notes = [n for m in score_ast.measures for n in m.notes]
            consecutive_blocks, _ = self.detect_repeat_blocks(all_notes)

        measure_by_idx: Dict[int, Measure] = {m.index: m for m in score_ast.measures}
        for m in score_ast.measures:
            m.repeat_open = False
            m.repeat_close = 0
            m.is_folded_repeat = False
            m.canonical_measure_index = m.index
            for n in m.notes:
                n.canonical_measure_index = m.index

        for b in consecutive_blocks:
            m_open = measure_by_idx.get(b.start_measure_a)
            m_close = measure_by_idx.get(b.start_measure_a + b.length - 1)
            if m_open is None or m_close is None:
                continue
            m_open.repeat_open = True
            m_close.repeat_close = int(b.repeat_count)

            for r in range(1, b.repeat_count):
                for k in range(b.length):
                    canon_idx = b.start_measure_a + k
                    rep_idx = b.start_measure_a + r * b.length + k
                    m_rep = measure_by_idx.get(rep_idx)
                    if m_rep is not None:
                        m_rep.is_folded_repeat = True
                        m_rep.canonical_measure_index = canon_idx
                        for n in m_rep.notes:
                            n.canonical_measure_index = canon_idx

        return consecutive_blocks
