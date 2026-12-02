"use client";

import React, { useState, useCallback, useEffect, useRef } from "react";
import AudioUploader from "../components/AudioUploader";
import WaveformViewer from "../components/WaveformViewer";
import ScoreEditor from "../components/ScoreEditor";
import ClefAtelierLogo from "../components/ClefAtelierLogo";
import { revoiceJob } from "../lib/api";
import {
  LOCALE_OPTIONS,
  LOCALE_STORAGE_KEY,
  Locale,
  TRANSLATIONS,
  resolveInitialLocale,
} from "../lib/i18n";
import { JobState, PinnedNoteAnchor, RepeatSummary, TuningAnalysis } from "../lib/types";
import { Activity, ChevronDown, ChevronUp, Globe, Sun, Moon, Check } from "lucide-react";

const THEME_STORAGE_KEY = "autotranscribe-theme";

export default function StudioDashboard() {
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [scoreInstrument, setScoreInstrument] = useState<"guitar" | "piano">("guitar");
  const [scoreUrl, setScoreUrl] = useState<string | null>(null);
  const [midiUrl, setMidiUrl] = useState<string | null>(null);
  const [musicxmlUrl, setMusicxmlUrl] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [trackTitle, setTrackTitle] = useState<string | null>(null);
  const [trackComposer, setTrackComposer] = useState<string>("");
  const [trackArranger, setTrackArranger] = useState<string>("");
  const [scoreAlphaTex, setScoreAlphaTex] = useState<string | null>(null);
  const [scoreAlphaTexUnfolded, setScoreAlphaTexUnfolded] = useState<string | null>(null);
  const [scoreNotes, setScoreNotes] = useState<any[] | null>(null);
  const [pedalEvents, setPedalEvents] = useState<Array<{ onset: number; offset: number }>>([]);
  const [scoreBpm, setScoreBpm] = useState<number | null>(null);
  const [timeSignature, setTimeSignature] = useState<string | null>("4/4");
  const [keySignature, setKeySignature] = useState<string | null>("C Major");
  const [tuning, setTuning] = useState<string[]>(["E2", "A2", "D3", "G3", "B3", "E4"]);
  const [tuningName, setTuningName] = useState<string>("Standard");
  const [capo, setCapo] = useState<number>(0);
  const [chords, setChords] = useState<string[]>([]);
  const [tuningAnalysis, setTuningAnalysis] = useState<TuningAnalysis | null>(null);
  const [repeatSummary, setRepeatSummary] = useState<RepeatSummary | null>(null);
  const [harmonicsCount, setHarmonicsCount] = useState<number>(0);
  const [isRevoicing, setIsRevoicing] = useState<boolean>(false);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const [revoiceError, setRevoiceError] = useState<string | null>(null);
  const [showWaveformDrawer, setShowWaveformDrawer] = useState<boolean>(false);
  const [externalAudioTimeMs, setExternalAudioTimeMs] = useState<number | null>(null);
  const [isRealAudioPlaying, setIsRealAudioPlaying] = useState<boolean>(false);
  const [midiPauseSignal, setMidiPauseSignal] = useState<number>(0);
  const [realAudioPauseSignal, setRealAudioPauseSignal] = useState<number>(0);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [locale, setLocale] = useState<Locale>("en");
  const [isLangMenuOpen, setIsLangMenuOpen] = useState<boolean>(false);
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  const t = TRANSLATIONS[locale];

  useEffect(() => {
    try {
      const storedLoc = window.localStorage.getItem(LOCALE_STORAGE_KEY);
      const resolved = resolveInitialLocale(storedLoc, typeof navigator !== "undefined" ? navigator.language : null);
      setLocale(resolved);
      document.documentElement.lang = resolved;
    } catch {
      setLocale("ja");
    }
  }, []);

  useEffect(() => {
    if (!isLangMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setIsLangMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsLangMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isLangMenuOpen]);

  const handleSelectLocale = useCallback((nextLocale: Locale) => {
    setLocale(nextLocale);
    setIsLangMenuOpen(false);
    if (typeof document !== "undefined") {
      document.documentElement.lang = nextLocale;
    }
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, nextLocale);
    } catch {
      /* ignore storage failure */
    }
  }, []);

  useEffect(() => {
    const syncInitialTheme = () => {
      try {
        const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (stored === "light" || stored === "dark") {
          setTheme(stored);
          document.documentElement.dataset.theme = stored;
          document.documentElement.style.colorScheme = stored;
          return;
        }
        const docTheme = document.documentElement.dataset.theme;
        if (docTheme === "light" || docTheme === "dark") {
          setTheme(docTheme);
          return;
        }
        const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
        const resolved = prefersDark ? "dark" : "light";
        setTheme(resolved);
        document.documentElement.dataset.theme = resolved;
        document.documentElement.style.colorScheme = resolved;
      } catch {
        setTheme("light");
      }
    };

    syncInitialTheme();

    const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
    if (!mq) return;
    const onSystemChange = (e: MediaQueryListEvent) => {
      try {
        const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
        if (stored === "light" || stored === "dark") return;
      } catch {
        /* ignore */
      }
      const next = e.matches ? "dark" : "light";
      setTheme(next);
      document.documentElement.dataset.theme = next;
      document.documentElement.style.colorScheme = next;
    };
    mq.addEventListener("change", onSystemChange);
    return () => mq.removeEventListener("change", onSystemChange);
  }, []);

  const handleToggleTheme = useCallback(() => {
    const nextTheme: "light" | "dark" = theme === "dark" ? "light" : "dark";
    setTheme(nextTheme);
    document.documentElement.dataset.theme = nextTheme;
    document.documentElement.style.colorScheme = nextTheme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch {
      /* ignore storage failure */
    }
  }, [theme]);

  const hasLoadedScore = Boolean(scoreUrl || midiUrl || scoreAlphaTex || (scoreNotes && scoreNotes.length > 0));

  const handleJobCompleted = (
    job: JobState,
    gp5DownloadUrl: string,
    customTitle?: string,
    credits?: { composer?: string; arranger?: string }
  ) => {
    setRevoiceError(null);
    setExternalAudioTimeMs(null);
    setIsRealAudioPlaying(false);
    setActiveJobId(job.jobId);
    const isPianoJob = String(job.instrument || job.instrumentProfile || "").toLowerCase().includes("piano");
    setScoreInstrument(isPianoJob ? "piano" : "guitar");
    setScoreUrl(gp5DownloadUrl || null);
    setMidiUrl(job.midiUrl || null);
    setMusicxmlUrl(job.musicxmlUrl || null);
    setTrackTitle(customTitle || job.title || `${t.uploader.defaultTitlePrefix} ${job.jobId}`);
    setTrackComposer(credits?.composer ?? "");
    setTrackArranger(credits?.arranger ?? "");
    setScoreAlphaTex(job.alphaTex || null);
    setScoreAlphaTexUnfolded(job.alphaTexUnfolded || job.alphaTex || null);
    setScoreNotes(job.notes || []);
    setPedalEvents(job.pedal_events || []);
    setScoreBpm(job.bpm ?? 84);
    setTimeSignature(job.time_signature || "4/4");
    setKeySignature(job.key_signature || "C Major");
    setTuning(job.tuning && job.tuning.length === 6 ? job.tuning : ["E2", "A2", "D3", "G3", "B3", "E4"]);
    setTuningName(job.tuningName || "Standard");
    setCapo(job.capo ?? 0);
    setChords(job.chords || []);
    setTuningAnalysis(job.tuningAnalysis ?? null);
    setRepeatSummary(job.repeatSummary ?? null);
    setHarmonicsCount(job.harmonicsCount ?? 0);

    if (job.audioPath) {
      setAudioUrl(
        job.audioPath.startsWith("http") || job.audioPath.startsWith("/") || job.audioPath.startsWith("blob:")
          ? job.audioPath
          : `/${job.audioPath}`
      );
    } else {
      setAudioUrl(null);
    }
  };

  const handleLiveRevoice = useCallback(
    async (
      nextTuning: string[],
      nextCapo: number,
      presetLabel?: string,
      options?: { timeSignature?: string; bpmScale?: number; pinnedNotes?: PinnedNoteAnchor[] }
    ): Promise<boolean> => {
      const prevTuning = tuning;
      const prevTuningName = tuningName;
      const prevCapo = capo;
      const prevTimeSignature = timeSignature;
      const prevScoreBpm = scoreBpm;

      setRevoiceError(null);
      setTuning(nextTuning);
      if (presetLabel) setTuningName(presetLabel);
      setCapo(nextCapo);
      if (options?.timeSignature) setTimeSignature(options.timeSignature);

      if (!activeJobId) return true;

      setIsRevoicing(true);
      try {
        const updated = await revoiceJob({
          jobId: activeJobId,
          tuning: nextTuning,
          capo: nextCapo,
          title: trackTitle || undefined,
          instrumentProfile: scoreInstrument === "piano" ? "piano" : undefined,
          timeSignature: options?.timeSignature,
          bpmScale: options?.bpmScale,
          pinnedNotes: options?.pinnedNotes,
        });
        if (updated.alphaTex) setScoreAlphaTex(updated.alphaTex);
        if (updated.alphaTexUnfolded) setScoreAlphaTexUnfolded(updated.alphaTexUnfolded);
        if (updated.notes) setScoreNotes(updated.notes);
        if (updated.pedal_events) setPedalEvents(updated.pedal_events);
        if (updated.bpm !== undefined) setScoreBpm(updated.bpm);
        if (updated.time_signature) setTimeSignature(updated.time_signature);
        if (updated.gp5Url) setScoreUrl(updated.gp5Url);
        if (updated.midiUrl) setMidiUrl(updated.midiUrl);
        if (updated.musicxmlUrl) setMusicxmlUrl(updated.musicxmlUrl);
        if (updated.tuning && updated.tuning.length === 6) setTuning(updated.tuning);
        if (updated.tuningName) setTuningName(updated.tuningName);
        if (updated.capo !== undefined) setCapo(updated.capo);
        if (updated.chords) setChords(updated.chords);
        if (updated.tuningAnalysis !== undefined) setTuningAnalysis(updated.tuningAnalysis || null);
        if (updated.repeatSummary !== undefined) setRepeatSummary(updated.repeatSummary || null);
        if (updated.harmonicsCount !== undefined) setHarmonicsCount(updated.harmonicsCount);
        return true;
      } catch (err: unknown) {
        console.warn("Live revoice failed, rolling back tuning/capo/meter:", err);
        setTuning(prevTuning);
        setTuningName(prevTuningName);
        setCapo(prevCapo);
        setTimeSignature(prevTimeSignature);
        setScoreBpm(prevScoreBpm);
        const msg = err instanceof Error ? err.message : "";
        setRevoiceError(msg || TRANSLATIONS[locale].editor.revoiceRollbackError);
        return false;
      } finally {
        setIsRevoicing(false);
      }
    },
    [activeJobId, trackTitle, tuning, tuningName, capo, timeSignature, scoreBpm, scoreInstrument, locale]
  );

  const activeLocaleOption = LOCALE_OPTIONS.find((opt) => opt.id === locale) || LOCALE_OPTIONS[0];

  return (
    <main style={{ minHeight: "100vh", padding: "20px 24px", maxWidth: "1480px", margin: "0 auto" }}>
      {/* Sleek Studio Header Bar */}
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "16px",
          flexWrap: "wrap",
          gap: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <ClefAtelierLogo size={38} />
          <div>
            <h1
              id="brand-title"
              style={{
                fontSize: "1.42rem",
                fontWeight: "700",
                letterSpacing: "-0.4px",
                lineHeight: "1.15",
                color: "var(--text-main)",
              }}
            >
              Clef<span style={{ color: "var(--accent-primary)" }}>Atelier</span>
            </h1>
            <p id="brand-subtitle" style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
              {t.header.subtitle}
            </p>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          {/* 🌐 Language Switcher (Japanese / English / Deutsch) */}
          <div ref={langMenuRef} style={{ position: "relative" }}>
            <button
              id="btn-language-menu"
              type="button"
              className="btn-secondary"
              onClick={() => setIsLangMenuOpen((prev) => !prev)}
              aria-haspopup="menu"
              aria-expanded={isLangMenuOpen}
              title={t.header.languageMenuTitle}
              data-locale={locale}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                padding: "6px 11px",
                borderRadius: "20px",
                fontSize: "0.78rem",
                fontWeight: "600",
                cursor: "pointer",
              }}
            >
              <Globe size={14} />
              <span>{activeLocaleOption.shortLabel}</span>
              <ChevronDown size={12} />
            </button>

            {isLangMenuOpen && (
              <div
                id="language-dropdown"
                role="menu"
                style={{
                  position: "absolute",
                  right: 0,
                  top: "calc(100% + 6px)",
                  minWidth: "156px",
                  background: "var(--bg-surface)",
                  border: "1px solid var(--border-strong)",
                  borderRadius: "10px",
                  boxShadow: "var(--shadow-sticky)",
                  zIndex: 130,
                  padding: "4px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "2px",
                }}
              >
                {LOCALE_OPTIONS.map((opt) => {
                  const selected = opt.id === locale;
                  return (
                    <button
                      key={opt.id}
                      id={`lang-option-${opt.id}`}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => handleSelectLocale(opt.id)}
                      style={{
                        width: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "8px",
                        padding: "7px 10px",
                        borderRadius: "7px",
                        border: "none",
                        background: selected ? "var(--accent-primary-soft)" : "transparent",
                        color: selected ? "var(--accent-primary-text)" : "var(--text-main)",
                        fontSize: "0.8rem",
                        fontWeight: selected ? "700" : "500",
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      <span>{opt.label}</span>
                      {selected && <Check size={13} />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={handleToggleTheme}
            className="btn-secondary"
            title={theme === "dark" ? t.header.switchToLightTitle : t.header.switchToDarkTitle}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "6px 12px",
              borderRadius: "20px",
              fontSize: "0.78rem",
              fontWeight: "600",
            }}
          >
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            <span>{theme === "dark" ? t.header.lightMode : t.header.darkMode}</span>
          </button>

          {audioUrl && (
            <button
              id="btn-toggle-waveform"
              type="button"
              onClick={() => setShowWaveformDrawer(!showWaveformDrawer)}
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "6px 12px",
                borderRadius: "20px",
                fontSize: "0.78rem",
                fontWeight: "600",
                cursor: "pointer",
                background: showWaveformDrawer ? "var(--accent-primary-soft)" : "var(--bg-subtle)",
                color: showWaveformDrawer ? "var(--accent-primary-text)" : "var(--text-muted)",
                border: showWaveformDrawer ? "1px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
              }}
            >
              <Activity size={14} /> {t.header.waveformLabel}{" "}
              {showWaveformDrawer ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
          <div
            id="badge-studio-status"
            data-studio-status={isTranscribing ? "transcribing" : "ready"}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              background: isTranscribing ? "var(--accent-amber-soft)" : "var(--accent-green-soft)",
              color: isTranscribing ? "var(--accent-amber)" : "var(--accent-green)",
              padding: "5px 12px",
              borderRadius: "20px",
              fontSize: "0.76rem",
              fontWeight: "600",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <span
              style={{
                width: "7px",
                height: "7px",
                borderRadius: "50%",
                background: isTranscribing ? "var(--accent-amber)" : "var(--accent-green)",
                display: "inline-block",
              }}
            />
            {isTranscribing ? t.header.statusTranscribing : t.header.statusReady}
          </div>
        </div>
      </header>

      {/* Top Ingestion Bar (Auto-Collapses into a sleek 1-line bar once a score is loaded) */}
      <div style={{ marginBottom: "14px" }}>
        <AudioUploader
          onJobCompleted={handleJobCompleted}
          onProcessingChange={setIsTranscribing}
          compact={hasLoadedScore}
          locale={locale}
        />
      </div>

      {revoiceError && (
        <div
          role="alert"
          style={{
            marginBottom: "14px",
            padding: "10px 14px",
            borderRadius: "8px",
            background: "var(--accent-red-soft)",
            border: "1px solid var(--accent-red)",
            color: "var(--accent-red)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            fontSize: "0.84rem",
          }}
        >
          <span>{revoiceError}</span>
          <button
            type="button"
            onClick={() => setRevoiceError(null)}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--accent-red)",
              cursor: "pointer",
              fontWeight: 700,
              padding: "2px 6px",
            }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Optional Collapsible Original Audio Waveform Drawer */}
      {(showWaveformDrawer || !hasLoadedScore) && audioUrl && (
        <div style={{ marginBottom: "14px" }}>
          <WaveformViewer
            audioUrl={audioUrl}
            locale={locale}
            onTimeUpdate={(sec) => setExternalAudioTimeMs(sec * 1000)}
            onPlayStateChange={(playing) => {
              setIsRealAudioPlaying(playing);
              if (playing) setMidiPauseSignal((n) => n + 1);
            }}
            pauseSignal={realAudioPauseSignal}
          />
        </div>
      )}

      {/* Primary Score-First Workspace */}
      <div>
        <ScoreEditor
          locale={locale}
          jobId={activeJobId}
          instrument={scoreInstrument}
          scoreUrl={scoreUrl}
          midiUrl={midiUrl}
          musicxmlUrl={musicxmlUrl}
          customTitle={trackTitle}
          customComposer={trackComposer}
          customArranger={trackArranger}
          initialAlphaTex={scoreAlphaTex}
          initialAlphaTexUnfolded={scoreAlphaTexUnfolded}
          initialNotes={scoreNotes}
          pedalEvents={pedalEvents}
          initialBpm={scoreBpm}
          initialTimeSignature={timeSignature}
          initialKeySignature={keySignature}
          initialTuning={tuning}
          initialTuningName={tuningName}
          initialCapo={capo}
          initialChords={chords}
          tuningAnalysis={tuningAnalysis}
          repeatSummary={repeatSummary}
          harmonicsCount={harmonicsCount}
          isRevoicing={isRevoicing}
          onRevoice={handleLiveRevoice}
          externalAudioTimeMs={externalAudioTimeMs}
          isExternalAudioPlaying={isRealAudioPlaying}
          pauseSignal={midiPauseSignal}
          onMidiPlayStart={() => setRealAudioPauseSignal((n) => n + 1)}
        />
      </div>
    </main>
  );
}
