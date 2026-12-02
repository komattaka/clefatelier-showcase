"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  UploadCloud,
  FileAudio,
  AlertCircle,
  Loader2,
  Sparkles,
  ChevronUp,
  CheckCircle2,
  Timer,
  Square,
  SlidersHorizontal,
  X,
  Music,
  Zap,
  Target,
} from "lucide-react";
import { transcribeAudioFile, runDemoTranscription } from "../lib/api";
import {
  InstrumentCategoryKey,
  InstrumentConfigKey,
  Locale,
  TRANSLATIONS,
} from "../lib/i18n";
import {
  estimateTranscriptionSeconds,
  formatDurationLabel,
  stripAudioExtension,
} from "../lib/scoreUtils";
import { JobState, JobStatus } from "../lib/types";

interface AudioUploaderProps {
  onJobCompleted: (
    job: JobState,
    gp5Url: string,
    customTitle?: string,
    credits?: { composer?: string; arranger?: string }
  ) => void;
  onProcessingChange?: (processing: boolean) => void;
  compact?: boolean;
  locale?: Locale;
}

export type InstrumentCategory = InstrumentCategoryKey;

export interface InstrumentConfig {
  id: InstrumentConfigKey;
  label: string;
  category: InstrumentCategory;
  categoryLabel: string;
  speedTier: "high_precision" | "fast";
  modeTitle: string;
  engineBadge: string;
  description: string;
  highlights: string[];
  profile: "classical" | "classical_fast" | "gaps_crnn" | "acoustic" | "acoustic_fast" | "electric" | "high-gain" | "piano" | "piano_crnn" | "piano_fast";
  demoSample: {
    filename: string;
    url: string;
    title: string;
  };
}

interface BaseInstrumentSpec {
  id: InstrumentConfigKey;
  category: InstrumentCategory;
  speedTier: "high_precision" | "fast";
  engineBadge: string;
  profile: InstrumentConfig["profile"];
  demoFilename: string;
  demoUrl: string;
}

const BASE_INSTRUMENT_SPECS: BaseInstrumentSpec[] = [
  {
    id: "classical_guitar",
    category: "classical",
    speedTier: "high_precision",
    engineBadge: "DSP + Viterbi HMM",
    profile: "classical",
    demoFilename: "synth_guitar_etude.wav",
    demoUrl: "/samples/synth_guitar_etude.wav",
  },
  {
    id: "classical_guitar_fast",
    category: "classical",
    speedTier: "fast",
    engineBadge: "DSP + Viterbi Fast",
    profile: "classical_fast",
    demoFilename: "synth_guitar_etude.wav",
    demoUrl: "/samples/synth_guitar_etude.wav",
  },
  {
    id: "acoustic_guitar",
    category: "acoustic",
    speedTier: "high_precision",
    engineBadge: "DSP + Viterbi HMM",
    profile: "acoustic",
    demoFilename: "synth_guitar_etude.wav",
    demoUrl: "/samples/synth_guitar_etude.wav",
  },
  {
    id: "acoustic_guitar_fast",
    category: "acoustic",
    speedTier: "fast",
    engineBadge: "DSP + Viterbi Fast",
    profile: "acoustic_fast",
    demoFilename: "synth_guitar_etude.wav",
    demoUrl: "/samples/synth_guitar_etude.wav",
  },
  {
    id: "electric_guitar",
    category: "electric",
    speedTier: "high_precision",
    engineBadge: "DSP + Viterbi HMM",
    profile: "electric",
    demoFilename: "synth_guitar_etude.wav",
    demoUrl: "/samples/synth_guitar_etude.wav",
  },
  {
    id: "piano",
    category: "piano",
    speedTier: "high_precision",
    engineBadge: "DSP + 2-Hand DP",
    profile: "piano",
    demoFilename: "synth_piano_etude.wav",
    demoUrl: "/samples/synth_piano_etude.wav",
  },
  {
    id: "piano_fast",
    category: "piano",
    speedTier: "fast",
    engineBadge: "DSP + 2-Hand DP",
    profile: "piano_fast",
    demoFilename: "synth_piano_etude.wav",
    demoUrl: "/samples/synth_piano_etude.wav",
  },
];

function getLocalizedInstrumentConfigs(locale: Locale): { [key: string]: InstrumentConfig } {
  const dict = TRANSLATIONS[locale].uploader.instruments;
  const map: { [key: string]: InstrumentConfig } = {};
  for (const spec of BASE_INSTRUMENT_SPECS) {
    const meta = dict[spec.id];
    map[spec.id] = {
      id: spec.id,
      label: meta.label,
      category: spec.category,
      categoryLabel: meta.categoryLabel,
      speedTier: spec.speedTier,
      modeTitle: meta.modeTitle,
      engineBadge: spec.engineBadge,
      description: meta.description,
      highlights: meta.highlights,
      profile: spec.profile,
      demoSample: {
        filename: spec.demoFilename,
        url: spec.demoUrl,
        title: meta.demoTitle,
      },
    };
  }
  return map;
}

export const INSTRUMENT_CONFIGS: { [key: string]: InstrumentConfig } = getLocalizedInstrumentConfigs("en");

function getConfigsForCategory(
  configsMap: { [key: string]: InstrumentConfig },
  category: InstrumentCategory
): InstrumentConfig[] {
  return Object.values(configsMap).filter((cfg) => cfg.category === category);
}

const TUNING_PRESETS: { [key: string]: string[] } = {
  "Standard (E A D G B E)": ["E2", "A2", "D3", "G3", "B3", "E4"],
  "Drop D (D A D G B E)": ["D2", "A2", "D3", "G3", "B3", "E4"],
  "DADGAD (D A D G A D)": ["D2", "A2", "D3", "G3", "A3", "D4"],
  "Open G (D G D G B D)": ["D2", "G2", "D3", "G3", "B3", "D4"],
  "Open D (D A D F# A D)": ["D2", "A2", "D3", "F#3", "A3", "D4"],
  "Half-Step Down (Eb Ab Db Gb Bb Eb)": ["D#2", "G#2", "C#3", "F#3", "A#3", "D#4"],
};

export default function AudioUploader({
  onJobCompleted,
  onProcessingChange,
  compact = false,
  locale = "en",
}: AudioUploaderProps) {
  const t = TRANSLATIONS[locale].uploader;
  const localizedConfigs = getLocalizedInstrumentConfigs(locale);
  const categoryOptions: Array<{ id: InstrumentCategory; label: string; subLabel: string }> = [
    { id: "classical", ...t.categories.classical },
    { id: "acoustic", ...t.categories.acoustic },
    { id: "electric", ...t.categories.electric },
    { id: "piano", ...t.categories.piano },
  ];
  const fileInputRef = useRef<HTMLInputElement>(null);
  const blobUrlRef = useRef<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);
  const [instrument, setInstrument] = useState("classical_guitar");
  const [selectedTuning, setSelectedTuning] = useState("Standard (E A D G B E)");
  const [sourceType, setSourceType] = useState<"solo" | "band_mix">("solo");
  const [capo, setCapo] = useState(0);
  const [customTitle, setCustomTitle] = useState("");
  const [composer, setComposer] = useState("");
  const [arranger, setArranger] = useState("");
  const [modalMode, setModalMode] = useState<"upload" | "demo">("upload");
  const [isOptionsModalOpen, setIsOptionsModalOpen] = useState(false);
  const [isExpandedInCompact, setIsExpandedInCompact] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    onProcessingChange?.(isProcessing);
  }, [isProcessing, onProcessingChange]);

  const [jobState, setJobState] = useState<JobState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelledNotice, setCancelledNotice] = useState<string | null>(null);
  const [selectedDurationSec, setSelectedDurationSec] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [etaSec, setEtaSec] = useState<number>(0);

  const abortControllerRef = useRef<AbortController | null>(null);
  const progressTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopProgressTracking = useCallback(() => {
    if (progressTimerRef.current) {
      clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
    abortControllerRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      stopProgressTracking();
    };
  }, [stopProgressTracking]);

  useEffect(() => {
    if (!isOptionsModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isProcessing) {
        setIsOptionsModalOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOptionsModalOpen, isProcessing]);

  const currentConfig = localizedConfigs[instrument] || localizedConfigs.classical_guitar;
  const showFullCard = !compact || isExpandedInCompact || isProcessing || Boolean(error);

  const probeAudioDuration = useCallback((file: File) => {
    setSelectedDurationSec(null);
    const tmpUrl = URL.createObjectURL(file);
    const probe = new Audio();
    const cleanup = () => {
      probe.onloadedmetadata = null;
      probe.onerror = null;
      URL.revokeObjectURL(tmpUrl);
    };
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration) && probe.duration > 0) {
        setSelectedDurationSec(probe.duration);
      }
      cleanup();
    };
    probe.onerror = cleanup;
    probe.src = tmpUrl;
  }, []);

  const beginProgressTracking = useCallback(
    (durationSec: number, profile: string, isBandMix: boolean): AbortController => {
      if (progressTimerRef.current) {
        clearInterval(progressTimerRef.current);
      }
      const ctrl = new AbortController();
      abortControllerRef.current = ctrl;
      const estimated = estimateTranscriptionSeconds(durationSec, profile, isBandMix);
      setEtaSec(estimated);
      setElapsedSec(0);
      setCancelledNotice(null);

      const startedAt = performance.now();
      progressTimerRef.current = setInterval(() => {
        const elapsed = (performance.now() - startedAt) / 1000;
        setElapsedSec(elapsed);
        const progress = Math.min(0.94, 0.08 + 0.86 * (1 - Math.exp(-elapsed / Math.max(4, estimated * 0.55))));
        const nextStatus: JobStatus =
          isBandMix && progress < 0.3
            ? "SEPARATING"
            : progress < 0.78
              ? "TRANSCRIBING"
              : "OPTIMIZING";
        setJobState((prev) => (prev ? { ...prev, status: nextStatus, progress } : prev));
      }, 250);

      return ctrl;
    },
    []
  );

  const handleCancelTranscription = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const applySelectedFile = useCallback(
    (file: File) => {
      setSelectedFile(file);
      setCustomTitle(stripAudioExtension(file.name));
      setComposer("");
      setArranger("");
      probeAudioDuration(file);
      setError(null);
      setCancelledNotice(null);
      setModalMode("upload");
      setIsOptionsModalOpen(true);
    },
    [probeAudioDuration]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      e.target.value = "";
      applySelectedFile(f);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      applySelectedFile(e.dataTransfer.files[0]);
    }
  };

  const handleCategorySelect = (category: InstrumentCategory) => {
    const candidates = getConfigsForCategory(localizedConfigs, category);
    if (candidates.length === 0) return;
    const preferredTier = currentConfig.speedTier;
    const match = candidates.find((c) => c.speedTier === preferredTier) || candidates[0];
    setInstrument(match.id);
  };

  const loadDemoSample = async () => {
    setIsOptionsModalOpen(false);
    if (compact) setIsExpandedInCompact(true);
    setIsProcessing(true);
    setError(null);

    const demo = currentConfig.demoSample;
    const tuning = TUNING_PRESETS[selectedTuning] || ["E2", "A2", "D3", "G3", "B3", "E4"];
    const ctrl = beginProgressTracking(18, currentConfig.profile, false);

    try {
      setJobState({
        jobId: "demo-running",
        status: "TRANSCRIBING",
        instrument,
        progress: 0.08,
        audioPath: demo.url,
        tuning,
        capo,
      });

      const completed = await runDemoTranscription({
        instrumentProfile: currentConfig.profile,
        tuning,
        capo,
        title: demo.title,
        sourceType: "solo",
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      stopProgressTracking();
      completed.audioPath = demo.url;
      setJobState(completed);
      setIsProcessing(false);
      setIsExpandedInCompact(false);
      onJobCompleted(completed, completed.gp5Url || "", demo.title, {
        composer: currentConfig.category !== "piano" ? "ClefAtelier Synth" : "",
        arranger: "",
      });
    } catch (err: unknown) {
      stopProgressTracking();
      setIsProcessing(false);
      const isAbort =
        ctrl.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError") ||
        (err instanceof Error && err.name === "AbortError");
      if (isAbort) {
        setJobState(null);
        setCancelledNotice(t.cancelledNoticeText);
        return;
      }
      console.error("Demo Transcription Error:", err);
      const msg = err instanceof Error ? err.message : String(err || "Unknown error");
      const isHttpErr = msg.includes("failed (");
      setError(isHttpErr ? msg : `${t.localBackendErrorPrefix} ${msg}. ${t.localBackendErrorSuffix}`);
    }
  };

  const startTranscription = async () => {
    if (!selectedFile) {
      setError(null);
      fileInputRef.current?.click();
      return;
    }

    const resolvedTitle = customTitle.trim() || stripAudioExtension(selectedFile.name) || selectedFile.name;
    setIsOptionsModalOpen(false);
    if (compact) setIsExpandedInCompact(true);
    setIsProcessing(true);
    setError(null);

    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
    }
    const localAudioUrl = URL.createObjectURL(selectedFile);
    blobUrlRef.current = localAudioUrl;
    const tuning = TUNING_PRESETS[selectedTuning] || ["E2", "A2", "D3", "G3", "B3", "E4"];
    const ctrl = beginProgressTracking(selectedDurationSec ?? 25, currentConfig.profile, sourceType === "band_mix");

    try {
      setJobState({
        jobId: "local-running",
        status: sourceType === "band_mix" ? "SEPARATING" : "TRANSCRIBING",
        instrument,
        progress: 0.08,
        audioPath: localAudioUrl,
        tuning,
        capo,
      });

      const completed = await transcribeAudioFile({
        file: selectedFile,
        title: resolvedTitle,
        instrumentProfile: currentConfig.profile,
        tuning,
        capo,
        sourceType,
        enableSeparation: sourceType === "band_mix",
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted) return;
      stopProgressTracking();
      completed.audioPath = localAudioUrl;
      setJobState(completed);
      setIsProcessing(false);
      setIsExpandedInCompact(false);
      onJobCompleted(completed, completed.gp5Url || "", resolvedTitle, {
        composer: composer.trim(),
        arranger: arranger.trim(),
      });
    } catch (backendErr: unknown) {
      stopProgressTracking();
      setIsProcessing(false);
      const isAbort =
        ctrl.signal.aborted ||
        (backendErr instanceof DOMException && backendErr.name === "AbortError") ||
        (backendErr instanceof Error && backendErr.name === "AbortError");
      if (isAbort) {
        setJobState(null);
        setCancelledNotice(t.cancelledNoticeText);
        return;
      }
      console.error("Local Transcription Error:", backendErr);
      const msg = backendErr instanceof Error ? backendErr.message : String(backendErr || "Unknown error");
      const isHttpErr = msg.includes("failed (");
      setError(isHttpErr ? msg : `${t.localBackendErrorPrefix} ${msg}. ${t.localBackendErrorSuffix}`);
    }
  };

  return (
    <div className="glass-card" style={{ padding: showFullCard ? "20px 24px" : "12px 18px", transition: "all 0.2s ease" }}>
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        accept="audio/*"
        style={{ display: "none" }}
      />

      {/* Compact Top Bar Mode when a score is already active */}
      {!showFullCard ? (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            {jobState?.status === "COMPLETED" ? (
              <span
                id="upload-status-text"
                data-job-status="COMPLETED"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  fontSize: "0.84rem",
                  fontWeight: "700",
                  color: "var(--accent-green)",
                  background: "var(--accent-green-soft)",
                  padding: "5px 12px",
                  borderRadius: "20px",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <CheckCircle2 size={15} /> {t.jobSteps.COMPLETED}
              </span>
            ) : (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "0.9rem", fontWeight: "600" }}>
                <Sparkles size={16} color="var(--accent-primary)" /> {t.audioIngestionReady}
              </span>
            )}

            {jobState?.title && (
              <span style={{ fontSize: "0.82rem", color: "var(--text-muted)" }}>
                {t.compactUploadedPrefix} <strong style={{ color: "var(--text-main)" }}>{jobState.title}</strong>
              </span>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                fileInputRef.current?.click();
              }}
              style={{
                padding: "7px 14px",
                fontSize: "0.82rem",
                display: "flex",
                alignItems: "center",
                gap: "6px",
                cursor: "pointer",
                borderColor: "var(--accent-primary)",
                color: "var(--accent-primary-text)",
                fontWeight: "600",
              }}
            >
              <UploadCloud size={15} color="var(--accent-primary)" /> {t.compactUploadNewBtn}
            </button>

            <button
              id="btn-compact-options"
              type="button"
              onClick={() => {
                if (selectedFile) {
                  setModalMode("upload");
                  setIsOptionsModalOpen(true);
                } else {
                  setModalMode("demo");
                  setIsOptionsModalOpen(true);
                }
              }}
              style={{
                padding: "6px 10px",
                fontSize: "0.78rem",
                background: "transparent",
                border: "1px solid var(--border-subtle)",
                borderRadius: "6px",
                color: "var(--text-muted)",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "4px",
              }}
            >
              <SlidersHorizontal size={13} /> {t.compactOptionsBtn}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px", flexWrap: "wrap", gap: "8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <Sparkles size={20} color="var(--accent-primary)" />
              <h3 style={{ fontSize: "1.08rem", fontWeight: "700", color: "var(--text-main)" }}>
                {t.cardTitle}
              </h3>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <span style={{ fontSize: "0.78rem", color: "var(--text-dim)" }}>{t.supportsFormats}</span>
              {compact && (
                <button
                  type="button"
                  onClick={() => setIsExpandedInCompact(false)}
                  style={{
                    padding: "4px 10px",
                    fontSize: "0.76rem",
                    background: "var(--bg-subtle)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "6px",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "4px",
                  }}
                >
                  {t.collapseBtn} <ChevronUp size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Drag & Drop Area (Primary CTA) */}
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            style={{
              border: "2px dashed var(--border-strong)",
              borderRadius: "12px",
              padding: "24px 20px",
              textAlign: "center",
              cursor: "pointer",
              background: selectedFile ? "var(--accent-primary-soft)" : "var(--bg-subtle)",
              transition: "all 0.2s ease",
              marginBottom: "16px",
            }}
          >
            {selectedFile ? (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "6px" }}>
                <FileAudio size={36} color="var(--accent-primary)" />
                <span style={{ fontWeight: "600", color: "var(--text-main)", fontSize: "0.96rem" }}>{selectedFile.name}</span>
                <span style={{ fontSize: "0.78rem", color: "var(--text-dim)" }}>
                  {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                  {selectedDurationSec != null ? ` • ${t.durationLabel} ${formatDurationLabel(selectedDurationSec)}` : ""} • {t.readyToTranscribe}
                </span>
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "8px" }}>
                <UploadCloud size={38} color="var(--text-muted)" />
                <div>
                  <p style={{ fontWeight: "600", color: "var(--text-main)", marginBottom: "2px", fontSize: "0.95rem" }}>
                    {t.dropzoneHeadlinePrefix}{" "}
                    <span style={{ color: "var(--accent-primary-text)", textDecoration: "underline" }}>{t.dropzoneSelectFile}</span>
                  </p>
                  <p style={{ fontSize: "0.78rem", color: "var(--text-dim)" }}>
                    {t.dropzoneSubtext}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Compact Selection Summary Strip */}
          {selectedFile && !isProcessing && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "10px",
                marginBottom: "14px",
                padding: "9px 14px",
                borderRadius: "10px",
                background: "var(--bg-subtle)",
                border: "1px solid var(--border-subtle)",
                fontSize: "0.8rem",
                color: "var(--text-muted)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <strong style={{ color: "var(--text-main)" }}>{t.selectedConfigLabel}</strong>
                <span>{currentConfig.categoryLabel}</span>
                <span>•</span>
                <span style={{ color: "var(--accent-primary-text)", fontWeight: "600" }}>{currentConfig.modeTitle}</span>
                <span>•</span>
                <span>{sourceType === "band_mix" ? t.bandMixLabel : t.soloPlayLabel}</span>
                {currentConfig.category !== "piano" && (
                  <>
                    <span>•</span>
                    <span>
                      {selectedTuning.split(" ")[0]}
                      {capo > 0 ? ` / Capo ${capo}F` : ""}
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalMode("upload");
                  setIsOptionsModalOpen(true);
                }}
                style={{
                  background: "transparent",
                  border: "none",
                  color: "var(--accent-primary-text)",
                  fontWeight: "600",
                  fontSize: "0.78rem",
                  cursor: "pointer",
                  textDecoration: "underline",
                  padding: 0,
                }}
              >
                {t.changeSettingsBtn}
              </button>
            </div>
          )}

          {/* Primary Transcribe Action + Options Re-open + Demo + Cancel */}
          <div style={{ display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
            <button
              id="btn-start-transcribe-main"
              type="button"
              className="btn-primary"
              onClick={startTranscription}
              disabled={isProcessing}
              style={{
                flex: 1,
                padding: "11px 20px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                cursor: isProcessing ? "not-allowed" : "pointer",
              }}
            >
              {isProcessing ? (
                <>
                  <Loader2 className="spin" size={18} />
                  <span>{t.transcribingBtn}</span>
                </>
              ) : (
                <>
                  <UploadCloud size={18} />
                  <span>{selectedFile ? t.transcribeSelectedBtn : t.selectAudioToTranscribeBtn}</span>
                </>
              )}
            </button>

            {selectedFile && !isProcessing && (
              <button
                id="btn-open-transcribe-modal"
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setModalMode("upload");
                  setIsOptionsModalOpen(true);
                }}
                style={{
                  padding: "11px 16px",
                  fontSize: "0.84rem",
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                  borderColor: "var(--accent-primary)",
                  color: "var(--accent-primary-text)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  fontWeight: "600",
                }}
              >
                <SlidersHorizontal size={15} />
                <span>{t.openOptionsBtn}</span>
              </button>
            )}

            {isProcessing && (
              <button
                id="btn-cancel-transcription"
                type="button"
                className="btn-secondary"
                onClick={handleCancelTranscription}
                style={{
                  padding: "11px 16px",
                  whiteSpace: "nowrap",
                  borderColor: "var(--accent-red)",
                  color: "var(--accent-red)",
                  background: "var(--accent-red-soft)",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <Square size={14} /> {t.cancelBtn}
              </button>
            )}

            {!selectedFile && !isProcessing && (
              <button
                id="btn-run-demo"
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setModalMode("demo");
                  setIsOptionsModalOpen(true);
                }}
                disabled={isProcessing}
                title={t.tryDemoTitle}
                style={{
                  padding: "11px 16px",
                  fontSize: "0.84rem",
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                  color: "var(--text-muted)",
                  borderColor: "var(--border-subtle)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                }}
              >
                <Sparkles size={15} />
                <span>{t.tryDemoBtn}</span>
              </button>
            )}
          </div>

          {/* Cancelled Notice */}
          {cancelledNotice && !error && (
            <div
              style={{
                marginTop: "14px",
                padding: "10px 14px",
                background: "var(--accent-amber-soft)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "8px",
                display: "flex",
                alignItems: "center",
                gap: "10px",
                color: "var(--accent-amber)",
                fontSize: "0.84rem",
              }}
            >
              <AlertCircle size={18} />
              <span>{cancelledNotice}</span>
            </div>
          )}

          {/* Error Message */}
          {error && (
            <div
              style={{
                marginTop: "14px",
                padding: "10px 14px",
                background: "var(--accent-red-soft)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "8px",
                display: "flex",
                alignItems: "center",
                gap: "10px",
                color: "var(--accent-red)",
                fontSize: "0.84rem",
              }}
            >
              <AlertCircle size={18} />
              <span>{error}</span>
            </div>
          )}

          {/* Live Pipeline Step Tracker */}
          {jobState && (
            <div
              style={{
                marginTop: "16px",
                padding: "12px 14px",
                background: "var(--bg-subtle)",
                borderRadius: "8px",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "6px" }}>
                <span
                  id="upload-status-text"
                  data-job-status={jobState.status}
                  style={{ fontSize: "0.84rem", fontWeight: "600", color: "var(--text-main)" }}
                >
                  {t.jobSteps[jobState.status]}
                </span>
                <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                  {isProcessing && (
                    <span
                      className="mono"
                      style={{
                        fontSize: "0.78rem",
                        color: "var(--text-muted)",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "5px",
                      }}
                    >
                      <Timer size={13} />
                      {t.elapsedPrefix} {formatDurationLabel(elapsedSec)} / {t.etaPrefix}
                      {formatDurationLabel(etaSec)}
                    </span>
                  )}
                  <span className="mono" style={{ fontSize: "0.84rem", color: "var(--accent-primary-text)", fontWeight: "700" }}>
                    {Math.round(jobState.progress * 100)}%
                  </span>
                </div>
              </div>

              <div className="progress-bar-container">
                <div className="progress-bar-fill" style={{ width: `${Math.round(jobState.progress * 100)}%` }} />
              </div>
            </div>
          )}
        </>
      )}

      {/* ===============================================================
          IN-BROWSER FLOATING TRANSCRIBE OPTIONS MODAL
         =============================================================== */}
      {isOptionsModalOpen && !isProcessing && (modalMode === "demo" || Boolean(selectedFile)) && (() => {
        const isDemoMode = modalMode === "demo";
        const categoryConfigs = getConfigsForCategory(localizedConfigs, currentConfig.category);
        const isPianoCat = currentConfig.category === "piano";
        const isBandMix = !isDemoMode && sourceType === "band_mix";
        const effectiveDuration = isDemoMode ? 18 : (selectedDurationSec ?? 25);
        const activeEtaSec = estimateTranscriptionSeconds(
          effectiveDuration,
          currentConfig.profile,
          isBandMix
        );

        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-transcribe-heading"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setIsOptionsModalOpen(false);
              }
            }}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 140,
              background: "rgba(15, 23, 42, 0.56)",
              backdropFilter: "blur(6px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: "16px",
            }}
          >
            <div
              id="transcribe-options-modal"
              style={{
                width: "min(760px, calc(100vw - 32px))",
                maxHeight: "min(88vh, 840px)",
                overflowY: "auto",
                background: "var(--bg-surface)",
                color: "var(--text-main)",
                border: "1px solid var(--border-strong)",
                borderRadius: "16px",
                boxShadow: "0 20px 50px rgba(0, 0, 0, 0.30)",
                padding: "22px 24px",
                display: "flex",
                flexDirection: "column",
                gap: "16px",
              }}
            >
              {/* Modal Header */}
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                    <SlidersHorizontal size={18} color="var(--accent-primary)" />
                    <h3 id="modal-transcribe-heading" style={{ fontSize: "1.12rem", fontWeight: "700", margin: 0 }}>
                      {isDemoMode ? t.modalDemoHeading : t.modalUploadHeading}
                    </h3>
                  </div>
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "8px",
                      flexWrap: "wrap",
                      padding: "5px 10px",
                      borderRadius: "8px",
                      background: "var(--bg-subtle)",
                      border: "1px solid var(--border-subtle)",
                      fontSize: "0.78rem",
                      color: "var(--text-muted)",
                    }}
                  >
                    <FileAudio size={14} color="var(--accent-primary)" />
                    <strong style={{ color: "var(--text-main)" }}>
                      {isDemoMode ? currentConfig.demoSample.title : selectedFile?.name}
                    </strong>
                    {!isDemoMode && selectedFile && (
                      <span>({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)</span>
                    )}
                    {(isDemoMode || selectedDurationSec != null) && (
                      <span>• {t.durationLabel} {formatDurationLabel(effectiveDuration)}</span>
                    )}
                  </div>
                </div>

                <button
                  id="btn-modal-close"
                  type="button"
                  onClick={() => setIsOptionsModalOpen(false)}
                  title={`${t.closeLabel} (Esc)`}
                  aria-label={t.closeLabel}
                  style={{
                    background: "var(--bg-subtle)",
                    color: "var(--text-muted)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "8px",
                    padding: "6px",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* 1. Editable Score Title & Optional Credits (Upload Mode) */}
              {!isDemoMode && (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px" }}>
                    <label
                      htmlFor="input-modal-score-title"
                      style={{ fontSize: "0.8rem", fontWeight: "700", color: "var(--text-main)" }}
                    >
                      {t.scoreTitleCreditsLabel}
                    </label>
                    <span
                      style={{
                        fontSize: "0.7rem",
                        fontWeight: "700",
                        padding: "2px 8px",
                        borderRadius: "999px",
                        background: "var(--accent-green-soft)",
                        color: "var(--accent-green)",
                        border: "1px solid var(--border-subtle)",
                      }}
                    >
                      {t.editableAfterBadge}
                    </span>
                  </div>
                  <input
                    id="input-modal-score-title"
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder={t.titlePlaceholder}
                    className="input-select"
                    style={{ fontWeight: "600" }}
                  />
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
                    <div>
                      <label
                        htmlFor="input-modal-composer"
                        style={{ display: "block", fontSize: "0.74rem", fontWeight: "600", color: "var(--text-muted)", marginBottom: "4px" }}
                      >
                        {t.composerLabel}
                      </label>
                      <input
                        id="input-modal-composer"
                        type="text"
                        value={composer}
                        onChange={(e) => setComposer(e.target.value)}
                        placeholder={t.composerPlaceholder}
                        className="input-select"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="input-modal-arranger"
                        style={{ display: "block", fontSize: "0.74rem", fontWeight: "600", color: "var(--text-muted)", marginBottom: "4px" }}
                      >
                        {t.arrangerLabel}
                      </label>
                      <input
                        id="input-modal-arranger"
                        type="text"
                        value={arranger}
                        onChange={(e) => setArranger(e.target.value)}
                        placeholder={t.arrangerPlaceholder}
                        className="input-select"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* 2. Instrument Category Tabs */}
              <div>
                <div style={{ fontSize: "0.8rem", fontWeight: "700", color: "var(--text-main)", marginBottom: "8px", display: "flex", alignItems: "center", gap: "6px" }}>
                  <Music size={14} color="var(--accent-primary)" />
                  <span>{t.step1Instrument}</span>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                    gap: "8px",
                  }}
                >
                  {categoryOptions.map((cat) => {
                    const active = currentConfig.category === cat.id;
                    return (
                      <button
                        key={cat.id}
                        id={`btn-modal-cat-${cat.id}`}
                        type="button"
                        onClick={() => handleCategorySelect(cat.id)}
                        style={{
                          textAlign: "left",
                          padding: "9px 12px",
                          borderRadius: "10px",
                          border: active ? "2px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                          background: active ? "var(--accent-primary-soft)" : "var(--bg-subtle)",
                          color: "var(--text-main)",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ fontSize: "0.84rem", fontWeight: "700", color: active ? "var(--accent-primary-text)" : "var(--text-main)" }}>
                          {cat.label}
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "2px" }}>
                          {cat.subLabel}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Quality vs Speed Mode Explanation Cards + Dynamic ETA */}
              <div>
                <div style={{ fontSize: "0.8rem", fontWeight: "700", color: "var(--text-main)", marginBottom: "8px", display: "flex", alignItems: "center", gap: "6px" }}>
                  <Target size={14} color="var(--accent-primary)" />
                  <span>{t.step2PrecisionSpeed}</span>
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: categoryConfigs.length > 1 ? "repeat(auto-fit, minmax(260px, 1fr))" : "1fr",
                    gap: "10px",
                  }}
                >
                  {categoryConfigs.map((cfg) => {
                    const selected = cfg.id === currentConfig.id;
                    const estSec = estimateTranscriptionSeconds(
                      effectiveDuration,
                      cfg.profile,
                      isBandMix
                    );
                    return (
                      <button
                        key={cfg.id}
                        id={`btn-modal-mode-${cfg.id}`}
                        type="button"
                        onClick={() => setInstrument(cfg.id)}
                        style={{
                          textAlign: "left",
                          padding: "12px 14px",
                          borderRadius: "12px",
                          border: selected ? "2px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                          background: selected ? "var(--accent-primary-soft)" : "var(--bg-subtle)",
                          color: "var(--text-main)",
                          cursor: "pointer",
                          display: "flex",
                          flexDirection: "column",
                          gap: "7px",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", width: "100%" }}>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontWeight: "700", fontSize: "0.88rem", color: selected ? "var(--accent-primary-text)" : "var(--text-main)" }}>
                            {cfg.speedTier === "fast" ? <Zap size={15} /> : <Sparkles size={15} />}
                            {cfg.modeTitle}
                          </span>
                          <span
                            className="mono"
                            style={{
                              fontSize: "0.73rem",
                              fontWeight: "700",
                              padding: "2px 8px",
                              borderRadius: "999px",
                              background: "var(--bg-surface)",
                              border: "1px solid var(--border-subtle)",
                              color: "var(--accent-primary-text)",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {t.etaPrefix}{formatDurationLabel(estSec)}
                          </span>
                        </div>
                        <p style={{ margin: 0, fontSize: "0.76rem", lineHeight: 1.5, color: "var(--text-muted)" }}>
                          {cfg.description}
                        </p>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "6px", width: "100%", marginTop: "2px" }}>
                          <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
                            {cfg.highlights.map((h) => (
                              <span
                                key={h}
                                style={{
                                  fontSize: "0.69rem",
                                  padding: "2px 7px",
                                  borderRadius: "6px",
                                  background: "var(--bg-surface)",
                                  border: "1px solid var(--border-subtle)",
                                  color: "var(--text-main)",
                                }}
                              >
                                {h}
                              </span>
                            ))}
                          </div>
                          <span className="mono" style={{ fontSize: "0.68rem", color: "var(--text-dim)" }}>
                            {t.engineLabel} {cfg.engineBadge}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3 & 4. Source Routing (Upload mode) & Guitar Tuning / Capo */}
              {(!isDemoMode || !isPianoCat) && (
                <div style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "12px 14px", borderRadius: "12px", background: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}>
                  {!isDemoMode && (
                    <div>
                      <div style={{ fontSize: "0.8rem", fontWeight: "700", color: "var(--text-main)", marginBottom: "6px" }}>
                        {t.step3SourceConfig}
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "8px" }}>
                        <button
                          id="btn-modal-source-solo"
                          type="button"
                          onClick={() => setSourceType("solo")}
                          style={{
                            textAlign: "left",
                            padding: "8px 11px",
                            borderRadius: "8px",
                            border: !isBandMix ? "2px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                            background: !isBandMix ? "var(--accent-primary-soft)" : "var(--bg-surface)",
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ fontSize: "0.81rem", fontWeight: "700", color: !isBandMix ? "var(--accent-primary-text)" : "var(--text-main)" }}>
                            {t.sourceSoloTitle}
                          </div>
                          <div style={{ fontSize: "0.71rem", color: "var(--text-muted)", marginTop: "2px" }}>
                            {t.sourceSoloDesc}
                          </div>
                        </button>
                        <button
                          id="btn-modal-source-band"
                          type="button"
                          onClick={() => setSourceType("band_mix")}
                          style={{
                            textAlign: "left",
                            padding: "8px 11px",
                            borderRadius: "8px",
                            border: isBandMix ? "2px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                            background: isBandMix ? "var(--accent-primary-soft)" : "var(--bg-surface)",
                            cursor: "pointer",
                          }}
                        >
                          <div style={{ fontSize: "0.81rem", fontWeight: "700", color: isBandMix ? "var(--accent-primary-text)" : "var(--text-main)" }}>
                            {t.sourceBandTitle}
                          </div>
                          <div style={{ fontSize: "0.71rem", color: "var(--text-muted)", marginTop: "2px" }}>
                            {t.sourceBandDesc}
                          </div>
                        </button>
                      </div>
                    </div>
                  )}

                  {!isPianoCat && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "6px" }}>
                        <span style={{ fontSize: "0.8rem", fontWeight: "700", color: "var(--text-main)" }}>
                          {isDemoMode ? t.stepTuningCapoDemo : t.stepTuningCapoUpload}
                        </span>
                        <span
                          style={{
                            fontSize: "0.7rem",
                            fontWeight: "700",
                            padding: "2px 8px",
                            borderRadius: "999px",
                            background: "var(--accent-green-soft)",
                            color: "var(--accent-green)",
                            border: "1px solid var(--border-subtle)",
                          }}
                        >
                          {t.editableAfterBadge}
                        </span>
                      </div>
                      <div
                        style={{
                          fontSize: "0.73rem",
                          lineHeight: 1.45,
                          padding: "8px 10px",
                          borderRadius: "8px",
                          background: "var(--accent-secondary-soft)",
                          color: "var(--accent-secondary)",
                          border: "1px solid var(--border-subtle)",
                        }}
                      >
                        💡 {t.tuningAdvisorHint}
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1.6fr 0.8fr", gap: "10px" }}>
                        <select
                          id="select-modal-tuning"
                          value={selectedTuning}
                          onChange={(e) => setSelectedTuning(e.target.value)}
                          className="input-select"
                        >
                          {Object.keys(TUNING_PRESETS).map((preset) => (
                            <option key={preset} value={preset}>
                              {preset}
                            </option>
                          ))}
                        </select>
                        <select
                          id="select-modal-capo"
                          value={capo}
                          onChange={(e) => setCapo(Number(e.target.value))}
                          className="input-select"
                        >
                          {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => (
                            <option key={c} value={c}>
                              {c === 0 ? "Capo OFF (0)" : `Capo ${c}F`}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Modal Footer */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "10px", flexWrap: "wrap", paddingTop: "4px", borderTop: "1px solid var(--border-subtle)" }}>
                <button
                  id="btn-modal-cancel"
                  type="button"
                  className="btn-secondary"
                  onClick={() => setIsOptionsModalOpen(false)}
                  style={{ padding: "10px 16px", cursor: "pointer" }}
                >
                  {t.modalCancelBtn}
                </button>
                <button
                  id="btn-modal-start-transcribe"
                  type="button"
                  className="btn-primary"
                  onClick={isDemoMode ? loadDemoSample : startTranscription}
                  style={{
                    padding: "10px 20px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "8px",
                    cursor: "pointer",
                  }}
                >
                  {isDemoMode ? <Sparkles size={17} /> : <UploadCloud size={17} />}
                  <span>
                    {`${isDemoMode ? t.startDemoBtn : t.startUploadBtn} (${t.etaPrefix}${formatDurationLabel(activeEtaSec)})`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
