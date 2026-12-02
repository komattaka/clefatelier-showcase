import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  TUNING_PRESET_MAP,
  adjustNotePitchSemitones,
  alphaTabStringToGuitarString,
  buildMeasureTimeline,
  clampFloatingPanelPosition,
  estimateTranscriptionSeconds,
  generateAlphaTex,
  getSamePitchFingeringOptions,
  interpolateBeatCursorX,
  lookupCursorPosition,
  matchAlphaTabNoteToIndex,
  pushHistorySnapshot,
  quarterBeatsPerMeasure,
  toggleChordArpeggio,
  toggleNoteVoice,
} from "../lib/scoreUtils.ts";

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, lo, hi) {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

test("Property: 80 fuzzed multi-meter/2-voice/harmonic scores parse cleanly in AlphaTab AlphaTexImporter", async () => {
  const alphaPath = path.resolve(
    path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
    "..",
    "node_modules",
    "@coderline",
    "alphatab",
    "dist",
    "alphaTab.mjs"
  );
  assert.ok(fs.existsSync(alphaPath), `Missing alphaTab module at ${alphaPath}`);
  const alphaTab = await import(pathToFileURL(alphaPath).href);

  const rng = mulberry32(20261122);
  const meters = ["4/4", "3/4", "6/8", "2/4"];
  const tuningEntries = Object.values(TUNING_PRESET_MAP);
  const chords = ["Am", "C", "G", "Em7", "D"];

  for (let trial = 0; trial < 80; trial++) {
    const meter = meters[trial % meters.length];
    const qb = quarterBeatsPerMeasure(meter);
    const bpm = randInt(rng, 45, 180);
    const capo = randInt(rng, 0, 7);
    const tuning = tuningEntries[trial % tuningEntries.length];
    const nMeasures = randInt(rng, 1, 4);
    const twoVoices = rng() < 0.5;

    const notes = [];
    for (let m = 0; m < nMeasures; m++) {
      const count = randInt(rng, 0, 4);
      const step = qb / Math.max(2, count + 1);
      for (let i = 0; i < count; i++) {
        const stringIdx = randInt(rng, 1, 6);
        let fret = randInt(rng, 0, 14);
        const isHarm = rng() < 0.15;
        let harmType;
        let harmFret;
        if (isHarm) {
          if (rng() < 0.5) {
            harmType = "natural";
            fret = [5, 7, 12][randInt(rng, 0, 2)];
            harmFret = fret;
          } else {
            harmType = "artificial";
            fret = Math.min(12, fret);
            harmFret = fret + [12, 7, 5][randInt(rng, 0, 2)];
          }
        }
        notes.push({
          measure_index: m,
          beat_position: Math.round(i * step * 100) / 100,
          duration_beats: Math.round(Math.max(0.25, Math.min(2.0, step * (0.8 + rng() * 0.6))) * 100) / 100,
          pitch_midi: 40 + (6 - stringIdx) * 5 + fret,
          string_index: stringIdx,
          fret,
          voice: twoVoices && stringIdx >= 5 && rng() < 0.6 ? 2 : 1,
          is_triplet: rng() < 0.2,
          is_harmonic: isHarm,
          harmonic_type: harmType,
          harmonic_fret: harmFret,
          chord_symbol: i === 0 && rng() < 0.25 ? chords[randInt(rng, 0, chords.length - 1)] : undefined,
        });
      }
    }

    const tex = generateAlphaTex(notes, `Property Fuzz #${trial}`, bpm, meter, tuning, capo, false);
    const imp = new alphaTab.importer.AlphaTexImporter();
    imp.initFromString(tex, new alphaTab.Settings());
    let score;
    try {
      score = imp.readScore();
    } catch (err) {
      assert.fail(`Trial ${trial} (${meter}, ${bpm} BPM) AlphaTex parse error: ${err?.message || err}\n${tex}`);
    }
    assert.ok(score && score.tracks && score.tracks.length === 1, `Trial ${trial}: expected 1 track`);
    assert.ok(score.masterBars && score.masterBars.length >= 1, `Trial ${trial}: expected >= 1 measure`);
  }
});

test("Property: toggleNoteVoice is an involution and leaves input array immutable", () => {
  const rng = mulberry32(20261123);
  for (let trial = 0; trial < 100; trial++) {
    const len = randInt(rng, 1, 12);
    const original = Array.from({ length: len }, (_, idx) => ({
      measure_index: 0,
      beat_position: idx * 0.5,
      duration_beats: 0.5,
      pitch_midi: 48 + idx,
      string_index: (idx % 6) + 1,
      fret: idx % 12,
      voice: rng() < 0.4 ? undefined : rng() < 0.5 ? 1 : 2,
    }));
    const snapshotBefore = JSON.stringify(original);
    const targetIdx = randInt(rng, 0, len - 1);

    const once = toggleNoteVoice(original, targetIdx);
    const twice = toggleNoteVoice(once, targetIdx);
    assert.equal(JSON.stringify(original), snapshotBefore);
    assert.notEqual(once[targetIdx].voice, original[targetIdx].voice ?? 1);
    assert.equal(twice[targetIdx].voice, original[targetIdx].voice ?? 1);
  }
});

test("Property: pushHistorySnapshot enforces capacity bound and deep-clone isolation", () => {
  const rng = mulberry32(20261124);
  for (let trial = 0; trial < 100; trial++) {
    const cap = randInt(rng, 1, 10);
    const steps = randInt(rng, 1, 25);
    let stack = [];
    for (let s = 0; s < steps; s++) {
      const notes = [{ measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 64, string_index: 1, fret: s }];
      stack = pushHistorySnapshot(stack, { notes, trackName: `Take ${s}` }, cap);
      notes[0].fret = 999; // Mutating caller array must not alter stored snapshot
    }
    assert.ok(stack.length <= cap);
    assert.equal(stack.length, Math.min(cap, steps));
    assert.equal(stack[stack.length - 1].notes[0].fret, steps - 1);
  }
});

test("Property: estimateTranscriptionSeconds monotonicity & quarterBeatsPerMeasure positivity", () => {
  const rng = mulberry32(20261125);
  for (let trial = 0; trial < 100; trial++) {
    const d1 = rng() * 600;
    const d2 = d1 + rng() * 300;
    const fast1 = estimateTranscriptionSeconds(d1, "classical_guitar_fast");
    const std1 = estimateTranscriptionSeconds(d1, "classical_guitar");
    const band1 = estimateTranscriptionSeconds(d1, "band_mix");
    const std2 = estimateTranscriptionSeconds(d2, "classical_guitar");

    assert.ok(fast1 <= std1 && std1 <= band1);
    assert.ok(std2 >= std1);

    const num = randInt(rng, 1, 12);
    const den = [2, 4, 8, 16][randInt(rng, 0, 3)];
    const qpm = quarterBeatsPerMeasure(`${num}/${den}`);
    assert.ok(Number.isFinite(qpm) && qpm > 0);
  }
  assert.equal(quarterBeatsPerMeasure("bad/input"), 4);
  assert.equal(quarterBeatsPerMeasure("0/4"), 4);
});

test("Property: buildMeasureTimeline + lookupCursorPosition are strictly contiguous and monotonic across 100 fuzzed rubato scores", () => {
  const rng = mulberry32(20261126);
  const meters = ["4/4", "3/4", "6/8", "2/4"];

  for (let trial = 0; trial < 100; trial++) {
    const meter = meters[trial % meters.length];
    const bpm = randInt(rng, 40, 180);
    const totalMeasures = randInt(rng, 1, 16);
    const beatMs = (60.0 / bpm) * 1000.0;
    const barMs = beatMs * quarterBeatsPerMeasure(meter);

    const notes = [];
    for (let m = 0; m < totalMeasures; m++) {
      // Leave ~25% empty rest measures and perturb rubato jitter dramatically
      if (rng() < 0.25 && m !== totalMeasures - 1) continue;
      const nCount = randInt(rng, 1, 4);
      for (let i = 0; i < nCount; i++) {
        const beatPos = Math.round(rng() * 2.5 * 100) / 100;
        const rubatoJitter = (rng() - 0.5) * barMs * 0.65;
        const rawStart = Math.max(0, m * barMs + beatPos * beatMs + rubatoJitter);
        notes.push({
          measure_index: m,
          beat_position: beatPos,
          duration_beats: 0.5,
          pitch_midi: 40 + randInt(rng, 0, 36),
          string_index: randInt(rng, 1, 6),
          fret: randInt(rng, 0, 12),
          start_time_ms: rawStart,
        });
      }
    }

    const totalDur = totalMeasures * barMs + randInt(rng, 200, 3000);
    const tl = buildMeasureTimeline(notes, bpm, meter, true, null, totalDur);
    assert.equal(tl[0].startMs, 0);
    assert.equal(tl.length, Math.max(1, ...notes.map((n) => n.measure_index + 1), 1));

    for (let i = 0; i < tl.length; i++) {
      assert.equal(tl[i].visualBarIndex, tl[i].measureIndex);
      assert.ok(tl[i].endMs > tl[i].startMs, `Trial ${trial}: non-positive interval at bar ${i}`);
      if (i > 0) {
        assert.equal(tl[i].startMs, tl[i - 1].endMs, `Trial ${trial}: discontinuity at bar ${i}`);
      }
    }

    let prevProgress = -1;
    let prevBar = 0;
    const sampleStep = Math.max(25, Math.floor(tl[tl.length - 1].endMs / 40));
    for (let t = -50; t <= tl[tl.length - 1].endMs + 100; t += sampleStep) {
      const pos = lookupCursorPosition(tl, t);
      assert.ok(pos.measureFraction >= 0 && pos.measureFraction <= 0.99);
      const progress = pos.measureIndex + pos.measureFraction;
      assert.ok(progress >= prevProgress - 1e-9, `Trial ${trial}: backward cursor jump at t=${t}`);
      assert.ok(pos.visualBarIndex >= prevBar, `Trial ${trial}: backward visual bar jump at t=${t}`);
      prevProgress = progress;
      prevBar = pos.visualBarIndex;
    }
  }
});

test("Property: interpolateBeatCursorX is bounded and monotonic across 100 fuzzed BeatBounds tables, and toggleChordArpeggio has period 3", () => {
  const rng = mulberry32(20261130);
  for (let trial = 0; trial < 100; trial++) {
    const startX = randInt(rng, 20, 120);
    const width = randInt(rng, 140, 420);
    const endX = startX + width;
    const nWps = randInt(rng, 1, 8);
    const waypoints = [];
    for (let i = 0; i < nWps; i++) {
      waypoints.push({
        frac: Math.round(rng() * 1000) / 1000,
        x: startX + randInt(rng, 0, width),
      });
    }
    let prevX = -Infinity;
    for (let step = 0; step <= 20; step++) {
      const f = step / 20;
      const cx = interpolateBeatCursorX(waypoints, f, startX, endX);
      assert.ok(cx >= startX - 1e-6 && cx <= endX + 1e-6, `Trial ${trial}: cursor X=${cx} outside [${startX}, ${endX}]`);
      assert.ok(cx >= prevX - 1e-6, `Trial ${trial}: cursor regressed ${prevX} -> ${cx} at f=${f}`);
      prevX = cx;
    }

    // Period-3 involution check for toggleChordArpeggio
    const chordSize = randInt(rng, 2, 5);
    const chordNotes = Array.from({ length: chordSize }, (_, s) => ({
      measure_index: 0,
      beat_position: 0.5,
      duration_beats: 1.0,
      pitch_midi: 45 + s * 5,
      string_index: 6 - s,
      fret: s,
    }));
    const s1 = toggleChordArpeggio(chordNotes, 0);
    const s2 = toggleChordArpeggio(s1, randInt(rng, 0, chordSize - 1));
    const s3 = toggleChordArpeggio(s2, 0);
    assert.ok(s1.every((n) => n.stroke_direction === "arpeggio_up"));
    assert.ok(s2.every((n) => n.stroke_direction === "arpeggio_down"));
    assert.ok(s3.every((n) => n.stroke_direction === undefined));
  }
});

test("Property (AR5-15): string inversion, hit matching, enharmonic pitch parity, semitone bounds & popover clamp across 100 trials", () => {
  const rng = mulberry32(20261201);
  const std1to6 = [64, 59, 55, 50, 45, 40];

  for (let trial = 0; trial < 100; trial++) {
    // String inversion is an involution across 1..6
    const rawStr = randInt(rng, 1, 6);
    assert.equal(alphaTabStringToGuitarString(alphaTabStringToGuitarString(rawStr)), rawStr);

    // Build random bar of distinct notes and confirm matchAlphaTabNoteToIndex retrieves exact index
    const count = randInt(rng, 2, 6);
    const notes = [];
    for (let i = 0; i < count; i++) {
      const s = randInt(rng, 1, 6);
      const f = randInt(rng, 0, 15);
      notes.push({
        measure_index: randInt(rng, 0, 3),
        beat_position: i * 0.5,
        duration_beats: 0.5,
        string_index: s,
        fret: f,
        pitch_midi: std1to6[s - 1] + f,
      });
    }
    const targetIdx = randInt(rng, 0, count - 1);
    const tgt = notes[targetIdx];
    const hitIdx = matchAlphaTabNoteToIndex(notes, {
      measureIndex: tgt.measure_index,
      beatPosition: tgt.beat_position,
      stringIndex: tgt.string_index,
      fret: tgt.fret,
      pitchMidi: tgt.pitch_midi,
    });
    assert.equal(notes[hitIdx].string_index, tgt.string_index);
    assert.equal(notes[hitIdx].fret, tgt.fret);

    // Mode 1 pitch parity
    const opts = getSamePitchFingeringOptions(tgt.pitch_midi, std1to6, 24);
    for (const o of opts) {
      if (o.playable) {
        assert.equal(std1to6[o.stringIndex - 1] + o.fret, tgt.pitch_midi);
      }
    }

    // Mode 2 pitch shift keeps string/fret consistent
    const delta = [-12, -1, 1, 12][randInt(rng, 0, 3)];
    const shifted = adjustNotePitchSemitones(notes, targetIdx, delta, std1to6, 24);
    if (shifted !== notes) {
      const ed = shifted[targetIdx];
      assert.equal(ed.pitch_midi, tgt.pitch_midi + delta);
      assert.ok(ed.fret >= 0 && ed.fret <= 24);
      assert.equal(std1to6[ed.string_index - 1] + ed.fret, ed.pitch_midi);
    }

    // Floating popover clamp stays inside viewport above bottom dock
    const clamped = clampFloatingPanelPosition(
      randInt(rng, -500, 3000),
      randInt(rng, -500, 3000),
      368,
      330,
      1400,
      900,
      120
    );
    assert.ok(clamped.x >= 12 && clamped.x <= 1400 - 368 - 12);
    assert.ok(clamped.y >= 12 && clamped.y <= 900 - 330 - 120);
  }
});
