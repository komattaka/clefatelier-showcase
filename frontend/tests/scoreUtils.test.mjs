import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const alphaTab = require("@coderline/alphatab");
const AlphaTabImporter = alphaTab.importer.AlphaTexImporter;
const Settings = alphaTab.Settings;
import {
  TUNING_PRESET_MAP,
  adjustNotePitchSemitones,
  alphaTabStringToGuitarString,
  applyAlphaTexMetadata,
  bestDurToken,
  bestNotationDur,
  buildMeasureTimeline,
  clampFloatingPanelPosition,
  compensateAudioLatencyMs,
  computeSmartPopoverPosition,
  estimateTranscriptionSeconds,
  filterCompatiblePins,
  findMatchingPinIndex,
  formatDurationLabel,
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
  resolveArtifactUrl,
  setNoteDirectFret,
  stripAudioExtension,
  toggleChordArpeggio,
  toggleNoteVoice,
  upsertPinAnchor,
} from "../lib/scoreUtils.ts";

test("noteNameToMidi and midiToPitchName convert standard guitar notes accurately", () => {
  assert.equal(noteNameToMidi("E2"), 40);
  assert.equal(noteNameToMidi("D2"), 38);
  assert.equal(noteNameToMidi("E4"), 64);
  assert.equal(noteNameToMidi("a#3"), 58);
  assert.equal(noteNameToMidi("invalid"), 40);

  assert.equal(midiToPitchName(69), "A4");
  assert.equal(midiToPitchName(40), "E2");
  assert.equal(midiToPitchName(64), "E4");
  assert.ok(Math.abs(midiToFrequency(69) - 440) < 1e-6);
});

test("formatTimeMmSs and bestDurToken map durations cleanly", () => {
  assert.equal(formatTimeMmSs(0), "0:00");
  assert.equal(formatTimeMmSs(65000), "1:05");
  assert.equal(formatTimeMmSs(-500), "0:00");

  assert.deepEqual(bestDurToken(4.0), { tok: "1", isTriplet: false, beats: 4.0 });
  assert.deepEqual(bestDurToken(2.0), { tok: "2", isTriplet: false, beats: 2.0 });
  assert.deepEqual(bestDurToken(1.0), { tok: "4", isTriplet: false, beats: 1.0 });
  assert.deepEqual(bestDurToken(0.5), { tok: "8", isTriplet: false, beats: 0.5 });
  assert.deepEqual(bestDurToken(0.25), { tok: "16", isTriplet: false, beats: 0.25 });
  assert.deepEqual(bestDurToken(0.33), { tok: "8", isTriplet: true, beats: 1.0 / 3.0 });
  assert.deepEqual(bestDurToken(0.5, true), { tok: "8", isTriplet: true, beats: 1.0 / 3.0 });
});

test("isDropDTuning checks exact pitches rather than preset label", () => {
  assert.equal(isDropDTuning(TUNING_PRESET_MAP["Drop D"]), true);
  assert.equal(isDropDTuning(["d2", "a2", "d3", "g3", "b3", "e4"]), true);
  assert.equal(isDropDTuning(TUNING_PRESET_MAP.DADGAD), false);
  assert.equal(isDropDTuning(TUNING_PRESET_MAP.Standard), false);
});

test("resolveArtifactUrl prefixes /api/ relative paths when baseUrl is provided", () => {
  assert.equal(resolveArtifactUrl(undefined, "http://127.0.0.1:8000"), undefined);
  assert.equal(
    resolveArtifactUrl("/api/jobs/abc/artifact/score.gp5", "http://127.0.0.1:8000"),
    "http://127.0.0.1:8000/api/jobs/abc/artifact/score.gp5"
  );
  assert.equal(resolveArtifactUrl("/samples/score_demo.gp5", "http://127.0.0.1:8000"), "/samples/score_demo.gp5");
});

test("generateAlphaTex handles empty notes, Drop D + Capo, repeats, harmonics, and chords", () => {
  const emptyTex = generateAlphaTex([], 'Empty "Title"', 90, "3/4");
  assert.match(emptyTex, /\\title "Empty Title"/);
  assert.match(emptyTex, /\\tempo 90/);
  assert.match(emptyTex, /\\ts 3 4/);
  assert.match(emptyTex, /:1 r \|/);

  const notes = [
    {
      measure_index: 0,
      beat_position: 0,
      duration_beats: 1.0,
      pitch_midi: 45,
      string_index: 5,
      fret: 0,
      chord_symbol: "Am",
      stroke_direction: "down",
    },
    {
      measure_index: 0,
      beat_position: 0,
      duration_beats: 1.0,
      pitch_midi: 64,
      string_index: 1,
      fret: 0,
    },
    {
      measure_index: 0,
      beat_position: 1,
      duration_beats: 1.0,
      pitch_midi: 76,
      string_index: 1,
      fret: 12,
      is_harmonic: true,
      harmonic_type: "natural",
    },
    {
      measure_index: 0,
      beat_position: 2,
      duration_beats: 1.0,
      pitch_midi: 81,
      string_index: 1,
      fret: 5,
      is_harmonic: true,
      harmonic_type: "artificial",
    },
    {
      measure_index: 1,
      beat_position: 0,
      duration_beats: 1.0,
      pitch_midi: 45,
      string_index: 5,
      fret: 0,
    },
  ];
  const repeatSummary = {
    has_repeats: true,
    repeat_block_count: 1,
    consecutive_repeat_count: 1,
    folded_measure_count: 1,
    unified_note_count: 1,
    blocks: [
      {
        start_measure: 0,
        end_measure: 0,
        length: 1,
        repeat_count: 2,
        similarity: 1.0,
        is_consecutive: true,
      },
    ],
  };

  const folded = generateAlphaTex(
    notes,
    "AR5 Test",
    84,
    "4/4",
    TUNING_PRESET_MAP["Drop D"],
    2,
    true,
    repeatSummary
  );
  assert.match(folded, /\\tuning E4 B3 G3 D3 A2 D2/);
  assert.match(folded, /\\capo 2/);
  assert.match(folded, /\\ro \\rc 2 /);
  assert.match(folded, /\{ch "Am" bd\}/);
  assert.match(folded, /12\.1\{nh\}/);
  assert.match(folded, /5\.1\{ah 12\}/);
  assert.equal(folded.includes("|"), false);

  const unfolded = generateAlphaTex(
    notes,
    "AR5 Test",
    84,
    "4/4",
    TUNING_PRESET_MAP["Drop D"],
    2,
    false,
    repeatSummary
  );
  assert.equal(unfolded.includes("\\ro"), false);
  assert.equal(unfolded.includes("|"), true);
});

test("generateAlphaTex supports 2-voice \\voice, cross-barline {t}, 6/8 empty rest :2 r{d}, and {ah 19}/{ah 24}", () => {
  const twoVoiceNotes = [
    { measure_index: 0, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 64, string_index: 1, fret: 0, voice: 1 },
    { measure_index: 0, beat_position: 1.0, duration_beats: 2.0, pitch_midi: 79, string_index: 1, fret: 5, voice: 1, is_harmonic: true, harmonic_type: "artificial", harmonic_fret: 12 },
    { measure_index: 0, beat_position: 0.0, duration_beats: 4.0, pitch_midi: 40, string_index: 6, fret: 0, voice: 2 },
    // Cross-barline from measure 0 beat 2.0 across into measure 1 (6/8 measure = 3.0 quarter beats)
    { measure_index: 0, beat_position: 2.0, duration_beats: 2.0, pitch_midi: 84, string_index: 1, fret: 5, voice: 1, is_harmonic: true, harmonic_type: "artificial", harmonic_fret: 10 },
    // Measure 2 has only voice 1 note -> voice 2 gets :2 r{d}
    { measure_index: 2, beat_position: 0.0, duration_beats: 3.0, pitch_midi: 64, string_index: 1, fret: 0, voice: 1 },
  ];

  const tex = generateAlphaTex(twoVoiceNotes, "Estudio 6/8", 90, "6/8", TUNING_PRESET_MAP.Standard, 0, false);
  assert.ok(tex.includes("\\ts 6 8"), "Missing 6/8 time signature");
  assert.ok(tex.includes("\\staff{score tabs}"), "2-voice output must emit \\staff{score tabs}");
  assert.equal((tex.match(/\\voice/g) || []).length, 2, "Must emit exactly two \\voice blocks");
  assert.ok(tex.includes("5.1{ah 19}"), "Harmonic fret diff +7 must emit {ah 19}");
  assert.ok(tex.includes("5.1{t ah 24}"), "Tied cross-barline +5 node must merge as {t ah 24}");
  assert.ok(tex.includes("0.6{t}"), "Bass crossing barline must emit {t} in measure 1");
  assert.ok(tex.includes(":2 r{d}"), "Empty 6/8 bar in a voice must emit :2 r{d}");

  // Check identical bar count across both \voice blocks
  const parts = tex.split("\\voice\n");
  assert.equal(parts.length, 3);
  const v1BarCount = parts[1].trim().split(" |\n").length;
  const v2BarCount = parts[2].trim().split(" |\n").length;
  assert.equal(v1BarCount, 3);
  assert.equal(v2BarCount, 3);
});

test("quarterBeatsPerMeasure handles simple, compound, and invalid meters accurately", () => {
  assert.equal(quarterBeatsPerMeasure("4/4"), 4);
  assert.equal(quarterBeatsPerMeasure("3/4"), 3);
  assert.equal(quarterBeatsPerMeasure("2/4"), 2);
  assert.equal(quarterBeatsPerMeasure("6/8"), 3);
  assert.equal(quarterBeatsPerMeasure("9/8"), 4.5);
  assert.equal(quarterBeatsPerMeasure("12/8"), 6);
  assert.equal(quarterBeatsPerMeasure(""), 4);
  assert.equal(quarterBeatsPerMeasure("invalid"), 4);
});

test("toggleNoteVoice toggles voice 1 <-> 2 immutably and drives AlphaTex \\voice output", () => {
  const initial = [
    { measure_index: 0, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 64, string_index: 1, fret: 0, voice: 1 },
    { measure_index: 0, beat_position: 0.0, duration_beats: 2.0, pitch_midi: 40, string_index: 6, fret: 0 },
  ];

  const outOfRange = toggleNoteVoice(initial, 99);
  assert.equal(outOfRange, initial);

  const toggled = toggleNoteVoice(initial, 1);
  assert.notEqual(toggled, initial);
  assert.equal(initial[1].voice, undefined);
  assert.equal(toggled[1].voice, 2);

  const texWithTwoVoices = generateAlphaTex(toggled, "Voice Test", 84, "4/4", TUNING_PRESET_MAP.Standard, 0, false);
  assert.ok(texWithTwoVoices.includes("\\staff{score tabs}"));
  assert.equal((texWithTwoVoices.match(/\\voice/g) || []).length, 2);

  const toggledBack = toggleNoteVoice(toggled, 1);
  assert.equal(toggledBack[1].voice, 1);
  const texSingleVoice = generateAlphaTex(toggledBack, "Voice Test", 84, "4/4", TUNING_PRESET_MAP.Standard, 0, false);
  assert.equal(texSingleVoice.includes("\\voice"), false);
});

test("pushHistorySnapshot clones note objects and enforces bounded capacity", () => {
  const source = [
    { measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 60, string_index: 2, fret: 1 },
  ];
  let stack = [];
  stack = pushHistorySnapshot(stack, { notes: source, trackName: "Take 1" }, 2);
  source[0].fret = 99;
  assert.equal(stack[0].notes[0].fret, 1);

  stack = pushHistorySnapshot(stack, { notes: [{ ...source[0], fret: 2 }], trackName: "Take 2" }, 2);
  stack = pushHistorySnapshot(stack, { notes: [{ ...source[0], fret: 3 }], trackName: "Take 3" }, 2);
  assert.equal(stack.length, 2);
  assert.equal(stack[0].trackName, "Take 2");
  assert.equal(stack[1].trackName, "Take 3");
});

test("estimateTranscriptionSeconds and formatDurationLabel return deterministic monotonic values", () => {
  const fastEta = estimateTranscriptionSeconds(180, "classical_guitar_fast");
  const stdEta = estimateTranscriptionSeconds(180, "classical_guitar");
  const bandEta = estimateTranscriptionSeconds(180, "band_mix");
  assert.ok(fastEta < stdEta && stdEta < bandEta);
  assert.ok(estimateTranscriptionSeconds(0, "classical_guitar") >= 4);

  assert.equal(formatDurationLabel(-5), "0:00");
  assert.equal(formatDurationLabel(0), "0:00");
  assert.equal(formatDurationLabel(85), "1:25");
  assert.equal(formatDurationLabel(3661), "1:01:01");
});

test("buildMeasureTimeline and lookupCursorPosition enforce contiguous monotonic progression without repeat folds", () => {
  // 3/4 waltz at 80 BPM (750ms/beat, 2250ms/bar) with rubato acoustic timestamps + empty measure 1 gap
  const notes = [
    { measure_index: 0, beat_position: 0.5, duration_beats: 0.5, pitch_midi: 64, string_index: 1, fret: 0, _startMs: 520 },
    { measure_index: 2, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 59, string_index: 2, fret: 0, _startMs: 4950 },
    { measure_index: 3, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 68, string_index: 1, fret: 4, _startMs: 7100 },
  ];
  const timeline = buildMeasureTimeline(notes, 80, "3/4", true, {
    has_repeats: false,
    repeat_block_count: 0,
    consecutive_repeat_count: 0,
    folded_measure_count: 0,
    unified_note_count: 0,
    blocks: [],
  }, 9500);

  assert.equal(timeline.length, 4);
  assert.equal(timeline[0].startMs, 0);
  for (let i = 0; i < timeline.length; i++) {
    assert.equal(timeline[i].visualBarIndex, i);
    assert.ok(timeline[i].endMs > timeline[i].startMs);
    if (i > 0) {
      assert.equal(timeline[i].startMs, timeline[i - 1].endMs);
    }
  }

  let prevScore = -1;
  for (let t = 0; t <= 9600; t += 110) {
    const pos = lookupCursorPosition(timeline, t);
    const score = pos.measureIndex + pos.measureFraction;
    assert.ok(score >= prevScore - 1e-9, `Cursor regressed at t=${t}: ${prevScore} -> ${score}`);
    prevScore = score;
  }

  // Also test genuine consecutive repeat folding when foldRepeats=true vs false
  const repNotes = [
    { measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 64, string_index: 1, fret: 0 },
    { measure_index: 1, beat_position: 0, duration_beats: 1, pitch_midi: 64, string_index: 1, fret: 0 },
    { measure_index: 2, beat_position: 0, duration_beats: 1, pitch_midi: 69, string_index: 1, fret: 5 },
  ];
  const repSummary = {
    has_repeats: true,
    repeat_block_count: 1,
    consecutive_repeat_count: 1,
    folded_measure_count: 1,
    unified_note_count: 1,
    blocks: [{ start_measure: 0, end_measure: 0, length: 1, repeat_count: 2, similarity: 1.0, is_consecutive: true }],
  };
  const foldedTl = buildMeasureTimeline(repNotes, 84, "3/4", true, repSummary);
  assert.equal(foldedTl[0].visualBarIndex, 0);
  assert.equal(foldedTl[1].visualBarIndex, 0);
  assert.equal(foldedTl[2].visualBarIndex, 1);

  const unfoldedTl = buildMeasureTimeline(repNotes, 84, "3/4", false, repSummary);
  assert.deepEqual(unfoldedTl.map((e) => e.visualBarIndex), [0, 1, 2]);
});

test("Open D and Half-Step Down (Eb) presets and flat enharmonics generate valid AlphaTex tunings", () => {
  assert.equal(noteNameToMidi("Eb2"), 39);
  assert.equal(noteNameToMidi("Db3"), 49);
  assert.equal(noteNameToMidi("Bb3"), 58);

  assert.deepEqual(TUNING_PRESET_MAP["Open D"], ["D2", "A2", "D3", "F#3", "A3", "D4"]);
  assert.deepEqual(TUNING_PRESET_MAP["Half-Step Down (Eb)"], ["D#2", "G#2", "C#3", "F#3", "A#3", "D#4"]);

  const noteOpenD = [
    { measure_index: 0, beat_position: 0, duration_beats: 1.0, pitch_midi: 38, string_index: 6, fret: 0 },
  ];
  const texOpenD = generateAlphaTex(noteOpenD, "Open D Test", 96, "4/4", TUNING_PRESET_MAP["Open D"], 0);
  assert.match(texOpenD, /\\tuning D4 A3 F#3 D3 A2 D2/);

  const noteEb = [
    { measure_index: 0, beat_position: 0, duration_beats: 1.0, pitch_midi: 39, string_index: 6, fret: 0 },
  ];
  const texEb = generateAlphaTex(noteEb, "Eb Test", 96, "4/4", TUNING_PRESET_MAP["Half-Step Down (Eb)"], 0);
  assert.match(texEb, /\\tuning D#4 A#3 F#3 C#3 G#2 D#2/);
});

test("AR5-8U pin anchor helpers match timestamp/grid, upsert/remove, filter compatible tuning/capo, and snapshot history", () => {
  const n1 = {
    measure_index: 0,
    beat_position: 1.5,
    duration_beats: 0.5,
    pitch_midi: 64,
    string_index: 2,
    fret: 5,
    raw_start_time_sec: 1.25,
  };
  let pins = upsertPinAnchor([], n1);
  assert.equal(pins.length, 1);

  // Survives measure/beat shift via raw_start_time_sec match
  assert.equal(
    findMatchingPinIndex(pins, {
      measure_index: 2,
      beat_position: 0.0,
      pitch_midi: 64,
      raw_start_time_sec: 1.255,
    }),
    0
  );

  // Upsert updates existing pin coordinate cleanly without duplicate entry
  pins = upsertPinAnchor(pins, { ...n1, string_index: 3, fret: 9 });
  assert.equal(pins.length, 1);
  assert.equal(pins[0].string_index, 3);
  assert.equal(pins[0].fret, 9);

  // Filter compatible pins across Drop D vs Capo 2 vs Open G
  assert.equal(filterCompatiblePins(pins, TUNING_PRESET_MAP["Drop D"], 0).length, 1);
  assert.equal(filterCompatiblePins(pins, TUNING_PRESET_MAP.Standard, 2).length, 0);

  // History snapshot deep-clones pinnedAnchors cleanly
  const snapStack = pushHistorySnapshot([], { notes: [n1], trackName: "Pin Test", pinnedAnchors: pins });
  assert.equal(snapStack[0].pinnedAnchors?.length, 1);
  pins = removePinAnchor(pins, n1);
  assert.equal(pins.length, 0);
  assert.equal(snapStack[0].pinnedAnchors?.length, 1);
});

test("AR-6 estimateTranscriptionSeconds handles piano presets cleanly", () => {
  assert.equal(estimateTranscriptionSeconds(20, "piano"), 10);
  assert.equal(estimateTranscriptionSeconds(20, "piano_crnn"), 10);
  assert.equal(estimateTranscriptionSeconds(20, "piano_fast"), 10);
});

test("Rolled chord arpeggio_up/arpeggio_down emit AlphaTex ad/au and parse to BrushType", () => {
  const arpNotes = [
    // Beat 0: rolled upward (low->high -> AlphaTex {ad} = upward arrow in AlphaTab)
    { measure_index: 0, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 48, string_index: 5, fret: 3, stroke_direction: "arpeggio_up" },
    { measure_index: 0, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 52, string_index: 4, fret: 2, stroke_direction: "arpeggio_up" },
    { measure_index: 0, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 60, string_index: 2, fret: 1, stroke_direction: "arpeggio_up" },
    // Beat 1: rolled downward (high->low -> AlphaTex {au} = downward arrow in AlphaTab)
    { measure_index: 0, beat_position: 1.0, duration_beats: 1.0, pitch_midi: 60, string_index: 2, fret: 1, stroke_direction: "arpeggio_down" },
    { measure_index: 0, beat_position: 1.0, duration_beats: 1.0, pitch_midi: 52, string_index: 4, fret: 2, stroke_direction: "arpeggio_down" },
    { measure_index: 0, beat_position: 1.0, duration_beats: 1.0, pitch_midi: 48, string_index: 5, fret: 3, stroke_direction: "arpeggio_down" },
  ];
  const tex = generateAlphaTex(arpNotes, "Arpeggio Test", 84, "4/4");
  assert.match(tex, /\(1\.2 2\.4 3\.5\)\{ad\}/);
  assert.match(tex, /\(1\.2 2\.4 3\.5\)\{au\}/);

  const imp = new AlphaTabImporter();
  imp.initFromString(tex, new Settings());
  const parsed = imp.readScore();
  const beats = parsed.tracks[0].staves[0].bars[0].voices[0].beats;
  assert.equal(beats[0].brushType, 4); // BrushType.ArpeggioDown -> draws upward arrow
  assert.equal(beats[1].brushType, 3); // BrushType.ArpeggioUp -> draws downward arrow
});

test("AR5-7U stripAudioExtension & estimateTranscriptionSeconds band-mix adjustment", () => {
  assert.equal(stripAudioExtension("Aerith's Theme.flac"), "Aerith's Theme");
  assert.equal(stripAudioExtension("  Recuerdos_de_la_Alhambra.mp3 "), "Recuerdos_de_la_Alhambra");
  assert.equal(stripAudioExtension("my.song.v2.WAV"), "my.song.v2");
  assert.equal(stripAudioExtension(".flac"), ".flac");

  const soloEst = estimateTranscriptionSeconds(60, "classical", false);
  const fastEst = estimateTranscriptionSeconds(60, "classical_fast", false);
  const bandEst = estimateTranscriptionSeconds(60, "classical", true);
  assert.ok(fastEst < soloEst, `Expected fast (${fastEst}s) < high precision (${soloEst}s)`);
  assert.ok(bandEst > soloEst, `Expected band mix (${bandEst}s) > solo (${soloEst}s)`);
});

test("AR5-7M applyAlphaTexMetadata & generateAlphaTex preserve composer/arranger in AlphaTab", () => {
  const baseNotes = [
    { measure_index: 0, beat_position: 0, duration_beats: 1.0, pitch_midi: 64, string_index: 1, fret: 0 },
  ];
  const texWithCredits = generateAlphaTex(
    baseNotes,
    "Aerith's Theme",
    84,
    "4/4",
    TUNING_PRESET_MAP.Standard,
    0,
    true,
    null,
    { composer: "Nobuo Uematsu", arranger: "Solo Guitar Arr." }
  );
  assert.match(texWithCredits, /\\music "Nobuo Uematsu"/);
  assert.match(texWithCredits, /\\artist "Solo Guitar Arr\."/);

  const imp = new AlphaTabImporter();
  imp.initFromString(texWithCredits, new Settings());
  const parsed = imp.readScore();
  assert.equal(parsed.title, "Aerith's Theme");
  assert.equal(parsed.music, "Nobuo Uematsu");
  assert.equal(parsed.artist, "Solo Guitar Arr.");

  const stripped = applyAlphaTexMetadata(texWithCredits, { composer: "", arranger: "Updated Arr." });
  assert.ok(!stripped.includes("\\music "));
  assert.match(stripped, /\\artist "Updated Arr\."/);
});

test("AR5-14A / AR5-14: interpolateBeatCursorX, compensateAudioLatencyMs, bestNotationDur, and toggleChordArpeggio", () => {
  // 1. Beat-coordinate cursor interpolation handles non-linear spacing (e.g. accidental/clefs padding + dense left beats)
  const wps = [
    { frac: 0.0, x: 140 },
    { frac: 0.25, x: 320 },
    { frac: 0.5, x: 390 },
  ];
  assert.equal(interpolateBeatCursorX(wps, 0.0, 100, 500), 140);
  assert.equal(interpolateBeatCursorX(wps, 0.25, 100, 500), 320);
  assert.equal(interpolateBeatCursorX(wps, 0.125, 100, 500), 230);
  assert.equal(interpolateBeatCursorX(wps, 0.75, 100, 500), 445);
  assert.equal(interpolateBeatCursorX([], 0.25, 100, 500), 200);

  // 2. Web Audio output latency compensation shifts visual clock back cleanly and clamps at [0, 120] ms
  assert.equal(compensateAudioLatencyMs(1000, 0.02, 0.03), 950);
  assert.equal(compensateAudioLatencyMs(30, 0.02, 0.03), 0);
  assert.equal(compensateAudioLatencyMs(1000, 0.10, 0.10), 880);
  assert.equal(compensateAudioLatencyMs(1000, Number.NaN, -0.5), 1000);

  // 3. bestNotationDur & generateAlphaTex suppress isolated {tu 3} and support dotted {d} in AlphaTab
  assert.deepEqual(bestNotationDur(0.36, false), { tok: "8", isTriplet: false, isDotted: false, beats: 0.5 });
  assert.deepEqual(bestNotationDur(1.5, false), { tok: "4", isTriplet: false, isDotted: true, beats: 1.5 });
  const cleanupNotes = [
    { measure_index: 0, beat_position: 0.0, duration_beats: 0.36, pitch_midi: 64, string_index: 1, fret: 0, voice: 1, is_triplet: true },
    { measure_index: 0, beat_position: 1.0, duration_beats: 1.5, pitch_midi: 60, string_index: 2, fret: 1, voice: 1 },
    { measure_index: 0, beat_position: 2.5, duration_beats: 1.38, pitch_midi: 59, string_index: 2, fret: 0, voice: 1 },
    { measure_index: 0, beat_position: 0.0, duration_beats: 3.9, pitch_midi: 45, string_index: 5, fret: 0, voice: 2 },
  ];
  const cleanupTex = generateAlphaTex(cleanupNotes, "Cleanup Frontend", 80, "4/4");
  assert.equal(cleanupTex.includes("{tu 3}"), false);
  assert.equal(cleanupTex.includes(":32"), false);
  assert.ok(cleanupTex.includes("{d}"));
  const impClean = new AlphaTabImporter();
  impClean.initFromString(cleanupTex, new Settings());
  assert.ok(impClean.readScore().masterBars.length >= 1);

  // 4. toggleChordArpeggio cycles OFF -> arpeggio_up -> arpeggio_down -> OFF on entire chord slice & ignores singletons
  const single = [{ measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 64, string_index: 1, fret: 0 }];
  assert.equal(toggleChordArpeggio(single, 0), single);

  const chord = [
    { measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 45, string_index: 5, fret: 0 },
    { measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 52, string_index: 4, fret: 2 },
    { measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 60, string_index: 2, fret: 1 },
    { measure_index: 0, beat_position: 2, duration_beats: 1, pitch_midi: 64, string_index: 1, fret: 0 },
  ];
  const up = toggleChordArpeggio(chord, 1);
  assert.deepEqual(up.slice(0, 3).map((n) => n.stroke_direction), ["arpeggio_up", "arpeggio_up", "arpeggio_up"]);
  assert.equal(up[3].stroke_direction, undefined);
  assert.ok(generateAlphaTex(up, "Arp Up", 72, "4/4").includes("ad}"));

  const down = toggleChordArpeggio(up, 0);
  assert.deepEqual(down.slice(0, 3).map((n) => n.stroke_direction), ["arpeggio_down", "arpeggio_down", "arpeggio_down"]);
  assert.ok(generateAlphaTex(down, "Arp Down", 72, "4/4").includes("au}"));

  const off = toggleChordArpeggio(down, 2);
  assert.deepEqual(off.slice(0, 3).map((n) => n.stroke_direction), [undefined, undefined, undefined]);
});

test("AR5-15: alphaTabStringToGuitarString, matchAlphaTabNoteToIndex, enharmonic Mode 1, and pitch-correction Mode 2", () => {
  // 1. AlphaTab 1..6 (bottom-to-top) -> Guitar 6..1 (top-to-bottom)
  assert.equal(alphaTabStringToGuitarString(6), 1);
  assert.equal(alphaTabStringToGuitarString(5), 2);
  assert.equal(alphaTabStringToGuitarString(4), 3);
  assert.equal(alphaTabStringToGuitarString(3), 4);
  assert.equal(alphaTabStringToGuitarString(2), 5);
  assert.equal(alphaTabStringToGuitarString(1), 6);

  // 2. matchAlphaTabNoteToIndex selects exact measure, beat, string, fret
  const sampleNotes = [
    { measure_index: 0, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 64, string_index: 1, fret: 0 },
    { measure_index: 0, beat_position: 0.0, duration_beats: 1.0, pitch_midi: 52, string_index: 4, fret: 2 },
    { measure_index: 0, beat_position: 1.0, duration_beats: 1.0, pitch_midi: 60, string_index: 2, fret: 1 },
    { measure_index: 1, beat_position: 2.0, duration_beats: 1.0, pitch_midi: 55, string_index: 3, fret: 0 },
  ];
  assert.equal(matchAlphaTabNoteToIndex(sampleNotes, { measureIndex: 0, beatPosition: 0.0, stringIndex: 4, fret: 2 }), 1);
  assert.equal(matchAlphaTabNoteToIndex(sampleNotes, { measureIndex: 0, beatPosition: 1.0, stringIndex: 2, fret: 1 }), 2);
  assert.equal(matchAlphaTabNoteToIndex(sampleNotes, { measureIndex: 1, beatPosition: 2.0, stringIndex: 3, fret: 0 }), 3);
  assert.equal(matchAlphaTabNoteToIndex(sampleNotes, { measureIndex: 9, beatPosition: 0.0 }), -1);

  // 3. Mode 1: getSamePitchFingeringOptions finds all playable enharmonic positions for E4 (64)
  const std1to6 = [64, 59, 55, 50, 45, 40];
  const optsE4 = getSamePitchFingeringOptions(64, std1to6, 24);
  assert.deepEqual(
    optsE4.map((o) => ({ s: o.stringIndex, f: o.fret, ok: o.playable, open: o.isOpen })),
    [
      { s: 1, f: 0, ok: true, open: true },
      { s: 2, f: 5, ok: true, open: false },
      { s: 3, f: 9, ok: true, open: false },
      { s: 4, f: 14, ok: true, open: false },
      { s: 5, f: 19, ok: true, open: false },
      { s: 6, f: 24, ok: true, open: false },
    ]
  );

  // Mode 1 for E2 (40): only string 6 fret 0 is playable
  const optsE2 = getSamePitchFingeringOptions(40, std1to6, 24);
  assert.deepEqual(optsE2.filter((o) => o.playable).map((o) => o.stringIndex), [6]);

  // 4. Mode 2: adjustNotePitchSemitones handles +-1, +-12 octave with cross-string migration & range guard
  const shiftedOctDown = adjustNotePitchSemitones(sampleNotes, 0, -12, std1to6, 24);
  assert.equal(shiftedOctDown[0].pitch_midi, 52);
  assert.ok(shiftedOctDown[0].string_index >= 2 && shiftedOctDown[0].fret >= 0);
  assert.equal(std1to6[shiftedOctDown[0].string_index - 1] + shiftedOctDown[0].fret, 52);

  // Cannot go -12 below E2 (40 -> 28 out of compass) -> returns immutable original array
  const lowArr = [{ measure_index: 0, beat_position: 0, duration_beats: 1, pitch_midi: 40, string_index: 6, fret: 0 }];
  assert.equal(adjustNotePitchSemitones(lowArr, 0, -12, std1to6, 24), lowArr);

  // Direct fret update synchronizes pitch_midi
  const direct = setNoteDirectFret(sampleNotes, 0, 7, std1to6, 24);
  assert.equal(direct[0].fret, 7);
  assert.equal(direct[0].pitch_midi, 71);

  // 5. Floating editor position clamp & smart non-obstructive placement
  const clamped = clampFloatingPanelPosition(5000, 5000, 368, 330, 1400, 900, 120);
  assert.deepEqual(clamped, { x: 1020, y: 450 });
  assert.deepEqual(clampFloatingPanelPosition(-50, -20, 368, 330, 1400, 900, 120), { x: 12, y: 12 });

  // Below bar when space is sufficient
  const belowPos = computeSmartPopoverPosition({
    clickClientX: 220,
    clickClientY: 160,
    barTopClient: 80,
    barBottomClient: 310,
    panelWidth: 368,
    panelHeight: 330,
    viewportWidth: 1280,
    viewportHeight: 800,
    bottomReserve: 120,
  });
  assert.ok(belowPos.y >= 324, `Expected below bar (>= 324), got y=${belowPos.y}`);

  // Opposite bottom corner when compact viewport prevents above/below clearance
  const cornerRight = computeSmartPopoverPosition({
    clickClientX: 220,
    clickClientY: 160,
    barTopClient: 20,
    barBottomClient: 320,
    panelWidth: 368,
    panelHeight: 330,
    viewportWidth: 1280,
    viewportHeight: 720,
    bottomReserve: 120,
  });
  assert.ok(cornerRight.x > 600, `Expected opposite right corner (> 600), got x=${cornerRight.x}`);
});

