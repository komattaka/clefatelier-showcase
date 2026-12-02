# ClefAtelier Showcase — Architecture & Engineering Deep Dive

## 1. Local Clean Architecture (No Cloud Emulators)

Inspired by [Decision D-013](DECISION_LEDGER_EXCERPT.md#d-013), ClefAtelier avoids heavyweight distributed boilerplate in favor of two decoupled, high-responsiveness local processes connected via REST + static artifact streaming:

1. **FastAPI Async Backend (`backend/main.py`)**:
   - Executes CPU-bound DSP extraction and Viterbi HMM inference inside `asyncio.to_thread(...)` so concurrent UI status and artifact requests remain non-blocking.
   - Enforces path-traversal sanitization (`_is_safe_segment` + `Path.is_relative_to`) on `/api/jobs/{job_id}/artifact/{filename}`.
2. **Next.js 14 Atelier UI (`frontend/`)**:
   - Renders engraved 5-line notation, 6-string guitar TAB, and 88-key piano grand staves via `@coderline/alphatab`.
   - Synchronizes real-audio waveforms (`wavesurfer.js`) with AlphaTab `BeatBounds.onNotesX` latency-compensated cursor tracking.
   - Provides strict TypeScript 3-language localization (`ja` / `en` / `de`) verified by runtime dictionary key-parity + forbidden-term assertions (`validateTranslationsDict`).

---

## 2. Core Showcase Algorithms

### A. Zero-Weight Deterministic DSP Transcription (`backend/synth_demo.py`)
Instead of bundling research-only neural weights, this showcase pairs original MIT-licensed physical/additive synthesizers (`Karplus-Strong` nylon/steel string synthesis & additive harmonic piano synthesis) with an authentic DSP analyzer:
- **Frequency-Weighted Log-Spectral Flux**: Computes `log1p(50 * |Z(t, f)|)` weighted by `sqrt(max(1, f / 100 Hz))` to detect both bass fundamentals and delicate upper-voice arpeggio plucks.
- **Onset-Delta Harmonic Comb**: Attenuates lingering decay spectra immediately prior to each onset, then scores candidate MIDI notes via weighted harmonic comb summation (`h = 1..4`) with iterative spectral subtraction for polyphonic separation.

### B. Clamped-State Viterbi Guitar Fingering (`backend/pipeline/fingering.py`)
Given quantized note slices, `FingeringOptimizer` solves ergonomic fretboard placement:
- **Physical Constraints**: Disallows two simultaneous notes on the same string and enforces ergonomic fret-span bounds (`<= 5` frets).
- **Stateful Left-Hand Anchor**: Preserves hand anchor across open-string (`fret = 0`) plucks so positions do not jump erratically between open bass notes.
- **User Clamped Anchors (`pinned_notes`)**: Clicking 📌 in the UI fixes specific notes (`measure`, `beat`, `pitch -> (string, fret)`), forcing the dynamic programmer to re-route neighboring measures smoothly around user intent via `POST /api/jobs/{id}/revoice`.

### C. Engraving Cursor & 2-Mode Note Editor (`frontend/components/ScoreEditor.tsx`)
- **Latency-Compensated Playhead**: Interpolates between actual rendered `BeatBounds.onNotesX` notehead positions using `ctx.outputLatency` compensation, avoiding linear bar-width drift.
- **Dual-Staff Selection**: Converts screen coordinates through AlphaTab `NoteBounds` back into score note indices with inverted string mapping (`alphaTabString = 7 - guitarString`), supporting **Mode 1 (Enharmonic Same-Pitch Re-Fingering)** and **Mode 2 (Pitch Correction + Audio Preview)** with bounded Undo/Redo.

---

## 3. Dual-Layer Verification Pyramid

| Layer | Mechanism | Concrete Verification Target |
|---|---|---|
| **Static Audit** | `scripts/audit_public_release.py` | Blocks `.onnx`/`.mp3`/`.gp*`, prior tables, secrets, and local path leaks |
| **Backend Tests + Mutation** | `backend/tests/test_showcase_backend.py` | DSP pitch recall, Clamped Viterbi pins, FastAPI endpoints, traversal & pin-bypass mutants |
| **Frontend Unit + Property + Mutation** | `frontend/tests/*.test.mjs` | 37 tests incl. 100-trial rubato/cursor properties & **9 injected code mutants** |
| **Compiler & Parser** | `tsc --noUnusedLocals` + `validate_alphatex.js` | Zero unused symbols; real AlphaTab importer check across 2-voice, Drop D, 6/8 & piano |
| **Real Browser E2E** | `frontend/scripts/test_showcase_e2e.js` | Zero console/network/HTTP errors across `ja`/`en`/`de`, Guitar/Piano demos, WAV upload, Drop D, MIDI cursor |
