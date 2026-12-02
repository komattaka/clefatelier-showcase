import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const SCORE_UTILS_PATH = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
  "..",
  "lib",
  "scoreUtils.ts"
);
const TYPES_PATH = path.resolve(
  path.dirname(SCORE_UTILS_PATH),
  "types.ts"
);

async function loadMutatedScoreUtils(replacements) {
  let src = fs.readFileSync(SCORE_UTILS_PATH, "utf8");
  src = src.replace(/from\s+["']\.\/types["']/g, `from ${JSON.stringify(pathToFileURL(TYPES_PATH).href)}`);
  for (const [target, replacement] of replacements) {
    assert.ok(src.includes(target), `Mutation target missing in scoreUtils.ts: ${target}`);
    src = src.replace(target, replacement);
  }
  const tmpFile = path.join(
    os.tmpdir(),
    `scoreUtils_mutant_${Date.now()}_${Math.random().toString(16).slice(2)}.ts`
  );
  fs.writeFileSync(tmpFile, src, "utf8");
  try {
    return await import(`${pathToFileURL(tmpFile).href}?v=${Date.now()}`);
  } finally {
    try {
      fs.unlinkSync(tmpFile);
    } catch {
      // ignore temp cleanup failure
    }
  }
}

test("Frontend Mutation Kill 1: Linear cursor regression (ignoring BeatBounds.onNotesX) is killed", async () => {
  const mut = await loadMutatedScoreUtils([
    [
      "if (!Array.isArray(waypoints) || waypoints.length === 0) {",
      "if (true || !Array.isArray(waypoints) || waypoints.length === 0) {",
    ],
  ]);
  // Dense left half (beat at frac=0.25 reaches x=320 out of [100, 500])
  const x = mut.interpolateBeatCursorX(
    [
      { frac: 0.0, x: 140 },
      { frac: 0.25, x: 320 },
      { frac: 0.5, x: 390 },
    ],
    0.25,
    100,
    500
  );
  // Real implementation returns exact 320; linear fallback returns 200 -> assert proves mutant fails!
  assert.notEqual(Math.round(x), 320, "Expected linear mutant to diverge from BeatBounds.onNotesX");
  assert.equal(x, 200);
});

test("Frontend Mutation Kill 2: Dropping Web Audio hardware latency compensation is killed", async () => {
  const mut = await loadMutatedScoreUtils([
    [
      "const clampedLatencyMs = Math.min(120, (base + out) * 1000.0);",
      "const clampedLatencyMs = 0;",
    ],
  ]);
  const visualMs = mut.compensateAudioLatencyMs(1000, 0.02, 0.03);
  assert.notEqual(visualMs, 950, "Expected zero-latency mutant to fail 50ms compensation check");
  assert.equal(visualMs, 1000);
});

test("Frontend Mutation Kill 3: Failing to update chord peers in toggleChordArpeggio is killed", async () => {
  const mut = await loadMutatedScoreUtils([
    [
      "return notes.map((n, idx) => {\n    if (!chordIndices.has(idx)) return n;",
      "return notes.map((n, idx) => {\n    if (idx !== noteIndex) return n;",
    ],
  ]);
  const chord = [
    { measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 45, string_index: 5, fret: 0 },
    { measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 52, string_index: 4, fret: 2 },
    { measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 60, string_index: 2, fret: 1 },
  ];
  const toggled = mut.toggleChordArpeggio(chord, 0);
  const dirs = toggled.map((n) => n.stroke_direction);
  assert.ok(
    !dirs.every((d) => d === "arpeggio_up"),
    "Expected single-note mutant to leave sibling chord notes inconsistent"
  );
});

test("Frontend Mutation Kill 4: Reintroducing isolated {tu 3} triplets in generateAlphaTex is killed", async () => {
  const mut = await loadMutatedScoreUtils([
    [
      "const barHasTriplets = mNotes.filter((n) => Boolean(n.is_triplet)).length >= 2;",
      "const barHasTriplets = true;",
    ],
  ]);
  const notes = [
    { measure_index: 0, beat_position: 0.0, duration_beats: 0.36, pitch_midi: 64, string_index: 1, fret: 0, is_triplet: true },
    { measure_index: 0, beat_position: 1.0, duration_beats: 1.5, pitch_midi: 60, string_index: 2, fret: 1 },
  ];
  const tex = mut.generateAlphaTex(notes, "Mutant Triplet", 84, "4/4");
  assert.ok(tex.includes("{tu 3}"), "Expected mutant to emit stray isolated {tu 3}");
});

test("Frontend Mutation Kill 5 (AR5-15): Dropping AlphaTab string inversion (1<->6) is killed", async () => {
  const mut = await loadMutatedScoreUtils([
    [
      "const converted = nStrings + 1 - raw;",
      "const converted = raw;",
    ],
  ]);
  // AlphaTab string 6 represents guitar 1st string (high E), string 1 represents guitar 6th string (low E)
  assert.notEqual(mut.alphaTabStringToGuitarString(6), 1, "Expected identity mutant to fail string 6 -> 1 mapping");
  assert.notEqual(mut.alphaTabStringToGuitarString(1), 6, "Expected identity mutant to fail string 1 -> 6 mapping");
});

test("Frontend Mutation Kill 6 (AR5-15): Hardcoded first-note hit bug in matchAlphaTabNoteToIndex is killed", async () => {
  const mut = await loadMutatedScoreUtils([
    [
      "if (n.measure_index !== hit.measureIndex) continue;",
      "return 0;",
    ],
  ]);
  const notes = [
    { measure_index: 0, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 64, string_index: 1, fret: 0 },
    { measure_index: 0, beat_position: 2.0, duration_beats: 1.0, pitch_midi: 52, string_index: 4, fret: 2 },
  ];
  const matched = mut.matchAlphaTabNoteToIndex(notes, { measureIndex: 0, beatPosition: 2.0, stringIndex: 4, fret: 2 });
  assert.notEqual(matched, 1, "Expected first-note mutant to fail matching beat 2 note");
});

test("Frontend Mutation Kill 7 (AR5-15): Allowing negative frets in getSamePitchFingeringOptions is killed", async () => {
  const mut = await loadMutatedScoreUtils([
    [
      "const playable = Number.isFinite(fret) && fret >= 0 && fret <= maxFret;",
      "const playable = Number.isFinite(fret) && fret <= maxFret;",
    ],
  ]);
  // E2 (40) is below string 1..5 open pitches -> only string 6 should be playable!
  const opts = mut.getSamePitchFingeringOptions(40, [64, 59, 55, 50, 45, 40]);
  const playableCount = opts.filter((o) => o.playable).length;
  assert.notEqual(playableCount, 1, "Expected negative-fret mutant to mark unplayable strings as playable");
});

test("Frontend Mutation Kill 8 (AR5-15): Skipping cross-string migration on octave/semitone shift is killed", async () => {
  const mut = await loadMutatedScoreUtils([
    [
      "const options = getSamePitchFingeringOptions(nextPitch, stringMidi1to6, maxFret).filter((o) => o.playable);",
      "const options: ReturnType<typeof getSamePitchFingeringOptions> = [];",
    ],
  ]);
  const std1to6 = [64, 59, 55, 50, 45, 40];
  // 1st string open E4 (64) shifted down -1 octave -> E3 (52): cannot fit on string 1, must migrate to string 3/4!
  const notes = [{ measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 64, string_index: 1, fret: 0 }];
  const shifted = mut.adjustNotePitchSemitones(notes, 0, -12, std1to6, 24);
  assert.equal(shifted, notes, "Expected mutant without cross-string migration to drop -1 octave edit");
});

test("Frontend Mutation Kill 9 (AR5-16): Reintroducing legacy jargon or corrupting i18n locale resolution is killed", async () => {
  const i18nPath = new URL("../lib/i18n.ts", import.meta.url);
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(i18nPath, "utf8");
  const mutSrc = src
    .replace(
      'subtitle: "Audio-to-Score & Interactive Arrangement Atelier"',
      'subtitle: "4-Stage Guitar AMT"'
    )
    .replace('if (nav.startsWith("de")) return "de";', 'if (nav.startsWith("de")) return "en";');

  assert.notEqual(mutSrc, src, "Mutant patch for i18n.ts did not apply cleanly");
  const tmpFile = path.join(os.tmpdir(), `mutated_i18n_${Date.now()}_${Math.random().toString(36).slice(2)}.ts`);
  const { writeFileSync, unlinkSync } = await import("node:fs");
  writeFileSync(tmpFile, mutSrc, "utf8");
  try {
    const mutMod = await import(pathToFileURL(tmpFile).href);
    const validation = mutMod.validateTranslationsDict(mutMod.TRANSLATIONS);
    assert.equal(validation.ok, false, "Expected validateTranslationsDict to reject reintroduced legacy jargon");
    assert.ok(
      validation.errors.some((e) => /4-Stage|AMT/.test(e)),
      `Expected validator error mentioning 4-Stage/AMT, got: ${validation.errors.join("; ")}`
    );
    assert.notEqual(mutMod.resolveInitialLocale(null, "de-DE"), "de");
  } finally {
    try {
      unlinkSync(tmpFile);
    } catch {
      /* ignore */
    }
  }
});
