import type { NoteEvent, PinnedNoteAnchor, RepeatSummary } from "./types";

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLAT_TO_SHARP: Record<string, string> = {
  DB: "C#",
  EB: "D#",
  GB: "F#",
  AB: "G#",
  BB: "A#",
};

export const TUNING_PRESET_MAP: Record<string, string[]> = {
  Standard: ["E2", "A2", "D3", "G3", "B3", "E4"],
  "Drop D": ["D2", "A2", "D3", "G3", "B3", "E4"],
  DADGAD: ["D2", "A2", "D3", "G3", "A3", "D4"],
  "Open G": ["D2", "G2", "D3", "G3", "B3", "D4"],
  "Open D": ["D2", "A2", "D3", "F#3", "A3", "D4"],
  "Half-Step Down (Eb)": ["D#2", "G#2", "C#3", "F#3", "A#3", "D#4"],
};

export function resolveArtifactUrl(url: string | undefined, baseUrl: string): string | undefined {
  if (!url) return undefined;
  if (url.startsWith("/api/") && baseUrl) {
    return `${baseUrl}${url}`;
  }
  return url;
}

export function isDropDTuning(tuning6to1: string[]): boolean {
  return (
    Array.isArray(tuning6to1) &&
    tuning6to1.length === 6 &&
    tuning6to1.map((t) => t.toUpperCase()).join(",") === "D2,A2,D3,G3,B3,E4"
  );
}

export function noteNameToMidi(noteName: string): number {
  const clean = noteName.trim().toUpperCase();
  const match = clean.match(/^([A-G][#B]?)(-?\d+)$/);
  if (!match) return 40;
  const canonical = FLAT_TO_SHARP[match[1]] ?? match[1];
  const idx = NOTE_NAMES.indexOf(canonical);
  const octave = parseInt(match[2], 10);
  return (octave + 1) * 12 + (idx >= 0 ? idx : 0);
}

export function midiToPitchName(midi: number): string {
  const safeMidi = Math.max(0, Math.round(midi));
  const note = NOTE_NAMES[safeMidi % 12];
  const octave = Math.floor(safeMidi / 12) - 1;
  return `${note}${octave}`;
}

export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function formatTimeMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

export function bestDurToken(
  durBeats: number,
  isTripletHint?: boolean
): { tok: string; isTriplet: boolean; beats: number } {
  if (isTripletHint || (durBeats >= 0.27 && durBeats <= 0.40)) {
    return { tok: "8", isTriplet: true, beats: 1.0 / 3.0 };
  }
  if (durBeats >= 3.5) return { tok: "1", isTriplet: false, beats: 4.0 };
  if (durBeats >= 1.75) return { tok: "2", isTriplet: false, beats: 2.0 };
  if (durBeats >= 0.75) return { tok: "4", isTriplet: false, beats: 1.0 };
  if (durBeats >= 0.40) return { tok: "8", isTriplet: false, beats: 0.5 };
  return { tok: "16", isTriplet: false, beats: 0.25 };
}

/**
 * Notation-oriented duration selector supporting dotted values (`:2{d}`, `:4{d}`, `:8{d}`)
 * while suppressing isolated triplet subdivisions unless `allowTriplet` is true.
 */
export function bestNotationDur(
  durBeats: number,
  allowTriplet: boolean = false
): { tok: string; isTriplet: boolean; isDotted: boolean; beats: number } {
  if (allowTriplet && durBeats >= 0.27 && durBeats <= 0.40) {
    return { tok: "8", isTriplet: true, isDotted: false, beats: 1.0 / 3.0 };
  }
  if (durBeats >= 3.5) return { tok: "1", isTriplet: false, isDotted: false, beats: 4.0 };
  if (durBeats >= 2.6) return { tok: "2", isTriplet: false, isDotted: true, beats: 3.0 };
  if (durBeats >= 1.75) return { tok: "2", isTriplet: false, isDotted: false, beats: 2.0 };
  if (durBeats >= 1.25) return { tok: "4", isTriplet: false, isDotted: true, beats: 1.5 };
  if (durBeats >= 0.78) return { tok: "4", isTriplet: false, isDotted: false, beats: 1.0 };
  if (durBeats >= 0.62) return { tok: "8", isTriplet: false, isDotted: true, beats: 0.75 };
  if (durBeats >= 0.36) return { tok: "8", isTriplet: false, isDotted: false, beats: 0.5 };
  return { tok: "16", isTriplet: false, isDotted: false, beats: 0.25 };
}

export function formatEmptyMeasureRest(num: number, den: number): string {
  const beatsPerMeasure = num * (4 / den);
  if (num === 6 && den === 8) return ":2 r{d}";
  if (num === 3 && den === 4) return ":2 r :4 r";
  if (Math.abs(beatsPerMeasure - 2.0) < 1e-3) return ":2 r";
  return ":1 r";
}

function splitCrossBarlineNotes(notes: NoteEvent[], beatsPerMeasure: number): NoteEvent[] {
  const expanded: NoteEvent[] = [];
  for (const n of notes) {
    let curM = n.measure_index;
    let curB = n.beat_position;
    let rem = Math.max(0.125, n.duration_beats ?? 0.5);
    const incomingTieStop = Boolean(n.tie_stop);
    const explicitTieStart = Boolean(n.tie_start);
    let firstSeg = true;

    while (rem > 1e-3) {
      const avail = Math.round((beatsPerMeasure - curB) * 10000) / 10000;
      if (avail <= 0.04) {
        curM += 1;
        curB = 0.0;
        continue;
      }
      const willContinue = rem - avail > 0.04;
      const segDur = willContinue ? avail : Math.min(rem, avail);
      expanded.push({
        ...n,
        measure_index: curM,
        beat_position: Math.round(curB * 10000) / 10000,
        duration_beats: Math.round(segDur * 10000) / 10000,
        tie_start: willContinue || (!willContinue && firstSeg && explicitTieStart),
        tie_stop: firstSeg ? incomingTieStop : true,
      });
      rem = willContinue ? rem - segDur : 0;
      curM += 1;
      curB = 0.0;
      firstSeg = false;
    }
  }
  return expanded;
}

export interface ScoreCredits {
  composer?: string;
  arranger?: string;
}

function sanitizeAlphaTexValue(value?: string | null): string {
  return String(value ?? "").replace(/"/g, "").replace(/[\r\n]+/g, " ").trim();
}

/**
 * Updates or strips `\title`, `\music` (composer), and `\artist` (arranger/performer) directives in AlphaTex.
 */
export function applyAlphaTexMetadata(
  tex: string,
  meta: { title?: string; composer?: string; arranger?: string }
): string {
  let updated = String(tex || "");
  const upsertOrRemove = (directive: string, value: string | undefined, removeIfBlank: boolean) => {
    const clean = sanitizeAlphaTexValue(value);
    const lineRegex = new RegExp(`^\\\\${directive}\\s+"[^"]*"\\r?\\n?`, "gm");
    updated = updated.replace(lineRegex, "");
    if (clean || !removeIfBlank) {
      const insertLine = `\\${directive} "${clean}"\n`;
      if (directive !== "title" && /^\\title\s+"[^"]*"\r?\n/m.test(updated)) {
        updated = updated.replace(/^(?:\\title\s+"[^"]*"\r?\n)/m, `$&${insertLine}`);
      } else {
        updated = insertLine + updated.replace(/^\n+/, "");
      }
    }
  };

  if (meta.title !== undefined) {
    upsertOrRemove("title", meta.title, false);
  }
  if (meta.composer !== undefined) {
    upsertOrRemove("music", meta.composer, true);
  }
  if (meta.arranger !== undefined) {
    upsertOrRemove("artist", meta.arranger, true);
  }
  return updated;
}

/**
 * Duration-aware, tuning/capo/repeat/2-voice/tie/harmonic-aware AlphaTex generator for interactive note edits.
 */
export function generateAlphaTex(
  notes: NoteEvent[],
  title: string,
  bpm: number,
  timeSignature: string = "4/4",
  tuning6to1: string[] = TUNING_PRESET_MAP.Standard,
  capo: number = 0,
  foldRepeats: boolean = true,
  repeatSummary?: RepeatSummary | null,
  credits?: ScoreCredits
): string {
  const [numStr, denStr] = (timeSignature || "4/4").split("/");
  const num = parseInt(numStr || "4", 10) || 4;
  const den = parseInt(denStr || "4", 10) || 4;
  const beatsPerMeasure = quarterBeatsPerMeasure(timeSignature);
  const emptyRestBar = formatEmptyMeasureRest(num, den);
  const cleanTitle = sanitizeAlphaTexValue(title) || "Transcribed Guitar Track";
  const cleanComposer = sanitizeAlphaTexValue(credits?.composer);
  const cleanArranger = sanitizeAlphaTexValue(credits?.arranger);

  const headerLines = [
    `\\title "${cleanTitle}"`,
    ...(cleanComposer ? [`\\music "${cleanComposer}"`] : []),
    ...(cleanArranger ? [`\\artist "${cleanArranger}"`] : []),
    `\\tempo ${Math.round(bpm || 84)}`,
    `\\ts ${num} ${den}`,
  ];

  const isStd = tuning6to1.join(",") === TUNING_PRESET_MAP.Standard.join(",");
  if (!isStd || capo > 0) {
    const tuning1to6 = [...tuning6to1].reverse().join(" ");
    headerLines.push(`\\tuning ${tuning1to6}`);
  }
  if (capo > 0) {
    headerLines.push(`\\capo ${capo}`);
  }
  headerLines.push(".", '\\track "Classical Guitar"');

  if (!notes || notes.length === 0) {
    return `${headerLines.join("\n")}\n:1 r |\n`;
  }

  const repeatOpenSet = new Set<number>();
  const repeatCloseMap = new Map<number, number>();
  const foldedMeasuresSet = new Set<number>();
  if (foldRepeats && repeatSummary?.blocks) {
    for (const blk of repeatSummary.blocks) {
      if (blk.is_consecutive && blk.repeat_count >= 2) {
        repeatOpenSet.add(blk.start_measure);
        repeatCloseMap.set(blk.end_measure, blk.repeat_count);
        for (let r = 1; r < blk.repeat_count; r++) {
          for (let k = 0; k < blk.length; k++) {
            foldedMeasuresSet.add(blk.start_measure + r * blk.length + k);
          }
        }
      }
    }
  }

  const expandedNotes = splitCrossBarlineNotes(notes, beatsPerMeasure);
  const hasTwoVoices = expandedNotes.some((n) => (n.voice ?? 1) === 2);

  const measureMap = new Map<number, NoteEvent[]>();
  for (const n of expandedNotes) {
    if (!measureMap.has(n.measure_index)) {
      measureMap.set(n.measure_index, []);
    }
    measureMap.get(n.measure_index)!.push(n);
  }

  const maxMeasure = Math.max(0, ...expandedNotes.map((n) => n.measure_index));

  const formatNoteTok = (cn: NoteEvent) => {
    const noteProps: string[] = [];
    if (cn.tie_stop) {
      noteProps.push("t");
    }
    if (cn.is_harmonic) {
      if (cn.harmonic_type === "artificial") {
        const diff = cn.harmonic_fret != null ? cn.harmonic_fret - cn.fret : 12;
        const semi = diff === 7 ? 19 : diff === 5 ? 24 : 12;
        noteProps.push(`ah ${semi}`);
      } else {
        noteProps.push("nh");
      }
    }
    const base = `${cn.fret}.${cn.string_index}`;
    return noteProps.length > 0 ? `${base}{${noteProps.join(" ")}}` : base;
  };

  const renderVoiceBars = (voiceNum: number, includeBarMeta: boolean): string[] => {
    const measureStrings: string[] = [];
    let lastChord = "";

    for (let m = 0; m <= maxMeasure; m++) {
      if (foldRepeats && foldedMeasuresSet.has(m)) {
        continue;
      }
      let mPrefix = "";
      if (includeBarMeta) {
        if (foldRepeats && repeatOpenSet.has(m)) {
          mPrefix += "\\ro ";
        }
        if (foldRepeats && repeatCloseMap.has(m)) {
          mPrefix += `\\rc ${repeatCloseMap.get(m)} `;
        }
      }

      const rawMNotes = measureMap.get(m) || [];
      const mNotes = hasTwoVoices
        ? rawMNotes.filter((n) => (n.voice ?? 1) === voiceNum)
        : rawMNotes;

      if (mNotes.length === 0) {
        measureStrings.push(mPrefix + emptyRestBar);
        continue;
      }

      const beatMap = new Map<number, NoteEvent[]>();
      for (const n of mNotes) {
        const beatKey = Math.round(n.beat_position * 100) / 100;
        if (!beatMap.has(beatKey)) beatMap.set(beatKey, []);
        beatMap.get(beatKey)!.push(n);
      }

      const sortedBeats = Array.from(beatMap.keys()).sort((a, b) => a - b);
      const barHasTriplets = mNotes.filter((n) => Boolean(n.is_triplet)).length >= 2;
      const tokens: string[] = [];
      let beatCursor = 0.0;
      let currentDurTok = "";
      let currentTriplet = false;

      const emitDurPrefix = (tok: string, isTriplet: boolean): string => {
        if (tok === currentDurTok && isTriplet === currentTriplet) {
          return "";
        }
        currentDurTok = tok;
        currentTriplet = isTriplet;
        return isTriplet ? `:${tok}{tu 3} ` : `:${tok} `;
      };

      const REST_TABLE: Array<{ tok: string; isDotted: boolean; beats: number }> = [
        { tok: "1", isDotted: false, beats: 4.0 },
        { tok: "2", isDotted: false, beats: 2.0 },
        { tok: "4", isDotted: false, beats: 1.0 },
        { tok: "8", isDotted: false, beats: 0.5 },
        { tok: "16", isDotted: false, beats: 0.25 },
      ];

      const appendCleanRests = (targetBeat: number) => {
        let safety = 0;
        while (targetBeat - beatCursor > 0.14 && safety < 16) {
          safety += 1;
          const rem = targetBeat - beatCursor;
          if (barHasTriplets && Math.abs(rem - 1.0 / 3.0) <= 0.05) {
            tokens.push(`${emitDurPrefix("8", true)}r`);
            beatCursor += 1.0 / 3.0;
            continue;
          }
          const chosen = REST_TABLE.find((u) => u.beats <= rem + 0.06) ?? REST_TABLE[REST_TABLE.length - 1];
          const prefix = emitDurPrefix(chosen.tok, false);
          tokens.push(chosen.isDotted ? `${prefix}r{d}` : `${prefix}r`);
          beatCursor += chosen.beats;
        }
      };

      for (let bIdx = 0; bIdx < sortedBeats.length; bIdx++) {
        const b = sortedBeats[bIdx];
        if (hasTwoVoices) {
          const gap = b - beatCursor;
          if (gap > 0.14) {
            appendCleanRests(b);
          }
        }

        const chordNotes = beatMap.get(b)!;
        const uniqueStringNotes: NoteEvent[] = [];
        const seenStrings = new Set<number>();
        for (const cn of [...chordNotes].sort((x, y) => x.string_index - y.string_index)) {
          if (!seenStrings.has(cn.string_index)) {
            seenStrings.add(cn.string_index);
            uniqueStringNotes.push(cn);
          }
        }

        const rawMinDur = Math.min(...uniqueStringNotes.map((x) => x.duration_beats ?? 0.5));
        const nextSlotBeat =
          bIdx + 1 < sortedBeats.length ? sortedBeats[bIdx + 1] : beatsPerMeasure;
        const nextSlotGap = Math.max(0.25, nextSlotBeat - b);
        const effDur =
          nextSlotGap > rawMinDur && nextSlotGap - rawMinDur <= 0.28 && nextSlotGap <= 2.0
            ? nextSlotGap
            : Math.min(rawMinDur, nextSlotGap);
        const allowTripletHere = barHasTriplets && uniqueStringNotes.some((x) => Boolean(x.is_triplet));
        const durInfo = bestNotationDur(effDur, allowTripletHere);
        const prefix = emitDurPrefix(durInfo.tok, durInfo.isTriplet);

        const chordSym = includeBarMeta
          ? uniqueStringNotes.find((x) => x.chord_symbol)?.chord_symbol
          : undefined;
        const strokeDir = uniqueStringNotes.find((x) => x.stroke_direction)?.stroke_direction;
        const props: string[] = [];
        if (durInfo.isTriplet) props.push("tu 3");
        if (durInfo.isDotted) props.push("d");
        if (includeBarMeta && chordSym && chordSym !== lastChord) {
          props.push(`ch "${chordSym.replace(/"/g, "")}"`);
          lastChord = chordSym;
        }
        if (uniqueStringNotes.length > 1) {
          if (strokeDir === "arpeggio_up") props.push("ad");
          else if (strokeDir === "arpeggio_down") props.push("au");
          else if (strokeDir === "down") props.push("bd");
          else if (strokeDir === "up") props.push("bu");
        }

        const content =
          uniqueStringNotes.length === 1
            ? formatNoteTok(uniqueStringNotes[0])
            : `(${uniqueStringNotes.map(formatNoteTok).join(" ")})`;

        tokens.push(props.length > 0 ? `${prefix}${content}{${props.join(" ")}}` : `${prefix}${content}`);
        beatCursor = Math.max(beatCursor + durInfo.beats, b + durInfo.beats);
      }

      if (hasTwoVoices && beatsPerMeasure - beatCursor > 0.14) {
        appendCleanRests(beatsPerMeasure);
      }

      measureStrings.push(mPrefix + tokens.join(" "));
    }

    return measureStrings;
  };

  if (hasTwoVoices) {
    headerLines.push("\\staff{score tabs}");
    const v1Bars = renderVoiceBars(1, true);
    const v2Bars = renderVoiceBars(2, false);
    return `${headerLines.join("\n")}\n\\voice\n${v1Bars.join(" |\n")}\n\\voice\n${v2Bars.join(" |\n")}\n`;
  }

  const v1Bars = renderVoiceBars(1, true);
  return `${headerLines.join("\n")}\n${v1Bars.join(" |\n")}\n`;
}

/**
 * Converts a time signature ("4/4", "6/8", "3/4", "2/4") into quarter-note
 * beats per measure, matching the backend's QPM (quarter-note BPM) timing model.
 */
export function quarterBeatsPerMeasure(timeSignature?: string | null): number {
  const raw = (timeSignature || "4/4").trim();
  const parts = raw.split("/");
  if (parts.length !== 2) return 4;
  const num = parseInt(parts[0], 10);
  const den = parseInt(parts[1], 10);
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) {
    return 4;
  }
  return num * (4 / den);
}

/**
 * Returns a new note array with the specified note's voice toggled between 1 and 2.
 */
export function toggleNoteVoice(notes: NoteEvent[], noteIndex: number): NoteEvent[] {
  if (!Array.isArray(notes) || noteIndex < 0 || noteIndex >= notes.length) {
    return notes;
  }
  return notes.map((n, idx) => {
    if (idx !== noteIndex) return n;
    const nextVoice = (n.voice ?? 1) === 2 ? 1 : 2;
    return { ...n, voice: nextVoice };
  });
}

export interface BeatCursorWaypoint {
  frac: number;
  x: number;
}

/**
 * Piecewise-linearly maps normalized measure progress `[0, 1]` onto exact rendered
 * notation X coordinates using AlphaTab `BeatBounds.onNotesX` waypoints.
 */
export function interpolateBeatCursorX(
  waypoints: BeatCursorWaypoint[],
  measureFraction: number,
  barStartX: number,
  barEndX: number
): number {
  const f = Math.max(0, Math.min(1, Number.isFinite(measureFraction) ? measureFraction : 0));
  const startX = Number.isFinite(barStartX) ? barStartX : 0;
  const endX = Number.isFinite(barEndX) ? Math.max(startX, barEndX) : startX;

  if (!Array.isArray(waypoints) || waypoints.length === 0) {
    return startX + f * (endX - startX);
  }

  const valid = waypoints
    .filter((w) => Number.isFinite(w.frac) && Number.isFinite(w.x))
    .map((w) => ({
      frac: Math.max(0, Math.min(1, w.frac)),
      x: Math.max(startX, Math.min(endX, w.x)),
    }))
    .sort((a, b) => a.frac - b.frac);

  if (valid.length === 0) {
    return startX + f * (endX - startX);
  }

  // Deduplicate closely spaced fractions and enforce non-decreasing X progression
  const merged: BeatCursorWaypoint[] = [];
  for (const w of valid) {
    const prev = merged[merged.length - 1];
    if (prev && Math.abs(w.frac - prev.frac) <= 1e-4) {
      prev.x = (prev.x + w.x) * 0.5;
    } else {
      merged.push({
        frac: w.frac,
        x: prev ? Math.max(prev.x, w.x) : w.x,
      });
    }
  }

  // Build anchor chain from leading edge / first beat through barEndX
  const anchors: BeatCursorWaypoint[] = [];
  if (merged[0].frac > 1e-4) {
    anchors.push({ frac: 0, x: Math.min(startX, merged[0].x) });
  }
  for (const w of merged) {
    anchors.push(w);
  }
  if (anchors[anchors.length - 1].frac < 1 - 1e-4) {
    anchors.push({ frac: 1, x: Math.max(endX, anchors[anchors.length - 1].x) });
  }

  if (f <= anchors[0].frac) {
    return anchors[0].x;
  }
  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (f <= b.frac) {
      const spanFrac = Math.max(1e-6, b.frac - a.frac);
      const t = (f - a.frac) / spanFrac;
      return a.x + t * (b.x - a.x);
    }
  }
  return anchors[anchors.length - 1].x;
}

/**
 * Shifts the visual cursor timestamp backward by Web Audio hardware output latency
 * (`[0, 120] ms` clamped) so the cursor bar aligns with audible sound rather than leading ahead.
 */
export function compensateAudioLatencyMs(
  songElapsedMs: number,
  baseLatencySec?: number,
  outputLatencySec?: number
): number {
  const safeSongMs = Number.isFinite(songElapsedMs) ? Math.max(0, songElapsedMs) : 0;
  const base = Number.isFinite(baseLatencySec) && (baseLatencySec as number) > 0 ? (baseLatencySec as number) : 0;
  const out = Number.isFinite(outputLatencySec) && (outputLatencySec as number) > 0 ? (outputLatencySec as number) : 0;
  const clampedLatencyMs = Math.min(120, (base + out) * 1000.0);
  return Math.max(0, safeSongMs - clampedLatencyMs);
}

/**
 * Cycles manual rolled-chord arpeggio notation (`undefined -> "arpeggio_up" -> "arpeggio_down" -> undefined`)
 * across all notes sharing the same `(measure_index, beat_position)` chord slice (>= 2 notes).
 */
export function toggleChordArpeggio(notes: NoteEvent[], noteIndex: number): NoteEvent[] {
  if (!Array.isArray(notes) || noteIndex < 0 || noteIndex >= notes.length) {
    return notes;
  }
  const target = notes[noteIndex];
  const targetBeat = Math.round(target.beat_position * 100) / 100;
  const chordIndices = new Set<number>();
  notes.forEach((n, idx) => {
    if (n.measure_index === target.measure_index && Math.round(n.beat_position * 100) / 100 === targetBeat) {
      chordIndices.add(idx);
    }
  });
  if (chordIndices.size < 2) {
    return notes;
  }

  let currentDir: string | undefined;
  for (const idx of Array.from(chordIndices)) {
    const dir = notes[idx].stroke_direction;
    if (dir === "arpeggio_up" || dir === "arpeggio_down") {
      currentDir = dir;
      break;
    }
  }
  const nextDir: NoteEvent["stroke_direction"] =
    currentDir === "arpeggio_up"
      ? "arpeggio_down"
      : currentDir === "arpeggio_down"
      ? undefined
      : "arpeggio_up";

  return notes.map((n, idx) => {
    if (!chordIndices.has(idx)) return n;
    return { ...n, stroke_direction: nextDir };
  });
}

/**
 * Converts AlphaTab's 1-based bottom-to-top string index (1 = 6th low E .. 6 = 1st high E)
 * into AutoTranscribe's 1-based top-to-bottom guitar string_index (1 = 1st high E .. 6 = 6th low E).
 */
export function alphaTabStringToGuitarString(alphaTabString: number, stringCount: number = 6): number {
  const nStrings = Math.max(1, Math.floor(stringCount || 6));
  const raw = Math.round(Number.isFinite(alphaTabString) ? alphaTabString : 1);
  const converted = nStrings + 1 - raw;
  return Math.max(1, Math.min(nStrings, converted));
}

export interface AlphaTabNoteHitTarget {
  measureIndex: number;
  beatPosition: number;
  stringIndex?: number;
  fret?: number;
  pitchMidi?: number;
}

/**
 * Matches a rendered AlphaTab note hit (from BoundsLookup) to the exact index in `notes[]`.
 * Prefers exact `(measureIndex, stringIndex, fret, pitchMidi)` and closest `beatPosition`.
 */
export function matchAlphaTabNoteToIndex(notes: NoteEvent[], hit: AlphaTabNoteHitTarget): number {
  if (!Array.isArray(notes) || notes.length === 0) {
    return -1;
  }
  let bestIdx = -1;
  let bestScore = Infinity;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.measure_index !== hit.measureIndex) continue;

    const beatDiff = Math.abs((Number.isFinite(n.beat_position) ? n.beat_position : 0) - hit.beatPosition);
    let score = beatDiff * 2.5;
    if (hit.stringIndex !== undefined && n.string_index !== hit.stringIndex) {
      score += 12.0;
    }
    if (hit.fret !== undefined && n.fret !== hit.fret) {
      score += 6.0;
    }
    if (hit.pitchMidi !== undefined && n.pitch_midi !== hit.pitchMidi) {
      score += 4.0;
    }
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export interface SamePitchFingeringOption {
  stringIndex: number;
  fret: number;
  playable: boolean;
  isOpen: boolean;
}

/**
 * Computes all same-pitch `(stringIndex, fret)` enharmonic options across strings 1..N (Guitar Mode 1).
 */
export function getSamePitchFingeringOptions(
  pitchMidi: number,
  stringMidi1to6: number[],
  maxFret: number = 24
): SamePitchFingeringOption[] {
  if (!Array.isArray(stringMidi1to6) || stringMidi1to6.length === 0 || !Number.isFinite(pitchMidi)) {
    return [];
  }
  return stringMidi1to6.map((baseMidi, idx) => {
    const fret = Math.round(pitchMidi - baseMidi);
    const playable = Number.isFinite(fret) && fret >= 0 && fret <= maxFret;
    return {
      stringIndex: idx + 1,
      fret,
      playable,
      isOpen: playable && fret === 0,
    };
  });
}

/**
 * Adjusts pitch by `deltaSemitones` (e.g. +-1 semitone or +-12 octave) for Mode 2 correction.
 * Preserves `string_index` if playable in `[0, maxFret]`; otherwise selects the nearest valid string/fret
 * (preferring lower frets and minimal string jump). Leaves `notes` unchanged if out of instrument range.
 */
export function adjustNotePitchSemitones(
  notes: NoteEvent[],
  noteIndex: number,
  deltaSemitones: number,
  stringMidi1to6: number[],
  maxFret: number = 24
): NoteEvent[] {
  if (!Array.isArray(notes) || noteIndex < 0 || noteIndex >= notes.length || !Array.isArray(stringMidi1to6) || stringMidi1to6.length === 0) {
    return notes;
  }
  const target = notes[noteIndex];
  const nextPitch = Math.round(target.pitch_midi + deltaSemitones);
  const currentBase = stringMidi1to6[target.string_index - 1];

  let nextString = target.string_index;
  let nextFret = Number.isFinite(currentBase) ? nextPitch - currentBase : -1;

  if (nextFret < 0 || nextFret > maxFret) {
    const options = getSamePitchFingeringOptions(nextPitch, stringMidi1to6, maxFret).filter((o) => o.playable);
    if (options.length === 0) {
      return notes;
    }
    options.sort((a, b) => {
      const scoreA = Math.abs(a.fret - target.fret) + Math.abs(a.stringIndex - target.string_index) * 2.5;
      const scoreB = Math.abs(b.fret - target.fret) + Math.abs(b.stringIndex - target.string_index) * 2.5;
      return scoreA - scoreB;
    });
    nextString = options[0].stringIndex;
    nextFret = options[0].fret;
  }

  return notes.map((n, idx) =>
    idx === noteIndex
      ? {
          ...n,
          pitch_midi: nextPitch,
          string_index: nextString,
          fret: nextFret,
        }
      : n
  );
}

/**
 * Directly sets `fret` in `[0, maxFret]` on the note's current string and updates `pitch_midi` accordingly.
 */
export function setNoteDirectFret(
  notes: NoteEvent[],
  noteIndex: number,
  targetFret: number,
  stringMidi1to6: number[],
  maxFret: number = 24
): NoteEvent[] {
  if (!Array.isArray(notes) || noteIndex < 0 || noteIndex >= notes.length || !Number.isFinite(targetFret)) {
    return notes;
  }
  const target = notes[noteIndex];
  const baseMidi = stringMidi1to6[target.string_index - 1];
  if (!Number.isFinite(baseMidi)) {
    return notes;
  }
  const clampedFret = Math.max(0, Math.min(maxFret, Math.round(targetFret)));
  const nextPitch = baseMidi + clampedFret;
  return notes.map((n, idx) =>
    idx === noteIndex ? { ...n, fret: clampedFret, pitch_midi: nextPitch } : n
  );
}

/**
 * Clamps a draggable floating editor window within safe viewport bounds above the bottom dock.
 */
export function clampFloatingPanelPosition(
  x: number,
  y: number,
  panelWidth: number,
  panelHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  bottomReserve: number = 110
): { x: number; y: number } {
  const minPad = 12;
  const maxX = Math.max(minPad, viewportWidth - panelWidth - minPad);
  const maxY = Math.max(minPad, viewportHeight - panelHeight - Math.max(minPad, bottomReserve));
  const safeX = Number.isFinite(x) ? x : minPad;
  const safeY = Number.isFinite(y) ? y : minPad;
  return {
    x: Math.round(Math.max(minPad, Math.min(maxX, safeX))),
    y: Math.round(Math.max(minPad, Math.min(maxY, safeY))),
  };
}

export interface SmartPopoverPlacementInput {
  clickClientX: number;
  clickClientY: number;
  barTopClient?: number;
  barBottomClient?: number;
  panelWidth: number;
  panelHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  bottomReserve?: number;
}

/**
 * Places the floating note-editor popover cleanly outside the clicked staff system
 * (preferring below the system row, then above, then the opposite bottom corner)
 * so adjacent notes on the 5-line staff and TAB remain completely uncovered and clickable.
 */
export function computeSmartPopoverPosition(input: SmartPopoverPlacementInput): { x: number; y: number } {
  const bottomReserve = Math.max(12, input.bottomReserve ?? 120);
  const maxBottomY = input.viewportHeight - bottomReserve;
  const desiredCenterX = input.clickClientX - input.panelWidth * 0.5;

  if (
    typeof input.barBottomClient === "number" &&
    Number.isFinite(input.barBottomClient) &&
    input.barBottomClient + 14 + input.panelHeight <= maxBottomY
  ) {
    return clampFloatingPanelPosition(
      desiredCenterX,
      input.barBottomClient + 14,
      input.panelWidth,
      input.panelHeight,
      input.viewportWidth,
      input.viewportHeight,
      bottomReserve
    );
  }

  if (
    typeof input.barTopClient === "number" &&
    Number.isFinite(input.barTopClient) &&
    input.barTopClient - input.panelHeight - 14 >= 16
  ) {
    return clampFloatingPanelPosition(
      desiredCenterX,
      input.barTopClient - input.panelHeight - 14,
      input.panelWidth,
      input.panelHeight,
      input.viewportWidth,
      input.viewportHeight,
      bottomReserve
    );
  }

  // Fallback on compact viewports: dock cleanly on the opposite bottom corner away from the click
  const clickInLeftHalf = input.clickClientX < input.viewportWidth * 0.5;
  const sideX = clickInLeftHalf ? input.viewportWidth - input.panelWidth - 20 : 20;
  const cornerY = maxBottomY - input.panelHeight;
  return clampFloatingPanelPosition(
    sideX,
    cornerY,
    input.panelWidth,
    input.panelHeight,
    input.viewportWidth,
    input.viewportHeight,
    bottomReserve
  );
}

export interface ScoreHistorySnapshot {
  notes: NoteEvent[];
  trackName?: string;
  pinnedAnchors?: PinnedNoteAnchor[];
}

export const MAX_SCORE_HISTORY = 50;

/**
 * Appends a deep-cloned score snapshot onto an immutable undo/redo history stack,
 * bounding stack length to `maxSize`.
 */
export function pushHistorySnapshot(
  stack: ScoreHistorySnapshot[],
  snapshot: ScoreHistorySnapshot,
  maxSize: number = MAX_SCORE_HISTORY
): ScoreHistorySnapshot[] {
  const limit = Math.max(1, Math.floor(maxSize));
  const cloned: ScoreHistorySnapshot = {
    notes: snapshot.notes.map((n) => ({ ...n })),
    trackName: snapshot.trackName,
    pinnedAnchors: snapshot.pinnedAnchors ? snapshot.pinnedAnchors.map((p) => ({ ...p })) : undefined,
  };
  const next = [...stack, cloned];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

/**
 * Finds the matching AR5-8U anchor index in `pins` using `(raw_start_time_sec, pitch_midi)`
 * when positive timestamps are present, falling back to `(measure_index, beat_position, pitch_midi)`.
 */
export function findMatchingPinIndex(
  pins: PinnedNoteAnchor[],
  note: Pick<NoteEvent, "measure_index" | "beat_position" | "pitch_midi" | "raw_start_time_sec">
): number {
  if (!Array.isArray(pins) || pins.length === 0) return -1;
  const noteSec = Number(note.raw_start_time_sec ?? 0);
  if (Number.isFinite(noteSec) && noteSec > 0) {
    let bestIdx = -1;
    let bestDt = 0.0251;
    for (let i = 0; i < pins.length; i++) {
      const p = pins[i];
      const pinSec = Number(p.raw_start_time_sec ?? 0);
      if (Number.isFinite(pinSec) && pinSec > 0 && p.pitch_midi === note.pitch_midi) {
        const dt = Math.abs(noteSec - pinSec);
        if (dt <= 0.025 && dt < bestDt) {
          bestDt = dt;
          bestIdx = i;
        }
      }
    }
    if (bestIdx >= 0) return bestIdx;
  }

  let bestGridIdx = -1;
  let bestDb = 0.0301;
  for (let i = 0; i < pins.length; i++) {
    const p = pins[i];
    if (p.measure_index === note.measure_index && p.pitch_midi === note.pitch_midi) {
      const db = Math.abs(Number(note.beat_position) - Number(p.beat_position));
      if (db <= 0.03 && db < bestDb) {
        bestDb = db;
        bestGridIdx = i;
      }
    }
  }
  return bestGridIdx;
}

export function upsertPinAnchor(
  pins: PinnedNoteAnchor[],
  note: Pick<
    NoteEvent,
    "measure_index" | "beat_position" | "pitch_midi" | "string_index" | "fret" | "raw_start_time_sec"
  >
): PinnedNoteAnchor[] {
  const entry: PinnedNoteAnchor = {
    measure_index: note.measure_index,
    beat_position: note.beat_position,
    pitch_midi: note.pitch_midi,
    string_index: note.string_index,
    fret: note.fret,
    ...(note.raw_start_time_sec !== undefined && note.raw_start_time_sec > 0
      ? { raw_start_time_sec: note.raw_start_time_sec }
      : {}),
  };
  const idx = findMatchingPinIndex(pins, note);
  if (idx >= 0) {
    return pins.map((p, i) => (i === idx ? entry : { ...p }));
  }
  return [...pins.map((p) => ({ ...p })), entry];
}

export function removePinAnchor(
  pins: PinnedNoteAnchor[],
  note: Pick<NoteEvent, "measure_index" | "beat_position" | "pitch_midi" | "raw_start_time_sec">
): PinnedNoteAnchor[] {
  const idx = findMatchingPinIndex(pins, note);
  if (idx < 0) return pins;
  return pins.filter((_, i) => i !== idx).map((p) => ({ ...p }));
}

export function filterCompatiblePins(
  pins: PinnedNoteAnchor[],
  tuning6to1: string[],
  capo: number = 0
): PinnedNoteAnchor[] {
  if (!Array.isArray(pins) || pins.length === 0 || !Array.isArray(tuning6to1) || tuning6to1.length !== 6) {
    return [];
  }
  return pins
    .filter((pin) => {
      if (pin.string_index < 1 || pin.string_index > 6 || pin.fret < 0 || pin.fret > 24) return false;
      const openName = tuning6to1[6 - pin.string_index];
      const openMidi = noteNameToMidi(openName) + capo;
      const impliedFret = pin.pitch_midi - openMidi;
      return impliedFret === pin.fret && impliedFret >= 0 && impliedFret <= 24;
    })
    .map((p) => ({ ...p }));
}

/**
 * Strips common audio file extensions for pre-populating an editable score title.
 */
export function stripAudioExtension(filename: string): string {
  const raw = String(filename || "").trim();
  if (!raw) return "";
  const stripped = raw.replace(/\.(wav|mp3|flac|m4a|ogg|aac|aiff?|opus|webm)$/i, "").trim();
  return stripped || raw;
}

/**
 * Estimates wall-clock transcription time in seconds from audio duration and preset.
 */
export function estimateTranscriptionSeconds(
  durationSec: number,
  instrumentProfile: string = "classical_guitar",
  enableSeparation: boolean = false
): number {
  const dur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const profile = (instrumentProfile || "").toLowerCase();

  let overhead = 8;
  let rtf = 0.45;
  if (profile.includes("fast")) {
    overhead = 5;
    rtf = 0.25;
  } else if (profile.includes("piano")) {
    overhead = 5;
    rtf = 0.25;
  } else if (profile.includes("band") || profile.includes("mix")) {
    overhead = 18;
    rtf = 0.85;
  }

  if (enableSeparation && !profile.includes("band") && !profile.includes("mix")) {
    overhead += 10;
    rtf += 0.45;
  }

  if (dur === 0) {
    return Math.round(overhead + 20 * rtf);
  }
  return Math.max(4, Math.round(overhead + dur * rtf));
}

/**
 * Formats seconds cleanly as `m:ss` (or `h:mm:ss` for >= 1 hour).
 */
export function formatDurationLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const totalSec = Math.floor(seconds);
  if (totalSec < 3600) {
    return formatTimeMmSs(totalSec * 1000);
  }
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface MeasureTimelineEntry {
  measureIndex: number;
  visualBarIndex: number;
  startMs: number;
  endMs: number;
}

export interface CursorLookupResult {
  measureIndex: number;
  visualBarIndex: number;
  measureFraction: number;
}

type TimelineNoteInput = NoteEvent & {
  _startMs?: number;
};

/**
 * Builds a contiguous, strictly non-overlapping, monotonically non-decreasing
 * measure playback timeline [startMs, endMs) across all measures so playback
 * cursors never jump backward on rests, leading silence, or rubato drift.
 */
export function buildMeasureTimeline(
  notes: TimelineNoteInput[],
  tempoBpm: number,
  timeSignature: string = "4/4",
  foldRepeats: boolean = true,
  repeatSummary?: RepeatSummary | null,
  totalDurationMs?: number
): MeasureTimelineEntry[] {
  const safeTempo = Number.isFinite(tempoBpm) && tempoBpm > 0 ? Math.max(20, tempoBpm) : 84;
  const beatDurMs = (60.0 / safeTempo) * 1000.0;
  const beatsPerMeasure = quarterBeatsPerMeasure(timeSignature);
  const nominalMeasureMs = Math.max(250, beatDurMs * beatsPerMeasure);
  const minMeasureMs = Math.max(180, nominalMeasureMs * 0.45);

  const validNotes = Array.isArray(notes) ? notes : [];
  const totalMeasures = Math.max(
    1,
    ...validNotes.map((n) => (Number.isFinite(n.measure_index) ? Math.max(0, Math.floor(n.measure_index)) + 1 : 1))
  );

  // Build visual bar index mapping: only fold bars when real consecutive repeat blocks exist
  const visualMap = new Array<number>(totalMeasures);
  const canFold = Boolean(
    foldRepeats &&
      repeatSummary &&
      repeatSummary.repeat_block_count > 0 &&
      Array.isArray(repeatSummary.blocks) &&
      repeatSummary.blocks.length > 0
  );

  if (canFold && repeatSummary?.blocks) {
    const foldedToCanon = new Map<number, number>();
    for (const blk of repeatSummary.blocks) {
      if (blk.is_consecutive && blk.repeat_count >= 2) {
        for (let r = 1; r < blk.repeat_count; r++) {
          for (let k = 0; k < blk.length; k++) {
            const skippedM = blk.start_measure + r * blk.length + k;
            const canonM = blk.start_measure + k;
            foldedToCanon.set(skippedM, canonM);
          }
        }
      }
    }
    let visualCursor = 0;
    const canonVisual = new Map<number, number>();
    for (let m = 0; m < totalMeasures; m++) {
      if (!foldedToCanon.has(m)) {
        canonVisual.set(m, visualCursor);
        visualMap[m] = visualCursor;
        visualCursor += 1;
      } else {
        const canonM = foldedToCanon.get(m)!;
        visualMap[m] = canonVisual.get(canonM) ?? Math.max(0, visualCursor - 1);
      }
    }
  } else {
    for (let m = 0; m < totalMeasures; m++) {
      visualMap[m] = m;
    }
  }

  // Group earliest acoustic note timestamp per measure (if acoustic timestamps exist)
  const hasAcousticMs = validNotes.some(
    (n) => (n._startMs ?? 0) > 0 || (n.start_time_ms ?? 0) > 0 || (n.raw_start_time_sec ?? 0) > 0
  );

  const earliestNoteByMeasure = new Map<number, { startMs: number; beatPos: number }>();
  if (hasAcousticMs) {
    for (const n of validNotes) {
      const mIdx = Number.isFinite(n.measure_index) ? Math.max(0, Math.floor(n.measure_index)) : 0;
      let startMs: number | undefined;
      if (typeof n._startMs === "number" && Number.isFinite(n._startMs) && n._startMs >= 0) {
        startMs = n._startMs;
      } else if (typeof n.start_time_ms === "number" && Number.isFinite(n.start_time_ms) && n.start_time_ms >= 0) {
        startMs = n.start_time_ms;
      } else if (typeof n.raw_start_time_sec === "number" && Number.isFinite(n.raw_start_time_sec) && n.raw_start_time_sec >= 0) {
        startMs = n.raw_start_time_sec * 1000.0;
      }
      if (startMs === undefined) continue;

      const existing = earliestNoteByMeasure.get(mIdx);
      const beatPos = Math.max(0, Number.isFinite(n.beat_position) ? n.beat_position : 0);
      if (!existing || startMs < existing.startMs) {
        earliestNoteByMeasure.set(mIdx, { startMs, beatPos });
      }
    }
  }

  const startMsArr = new Array<number>(totalMeasures);
  startMsArr[0] = 0;

  if (!hasAcousticMs || earliestNoteByMeasure.size === 0) {
    for (let m = 1; m < totalMeasures; m++) {
      startMsArr[m] = m * nominalMeasureMs;
    }
  } else {
    // Anchor raw estimates for populated measures, then fill gaps cleanly and clamp monotonically
    const rawEst = new Array<number | null>(totalMeasures).fill(null);
    rawEst[0] = 0;
    for (let m = 1; m < totalMeasures; m++) {
      const info = earliestNoteByMeasure.get(m);
      if (info) {
        rawEst[m] = Math.max(0, info.startMs - info.beatPos * beatDurMs);
      }
    }

    for (let m = 1; m < totalMeasures; m++) {
      const prevStart = startMsArr[m - 1];
      let targetStart: number;
      if (rawEst[m] !== null) {
        targetStart = rawEst[m] as number;
      } else {
        // Look ahead for next populated anchor to interpolate rests without bunching
        let nextM = m + 1;
        while (nextM < totalMeasures && rawEst[nextM] === null) {
          nextM += 1;
        }
        if (nextM < totalMeasures && (rawEst[nextM] as number) > prevStart) {
          const spanBars = nextM - (m - 1);
          const stepMs = ((rawEst[nextM] as number) - prevStart) / spanBars;
          targetStart = prevStart + Math.min(nominalMeasureMs * 1.6, Math.max(minMeasureMs, stepMs));
        } else {
          targetStart = prevStart + nominalMeasureMs;
        }
      }
      startMsArr[m] = Math.max(prevStart + minMeasureMs, targetStart);
    }
  }

  const timeline: MeasureTimelineEntry[] = [];
  for (let m = 0; m < totalMeasures; m++) {
    const startMs = startMsArr[m];
    const nextStart =
      m < totalMeasures - 1
        ? startMsArr[m + 1]
        : Math.max(startMs + nominalMeasureMs, Number.isFinite(totalDurationMs) ? (totalDurationMs as number) : 0);
    const endMs = Math.max(startMs + 1, nextStart);
    timeline.push({
      measureIndex: m,
      visualBarIndex: visualMap[m],
      startMs,
      endMs,
    });
  }

  return timeline;
}

/**
 * Resolves songElapsedMs onto a MeasureTimelineEntry via binary search with strict [0, 0.99] progress bounds.
 */
export function lookupCursorPosition(
  timeline: MeasureTimelineEntry[],
  songElapsedMs: number
): CursorLookupResult {
  if (!Array.isArray(timeline) || timeline.length === 0) {
    return { measureIndex: 0, visualBarIndex: 0, measureFraction: 0 };
  }
  const first = timeline[0];
  const last = timeline[timeline.length - 1];
  if (!Number.isFinite(songElapsedMs) || songElapsedMs <= first.startMs) {
    return {
      measureIndex: first.measureIndex,
      visualBarIndex: first.visualBarIndex,
      measureFraction: 0,
    };
  }
  if (songElapsedMs >= last.endMs) {
    return {
      measureIndex: last.measureIndex,
      visualBarIndex: last.visualBarIndex,
      measureFraction: 0.99,
    };
  }

  let lo = 0;
  let hi = timeline.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const entry = timeline[mid];
    if (songElapsedMs < entry.startMs) {
      hi = mid - 1;
    } else if (songElapsedMs >= entry.endMs) {
      lo = mid + 1;
    } else {
      const span = Math.max(1, entry.endMs - entry.startMs);
      const frac = Math.max(0, Math.min(0.99, (songElapsedMs - entry.startMs) / span));
      return {
        measureIndex: entry.measureIndex,
        visualBarIndex: entry.visualBarIndex,
        measureFraction: frac,
      };
    }
  }

  const fallback = timeline[Math.max(0, Math.min(timeline.length - 1, lo))];
  const span = Math.max(1, fallback.endMs - fallback.startMs);
  const frac = Math.max(0, Math.min(0.99, (songElapsedMs - fallback.startMs) / span));
  return {
    measureIndex: fallback.measureIndex,
    visualBarIndex: fallback.visualBarIndex,
    measureFraction: frac,
  };
}

