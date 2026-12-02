import { JobState, PinnedNoteAnchor } from "./types";
import { resolveArtifactUrl } from "./scoreUtils";

const CONFIGURED_API_BASE = process.env.NEXT_PUBLIC_API_URL || "";

const BACKEND_CANDIDATES = Array.from(
  new Set(
    CONFIGURED_API_BASE
      ? [CONFIGURED_API_BASE, "http://127.0.0.1:8000", "http://localhost:8000", ""]
      : ["http://127.0.0.1:8000", "http://localhost:8000", ""]
  )
);

async function fetchBackend(
  path: string,
  init: RequestInit
): Promise<{ res: Response; baseUrl: string }> {
  let lastError: unknown = null;
  let lastBadGatewayRes: { res: Response; baseUrl: string } | null = null;
  for (const baseUrl of BACKEND_CANDIDATES) {
    if (init.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    try {
      const res = await fetch(`${baseUrl}${path}`, init);
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        lastBadGatewayRes = { res, baseUrl };
        continue;
      }
      return { res, baseUrl };
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError")
      ) {
        throw err;
      }
      lastError = err;
    }
  }
  if (lastBadGatewayRes) {
    return lastBadGatewayRes;
  }
  throw lastError instanceof Error ? lastError : new Error("Failed to fetch from local backend");
}

export async function transcribeAudioFile(params: {
  file: File;
  title?: string;
  instrumentProfile: string;
  tuning: string[];
  capo: number;
  enableSeparation?: boolean;
  sourceType?: "solo" | "band_mix";
  signal?: AbortSignal;
}): Promise<JobState> {
  const formData = new FormData();
  const resolvedTitle = params.title && params.title.trim() ? params.title.trim() : params.file.name;
  formData.append("file", params.file);
  formData.append("title", resolvedTitle);
  formData.append("instrument_profile", params.instrumentProfile);
  formData.append("tuning", params.tuning.join(","));
  formData.append("capo", String(params.capo));
  const resolvedSource = params.sourceType || (params.enableSeparation ? "band_mix" : "solo");
  formData.append("source_type", resolvedSource);
  if (params.enableSeparation !== undefined) {
    formData.append("enable_separation", String(Boolean(params.enableSeparation)));
  }

  const { res, baseUrl } = await fetchBackend("/api/transcribe", {
    method: "POST",
    body: formData,
    signal: params.signal,
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Transcription request failed (${res.status}): ${detail || res.statusText}`);
  }
  const data = await res.json();
  const rawAudioPath = data.audioPath || data.audio_url || "";
  return {
    jobId: data.jobId || data.job_id,
    title: data.title,
    status: "COMPLETED",
    instrument: data.instrument || params.instrumentProfile,
    instrumentProfile: params.instrumentProfile,
    progress: 1.0,
    audioPath: resolveArtifactUrl(rawAudioPath, baseUrl) || "",
    gp5Url: resolveArtifactUrl(data.gp5Url || data.gp5_url, baseUrl),
    midiUrl: resolveArtifactUrl(data.midiUrl || data.midi_url, baseUrl),
    musicxmlUrl: resolveArtifactUrl(data.musicxmlUrl || data.musicxml_url, baseUrl),
    jsonUrl: resolveArtifactUrl(data.jsonUrl || data.json_url, baseUrl),
    alphaTex: data.alphaTex || data.alpha_tex,
    alphaTexUnfolded: data.alphaTexUnfolded || data.alpha_tex_unfolded || data.alphaTex || data.alpha_tex,
    notes: data.notes,
    pedal_events: data.pedal_events || [],
    bpm: data.bpm,
    time_signature: data.time_signature,
    key_signature: data.key_signature,
    chords: data.chords || [],
    sourceType: resolvedSource,
    noteCount: data.noteCount ?? data.note_count,
    tuning: data.tuning || params.tuning,
    tuningName: data.tuning_name || "Standard",
    capo: data.capo ?? params.capo,
    tuningAnalysis: data.tuning_analysis || null,
    repeatSummary: data.repeat_summary || null,
    harmonicsCount: data.harmonics_count ?? 0,
  };
}

export async function runDemoTranscription(params: {
  instrumentProfile: string;
  tuning: string[];
  capo: number;
  title?: string;
  sourceType?: "solo" | "band_mix";
  signal?: AbortSignal;
}): Promise<JobState> {
  const { res, baseUrl } = await fetchBackend("/api/demo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      instrument_profile: params.instrumentProfile,
      tuning: params.tuning,
      capo: params.capo,
      title: params.title || "ClefAtelier Synthetic Guitar Etude",
      source_type: params.sourceType || "solo",
    }),
    signal: params.signal,
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Demo transcription failed (${res.status}): ${detail || res.statusText}`);
  }
  const data = await res.json();
  const defaultDemoAudio = params.instrumentProfile.toLowerCase().includes("piano")
    ? "/samples/synth_piano_etude.wav"
    : "/samples/synth_guitar_etude.wav";
  const rawAudioPath = data.audioPath || data.audio_url || defaultDemoAudio;
  return {
    jobId: data.jobId || data.job_id,
    title: data.title,
    status: "COMPLETED",
    instrument: data.instrument || params.instrumentProfile,
    instrumentProfile: params.instrumentProfile,
    progress: 1.0,
    audioPath: resolveArtifactUrl(rawAudioPath, baseUrl) || defaultDemoAudio,
    gp5Url: resolveArtifactUrl(data.gp5Url || data.gp5_url, baseUrl),
    midiUrl: resolveArtifactUrl(data.midiUrl || data.midi_url, baseUrl),
    musicxmlUrl: resolveArtifactUrl(data.musicxmlUrl || data.musicxml_url, baseUrl),
    jsonUrl: resolveArtifactUrl(data.jsonUrl || data.json_url, baseUrl),
    alphaTex: data.alphaTex || data.alpha_tex,
    alphaTexUnfolded: data.alphaTexUnfolded || data.alpha_tex_unfolded || data.alphaTex || data.alpha_tex,
    notes: data.notes,
    pedal_events: data.pedal_events || [],
    bpm: data.bpm,
    time_signature: data.time_signature,
    key_signature: data.key_signature,
    chords: data.chords || [],
    sourceType: params.sourceType || "solo",
    noteCount: data.noteCount ?? data.note_count,
    tuning: data.tuning || params.tuning,
    tuningName: data.tuning_name || "Standard",
    capo: data.capo ?? params.capo,
    tuningAnalysis: data.tuning_analysis || null,
    repeatSummary: data.repeat_summary || null,
    harmonicsCount: data.harmonics_count ?? 0,
  };
}

export async function revoiceJob(params: {
  jobId: string;
  tuning: string[];
  capo: number;
  title?: string;
  instrumentProfile?: string;
  timeSignature?: string;
  bpmScale?: number;
  pinnedNotes?: PinnedNoteAnchor[];
}): Promise<JobState> {
  const payload: Record<string, unknown> = {
    tuning: params.tuning,
    capo: params.capo,
    title: params.title,
  };
  if (params.timeSignature !== undefined) {
    payload.time_signature = params.timeSignature;
  }
  if (params.bpmScale !== undefined) {
    payload.bpm_scale = params.bpmScale;
  }
  if (params.pinnedNotes !== undefined) {
    payload.pinned_notes = params.pinnedNotes;
  }

  const { res, baseUrl } = await fetchBackend(`/api/jobs/${encodeURIComponent(params.jobId)}/revoice`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Revoice request failed (${res.status}): ${detail || res.statusText}`);
  }
  const data = await res.json();
  const rawAudioPath = data.audioPath || data.audio_url || "";
  return {
    jobId: data.jobId || data.job_id || params.jobId,
    title: data.title || params.title,
    status: "COMPLETED",
    instrument: data.instrument || params.instrumentProfile || "classical",
    instrumentProfile: data.instrument || params.instrumentProfile || "classical",
    progress: 1.0,
    audioPath: resolveArtifactUrl(rawAudioPath, baseUrl) || "",
    gp5Url: resolveArtifactUrl(data.gp5Url || data.gp5_url, baseUrl),
    midiUrl: resolveArtifactUrl(data.midiUrl || data.midi_url, baseUrl),
    musicxmlUrl: resolveArtifactUrl(data.musicxmlUrl || data.musicxml_url, baseUrl),
    jsonUrl: resolveArtifactUrl(data.jsonUrl || data.json_url, baseUrl),
    alphaTex: data.alphaTex || data.alpha_tex,
    alphaTexUnfolded: data.alphaTexUnfolded || data.alpha_tex_unfolded || data.alphaTex || data.alpha_tex,
    notes: data.notes,
    pedal_events: data.pedal_events || [],
    bpm: data.bpm,
    time_signature: data.time_signature,
    key_signature: data.key_signature,
    chords: data.chords || [],
    noteCount: data.noteCount ?? data.note_count,
    tuning: data.tuning || params.tuning,
    tuningName: data.tuning_name || "Custom",
    capo: data.capo ?? params.capo,
    tuningAnalysis: data.tuning_analysis || null,
    repeatSummary: data.repeat_summary || null,
    harmonicsCount: data.harmonics_count ?? 0,
  };
}
