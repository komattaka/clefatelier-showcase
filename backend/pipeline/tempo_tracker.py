"""
Beat, Downbeat & Meter Tracking + Piecewise-Linear Score-Time Projection (AR4-1, AR4-2, AR4-3)

Replaces the legacy IOI-median + hardcoded 3/4 TempoTracker with:
1. Hybrid Acoustic Spectral Flux + Note Onset Comb-Filter & DP Beat Tracker (AR4-1):
   - Zero-Numba pure NumPy/SciPy multi-band spectral flux (full guitar compass 75-4500 Hz + bass root
     band 70-250 Hz) fused with extracted note onset/velocity/duration salience envelopes.
   - Evaluates candidate tempos across [66, 202] BPM with 0.1 BPM fine refinement, 8th/16th subdivision
     resonators, and bass-anchored on-beat phase disambiguation.
   - Falls back to discrete Viterbi DP beat tracking on note-only sequences (supporting +/-25% rubato).
2. Automatic Meter (Time Signature: 4/4 vs 3/4) & Downbeat Phase Estimation (AR4-2):
   - Eliminates the legacy hardcoded 3/4 assumption.
   - Scores beat-level accent salience (bass root pitch <= 55, chord polyphony, velocity, duration)
     across candidate meters M in {3, 4} and phases phi in {0..M-1}.
3. Piecewise-Linear Beat Time Map (`beat_times_sec`, `downbeat_times_sec`, `sec_to_beat`, `beat_to_sec`)
   and 2-Voice Polyphonic Rhythm Quantization with Triplet Selection (AR4-3):
   - Separates sustained bass notes (`voice = 2`) from upper melody/arpeggios (`voice = 1`).
   - Preserves Voice 2 bass sustain across upper-voice arpeggio attacks.
   - Selects between duple (16th/32nd) and triplet (8th-triplet / 16th-triplet) subdivisions per beat.
"""

from __future__ import annotations

import io
import logging
import math
from pathlib import Path
from typing import Callable, Dict, List, Optional, Sequence, Tuple, Union
import warnings
import numpy as np
from scipy.interpolate import interp1d
import scipy.io.wavfile as wavfile
import scipy.signal as signal
import soundfile as sf

logger = logging.getLogger(__name__)

from .models import QuantizedNote, RawNoteEvent, TimeSignature


def beat_to_sec_from_map(
    beat_pos: float,
    beat_times_sec: Sequence[float],
    fallback_bpm: float = 120.0,
) -> float:
    """Convert a continuous beat coordinate (0-indexed from beat 0) to seconds using a piecewise-linear beat map."""
    if not beat_times_sec:
        spb = 60.0 / max(1e-3, float(fallback_bpm))
        return max(0.0, float(beat_pos) * spb)

    n_beats = len(beat_times_sec)
    if n_beats == 1:
        spb = 60.0 / max(1e-3, float(fallback_bpm))
        return max(0.0, float(beat_times_sec[0]) + float(beat_pos) * spb)

    b = float(beat_pos)
    if b <= 0.0:
        first_step = max(1e-3, float(beat_times_sec[1] - beat_times_sec[0]))
        return max(0.0, float(beat_times_sec[0]) + b * first_step)

    idx = int(math.floor(b))
    frac = b - idx
    if idx >= n_beats - 1:
        last_step = max(1e-3, float(beat_times_sec[-1] - beat_times_sec[-2]))
        extra = b - float(n_beats - 1)
        return float(beat_times_sec[-1]) + extra * last_step

    t0 = float(beat_times_sec[idx])
    t1 = float(beat_times_sec[idx + 1])
    return t0 + frac * (t1 - t0)


def sec_to_beat_from_map(
    time_sec: float,
    beat_times_sec: Sequence[float],
    fallback_bpm: float = 120.0,
) -> float:
    """Convert a timestamp in seconds to a continuous beat coordinate using a piecewise-linear beat map."""
    if not beat_times_sec:
        spb = 60.0 / max(1e-3, float(fallback_bpm))
        return max(0.0, float(time_sec) / spb)

    n_beats = len(beat_times_sec)
    if n_beats == 1:
        spb = 60.0 / max(1e-3, float(fallback_bpm))
        return max(0.0, (float(time_sec) - float(beat_times_sec[0])) / spb)

    t = float(time_sec)
    t0 = float(beat_times_sec[0])
    if t <= t0:
        first_step = max(1e-3, float(beat_times_sec[1] - t0))
        return max(0.0, (t - t0) / first_step)

    t_last = float(beat_times_sec[-1])
    if t >= t_last:
        last_step = max(1e-3, float(t_last - beat_times_sec[-2]))
        return float(n_beats - 1) + (t - t_last) / last_step

    pos = int(np.searchsorted(beat_times_sec, t, side="right")) - 1
    pos = max(0, min(n_beats - 2, pos))
    ta = float(beat_times_sec[pos])
    tb = float(beat_times_sec[pos + 1])
    span = max(1e-6, tb - ta)
    return float(pos) + (t - ta) / span


class TempoTracker:
    """Estimates musical tempo (BPM), meter (4/4, 3/4, 6/8), beat/downbeat map, and 2-voice rhythm grid."""

    def __init__(
        self,
        default_bpm: float = 84.0,
        time_signature: Optional[TimeSignature] = None,
        initial_beat_offset: float = 0.0,
        allow_2x_disambiguation: bool = True,
        classical_mode: bool = False,
    ):
        self.default_bpm = float(default_bpm)
        self.allow_2x_disambiguation = bool(allow_2x_disambiguation)
        self.classical_mode = bool(classical_mode)
        self._explicit_time_signature = time_signature is not None
        self.time_signature = time_signature or TimeSignature(numerator=4, denominator=4)
        self.beat_unit_quarters: float = (
            1.5
            if (
                self._explicit_time_signature
                and int(self.time_signature.numerator) == 6
                and int(self.time_signature.denominator) == 8
            )
            else 1.0
        )
        self.initial_beat_offset = float(initial_beat_offset)
        self.time_warp_func: Optional[Callable[[float], float]] = None
        self.beat_times_sec: List[float] = []
        self.downbeat_times_sec: List[float] = []
        self.estimated_bpm: float = self.default_bpm
        self.downbeat_phase: int = 0
        self._last_meter_peak_ac: float = 0.0

    @staticmethod
    def _dp_track_beats_classical(
        s_flux: np.ndarray,
        s_bass: np.ndarray,
        fps: float,
        period_sec: float,
        best_phase: float,
        max_time: float,
        alpha: float = 50.0,
    ) -> List[float]:
        """AR5-6C: Phase-anchored Ellis DP rubato beat tracking for expressive classical guitar."""
        uniform = [round(float(t), 4) for t in np.arange(max(0.0, best_phase), max_time, period_sec)]
        if not uniform:
            uniform = [0.0, round(float(period_sec), 4)]

        strength = s_flux + 0.40 * s_bass
        T = len(strength)
        p_f = max(8.0, float(period_sec) * float(fps))
        d_min = max(4, int(round(0.76 * p_f)))
        d_max = max(d_min + 2, int(round(1.25 * p_f)))
        if T <= d_max + 2:
            return uniform

        lags = np.arange(d_min, d_max + 1, dtype=np.float64)
        penalties = float(alpha) * (np.log(lags / p_f) ** 2)
        pen_rev = penalties[::-1].copy()

        cum = np.full(T, -1e12, dtype=np.float64)
        back = np.full(T, -1, dtype=np.int32)
        t0_ref = max(0, min(T - 1, int(round(max(0.0, best_phase) * fps))))
        tol = max(2, int(round(0.18 * p_f)))
        init_lo = max(0, t0_ref - tol)
        init_hi = min(T, t0_ref + tol + 1)
        for t in range(init_lo, init_hi):
            cum[t] = float(strength[t]) - 12.0 * (((t - t0_ref) / p_f) ** 2)

        for t in range(max(init_lo + d_min, d_min), T):
            lo = max(0, t - d_max)
            hi = t - d_min + 1
            win = cum[lo:hi]
            p_slice = pen_rev[len(pen_rev) - (hi - lo) :]
            cand = win - p_slice
            best_off = int(np.argmax(cand))
            val = float(strength[t]) + float(cand[best_off])
            if val > cum[t]:
                cum[t] = val
                back[t] = lo + best_off

        tail_start = max(0, T - d_max)
        best_t = tail_start + int(np.argmax(cum[tail_start:T]))
        frames: List[int] = []
        cur = best_t
        while cur >= 0:
            frames.append(cur)
            cur = int(back[cur])
        frames.reverse()

        beats = [round(float(f) / float(fps), 4) for f in frames]
        if best_phase == 0.0 and beats and beats[0] < 0.12 * period_sec:
            beats[0] = 0.0
        while beats and beats[-1] < max_time - 0.25 * period_sec:
            beats.append(round(beats[-1] + period_sec, 4))
        if len(beats) < 2:
            return uniform
        return beats

    @staticmethod
    def _load_audio_mono(
        audio_source: Optional[Union[str, Path, bytes, np.ndarray, Tuple[np.ndarray, int]]],
        sample_rate: Optional[int] = None,
    ) -> Optional[Tuple[int, np.ndarray]]:
        if audio_source is None:
            return None
        try:
            if isinstance(audio_source, tuple) and len(audio_source) == 2:
                arr, sr = audio_source
                y = np.asarray(arr, dtype=np.float32)
                if y.ndim > 1:
                    y = (
                        np.mean(y, axis=0)
                        if y.shape[0] <= 2 and y.shape[1] > 2
                        else np.mean(y, axis=-1)
                    )
                peak = float(np.max(np.abs(y))) if len(y) else 0.0
                if peak > 0.0:
                    y = y / peak
                return int(sr), y
            if isinstance(audio_source, np.ndarray):
                y = audio_source.astype(np.float32)
                if y.ndim > 1:
                    y = (
                        np.mean(y, axis=0)
                        if y.shape[0] <= 2 and y.shape[1] > 2
                        else np.mean(y, axis=-1)
                    )
                peak = float(np.max(np.abs(y))) if len(y) else 0.0
                if peak > 0.0:
                    y = y / peak
                return int(sample_rate) if sample_rate is not None else 22050, y
            if isinstance(audio_source, (str, Path)):
                p = Path(audio_source)
                if not p.is_file():
                    return None
                try:
                    y, sr = sf.read(str(p), dtype="float32", always_2d=False)
                except Exception:
                    try:
                        with warnings.catch_warnings():
                            warnings.simplefilter("ignore", wavfile.WavFileWarning)
                            sr, y = wavfile.read(str(p))
                    except Exception:
                        import librosa

                        y, sr = librosa.load(str(p), sr=None, mono=True)
            elif isinstance(audio_source, (bytes, bytearray)):
                try:
                    y, sr = sf.read(io.BytesIO(audio_source), dtype="float32", always_2d=False)
                except Exception:
                    try:
                        with warnings.catch_warnings():
                            warnings.simplefilter("ignore", wavfile.WavFileWarning)
                            sr, y = wavfile.read(io.BytesIO(audio_source))
                    except Exception:
                        import librosa

                        y, sr = librosa.load(io.BytesIO(audio_source), sr=None, mono=True)
            else:
                return None

            if y.ndim > 1:
                y = y.mean(axis=-1)
            y = y.astype(np.float32)
            peak = float(np.max(np.abs(y))) if len(y) else 0.0
            if peak > 0.0:
                y /= peak
            return int(sr), y
        except Exception as exc:
            logger.warning("[TempoTracker] Failed to load audio for beat tracking (%s): %s", type(audio_source).__name__, exc)
            return None

    @staticmethod
    def _compute_spectral_flux(
        sr: int,
        y: np.ndarray,
        target_fps: float = 100.0,
    ) -> Tuple[np.ndarray, np.ndarray, float]:
        """Compute full-band guitar spectral flux and low-frequency bass flux without Numba."""
        hop = max(1, int(round(sr / target_fps)))
        fps = float(sr) / float(hop)
        nperseg = hop * 4
        freqs, _, zxx = signal.stft(
            y,
            fs=sr,
            nperseg=nperseg,
            noverlap=nperseg - hop,
            boundary="zeros",
        )
        mag = np.log1p(20.0 * np.abs(zxx))
        diff = np.maximum(0.0, mag[:, 1:] - mag[:, :-1])

        w_all = np.ones_like(freqs)
        w_all[(freqs < 75.0) | (freqs > 4500.0)] = 0.0
        w_all[(freqs >= 75.0) & (freqs <= 350.0)] = 1.8
        flux = np.concatenate([[0.0], (diff * w_all[:, None]).sum(axis=0)])
        p95 = float(np.percentile(flux, 95)) if len(flux) else 1.0
        if p95 > 0.0:
            flux = np.clip(flux / p95, 0.0, 2.5)

        w_bass = np.zeros_like(freqs)
        w_bass[(freqs >= 70.0) & (freqs <= 250.0)] = 1.0
        b_flux = np.concatenate([[0.0], (diff * w_bass[:, None]).sum(axis=0)])
        bp95 = float(np.percentile(b_flux, 95)) if len(b_flux) else 1.0
        if bp95 > 0.0:
            b_flux = np.clip(b_flux / bp95, 0.0, 2.5)

        return flux, b_flux, fps

    @staticmethod
    def _build_note_envelopes(
        events: Sequence[RawNoteEvent],
        n_frames: int,
        fps: float,
    ) -> Tuple[np.ndarray, np.ndarray]:
        note_env = np.zeros(n_frames, dtype=np.float32)
        bass_env = np.zeros(n_frames, dtype=np.float32)
        if not events or n_frames <= 0:
            return note_env, bass_env

        for e in events:
            idx = int(round(float(e.start_time) * fps))
            if 0 <= idx < n_frames:
                dur = max(0.05, float(e.end_time - e.start_time))
                vel = float(getattr(e, "velocity", 0.8) or 0.8)
                if vel > 1.0:
                    vel = min(1.0, vel / 127.0)
                w_n = 0.8 + 0.4 * vel + 0.5 * min(1.0, dur / 0.4)
                note_env[idx] += w_n
                if int(e.pitch_midi) <= 55:
                    bass_env[idx] += 1.5 * w_n

        pos_n = note_env[note_env > 0]
        if len(pos_n) > 0:
            np90 = float(np.percentile(pos_n, 90))
            if np90 > 0.0:
                note_env = np.clip(note_env / np90, 0.0, 2.5)

        pos_b = bass_env[bass_env > 0]
        if len(pos_b) > 0:
            bp90 = float(np.percentile(pos_b, 90))
            if bp90 > 0.0:
                bass_env = np.clip(bass_env / bp90, 0.0, 2.5)

        return note_env, bass_env

    def estimate_bpm_from_events(
        self,
        events: List[RawNoteEvent],
        audio_source: Optional[Union[str, Path, bytes, np.ndarray]] = None,
    ) -> float:
        """Estimates fundamental BPM from audio + note events (or IOI clustering when audio is absent)."""
        if audio_source is not None:
            _, _, bpm, _ = self.track_beats(events, audio_source=audio_source)
            return round(float(bpm), 1)

        if len(events) < 2:
            return self.default_bpm

        # Group simultaneous chord notes within 35ms into attacks
        onsets = sorted(float(e.start_time) for e in events)
        attack_times = [onsets[0]]
        for t in onsets[1:]:
            if t - attack_times[-1] > 0.035:
                attack_times.append(t)

        if len(attack_times) < 2:
            return self.default_bpm

        intervals: List[float] = []
        for i in range(len(attack_times) - 1):
            ioi = attack_times[i + 1] - attack_times[i]
            if 0.08 <= ioi <= 2.5:
                intervals.append(ioi)

        if not intervals:
            return self.default_bpm

        intervals.sort()
        median_ioi = intervals[len(intervals) // 2]
        if median_ioi <= 0:
            return self.default_bpm

        raw_bpm = 60.0 / median_ioi
        while raw_bpm < 55.0:
            raw_bpm *= 2.0
        while raw_bpm > 165.0:
            raw_bpm /= 2.0

        return round(float(raw_bpm), 1)

    def estimate_time_signature(
        self,
        events: Sequence[RawNoteEvent],
        beat_times: Optional[Sequence[float]] = None,
    ) -> Tuple[TimeSignature, int]:
        """
        AR4-2 / AR5-4: Automatically estimates meter (4/4 vs 3/4 vs 6/8) and downbeat phase phi in {0..M-1}
        from beat-level bass, chord, velocity, duration accent periodicity, and ternary subdivision ratio.
        Also updates `self.beat_unit_quarters` (`1.0` for X/4, `0.5` for 6/8 eighth-beat, `1.5` for 6/8 dotted-quarter).
        """
        self._last_meter_peak_ac = 0.0
        beats = list(beat_times) if beat_times is not None else list(self.beat_times_sec)
        if self._explicit_time_signature:
            if int(self.time_signature.numerator) == 6 and int(self.time_signature.denominator) == 8:
                if len(beats) >= 2:
                    dt_med = float(np.median(np.diff(beats)))
                    self.beat_unit_quarters = 0.5 if dt_med <= 0.50 else 1.5
                else:
                    self.beat_unit_quarters = 1.5
            else:
                self.beat_unit_quarters = 1.0
            return self.time_signature, 0

        self.beat_unit_quarters = 1.0
        if len(beats) < 6 or not events:
            return TimeSignature(numerator=4, denominator=4), 0

        K = len(beats)
        accents = np.zeros(K, dtype=np.float64)
        bass_accents = np.zeros(K, dtype=np.float64)
        upper_accents = np.zeros(K, dtype=np.float64)
        min_pitch_at_b = np.full(K, 127.0, dtype=np.float64)
        prev_min_p: Optional[int] = None

        for k in range(K):
            t_b = beats[k]
            dt_prev = (beats[k] - beats[k - 1]) if k > 0 else (beats[1] - beats[0])
            dt_next = (beats[k + 1] - beats[k]) if k + 1 < K else dt_prev
            win_lo = t_b - 0.22 * dt_prev
            win_hi = t_b + 0.22 * dt_next
            notes_on_b = [e for e in events if win_lo <= float(e.start_time) <= win_hi]
            if not notes_on_b:
                continue

            min_p = min(int(e.pitch_midi) for e in notes_on_b)
            min_pitch_at_b[k] = float(min_p)
            max_dur = max(float(e.end_time - e.start_time) for e in notes_on_b)
            max_vel = max(float(getattr(e, "velocity", 0.8) or 0.8) for e in notes_on_b)
            if max_vel > 1.0:
                max_vel /= 127.0
            n_simul = len({int(e.pitch_midi) for e in notes_on_b}) if self.classical_mode else len(notes_on_b)

            bass_w = 0.0
            if min_p <= 48:
                bass_w = 2.6
            elif min_p <= 55:
                bass_w = 1.9
            elif min_p <= 59:
                bass_w = 0.5

            dur_w = 0.9 * min(2.0, max_dur / max(0.2, dt_next))
            chord_w = 0.7 * min(4, n_simul - 1)
            change_w = (
                0.6
                if (self.classical_mode and min_p <= 59 and (prev_min_p is None or min_p != prev_min_p))
                else 0.0
            )
            if self.classical_mode:
                prev_min_p = min_p
            score_k = bass_w + dur_w + chord_w + 0.8 * max_vel + change_w
            accents[k] = score_k
            bass_accents[k] = bass_w + 0.5 * dur_w + change_w
            if min_p > 55:
                upper_accents[k] = 1.0 + 0.4 * n_simul

        # Restrict periodicity/downbeat scoring to the active beat prefix (up through the last beat with notes)
        # so trailing silent padding beats at the end of Mode B / audio tracks do not bias downbeat means.
        active_indices = np.where(accents > 0)[0]
        k_active = int(active_indices[-1]) + 1 if len(active_indices) > 0 else K
        k_active = max(6, min(K, k_active)) if K >= 6 else K

        def _score_meter(m_val: int) -> Tuple[float, int]:
            best_m_sc = -1e9
            best_phi = 0
            sc_phi0 = -1e9
            for phi in range(m_val):
                down_idx = list(range(phi, k_active, m_val))
                other_idx = [i for i in range(k_active) if (i - phi) % m_val != 0]
                if not down_idx or not other_idx:
                    continue
                down_mean = float(accents[down_idx].mean())
                other_mean = float(accents[other_idx].mean())
                bass_contrast = float(bass_accents[down_idx].mean() - bass_accents[other_idx].mean())
                # Waltz / 3-beat accompaniment pattern: bass on beat 0, upper chords/arpeggio on beats 1..M-1
                upper_other = float(upper_accents[other_idx].mean())
                init_bonus = 0.25 if (phi == 0 and accents[0] > 0.5) else 0.0
                sc = (down_mean - 0.75 * other_mean) + 0.85 * bass_contrast + 0.25 * upper_other + init_bonus
                if phi == 0:
                    sc_phi0 = sc
                if sc > best_m_sc:
                    best_m_sc = sc
                    best_phi = phi
            # Only shift downbeat phase away from beat 0 if beat 0 lacks a bass root and beat `best_phi`
            # exhibits a decisive anacrusis->downbeat bass entry
            if best_phi != 0:
                if not (bass_accents[0] == 0.0 and bass_accents[best_phi] >= 1.9 and best_m_sc > sc_phi0 + 2.2):
                    best_phi = 0
            return best_m_sc, best_phi

        sc3, phi3 = _score_meter(3)
        sc4, phi4 = _score_meter(4)

        # Compute normalized autocorrelation on bass_accents (active range)
        b_active = bass_accents[:k_active]
        b_centered = b_active - b_active.mean()
        denom = float(np.dot(b_centered, b_centered)) + 1e-6
        ac3 = float(np.dot(b_centered[:-3], b_centered[3:])) / denom if k_active > 6 else 0.0
        ac4 = float(np.dot(b_centered[:-4], b_centered[4:])) / denom if k_active > 8 else 0.0
        ac6 = float(np.dot(b_centered[:-6], b_centered[6:])) / denom if k_active > 12 else 0.0
        self._last_meter_peak_ac = float(max(ac3, ac4))

        # 6/8 Mode 1 (eighth-note beat tracking): requires strong 6-beat + 3-beat periodicity over 4/4 AND
        # clear primary (beat 0) > secondary (beat 3) > weak ({1,2,4,5}) contrast over active beats.
        if k_active >= 12 and ac6 > ac4 + 0.15 and ac3 > ac4 + 0.15 and ac6 > 0.20:
            best_sc6 = -1e9
            best_phi6: Optional[int] = None
            sc6_phi0 = -1e9
            for phi in range(6):
                p0_idx = list(range(phi, k_active, 6))
                p3_idx = list(range((phi + 3) % 6, k_active, 6))
                wk_idx = [i for i in range(k_active) if (i - phi) % 6 not in (0, 3)]
                if not p0_idx or not p3_idx or not wk_idx:
                    continue
                prim = float(accents[p0_idx].mean())
                sec = float(accents[p3_idx].mean())
                wm = float(accents[wk_idx].mean())
                p0_pitch = float(min_pitch_at_b[p0_idx].mean())
                p3_pitch = float(min_pitch_at_b[p3_idx].mean())
                asym_ok = (prim > sec + 0.12) or (prim > sec + 0.04 and p0_pitch + 1.0 < p3_pitch)
                sc6 = (prim - wm) + 0.5 * (sec - wm) + (0.15 if phi == 0 else 0.0)
                if phi == 0 and asym_ok and sec > wm + 0.25:
                    sc6_phi0 = sc6
                if asym_ok and sec > wm + 0.25 and sc6 > best_sc6:
                    best_sc6 = sc6
                    best_phi6 = phi
            if best_phi6 is not None:
                if best_phi6 != 0 and not (
                    bass_accents[0] == 0.0 and bass_accents[best_phi6] >= 1.9 and best_sc6 > sc6_phi0 + 1.5
                ):
                    best_phi6 = 0 if sc6_phi0 > -1e8 else None
                if best_phi6 is not None:
                    self.beat_unit_quarters = 0.5
                    return TimeSignature(numerator=6, denominator=8), best_phi6

        # 6/8 Mode 2 (dotted-quarter beat tracking): pure ternary intra-beat subdivision without 4/4 periodicity
        bin_hits = 0
        tern_hits = 0
        tot_sub = 0
        beats_arr = np.asarray(beats, dtype=float)
        for e in events:
            idx = int(np.searchsorted(beats_arr, float(e.start_time), side="right")) - 1
            if 0 <= idx < K - 1:
                dt_b = beats[idx + 1] - beats[idx]
                if dt_b <= 0.05:
                    continue
                frac = (float(e.start_time) - beats[idx]) / dt_b
                if 0.18 <= frac <= 0.82:
                    tot_sub += 1
                    d_bin = abs(frac - 0.50)
                    d_tern = min(abs(frac - 1.0 / 3.0), abs(frac - 2.0 / 3.0))
                    if d_tern + 0.03 < d_bin and d_tern <= 0.11:
                        tern_hits += 1
                    elif d_bin + 0.03 < d_tern and d_bin <= 0.11:
                        bin_hits += 1
        tern_r = tern_hits / max(1, tot_sub)
        bin_r = bin_hits / max(1, tot_sub)
        dt_med = float(np.median(np.diff(beats))) if K > 1 else 0.5
        est_bpm = 60.0 / max(1e-3, dt_med)
        if est_bpm <= 92.0 and tot_sub >= 20 and tern_r >= 0.72 and bin_r <= 0.06 and ac4 <= 0.15 and ac3 <= 0.15:
            _, phi2 = _score_meter(2)
            self.beat_unit_quarters = 1.5
            return TimeSignature(numerator=6, denominator=8), phi2

        tot3 = sc3 + 1.5 * ac3
        if self.classical_mode:
            tot4 = sc4 + 1.5 * ac4
            if tot3 > tot4 and ac3 > ac4 + 0.08 and ac3 > 0.0:
                return TimeSignature(numerator=3, denominator=4), phi3
            return TimeSignature(numerator=4, denominator=4), phi4

        tot4 = (sc4 + 1.5 * ac4) + 0.45  # Empirical prior favoring 4/4 unless 3/4 periodicity is decisive

        if tot3 > tot4 and ac3 > ac4 + 0.08:
            return TimeSignature(numerator=3, denominator=4), phi3
        return TimeSignature(numerator=4, denominator=4), phi4

    def track_beats(
        self,
        events: List[RawNoteEvent],
        audio_source: Optional[Union[str, Path, bytes, np.ndarray]] = None,
        bpm: Optional[float] = None,
    ) -> Tuple[List[float], List[float], float, TimeSignature]:
        """
        AR4-1 + AR4-2 + AR5-4: Computes beat_times_sec, downbeat_times_sec, estimated_bpm, and time_signature.
        Also populates `self.time_warp_func` (`sec_to_beat`) for backward compatibility.
        """
        loaded = self._load_audio_mono(audio_source)
        if loaded is not None:
            sr, y = loaded
            flux, b_flux, fps = self._compute_spectral_flux(sr, y, target_fps=100.0)
            note_env, bass_note_env = self._build_note_envelopes(events, len(flux), fps)

            win = signal.windows.gaussian(9, 2.0)
            win /= win.sum()
            if events:
                s_flux = np.convolve(0.55 * flux + 0.45 * note_env, win, mode="same")
                s_bass = np.convolve(0.50 * b_flux + 0.50 * bass_note_env, win, mode="same")
            else:
                s_flux = np.convolve(flux, win, mode="same")
                s_bass = np.convolve(b_flux, win, mode="same")

            dur = len(s_flux) / fps

            def _bpm_prior(cand_bpm: float) -> float:
                if 80.0 <= cand_bpm <= 168.0:
                    return 1.0
                if cand_bpm < 80.0:
                    return math.exp(-0.5 * ((80.0 - cand_bpm) / 20.0) ** 2)
                return math.exp(-0.5 * ((cand_bpm - 168.0) / 30.0) ** 2)

            def _eval_bpm_comb(cand_bpm: float, n_half: int = 14) -> Tuple[float, float]:
                period = 60.0 / cand_bpm
                half_p = 0.5 * period
                prior = _bpm_prior(cand_bpm)

                best_sc = -1e9
                best_ph = 0.0
                for h_ph in np.linspace(0.0, half_p, n_half, endpoint=False):
                    tatum = np.arange(h_ph, dur, half_p)
                    if len(tatum) < 8:
                        continue
                    t_idx = np.clip(np.round(tatum * fps).astype(int), 0, len(s_flux) - 1)
                    idx_even = t_idx[0::2]
                    idx_odd = t_idx[1::2]
                    sub4_a = np.clip(
                        np.round((tatum[:-1] + 0.25 * period) * fps).astype(int),
                        0,
                        len(s_flux) - 1,
                    )
                    m_sub4 = float(s_flux[sub4_a].mean()) if len(sub4_a) else 0.0

                    on_0 = float(s_flux[idx_even].mean()) + 0.40 * float(s_bass[idx_even].mean())
                    off_0 = float(s_flux[idx_odd].mean())
                    on_1 = float(s_flux[idx_odd].mean()) + 0.40 * float(s_bass[idx_odd].mean())
                    off_1 = float(s_flux[idx_even].mean())

                    d0 = min(h_ph, period - h_ph) / period
                    b0 = 0.18 * math.exp(-0.5 * (d0 / 0.07) ** 2)
                    ph1 = h_ph + half_p
                    d1 = min(ph1, period - ph1) / period
                    b1 = 0.18 * math.exp(-0.5 * (d1 / 0.07) ** 2)

                    sc0 = (0.58 * on_0 + 0.34 * off_0 + 0.08 * m_sub4 + b0) * prior
                    sc1 = (0.58 * on_1 + 0.34 * off_1 + 0.08 * m_sub4 + b1) * prior
                    if sc0 >= sc1:
                        sc, ph = sc0, float(h_ph)
                    else:
                        sc, ph = sc1, float(ph1)
                    if sc > best_sc:
                        best_sc = sc
                        best_ph = ph
                return best_sc, best_ph

            def _eval_triplet_comb(cand_bpm: float, n_ph: int = 16) -> Tuple[float, float, float, float]:
                period = 60.0 / cand_bpm
                prior = _bpm_prior(cand_bpm)
                best_sc = -1e9
                best_ph = 0.0
                best_sw_trip = 0.0
                best_bin_50 = 0.0
                for ph in np.linspace(0.0, period, n_ph, endpoint=False):
                    tb = np.arange(ph, max(ph, dur - period), period)
                    if len(tb) < 4:
                        continue
                    b_idx = np.clip(np.round(tb * fps).astype(int), 0, len(s_flux) - 1)
                    t13 = np.clip(np.round((tb + period / 3.0) * fps).astype(int), 0, len(s_flux) - 1)
                    t23 = np.clip(np.round((tb + 2.0 * period / 3.0) * fps).astype(int), 0, len(s_flux) - 1)
                    t50 = np.clip(np.round((tb + 0.5 * period) * fps).astype(int), 0, len(s_flux) - 1)
                    on_sc = float(s_flux[b_idx].mean()) + 0.40 * float(s_bass[b_idx].mean())
                    m13 = float(s_flux[t13].mean())
                    m23 = float(s_flux[t23].mean())
                    m50 = float(s_flux[t50].mean())
                    sw_trip = 0.5 * (m13 + m23)
                    d0 = min(ph, period - ph) / period
                    b0 = 0.18 * math.exp(-0.5 * (d0 / 0.07) ** 2)
                    sc = (0.58 * on_sc + 0.34 * max(m23, sw_trip) + 0.08 * m13 + b0) * prior
                    if sc > best_sc:
                        best_sc = sc
                        best_ph = float(ph)
                        best_sw_trip = sw_trip
                        best_bin_50 = m50
                return best_sc, best_ph, best_sw_trip, best_bin_50

            if bpm is not None and bpm > 0:
                best_bpm = float(bpm)
                _, best_phase = _eval_bpm_comb(best_bpm, n_half=24)
            else:
                best_score = -1e9
                best_bpm = self.default_bpm
                best_phase = 0.0
                for cand in np.linspace(66.0, 202.0, 273):
                    sc, ph = _eval_bpm_comb(float(cand), n_half=14)
                    if sc > best_score:
                        best_score = sc
                        best_bpm = float(cand)
                        best_phase = ph

                did_2x = False
                did_trip = False
                ac_f = None
                ac_b = None
                if self.allow_2x_disambiguation and len(s_flux) > 10:
                    s0 = s_flux - float(s_flux.mean())
                    sb0 = s_bass - float(s_bass.mean())
                    denom_f = float(np.dot(s0, s0))
                    denom_b = float(np.dot(sb0, sb0))
                    if denom_f > 1e-6 and denom_b > 1e-6:
                        ac_f = signal.correlate(s0, s0, mode="full")[len(s0) - 1 :] / denom_f
                        ac_b = signal.correlate(sb0, sb0, mode="full")[len(sb0) - 1 :] / denom_b

                # AR5-4 + AR5-8 Phase 3B: Autocorrelation- & Swing-guarded 2x disambiguation (fast Bossa/Jazz)
                if (
                    self.allow_2x_disambiguation
                    and 70.0 <= best_bpm <= 102.0
                    and 2.0 * best_bpm <= 204.0
                    and ac_f is not None
                    and ac_b is not None
                ):
                    lag1 = int(round((60.0 / best_bpm) * fps))
                    lag2 = int(round((60.0 / (2.0 * best_bpm)) * fps))
                    if 1 <= lag2 and lag1 < len(ac_f) - 2:
                        a1 = float(np.max(ac_f[max(1, lag1 - 2) : min(len(ac_f), lag1 + 3)]))
                        a2 = float(np.max(ac_f[max(1, lag2 - 2) : min(len(ac_f), lag2 + 3)]))
                        ba1 = float(np.max(ac_b[max(1, lag1 - 2) : min(len(ac_b), lag1 + 3)]))
                        ba2 = float(np.max(ac_b[max(1, lag2 - 2) : min(len(ac_b), lag2 + 3)]))
                        cand_2x = 2.0 * best_bpm
                        sc_2x, ph_2x = _eval_bpm_comb(cand_2x, n_half=14)
                        unpen_1x = best_score / max(1e-6, _bpm_prior(best_bpm))
                        unpen_2x = sc_2x / max(1e-6, _bpm_prior(cand_2x))

                        hit_std = (
                            best_bpm <= 95.0
                            and a1 > 0.0
                            and a2 >= 0.15
                            and a2 >= 1.45 * a1
                            and ba2 > ba1
                            and unpen_2x >= 0.88 * unpen_1x
                        )
                        hit_sw = False
                        if not hit_std and ba2 > ba1 and a2 >= 0.15 and unpen_2x >= 0.88 * unpen_1x:
                            p1 = 60.0 / best_bpm
                            tb1 = np.arange(best_phase, max(best_phase, dur - p1), p1)
                            if len(tb1) >= 4:
                                i1_23 = np.clip(np.round((tb1 + 2.0 * p1 / 3.0) * fps).astype(int), 0, len(s_flux) - 1)
                                i1_50 = np.clip(np.round((tb1 + 0.5 * p1) * fps).astype(int), 0, len(s_flux) - 1)
                                sw1_r = float(s_flux[i1_23].mean()) / max(1e-4, float(s_flux[i1_50].mean()))
                            else:
                                sw1_r = 0.0

                            p2 = 60.0 / cand_2x
                            tb2 = np.arange(ph_2x, max(ph_2x, dur - p2), p2)
                            if len(tb2) >= 6:
                                i2_23 = np.clip(np.round((tb2 + 2.0 * p2 / 3.0) * fps).astype(int), 0, len(s_flux) - 1)
                                i2_50 = np.clip(np.round((tb2 + 0.5 * p2) * fps).astype(int), 0, len(s_flux) - 1)
                                sw2_r = float(s_flux[i2_23].mean()) / max(1e-4, float(s_flux[i2_50].mean()))
                            else:
                                sw2_r = 0.0

                            if sw1_r >= 0.78 and a2 >= 0.90 * max(1e-4, a1):
                                hit_sw = True
                            elif best_bpm <= 80.0 and sw2_r >= 1.35 and a2 >= 1.10 * max(1e-4, a1):
                                hit_sw = True

                        if hit_std or hit_sw:
                            best_bpm = cand_2x
                            best_score = sc_2x
                            best_phase = ph_2x
                            did_2x = True

                # AR5-8 Phase 3B: Autocorrelation- & Ternary-guarded 1.5x -> 2/3x triplet/shuffle rescue
                if (
                    self.allow_2x_disambiguation
                    and not did_2x
                    and 112.0 <= best_bpm <= 148.0
                    and ac_f is not None
                ):
                    cand_2_3 = best_bpm * (2.0 / 3.0)
                    if 72.0 <= cand_2_3 <= 98.0:
                        p_cur = 60.0 / best_bpm

                        def _ac_peak_at(mult: float) -> float:
                            lag = int(round(mult * p_cur * fps))
                            if lag < 2 or lag >= len(ac_f) - 2:
                                return 0.0
                            return float(np.max(ac_f[lag - 2 : lag + 3]))

                        a1_cur = _ac_peak_at(1.0)
                        a15 = _ac_peak_at(1.5)
                        a2_cur = _ac_peak_at(2.0)
                        a3 = _ac_peak_at(3.0)
                        a4 = _ac_peak_at(4.0)
                        a6 = _ac_peak_at(6.0)
                        sc_sw, ph_sw, sw_trip, bin_50 = _eval_triplet_comb(cand_2_3, n_ph=16)
                        unpen_cur = best_score / max(1e-6, _bpm_prior(best_bpm))
                        unpen_sw = sc_sw / max(1e-6, _bpm_prior(cand_2_3))
                        if (
                            a3 >= a2_cur
                            and a3 > a4
                            and a6 > a4
                            and a6 >= 0.12
                            and a15 >= 0.65 * max(1e-4, a1_cur)
                            and sw_trip >= 2.0 * max(1e-4, bin_50)
                            and unpen_sw >= 0.94 * unpen_cur
                        ):
                            best_bpm = cand_2_3
                            best_score = sc_sw
                            best_phase = ph_sw
                            did_trip = True

                for cand in np.linspace(max(60.0, best_bpm - 1.0), min(208.0, best_bpm + 1.0), 21):
                    if did_trip:
                        sc, ph, _, _ = _eval_triplet_comb(float(cand), n_ph=20)
                    else:
                        sc, ph = _eval_bpm_comb(float(cand), n_half=24)
                    if sc > best_score:
                        best_score = sc
                        best_bpm = float(cand)
                        best_phase = ph

            period = 60.0 / best_bpm
            while best_phase >= period * 0.65:
                best_phase -= period
            if best_phase < 0.12 * period:
                best_phase = 0.0

            max_time = max(dur, max((float(e.end_time) for e in events), default=0.0) + period)
            comb_beats = [round(float(t), 4) for t in np.arange(max(0.0, best_phase), max_time, period)]
            if not comb_beats:
                comb_beats = [0.0, round(period, 4)]

            if self.classical_mode:
                dp_beats = self._dp_track_beats_classical(
                    s_flux, s_bass, fps, period, best_phase, max_time, alpha=50.0
                )
                ts_dp, ph_dp = self.estimate_time_signature(events, dp_beats)
                ac_dp = self._last_meter_peak_ac
                buq_dp = self.beat_unit_quarters
                if ac_dp < 0.15:
                    ts_cb, ph_cb = self.estimate_time_signature(events, comb_beats)
                    ac_cb = self._last_meter_peak_ac
                    if ac_cb > ac_dp + 0.08:
                        beat_times, est_ts, db_phase = comb_beats, ts_cb, ph_cb
                    else:
                        self.beat_unit_quarters = buq_dp
                        beat_times, est_ts, db_phase = dp_beats, ts_dp, ph_dp
                else:
                    beat_times, est_ts, db_phase = dp_beats, ts_dp, ph_dp
            else:
                beat_times = comb_beats
                est_ts, db_phase = self.estimate_time_signature(events, beat_times)
            self.time_signature = est_ts
            self.downbeat_phase = db_phase
            self.estimated_bpm = round(float(best_bpm), 1)
            self.beat_times_sec = beat_times
            m_step = max(
                1,
                int(round(self.time_signature.quarter_beats_per_measure / max(1e-3, self.beat_unit_quarters))),
            )
            self.downbeat_times_sec = beat_times[db_phase::m_step]
            if not self.downbeat_times_sec:
                self.downbeat_times_sec = [beat_times[0]]

            self.time_warp_func = lambda t: sec_to_beat_from_map(
                t, self.beat_times_sec, fallback_bpm=self.estimated_bpm
            )
            return (
                self.beat_times_sec,
                self.downbeat_times_sec,
                self.estimated_bpm,
                self.time_signature,
            )

        # Note-only mode (synthetic tests, rubato unit tests, or custom_raw_events without audio)
        self.analyze_dynamic_beats_from_events(events, bpm=bpm)
        return (
            self.beat_times_sec,
            self.downbeat_times_sec,
            self.estimated_bpm,
            self.time_signature,
        )

    def build_beat_grid(
        self,
        events: List[RawNoteEvent],
        bpm: Optional[float] = None,
    ) -> List[float]:
        """Generates beat timestamps [b_0, b_1, ... b_K]."""
        if self.beat_times_sec and bpm is None:
            return list(self.beat_times_sec)
        effective_bpm = bpm or self.estimate_bpm_from_events(events)
        beat_duration = 60.0 / effective_bpm

        m_step = max(
            1,
            int(round(self.time_signature.quarter_beats_per_measure / max(1e-3, self.beat_unit_quarters))),
        )
        if not events:
            num_beats = m_step * 8
            return [round(i * beat_duration, 4) for i in range(num_beats + 1)]

        start_time = 0.0 if min(e.start_time for e in events) < 0.25 * beat_duration else min(e.start_time for e in events)
        end_time = max(e.end_time for e in events) + beat_duration * 2
        total_duration = end_time - start_time

        num_beats = int(math.ceil(total_duration / beat_duration)) + m_step
        return [round(start_time + i * beat_duration, 4) for i in range(num_beats + 1)]

    def analyze_dynamic_beats_from_events(
        self,
        events: List[RawNoteEvent],
        bpm: Optional[float] = None,
    ) -> None:
        """
        Note-only Beat & Rubato Time Warping Engine:
        - Supports monophonic rubato sequences (Viterbi DP beat tracking, 0 drift on +/-25% sine rubato).
        - Supports polyphonic note sequences with automatic meter detection (4/4 vs 3/4 vs 6/8) and piecewise-linear beat map.
        """
        effective_bpm = float(bpm or self.estimate_bpm_from_events(events))
        self.estimated_bpm = effective_bpm
        base_beat_duration = 60.0 / max(1e-3, effective_bpm)

        if len(events) < 4:
            max_t = max((float(e.end_time) for e in events), default=base_beat_duration * 4) + base_beat_duration * 2
            n_b = max(4, int(math.ceil(max_t / base_beat_duration)) + 1)
            self.beat_times_sec = [round(i * base_beat_duration, 4) for i in range(n_b)]
            m_step = max(
                1,
                int(round(self.time_signature.quarter_beats_per_measure / max(1e-3, self.beat_unit_quarters))),
            )
            self.downbeat_times_sec = self.beat_times_sec[0::m_step]
            self.time_warp_func = lambda t: sec_to_beat_from_map(
                t, self.beat_times_sec, fallback_bpm=effective_bpm
            )
            return

        events_sorted = sorted(events, key=lambda e: e.start_time)
        attacks = []
        cur_group = [events_sorted[0]]
        for e in events_sorted[1:]:
            if e.start_time - cur_group[0].start_time <= 0.05:
                cur_group.append(e)
            else:
                attacks.append(
                    (
                        float(cur_group[0].start_time),
                        min(int(n.pitch_midi) for n in cur_group),
                        max(float(getattr(n, "velocity", 0.8) or 0.8) for n in cur_group),
                        len(cur_group),
                        cur_group,
                    )
                )
                cur_group = [e]
        if cur_group:
            attacks.append(
                (
                    float(cur_group[0].start_time),
                    min(int(n.pitch_midi) for n in cur_group),
                    max(float(getattr(n, "velocity", 0.8) or 0.8) for n in cur_group),
                    len(cur_group),
                    cur_group,
                )
            )

        has_downbeat_cues = any(a[1] <= 56 or a[3] >= 2 for a in attacks)

        if not has_downbeat_cues and bpm is None:
            # Mode A: Beat-level Viterbi DP tracker for rubato sequences
            N = len(attacks)
            D = np.full(N, -1e9)
            P = np.full(N, -1, dtype=int)
            prev_dt = np.zeros(N)
            D[0] = 10.0
            prev_dt[0] = base_beat_duration

            for i in range(1, N):
                best_score = -1e9
                best_j = -1
                best_dt = base_beat_duration
                for j in range(max(0, i - 4), i):
                    dt = attacks[i][0] - attacks[j][0]
                    if 0.25 * base_beat_duration <= dt <= 1.75 * base_beat_duration:
                        expected = prev_dt[j] if prev_dt[j] > 0 else base_beat_duration
                        penalty = (
                            40.0 * (math.log(dt / expected)) ** 2
                            + 5.0 * (math.log(dt / base_beat_duration)) ** 2
                        )
                        score = D[j] + 10.0 - penalty
                        if score > best_score:
                            best_score = score
                            best_j = j
                            best_dt = dt
                if best_j != -1:
                    D[i] = best_score
                    P[i] = best_j
                    prev_dt[i] = 0.7 * prev_dt[best_j] + 0.3 * best_dt

            curr = int(np.argmax(D))
            path = []
            while curr != -1:
                path.append(curr)
                curr = P[curr]
            path.reverse()

            if len(path) >= 2:
                beat_times = [round(float(attacks[idx][0]), 4) for idx in path]
                b_dur = (beat_times[-1] - beat_times[0]) / max(1, len(beat_times) - 1)
                beat_times.append(round(beat_times[-1] + b_dur, 4))
                beat_times.append(round(beat_times[-1] + b_dur, 4))
                self.beat_times_sec = beat_times
                est_ts, db_phase = self.estimate_time_signature(events, self.beat_times_sec)
                self.time_signature = est_ts
                self.downbeat_phase = db_phase
                m_step = max(
                    1,
                    int(round(self.time_signature.quarter_beats_per_measure / max(1e-3, self.beat_unit_quarters))),
                )
                self.downbeat_times_sec = self.beat_times_sec[db_phase::m_step]
                self.time_warp_func = lambda t: sec_to_beat_from_map(
                    t, self.beat_times_sec, fallback_bpm=effective_bpm
                )
                return

        # Mode B: Steady / polyphonic note-envelope grid starting at 0.0 (or initial_beat_offset)
        first_t = float(attacks[0][0])
        phase = first_t % base_beat_duration
        if phase < 0.15 * base_beat_duration or phase > 0.85 * base_beat_duration:
            grid_start = 0.0
        else:
            grid_start = 0.0 if bpm is not None else phase

        max_audio_time = max(float(e.end_time) for e in events) + base_beat_duration * 2
        n_beats = max(4, int(math.ceil((max_audio_time - grid_start) / base_beat_duration)) + 1)
        self.beat_times_sec = [round(grid_start + i * base_beat_duration, 4) for i in range(n_beats)]
        est_ts, db_phase = self.estimate_time_signature(events, self.beat_times_sec)
        self.time_signature = est_ts
        self.downbeat_phase = db_phase
        m_step = max(
            1,
            int(round(self.time_signature.quarter_beats_per_measure / max(1e-3, self.beat_unit_quarters))),
        )
        self.downbeat_times_sec = self.beat_times_sec[db_phase::m_step]
        self.time_warp_func = lambda t: sec_to_beat_from_map(
            t, self.beat_times_sec, fallback_bpm=effective_bpm
        )

    @staticmethod
    def assign_voices(events: Sequence[RawNoteEvent], classical_mode: bool = False) -> List[int]:
        """
        AR4-3 / AR5-6C: Separates solo guitar note events into:
          - Voice 1: Upper melody, inner arpeggio, tremolo strokes, or homorhythmic chords
          - Voice 2: Lower sustained bass notes (`pitch_midi <= 55`) that ring beneath upper-voice activity,
            plus (when `classical_mode=True`) thumb (`p`) accompaniment beneath rapid tremolo repeats
            and short classical bass arpeggio roots.
        """
        n_events = len(events)
        if n_events == 0:
            return []

        voices = [1] * n_events
        is_rapid_repeat = [False] * n_events
        if classical_mode:
            by_pitch: Dict[int, List[Tuple[float, int]]] = {}
            for idx, ev in enumerate(events):
                by_pitch.setdefault(int(ev.pitch_midi), []).append((float(ev.start_time), idx))
            for pitch_list in by_pitch.values():
                if len(pitch_list) < 2:
                    continue
                pitch_list.sort(key=lambda x: x[0])
                for k in range(len(pitch_list) - 1):
                    dt_rep = pitch_list[k + 1][0] - pitch_list[k][0]
                    if 0.02 <= dt_rep <= 0.18:
                        is_rapid_repeat[pitch_list[k][1]] = True
                        is_rapid_repeat[pitch_list[k + 1][1]] = True

        for i, e_i in enumerate(events):
            p_i = int(e_i.pitch_midi)
            t_on = float(e_i.start_time)
            t_off = float(e_i.end_time)
            dur_i = t_off - t_on

            # Base AR4-3 rule (active for all styles)
            if p_i <= 55 and dur_i >= 0.18:
                has_upper_independent = False
                for j, e_j in enumerate(events):
                    if i == j or int(e_j.pitch_midi) <= p_i:
                        continue
                    tj_on = float(e_j.start_time)
                    tj_off = float(e_j.end_time)
                    dur_j = tj_off - tj_on
                    # Case 1: Upper note attacks while the bass note is sustaining
                    if t_on + 0.04 < tj_on < t_off - 0.04:
                        has_upper_independent = True
                        break
                    # Case 2: Plucked simultaneously, but bass sustains significantly longer than upper note
                    if abs(tj_on - t_on) <= 0.04 and dur_i >= dur_j + 0.15:
                        has_upper_independent = True
                        break

                if has_upper_independent:
                    voices[i] = 2
                    continue

            if not classical_mode or is_rapid_repeat[i]:
                continue

            # Classical Rule 1 (AR5-6C): Tremolo thumb (p) accompaniment beneath >= 2 rapid upper strokes
            if p_i <= 60:
                trem_by_pitch: Dict[int, List[float]] = {}
                for j, e_j in enumerate(events):
                    if i == j or not is_rapid_repeat[j]:
                        continue
                    p_j = int(e_j.pitch_midi)
                    if p_j < p_i + 5:
                        continue
                    dt = float(e_j.start_time) - t_on
                    if 0.03 <= dt <= 0.34:
                        trem_by_pitch.setdefault(p_j, []).append(float(e_j.start_time))
                has_tremolo_upper = False
                for ts_list in trem_by_pitch.values():
                    if len(ts_list) >= 2:
                        ts_list.sort()
                        if any(0.02 <= (ts_list[k + 1] - ts_list[k]) <= 0.18 for k in range(len(ts_list) - 1)):
                            has_tremolo_upper = True
                            break
                if has_tremolo_upper:
                    voices[i] = 2
                    continue

            # Classical Rule 2 (AR5-6C): Classical bass arpeggio root followed quickly by upper melody (>= +7 st)
            if p_i <= 55 and dur_i >= 0.10:
                for j, e_j in enumerate(events):
                    if i == j or int(e_j.pitch_midi) < p_i + 7:
                        continue
                    dt = float(e_j.start_time) - t_on
                    if 0.03 <= dt <= 0.24:
                        voices[i] = 2
                        break

        return voices

    def quantize_to_grid(
        self,
        events: List[RawNoteEvent],
        bpm: Optional[float] = None,
        audio_source: Optional[Union[str, Path, bytes, np.ndarray]] = None,
    ) -> List[QuantizedNote]:
        """
        Projects raw note events onto the 2-voice measure/beat grid using the Piecewise-Linear Beat Time Map.
        - Preserves Voice 2 sustained bass notes across Voice 1 arpeggios.
        - Selects between duple (16th/32nd) and triplet (8th-triplet / 16th-triplet) subdivisions per beat.
        - Retains cross-barline sustain duration so ScoreBuilder can split into tied note pairs (`tie_start`/`tie_stop`).
        """
        if not events:
            return []

        self.track_beats(events, audio_source=audio_source, bpm=bpm)
        beats_per_measure = self.time_signature.quarter_beats_per_measure
        unit_q = max(1e-3, float(getattr(self, "beat_unit_quarters", 1.0) or 1.0))

        from .chord_stroke_detector import detect_rolled_arpeggio_clusters

        sec_per_beat = 60.0 / max(30.0, float(self.estimated_bpm) * unit_q)
        arpeggio_map = detect_rolled_arpeggio_clusters(
            events,
            time_warp_func=self.time_warp_func,
            unit_q=unit_q,
            sec_per_beat=sec_per_beat,
            beat_times_sec=self.beat_times_sec,
            classical_mode=self.classical_mode,
        )

        voices = self.assign_voices(events, classical_mode=self.classical_mode)
        for arp_idx in arpeggio_map:
            voices[arp_idx] = 1

        # Compute continuous start/end beat coordinates (normalized to quarter-note beats) for every event
        cont_starts = [
            arpeggio_map[idx].anchor_beat if idx in arpeggio_map else float(self.time_warp_func(e.start_time)) * unit_q
            for idx, e in enumerate(events)
        ]
        cont_ends = [
            max(cs + 0.125, float(self.time_warp_func(e.end_time)) * unit_q)
            for cs, e in zip(cont_starts, events)
        ]

        # Voice-independent monophonic overlap clamping on identical pitch re-attacks
        for i in range(len(events)):
            vi = voices[i]
            pi = int(events[i].pitch_midi)
            for j in range(len(events)):
                if i == j:
                    continue
                if cont_starts[j] > cont_starts[i] + 0.05 and cont_starts[j] < cont_ends[i]:
                    # Truncate if same pitch re-attacks, or if both are Voice 2 bass notes (< 52)
                    if int(events[j].pitch_midi) == pi or (
                        vi == 2 and voices[j] == 2 and int(events[j].pitch_midi) <= 52 and pi <= 52
                    ):
                        cont_ends[i] = max(cont_starts[i] + 0.125, cont_starts[j])

        # Determine per-beat whether triplet subdivision (1/3, 1/6) fits better than duple (1/4, 1/8)
        beat_is_triplet: Dict[int, bool] = {}
        by_beat: Dict[int, List[float]] = {}
        for cs in cont_starts:
            b_int = int(math.floor(cs + 1e-6))
            frac = cs - b_int
            if 0.14 <= frac <= 0.86:
                by_beat.setdefault(b_int, []).append(frac)

        for b_int, fracs in by_beat.items():
            err_duple = sum(min(abs(f - g) for g in (0.25, 0.50, 0.75)) for f in fracs) / len(fracs)
            err_trip = sum(min(abs(f - g) for g in (1.0 / 3.0, 2.0 / 3.0)) for f in fracs) / len(fracs)
            beat_is_triplet[b_int] = (err_trip + 0.022 < err_duple) and (err_trip < 0.048)

        quantized: List[QuantizedNote] = []
        for idx, e in enumerate(events):
            cs = cont_starts[idx]
            ce = cont_ends[idx]
            b_int = int(math.floor(cs + 1e-6))
            use_triplet = beat_is_triplet.get(b_int, False)

            if audio_source is not None:
                # 24 divisions per quarter note (exact LCM of duple 1/2, 1/4, 1/8 and triplet 1/3, 1/6 grids)
                start_divs = round(cs * 24.0)
                snapped_global_start = start_divs / 24.0
                dur_divs = max(2, round((ce - snapped_global_start) * 24.0))
                snapped_dur = dur_divs / 24.0
                rem_div = int(start_divs) % 24
                is_trip_note = use_triplet or (rem_div in (4, 8, 16, 20)) or (int(dur_divs) in (4, 8, 16))
            elif use_triplet:
                snapped_global_start = round(cs * 6.0) / 6.0
                raw_dur = max(1.0 / 6.0, ce - snapped_global_start)
                snapped_dur = max(1.0 / 6.0, round(raw_dur * 6.0) / 6.0)
                is_trip_note = (abs((snapped_global_start * 3.0) - round(snapped_global_start * 3.0)) < 1e-3) and (
                    abs((snapped_global_start * 2.0) - round(snapped_global_start * 2.0)) > 1e-2
                    or abs((snapped_dur * 2.0) - round(snapped_dur * 2.0)) > 1e-2
                )
            else:
                raw_measure_idx = int(cs // beats_per_measure)
                beat_in_m = cs % beats_per_measure
                snapped_b = self._snap_beat(beat_in_m)
                snapped_global_start = raw_measure_idx * beats_per_measure + snapped_b
                snapped_dur = self._snap_duration(max(0.25, ce - cs))
                is_trip_note = False

            measure_idx = int(math.floor((snapped_global_start + 1e-6) / beats_per_measure))
            beat_in_measure = round(snapped_global_start - measure_idx * beats_per_measure, 4)
            if beat_in_measure >= beats_per_measure - 1e-4:
                measure_idx += 1
                beat_in_measure = 0.0

            quantized.append(
                QuantizedNote(
                    measure_index=measure_idx,
                    beat_position=beat_in_measure,
                    duration_beats=round(snapped_dur, 4),
                    pitch_midi=e.pitch_midi,
                    velocity=e.velocity,
                    start_time_sec=e.start_time,
                    duration_sec=max(0.05, e.end_time - e.start_time),
                    voice=voices[idx],
                    is_triplet=is_trip_note,
                    stroke_direction=arpeggio_map[idx].direction if idx in arpeggio_map else None,
                )
            )

        quantized.sort(key=lambda n: (n.measure_index, n.beat_position, n.voice, -n.pitch_midi))
        return quantized

    def _snap_beat(self, beat: float) -> float:
        """Prioritizes snapping to 8th note grid (0.0, 0.5, 1.0...) with 16th/triplet support."""
        beats_per_m = self.time_signature.quarter_beats_per_measure
        grid_8th = [i * 0.5 for i in range(int(beats_per_m * 2) + 1)]
        closest_8th = min(grid_8th, key=lambda p: abs(p - beat))
        if abs(beat - closest_8th) <= 0.15:
            return round(closest_8th, 4)

        grid_trip = [i / 3.0 for i in range(int(beats_per_m * 3) + 1)]
        closest_trip = min(grid_trip, key=lambda p: abs(p - beat))
        grid_16th = [i * 0.25 for i in range(int(beats_per_m * 4) + 1)]
        closest_16th = min(grid_16th, key=lambda p: abs(p - beat))

        if abs(beat - closest_trip) + 0.02 < abs(beat - closest_16th):
            return round(closest_trip, 4)
        return round(closest_16th, 4)

    def _snap_duration(self, dur_beats: float) -> float:
        """Snaps duration to natural musical lengths including dotted, tied, and triplet values."""
        standard_durations = [
            0.25,
            1.0 / 3.0,
            0.5,
            2.0 / 3.0,
            0.75,
            1.0,
            1.5,
            2.0,
            2.5,
            3.0,
            3.5,
            4.0,
        ]
        if dur_beats > 4.0:
            return round(dur_beats * 4.0) / 4.0
        closest = min(standard_durations, key=lambda d: abs(d - dur_beats))
        return round(closest, 4)


def _section_clean_bpm(vals: Sequence[float]) -> float:
    """Robustly average BPMs within a tempo section, ignoring brief ritardando/fermata outliers."""
    if not vals:
        return 120.0
    ordered = sorted(vals)
    if len(ordered) >= 4:
        mid = len(ordered) // 2
        med = ordered[mid] if len(ordered) % 2 == 1 else 0.5 * (ordered[mid - 1] + ordered[mid])
        inliers = [v for v in ordered if abs(v - med) <= 0.18 * med]
        if len(inliers) >= 2:
            ordered = inliers
    return float(max(20, min(360, int(round(sum(ordered) / len(ordered))))))


def stabilize_notated_measure_bpms(
    raw_measure_bpms: Sequence[float],
    *,
    default_bpm: float = 120.0,
    min_section_bars: int = 4,
    min_abs_delta_bpm: float = 8.0,
    min_rel_delta: float = 0.12,
    max_sections: int = 8,
) -> Tuple[float, List[float]]:
    """
    Smooth natural live-performance per-measure BPM jitter (±1–5 BPM) into clean section averages,
    while preserving genuine multi-movement tempo modulations (e.g., Barrios La Catedral).

    Does NOT alter beat_times_sec or acoustic timestamps; adjusts only notated Measure.bpm values.
    """
    fallback = float(max(20, min(360, int(round(float(default_bpm or 120.0))))))
    if not raw_measure_bpms:
        return (fallback, [])

    clean: List[float] = []
    for raw in raw_measure_bpms:
        try:
            v = float(raw)
        except (TypeError, ValueError):
            v = fallback
        if not math.isfinite(v) or v <= 0.0:
            v = fallback
        clean.append(max(20.0, min(360.0, v)))

    n = len(clean)
    min_len = max(2, int(min_section_bars))
    if n < 2 * min_len:
        u = _section_clean_bpm(clean)
        return (u, [u] * n)

    logs = [math.log(v) for v in clean]
    p1 = [0.0] * (n + 1)
    p2 = [0.0] * (n + 1)
    for i, lv in enumerate(logs):
        p1[i + 1] = p1[i] + lv
        p2[i + 1] = p2[i] + lv * lv

    def _seg_cost(i: int, j: int) -> float:
        length = j - i
        s1 = p1[j] - p1[i]
        s2 = p2[j] - p2[i]
        return max(0.0, s2 - (s1 * s1) / float(length))

    # Penalty tuned so random ±4% rubato noise & brief ritardandos stay unified while >=12% sustained shifts split
    split_penalty = 0.08
    k_max = max(1, min(int(max_sections), n // min_len))
    inf = 1e18

    dp: List[List[float]] = [[inf] * (n + 1) for _ in range(k_max + 1)]
    parent: List[List[int]] = [[-1] * (n + 1) for _ in range(k_max + 1)]
    for j in range(min_len, n + 1):
        dp[1][j] = _seg_cost(0, j)
        parent[1][j] = 0

    for k in range(2, k_max + 1):
        for j in range(k * min_len, n + 1):
            best_c = inf
            best_i = -1
            for i in range((k - 1) * min_len, j - min_len + 1):
                c = dp[k - 1][i] + split_penalty + _seg_cost(i, j)
                if c < best_c:
                    best_c = c
                    best_i = i
            dp[k][j] = best_c
            parent[k][j] = best_i

    best_k = 1
    best_total = inf
    for k in range(1, k_max + 1):
        if dp[k][n] < best_total:
            best_total = dp[k][n]
            best_k = k

    bounds: List[Tuple[int, int]] = []
    cur = n
    k_cur = best_k
    while k_cur >= 1 and cur > 0:
        prev = parent[k_cur][cur]
        bounds.append((prev, cur))
        cur = prev
        k_cur -= 1
    bounds.reverse()

    segments: List[List[Any]] = [
        [s, e, _section_clean_bpm(clean[s:e])] for s, e in bounds
    ]

    # Merge any incoherent short-outlier segments (e.g. 2-bar ending ritardando) or tiny adjacent deltas
    min_coherent = max(3, min_len - 1)
    while len(segments) > 1:
        incoherent_idx = -1
        for idx, (s, e, sec_bpm) in enumerate(segments):
            inlier_cnt = sum(1 for v in clean[s:e] if abs(v - float(sec_bpm)) <= 0.12 * float(sec_bpm))
            if inlier_cnt < min_coherent:
                incoherent_idx = idx
                break
        if incoherent_idx >= 0:
            if incoherent_idx == 0:
                merge_at = 0
            elif incoherent_idx == len(segments) - 1:
                merge_at = len(segments) - 2
            else:
                cur_m = float(segments[incoherent_idx][2])
                d_left = abs(cur_m - float(segments[incoherent_idx - 1][2]))
                d_right = abs(cur_m - float(segments[incoherent_idx + 1][2]))
                merge_at = incoherent_idx - 1 if d_left <= d_right else incoherent_idx
            left = segments[merge_at]
            right = segments[merge_at + 1]
            segments[merge_at : merge_at + 2] = [[left[0], right[1], _section_clean_bpm(clean[left[0] : right[1]])]]
            continue

        weakest_idx = -1
        weakest_rel = inf
        for idx in range(len(segments) - 1):
            m1 = float(segments[idx][2])
            m2 = float(segments[idx + 1][2])
            abs_d = abs(m2 - m1)
            rel_d = abs_d / max(1e-6, min(m1, m2))
            if abs_d < min_abs_delta_bpm or rel_d < min_rel_delta:
                if rel_d < weakest_rel:
                    weakest_rel = rel_d
                    weakest_idx = idx
        if weakest_idx < 0:
            break
        left = segments[weakest_idx]
        right = segments[weakest_idx + 1]
        merged = [left[0], right[1], _section_clean_bpm(clean[left[0] : right[1]])]
        segments[weakest_idx : weakest_idx + 2] = [merged]

    out = [fallback] * n
    for s, e, sec_bpm in segments:
        for idx in range(s, e):
            out[idx] = float(sec_bpm)

    return (out[0], out)
