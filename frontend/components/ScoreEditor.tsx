"use client";

import React, { useEffect, useRef, useState, useCallback, useMemo } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Music2,
  Sparkles,
  Download,
  Edit3,
  Printer,
  ChevronDown,
  Trash2,
  X,
  Layers,
  Cpu,
  ArrowUp,
  ArrowDown,
  FileCode,
  Volume2,
  Sliders,
  Loader2,
  CheckCircle2,
  Disc3,
  Eye,
  EyeOff,
  Repeat,
  Undo2,
  Redo2,
} from "lucide-react";
import { NoteEvent, PinnedNoteAnchor, RepeatSummary, TuningAnalysis } from "../lib/types";
import { Locale, TRANSLATIONS, formatI18nTemplate } from "../lib/i18n";
import {
  BeatCursorWaypoint,
  MeasureTimelineEntry,
  ScoreHistorySnapshot,
  TUNING_PRESET_MAP,
  adjustNotePitchSemitones,
  alphaTabStringToGuitarString,
  applyAlphaTexMetadata,
  buildMeasureTimeline,
  clampFloatingPanelPosition,
  compensateAudioLatencyMs,
  computeSmartPopoverPosition,
  filterCompatiblePins,
  findMatchingPinIndex,
  formatTimeMmSs,
  generateAlphaTex,
  getSamePitchFingeringOptions,
  interpolateBeatCursorX,
  isDropDTuning,
  lookupCursorPosition,
  matchAlphaTabNoteToIndex,
  midiToFrequency,
  midiToPitchName,
  noteNameToMidi,
  pushHistorySnapshot,
  quarterBeatsPerMeasure,
  removePinAnchor,
  setNoteDirectFret,
  toggleChordArpeggio,
  toggleNoteVoice,
  upsertPinAnchor,
} from "../lib/scoreUtils";

export type { NoteEvent };

interface AlphaTabBoundsRectLike {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface AlphaTabNoteBoundsLike {
  noteHeadBounds?: AlphaTabBoundsRectLike;
  note?: {
    string?: number;
    fret?: number;
    realValue?: number;
  };
}

interface AlphaTabBeatBoundsLike {
  onNotesX?: number;
  visualBounds?: AlphaTabBoundsRectLike;
  realBounds?: AlphaTabBoundsRectLike;
  beat?: {
    playbackStart?: number;
    playbackDuration?: number;
  };
  notes?: AlphaTabNoteBoundsLike[] | null;
}

interface AlphaTabBarEntryLike {
  bar?: {
    masterBar?: {
      calculateDuration?: () => number;
    };
  };
  beats?: AlphaTabBeatBoundsLike[];
}

interface AlphaTabBarBoundsLike {
  index?: number;
  lineAlignedBounds?: AlphaTabBoundsRectLike;
  visualBounds?: AlphaTabBoundsRectLike;
  realBounds?: AlphaTabBoundsRectLike;
  bars?: AlphaTabBarEntryLike[];
}

interface AlphaTabNoteEventLike {
  beat?: {
    playbackStart?: number;
    voice?: {
      measure?: {
        index?: number;
      };
    };
  };
  string: number;
  fret: number;
  realValue?: number;
}

interface AlphaTabScoreLoadedLike {
  title?: string;
  tempo?: number;
}

interface AlphaTabApiLike {
  settings: {
    display: {
      scale: number;
      staveProfile?: number;
      barsPerRow?: number;
      stretchForce?: number;
    };
  };
  score?: {
    masterBars?: unknown[];
  };
  renderer?: {
    boundsLookup?: {
      findMasterBarByIndex?: (idx: number) => AlphaTabBarBoundsLike | null | undefined;
    };
  };
  scoreLoaded: {
    on: (cb: (score: AlphaTabScoreLoadedLike) => void) => void;
  };
  renderFinished?: {
    on: (cb: () => void) => void;
  };
  noteMouseDown: {
    on: (cb: (note: AlphaTabNoteEventLike | null | undefined) => void) => void;
  };
  tex: (alphaTex: string) => void;
  load: (url: string) => void;
  updateSettings: () => void;
  render: () => void;
  destroy: () => void;
}

interface AlphaTabModuleLike {
  AlphaTabApi?: new (container: HTMLElement, settings: Record<string, unknown>) => AlphaTabApiLike;
  LayoutMode?: { Page?: number };
  StaveProfile?: { ScoreTab?: number; Score?: number };
  default?: AlphaTabModuleLike;
}

interface CursorDebugSnapshot {
  visualBarIndex: number;
  measureFraction: number;
  cursorX: number;
  waypointCount: number;
  nearestBeatX: number | null;
  audioLatencyMs: number;
}

interface ClickedNoteDebugSnapshot {
  noteIndex: number;
  measureIndex: number;
  beatPosition: number;
  stringIndex: number;
  fret: number;
  pitchMidi: number;
  sourceStaff: number;
}

interface WindowWithStudioDebug extends Window {
  webkitAudioContext?: typeof AudioContext;
  __activeSynthNodeCount?: number;
  __totalScheduledNotesCount?: number;
  __alphaTabApi?: AlphaTabApiLike;
  __lastCursorDebug?: CursorDebugSnapshot;
  __lastClickedNoteDebug?: ClickedNoteDebugSnapshot;
}

interface ScoreEditorProps {
  locale?: Locale;
  jobId?: string | null;
  instrument?: "guitar" | "piano";
  scoreUrl?: string | null;
  midiUrl?: string | null;
  musicxmlUrl?: string | null;
  customTitle?: string | null;
  customComposer?: string | null;
  customArranger?: string | null;
  initialAlphaTex?: string | null;
  initialAlphaTexUnfolded?: string | null;
  initialNotes?: NoteEvent[] | null;
  pedalEvents?: Array<{ onset: number; offset: number }>;
  initialBpm?: number | null;
  initialTimeSignature?: string | null;
  initialKeySignature?: string | null;
  initialTuning?: string[] | null;
  initialTuningName?: string | null;
  initialCapo?: number | null;
  initialChords?: string[] | null;
  tuningAnalysis?: TuningAnalysis | null;
  repeatSummary?: RepeatSummary | null;
  harmonicsCount?: number;
  isRevoicing?: boolean;
  onRevoice?: (
    tuning: string[],
    capo: number,
    presetName?: string,
    options?: { timeSignature?: string; bpmScale?: number; pinnedNotes?: PinnedNoteAnchor[] }
  ) => Promise<boolean | void> | boolean | void;
  onTimeChange?: (timeMs: number) => void;
  externalAudioTimeMs?: number | null;
  isExternalAudioPlaying?: boolean;
  pauseSignal?: number;
  onMidiPlayStart?: () => void;
}

export default function ScoreEditor({
  locale = "en",
  jobId,
  instrument = "guitar",
  scoreUrl,
  midiUrl,
  musicxmlUrl,
  customTitle,
  customComposer,
  customArranger,
  initialAlphaTex,
  initialAlphaTexUnfolded,
  initialNotes,
  pedalEvents = [],
  initialBpm,
  initialTimeSignature,
  initialKeySignature,
  initialTuning,
  initialTuningName,
  initialCapo,
  initialChords,
  tuningAnalysis,
  repeatSummary,
  harmonicsCount = 0,
  isRevoicing = false,
  onRevoice,
  onTimeChange,
  externalAudioTimeMs,
  isExternalAudioPlaying = false,
  pauseSignal,
  onMidiPlayStart,
}: ScoreEditorProps) {
  const t = TRANSLATIONS[locale].editor;
  const isPianoMode = instrument === "piano";
  const isPianoModeRef = useRef<boolean>(isPianoMode);
  useEffect(() => {
    isPianoModeRef.current = isPianoMode;
  }, [isPianoMode]);
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const alphaTabApiRef = useRef<AlphaTabApiLike | null>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<NoteEvent[]>([]);

  // Web Audio Real-Time Lookahead Scheduler & Active Node Cleanup
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeNodesRef = useRef<Set<{ osc1: OscillatorNode; osc2?: OscillatorNode; gain: GainNode }>>(new Set());
  const playbackAnimRef = useRef<number | null>(null);
  const lastFrameWallMsRef = useRef<number>(0);
  const currentPlaybackOffsetMsRef = useRef<number>(0);
  const lastScheduledSongMsRef = useRef<number>(-1);
  const scheduledNoteIndicesRef = useRef<Set<number>>(new Set());
  const lastMetronomeBeatIndexRef = useRef<number>(-1);
  const isPlayingRef = useRef<boolean>(false);
  const playbackRateRef = useRef<number>(1.0);
  const synthVolumeRef = useRef<number>(0.85);
  const metronomeEnabledRef = useRef<boolean>(false);
  const foldRepeatsRef = useRef<boolean>(true);
  const hasUserEditsRef = useRef<boolean>(false);
  const normalizedNotesRef = useRef<(NoteEvent & { _idx: number; _startMs: number; _durMs: number })[]>([]);
  const measureTimelineRef = useRef<MeasureTimelineEntry[]>([]);
  const lastUiTimeBucketRef = useRef<number>(-1);
  const lastActiveIndicesKeyRef = useRef<string>("");
  const lastMeasureDisplayRef = useRef<number>(1);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackTimeMs, setPlaybackTimeMs] = useState(0);
  const [currentMeasureDisplay, setCurrentMeasureDisplay] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [synthVolume, setSynthVolume] = useState(0.85);
  const [metronomeEnabled, setMetronomeEnabled] = useState(false);
  const [showFretboard, setShowFretboard] = useState(true);
  const [showTabs, setShowTabs] = useState(true);
  const [dockDetailed, setDockDetailed] = useState(false);
  const [foldRepeats, setFoldRepeats] = useState(true);

  const [zoom, setZoom] = useState(1.0);
  const [trackName, setTrackName] = useState(customTitle || t.defaultTrackName);
  const [composerName, setComposerName] = useState(customComposer || "");
  const [arrangerName, setArrangerName] = useState(customArranger || "");
  const [tempo, setTempo] = useState(initialBpm || 84);
  const [timeSignature, setTimeSignature] = useState(initialTimeSignature || "4/4");
  const [keySignature, setKeySignature] = useState(initialKeySignature || "C Major");
  const [tuning6to1, setTuning6to1] = useState<string[]>(initialTuning || TUNING_PRESET_MAP.Standard);
  const [tuningName, setTuningName] = useState<string>(initialTuningName || "Standard");
  const [capo, setCapo] = useState<number>(initialCapo ?? 0);
  const [bpmScale, setBpmScale] = useState<number>(1.0);

  const [notes, setNotes] = useState<NoteEvent[]>(initialNotes || []);
  const [pinnedAnchors, setPinnedAnchors] = useState<PinnedNoteAnchor[]>([]);
  const [undoStack, setUndoStack] = useState<ScoreHistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<ScoreHistorySnapshot[]>([]);
  const [currentTex, setCurrentTex] = useState<string | null>(initialAlphaTex || null);
  const [selectedNoteIndex, setSelectedNoteIndex] = useState<number | null>(null);
  const [activePlayingIndices, setActivePlayingIndices] = useState<number[]>([]);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [renderVersion, setRenderVersion] = useState(0);
  const [noteEditMode, setNoteEditMode] = useState<"fingering" | "pitch">("fingering");
  const [popoverPos, setPopoverPos] = useState<{ x: number; y: number }>({ x: 24, y: 120 });
  const [isPopoverUserMoved, setIsPopoverUserMoved] = useState(false);
  const [directFretInput, setDirectFretInput] = useState<string>("0");
  const popoverDragRef = useRef<{ startClientX: number; startClientY: number; startX: number; startY: number } | null>(null);
  const prevExternalPlayingRef = useRef<boolean>(false);
  const lastJobIdRef = useRef<string | null>(jobId || null);
  const preserveHistoryOnNextSyncRef = useRef<boolean>(false);
  const preservePinsOnlyOnNextSyncRef = useRef<boolean>(false);
  const pendingReselectNoteRef = useRef<PinnedNoteAnchor | null>(null);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  useEffect(() => {
    if (selectedNoteIndex !== null && notes[selectedNoteIndex]) {
      setDirectFretInput(String(notes[selectedNoteIndex].fret));
    }
  }, [selectedNoteIndex, notes]);

  useEffect(() => {
    const handlePointerMove = (ev: PointerEvent) => {
      const drag = popoverDragRef.current;
      if (!drag) return;
      const next = clampFloatingPanelPosition(
        drag.startX + (ev.clientX - drag.startClientX),
        drag.startY + (ev.clientY - drag.startClientY),
        368,
        330,
        window.innerWidth,
        window.innerHeight,
        120
      );
      setPopoverPos(next);
    };
    const handlePointerUp = () => {
      popoverDragRef.current = null;
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, []);

  useEffect(() => {
    playbackRateRef.current = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    synthVolumeRef.current = synthVolume;
  }, [synthVolume]);

  useEffect(() => {
    metronomeEnabledRef.current = metronomeEnabled;
  }, [metronomeEnabled]);

  useEffect(() => {
    foldRepeatsRef.current = foldRepeats;
  }, [foldRepeats]);

  const effectiveHarmonicsCount = useMemo(() => {
    if (harmonicsCount && harmonicsCount > 0) return harmonicsCount;
    return notes.filter((n) => Boolean(n.is_harmonic)).length;
  }, [harmonicsCount, notes]);

  // String 1 (high E) to String 6 (low E/D) effective MIDI pitches including capo
  const stringMidi1to6 = useMemo(() => {
    const base6to1 = tuning6to1 && tuning6to1.length === 6 ? tuning6to1 : TUNING_PRESET_MAP.Standard;
    return [...base6to1].reverse().map((name) => noteNameToMidi(name) + capo);
  }, [tuning6to1, capo]);

  const beatsPerMeasure = useMemo(() => {
    return quarterBeatsPerMeasure(timeSignature);
  }, [timeSignature]);

  // Compute deterministic note start times & total duration
  const { normalizedNotesWithTime, totalDurationMs, totalMeasures } = useMemo(() => {
    const beatDurSec = 60.0 / Math.max(20, tempo || 84);
    const measureDurSec = beatDurSec * beatsPerMeasure;
    const hasAcousticMs = notes.some((n) => (n.start_time_ms ?? 0) > 0 || (n.raw_start_time_sec ?? 0) > 0);

    const enriched = notes.map((n, idx) => {
      let startMs = 0;
      if (hasAcousticMs) {
        if (n.start_time_ms !== undefined && n.start_time_ms >= 0) {
          startMs = n.start_time_ms;
        } else if (n.raw_start_time_sec !== undefined && n.raw_start_time_sec >= 0) {
          startMs = n.raw_start_time_sec * 1000.0;
        } else {
          startMs = (n.measure_index * measureDurSec + n.beat_position * beatDurSec) * 1000.0;
        }
      } else {
        startMs = (n.measure_index * measureDurSec + n.beat_position * beatDurSec) * 1000.0;
      }

      const durMs =
        n.duration_ms && n.duration_ms > 0
          ? n.duration_ms
          : (n.duration_beats || 0.5) * beatDurSec * 1000.0;

      return {
        ...n,
        _idx: idx,
        _startMs: startMs,
        _durMs: Math.max(120, Math.min(2500, durMs)),
      };
    });

    // Apply subtle 28ms stagger for rolled arpeggio chords so Web Audio playback renders "ジャラララーン"
    const arpGroups = new Map<string, typeof enriched>();
    for (const item of enriched) {
      if (item.stroke_direction === "arpeggio_up" || item.stroke_direction === "arpeggio_down") {
        const key = `${item.measure_index}:${item.beat_position.toFixed(2)}`;
        const arr = arpGroups.get(key) || [];
        arr.push(item);
        arpGroups.set(key, arr);
      }
    }
    arpGroups.forEach((group) => {
      if (group.length < 2) return;
      const dir = group[0].stroke_direction;
      group.sort((a, b) => (dir === "arpeggio_up" ? a.pitch_midi - b.pitch_midi : b.pitch_midi - a.pitch_midi));
      const baseStartMs = Math.min(...group.map((g) => g._startMs));
      group.forEach((item, chordIdx) => {
        item._startMs = baseStartMs + chordIdx * 28.0;
      });
    });

    enriched.sort((a, b) => a._startMs - b._startMs);
    const maxM = Math.max(1, ...notes.map((n) => n.measure_index + 1));
    const maxNoteEndMs = Math.max(
      measureDurSec * 1000.0,
      ...enriched.map((n) => n._startMs + n._durMs + 800)
    );
    return {
      normalizedNotesWithTime: enriched,
      totalDurationMs: maxNoteEndMs,
      totalMeasures: maxM,
    };
  }, [notes, tempo, beatsPerMeasure]);

  useEffect(() => {
    normalizedNotesRef.current = normalizedNotesWithTime;
  }, [normalizedNotesWithTime]);

  const measureTimeline = useMemo(
    () =>
      buildMeasureTimeline(
        normalizedNotesWithTime,
        tempo,
        timeSignature,
        foldRepeats,
        repeatSummary,
        totalDurationMs
      ),
    [normalizedNotesWithTime, tempo, timeSignature, foldRepeats, repeatSummary, totalDurationMs]
  );

  useEffect(() => {
    measureTimelineRef.current = measureTimeline;
  }, [measureTimeline]);

  // Fallback client-side tuning/capo analysis when backend tuningAnalysis is not yet populated
  const effectiveTuningAnalysis: TuningAnalysis = useMemo(() => {
    if (tuningAnalysis) return tuningAnalysis;
    const str6LowCount = notes.filter((n) => n.string_index === 6 && (n.fret === 1 || n.fret === 2)).length;
    const openCount = notes.filter((n) => n.fret === 0).length;
    const openRatio = notes.length > 0 ? openCount / notes.length : 0;
    const bassNotes = notes.filter((n) => n.pitch_midi <= 52);
    const dBassCount = bassNotes.filter((n) => n.pitch_midi % 12 === 2).length;
    const isDropDNow = tuning6to1[0]?.toUpperCase() === "D2";

    const dropDRec = !isDropDNow && (str6LowCount >= 2 || (dBassCount >= 4 && dBassCount / Math.max(1, bassNotes.length) >= 0.25));
    let recCapo = capo;
    if (str6LowCount >= 2 && capo === 0) {
      const f2Count = notes.filter((n) => n.pitch_midi === 41).length;
      const fs2Count = notes.filter((n) => n.pitch_midi === 42).length;
      recCapo = fs2Count >= f2Count ? 2 : 1;
    }

    return {
      current_tuning: tuning6to1,
      current_tuning_name: tuningName,
      current_capo: capo,
      drop_d_recommended: dropDRec,
      drop_d_reason: dropDRec
        ? formatI18nTemplate(t.advisorFallbackDropD, { lowCount: str6LowCount, dCount: dBassCount })
        : t.advisorFallbackBalanced,
      recommended_tuning: dropDRec ? TUNING_PRESET_MAP["Drop D"] : tuning6to1,
      recommended_tuning_name: dropDRec ? "Drop D" : tuningName,
      recommended_capo: recCapo,
      capo_reason:
        recCapo !== capo
          ? formatI18nTemplate(t.advisorFallbackCapo, { capo: recCapo, lowCount: str6LowCount })
          : formatI18nTemplate(t.advisorFallbackOpenRatio, { capo, openPct: (openRatio * 100).toFixed(0) }),
      has_recommendation: dropDRec || recCapo !== capo,
      str6_low_fret_count: str6LowCount,
      sub_e2_count: notes.filter((n) => n.pitch_midi >= 38 && n.pitch_midi <= 39).length,
      open_string_ratio_current: openRatio,
      open_string_ratio_recommended: Math.min(1, openRatio + (dropDRec || recCapo !== capo ? 0.14 : 0)),
    };
  }, [tuningAnalysis, notes, tuning6to1, tuningName, capo, t]);

  // ---------------------------------------------------------------
  // Stop & Disconnect All Active Web Audio Nodes Immediately
  // ---------------------------------------------------------------
  const stopAllActiveNodes = useCallback(() => {
    activeNodesRef.current.forEach((entry) => {
      try {
        entry.osc1.onended = null;
        entry.osc1.stop();
      } catch {
        /* already stopped */
      }
      if (entry.osc2) {
        try {
          entry.osc2.stop();
        } catch {
          /* already stopped */
        }
      }
      try {
        entry.gain.disconnect();
      } catch {
        /* ignore */
      }
    });
    activeNodesRef.current.clear();
    if (typeof window !== "undefined") {
      (window as WindowWithStudioDebug).__activeSynthNodeCount = 0;
    }
  }, []);

  // ---------------------------------------------------------------
  // High-Precision Web Audio Acoustic Guitar Synthesizer + Active Node Tracking
  // ---------------------------------------------------------------
  const playGuitarNote = useCallback(
    (pitchMidi: number, timeOffsetSec: number, durationSec: number = 0.75) => {
      try {
        const vol = synthVolumeRef.current;
        if (vol <= 0.001) return;

        if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
          const w = window as WindowWithStudioDebug;
          const AudioCtxClass = window.AudioContext || w.webkitAudioContext;
          if (!AudioCtxClass) return;
          audioCtxRef.current = new AudioCtxClass();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === "suspended") {
          ctx.resume();
        }

        const startTime = ctx.currentTime + Math.max(0, timeOffsetSec);
        const safeDur = Math.max(0.15, Math.min(2.4, durationSec));
        const freq = midiToFrequency(pitchMidi);

        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        osc1.type = "triangle";
        osc2.type = "sine";
        osc1.frequency.setValueAtTime(freq, startTime);
        osc2.frequency.setValueAtTime(freq * 2, startTime);

        const filter = ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.setValueAtTime(2900, startTime);
        filter.frequency.exponentialRampToValueAtTime(620, startTime + safeDur);

        const peakGain = Math.min(0.55, 0.36 * vol);
        const gainNode = ctx.createGain();
        gainNode.gain.setValueAtTime(0.0001, startTime);
        gainNode.gain.linearRampToValueAtTime(peakGain, startTime + 0.007);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + safeDur);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(gainNode);
        gainNode.connect(ctx.destination);

        const nodeRecord = { osc1, osc2, gain: gainNode };
        activeNodesRef.current.add(nodeRecord);
        if (typeof window !== "undefined") {
          const w = window as WindowWithStudioDebug;
          w.__activeSynthNodeCount = activeNodesRef.current.size;
          w.__totalScheduledNotesCount = (w.__totalScheduledNotesCount || 0) + 1;
        }

        osc1.onended = () => {
          activeNodesRef.current.delete(nodeRecord);
          try {
            gainNode.disconnect();
          } catch {
            /* ignore */
          }
          if (typeof window !== "undefined") {
            (window as WindowWithStudioDebug).__activeSynthNodeCount = activeNodesRef.current.size;
          }
        };

        osc1.start(startTime);
        osc2.start(startTime);
        osc1.stop(startTime + safeDur + 0.04);
        osc2.stop(startTime + safeDur + 0.04);
      } catch (err) {
        console.warn("Web Audio Note Synthesis Error:", err);
      }
    },
    []
  );

  const playMetronomeClick = useCallback((timeOffsetSec: number, isDownbeat: boolean) => {
    try {
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") return;
      const ctx = audioCtxRef.current;
      const startTime = ctx.currentTime + Math.max(0, timeOffsetSec);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(isDownbeat ? 1320 : 880, startTime);
      gain.gain.setValueAtTime(0.0001, startTime);
      gain.gain.linearRampToValueAtTime(isDownbeat ? 0.18 : 0.1, startTime + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.045);
      osc.connect(gain);
      gain.connect(ctx.destination);

      const nodeEntry = { osc1: osc, gain };
      activeNodesRef.current.add(nodeEntry);
      osc.onended = () => {
        activeNodesRef.current.delete(nodeEntry);
        try {
          gain.disconnect();
        } catch {
          /* ignore */
        }
      };

      osc.start(startTime);
      osc.stop(startTime + 0.05);
    } catch {
      /* ignore */
    }
  }, []);

  // ---------------------------------------------------------------
  // Pixel-Perfect Playhead Cursor Positioning using boundsLookup + SVG Staff Rects
  // ---------------------------------------------------------------
  const updateCursorGeometry = useCallback(
    (songElapsedMs: number) => {
      if (!containerRef.current || !viewportRef.current || !cursorRef.current) return;

      const timeline = measureTimelineRef.current;
      const pos =
        timeline.length > 0
          ? lookupCursorPosition(timeline, songElapsedMs)
          : (() => {
              const beatDurSec = 60.0 / Math.max(20, tempo || 84);
              const measureDurMs = Math.max(250, beatDurSec * beatsPerMeasure * 1000.0);
              const mIdx = Math.max(0, Math.floor(Math.max(0, songElapsedMs) / measureDurMs));
              const frac = Math.max(0, Math.min(0.99, (Math.max(0, songElapsedMs) % measureDurMs) / measureDurMs));
              return { measureIndex: mIdx, visualBarIndex: mIdx, measureFraction: frac };
            })();

      const api = alphaTabApiRef.current;
      const maxMasterBars = api?.score?.masterBars?.length || totalMeasures;
      const currentMeasureIndex = Math.max(0, Math.min(Math.max(0, totalMeasures - 1), pos.measureIndex));
      const visualBarIndex = Math.max(0, Math.min(Math.max(0, maxMasterBars - 1), pos.visualBarIndex));
      const measureFraction = Math.max(0, Math.min(0.99, pos.measureFraction));

      cursorRef.current.dataset.measureIndex = String(currentMeasureIndex);
      cursorRef.current.dataset.visualBar = String(visualBarIndex);
      cursorRef.current.dataset.measureFraction = measureFraction.toFixed(4);

      const nextMeasureDisplay = currentMeasureIndex + 1;
      if (nextMeasureDisplay !== lastMeasureDisplayRef.current) {
        lastMeasureDisplayRef.current = nextMeasureDisplay;
        setCurrentMeasureDisplay(nextMeasureDisplay);
      }

      const vpEl = viewportRef.current;
      const contEl = containerRef.current;
      const vpRect = vpEl.getBoundingClientRect();
      const contRect = contEl.getBoundingClientRect();
      const contOffsetLeft = contRect.left - vpRect.left + vpEl.scrollLeft;
      const contOffsetTop = contRect.top - vpRect.top + vpEl.scrollTop;

      const lookup = api?.renderer?.boundsLookup;
      const barBounds = lookup?.findMasterBarByIndex?.(visualBarIndex);

      const lineBounds = barBounds?.lineAlignedBounds || barBounds?.visualBounds || barBounds?.realBounds;
      const realBounds = barBounds?.realBounds || lineBounds;

      if (lineBounds && realBounds) {
        const waypoints: BeatCursorWaypoint[] = [];
        const barEntries = Array.isArray(barBounds?.bars) ? barBounds.bars : [];
        let masterTicks = 0;
        for (const barEntry of barEntries) {
          const calc = barEntry?.bar?.masterBar?.calculateDuration?.();
          if (typeof calc === "number" && Number.isFinite(calc) && calc > 0) {
            masterTicks = Math.max(masterTicks, calc);
          }
          if (Array.isArray(barEntry?.beats)) {
            for (const bb of barEntry.beats) {
              const endTick = (bb?.beat?.playbackStart ?? 0) + (bb?.beat?.playbackDuration ?? 0);
              if (Number.isFinite(endTick) && endTick > masterTicks) {
                masterTicks = endTick;
              }
            }
          }
        }
        if (masterTicks > 0) {
          for (const barEntry of barEntries) {
            if (!Array.isArray(barEntry?.beats)) continue;
            for (const bb of barEntry.beats) {
              const bx = bb?.onNotesX;
              const startTick = bb?.beat?.playbackStart;
              if (typeof bx === "number" && Number.isFinite(bx) && typeof startTick === "number" && Number.isFinite(startTick)) {
                waypoints.push({ frac: startTick / masterTicks, x: bx });
              }
            }
          }
        }

        const relCursorX = interpolateBeatCursorX(
          waypoints,
          measureFraction,
          lineBounds.x,
          lineBounds.x + lineBounds.w
        );
        const cursorX = contOffsetLeft + relCursorX;

        if (typeof window !== "undefined") {
          const w = window as WindowWithStudioDebug;
          const ctx = audioCtxRef.current as (AudioContext & { outputLatency?: number }) | null;
          const audioLatencyMs = ctx
            ? Math.min(
                120,
                ((Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : 0) +
                  (Number.isFinite(ctx.outputLatency) ? (ctx.outputLatency ?? 0) : 0)) *
                  1000.0
              )
            : 0;
          let nearestBeatX: number | null = null;
          if (waypoints.length > 0) {
            let bestDist = Infinity;
            for (const wp of waypoints) {
              const d = Math.abs(wp.frac - measureFraction);
              if (d < bestDist) {
                bestDist = d;
                nearestBeatX = contOffsetLeft + wp.x;
              }
            }
          }
          w.__lastCursorDebug = {
            visualBarIndex,
            measureFraction,
            cursorX,
            waypointCount: waypoints.length,
            nearestBeatX,
            audioLatencyMs,
          };
        }

        // Default to AlphaTab's exact lineAlignedBounds (top staff line to 6th TAB string)
        let cursorTop = contOffsetTop + lineBounds.y;
        let cursorHeight = lineBounds.h;

        // Refine using the actual rendered .at-surface-svg <rect> staff lines for this system row
        const svgs = Array.from(contEl.querySelectorAll(".at-surface-svg")) as SVGSVGElement[];
        const targetMidY = contOffsetTop + realBounds.y + realBounds.h * 0.5;

        let matchedSvg: SVGSVGElement | null = null;
        for (const svg of svgs) {
          const sRect = svg.getBoundingClientRect();
          const sTop = sRect.top - vpRect.top + vpEl.scrollTop;
          const sBot = sTop + sRect.height;
          if (targetMidY >= sTop - 8 && targetMidY <= sBot + 8 && sRect.height > 80) {
            matchedSvg = svg;
            break;
          }
        }

        if (matchedSvg) {
          const sRect = matchedSvg.getBoundingClientRect();
          const sTop = sRect.top - vpRect.top + vpEl.scrollTop;
          const attrH = parseFloat(matchedSvg.getAttribute("height") || "0") || sRect.height;
          const scaleY = sRect.height / Math.max(1, attrH);

          const rects = Array.from(matchedSvg.querySelectorAll("rect"));
          let minLineY = Infinity;
          let maxLineBottomY = -Infinity;

          for (const r of rects) {
            const w = parseFloat(r.getAttribute("width") || "0");
            const h = parseFloat(r.getAttribute("height") || "0");
            const y = parseFloat(r.getAttribute("y") || "0");
            // Horizontal staff & TAB string lines have height ~1.2px and width >= 15px
            if (w >= 15 && h >= 0.6 && h <= 2.8) {
              if (y < minLineY) minLineY = y;
              if (y + h > maxLineBottomY) maxLineBottomY = y + h;
            }
          }

          if (Number.isFinite(minLineY) && Number.isFinite(maxLineBottomY) && maxLineBottomY > minLineY + 40) {
            cursorTop = sTop + minLineY * scaleY;
            cursorHeight = (maxLineBottomY - minLineY) * scaleY;
          }
        }

        cursorRef.current.style.display = "block";
        cursorRef.current.style.left = `${cursorX.toFixed(1)}px`;
        cursorRef.current.style.top = `${cursorTop.toFixed(1)}px`;
        cursorRef.current.style.width = "3px";
        cursorRef.current.style.height = `${Math.max(40, cursorHeight).toFixed(1)}px`;

        // Smoothly keep active system row in view (inner viewport if scrollable, else page window above fixed dock)
        const vpScrollable = vpEl.scrollHeight > vpEl.clientHeight + 2;
        if (vpScrollable) {
          const currentScrollTop = vpEl.scrollTop;
          const vpHeight = vpEl.clientHeight || 600;
          if (cursorTop < currentScrollTop + 40 || cursorTop + cursorHeight > currentScrollTop + vpHeight - 40) {
            vpEl.scrollTo({
              top: Math.max(0, cursorTop - 90),
              behavior: "smooth",
            });
          }
        } else if (typeof window !== "undefined") {
          const absCursorTop = vpRect.top + window.scrollY + cursorTop;
          const viewTop = window.scrollY + 40;
          const viewBottom = window.scrollY + window.innerHeight - 170;
          if (absCursorTop < viewTop || absCursorTop + cursorHeight > viewBottom) {
            window.scrollTo({
              top: Math.max(0, absCursorTop - 100),
              behavior: "smooth",
            });
          }
        }
        return;
      }

      // Fallback if boundsLookup is not ready yet
      const containerWidth = contEl.clientWidth || 900;
      const measuresPerRow = 2;
      const rowIndex = Math.floor(currentMeasureIndex / measuresPerRow);
      const colIndex = currentMeasureIndex % measuresPerRow;
      const stavePaddingLeft = 54;
      const measureWidth = (containerWidth - stavePaddingLeft - 40) / measuresPerRow;
      const cursorY = contOffsetTop + 145 + rowIndex * 230;
      const cursorX = contOffsetLeft + stavePaddingLeft + colIndex * measureWidth + measureFraction * measureWidth;

      cursorRef.current.style.display = "block";
      cursorRef.current.style.left = `${cursorX.toFixed(1)}px`;
      cursorRef.current.style.top = `${cursorY.toFixed(1)}px`;
      cursorRef.current.style.width = "3px";
      cursorRef.current.style.height = "175px";
    },
    [tempo, beatsPerMeasure, totalMeasures]
  );

  // ---------------------------------------------------------------
  // Interactive Title & Credits Change Handlers
  // ---------------------------------------------------------------
  const syncTexMetadata = useCallback(
    (meta: { title?: string; composer?: string; arranger?: string }) => {
      const api = alphaTabApiRef.current;
      if (api && currentTex) {
        const updatedTex = applyAlphaTexMetadata(currentTex, meta);
        setCurrentTex(updatedTex);
        try {
          api.tex(updatedTex);
        } catch (e) {
          console.warn("AlphaTex metadata update notice:", e);
        }
      }
    },
    [currentTex]
  );

  const handleTitleChange = useCallback(
    (newTitle: string) => {
      hasUserEditsRef.current = true;
      setTrackName(newTitle);
      syncTexMetadata({ title: newTitle });
    },
    [syncTexMetadata]
  );

  const handleComposerChange = useCallback(
    (newComposer: string) => {
      hasUserEditsRef.current = true;
      setComposerName(newComposer);
      syncTexMetadata({ composer: newComposer });
    },
    [syncTexMetadata]
  );

  const handleArrangerChange = useCallback(
    (newArranger: string) => {
      hasUserEditsRef.current = true;
      setArrangerName(newArranger);
      syncTexMetadata({ arranger: newArranger });
    },
    [syncTexMetadata]
  );

  // ---------------------------------------------------------------
  // Initialize alphaTab with SMuFL & Crisp SVG Rendering
  // ---------------------------------------------------------------
  useEffect(() => {
    let isCancelled = false;
    let api: AlphaTabApiLike | null = null;

    async function initAlphaTab() {
      if (!containerRef.current) return;

      try {
        const alphaTabModule = (await import("@coderline/alphatab")) as unknown as AlphaTabModuleLike;
        if (isCancelled || !containerRef.current) return;

        const alphaTab = alphaTabModule.default || alphaTabModule;
        const AlphaTabApi = alphaTab.AlphaTabApi || alphaTabModule.AlphaTabApi;

        if (!AlphaTabApi) {
          console.error("AlphaTabApi constructor not found:", alphaTabModule);
          return;
        }

        api = new AlphaTabApi(containerRef.current, {
          core: {
            logLevel: "warning",
            engine: "svg",
            useWorkers: false,
            includeNoteBounds: true,
            fontDirectory: "/font/",
          },
          display: {
            layoutMode: alphaTab.LayoutMode?.Page ?? 0,
            staveProfile: isPianoModeRef.current
              ? (alphaTab.StaveProfile?.Score ?? 2)
              : (alphaTab.StaveProfile?.ScoreTab ?? 1),
            barsPerRow: 4,
            stretchForce: 0.82,
            lazyLoading: false,
            resources: {
              mainGlyphColor: "#111827",
              secondaryGlyphColor: "#111827",
            },
          },
          player: {
            enablePlayer: false,
            enableCursor: false,
            enableUserInteraction: false,
          },
        });

        alphaTabApiRef.current = api;
        if (typeof window !== "undefined") {
          (window as WindowWithStudioDebug).__alphaTabApi = api;
        }

        api.scoreLoaded.on((score: AlphaTabScoreLoadedLike) => {
          if (score?.title) setTrackName(score.title);
          if (score?.tempo) setTempo(score.tempo);
        });

        api.renderFinished?.on(() => {
          setRenderVersion((v) => v + 1);
        });

        api.noteMouseDown.on((note: AlphaTabNoteEventLike | null | undefined) => {
          if (!note) return;
          const visualBarIdx = note.beat?.voice?.measure?.index ?? 0;
          const matchingEntries = measureTimelineRef.current.filter(
            (t) => t.visualBarIndex === visualBarIdx
          );
          const candidateMeasures =
            matchingEntries.length > 0 ? matchingEntries.map((t) => t.measureIndex) : [visualBarIdx];
          const beatPos = (note.beat?.playbackStart ?? 0) / 960.0;
          const convertedString = alphaTabStringToGuitarString(note.string);

          let foundIdx = -1;
          for (const mIdx of candidateMeasures) {
            foundIdx = matchAlphaTabNoteToIndex(notesRef.current, {
              measureIndex: mIdx,
              beatPosition: beatPos,
              stringIndex: convertedString,
              fret: note.fret,
              pitchMidi: note.realValue,
            });
            if (foundIdx !== -1) break;
          }
          if (foundIdx !== -1) {
            setSelectedNoteIndex(foundIdx);
            playGuitarNote(notesRef.current[foundIdx].pitch_midi, 0, 0.5);
          }
        });

        if (initialAlphaTex && initialAlphaTex.trim() !== "") {
          api.tex(initialAlphaTex);
        } else if (scoreUrl) {
          api.load(scoreUrl);
        }
      } catch (err) {
        console.error("AlphaTab Initialization Error:", err);
      }
    }

    initAlphaTab();

    return () => {
      isCancelled = true;
      stopAllActiveNodes();
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => {});
      }
      audioCtxRef.current = null;
      if (api) {
        try {
          api.destroy();
        } catch {
          /* ignore */
        }
      }
      alphaTabApiRef.current = null;
      if (playbackAnimRef.current) cancelAnimationFrame(playbackAnimRef.current);
    };
  }, [stopAllActiveNodes]);

  // ---------------------------------------------------------------
  // Sync dynamic ML props into alphaTab & Auto-Hydrate Notes
  // ---------------------------------------------------------------
  useEffect(() => {
    let isCancelled = false;
    if (customTitle) setTrackName(customTitle);
    if (customComposer !== undefined && customComposer !== null) setComposerName(customComposer);
    if (customArranger !== undefined && customArranger !== null) setArrangerName(customArranger);
    if (initialBpm) setTempo(initialBpm);
    if (initialTimeSignature) setTimeSignature(initialTimeSignature);
    if (initialKeySignature) setKeySignature(initialKeySignature);
    if (initialTuning && initialTuning.length === 6) setTuning6to1(initialTuning);
    if (initialTuningName) setTuningName(initialTuningName);
    if (initialCapo !== undefined && initialCapo !== null) setCapo(initialCapo);

    const jobChanged = (jobId || null) !== lastJobIdRef.current;
    const preserveHistory = !jobChanged && preserveHistoryOnNextSyncRef.current;
    const preservePinsOnly = !jobChanged && preservePinsOnlyOnNextSyncRef.current;
    preserveHistoryOnNextSyncRef.current = false;
    preservePinsOnlyOnNextSyncRef.current = false;
    lastJobIdRef.current = jobId || null;

    if (initialNotes && initialNotes.length > 0) {
      setNotes(initialNotes);
      if (!preserveHistory) {
        setUndoStack([]);
        setRedoStack([]);
        if (!preservePinsOnly) {
          setPinnedAnchors([]);
        }
      }
      if (pendingReselectNoteRef.current) {
        const target = pendingReselectNoteRef.current;
        pendingReselectNoteRef.current = null;
        const reIdx = initialNotes.findIndex((n) => findMatchingPinIndex([target], n) >= 0);
        setSelectedNoteIndex(reIdx >= 0 ? reIdx : null);
      } else if (jobChanged) {
        setSelectedNoteIndex(null);
      }
    } else if (jobId) {
      setNotes([]);
      if (!preserveHistory) {
        setUndoStack([]);
        setRedoStack([]);
        if (!preservePinsOnly) {
          setPinnedAnchors([]);
        }
      }
      pendingReselectNoteRef.current = null;
      setSelectedNoteIndex(null);
    } else if (scoreUrl && !initialAlphaTex) {
      const jsonTarget = scoreUrl.replace(/\.gp5$/, ".json");
      fetch(jsonTarget)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (isCancelled) return;
          if (data && data.notes && data.notes.length > 0) {
            setNotes(data.notes);
            if (data.title && !customTitle) setTrackName(data.title);
            if (data.bpm && !initialBpm) setTempo(data.bpm);
            if (data.time_signature && !initialTimeSignature) setTimeSignature(data.time_signature);
            if (data.alphaTex && !initialAlphaTex) setCurrentTex(data.alphaTex);
          }
        })
        .catch((err) => console.warn("Auto-hydration of score notes notice:", err));
    } else if (!initialAlphaTex) {
      setNotes([]);
      setCurrentTex(null);
      setPinnedAnchors([]);
      setUndoStack([]);
      setRedoStack([]);
      pendingReselectNoteRef.current = null;
      setSelectedNoteIndex(null);
    }

    const api = alphaTabApiRef.current;
    if (api?.settings?.display) {
      const desiredProfile = isPianoMode || !showTabs ? 2 : 1;
      if (api.settings.display.staveProfile !== desiredProfile) {
        api.settings.display.staveProfile = desiredProfile;
        api.updateSettings?.();
      }
    }
    if (initialAlphaTex && initialAlphaTex.trim() !== "") {
      hasUserEditsRef.current = preserveHistory;
      const baseTex =
        !foldRepeatsRef.current && initialAlphaTexUnfolded && initialAlphaTexUnfolded.trim() !== ""
          ? initialAlphaTexUnfolded
          : initialAlphaTex;
      const texToApply = applyAlphaTexMetadata(baseTex, {
        title: customTitle || undefined,
        composer: customComposer !== undefined && customComposer !== null ? customComposer : undefined,
        arranger: customArranger !== undefined && customArranger !== null ? customArranger : undefined,
      });
      setCurrentTex(texToApply);
      if (api) {
        try {
          api.tex(texToApply);
        } catch (err) {
          console.error("AlphaTab dynamic tex error:", err);
        }
      }
    } else if (scoreUrl && api) {
      try {
        api.load(scoreUrl);
      } catch (err) {
        console.error("AlphaTab dynamic load error:", err);
      }
    }
    return () => {
      isCancelled = true;
    };
  }, [
    jobId,
    isPianoMode,
    showTabs,
    customTitle,
    customComposer,
    customArranger,
    initialBpm,
    initialTimeSignature,
    initialKeySignature,
    initialTuning,
    initialTuningName,
    initialCapo,
    initialNotes,
    initialAlphaTex,
    initialAlphaTexUnfolded,
    scoreUrl,
  ]);

  // ---------------------------------------------------------------
  // Real-Time 60FPS Lookahead Playback Scheduler (Fixes Pause/Stop/Resume Bug)
  // ---------------------------------------------------------------
  const pausePlayback = useCallback(() => {
    setIsPlaying(false);
    isPlayingRef.current = false;
    if (playbackAnimRef.current) {
      cancelAnimationFrame(playbackAnimRef.current);
      playbackAnimRef.current = null;
    }
    stopAllActiveNodes();
    lastActiveIndicesKeyRef.current = "";
    lastUiTimeBucketRef.current = -1;
    setPlaybackTimeMs(currentPlaybackOffsetMsRef.current);
    setActivePlayingIndices([]);
  }, [stopAllActiveNodes]);

  const prevJobIdRef = useRef<string>(jobId ?? "");
  useEffect(() => {
    const nextJobId = jobId ?? "";
    if (prevJobIdRef.current !== nextJobId) {
      prevJobIdRef.current = nextJobId;
      pausePlayback();
      currentPlaybackOffsetMsRef.current = 0;
      lastScheduledSongMsRef.current = -1;
      scheduledNoteIndicesRef.current.clear();
      lastMetronomeBeatIndexRef.current = -1;
      lastUiTimeBucketRef.current = -1;
      lastActiveIndicesKeyRef.current = "";
      lastMeasureDisplayRef.current = 1;
      setPlaybackTimeMs(0);
      setCurrentMeasureDisplay(1);
      setSelectedNoteIndex(null);
      setBpmScale(1.0);
      setUndoStack([]);
      setRedoStack([]);
      hasUserEditsRef.current = false;
      if (cursorRef.current) cursorRef.current.style.display = "none";
    }
  }, [jobId, pausePlayback]);

  useEffect(() => {
    if (!pauseSignal || !isPlayingRef.current) return;
    pausePlayback();
  }, [pauseSignal, pausePlayback]);

  useEffect(() => {
    const wasPlaying = prevExternalPlayingRef.current;
    prevExternalPlayingRef.current = Boolean(isExternalAudioPlaying);

    if (isPlaying) return;
    if (!isExternalAudioPlaying) {
      if (wasPlaying) {
        lastActiveIndicesKeyRef.current = "";
        setActivePlayingIndices([]);
      }
      return;
    }
    if (externalAudioTimeMs == null || !Number.isFinite(externalAudioTimeMs)) return;

    const clampedMs = Math.max(0, Math.min(totalDurationMs, externalAudioTimeMs));
    currentPlaybackOffsetMsRef.current = clampedMs;
    updateCursorGeometry(clampedMs);

    const uiBucket = Math.floor(clampedMs / 100);
    if (uiBucket !== lastUiTimeBucketRef.current) {
      lastUiTimeBucketRef.current = uiBucket;
      setPlaybackTimeMs(clampedMs);
    }

    const currentNotes = normalizedNotesRef.current;
    const soundingNow: number[] = [];
    for (let i = 0; i < currentNotes.length; i++) {
      const n = currentNotes[i];
      if (clampedMs >= n._startMs && clampedMs <= n._startMs + n._durMs) {
        soundingNow.push(n._idx);
      }
    }
    const activeKey = soundingNow.join(",");
    if (activeKey !== lastActiveIndicesKeyRef.current) {
      lastActiveIndicesKeyRef.current = activeKey;
      setActivePlayingIndices(soundingNow);
    }
  }, [isExternalAudioPlaying, externalAudioTimeMs, isPlaying, totalDurationMs, updateCursorGeometry]);

  const startPlayback = useCallback(async () => {
    onMidiPlayStart?.();

    // 1. Always ensure AudioContext is open and running (never leave suspended)
    if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
      const w = window as WindowWithStudioDebug;
      const AudioCtxClass = window.AudioContext || w.webkitAudioContext;
      if (!AudioCtxClass) return;
      audioCtxRef.current = new AudioCtxClass();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === "suspended") {
      await ctx.resume();
    }

    // 2. Clear any leftover oscillators before starting/resuming
    stopAllActiveNodes();

    // 3. Ensure notes are present before starting playback
    const activeNotes = normalizedNotesRef.current;
    if (!activeNotes || activeNotes.length === 0) {
      return;
    }

    // If we reached the end previously, rewind to 0
    if (currentPlaybackOffsetMsRef.current >= totalDurationMs - 100) {
      currentPlaybackOffsetMsRef.current = 0;
    }

    const startOffsetMs = currentPlaybackOffsetMsRef.current;
    lastScheduledSongMsRef.current = startOffsetMs - 1.0;
    scheduledNoteIndicesRef.current.clear();
    lastUiTimeBucketRef.current = Math.floor(startOffsetMs / 250);
    lastActiveIndicesKeyRef.current = "";

    const beatDurMs = (60.0 / Math.max(20, tempo || 84)) * 1000.0;
    lastMetronomeBeatIndexRef.current = Math.floor(startOffsetMs / beatDurMs) - 1;

    setIsPlaying(true);
    isPlayingRef.current = true;
    lastFrameWallMsRef.current = performance.now();

    const tick = () => {
      if (!isPlayingRef.current) return;

      const nowWall = performance.now();
      const deltaWallMs = Math.max(0, Math.min(120, nowWall - lastFrameWallMsRef.current));
      lastFrameWallMsRef.current = nowWall;

      const rate = playbackRateRef.current;
      const songElapsedMs = currentPlaybackOffsetMsRef.current + deltaWallMs * rate;
      currentPlaybackOffsetMsRef.current = songElapsedMs;

      const uiBucket = Math.floor(songElapsedMs / 250);
      if (uiBucket !== lastUiTimeBucketRef.current) {
        lastUiTimeBucketRef.current = uiBucket;
        setPlaybackTimeMs(songElapsedMs);
      }

      if (onTimeChange) {
        onTimeChange(songElapsedMs);
      }

      // Lookahead window (+90ms in song time)
      const lookaheadSongMs = songElapsedMs + 90.0 * rate;
      const currentNotes = normalizedNotesRef.current;

      const soundingNow: number[] = [];
      for (let i = 0; i < currentNotes.length; i++) {
        const n = currentNotes[i];
        if (
          n._startMs > lastScheduledSongMsRef.current &&
          n._startMs <= lookaheadSongMs &&
          !scheduledNoteIndicesRef.current.has(i)
        ) {
          scheduledNoteIndicesRef.current.add(i);
          const delaySec = Math.max(0, (n._startMs - songElapsedMs) / (1000.0 * rate));
          const durSec = Math.max(0.18, Math.min(2.2, n._durMs / (1000.0 * rate)));
          playGuitarNote(n.pitch_midi, delaySec, durSec);
        }

        if (songElapsedMs >= n._startMs && songElapsedMs <= n._startMs + n._durMs) {
          soundingNow.push(n._idx);
        }
      }
      const activeKey = soundingNow.join(",");
      if (activeKey !== lastActiveIndicesKeyRef.current) {
        lastActiveIndicesKeyRef.current = activeKey;
        setActivePlayingIndices(soundingNow);
      }

      // Optional Metronome Click Synthesis
      if (metronomeEnabledRef.current) {
        const currentBeatIdx = Math.floor(lookaheadSongMs / beatDurMs);
        if (currentBeatIdx > lastMetronomeBeatIndexRef.current && currentBeatIdx >= 0) {
          for (let bIdx = lastMetronomeBeatIndexRef.current + 1; bIdx <= currentBeatIdx; bIdx++) {
            const beatTimeMs = bIdx * beatDurMs;
            if (beatTimeMs >= startOffsetMs) {
              const delaySec = Math.max(0, (beatTimeMs - songElapsedMs) / (1000.0 * rate));
              playMetronomeClick(delaySec, (bIdx * 2) % Math.max(1, Math.round(beatsPerMeasure * 2)) === 0);
            }
          }
          lastMetronomeBeatIndexRef.current = currentBeatIdx;
        }
      }

      lastScheduledSongMsRef.current = lookaheadSongMs;

      // Update Playhead Cursor (shift back by Web Audio hardware output latency)
      const audioCtx = audioCtxRef.current as (AudioContext & { outputLatency?: number }) | null;
      const visualSongMs = compensateAudioLatencyMs(
        songElapsedMs,
        audioCtx?.baseLatency,
        audioCtx?.outputLatency
      );
      updateCursorGeometry(visualSongMs);

      if (songElapsedMs < totalDurationMs) {
        playbackAnimRef.current = requestAnimationFrame(tick);
      } else {
        setIsPlaying(false);
        isPlayingRef.current = false;
        currentPlaybackOffsetMsRef.current = 0;
        lastUiTimeBucketRef.current = -1;
        lastActiveIndicesKeyRef.current = "";
        lastMeasureDisplayRef.current = 1;
        setPlaybackTimeMs(0);
        setCurrentMeasureDisplay(1);
        setActivePlayingIndices([]);
        stopAllActiveNodes();
        if (cursorRef.current) cursorRef.current.style.display = "none";
      }
    };

    playbackAnimRef.current = requestAnimationFrame(tick);
  }, [
    totalDurationMs,
    tempo,
    beatsPerMeasure,
    onTimeChange,
    onMidiPlayStart,
    playGuitarNote,
    playMetronomeClick,
    stopAllActiveNodes,
    updateCursorGeometry,
  ]);

  const handlePlayPause = useCallback(() => {
    if (isPlaying) {
      pausePlayback();
    } else {
      startPlayback();
    }
  }, [isPlaying, startPlayback, pausePlayback]);

  const handleStop = useCallback(() => {
    pausePlayback();
    currentPlaybackOffsetMsRef.current = 0;
    lastScheduledSongMsRef.current = -1;
    scheduledNoteIndicesRef.current.clear();
    lastUiTimeBucketRef.current = -1;
    lastActiveIndicesKeyRef.current = "";
    lastMeasureDisplayRef.current = 1;
    setPlaybackTimeMs(0);
    setCurrentMeasureDisplay(1);
    if (cursorRef.current) cursorRef.current.style.display = "none";
    if (viewportRef.current) {
      if (viewportRef.current.scrollHeight > viewportRef.current.clientHeight + 2) {
        viewportRef.current.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        viewportRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
    if (onTimeChange) onTimeChange(0);
  }, [pausePlayback, onTimeChange]);

  const handleSeek = useCallback(
    (newTimeMs: number) => {
      const clamped = Math.max(0, Math.min(totalDurationMs, newTimeMs));
      stopAllActiveNodes();
      currentPlaybackOffsetMsRef.current = clamped;
      lastScheduledSongMsRef.current = clamped - 1.0;
      scheduledNoteIndicesRef.current.clear();
      lastUiTimeBucketRef.current = Math.floor(clamped / 250);
      lastActiveIndicesKeyRef.current = "";
      setPlaybackTimeMs(clamped);
      updateCursorGeometry(clamped);
      if (onTimeChange) onTimeChange(clamped);
    },
    [totalDurationMs, stopAllActiveNodes, updateCursorGeometry, onTimeChange]
  );

  // ---------------------------------------------------------------
  // Shared AlphaTex Re-Render Helper
  // ---------------------------------------------------------------
  const renderScoreAlphaTex = useCallback(
    (
      nextNotes: NoteEvent[],
      overrides?: {
        title?: string;
        tempo?: number;
        timeSignature?: string;
        tuning6to1?: string[];
        capo?: number;
        foldRepeats?: boolean;
      }
    ) => {
      if (isPianoModeRef.current) {
        return currentTex || "";
      }
      const newTex = generateAlphaTex(
        nextNotes,
        overrides?.title ?? trackName,
        overrides?.tempo ?? tempo,
        overrides?.timeSignature ?? timeSignature,
        overrides?.tuning6to1 ?? tuning6to1,
        overrides?.capo ?? capo,
        overrides?.foldRepeats ?? foldRepeats,
        repeatSummary,
        { composer: composerName, arranger: arrangerName }
      );
      setCurrentTex(newTex);
      const api = alphaTabApiRef.current;
      if (api) {
        try {
          api.tex(newTex);
        } catch (err) {
          console.error("AlphaTex render error:", err);
        }
      }
      return newTex;
    },
    [currentTex, trackName, composerName, arrangerName, tempo, timeSignature, tuning6to1, capo, foldRepeats, repeatSummary]
  );

  // ---------------------------------------------------------------
  // Unified Live Tuning / Capo / Meter / BPM Scale Re-Voicing Handler
  // ---------------------------------------------------------------
  const applyRevoiceChanges = useCallback(
    async (params: {
      nextTuning6to1?: string[];
      nextCapo?: number;
      presetLabel?: string;
      nextTimeSignature?: string;
      nextBpmScale?: number;
    }) => {
      const prevTuning6to1 = tuning6to1;
      const prevTuningName = tuningName;
      const prevCapo = capo;
      const prevTimeSignature = timeSignature;
      const prevBpmScale = bpmScale;
      const prevTempo = tempo;

      const resolvedTuning = params.nextTuning6to1 ?? tuning6to1;
      const resolvedCapo = params.nextCapo ?? capo;
      const resolvedLabel =
        params.presetLabel ||
        (params.nextTuning6to1
          ? Object.entries(TUNING_PRESET_MAP).find(([, arr]) => arr.join(",") === resolvedTuning.join(","))?.[0] ||
            "Custom"
          : tuningName);
      const resolvedTimeSignature = params.nextTimeSignature ?? timeSignature;
      const resolvedBpmScale = params.nextBpmScale ?? bpmScale;

      const prevPins = pinnedAnchors;
      const compatPins =
        params.nextTuning6to1 !== undefined || params.nextCapo !== undefined
          ? filterCompatiblePins(pinnedAnchors, resolvedTuning, resolvedCapo)
          : pinnedAnchors;

      setTuning6to1(resolvedTuning);
      setTuningName(resolvedLabel);
      setCapo(resolvedCapo);
      setTimeSignature(resolvedTimeSignature);
      setBpmScale(resolvedBpmScale);
      setPinnedAnchors(compatPins);
      setSelectedNoteIndex(null);

      if (onRevoice && jobId) {
        if (compatPins.length > 0) {
          preservePinsOnlyOnNextSyncRef.current = true;
        }
        const ok = await onRevoice(resolvedTuning, resolvedCapo, resolvedLabel, {
          timeSignature: resolvedTimeSignature,
          bpmScale: resolvedBpmScale,
          ...(compatPins.length > 0 ? { pinnedNotes: compatPins } : {}),
        });
        if (ok === false) {
          preservePinsOnlyOnNextSyncRef.current = false;
          setTuning6to1(prevTuning6to1);
          setTuningName(prevTuningName);
          setCapo(prevCapo);
          setTimeSignature(prevTimeSignature);
          setBpmScale(prevBpmScale);
          setPinnedAnchors(prevPins);
        }
        return;
      }

      // Client-side instant fallback re-voicing when no backend jobId exists yet
      const open1to6 = [...resolvedTuning].reverse().map((n) => noteNameToMidi(n) + resolvedCapo);
      const lowestOpen = Math.min(...open1to6);
      const revoiced = notes.map((n) => {
        let targetPitch = n.pitch_midi;
        while (targetPitch < lowestOpen) targetPitch += 12;

        const matchPinIdx = findMatchingPinIndex(compatPins, {
          measure_index: n.measure_index,
          beat_position: n.beat_position,
          pitch_midi: targetPitch,
          raw_start_time_sec: n.raw_start_time_sec,
        });
        if (matchPinIdx >= 0) {
          return {
            ...n,
            pitch_midi: targetPitch,
            string_index: compatPins[matchPinIdx].string_index,
            fret: compatPins[matchPinIdx].fret,
          };
        }

        let bestString = n.string_index;
        let bestFret = targetPitch - open1to6[bestString - 1];
        if (bestFret < 0 || bestFret > 19 || (bestString === 6 && (bestFret === 1 || bestFret === 2))) {
          let bestCost = 1e9;
          for (let s = 1; s <= 6; s++) {
            const f = targetPitch - open1to6[s - 1];
            if (f >= 0 && f <= 22) {
              const cost = f === 0 ? -2.0 : f * 1.1 + (s === 6 && f <= 2 ? 2.5 : 0);
              if (cost < bestCost) {
                bestCost = cost;
                bestString = s;
                bestFret = f;
              }
            }
          }
        }
        return {
          ...n,
          pitch_midi: targetPitch,
          string_index: bestString,
          fret: Math.max(0, bestFret),
        };
      });

      const scaledTempo = Math.max(
        20,
        Math.min(360, Math.round(prevTempo * (resolvedBpmScale / Math.max(0.25, prevBpmScale))))
      );
      setTempo(scaledTempo);
      setNotes(revoiced);
      renderScoreAlphaTex(revoiced, {
        tempo: scaledTempo,
        timeSignature: resolvedTimeSignature,
        tuning6to1: resolvedTuning,
        capo: resolvedCapo,
      });
    },
    [
      onRevoice,
      jobId,
      tuning6to1,
      tuningName,
      capo,
      timeSignature,
      bpmScale,
      tempo,
      notes,
      pinnedAnchors,
      renderScoreAlphaTex,
    ]
  );

  const applyTuningAndCapo = useCallback(
    async (nextTuning6to1: string[], nextCapo: number, presetLabel?: string) => {
      await applyRevoiceChanges({ nextTuning6to1, nextCapo, presetLabel });
    },
    [applyRevoiceChanges]
  );

  const applyMeterOrBpmScale = useCallback(
    async (nextTimeSignature: string, nextBpmScale: number) => {
      await applyRevoiceChanges({ nextTimeSignature, nextBpmScale });
    },
    [applyRevoiceChanges]
  );

  const isDropDActive = isDropDTuning(tuning6to1);

  const handleToggleDropD = useCallback(() => {
    const nextTuning = isDropDActive ? TUNING_PRESET_MAP.Standard : TUNING_PRESET_MAP["Drop D"];
    const nextName = isDropDActive ? "Standard" : "Drop D";
    applyTuningAndCapo(nextTuning, capo, nextName);
  }, [isDropDActive, capo, applyTuningAndCapo]);

  const handleToggleRepeats = useCallback(() => {
    const nextFold = !foldRepeats;
    setFoldRepeats(nextFold);
    foldRepeatsRef.current = nextFold;

    const credits = { composer: composerName, arranger: arrangerName };
    let targetTex: string | null = null;
    if (hasUserEditsRef.current) {
      targetTex = generateAlphaTex(notes, trackName, tempo, timeSignature, tuning6to1, capo, nextFold, repeatSummary, credits);
    } else if (nextFold) {
      targetTex = applyAlphaTexMetadata(
        initialAlphaTex ||
          generateAlphaTex(notes, trackName, tempo, timeSignature, tuning6to1, capo, true, repeatSummary, credits),
        { title: trackName, ...credits }
      );
    } else {
      targetTex = applyAlphaTexMetadata(
        initialAlphaTexUnfolded ||
          generateAlphaTex(notes, trackName, tempo, timeSignature, tuning6to1, capo, false, repeatSummary, credits),
        { title: trackName, ...credits }
      );
    }
    setCurrentTex(targetTex);
    const api = alphaTabApiRef.current;
    if (api && targetTex) {
      try {
        api.tex(targetTex);
      } catch (err) {
        console.warn("AlphaTab repeat toggle render notice:", err);
      }
    }
  }, [foldRepeats, initialAlphaTex, initialAlphaTexUnfolded, notes, trackName, composerName, arrangerName, tempo, timeSignature, tuning6to1, capo, repeatSummary]);

  const handleApplyRecommendation = useCallback(() => {
    const recTuning = effectiveTuningAnalysis.recommended_tuning || TUNING_PRESET_MAP.Standard;
    const recCapo = effectiveTuningAnalysis.recommended_capo ?? capo;
    const recName = effectiveTuningAnalysis.recommended_tuning_name || "Standard";
    applyTuningAndCapo(recTuning, recCapo, recName);
  }, [effectiveTuningAnalysis, capo, applyTuningAndCapo]);

  const handleZoom = (delta: number, e?: React.MouseEvent) => {
    if (e) e.preventDefault();
    const newZoom = Math.max(0.6, Math.min(1.6, Number((zoom + delta).toFixed(1))));
    setZoom(newZoom);
    const api = alphaTabApiRef.current;
    if (api) {
      api.settings.display.scale = newZoom;
      api.settings.display.barsPerRow = newZoom >= 1.3 ? 3 : 4;
      api.updateSettings();
      api.render();
    }
  };

  const handleToggleTabs = useCallback(() => {
    const nextShow = !showTabs;
    setShowTabs(nextShow);
    const api = alphaTabApiRef.current;
    if (api?.settings?.display) {
      api.settings.display.staveProfile = isPianoMode || !nextShow ? 2 : 1;
      api.updateSettings();
      api.render();
    }
  }, [showTabs, isPianoMode]);

  // ---------------------------------------------------------------
  // Shared Note Mutation Helper + Undo / Redo + Voice 1/2 Toggle
  // ---------------------------------------------------------------
  const commitNoteMutation = useCallback(
    (nextNotes: NoteEvent[], nextSelectedIndex: number | null) => {
      setUndoStack((prev) => pushHistorySnapshot(prev, { notes, trackName, pinnedAnchors }));
      setRedoStack([]);
      hasUserEditsRef.current = true;
      setNotes(nextNotes);
      setSelectedNoteIndex(nextSelectedIndex);
      renderScoreAlphaTex(nextNotes);
    },
    [notes, trackName, pinnedAnchors, renderScoreAlphaTex]
  );

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const target = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => pushHistorySnapshot(prev, { notes, trackName, pinnedAnchors }));
    hasUserEditsRef.current = true;
    setNotes(target.notes);
    if (target.pinnedAnchors !== undefined) {
      setPinnedAnchors(target.pinnedAnchors);
    }
    setSelectedNoteIndex((prevIdx) =>
      prevIdx !== null && prevIdx >= 0 && prevIdx < target.notes.length ? prevIdx : null
    );
    renderScoreAlphaTex(target.notes);
  }, [undoStack, notes, trackName, pinnedAnchors, renderScoreAlphaTex]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const target = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => pushHistorySnapshot(prev, { notes, trackName, pinnedAnchors }));
    hasUserEditsRef.current = true;
    setNotes(target.notes);
    if (target.pinnedAnchors !== undefined) {
      setPinnedAnchors(target.pinnedAnchors);
    }
    setSelectedNoteIndex((prevIdx) =>
      prevIdx !== null && prevIdx >= 0 && prevIdx < target.notes.length ? prevIdx : null
    );
    renderScoreAlphaTex(target.notes);
  }, [redoStack, notes, trackName, pinnedAnchors, renderScoreAlphaTex]);

  const handlePitchDelta = useCallback(
    (deltaSemitones: number) => {
      if (selectedNoteIndex === null || !notes[selectedNoteIndex]) return;
      const updated = adjustNotePitchSemitones(notes, selectedNoteIndex, deltaSemitones, stringMidi1to6, 24);
      if (updated === notes) return;
      playGuitarNote(updated[selectedNoteIndex].pitch_midi, 0, 0.55);
      commitNoteMutation(updated, selectedNoteIndex);
    },
    [selectedNoteIndex, notes, stringMidi1to6, playGuitarNote, commitNoteMutation]
  );

  const handleFretChange = useCallback(
    (delta: number) => {
      handlePitchDelta(delta);
    },
    [handlePitchDelta]
  );

  const handleDirectFretSubmit = useCallback(
    (fretVal: number) => {
      if (selectedNoteIndex === null || !notes[selectedNoteIndex] || !Number.isFinite(fretVal)) return;
      const updated = setNoteDirectFret(notes, selectedNoteIndex, fretVal, stringMidi1to6, 24);
      if (updated === notes) return;
      playGuitarNote(updated[selectedNoteIndex].pitch_midi, 0, 0.55);
      commitNoteMutation(updated, selectedNoteIndex);
    },
    [selectedNoteIndex, notes, stringMidi1to6, playGuitarNote, commitNoteMutation]
  );

  const handleStringChange = useCallback(
    (newString: number) => {
      if (selectedNoteIndex === null || !notes[selectedNoteIndex]) return;
      const target = notes[selectedNoteIndex];
      const basePitch = stringMidi1to6[newString - 1];
      const newFret = target.pitch_midi - basePitch;

      if (newFret < 0 || newFret > 24) return;

      const updated = [...notes];
      updated[selectedNoteIndex] = {
        ...target,
        string_index: newString,
        fret: newFret,
      };

      playGuitarNote(target.pitch_midi, 0, 0.55);
      commitNoteMutation(updated, selectedNoteIndex);
    },
    [selectedNoteIndex, notes, stringMidi1to6, playGuitarNote, commitNoteMutation]
  );

  const handleToggleVoice = useCallback(() => {
    if (selectedNoteIndex === null || !notes[selectedNoteIndex]) return;
    const updated = toggleNoteVoice(notes, selectedNoteIndex);
    if (updated === notes) return;
    playGuitarNote(notes[selectedNoteIndex].pitch_midi, 0, 0.35);
    commitNoteMutation(updated, selectedNoteIndex);
  }, [selectedNoteIndex, notes, playGuitarNote, commitNoteMutation]);

  const handleToggleArpeggio = useCallback(() => {
    if (selectedNoteIndex === null || !notes[selectedNoteIndex]) return;
    const updated = toggleChordArpeggio(notes, selectedNoteIndex);
    if (updated === notes) return;
    const target = updated[selectedNoteIndex];
    const targetBeat = Math.round(target.beat_position * 100) / 100;
    const peers = updated.filter(
      (n) => n.measure_index === target.measure_index && Math.round(n.beat_position * 100) / 100 === targetBeat
    );
    const dir = target.stroke_direction;
    if (dir === "arpeggio_up" || dir === "arpeggio_down") {
      const ordered = [...peers].sort((a, b) =>
        dir === "arpeggio_up" ? a.pitch_midi - b.pitch_midi : b.pitch_midi - a.pitch_midi
      );
      ordered.forEach((cn, idx) => playGuitarNote(cn.pitch_midi, idx * 0.028, 0.55));
    } else {
      peers.forEach((cn) => playGuitarNote(cn.pitch_midi, 0, 0.45));
    }
    commitNoteMutation(updated, selectedNoteIndex);
  }, [selectedNoteIndex, notes, playGuitarNote, commitNoteMutation]);

  const handleDeleteNote = useCallback(() => {
    if (selectedNoteIndex === null || !notes[selectedNoteIndex]) return;
    const updated = notes.filter((_, idx) => idx !== selectedNoteIndex);
    commitNoteMutation(updated, null);
  }, [selectedNoteIndex, notes, commitNoteMutation]);

  const handleTogglePinAnchor = useCallback(async () => {
    const targetNote = selectedNoteIndex !== null && notes[selectedNoteIndex] ? notes[selectedNoteIndex] : null;
    if (!targetNote || isRevoicing) return;

    const existingIdx = findMatchingPinIndex(pinnedAnchors, targetNote);
    const isAlreadyPinnedSameFret =
      existingIdx >= 0 &&
      pinnedAnchors[existingIdx].string_index === targetNote.string_index &&
      pinnedAnchors[existingIdx].fret === targetNote.fret;

    const prevNotes = notes;
    const prevPins = pinnedAnchors;
    const prevUndoStack = undoStack;
    const nextPins = isAlreadyPinnedSameFret
      ? removePinAnchor(pinnedAnchors, targetNote)
      : upsertPinAnchor(pinnedAnchors, targetNote);

    setUndoStack(pushHistorySnapshot(prevUndoStack, { notes: prevNotes, trackName, pinnedAnchors: prevPins }));
    setRedoStack([]);
    setPinnedAnchors(nextPins);
    hasUserEditsRef.current = true;
    playGuitarNote(targetNote.pitch_midi, 0, 0.45);

    if (onRevoice && jobId) {
      preserveHistoryOnNextSyncRef.current = true;
      pendingReselectNoteRef.current = {
        measure_index: targetNote.measure_index,
        beat_position: targetNote.beat_position,
        pitch_midi: targetNote.pitch_midi,
        string_index: targetNote.string_index,
        fret: targetNote.fret,
        ...(targetNote.raw_start_time_sec !== undefined && targetNote.raw_start_time_sec > 0
          ? { raw_start_time_sec: targetNote.raw_start_time_sec }
          : {}),
      };
      const ok = await onRevoice(tuning6to1, capo, tuningName, {
        timeSignature,
        bpmScale,
        pinnedNotes: nextPins,
      });
      if (ok === false) {
        preserveHistoryOnNextSyncRef.current = false;
        pendingReselectNoteRef.current = null;
        setPinnedAnchors(prevPins);
        setUndoStack(prevUndoStack);
      }
      return;
    }

    // Client-side offline fallback when no backend jobId exists yet
    if (!isAlreadyPinnedSameFret) {
      const anchorFret = Math.max(1, targetNote.fret);
      const updated = notes.map((n, idx) => {
        if (idx === selectedNoteIndex) return n;
        if (Math.abs(n.measure_index - targetNote.measure_index) > 1) return n;
        let bestS = n.string_index;
        let bestF = n.fret;
        let bestDist = Math.abs((n.fret || 0) - anchorFret) + (n.fret === 0 ? 0.5 : 0);
        for (let s = 1; s <= 6; s++) {
          const f = n.pitch_midi - stringMidi1to6[s - 1];
          if (f >= 0 && f <= 24) {
            const d = Math.abs(f - anchorFret) + (f === 0 ? 2.5 : 0);
            if (d + 0.1 < bestDist) {
              bestDist = d;
              bestS = s;
              bestF = f;
            }
          }
        }
        return { ...n, string_index: bestS, fret: bestF };
      });
      setNotes(updated);
      renderScoreAlphaTex(updated);
    }
  }, [
    selectedNoteIndex,
    notes,
    isRevoicing,
    pinnedAnchors,
    undoStack,
    trackName,
    playGuitarNote,
    onRevoice,
    jobId,
    tuning6to1,
    capo,
    tuningName,
    timeSignature,
    bpmScale,
    stringMidi1to6,
    renderScoreAlphaTex,
  ]);

  const handleClearAllPins = useCallback(async () => {
    if (pinnedAnchors.length === 0 || isRevoicing) return;
    const prevPins = pinnedAnchors;
    const prevUndoStack = undoStack;
    const targetNote = selectedNoteIndex !== null && notes[selectedNoteIndex] ? notes[selectedNoteIndex] : null;

    setUndoStack(pushHistorySnapshot(prevUndoStack, { notes, trackName, pinnedAnchors: prevPins }));
    setRedoStack([]);
    setPinnedAnchors([]);
    hasUserEditsRef.current = true;

    if (onRevoice && jobId) {
      preserveHistoryOnNextSyncRef.current = true;
      if (targetNote) {
        pendingReselectNoteRef.current = {
          measure_index: targetNote.measure_index,
          beat_position: targetNote.beat_position,
          pitch_midi: targetNote.pitch_midi,
          string_index: targetNote.string_index,
          fret: targetNote.fret,
          ...(targetNote.raw_start_time_sec !== undefined && targetNote.raw_start_time_sec > 0
            ? { raw_start_time_sec: targetNote.raw_start_time_sec }
            : {}),
        };
      }
      const ok = await onRevoice(tuning6to1, capo, tuningName, {
        timeSignature,
        bpmScale,
        pinnedNotes: [],
      });
      if (ok === false) {
        preserveHistoryOnNextSyncRef.current = false;
        pendingReselectNoteRef.current = null;
        setPinnedAnchors(prevPins);
        setUndoStack(prevUndoStack);
      }
    }
  }, [
    pinnedAnchors,
    isRevoicing,
    undoStack,
    selectedNoteIndex,
    notes,
    trackName,
    onRevoice,
    jobId,
    tuning6to1,
    capo,
    tuningName,
    timeSignature,
    bpmScale,
  ]);

  // ---------------------------------------------------------------
  // Pixel-Accurate Note Hit Detection on 5-Line Staff & TAB Numbers
  // ---------------------------------------------------------------
  const handleScoreCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement)?.closest("input, button, select, textarea, a")) return;
    const api = alphaTabApiRef.current;
    if (!api || !containerRef.current || notesRef.current.length === 0) return;

    const surfaceEl =
      (containerRef.current.querySelector(".at-surface") as HTMLElement | null) || containerRef.current;
    const contRect = surfaceEl.getBoundingClientRect();
    const clickContX = e.clientX - contRect.left;
    const clickContY = e.clientY - contRect.top;

    const lookup = api.renderer?.boundsLookup;
    const masterBarCount = api.score?.masterBars?.length || totalMeasures;
    const timeline = measureTimelineRef.current;

    const resolveMeasureCandidates = (visualBarIdx: number): number[] => {
      const matches = timeline.filter((t) => t.visualBarIndex === visualBarIdx);
      return matches.length > 0 ? matches.map((t) => t.measureIndex) : [visualBarIdx];
    };

    let matchedIdx = -1;
    let sourceStaff = 0;
    let matchedBarBox: { y: number; h: number } | null = null;

    if (lookup?.findMasterBarByIndex && masterBarCount > 0) {
      let bestNoteDist = Infinity;
      let bestNoteHit: {
        visualBarIdx: number;
        beatPos: number;
        stringIndex?: number;
        fret?: number;
        pitchMidi?: number;
        staffIdx: number;
      } | null = null;

      let bestBeatDist = Infinity;
      let bestBeatHit: {
        visualBarIdx: number;
        beatPos: number;
        staffIdx: number;
      } | null = null;

      for (let bIdx = 0; bIdx < masterBarCount; bIdx++) {
        const mb = lookup.findMasterBarByIndex(bIdx);
        const mbBox = mb?.visualBounds || mb?.realBounds || mb?.lineAlignedBounds;
        if (!mbBox) continue;

        // Vertical filter with generous margin so both notation and TAB staves qualify
        if (clickContY < mbBox.y - 60 || clickContY > mbBox.y + mbBox.h + 60) {
          continue;
        }

        const barEntries = Array.isArray(mb?.bars) ? mb.bars : [];
        for (let staffIdx = 0; staffIdx < barEntries.length; staffIdx++) {
          const barEntry = barEntries[staffIdx];
          const barBeats = Array.isArray(barEntry?.beats) ? barEntry.beats : [];
          for (const bb of barBeats) {
            const beatPos = (bb?.beat?.playbackStart ?? 0) / 960.0;
            const beatX = bb?.onNotesX ?? bb?.visualBounds?.x;
            const barYMid = (barEntry?.beats?.[0]?.visualBounds?.y ?? mbBox.y) + (barEntry?.beats?.[0]?.visualBounds?.h ?? mbBox.h) * 0.5;
            if (typeof beatX === "number" && Number.isFinite(beatX)) {
              const bxDist = Math.abs(clickContX - beatX) + Math.abs(clickContY - barYMid) * 0.35;
              if (bxDist < bestBeatDist) {
                bestBeatDist = bxDist;
                bestBeatHit = { visualBarIdx: bIdx, beatPos, staffIdx };
              }
            }

            const noteBoundsList = Array.isArray(bb?.notes) ? bb.notes : [];
            for (const nb of noteBoundsList) {
              const hb = nb?.noteHeadBounds;
              if (!hb) continue;
              const dx = clickContX < hb.x ? hb.x - clickContX : clickContX > hb.x + hb.w ? clickContX - (hb.x + hb.w) : 0;
              const dy = clickContY < hb.y ? hb.y - clickContY : clickContY > hb.y + hb.h ? clickContY - (hb.y + hb.h) : 0;
              const dist = Math.hypot(dx, dy);
              if (dist < bestNoteDist) {
                bestNoteDist = dist;
                const rawStr = nb.note?.string;
                bestNoteHit = {
                  visualBarIdx: bIdx,
                  beatPos,
                  stringIndex: rawStr !== undefined ? alphaTabStringToGuitarString(rawStr, tuning6to1.length) : undefined,
                  fret: nb.note?.fret,
                  pitchMidi: nb.note?.realValue,
                  staffIdx,
                };
              }
            }
          }
        }
      }

      if (bestNoteHit && bestNoteDist <= 34) {
        const candidates = resolveMeasureCandidates(bestNoteHit.visualBarIdx);
        for (const mIdx of candidates) {
          const hitIdx = matchAlphaTabNoteToIndex(notesRef.current, {
            measureIndex: mIdx,
            beatPosition: bestNoteHit.beatPos,
            stringIndex: bestNoteHit.stringIndex,
            fret: bestNoteHit.fret,
            pitchMidi: bestNoteHit.pitchMidi,
          });
          if (hitIdx !== -1) {
            matchedIdx = hitIdx;
            sourceStaff = bestNoteHit.staffIdx;
            const hitMb = lookup.findMasterBarByIndex(bestNoteHit.visualBarIdx);
            const hitMbBox = hitMb?.lineAlignedBounds || hitMb?.visualBounds || hitMb?.realBounds;
            if (hitMbBox) matchedBarBox = { y: hitMbBox.y, h: hitMbBox.h };
            break;
          }
        }
      } else if (bestBeatHit) {
        const candidates = resolveMeasureCandidates(bestBeatHit.visualBarIdx);
        for (const mIdx of candidates) {
          const hitIdx = matchAlphaTabNoteToIndex(notesRef.current, {
            measureIndex: mIdx,
            beatPosition: bestBeatHit.beatPos,
          });
          if (hitIdx !== -1) {
            matchedIdx = hitIdx;
            sourceStaff = bestBeatHit.staffIdx;
            const hitMb = lookup.findMasterBarByIndex(bestBeatHit.visualBarIdx);
            const hitMbBox = hitMb?.lineAlignedBounds || hitMb?.visualBounds || hitMb?.realBounds;
            if (hitMbBox) matchedBarBox = { y: hitMbBox.y, h: hitMbBox.h };
            break;
          }
        }
      }
    }

    // Fallback when boundsLookup is unavailable or click was outside vertical band
    if (matchedIdx === -1 && lookup?.findMasterBarByIndex && masterBarCount > 0) {
      let nearestBarIdx = 0;
      let nearestBarDist = Infinity;
      for (let bIdx = 0; bIdx < masterBarCount; bIdx++) {
        const mb = lookup.findMasterBarByIndex(bIdx);
        const mbBox = mb?.lineAlignedBounds || mb?.visualBounds || mb?.realBounds;
        if (!mbBox) continue;
        const dx = clickContX < mbBox.x ? mbBox.x - clickContX : clickContX > mbBox.x + mbBox.w ? clickContX - (mbBox.x + mbBox.w) : 0;
        const dy = clickContY < mbBox.y ? mbBox.y - clickContY : clickContY > mbBox.y + mbBox.h ? clickContY - (mbBox.y + mbBox.h) : 0;
        const d = Math.hypot(dx, dy);
        if (d < nearestBarDist) {
          nearestBarDist = d;
          nearestBarIdx = bIdx;
        }
      }
      const mb = lookup.findMasterBarByIndex(nearestBarIdx);
      let bestBeatPos = 0;
      let bestBx = Infinity;
      for (const barEntry of mb?.bars || []) {
        for (const bb of barEntry?.beats || []) {
          const bx = bb?.onNotesX ?? 0;
          const d = Math.abs(clickContX - bx);
          if (d < bestBx) {
            bestBx = d;
            bestBeatPos = (bb?.beat?.playbackStart ?? 0) / 960.0;
          }
        }
      }
      for (const mIdx of resolveMeasureCandidates(nearestBarIdx)) {
        const hitIdx = matchAlphaTabNoteToIndex(notesRef.current, {
          measureIndex: mIdx,
          beatPosition: bestBeatPos,
        });
        if (hitIdx !== -1) {
          matchedIdx = hitIdx;
          const hitMbBox = mb?.lineAlignedBounds || mb?.visualBounds || mb?.realBounds;
          if (hitMbBox) matchedBarBox = { y: hitMbBox.y, h: hitMbBox.h };
          break;
        }
      }
    }

    if (matchedIdx === -1) {
      matchedIdx = 0;
    }

    const candidate = notesRef.current[matchedIdx];
    if (candidate) {
      setSelectedNoteIndex(matchedIdx);
      playGuitarNote(candidate.pitch_midi, 0, 0.52);
      if (!isPopoverUserMoved && typeof window !== "undefined") {
        setPopoverPos(
          computeSmartPopoverPosition({
            clickClientX: e.clientX,
            clickClientY: e.clientY,
            barTopClient: matchedBarBox ? contRect.top + matchedBarBox.y : undefined,
            barBottomClient: matchedBarBox ? contRect.top + matchedBarBox.y + matchedBarBox.h : undefined,
            panelWidth: 368,
            panelHeight: 330,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            bottomReserve: 120,
          })
        );
      }
      if (typeof window !== "undefined") {
        (window as WindowWithStudioDebug).__lastClickedNoteDebug = {
          noteIndex: matchedIdx,
          measureIndex: candidate.measure_index,
          beatPosition: candidate.beat_position,
          stringIndex: candidate.string_index,
          fret: candidate.fret,
          pitchMidi: candidate.pitch_midi,
          sourceStaff,
        };
      }
    }
  };

  // ---------------------------------------------------------------
  // Keyboard Shortcuts (ArrowUp/Down: Fret, V: Voice, Ctrl+Z/Y: Undo/Redo, Del, Space)
  // ---------------------------------------------------------------
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeTag = (document.activeElement as HTMLElement)?.tagName;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(activeTag || "")) {
        return;
      }

      const isMod = e.ctrlKey || e.metaKey;
      const keyLower = e.key.toLowerCase();

      if (isMod && keyLower === "z" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (isMod && (keyLower === "y" || (e.shiftKey && keyLower === "z"))) {
        e.preventDefault();
        handleRedo();
      } else if (e.code === "Space") {
        e.preventDefault();
        handlePlayPause();
      } else if (keyLower === "v" && !isMod && !e.altKey && !isPianoModeRef.current) {
        if (selectedNoteIndex !== null) {
          e.preventDefault();
          handleToggleVoice();
        }
      } else if (e.key === "ArrowUp" && !isPianoModeRef.current) {
        if (selectedNoteIndex !== null) {
          e.preventDefault();
          handleFretChange(1);
        }
      } else if (e.key === "ArrowDown" && !isPianoModeRef.current) {
        if (selectedNoteIndex !== null) {
          e.preventDefault();
          handleFretChange(-1);
        }
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (selectedNoteIndex !== null) {
          e.preventDefault();
          handleDeleteNote();
        }
      } else if (e.key === "Escape") {
        setSelectedNoteIndex(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    selectedNoteIndex,
    handlePlayPause,
    handleFretChange,
    handleDeleteNote,
    handleToggleVoice,
    handleUndo,
    handleRedo,
  ]);

  // ---------------------------------------------------------------
  // Downloads
  // ---------------------------------------------------------------
  const downloadFile = (url: string, filename: string) => {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setShowExportMenu(false);
  };

  const downloadJsonAst = () => {
    const dataStr =
      "data:text/json;charset=utf-8," +
      encodeURIComponent(
        JSON.stringify({ track: trackName, instrument, tempo, timeSignature, tuning: tuning6to1, capo, pedal_events: pedalEvents, notes }, null, 2)
      );
    downloadFile(dataStr, "score.json");
  };

  const hasScore = Boolean(
    (initialAlphaTex && initialAlphaTex.trim() !== "") ||
      (currentTex && currentTex.trim() !== "") ||
      scoreUrl ||
      midiUrl ||
      notes.length > 0
  );
  const activeNote = selectedNoteIndex !== null && notes[selectedNoteIndex] ? notes[selectedNoteIndex] : null;

  // Map currently sounding notes + selected note onto (string_index, fret) for the 6-string fretboard
  const activeFretboardDots = useMemo(() => {
    const map = new Map<string, { type: "playing" | "selected"; label: string; isHarmonic?: boolean }>();
    for (const idx of activePlayingIndices) {
      const n = notes[idx];
      if (n) {
        const pitchLabel = midiToPitchName(n.pitch_midi);
        const hLabel = n.is_harmonic ? `◆${pitchLabel} ${n.harmonic_type === "artificial" ? "A.H." : "N.H."}` : pitchLabel;
        map.set(`${n.string_index}-${n.fret}`, {
          type: "playing",
          label: hLabel,
          isHarmonic: Boolean(n.is_harmonic),
        });
      }
    }
    if (activeNote) {
      const pitchLabel = midiToPitchName(activeNote.pitch_midi);
      const hLabel = activeNote.is_harmonic
        ? `◆${pitchLabel} ${activeNote.harmonic_type === "artificial" ? "A.H." : "N.H."}`
        : pitchLabel;
      map.set(`${activeNote.string_index}-${activeNote.fret}`, {
        type: "selected",
        label: hLabel,
        isHarmonic: Boolean(activeNote.is_harmonic),
      });
    }
    return map;
  }, [activePlayingIndices, notes, activeNote]);

  const selectedNoteHighlightBoxes = useMemo(() => {
    if (!activeNote || !containerRef.current || !viewportRef.current) return [];
    const api = alphaTabApiRef.current;
    const lookup = api?.renderer?.boundsLookup;
    if (!lookup?.findMasterBarByIndex) return [];

    const tlEntry = measureTimeline.find((t) => t.measureIndex === activeNote.measure_index);
    const visualBarIdx = tlEntry ? tlEntry.visualBarIndex : activeNote.measure_index;
    const mb = lookup.findMasterBarByIndex(visualBarIdx);
    if (!mb || !Array.isArray(mb.bars)) return [];

    const vpRect = viewportRef.current.getBoundingClientRect();
    const surfaceEl =
      (containerRef.current.querySelector(".at-surface") as HTMLElement | null) || containerRef.current;
    const contRect = surfaceEl.getBoundingClientRect();
    const contOffsetLeft = contRect.left - vpRect.left + viewportRef.current.scrollLeft;
    const contOffsetTop = contRect.top - vpRect.top + viewportRef.current.scrollTop;

    const boxes: Array<{ left: number; top: number; width: number; height: number; staffIndex: number }> = [];
    for (let sIdx = 0; sIdx < mb.bars.length; sIdx++) {
      const barEntry = mb.bars[sIdx];
      const barBeats = Array.isArray(barEntry?.beats) ? barEntry.beats : [];
      if (barBeats.length === 0) continue;

      let bestBeat: AlphaTabBeatBoundsLike | null = null;
      let bestBeatDiff = Infinity;
      for (const bb of barBeats) {
        const bp = (bb?.beat?.playbackStart ?? 0) / 960.0;
        const diff = Math.abs(bp - activeNote.beat_position);
        if (diff < bestBeatDiff) {
          bestBeatDiff = diff;
          bestBeat = bb;
        }
      }
      if (!bestBeat || bestBeatDiff > 0.35 || !Array.isArray(bestBeat.notes)) continue;

      let matchedNb: AlphaTabNoteBoundsLike | null = null;
      let bestScore = Infinity;
      for (const nb of bestBeat.notes) {
        if (!nb?.noteHeadBounds) continue;
        const convStr =
          nb.note?.string !== undefined ? alphaTabStringToGuitarString(nb.note.string, tuning6to1.length) : undefined;
        let sc = 0;
        if (!isPianoMode && convStr !== undefined && convStr !== activeNote.string_index) sc += 10;
        if (!isPianoMode && nb.note?.fret !== undefined && nb.note.fret !== activeNote.fret) sc += 5;
        if (nb.note?.realValue !== undefined && nb.note.realValue !== activeNote.pitch_midi) sc += 4;
        if (sc < bestScore) {
          bestScore = sc;
          matchedNb = nb;
        }
      }
      if (matchedNb?.noteHeadBounds) {
        const hb = matchedNb.noteHeadBounds;
        boxes.push({
          left: contOffsetLeft + hb.x - 4,
          top: contOffsetTop + hb.y - 3,
          width: Math.max(18, hb.w + 8),
          height: Math.max(16, hb.h + 6),
          staffIndex: sIdx,
        });
      }
    }
    return boxes;
  }, [activeNote, measureTimeline, renderVersion, showTabs, isPianoMode, zoom, tuning6to1.length]);

  return (
    <div
      className="glass-card score-editor-card"
      style={{
        padding: hasScore ? "18px 20px 168px 20px" : "18px 20px",
        position: "relative",
      }}
    >
      {/* Empty State Overlay */}
      {!hasScore && (
        <div style={{ padding: "48px 24px", textAlign: "center" }}>
          <div
            style={{
              display: "inline-flex",
              padding: "16px",
              background: "var(--accent-primary-soft)",
              border: "1px solid var(--border-subtle)",
              borderRadius: "50%",
              marginBottom: "14px",
            }}
          >
            <Music2 size={36} color="var(--accent-primary)" />
          </div>
          <h3 style={{ fontSize: "1.26rem", fontWeight: "700", marginBottom: "8px", color: "var(--text-main)" }}>
            {t.emptyTitle}
          </h3>
          <p
            style={{
              color: "var(--text-muted)",
              maxWidth: "560px",
              margin: "0 auto",
              fontSize: "0.92rem",
              lineHeight: "1.6",
            }}
          >
            {t.emptyBodyPrefix}{" "}
            <strong style={{ color: "var(--accent-primary-text)" }}>{t.emptyBodyBtnName}</strong>{" "}
            {t.emptyBodySuffix}
          </p>
        </div>
      )}

      {/* ===============================================================
          1. COMPACT STUDIO SCORE HEADER BAR (Title, Badges, View & Export)
         =============================================================== */}
      <div
        id="score-header-bar"
        className="no-print"
        style={{
          display: hasScore ? "flex" : "none",
          flexDirection: "column",
          gap: "8px",
          marginBottom: "12px",
          background: "var(--bg-hero)",
          border: "1px solid var(--border-subtle)",
          borderRadius: "12px",
          padding: "10px 14px",
        }}
      >
        {/* Top Row: Title + Metadata Badges + View & Export */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
          {/* Track Title & Musical Metadata */}
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                background: "var(--bg-subtle)",
                padding: "4px 10px",
                borderRadius: "8px",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <Music2 size={18} color="var(--accent-primary)" />
              <input
                id="input-score-title"
                type="text"
                value={trackName}
                onChange={(e) => handleTitleChange(e.target.value)}
                placeholder={t.scoreTitlePlaceholder}
                title={t.scoreTitlePlaceholder}
                style={{
                  fontWeight: "700",
                  fontSize: "1rem",
                  border: "none",
                  background: "transparent",
                  color: "var(--text-main)",
                  padding: "2px 4px",
                  minWidth: "200px",
                  outline: "none",
                }}
              />
              <Edit3 size={13} color="var(--text-muted)" />
            </div>

            <span
              id="badge-bpm"
              style={{
                fontSize: "0.78rem",
                background: "var(--accent-primary-soft)",
                color: "var(--accent-primary-text)",
                padding: "4px 10px",
                borderRadius: "16px",
                fontWeight: "600",
              }}
            >
              ♩ = {Math.round(tempo)} BPM
            </span>
            <span
              id="badge-meter-key"
              style={{
                fontSize: "0.78rem",
                background: "var(--accent-secondary-soft)",
                color: "var(--accent-secondary)",
                padding: "4px 10px",
                borderRadius: "16px",
                fontWeight: "600",
              }}
            >
              {timeSignature} • {keySignature}
            </span>
            <span
              style={{
                fontSize: "0.78rem",
                background: "var(--accent-green-soft)",
                color: "var(--accent-green)",
                padding: "4px 10px",
                borderRadius: "16px",
                display: "flex",
                alignItems: "center",
                gap: "5px",
                fontWeight: "600",
              }}
            >
              <Cpu size={13} /> {notes.length} {t.notesCountSuffix}
            </span>
            {isPianoMode && (
              <span
                id="badge-piano-grand-staff"
                style={{
                  fontSize: "0.76rem",
                  background: "var(--accent-primary-soft)",
                  color: "var(--accent-primary-text)",
                  padding: "4px 10px",
                  borderRadius: "16px",
                  fontWeight: "700",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                {t.pianoGrandStaffBadge}
              </span>
            )}
            {isPianoMode && pedalEvents.length > 0 && (
              <span
                id="badge-piano-pedals"
                style={{
                  fontSize: "0.76rem",
                  background: "var(--accent-amber-soft)",
                  color: "var(--accent-amber)",
                  padding: "4px 10px",
                  borderRadius: "16px",
                  fontWeight: "700",
                  border: "1px solid var(--border-subtle)",
                }}
                title={t.pedalTooltip}
              >
                Pedal: {pedalEvents.length}
              </span>
            )}
            {!isPianoMode && effectiveHarmonicsCount > 0 && (
              <span
                id="badge-harmonics-count"
                style={{
                  fontSize: "0.76rem",
                  background: "var(--accent-amber-soft)",
                  color: "var(--accent-amber)",
                  padding: "4px 10px",
                  borderRadius: "16px",
                  fontWeight: "700",
                  border: "1px solid var(--border-subtle)",
                }}
                title={t.harmonicsTooltip}
              >
                ◆ {t.harmonicsLabel}: {effectiveHarmonicsCount}
              </span>
            )}
            {!isPianoMode && repeatSummary && repeatSummary.repeat_block_count > 0 && (
              <span
                id="badge-repeat-summary"
                style={{
                  fontSize: "0.76rem",
                  background: "var(--accent-primary-soft)",
                  color: "var(--accent-primary-text)",
                  padding: "4px 10px",
                  borderRadius: "16px",
                  fontWeight: "700",
                  border: "1px solid var(--border-subtle)",
                }}
                title={t.repeatUnifiedLabel}
              >
                🔁 {t.repeatUnifiedLabel} {repeatSummary.unified_note_count}
                {repeatSummary.folded_measure_count > 0 ? ` • ${repeatSummary.folded_measure_count} ${t.repeatMeasuresUnit}` : ""}
              </span>
            )}
          </div>

          {/* View Controls, Undo/Redo & Export */}
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            {/* Zoom Controls */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                background: "var(--bg-subtle)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "8px",
                padding: "2px",
              }}
            >
              <button
                type="button"
                className="btn-secondary"
                onClick={(e) => handleZoom(-0.1, e)}
                style={{ border: "none", background: "transparent", padding: "6px 8px", cursor: "pointer" }}
                title="Zoom Out"
              >
                <ZoomOut size={14} />
              </button>
              <span style={{ fontSize: "0.76rem", color: "var(--text-muted)", minWidth: "38px", textAlign: "center", fontWeight: "600" }}>
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                className="btn-secondary"
                onClick={(e) => handleZoom(0.1, e)}
                style={{ border: "none", background: "transparent", padding: "6px 8px", cursor: "pointer" }}
                title="Zoom In"
              >
                <ZoomIn size={14} />
              </button>
            </div>

            {/* Fretboard Visualizer & TAB Stave Toggles (Guitar only) */}
            {!isPianoMode && (
              <>
                <button
                  type="button"
                  onClick={() => setShowFretboard(!showFretboard)}
                  style={{
                    padding: "7px 10px",
                    fontSize: "0.76rem",
                    fontWeight: "600",
                    borderRadius: "8px",
                    border: showFretboard ? "1px solid var(--accent-secondary)" : "1px solid var(--border-subtle)",
                    background: showFretboard ? "var(--accent-secondary-soft)" : "var(--bg-subtle)",
                    color: showFretboard ? "var(--accent-secondary)" : "var(--text-muted)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                  title={t.fretboardBtn}
                >
                  {showFretboard ? <Eye size={14} /> : <EyeOff size={14} />} {t.fretboardBtn}
                </button>

                <button
                  id="btn-toggle-tab"
                  type="button"
                  onClick={handleToggleTabs}
                  style={{
                    padding: "7px 10px",
                    fontSize: "0.76rem",
                    fontWeight: "600",
                    borderRadius: "8px",
                    border: showTabs ? "1px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                    background: showTabs ? "var(--accent-primary-soft)" : "var(--bg-subtle)",
                    color: showTabs ? "var(--accent-primary-text)" : "var(--text-muted)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                  title="TAB ON/OFF"
                >
                  {showTabs ? <Eye size={14} /> : <EyeOff size={14} />} TAB: {showTabs ? "ON" : "OFF"}
                </button>
              </>
            )}

            {/* Undo / Redo Buttons */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                background: "var(--bg-subtle)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "8px",
                padding: "2px",
              }}
            >
              <button
                id="btn-undo"
                type="button"
                className="btn-secondary"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                title="Undo (Ctrl+Z)"
                style={{
                  border: "none",
                  background: "transparent",
                  padding: "6px 8px",
                  cursor: undoStack.length === 0 ? "not-allowed" : "pointer",
                  opacity: undoStack.length === 0 ? 0.38 : 1,
                }}
              >
                <Undo2 size={14} />
              </button>
              <button
                id="btn-redo"
                type="button"
                className="btn-secondary"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
                style={{
                  border: "none",
                  background: "transparent",
                  padding: "6px 8px",
                  cursor: redoStack.length === 0 ? "not-allowed" : "pointer",
                  opacity: redoStack.length === 0 ? 0.38 : 1,
                }}
              >
                <Redo2 size={14} />
              </button>
            </div>

            {/* Export Dropdown */}
            <div style={{ position: "relative" }}>
              <button
                id="btn-export-menu"
                type="button"
                className="btn-secondary"
                onClick={() => setShowExportMenu(!showExportMenu)}
                style={{ padding: "8px 14px", display: "flex", alignItems: "center", gap: "6px", cursor: "pointer", fontSize: "0.85rem" }}
              >
                <Download size={15} />
                <span>{t.exportBtn}</span>
                <ChevronDown size={13} />
              </button>

              {showExportMenu && (
                <div
                  style={{
                    position: "absolute",
                    right: 0,
                    top: "100%",
                    marginTop: "6px",
                    background: "var(--bg-surface)",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "8px",
                    boxShadow: "var(--shadow-sticky)",
                    zIndex: 100,
                    minWidth: "200px",
                    overflow: "hidden",
                  }}
                >
                  {!isPianoMode && scoreUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadFile(scoreUrl, `${trackName.replace(/[^a-zA-Z0-9_-]/g, "_")}.gp5`)
                      }
                      style={{
                        width: "100%",
                        textAlign: "left",
                        padding: "10px 16px",
                        background: "none",
                        border: "none",
                        color: "var(--text-main)",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "0.85rem",
                      }}
                    >
                      <Layers size={15} color="var(--accent-primary)" /> Guitar Pro 5 (.gp5)
                    </button>
                  )}
                  {midiUrl && (
                    <button
                      id="btn-export-midi"
                      type="button"
                      onClick={() =>
                        downloadFile(midiUrl, `${trackName.replace(/[^a-zA-Z0-9_-]/g, "_")}.mid`)
                      }
                      style={{
                        width: "100%",
                        textAlign: "left",
                        padding: "10px 16px",
                        background: "none",
                        border: "none",
                        color: "var(--text-main)",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "0.85rem",
                      }}
                    >
                      <Music2 size={15} color="var(--accent-primary)" /> Standard MIDI (.mid)
                    </button>
                  )}
                  {musicxmlUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        downloadFile(musicxmlUrl, `${trackName.replace(/[^a-zA-Z0-9_-]/g, "_")}.musicxml`)
                      }
                      style={{
                        width: "100%",
                        textAlign: "left",
                        padding: "10px 16px",
                        background: "none",
                        border: "none",
                        color: "var(--text-main)",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        fontSize: "0.85rem",
                      }}
                    >
                      <Music2 size={15} color="var(--accent-amber)" /> MusicXML (.musicxml)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={downloadJsonAst}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      padding: "10px 16px",
                      background: "none",
                      border: "none",
                      color: "var(--text-main)",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      fontSize: "0.85rem",
                    }}
                  >
                    <FileCode size={15} color="var(--accent-secondary)" /> Score JSON AST
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu(false);
                      window.print();
                    }}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      padding: "10px 16px",
                      background: "none",
                      border: "none",
                      color: "var(--text-main)",
                      cursor: "pointer",
                      display: "flex",
                      alignItems: "center",
                      gap: "8px",
                      fontSize: "0.85rem",
                    }}
                  >
                    <Printer size={15} color="var(--accent-green)" /> {t.exportPrintPdf}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ===============================================================
          2. REAL-TIME 6-STRING GUITAR FRETBOARD VISUALIZER (Above Score — Beginner View / Scrollable)
         =============================================================== */}
      {hasScore && showFretboard && !isPianoMode && (
        <div
          className="no-print"
          style={{
            marginBottom: "14px",
            padding: "10px 14px",
            borderRadius: "10px",
            background: "var(--bg-subtle)",
            border: "1px solid var(--border-subtle)",
            overflowX: "auto",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", fontSize: "0.74rem", color: "var(--text-muted)" }}>
            <span>
              🎸 <strong id="fretboard-monitor-title">{t.fretboardTitle}</strong> ({tuningName}:{" "}
              {tuning6to1.join(" - ")}{capo > 0 ? ` • Capo ${capo}F ${t.capoMountedSuffix}` : ""})
            </span>
            {initialChords && initialChords.length > 0 && (
              <span style={{ color: "var(--accent-amber)", fontWeight: "600" }}>
                {t.detectedChordsPrefix} {initialChords.slice(0, 10).join(" → ")}
              </span>
            )}
          </div>

          <div style={{ minWidth: "680px" }}>
            {/* Fret Numbers Header */}
            <div style={{ display: "grid", gridTemplateColumns: "58px repeat(16, 1fr)", fontSize: "0.68rem", color: "var(--text-dim)", textAlign: "center", marginBottom: "3px" }}>
              <div>{t.stringOpenHeader}</div>
              {Array.from({ length: 16 }, (_, f) => (
                <div
                  key={f}
                  style={{
                    fontWeight: [0, 3, 5, 7, 9, 12, 15].includes(f) ? "700" : "400",
                    color: f === 0 ? "var(--accent-primary-text)" : [3, 5, 7, 9, 12, 15].includes(f) ? "var(--text-main)" : "var(--text-dim)",
                  }}
                >
                  {f === 0 ? (capo > 0 ? `0 (C${capo})` : t.openFretLabel) : `${f}F`}
                </div>
              ))}
            </div>

            {/* 6 Strings (1st high E at top to 6th low E/D at bottom) */}
            {[1, 2, 3, 4, 5, 6].map((strNum) => {
              const openMidi = stringMidi1to6[strNum - 1];
              const openLabel = midiToPitchName(openMidi);
              return (
                <div
                  key={strNum}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "58px repeat(16, 1fr)",
                    alignItems: "center",
                    height: "22px",
                    position: "relative",
                  }}
                >
                  <div className="mono" style={{ fontSize: "0.72rem", fontWeight: "700", color: strNum === 6 && isDropDActive ? "var(--accent-green)" : "var(--text-main)" }}>
                    {strNum}{t.stringUnit} {openLabel}
                  </div>
                  {Array.from({ length: 16 }, (_, fretNum) => {
                    const dot = activeFretboardDots.get(`${strNum}-${fretNum}`);
                    return (
                      <div
                        key={fretNum}
                        style={{
                          height: "100%",
                          borderRight: fretNum === 0 ? "3px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          position: "relative",
                        }}
                      >
                        {/* Horizontal guitar string wire */}
                        <div
                          style={{
                            position: "absolute",
                            left: 0,
                            right: 0,
                            height: `${1 + strNum * 0.28}px`,
                            background: dot ? "var(--accent-primary)" : "var(--border-strong)",
                          }}
                        />
                        {dot && (
                          <div
                            style={{
                              zIndex: 2,
                              padding: "1px 5px",
                              borderRadius: "10px",
                              fontSize: "0.65rem",
                              fontWeight: "700",
                              background: dot.type === "selected" ? "var(--accent-amber)" : "var(--accent-primary)",
                              color: dot.type === "selected" ? "#ffffff" : "var(--btn-text-on-primary)",
                              boxShadow: "var(--shadow-card)",
                            }}
                          >
                            {fretNum}F ({dot.label})
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ===============================================================
          3. ALPHATAB SCORE CANVAS & PIXEL-ALIGNED PLAYHEAD CURSOR
         =============================================================== */}
      <div
        ref={viewportRef}
        className="score-sheet-viewport"
        onClick={handleScoreCanvasClick}
        style={{
          position: "relative",
          background: "#ffffff",
          color: "#000000",
          border: "1px solid var(--border-subtle)",
          borderRadius: "12px",
          padding: "24px 20px",
          marginBottom: "16px",
          minHeight: "540px",
          overflowX: "auto",
          boxShadow: "inset 0 2px 8px rgba(0,0,0,0.04)",
          display: hasScore ? "block" : "none",
          cursor: "pointer",
        }}
      >
        {/* Printable & Interactive In-Place Score Title */}
        <div style={{ textAlign: "center", marginBottom: "12px" }}>
          <input
            id="input-sheet-title"
            type="text"
            value={trackName}
            onChange={(e) => handleTitleChange(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            placeholder={t.scoreTitlePlaceholder}
            title={t.scoreTitlePlaceholder}
            style={{
              fontFamily: "'Times New Roman', Times, serif",
              fontSize: "1.65rem",
              fontWeight: "700",
              color: "#111111",
              border: "1px dashed transparent",
              background: "transparent",
              textAlign: "center",
              width: "100%",
              outline: "none",
              cursor: "text",
              padding: "4px 8px",
              borderRadius: "6px",
            }}
          />
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "12px",
              maxWidth: "780px",
              margin: "2px auto 0 auto",
              padding: "0 12px",
              flexWrap: "wrap",
            }}
          >
            <input
              id="input-sheet-arranger"
              type="text"
              value={arrangerName}
              onChange={(e) => handleArrangerChange(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              placeholder={t.arrangerPlaceholder}
              title={t.arrangerPlaceholder}
              className={!arrangerName.trim() ? "print-hide-empty" : undefined}
              style={{
                fontFamily: "'Times New Roman', Times, serif",
                fontSize: "0.92rem",
                fontStyle: "italic",
                color: arrangerName.trim() ? "#3f3f46" : "#a1a1aa",
                border: "none",
                borderBottom: "1px dashed rgba(161, 161, 170, 0.35)",
                background: "transparent",
                textAlign: "left",
                minWidth: "180px",
                flex: "1 1 180px",
                outline: "none",
                cursor: "text",
                padding: "2px 4px",
              }}
            />
            <input
              id="input-sheet-composer"
              type="text"
              value={composerName}
              onChange={(e) => handleComposerChange(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              placeholder={t.composerPlaceholder}
              title={t.composerPlaceholder}
              className={!composerName.trim() ? "print-hide-empty" : undefined}
              style={{
                fontFamily: "'Times New Roman', Times, serif",
                fontSize: "0.94rem",
                fontWeight: "600",
                color: composerName.trim() ? "#27272a" : "#a1a1aa",
                border: "none",
                borderBottom: "1px dashed rgba(161, 161, 170, 0.35)",
                background: "transparent",
                textAlign: "right",
                minWidth: "180px",
                flex: "1 1 180px",
                outline: "none",
                cursor: "text",
                padding: "2px 4px",
              }}
            />
          </div>
        </div>

        {/* Selected Note Dual Highlight Overlays (Both 5-Line Staff Notehead & TAB Fret Number) */}
        {selectedNoteHighlightBoxes.length > 0 && (
          <div
            id="selected-note-highlights"
            className="no-print"
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: "none",
              zIndex: 85,
            }}
          >
            {selectedNoteHighlightBoxes.map((box, bIdx) => (
              <div
                key={`sel-box-${box.staffIndex}-${bIdx}`}
                className="selected-note-highlight-box"
                data-staff-index={box.staffIndex}
                style={{
                  position: "absolute",
                  left: `${box.left.toFixed(1)}px`,
                  top: `${box.top.toFixed(1)}px`,
                  width: `${box.width.toFixed(1)}px`,
                  height: `${box.height.toFixed(1)}px`,
                  borderRadius: "6px",
                  border: "2px solid var(--accent-primary)",
                  background: "rgba(79, 70, 229, 0.18)",
                  boxShadow: "0 0 0 2px rgba(79, 70, 229, 0.15)",
                }}
              />
            ))}
          </div>
        )}

        {/* Pixel-Aligned Playhead Cursor Bar (Top = 1st Staff Line, Bottom = 6th TAB String) */}
        <div
          ref={cursorRef}
          className="at-cursor"
          style={{
            position: "absolute",
            background: "var(--cursor-color)",
            display: "none",
            pointerEvents: "none",
            zIndex: 100,
            boxShadow: "0 0 8px var(--cursor-shadow)",
            borderRadius: "2px",
            borderLeft: "2px solid var(--cursor-color)",
          }}
        />
        <div ref={containerRef} style={{ minWidth: "780px", cursor: "pointer" }} />
      </div>

      {/* ===============================================================
          4. UNIFIED FLOATING BOTTOM STUDIO DOCK
             (Playback, Seek, Tuning/Capo/Meter & Contextual Note Inspector)
         =============================================================== */}
      <div
        id="tuning-capo-revoice-bar"
        className="no-print"
        style={{
          display: hasScore ? "flex" : "none",
          flexDirection: "column",
          gap: "8px",
          position: "fixed",
          bottom: "12px",
          left: "50%",
          transform: "translateX(-50%)",
          width: "min(1432px, calc(100vw - 32px))",
          maxWidth: "calc(100vw - 24px)",
          zIndex: 90,
          background: "var(--surface-sticky)",
          backdropFilter: "blur(14px)",
          border: "1px solid var(--border-strong)",
          borderRadius: "14px",
          padding: "10px 14px",
          boxShadow: "0 -6px 24px rgba(0, 0, 0, 0.16)",
        }}
      >
        {/* Row 1: Play/Pause, Stop, Timeline Seek, Speed, Metronome, Volume & Simple/Detailed Mode */}
        <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <button
            id="btn-play-midi"
            type="button"
            className="btn-primary dock-tip"
            data-playing={isPlaying ? "true" : "false"}
            data-tooltip={`${isPlaying ? t.pauseMidi : t.playMidi} (Space)`}
            onClick={handlePlayPause}
            disabled={!hasScore}
            style={{
              padding: "8px 15px",
              fontSize: "0.86rem",
              fontWeight: "700",
              cursor: hasScore ? "pointer" : "not-allowed",
              display: "flex",
              alignItems: "center",
              gap: "6px",
              background: isPlaying ? "var(--accent-red)" : "var(--accent-primary)",
              color: isPlaying ? "#ffffff" : "var(--btn-text-on-primary)",
              borderRadius: "8px",
              border: "none",
              boxShadow: "var(--shadow-card)",
              whiteSpace: "nowrap",
            }}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
            <span>{isPlaying ? t.pauseMidi : t.playMidi}</span>
          </button>

          <button
            id="btn-stop-midi"
            type="button"
            className="btn-secondary dock-tip"
            data-tooltip={t.stopTooltip}
            onClick={handleStop}
            title={t.stopTooltip}
            style={{ padding: "8px 10px", cursor: "pointer" }}
          >
            <RotateCcw size={15} />
          </button>

          <span className="mono" style={{ fontSize: "0.75rem", color: "var(--accent-primary-text)", minWidth: "82px", fontWeight: "600" }}>
            {formatTimeMmSs(playbackTimeMs)} / {formatTimeMmSs(totalDurationMs)}
          </span>

          <input
            id="playback-seek-slider"
            type="range"
            min={0}
            max={Math.max(1000, Math.round(totalDurationMs))}
            value={Math.min(Math.round(totalDurationMs), Math.round(playbackTimeMs))}
            onChange={(e) => handleSeek(Number(e.target.value))}
            style={{
              flex: 1,
              minWidth: "120px",
              accentColor: "var(--accent-primary)",
              cursor: "pointer",
              height: "5px",
            }}
            title="Seek"
          />

          <span
            id="badge-current-measure"
            className="mono"
            style={{
              fontSize: "0.74rem",
              background: "var(--bg-subtle)",
              border: "1px solid var(--border-subtle)",
              padding: "3px 8px",
              borderRadius: "10px",
              color: "var(--text-main)",
              whiteSpace: "nowrap",
            }}
          >
            {t.measurePrefix} {currentMeasureDisplay} / {totalMeasures}
          </span>

          {/* Playback Speed Pills */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "2px",
              background: "var(--bg-subtle)",
              borderRadius: "8px",
              padding: "2px",
              border: "1px solid var(--border-subtle)",
            }}
          >
            {[0.5, 0.75, 1.0, 1.25].map((rate) => (
              <button
                key={rate}
                type="button"
                className="dock-tip"
                data-tooltip={`${rate}x`}
                onClick={() => setPlaybackRate(rate)}
                style={{
                  padding: "4px 7px",
                  fontSize: "0.72rem",
                  fontWeight: "700",
                  borderRadius: "6px",
                  border: "none",
                  cursor: "pointer",
                  background: playbackRate === rate ? "var(--accent-primary-soft)" : "transparent",
                  color: playbackRate === rate ? "var(--accent-primary-text)" : "var(--text-muted)",
                }}
              >
                {rate}x
              </button>
            ))}
          </div>

          {/* Metronome Toggle */}
          <button
            id="btn-toggle-metronome"
            type="button"
            className="dock-tip"
            data-tooltip={`Metronome: ${metronomeEnabled ? "ON" : "OFF"}`}
            onClick={() => setMetronomeEnabled(!metronomeEnabled)}
            style={{
              padding: "6px 9px",
              fontSize: "0.75rem",
              fontWeight: "600",
              borderRadius: "8px",
              border: metronomeEnabled ? "1px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
              background: metronomeEnabled ? "var(--accent-primary-soft)" : "var(--bg-subtle)",
              color: metronomeEnabled ? "var(--accent-primary-text)" : "var(--text-muted)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: "4px",
              whiteSpace: "nowrap",
            }}
          >
            <Disc3 size={14} />
            {dockDetailed ? <span>Click {metronomeEnabled ? "ON" : "OFF"}</span> : <span>{metronomeEnabled ? "ON" : "Click"}</span>}
          </button>

          {/* Synth Volume Slider */}
          <div style={{ display: "flex", alignItems: "center", gap: "5px" }} title={`Volume: ${Math.round(synthVolume * 100)}%`}>
            <Volume2 size={14} color="var(--accent-primary)" />
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(synthVolume * 100)}
              onChange={(e) => setSynthVolume(Number(e.target.value) / 100)}
              style={{ width: "64px", accentColor: "var(--accent-primary)", cursor: "pointer", height: "4px" }}
            />
          </div>

          {/* Simple vs Detailed Dock Toggle */}
          <button
            id="btn-toggle-dock-detail"
            type="button"
            className="dock-tip"
            data-tooltip={dockDetailed ? t.dockDetailOn : t.dockDetailOff}
            onClick={() => setDockDetailed(!dockDetailed)}
            style={{
              padding: "6px 10px",
              fontSize: "0.74rem",
              fontWeight: "700",
              borderRadius: "8px",
              border: dockDetailed ? "1px solid var(--accent-secondary)" : "1px solid var(--border-subtle)",
              background: dockDetailed ? "var(--accent-secondary-soft)" : "var(--bg-subtle)",
              color: dockDetailed ? "var(--accent-secondary)" : "var(--text-muted)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: "5px",
              whiteSpace: "nowrap",
            }}
          >
            <Sliders size={14} />
            <span>{dockDetailed ? t.dockDetailOn : t.dockDetailOff}</span>
          </button>
        </div>

        {/* Row 2: Merged Tuning / Capo / Repeats / Meter / BPM Controls */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "8px",
            paddingTop: "6px",
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          {!isPianoMode && (
            <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
              {dockDetailed && (
                <span style={{ fontSize: "0.76rem", fontWeight: "700", color: "var(--text-main)" }}>{t.tuningSettingLabel}</span>
              )}

              {/* Drop D Switch */}
              <button
                id="btn-toggle-drop-d"
                type="button"
                disabled={isRevoicing}
                className="dock-tip"
                data-drop-d={isDropDActive ? "on" : "off"}
                data-tooltip={`${t.dropDLabel}: ${isDropDActive ? "ON" : "OFF"}`}
                onClick={handleToggleDropD}
                style={{
                  padding: "5px 10px",
                  fontSize: "0.76rem",
                  fontWeight: "700",
                  borderRadius: "16px",
                  cursor: isRevoicing ? "wait" : "pointer",
                  border: isDropDActive ? "1px solid var(--accent-green)" : "1px solid var(--border-strong)",
                  background: isDropDActive ? "var(--accent-green-soft)" : "var(--bg-surface)",
                  color: isDropDActive ? "var(--accent-green)" : "var(--accent-primary-text)",
                  display: "flex",
                  alignItems: "center",
                  gap: "5px",
                  whiteSpace: "nowrap",
                }}
              >
                {dockDetailed ? (
                  <span>🎸 {t.dropDLabel}: {isDropDActive ? "ON" : "OFF"}</span>
                ) : (
                  <span>🎸 {isDropDActive ? "D" : "E"}</span>
                )}
              </button>

              {/* Repeat Barline Folding Toggle */}
              <button
                id="btn-toggle-repeats"
                type="button"
                className="dock-tip"
                data-repeats={foldRepeats ? "on" : "off"}
                data-tooltip={`${t.repeatsLabel}: ${foldRepeats ? "ON" : "OFF"}`}
                onClick={handleToggleRepeats}
                style={{
                  padding: "5px 10px",
                  fontSize: "0.76rem",
                  fontWeight: "700",
                  borderRadius: "16px",
                  cursor: "pointer",
                  border: foldRepeats ? "1px solid var(--accent-secondary)" : "1px solid var(--border-subtle)",
                  background: foldRepeats ? "var(--accent-secondary-soft)" : "var(--bg-surface)",
                  color: foldRepeats ? "var(--accent-secondary)" : "var(--text-muted)",
                  display: "flex",
                  alignItems: "center",
                  gap: "5px",
                  whiteSpace: "nowrap",
                }}
              >
                <Repeat size={13} />
                {dockDetailed && <span>{t.repeatsLabel}: {foldRepeats ? "ON" : "OFF"}</span>}
              </button>

              {/* Compact Tuning Presets */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: "3px",
                  background: "var(--bg-subtle)",
                  border: "1px solid var(--border-subtle)",
                  padding: "2px",
                  borderRadius: "8px",
                }}
              >
                {Object.entries(TUNING_PRESET_MAP).map(([presetKey, presetNotes]) => {
                  const isSelected = tuning6to1.join(",") === presetNotes.join(",");
                  return (
                    <button
                      key={presetKey}
                      type="button"
                      disabled={isRevoicing}
                      className="dock-tip"
                      data-tooltip={presetKey}
                      onClick={() => applyTuningAndCapo(presetNotes, capo, presetKey)}
                      style={{
                        padding: "3px 7px",
                        fontSize: "0.71rem",
                        fontWeight: "600",
                        borderRadius: "6px",
                        border: "none",
                        cursor: isRevoicing ? "wait" : "pointer",
                        background: isSelected ? "var(--accent-primary-soft)" : "transparent",
                        color: isSelected ? "var(--accent-primary-text)" : "var(--text-muted)",
                      }}
                    >
                      {presetKey}
                    </button>
                  );
                })}
              </div>

              {/* Capo 0..7 Pills */}
              <div style={{ display: "flex", alignItems: "center", gap: "3px", flexWrap: "wrap" }}>
                <span style={{ fontSize: "0.73rem", fontWeight: "700", color: "var(--text-muted)", marginRight: "2px" }}>
                  {dockDetailed ? t.capoDetailedLabel : "Capo:"}
                </span>
                {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => {
                  const isSelected = capo === c;
                  const isRecommended = effectiveTuningAnalysis.recommended_capo === c && c !== capo;
                  return (
                    <button
                      key={c}
                      id={`btn-capo-${c}`}
                      type="button"
                      disabled={isRevoicing}
                      className="dock-tip"
                      data-tooltip={c === 0 ? "Capo OFF" : `Capo ${c}F`}
                      onClick={() => applyTuningAndCapo(tuning6to1, c, tuningName)}
                      style={{
                        padding: "3px 7px",
                        fontSize: "0.72rem",
                        fontWeight: "700",
                        borderRadius: "6px",
                        cursor: isRevoicing ? "wait" : "pointer",
                        border: isSelected
                          ? "1px solid var(--accent-primary)"
                          : isRecommended
                          ? "1px dashed var(--accent-amber)"
                          : "1px solid var(--border-subtle)",
                        background: isSelected
                          ? "var(--accent-primary-soft)"
                          : isRecommended
                          ? "var(--accent-amber-soft)"
                          : "var(--bg-surface)",
                        color: isSelected ? "var(--accent-primary-text)" : isRecommended ? "var(--accent-amber)" : "var(--text-muted)",
                      }}
                    >
                      {c === 0 ? (dockDetailed ? "OFF" : "0") : dockDetailed ? `${c}F` : `${c}`}
                      {isRecommended ? "★" : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Meter & BPM Scale Live Re-bar */}
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginLeft: isPianoMode ? "0" : "auto" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "3px" }}>
              {dockDetailed && <span style={{ fontSize: "0.74rem", fontWeight: "700", color: "var(--text-main)" }}>{t.meterLabel}</span>}
              {["4/4", "3/4", "6/8", "2/4"].map((meter) => {
                const isSelected = timeSignature === meter;
                return (
                  <button
                    key={meter}
                    id={`btn-meter-${meter.replace("/", "-")}`}
                    type="button"
                    disabled={isRevoicing}
                    className="dock-tip"
                    data-tooltip={meter}
                    onClick={() => applyMeterOrBpmScale(meter, bpmScale)}
                    style={{
                      padding: "3px 7px",
                      fontSize: "0.72rem",
                      fontWeight: "700",
                      borderRadius: "6px",
                      cursor: isRevoicing ? "wait" : "pointer",
                      border: isSelected ? "1px solid var(--accent-secondary)" : "1px solid var(--border-subtle)",
                      background: isSelected ? "var(--accent-secondary-soft)" : "var(--bg-surface)",
                      color: isSelected ? "var(--accent-secondary)" : "var(--text-muted)",
                    }}
                  >
                    {meter}
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "3px" }}>
              {dockDetailed && <span style={{ fontSize: "0.74rem", fontWeight: "700", color: "var(--text-main)" }}>{t.tempoScaleLabel}</span>}
              {[
                { scale: 0.5, short: "×0.5" },
                { scale: 1, short: "×1" },
                { scale: 2, short: "×2" },
              ].map(({ scale, short }) => {
                const isSelected = Math.abs(bpmScale - scale) < 0.01;
                return (
                  <button
                    key={scale}
                    id={`btn-bpm-scale-${scale}`}
                    type="button"
                    disabled={isRevoicing}
                    className="dock-tip"
                    data-tooltip={short}
                    onClick={() => applyMeterOrBpmScale(timeSignature, scale)}
                    style={{
                      padding: "3px 7px",
                      fontSize: "0.72rem",
                      fontWeight: "700",
                      borderRadius: "6px",
                      cursor: isRevoicing ? "wait" : "pointer",
                      border: isSelected ? "1px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                      background: isSelected ? "var(--accent-primary-soft)" : "var(--bg-surface)",
                      color: isSelected ? "var(--accent-primary-text)" : "var(--text-muted)",
                    }}
                  >
                    {short}
                  </button>
                );
              })}
            </div>

            {isRevoicing && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "0.74rem", color: "var(--accent-primary-text)" }}>
                <Loader2 className="spin" size={14} /> {t.recalculatingLabel}
              </span>
            )}
          </div>
        </div>

        {/* Detailed-mode Fingering Advisor Banner (Guitar only) */}
        {!isPianoMode && dockDetailed && (
          <div
            id="tuning-advisor-banner"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "10px",
              flexWrap: "wrap",
              padding: "7px 12px",
              borderRadius: "8px",
              background: effectiveTuningAnalysis.has_recommendation
                ? "var(--accent-amber-soft)"
                : "var(--accent-green-soft)",
              border: effectiveTuningAnalysis.has_recommendation
                ? "1px solid var(--accent-amber)"
                : "1px solid var(--accent-green)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "7px", fontSize: "0.78rem", color: "var(--text-main)", flex: 1 }}>
              {effectiveTuningAnalysis.has_recommendation ? (
                <Sparkles size={15} color="var(--accent-amber)" style={{ flexShrink: 0 }} />
              ) : (
                <CheckCircle2 size={15} color="var(--accent-green)" style={{ flexShrink: 0 }} />
              )}
              <div>
                <strong style={{ color: effectiveTuningAnalysis.has_recommendation ? "var(--accent-amber)" : "var(--accent-green)" }}>
                  {effectiveTuningAnalysis.has_recommendation
                    ? `${t.advisorRecommendedPrefix} ${effectiveTuningAnalysis.recommended_tuning_name}${
                        effectiveTuningAnalysis.recommended_capo > 0 ? ` + Capo ${effectiveTuningAnalysis.recommended_capo}` : ""
                      } ${t.advisorRecommendedSuffix}`
                    : `${t.advisorOptimalPrefix} (${tuningName}${capo > 0 ? ` / Capo ${capo}` : ""}) ${t.advisorOptimalSuffix}`}
                </strong>
                <span style={{ marginLeft: "6px", color: "var(--text-muted)" }}>
                  {effectiveTuningAnalysis.drop_d_recommended && tuningName !== "Drop D"
                    ? effectiveTuningAnalysis.drop_d_reason
                    : effectiveTuningAnalysis.capo_reason}
                </span>
                <span className="mono" style={{ marginLeft: "6px", fontSize: "0.72rem", color: "var(--accent-primary-text)", fontWeight: "600" }}>
                  ({t.openStringRatioLabel}: {(effectiveTuningAnalysis.open_string_ratio_current * 100).toFixed(0)}%)
                </span>
              </div>
            </div>

            {effectiveTuningAnalysis.has_recommendation && (
              <button
                id="btn-apply-recommended-voicing"
                type="button"
                disabled={isRevoicing}
                onClick={handleApplyRecommendation}
                style={{
                  padding: "4px 10px",
                  fontSize: "0.74rem",
                  fontWeight: "700",
                  borderRadius: "6px",
                  border: "1px solid var(--accent-amber)",
                  background: "var(--bg-surface)",
                  color: "var(--accent-amber)",
                  cursor: isRevoicing ? "wait" : "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {t.applyRecommendedBtn}
              </button>
            )}
          </div>
        )}

        {/* Row 3 (Contextual): Slim Pinned Anchor Summary Only */}
        {pinnedAnchors.length > 0 && (
          <div
            id="dock-note-inspector"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              flexWrap: "wrap",
              gap: "8px",
              paddingTop: "6px",
              borderTop: "1px solid var(--border-subtle)",
            }}
          >
            <span
              id="badge-pinned-count"
              style={{
                fontSize: "0.73rem",
                background: "var(--accent-amber-soft)",
                color: "var(--accent-amber)",
                padding: "2px 8px",
                borderRadius: "10px",
                border: "1px solid var(--accent-amber)",
                fontWeight: "700",
              }}
            >
              {t.pinnedCountPrefix} {pinnedAnchors.length} {t.pinnedUnit}
            </span>
            <button
              id="btn-clear-fingering-anchors"
              type="button"
              disabled={isRevoicing}
              onClick={handleClearAllPins}
              style={{
                padding: "3px 8px",
                fontSize: "0.72rem",
                fontWeight: "600",
                background: "var(--bg-surface)",
                color: "var(--text-main)",
                border: "1px solid var(--border-subtle)",
                borderRadius: "6px",
                cursor: isRevoicing ? "wait" : "pointer",
              }}
            >
              {t.clearPinsBtn}
            </button>
          </div>
        )}
      </div>

      {/* ===============================================================
          5. DRAGGABLE 2-MODE FLOATING NOTE EDITOR WINDOW
             (Mode 1: Same-Pitch Enharmonic Fingering / Mode 2: Pitch Correction)
         =============================================================== */}
      {hasScore && activeNote && (() => {
        const pinMatchIdx = findMatchingPinIndex(pinnedAnchors, activeNote);
        const isPinnedHere =
          pinMatchIdx >= 0 &&
          pinnedAnchors[pinMatchIdx].string_index === activeNote.string_index &&
          pinnedAnchors[pinMatchIdx].fret === activeNote.fret;
        const activeBeatKey = Math.round(activeNote.beat_position * 100) / 100;
        const chordPeers = notes
          .map((n, i) => ({ note: n, idx: i }))
          .filter(
            ({ note: n }) =>
              n.measure_index === activeNote.measure_index &&
              Math.round(n.beat_position * 100) / 100 === activeBeatKey
          )
          .sort((a, b) => a.note.string_index - b.note.string_index);
        const chordArpDir = chordPeers.find(
          ({ note: n }) => n.stroke_direction === "arpeggio_up" || n.stroke_direction === "arpeggio_down"
        )?.note.stroke_direction;
        const pitchLabel = midiToPitchName(activeNote.pitch_midi);
        const enharmonicOptions = !isPianoMode
          ? getSamePitchFingeringOptions(activeNote.pitch_midi, stringMidi1to6, 24)
          : [];

        return (
          <div
            id="note-editor-popover"
            className="no-print"
            onClick={(e) => e.stopPropagation()}
            style={{
              position: "fixed",
              left: `${popoverPos.x}px`,
              top: `${popoverPos.y}px`,
              width: "368px",
              maxWidth: "calc(100vw - 24px)",
              zIndex: 115,
              background: "var(--bg-surface)",
              border: "2px solid var(--accent-primary)",
              borderRadius: "14px",
              boxShadow: "0 14px 36px rgba(15, 23, 42, 0.28)",
              overflow: "hidden",
            }}
          >
            {/* Draggable Header Bar */}
            <div
              id="note-editor-drag-handle"
              onPointerDown={(e) => {
                if ((e.target as HTMLElement)?.closest("button")) return;
                e.preventDefault();
                setIsPopoverUserMoved(true);
                popoverDragRef.current = {
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  startX: popoverPos.x,
                  startY: popoverPos.y,
                };
              }}
              title={t.dragWindowTitle}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
                padding: "8px 12px",
                background: "var(--bg-subtle)",
                borderBottom: "1px solid var(--border-subtle)",
                cursor: "grab",
                userSelect: "none",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", minWidth: 0 }}>
                <span aria-hidden="true" style={{ fontSize: "0.9rem", color: "var(--text-dim)", letterSpacing: "-1px" }}>
                  ⋮⋮
                </span>
                <span
                  style={{
                    fontSize: "0.72rem",
                    background: "var(--accent-primary-soft)",
                    color: "var(--accent-primary-text)",
                    padding: "2px 7px",
                    borderRadius: "10px",
                    fontWeight: "700",
                  }}
                >
                  M{activeNote.measure_index + 1}
                </span>
                <span id="badge-selected-note-pos" style={{ fontSize: "0.78rem", color: "var(--text-main)", fontWeight: "700" }}>
                  {isPianoMode ? (
                    <>
                      Pitch: <strong style={{ color: "var(--accent-primary-text)" }}>{pitchLabel}</strong>
                    </>
                  ) : (
                    <>
                      String <strong style={{ color: "var(--accent-primary-text)" }}>{activeNote.string_index}</strong>, Fret{" "}
                      <strong style={{ color: "var(--accent-primary-text)" }}>{activeNote.fret}</strong> ({pitchLabel})
                    </>
                  )}
                </span>
                <span
                  id="badge-selected-voice"
                  data-voice={isPianoMode ? (activeNote.staff ?? activeNote.voice ?? 1) : (activeNote.voice ?? 1)}
                  style={{
                    fontSize: "0.7rem",
                    background:
                      (isPianoMode ? (activeNote.staff ?? activeNote.voice ?? 1) : (activeNote.voice ?? 1)) === 2
                        ? "var(--accent-secondary-soft)"
                        : "var(--accent-green-soft)",
                    color:
                      (isPianoMode ? (activeNote.staff ?? activeNote.voice ?? 1) : (activeNote.voice ?? 1)) === 2
                        ? "var(--accent-secondary)"
                        : "var(--accent-green)",
                    padding: "2px 6px",
                    borderRadius: "8px",
                    fontWeight: "700",
                  }}
                >
                  {isPianoMode
                    ? (activeNote.staff ?? activeNote.voice ?? 1) === 2
                      ? t.pianoLeftHand
                      : t.pianoRightHand
                    : `${t.voiceLabel} ${(activeNote.voice ?? 1) === 2 ? `2 (${t.voiceAccompHint})` : `1 (${t.voiceMelodyHint})`}`}
                </span>
                {!isPianoMode && isPinnedHere && (
                  <span
                    id="badge-pinned-anchor"
                    style={{
                      fontSize: "0.68rem",
                      background: "var(--accent-amber-soft)",
                      color: "var(--accent-amber)",
                      padding: "2px 6px",
                      borderRadius: "8px",
                      border: "1px solid var(--accent-amber)",
                      fontWeight: "700",
                    }}
                  >
                    {t.pinnedHereBadge}
                  </span>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                {isPopoverUserMoved && (
                  <button
                    id="btn-reset-popover-pos"
                    type="button"
                    onClick={() => {
                      setIsPopoverUserMoved(false);
                      setPopoverPos(
                        clampFloatingPanelPosition(
                          window.innerWidth - 392,
                          120,
                          368,
                          330,
                          window.innerWidth,
                          window.innerHeight,
                          120
                        )
                      );
                    }}
                    title={t.resetPosBtn}
                    style={{
                      padding: "2px 6px",
                      fontSize: "0.68rem",
                      background: "transparent",
                      border: "1px solid var(--border-subtle)",
                      borderRadius: "5px",
                      color: "var(--text-muted)",
                      cursor: "pointer",
                    }}
                  >
                    {t.resetPosBtn}
                  </button>
                )}
                <button
                  id="btn-close-note-editor"
                  type="button"
                  title="Esc"
                  onClick={() => setSelectedNoteIndex(null)}
                  style={{
                    padding: "3px 5px",
                    background: "transparent",
                    border: "none",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                  }}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: "10px" }}>
              {/* Stacked Chord Peer Selector & Manual Arpeggio Toggle */}
              {!isPianoMode && chordPeers.length >= 2 && (
                <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "5px" }}>
                  <span style={{ fontSize: "0.7rem", color: "var(--text-dim)", fontWeight: "700" }}>{t.chordPeersLabel}</span>
                  {chordPeers.map(({ note: peer, idx: peerIdx }) => {
                    const isSel = peerIdx === selectedNoteIndex;
                    return (
                      <button
                        key={`peer-${peerIdx}`}
                        type="button"
                        onClick={() => {
                          setSelectedNoteIndex(peerIdx);
                          playGuitarNote(peer.pitch_midi, 0, 0.5);
                        }}
                        style={{
                          padding: "2px 7px",
                          fontSize: "0.7rem",
                          fontWeight: isSel ? "700" : "600",
                          borderRadius: "6px",
                          border: isSel ? "1px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                          background: isSel ? "var(--accent-primary-soft)" : "var(--bg-subtle)",
                          color: isSel ? "var(--accent-primary-text)" : "var(--text-main)",
                          cursor: "pointer",
                        }}
                      >
                        {peer.string_index}{t.stringUnit} {peer.fret}F
                      </button>
                    );
                  })}
                  <button
                    id="btn-toggle-arpeggio"
                    type="button"
                    data-arpeggio-dir={chordArpDir || "off"}
                    title={t.arpeggioToggleTitle}
                    onClick={handleToggleArpeggio}
                    style={{
                      marginLeft: "auto",
                      padding: "2px 8px",
                      fontSize: "0.71rem",
                      fontWeight: "700",
                      background: chordArpDir ? "var(--accent-amber-soft)" : "var(--bg-surface)",
                      color: chordArpDir ? "var(--accent-amber)" : "var(--text-main)",
                      border: chordArpDir ? "1px solid var(--accent-amber)" : "1px solid var(--border-subtle)",
                      borderRadius: "6px",
                      cursor: "pointer",
                    }}
                  >
                    {chordArpDir === "arpeggio_up"
                      ? `${t.arpeggioPrefix} ↑`
                      : chordArpDir === "arpeggio_down"
                      ? `${t.arpeggioPrefix} ↓`
                      : `${t.arpeggioPrefix} OFF`}
                  </button>
                </div>
              )}

              {!isPianoMode ? (
                <>
                  {/* 2-Mode Switcher Tabs */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: "4px",
                      padding: "3px",
                      background: "var(--bg-subtle)",
                      borderRadius: "9px",
                      border: "1px solid var(--border-subtle)",
                    }}
                  >
                    <button
                      id="tab-edit-fingering"
                      type="button"
                      onClick={() => setNoteEditMode("fingering")}
                      style={{
                        padding: "6px 8px",
                        fontSize: "0.74rem",
                        fontWeight: "700",
                        borderRadius: "7px",
                        border: "none",
                        cursor: "pointer",
                        background: noteEditMode === "fingering" ? "var(--bg-surface)" : "transparent",
                        color: noteEditMode === "fingering" ? "var(--accent-primary-text)" : "var(--text-muted)",
                        boxShadow: noteEditMode === "fingering" ? "0 1px 4px rgba(0,0,0,0.08)" : "none",
                      }}
                    >
                      {t.tabFingeringMode}
                    </button>
                    <button
                      id="tab-edit-pitch"
                      type="button"
                      onClick={() => setNoteEditMode("pitch")}
                      style={{
                        padding: "6px 8px",
                        fontSize: "0.74rem",
                        fontWeight: "700",
                        borderRadius: "7px",
                        border: "none",
                        cursor: "pointer",
                        background: noteEditMode === "pitch" ? "var(--bg-surface)" : "transparent",
                        color: noteEditMode === "pitch" ? "var(--accent-primary-text)" : "var(--text-muted)",
                        boxShadow: noteEditMode === "pitch" ? "0 1px 4px rgba(0,0,0,0.08)" : "none",
                      }}
                    >
                      {t.tabPitchMode}
                    </button>
                  </div>

                  {noteEditMode === "fingering" ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <p style={{ margin: 0, fontSize: "0.73rem", color: "var(--text-muted)", lineHeight: 1.45 }}>
                        {t.fingeringHelpPrefix}<strong style={{ color: "var(--text-main)" }}>{pitchLabel}</strong>{t.fingeringHelpSuffix}
                      </p>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "5px" }}>
                        {enharmonicOptions.map((opt) => {
                          const isCurrent = opt.stringIndex === activeNote.string_index;
                          return (
                            <button
                              key={`enharmonic-str-${opt.stringIndex}`}
                              type="button"
                              data-string-btn={opt.stringIndex}
                              disabled={!opt.playable}
                              onClick={() => handleStringChange(opt.stringIndex)}
                              title={
                                opt.playable
                                  ? formatI18nTemplate(t.noteTitlePlayable, {
                                      pitch: pitchLabel,
                                      str: opt.stringIndex,
                                      unit: t.stringUnit,
                                      fret: opt.fret,
                                    })
                                  : formatI18nTemplate(t.noteTitleUnavailable, {
                                      str: opt.stringIndex,
                                      unit: t.stringUnit,
                                    })
                              }
                              style={{
                                padding: "6px 5px",
                                fontSize: "0.72rem",
                                fontWeight: isCurrent ? "700" : "600",
                                borderRadius: "7px",
                                border: isCurrent ? "1.5px solid var(--accent-primary)" : "1px solid var(--border-subtle)",
                                background: isCurrent
                                  ? "var(--accent-primary-soft)"
                                  : opt.playable
                                  ? "var(--bg-subtle)"
                                  : "transparent",
                                color: isCurrent
                                  ? "var(--accent-primary-text)"
                                  : opt.playable
                                  ? "var(--text-main)"
                                  : "var(--text-dim)",
                                cursor: opt.playable ? "pointer" : "not-allowed",
                                opacity: opt.playable ? 1 : 0.42,
                              }}
                            >
                              {opt.stringIndex}{t.stringUnit}{opt.playable ? ` ${opt.fret}F` : " —"}
                              {opt.isOpen ? ` ${t.openStringTag}` : ""}
                            </button>
                          );
                        })}
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap", paddingTop: "2px" }}>
                        <button
                          id="btn-pin-fingering-anchor"
                          type="button"
                          disabled={isRevoicing}
                          onClick={handleTogglePinAnchor}
                          style={{
                            flex: "1 1 auto",
                            padding: "6px 10px",
                            fontSize: "0.74rem",
                            fontWeight: "700",
                            background: isPinnedHere ? "var(--accent-amber-soft)" : "var(--accent-primary-soft)",
                            color: isPinnedHere ? "var(--accent-amber)" : "var(--accent-primary-text)",
                            border: isPinnedHere ? "1px solid var(--accent-amber)" : "1px solid var(--accent-primary)",
                            borderRadius: "7px",
                            cursor: isRevoicing ? "wait" : "pointer",
                          }}
                        >
                          {isPinnedHere ? t.unpinHereBtn : t.pinHereBtn}
                        </button>
                        <button
                          id="btn-toggle-voice"
                          type="button"
                          onClick={handleToggleVoice}
                          title={t.voiceToggleTitle}
                          style={{
                            padding: "6px 10px",
                            fontSize: "0.74rem",
                            fontWeight: "700",
                            background: "var(--accent-secondary-soft)",
                            color: "var(--accent-secondary)",
                            border: "1px solid var(--accent-secondary)",
                            borderRadius: "7px",
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                          }}
                        >
                          <Layers size={13} /> {t.voiceToggleBtn}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                      <p style={{ margin: 0, fontSize: "0.73rem", color: "var(--text-muted)", lineHeight: 1.45 }}>
                        {t.pitchHelp}
                      </p>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "4px" }}>
                        <button
                          id="btn-octave-down"
                          type="button"
                          className="btn-secondary"
                          onClick={() => handlePitchDelta(-12)}
                          title={t.octaveDownTitle}
                          style={{ padding: "5px 7px", fontSize: "0.72rem", fontWeight: "700" }}
                        >
                          -1 oct
                        </button>
                        <button
                          id="btn-fret-down"
                          type="button"
                          className="btn-secondary"
                          onClick={() => handleFretChange(-1)}
                          title={t.semitoneDownTitle}
                          style={{ padding: "5px 8px", fontSize: "0.74rem", fontWeight: "700", display: "inline-flex", alignItems: "center", gap: "2px" }}
                        >
                          <ArrowDown size={12} /> -1
                        </button>
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            padding: "3px 7px",
                            borderRadius: "7px",
                            border: "1px solid var(--border-subtle)",
                            background: "var(--bg-subtle)",
                          }}
                        >
                          <strong className="mono" style={{ fontSize: "0.84rem", color: "var(--accent-primary-text)" }}>
                            {pitchLabel}
                          </strong>
                          <input
                            id="input-direct-fret"
                            type="number"
                            min={0}
                            max={24}
                            value={directFretInput}
                            onChange={(e) => setDirectFretInput(e.target.value)}
                            onBlur={() => {
                              const parsed = parseInt(directFretInput, 10);
                              if (Number.isFinite(parsed) && parsed !== activeNote.fret) {
                                handleDirectFretSubmit(parsed);
                              } else {
                                setDirectFretInput(String(activeNote.fret));
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                const parsed = parseInt(directFretInput, 10);
                                if (Number.isFinite(parsed)) {
                                  handleDirectFretSubmit(parsed);
                                }
                              }
                            }}
                            aria-label={t.fretInputAriaLabel}
                            style={{
                              width: "42px",
                              fontSize: "0.78rem",
                              fontWeight: "700",
                              textAlign: "center",
                              border: "1px solid var(--border-subtle)",
                              borderRadius: "5px",
                              background: "var(--bg-surface)",
                              color: "var(--text-main)",
                              padding: "2px 3px",
                            }}
                          />
                          <span style={{ fontSize: "0.72rem", color: "var(--text-dim)" }}>F</span>
                        </div>
                        <button
                          id="btn-fret-up"
                          type="button"
                          className="btn-secondary"
                          onClick={() => handleFretChange(1)}
                          title={t.semitoneUpTitle}
                          style={{ padding: "5px 8px", fontSize: "0.74rem", fontWeight: "700", display: "inline-flex", alignItems: "center", gap: "2px" }}
                        >
                          <ArrowUp size={12} /> +1
                        </button>
                        <button
                          id="btn-octave-up"
                          type="button"
                          className="btn-secondary"
                          onClick={() => handlePitchDelta(12)}
                          title={t.octaveUpTitle}
                          style={{ padding: "5px 7px", fontSize: "0.72rem", fontWeight: "700" }}
                        >
                          +1 oct
                        </button>
                      </div>

                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <button
                          id="btn-delete-note"
                          type="button"
                          onClick={handleDeleteNote}
                          style={{
                            padding: "5px 10px",
                            fontSize: "0.73rem",
                            fontWeight: "700",
                            background: "var(--accent-red-soft)",
                            color: "var(--accent-red)",
                            border: "1px solid var(--accent-red)",
                            borderRadius: "7px",
                            cursor: "pointer",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "4px",
                          }}
                        >
                          <Trash2 size={13} /> {t.deleteNoteBtn}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                  <span style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                    {t.pianoSelectedPrefix} <strong>{pitchLabel}</strong>
                  </span>
                  <button
                    id="btn-delete-note"
                    type="button"
                    onClick={handleDeleteNote}
                    style={{
                      padding: "5px 10px",
                      fontSize: "0.73rem",
                      fontWeight: "700",
                      background: "var(--accent-red-soft)",
                      color: "var(--accent-red)",
                      border: "1px solid var(--accent-red)",
                      borderRadius: "7px",
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <Trash2 size={13} /> {t.pianoDeleteBtn}
                  </button>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      <style jsx global>{`
        .dock-tip {
          position: relative;
        }
        .dock-tip[data-tooltip]:hover::after {
          content: attr(data-tooltip);
          position: absolute;
          bottom: calc(100% + 7px);
          left: 50%;
          transform: translateX(-50%);
          background: #111827;
          color: #f9fafb;
          font-size: 0.72rem;
          font-weight: 600;
          line-height: 1.25;
          padding: 4px 8px;
          border-radius: 6px;
          white-space: nowrap;
          pointer-events: none;
          z-index: 200;
          box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
        }
        .score-sheet-viewport svg {
          cursor: pointer !important;
        }
        .score-sheet-viewport svg path,
        .score-sheet-viewport svg use,
        .score-sheet-viewport svg g {
          cursor: pointer !important;
          transition: opacity 0.12s ease;
        }
        .score-sheet-viewport svg path:hover,
        .score-sheet-viewport svg use:hover {
          opacity: 0.72 !important;
        }
      `}</style>
    </div>
  );
}
