"use client";

import React, { useEffect, useRef, useState } from "react";
import { Play, Pause, Volume2, Repeat, Disc3 } from "lucide-react";
import { Locale, TRANSLATIONS } from "../lib/i18n";

interface WaveSurferLike {
  on(event: "ready", cb: () => void): void;
  on(event: "timeupdate", cb: (currentSec: number) => void): void;
  on(event: "play" | "pause" | "finish", cb: () => void): void;
  setOptions?(options: { waveColor?: string; progressColor?: string; cursorColor?: string }): void;
  load(url: string): void;
  getDuration(): number;
  play(): void;
  pause(): void;
  playPause(): void;
  setTime(time: number): void;
  setVolume(val: number): void;
  destroy(): void;
}

interface WaveformViewerProps {
  audioUrl?: string | null;
  onTimeUpdate?: (currentTimeSec: number) => void;
  onReady?: (durationSec: number) => void;
  onPlayStateChange?: (isPlaying: boolean) => void;
  pauseSignal?: number;
  locale?: Locale;
}

function readThemeWaveColors(): { waveColor: string; progressColor: string; cursorColor: string } {
  if (typeof window === "undefined") {
    return { waveColor: "rgba(31, 92, 122, 0.36)", progressColor: "#1f5c7a", cursorColor: "#18212b" };
  }
  const styles = getComputedStyle(document.documentElement);
  return {
    waveColor: styles.getPropertyValue("--wave-color").trim() || "rgba(31, 92, 122, 0.36)",
    progressColor: styles.getPropertyValue("--wave-progress").trim() || "#1f5c7a",
    cursorColor: styles.getPropertyValue("--wave-cursor").trim() || "#18212b",
  };
}

export default function WaveformViewer({
  audioUrl,
  onTimeUpdate,
  onReady,
  onPlayStateChange,
  pauseSignal,
  locale = "ja",
}: WaveformViewerProps) {
  const t = TRANSLATIONS[locale].waveform;
  const containerRef = useRef<HTMLDivElement>(null);
  const wavesurferRef = useRef<WaveSurferLike | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState("0:00");
  const [duration, setDuration] = useState("0:00");
  const [volume, setVolume] = useState(0.8);
  const [isLooping, setIsLooping] = useState(false);
  const isLoopingRef = useRef(isLooping);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  const onReadyRef = useRef(onReady);
  const onPlayStateChangeRef = useRef(onPlayStateChange);

  useEffect(() => {
    isLoopingRef.current = isLooping;
  }, [isLooping]);

  useEffect(() => {
    onTimeUpdateRef.current = onTimeUpdate;
    onReadyRef.current = onReady;
    onPlayStateChangeRef.current = onPlayStateChange;
  }, [onTimeUpdate, onReady, onPlayStateChange]);

  useEffect(() => {
    if (!pauseSignal || !wavesurferRef.current) return;
    try {
      wavesurferRef.current.pause();
    } catch {
      /* ignore pause race */
    }
  }, [pauseSignal]);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  useEffect(() => {
    if (!audioUrl) return;
    let ws: WaveSurferLike | null = null;
    let isCancelled = false;

    async function initWaveSurfer() {
      if (!containerRef.current || !audioUrl) return;

      try {
        const WaveSurfer = (await import("wavesurfer.js")).default;
        if (isCancelled || !containerRef.current) return;

        const colors = readThemeWaveColors();
        const created = WaveSurfer.create({
          container: containerRef.current,
          backend: "WebAudio",
          waveColor: colors.waveColor,
          progressColor: colors.progressColor,
          cursorColor: colors.cursorColor,
          cursorWidth: 2,
          height: 80,
          barWidth: 3,
          barGap: 2,
          barRadius: 2,
          normalize: true,
        }) as unknown as WaveSurferLike;
        ws = created;

        wavesurferRef.current = created;

        created.on("ready", () => {
          const dur = created.getDuration();
          setDuration(formatTime(dur));
          onReadyRef.current?.(dur);
        });

        created.on("timeupdate", (currentSec: number) => {
          setCurrentTime(formatTime(currentSec));
          onTimeUpdateRef.current?.(currentSec);
        });

        created.on("play", () => {
          setIsPlaying(true);
          onPlayStateChangeRef.current?.(true);
        });
        created.on("pause", () => {
          setIsPlaying(false);
          onPlayStateChangeRef.current?.(false);
        });
        created.on("finish", () => {
          if (isLoopingRef.current) {
            created.play();
          } else {
            setIsPlaying(false);
            onPlayStateChangeRef.current?.(false);
          }
        });

        created.load(audioUrl);
      } catch (err) {
        console.error("WaveSurfer Init Error:", err);
      }
    }

    initWaveSurfer();

    // Update WaveSurfer palette automatically when user toggles Light/Dark mode
    const observer = new MutationObserver(() => {
      if (ws?.setOptions) {
        try {
          ws.setOptions(readThemeWaveColors());
        } catch {
          /* ignore */
        }
      }
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    return () => {
      isCancelled = true;
      observer.disconnect();
      if (ws) {
        try {
          ws.destroy();
        } catch {
          // ignore cleanup error
        }
      }
      if (wavesurferRef.current === ws) {
        wavesurferRef.current = null;
      }
    };
  }, [audioUrl]);

  if (!audioUrl) {
    return null;
  }

  const handlePlayPause = () => {
    if (wavesurferRef.current) {
      wavesurferRef.current.playPause();
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (wavesurferRef.current) {
      wavesurferRef.current.setVolume(val);
    }
  };

  return (
    <div className="glass-card" style={{ padding: "18px 20px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <Disc3 size={18} color="var(--accent-secondary)" />
          <h3 style={{ fontSize: "1.02rem", fontWeight: "600", color: "var(--text-main)" }}>
            {t.title}
          </h3>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <span className="mono" style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}>
            {currentTime} / {duration}
          </span>
          <button
            className="btn-secondary"
            onClick={() => setIsLooping(!isLooping)}
            title={t.toggleLoopTitle}
            style={{
              padding: "6px 10px",
              background: isLooping ? "var(--accent-primary-soft)" : "var(--bg-subtle)",
              borderColor: isLooping ? "var(--accent-primary)" : "var(--border-subtle)",
              color: isLooping ? "var(--accent-primary)" : "var(--text-muted)",
            }}
          >
            <Repeat size={14} />
          </button>
        </div>
      </div>

      {/* Waveform Viewport */}
      <div className="audio-viewport" style={{ padding: "10px 14px", marginBottom: "12px" }}>
        <div ref={containerRef} />
      </div>

      {/* Playback Controls */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <button
          id="btn-play-real-audio"
          type="button"
          className="btn-primary"
          data-playing={isPlaying ? "true" : "false"}
          onClick={handlePlayPause}
          style={{ padding: "8px 16px", fontSize: "0.85rem", display: "inline-flex", alignItems: "center", gap: "6px" }}
        >
          {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          <span>{isPlaying ? t.pauseRealAudio : t.playRealAudio}</span>
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <Volume2 size={16} color="var(--text-dim)" />
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={volume}
            onChange={handleVolumeChange}
            aria-label={t.volumeAriaLabel}
            style={{ width: "90px", accentColor: "var(--accent-primary)", cursor: "pointer" }}
          />
        </div>
      </div>
    </div>
  );
}
