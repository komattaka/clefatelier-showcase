/* eslint-disable @typescript-eslint/no-require-imports */
const path = require('node:path');
const fs = require('node:fs');
const alphaTab = require('@coderline/alphatab');

function validateAlphaTex(label, tex) {
  console.log(`\n--- Validating AlphaTex: ${label} ---`);
  const settings = new alphaTab.Settings();
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
    Buffer.from(tex, 'utf8'),
    settings
  );
  if (!score || !score.tracks || score.tracks.length === 0) {
    throw new Error(`AlphaTab parsed empty score for ${label}`);
  }
  console.log(
    `[PASS] ${label}: title="${score.title}", tempo=${score.tempo}, tracks=${score.tracks.length}, bars=${score.masterBars.length}`
  );
}

// 1. Standard 2-voice guitar with harmonics, ties, and rolled arpeggio
validateAlphaTex(
  '2-Voice + Harmonics + Ties + Arpeggio',
  [
    '\\title "ClefAtelier Synthetic Guitar Etude"',
    '\\tempo 90',
    '\\ts 3 4',
    '.',
    '\\track "Classical Guitar"',
    '\\staff{score tabs}',
    '\\voice',
    ':8 (0.1{ad} 0.2 0.3) 3.1 2.2 0.1{nh} :4 0.1{t} | :8 5.1{ah 19} 3.1 2.1 :4 r',
    '\\voice',
    ':2 0.6 :4 2.5 | :2 3.5 :4 r',
  ].join('\n')
);

// 2. Drop D + Capo 2 + Repeat barlines
validateAlphaTex(
  'Drop D + Capo 2 + Repeats',
  [
    '\\title "Drop D Capo Repeat Check"',
    '\\tempo 84',
    '\\ts 4 4',
    '\\tuning E4 B3 G3 D3 A2 D2',
    '\\capo 2',
    '.',
    '\\track "Guitar"',
    '\\ro :4 0.6 2.5 0.4 0.3 | :2 0.1 :2 r \\rc 2',
  ].join('\n')
);

// 3. Compound 6/8 empty rest & triadic chord
validateAlphaTex(
  'Compound 6/8 Check',
  [
    '\\title "Compound 6/8 Check"',
    '\\tempo 80',
    '\\ts 6 8',
    '.',
    '\\track "Guitar"',
    ':8 (0.1 1.2 2.3) 0.1 1.2 2.3 0.1 1.2 | :2 r{d}',
  ].join('\n')
);

// 4. Piano Grand Staff (Treble + Bass)
validateAlphaTex(
  'Piano Grand Staff Check',
  [
    '\\title "ClefAtelier Synthetic Piano Etude"',
    '\\tempo 96',
    '\\ts 4 4',
    '.',
    '\\track "Piano"',
    '\\staff{score} \\tuning piano',
    '\\clef G2',
    ':4 C4 E4 G4 C5 | :2 G4 :2 E4',
    '\\staff{score} \\tuning piano',
    '\\clef F4',
    ':2 C3 :2 G2 | :1 C3',
  ].join('\n')
);

console.log('\n[SUCCESS] All 4 showcase AlphaTex checks passed!');
