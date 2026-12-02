"""
Deterministic Audio Synthesizer & Zero-Weight DSP Audio-to-Notes Extractor
for the ClefAtelier Public Showcase (MIT License).

Synthesizes original guitar (Karplus-Strong physical pluck model) and piano
(additive harmonic synthesis) audio fixtures, and transcribes clean solo WAV
waveforms via STFT spectral-flux onset segmentation + iterative harmonic-comb
pitch extraction without any external ML weights or proprietary datasets.
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

import numpy as np
import scipy.signal as signal
import soundfile as sf

from pipeline.models import RawNoteEvent

SAMPLE_RATE = 22050


def midi_to_hz(midi: int) -> float:
    return 440.0 * (2.0 ** ((float(midi) - 69.0) / 12.0))


def synthesize_karplus_strong_note(
    freq_hz: float,
    duration_sec: float,
    sr: int = SAMPLE_RATE,
    amplitude: float = 0.45,
    damping: float = 0.9965,
    brightness: float = 0.52,
    rng: Optional[np.random.Generator] = None,
) -> np.ndarray:
    """Physically inspired Karplus-Strong nylon/acoustic guitar pluck."""
    n_samples = max(256, int(round(duration_sec * sr)))
    period = max(4, int(round(sr / max(30.0, freq_hz))))
    local_rng = rng if rng is not None else np.random.default_rng(int(round(freq_hz * 100)))

    noise = local_rng.uniform(-1.0, 1.0, size=period).astype(np.float64)
    # Mix a soft fundamental body sine into initial wavetable for clear bass fundamentals
    phase = 2.0 * np.pi * np.arange(period, dtype=np.float64) / period
    wavetable = 0.45 * noise + 0.55 * np.sin(phase)
    wavetable -= np.mean(wavetable)

    buf = np.zeros(n_samples + period + 2, dtype=np.float64)
    buf[:period] = wavetable
    for i in range(period, len(buf)):
        buf[i] = damping * (brightness * buf[i - period] + (1.0 - brightness) * buf[i - period - 1])

    out = buf[:n_samples].copy()
    fade_len = min(int(0.025 * sr), n_samples // 4)
    if fade_len > 1:
        out[-fade_len:] *= np.linspace(1.0, 0.0, fade_len)
    peak = float(np.max(np.abs(out))) or 1.0
    return (out / peak) * amplitude


def synthesize_piano_tone(
    freq_hz: float,
    duration_sec: float,
    sr: int = SAMPLE_RATE,
    amplitude: float = 0.42,
) -> np.ndarray:
    """Warm additive-harmonic acoustic piano synthesis with percussive hammer transient."""
    n_samples = max(256, int(round(duration_sec * sr)))
    t = np.arange(n_samples, dtype=np.float64) / float(sr)

    harmonics = [(1, 1.0, 2.2), (2, 0.46, 3.0), (3, 0.24, 4.1), (4, 0.12, 5.4), (5, 0.06, 6.8)]
    wave = np.zeros(n_samples, dtype=np.float64)
    for mult, weight, decay_rate in harmonics:
        if freq_hz * mult >= 0.46 * sr:
            continue
        env = np.exp(-decay_rate * t)
        wave += weight * env * np.sin(2.0 * np.pi * freq_hz * mult * t)

    attack_samples = max(8, int(0.006 * sr))
    wave[:attack_samples] *= np.linspace(0.0, 1.0, attack_samples)
    release_samples = min(int(0.03 * sr), n_samples // 4)
    if release_samples > 1:
        wave[-release_samples:] *= np.linspace(1.0, 0.0, release_samples)

    peak = float(np.max(np.abs(wave))) or 1.0
    return (wave / peak) * amplitude


def _render_sequence(
    note_specs: Sequence[Tuple[float, float, int, float]],
    instrument: str = "guitar",
    sr: int = SAMPLE_RATE,
) -> np.ndarray:
    if not note_specs:
        return np.zeros(sr, dtype=np.float32)
    total_sec = max(s + d for s, d, _, _ in note_specs) + 0.35
    mix = np.zeros(int(math.ceil(total_sec * sr)), dtype=np.float64)

    for idx, (start_sec, dur_sec, midi, amp) in enumerate(note_specs):
        freq = midi_to_hz(midi)
        if instrument == "piano":
            tone = synthesize_piano_tone(freq, dur_sec, sr=sr, amplitude=amp)
        else:
            tone = synthesize_karplus_strong_note(
                freq,
                dur_sec,
                sr=sr,
                amplitude=amp,
                rng=np.random.default_rng(1000 + idx * 37 + midi),
            )
        start_idx = int(round(start_sec * sr))
        end_idx = min(len(mix), start_idx + len(tone))
        mix[start_idx:end_idx] += tone[: end_idx - start_idx]

    max_val = float(np.max(np.abs(mix))) or 1.0
    if max_val > 0.92:
        mix = mix * (0.90 / max_val)
    return mix.astype(np.float32)


def build_guitar_etude_notes() -> List[Tuple[float, float, int, float]]:
    """Original 8-bar E-minor 3/4 fingerstyle guitar étude at 90 BPM (bass + arpeggio)."""
    eighth = (60.0 / 90.0) / 2.0  # 1/3 sec per 8th note, 6 8ths per bar = 2.0s/bar
    bar_patterns: List[List[int]] = [
        # Bar 0..1: Em open-string + position arpeggio (bass E2 + B3/E4/G4)
        [40, 59, 67, 59, 64, 59],
        [47, 57, 66, 57, 64, 57],
        # Bar 2..3: Am / C color with D2/D3 range so Drop D advisor works cleanly
        [45, 60, 69, 60, 64, 60],
        [38, 57, 66, 57, 62, 57],
        # Repeat bars 4..5 of bars 0..1 so repeat unification showcases clean |: :|
        [40, 59, 67, 59, 64, 59],
        [47, 57, 66, 57, 64, 57],
        # Bar 6..7: Cadence back to Em
        [43, 59, 67, 59, 71, 59],
        [40, 55, 59, 64, 67, 64],
    ]
    specs: List[Tuple[float, float, int, float]] = []
    t = 0.08
    for bar in bar_patterns:
        for step_idx, midi in enumerate(bar):
            dur = eighth * (1.85 if step_idx == 0 else 0.92)
            amp = 0.52 if step_idx == 0 else 0.40
            specs.append((round(t, 4), round(dur, 4), midi, amp))
            t += eighth
    return specs


def build_piano_etude_notes() -> List[Tuple[float, float, int, float]]:
    """Original 4-bar 4/4 C-major / A-minor two-hand piano étude at 96 BPM."""
    quarter = 60.0 / 96.0  # 0.625s per quarter beat
    # (beat_offset, dur_beats, bass_midi, treble_midi)
    chords: List[Tuple[float, float, int, int]] = [
        (0.0, 1.0, 48, 64), (1.0, 1.0, 55, 67), (2.0, 1.0, 48, 72), (3.0, 1.0, 55, 67),
        (4.0, 1.0, 45, 69), (5.0, 1.0, 52, 72), (6.0, 1.0, 45, 64), (7.0, 1.0, 52, 69),
        (8.0, 1.0, 41, 65), (9.0, 1.0, 48, 69), (10.0, 1.0, 43, 67), (11.0, 1.0, 55, 71),
        (12.0, 1.5, 48, 72), (13.5, 0.5, 52, 71), (14.0, 2.0, 48, 72),
    ]
    specs: List[Tuple[float, float, int, float]] = []
    t0 = 0.08
    for b_off, d_beats, bass_m, treble_m in chords:
        st = t0 + b_off * quarter
        dur = d_beats * quarter * 0.92
        specs.append((round(st, 4), round(dur, 4), bass_m, 0.44))
        specs.append((round(st, 4), round(dur, 4), treble_m, 0.48))
    return specs


def generate_synth_guitar_etude_wav(output_path: str | Path) -> Path:
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    audio = _render_sequence(build_guitar_etude_notes(), instrument="guitar", sr=SAMPLE_RATE)
    sf.write(str(out), audio, SAMPLE_RATE, subtype="PCM_16")
    return out


def generate_synth_piano_etude_wav(output_path: str | Path) -> Path:
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    audio = _render_sequence(build_piano_etude_notes(), instrument="piano", sr=SAMPLE_RATE)
    sf.write(str(out), audio, SAMPLE_RATE, subtype="PCM_16")
    return out


def _harmonic_salience_scores(
    mag_spectrum: np.ndarray,
    freqs: np.ndarray,
    midi_min: int,
    midi_max: int,
) -> dict[int, float]:
    scores: dict[int, float] = {}
    for midi in range(midi_min, midi_max + 1):
        f0 = midi_to_hz(midi)
        sal = 0.0
        for h_idx, h_weight in ((1, 1.0), (2, 0.52), (3, 0.28), (4, 0.14)):
            target = f0 * h_idx
            if target >= freqs[-1]:
                break
            tol = max(2.2, target * 0.018)
            mask = (freqs >= target - tol) & (freqs <= target + tol)
            if np.any(mask):
                sal += h_weight * float(np.max(mag_spectrum[mask]))
        # Guard against picking octave-below subharmonics when fundamental energy itself is tiny
        fund_mask = (freqs >= f0 - max(2.2, f0 * 0.02)) & (freqs <= f0 + max(2.2, f0 * 0.02))
        fund_peak = float(np.max(mag_spectrum[fund_mask])) if np.any(fund_mask) else 0.0
        if fund_peak < 0.14 * sal:
            sal *= 0.22
        scores[midi] = sal
    return scores


def extract_raw_notes_dsp(
    audio_path: str | Path,
    *,
    instrument: str = "guitar",
    max_polyphony: int = 2,
) -> List[RawNoteEvent]:
    """
    Deterministic zero-weight DSP onset segmentation + iterative harmonic-comb
    pitch extractor operating on real WAV waveforms.
    """
    data, sr = sf.read(str(audio_path), always_2d=False)
    mono = np.mean(data, axis=1) if data.ndim > 1 else np.asarray(data, dtype=np.float64)
    if sr != SAMPLE_RATE and len(mono) > 0:
        mono = signal.resample_poly(mono, SAMPLE_RATE, sr)
        sr = SAMPLE_RATE

    if len(mono) < 512:
        return []

    n_fft_flux = 1024
    hop = 256
    stft_freqs, _, zxx = signal.stft(mono, fs=sr, nperseg=n_fft_flux, noverlap=n_fft_flux - hop, boundary="zeros")
    log_mag = np.log1p(50.0 * np.abs(zxx))
    freq_weights = np.sqrt(np.maximum(1.0, stft_freqs / 100.0))[:, None]
    diff = np.maximum(0.0, log_mag[:, 1:] - log_mag[:, :-1])
    flux = np.sum(freq_weights * diff, axis=0)
    frame_times = np.arange(len(flux)) * (hop / float(sr))

    flux_padded = np.concatenate([[0.0], flux, [0.0]])
    min_peak = 0.06 * float(np.max(flux))
    min_dist_frames = max(3, int(round(0.11 * sr / hop)))
    peaks_p, _ = signal.find_peaks(flux_padded, prominence=min_peak, height=min_peak, distance=min_dist_frames)
    peaks = [p - 1 for p in peaks_p if 0 <= p - 1 < len(flux)]

    onset_times: List[float] = [float(frame_times[p]) for p in peaks]
    total_dur = len(mono) / float(sr)
    if not onset_times:
        active = np.where(np.abs(mono) > 0.04)[0]
        if len(active) == 0:
            return []
        onset_times = [float(active[0] / float(sr))]

    midi_min, midi_max = (36, 92) if instrument == "piano" else (38, 84)
    events: List[RawNoteEvent] = []
    n_fft_pitch = 16384
    freqs = np.fft.rfftfreq(n_fft_pitch, d=1.0 / float(sr))

    for idx, t_on in enumerate(onset_times):
        t_next = onset_times[idx + 1] if idx + 1 < len(onset_times) else total_dur
        seg_dur = max(0.08, t_next - t_on)
        win_start = int(round((t_on + min(0.012, seg_dur * 0.12)) * sr))
        win_len = min(len(mono) - win_start, max(1024, int(round(min(0.22, seg_dur * 0.85) * sr))))
        if win_len < 512:
            continue
        segment = mono[win_start : win_start + win_len] * np.hanning(win_len)
        seg_rms = float(np.sqrt(np.mean(segment ** 2)))
        if seg_rms < 0.012:
            continue

        spec = np.abs(np.fft.rfft(segment, n=n_fft_pitch))
        # Attenuate decaying tail from immediately preceding audio right before t_on
        pre_len = min(win_len, max(512, int(round(0.06 * sr))))
        pre_start = max(0, int(round(t_on * sr)) - pre_len)
        if int(round(t_on * sr)) - pre_start >= 512:
            pre_seg = mono[pre_start : int(round(t_on * sr))] * np.hanning(int(round(t_on * sr)) - pre_start)
            pre_spec = np.abs(np.fft.rfft(pre_seg, n=n_fft_pitch)) * (win_len / float(len(pre_seg)))
            delta_spec = np.maximum(0.0, spec - 0.65 * pre_spec)
            if float(np.max(delta_spec)) > 0.15 * float(np.max(spec)):
                spec = delta_spec
        spec_work = spec.copy()

        picked_midis: List[int] = []
        top_sal = 0.0
        for p_iter in range(max_polyphony):
            scores = _harmonic_salience_scores(spec_work, freqs, midi_min, midi_max)
            best_midi, best_sal = max(scores.items(), key=lambda kv: kv[1])
            if p_iter == 0:
                top_sal = best_sal
                if best_sal <= 1e-4:
                    break
            else:
                if best_sal < 0.42 * top_sal:
                    continue
                if any(abs(best_midi - pm) <= 2 or abs(best_midi - pm) in (12, 19, 24) for pm in picked_midis):
                    continue
            picked_midis.append(best_midi)
            # Strip picked fundamental + harmonics including Hann main-lobe width (~10 Hz)
            f0 = midi_to_hz(best_midi)
            for h in range(1, 6):
                fh = f0 * h
                tol = max(9.5, fh * 0.04)
                spec_work[(freqs >= fh - tol) & (freqs <= fh + tol)] = 0.0

        vel = min(1.0, max(0.35, seg_rms * 3.2))
        note_end = min(total_dur, t_on + max(0.18, seg_dur * 0.92))
        for m_val in sorted(picked_midis):
            events.append(
                RawNoteEvent(
                    start_time=round(t_on, 4),
                    end_time=round(note_end, 4),
                    pitch_midi=int(m_val),
                    velocity=round(vel, 3),
                    onset_energy=round(vel, 3),
                )
            )

    events.sort(key=lambda e: (e.start_time, e.pitch_midi))
    return events


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[1]
    samples_dir = root / "frontend" / "public" / "samples"
    g_path = generate_synth_guitar_etude_wav(samples_dir / "synth_guitar_etude.wav")
    p_path = generate_synth_piano_etude_wav(samples_dir / "synth_piano_etude.wav")
    print(f"Generated synthetic showcase audio: {g_path}, {p_path}")
