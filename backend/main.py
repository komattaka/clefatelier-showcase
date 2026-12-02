"""
ClefAtelier Showcase FastAPI Server (MIT License, Zero External Model Weights).

Exposes non-blocking local endpoints (`asyncio.to_thread`):
- GET  /health, /healthz
- POST /api/demo
- POST /api/transcribe
- POST /api/jobs/{job_id}/revoice
- GET  /api/jobs/{job_id}/artifact/{filename}
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from pipeline.models import TuningConfig
from showcase_pipeline import ShowcasePipeline

STANDARD_TUNING = ["E2", "A2", "D3", "G3", "B3", "E4"]
SAFE_ID_PATTERN = re.compile(r"^[a-zA-Z0-9_.-]+$")
ALLOWED_TIME_SIGNATURES = {"4/4", "3/4", "6/8", "2/4", "5/4"}
ALLOWED_BPM_SCALES = (0.5, 1.0, 2.0)
MAX_JOB_ARTIFACTS = int(os.getenv("CLEFATELIER_MAX_JOB_ARTIFACTS", "24"))

BACKEND_DIR = Path(__file__).resolve().parent
REPO_ROOT = BACKEND_DIR.parent
ARTIFACTS_ROOT = Path(os.getenv("CLEFATELIER_ARTIFACTS_DIR", str(BACKEND_DIR / "job_artifacts")))
SAMPLES_ROOT = (REPO_ROOT / "frontend" / "public" / "samples").resolve()
GUITAR_DEMO_WAV = SAMPLES_ROOT / "synth_guitar_etude.wav"
PIANO_DEMO_WAV = SAMPLES_ROOT / "synth_piano_etude.wav"


def _is_safe_segment(value: str) -> bool:
    return bool(value) and value not in (".", "..") and ".." not in value and bool(SAFE_ID_PATTERN.match(value))


def _new_job_id(prefix: str) -> str:
    return f"{prefix}-{int(time.time() * 1000)}-{uuid.uuid4().hex[:6]}"


def _prune_old_artifacts(max_keep: int = MAX_JOB_ARTIFACTS) -> None:
    if max_keep <= 0 or not ARTIFACTS_ROOT.is_dir():
        return
    try:
        dirs = [p for p in ARTIFACTS_ROOT.iterdir() if p.is_dir() and (p.name.startswith("job-") or p.name.startswith("demo-"))]
        if len(dirs) <= max_keep:
            return
        dirs.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        for old_dir in dirs[max_keep:]:
            shutil.rmtree(old_dir, ignore_errors=True)
    except OSError:
        pass


def _parse_tuning_arg(tuning_raw: Optional[Any], capo: int = 0) -> TuningConfig:
    if capo < 0 or capo > 12:
        raise ValueError(f"Capo must be between 0 and 12 (got {capo})")
    if tuning_raw is None:
        return TuningConfig.from_note_names(STANDARD_TUNING, capo=capo) if capo else TuningConfig()
    if isinstance(tuning_raw, list):
        notes = [str(x).strip() for x in tuning_raw if str(x).strip()]
    elif isinstance(tuning_raw, str):
        s = tuning_raw.strip()
        if not s:
            return TuningConfig.from_note_names(STANDARD_TUNING, capo=capo) if capo else TuningConfig()
        notes = [str(x).strip() for x in json.loads(s)] if s.startswith("[") else [x.strip() for x in s.split(",") if x.strip()]
    else:
        raise ValueError(f"Unsupported tuning format: {type(tuning_raw)}")
    if len(notes) != 6:
        raise ValueError(f"Tuning must contain exactly 6 strings (got {len(notes)})")
    return TuningConfig.from_note_names(notes, capo=capo)


def _format_response(job_id: str, results: Dict[str, Any], audio_url: Optional[str] = None) -> Dict[str, Any]:
    gp5_path = results.get("gp5_path")
    midi_path = results.get("midi_path")
    json_filename = os.path.basename(results["json_path"])
    musicxml_filename = os.path.basename(results["musicxml_path"])

    gp5_url = f"/api/jobs/{job_id}/artifact/{os.path.basename(gp5_path)}" if gp5_path else None
    midi_url = f"/api/jobs/{job_id}/artifact/{os.path.basename(midi_path)}" if midi_path else None
    json_url = f"/api/jobs/{job_id}/artifact/{json_filename}"
    musicxml_url = f"/api/jobs/{job_id}/artifact/{musicxml_filename}"

    score_payload = results["score_ast"].model_dump() if hasattr(results.get("score_ast"), "model_dump") else {}
    score_payload.update({
        "alphaTex": results["alpha_tex"],
        "alphaTexUnfolded": results.get("alpha_tex_unfolded", results["alpha_tex"]),
        "notes": results["notes"],
        "bpm": results["bpm"],
        "chords": results.get("chords", []),
        "tuning_analysis": results.get("tuning_analysis"),
        "repeat_summary": results.get("repeat_summary"),
        "harmonics_count": results.get("harmonics_count", 0),
        "instrument": results.get("instrument", "guitar"),
        "pedal_events": results.get("pedal_events", []),
    })

    return {
        "status": "COMPLETED",
        "job_id": job_id,
        "jobId": job_id,
        "instrument": results.get("instrument", "guitar"),
        "title": results["title"],
        "bpm": results["bpm"],
        "time_signature": results.get("time_signature", "4/4"),
        "key_signature": results.get("key_signature", "C Major"),
        "tuning": results.get("tuning", list(STANDARD_TUNING)),
        "tuning_name": results.get("tuning_name", "Standard"),
        "capo": results.get("capo", 0),
        "tuning_analysis": results.get("tuning_analysis"),
        "repeat_summary": results.get("repeat_summary"),
        "harmonics_count": results.get("harmonics_count", 0),
        "chords": results.get("chords", []),
        "pedal_events": results.get("pedal_events", []),
        "alpha_tex": results["alpha_tex"],
        "alphaTex": results["alpha_tex"],
        "alpha_tex_unfolded": results.get("alpha_tex_unfolded", results["alpha_tex"]),
        "alphaTexUnfolded": results.get("alpha_tex_unfolded", results["alpha_tex"]),
        "notes": results["notes"],
        "note_count": results["note_count"],
        "noteCount": results["note_count"],
        "viterbi_cost": results.get("viterbi_cost", 0.0),
        "score": score_payload,
        "gp5_url": gp5_url,
        "gp5Url": gp5_url,
        "midi_url": midi_url,
        "midiUrl": midi_url,
        "musicxml_url": musicxml_url,
        "musicxmlUrl": musicxml_url,
        "json_url": json_url,
        "jsonUrl": json_url,
        "audio_url": audio_url,
        "audioPath": audio_url or "",
    }


app = FastAPI(title="ClefAtelier Showcase Local Backend", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["*"],
)
pipeline = ShowcasePipeline()


class DemoRequest(BaseModel):
    instrument_profile: str = Field(default="classical")
    tuning: List[str] = Field(default_factory=lambda: list(STANDARD_TUNING))
    capo: int = Field(default=0, ge=0, le=12)
    title: Optional[str] = Field(default="ClefAtelier Synthetic Guitar Etude")
    source_type: str = Field(default="solo")


class PinnedNoteRequest(BaseModel):
    measure_index: int = Field(ge=0)
    beat_position: float = Field(ge=0.0)
    pitch_midi: int = Field(ge=24, le=108)
    string_index: int = Field(ge=1, le=6)
    fret: int = Field(ge=0, le=24)
    raw_start_time_sec: Optional[float] = Field(default=None, ge=0.0)


class RevoiceRequest(BaseModel):
    tuning: List[str] = Field(default_factory=lambda: list(STANDARD_TUNING))
    capo: int = Field(default=0, ge=0, le=12)
    title: Optional[str] = Field(default=None)
    time_signature: Optional[str] = Field(default=None)
    bpm_scale: Optional[float] = Field(default=None)
    pinned_notes: Optional[List[PinnedNoteRequest]] = Field(default=None)


@app.get("/health")
@app.get("/healthz")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "clefatelier-showcase",
        "engine": "Deterministic DSP + Clamped-State Viterbi HMM (Zero External Weights)",
        "available_engines": ["dsp_viterbi_guitar", "dsp_grand_staff_piano"],
        "synth_guitar_ready": GUITAR_DEMO_WAV.is_file(),
        "synth_piano_ready": PIANO_DEMO_WAV.is_file(),
    }


@app.post("/api/demo")
async def run_demo(req: Optional[DemoRequest] = None) -> Dict[str, Any]:
    demo_req = req or DemoRequest()
    try:
        tuning_cfg = _parse_tuning_arg(demo_req.tuning, capo=demo_req.capo)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid tuning configuration: {exc}") from exc

    is_piano = "piano" in demo_req.instrument_profile.lower()
    sample_path = PIANO_DEMO_WAV if is_piano else GUITAR_DEMO_WAV
    if not sample_path.is_file():
        raise HTTPException(status_code=500, detail=f"Synthetic demo sample missing: {sample_path.name}")

    audio_url = f"/samples/{sample_path.name}"
    job_id = _new_job_id("demo")
    job_dir = ARTIFACTS_ROOT / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    _prune_old_artifacts()

    default_title = "ClefAtelier Synthetic Piano Etude" if is_piano else "ClefAtelier Synthetic Guitar Etude"
    try:
        results = await asyncio.to_thread(
            pipeline.process,
            audio_source=str(sample_path),
            output_dir=str(job_dir),
            job_id=job_id,
            title=demo_req.title or default_title,
            instrument_profile=demo_req.instrument_profile,
            tuning=tuning_cfg,
            source_type=demo_req.source_type,
        )
        return _format_response(job_id, results, audio_url=audio_url)
    except Exception as exc:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/transcribe")
async def transcribe_audio(
    file: UploadFile = File(...),
    title: Optional[str] = Form("Transcribed Audio Score"),
    instrument_profile: Optional[str] = Form("classical"),
    tuning: Optional[str] = Form(None),
    capo: Optional[int] = Form(0),
    source_type: Optional[str] = Form("solo"),
) -> Dict[str, Any]:
    try:
        tuning_cfg = _parse_tuning_arg(tuning, capo=int(capo or 0))
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid tuning configuration: {exc}") from exc

    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty")

    job_id = _new_job_id("job")
    job_dir = ARTIFACTS_ROOT / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    _prune_old_artifacts()

    ext = Path(file.filename or "source.wav").suffix.lower() or ".wav"
    if ext not in (".wav",):
        raise HTTPException(
            status_code=400,
            detail="Showcase standalone backend supports uncompressed WAV uploads (generate or convert audio to .wav).",
        )

    source_file = job_dir / f"source_{job_id}{ext}"
    source_file.write_bytes(audio_bytes)
    audio_url = f"/api/jobs/{job_id}/artifact/{source_file.name}"

    try:
        results = await asyncio.to_thread(
            pipeline.process,
            audio_source=str(source_file),
            output_dir=str(job_dir),
            job_id=job_id,
            title=title or file.filename or "Transcribed Audio Score",
            instrument_profile=instrument_profile or "classical",
            tuning=tuning_cfg,
            source_type=source_type or "solo",
        )
        return _format_response(job_id, results, audio_url=audio_url)
    except Exception as exc:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/jobs/{job_id}/revoice")
async def revoice_job(job_id: str, req: RevoiceRequest) -> Dict[str, Any]:
    if not _is_safe_segment(job_id):
        raise HTTPException(status_code=400, detail="Invalid job_id")

    try:
        tuning_cfg = _parse_tuning_arg(req.tuning, capo=int(req.capo or 0))
        req_ts: Optional[str] = None
        if req.time_signature and req.time_signature.strip():
            req_ts = req.time_signature.strip()
            if req_ts not in ALLOWED_TIME_SIGNATURES:
                raise ValueError(f"Unsupported time_signature '{req_ts}'")
        req_scale: Optional[float] = None
        if req.bpm_scale is not None:
            raw_s = float(req.bpm_scale)
            matched = next((s for s in ALLOWED_BPM_SCALES if abs(raw_s - s) < 1e-6), None)
            if matched is None:
                raise ValueError(f"Unsupported bpm_scale '{req.bpm_scale}'")
            req_scale = matched
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid revoice configuration: {exc}") from exc

    artifacts_base = ARTIFACTS_ROOT.resolve()
    job_dir = (artifacts_base / job_id).resolve()
    if not job_dir.is_relative_to(artifacts_base) or not (job_dir / "raw_events.json").is_file():
        raise HTTPException(status_code=404, detail=f"Job cache not found: {job_id}")

    audio_url: Optional[str] = None
    for f in job_dir.iterdir():
        if f.is_file() and f.name.startswith(f"source_{job_id}"):
            audio_url = f"/api/jobs/{job_id}/artifact/{f.name}"
            break
    if audio_url is None and job_id.startswith("demo-"):
        audio_url = f"/samples/{GUITAR_DEMO_WAV.name}"

    try:
        pinned_payload = [p.model_dump() for p in req.pinned_notes] if req.pinned_notes is not None else None
        results = await asyncio.to_thread(
            pipeline.revoice_job,
            output_dir=str(job_dir),
            job_id=job_id,
            tuning=tuning_cfg,
            title=req.title,
            time_signature=req_ts,
            bpm_scale=req_scale,
            pinned_positions=pinned_payload,
        )
        return _format_response(job_id, results, audio_url=audio_url)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/jobs/{job_id}/artifact/{filename}")
def get_job_artifact(job_id: str, filename: str) -> FileResponse:
    if not _is_safe_segment(job_id) or not _is_safe_segment(filename):
        raise HTTPException(status_code=400, detail="Invalid job_id or filename")

    artifacts_base = ARTIFACTS_ROOT.resolve()
    artifact_path = (artifacts_base / job_id / filename).resolve()
    if not artifact_path.is_relative_to(artifacts_base) or not artifact_path.is_file():
        raise HTTPException(status_code=404, detail=f"Artifact not found: {job_id}/{filename}")

    media_types = {
        ".gp5": "application/octet-stream",
        ".mid": "audio/midi",
        ".musicxml": "application/vnd.recordare.musicxml+xml",
        ".json": "application/json",
        ".wav": "audio/wav",
    }
    media_type = media_types.get(artifact_path.suffix.lower(), "application/octet-stream")
    return FileResponse(str(artifact_path), media_type=media_type, filename=filename)


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", "8000"))
    print(f"Starting ClefAtelier Showcase Backend on port {port}...")
    uvicorn.run(app, host="127.0.0.1", port=port)
