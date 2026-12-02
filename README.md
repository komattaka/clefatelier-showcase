<div align="center">

<img src="frontend/app/icon.svg" width="84" height="84" alt="ClefAtelier Logo" />

# ClefAtelier

**Local-First Audio-to-Score & Interactive Arrangement Atelier**  
*Zero-Weight Showcase Edition — Guitar TAB + 88-Key Piano Grand Staff • Clamped-State Viterbi HMM • AlphaTab Atelier UI (`ja` / `en` / `de`)*

[![CI](https://github.com/komattaka/clefatelier-showcase/actions/workflows/ci.yml/badge.svg)](https://github.com/komattaka/clefatelier-showcase/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

</div>

---

## Overview

**ClefAtelier** is an interactive Audio-to-Score and sheet-music/TAB arrangement workstation built with **FastAPI**, **Next.js 14 (TypeScript)**, **AlphaTab**, and **WaveSurfer.js**.

This public showcase (`clefatelier-showcase`) isolates the **100% redistributable, zero-external-weight architecture**:
- **Genuine End-to-End Pipeline (No Mock Responses)**: Synthesizes original acoustic guitar (`Karplus-Strong`) and piano (`additive harmonic`) WAV audio locally, runs STFT frequency-weighted spectral-flux onset detection + harmonic-comb pitch extraction, quantizes beats with `TempoTracker`, optimizes ergonomic fretboard positions via **Clamped-State Viterbi HMM**, and exports live **AlphaTex**, **Guitar Pro 5 (`.gp5`)**, **MusicXML 3.1**, **MIDI**, and **Score JSON**.
- **2-Mode Interactive Editor & Live Re-Voicing**: Click any staff or TAB notehead to inspect pitch, switch enharmonic string/fret fingerings (`Mode 1`), correct pitch (`Mode 2`), pin ergonomic anchors (📌), or live re-voice across Drop D / DADGAD / Open G / Open D / Eb / Capo 0–12 (`~0.1s` via `/revoice`).
- **Mutation-Backed Verification Discipline**: Tested end-to-end across backend unit/integration tests, frontend property-based fuzzing, **11 injected mutation kills** (backend + frontend), and zero-error Playwright browser E2E.

> **日本語概要**: **ClefAtelier** は、音源からの採譜（ギターTAB＋88鍵ピアノ大譜表）とブラウザ上の運指・編曲編集を統合したローカル実行型アトリエです。本公開版では非商用研究重みや外部著作物音源を一切含まず、オリジナルの **Karplus-Strong ギター / ピアノ物理合成音 + 決定論的 DSP ピッチ抽出 + Clamped-State Viterbi 運指最適化 + AlphaTab Atelier UI（日本語 / English / Deutsch 3言語対応）** の完全動作構成を公開しています。

---

## Live Demo Preview

<div align="center">
  <img src="docs/media/clefatelier_demo.gif" alt="ClefAtelier Demo Walkthrough" width="840" />
  <br />
  <sub>Full MP4 walkthrough: <a href="docs/media/clefatelier_demo.mp4"><code>docs/media/clefatelier_demo.mp4</code></a> (theme toggle, 3-language switcher, synthetic guitar transcription, latency-compensated cursor playback, 2-mode note editor, Drop D live re-voicing, and 88-key piano grand staff).</sub>
</div>

---

## Architecture

```mermaid
flowchart LR
  UI["Next.js 14 Atelier UI (ja / en / de)"] -->|"POST /api/demo or /api/transcribe (.wav)"| API["FastAPI Backend (asyncio.to_thread)"]
  API -->|"Real WAV Audio"| DSP["Deterministic DSP Extractor (Log-Flux + Harmonic Comb)"]
  DSP --> Tempo["TempoTracker (Beat Grid & 2-Voice Assignment)"]
  Tempo --> GuitarDP["Clamped-State Viterbi HMM (fingering.py)"]
  Tempo --> PianoDP["2-Hand Spatial DP (piano_voice_separator.py)"]
  GuitarDP --> Export["ScoreBuilder + RepeatDetector + TuningAdvisor (.gp5 / .musicxml / AlphaTex / JSON)"]
  PianoDP --> ExportPiano["Grand Staff MusicXML / MIDI / AlphaTex"]
  Export -->|"POST /api/jobs/{id}/revoice (~0.1s)"| UI
  UI --> AlphaTab["AlphaTab SVG + onNotesX Cursor + 2-Mode Note Editor"]
```

Further technical details:
- **[Architecture & Algorithm Deep Dive](docs/ARCHITECTURE.md)**
- **[Decision Trace Ledger Excerpt](docs/DECISION_LEDGER_EXCERPT.md)**

---

## Quick Start (Zero External Weights)

### 1. Backend (Python 3.10+)
```bash
pip install -r backend/requirements.txt
python backend/synth_demo.py
python backend/main.py
# Listening on http://127.0.0.1:8000
```

### 2. Frontend Atelier UI (Node.js 22.18+ / 24+)
```bash
cd frontend
npm ci
npm run dev
# Open http://localhost:3000
```

### 3. Run Verification Suite
```bash
python scripts/audit_public_release.py
python -m pytest backend/tests -v

cd frontend
npm test
npx tsc --noEmit --noUnusedLocals --noUnusedParameters
node scripts/validate_alphatex.js
```

---

## Engineering & Quality Highlights

- **Clamped-State Viterbi Fingering (`backend/pipeline/fingering.py`)**: Balances fretboard ergonomic cost, chord stretch bounds (`<= 5` frets), anchor continuity across open strings, and user-pinned fretboard anchors (`pinned_notes`).
- **Beat-Coordinate Latency-Compensated Playhead**: Tracks AlphaTab `BeatBounds.onNotesX` note coordinates with Web Audio `outputLatency` compensation, eliminating drift across barlines and tempo changes.
- **Strict 3-Language Type Safety (`frontend/lib/i18n.ts`)**: Key-parity enforcement (`validateTranslationsDict`) across Japanese (`ja`), English (`en`), and German (`de`) with template interpolation (`formatI18nTemplate`) and forbidden internal-jargon checks verified by Unit + Mutation Kill 9.
- **License & Asset Transparency**:

| Component | License / Origin | Notes |
|---|---|---|
| Atelier UI, FastAPI Backend, DSP Synth/Extractor & Viterbi Core | **MIT** | Original code & curated pure-OSS pipeline modules |
| Synthetic Guitar & Piano Demo Audio (`.wav`) | **MIT** | Generated deterministically by `backend/synth_demo.py` |
| `@coderline/alphatab` | **MPL-2.0** | Interactive sheet music / TAB engraving engine |
| Bravura Music Font | **SIL OFL 1.1** | Bundled in `frontend/public/font/` |
| Bundled SoundFont Samples (`SONiVOX EAS`, Sonic Network Inc.) | **Apache-2.0** | License preserved in `frontend/public/soundfont/LICENSE` |
| Research Weights / Benchmark GP Files | **Excluded** | Verified absent by `scripts/audit_public_release.py` |

---

## License

Released under the [MIT License](LICENSE).
