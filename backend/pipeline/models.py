"""
Core Domain Data Models & Music Representation for Guitar Transcription
Uses standard library dataclasses for zero-dependency, deterministic cross-platform execution.
"""

import re
from typing import List, Optional, Dict, Any
from dataclasses import dataclass, field, asdict
from enum import Enum

# Standard Tuning MIDI numbers (String 6 to 1: E2, A2, D3, G3, B3, E4)
STANDARD_TUNING_MIDI = [40, 45, 50, 55, 59, 64]

NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
_FLAT_TO_SHARP = {"DB": "C#", "EB": "D#", "GB": "F#", "AB": "G#", "BB": "A#"}

def midi_to_note_name(midi_number: int) -> str:
    """Converts a MIDI number (e.g. 60) to pitch name (e.g. 'C4')."""
    note = NOTE_NAMES[midi_number % 12]
    octave = (midi_number // 12) - 1
    return f"{note}{octave}"

def note_name_to_midi(note_name: str) -> int:
    """Converts a pitch name (e.g. 'E2', 'Eb2', 'C4') to MIDI number."""
    m = re.match(r"^\s*([A-Ga-g][#bB]?)(-?\d+)\s*$", str(note_name))
    if not m:
        raise ValueError(f"Invalid note name: {note_name!r}")
    name = _FLAT_TO_SHARP.get(m.group(1).upper(), m.group(1).upper())
    octave = int(m.group(2))
    idx = NOTE_NAMES.index(name)
    return (octave + 1) * 12 + idx

class BendType(str, Enum):
    NONE = "none"
    HALF = "half"            # +0.5 semitone / 1/2 step
    FULL = "full"            # +1.0 semitone / 1 step
    ONE_AND_HALF = "1.5"     # +1.5 semitones / 1.5 steps

class SlideType(str, Enum):
    NONE = "none"
    LEGATO = "legato"        # Legato slide into next note
    SHIFT = "shift"          # Shift slide with re-pick

class LegatoType(str, Enum):
    NONE = "none"
    HAMMER_ON = "hammer_on"
    PULL_OFF = "pull_off"

@dataclass
class RawNoteEvent:
    """Raw pitch detection event from basic-pitch / audio AMT."""
    start_time: float # In seconds
    end_time: float   # In seconds
    pitch_midi: int   # MIDI number (e.g. 60 = C4)
    velocity: float = 0.8 # 0.0 to 1.0
    pitch_bend: Optional[List[float]] = None
    spectral_centroid: Optional[float] = None
    energy_decay_time: Optional[float] = None
    is_arpeggiated: bool = False # True if part of a rolled chord cluster
    onset_energy: float = 0.8    # Attack intensity / onset probability peak (0.0 to 1.0)

@dataclass
class QuantizedNote:
    """Note mapped to musical time grid (measure, beat, duration)."""
    measure_index: int
    beat_position: float # 0.0 to time_signature.numerator (e.g., 0.0, 1.0, 1.5, etc.)
    duration_beats: float # 1.0 = quarter note, 0.5 = 8th note, 0.25 = 16th note
    pitch_midi: int
    velocity: float = 0.8
    is_rest: bool = False
    start_time_sec: float = 0.0
    duration_sec: float = 0.0
    bend: BendType = BendType.NONE
    slide: SlideType = SlideType.NONE
    legato: LegatoType = LegatoType.NONE
    is_palm_muted: bool = False
    dynamics: Optional[str] = None
    spelled_pitch: Optional[str] = None
    voice: int = 1
    tie_start: bool = False
    tie_stop: bool = False
    is_triplet: bool = False
    stroke_direction: Optional[str] = None

@dataclass
class FretPosition:
    """Physical coordinate on the guitar fretboard."""
    string_index: int # 1 (high E) to 6 (low E)
    fret: int         # 0 (open string) to 24 (or touch/stopped fret for harmonics)
    finger: int = 0   # 0 (none/open), 1 (index), 2 (middle), 3 (ring), 4 (pinky)
    is_harmonic: bool = False
    harmonic_type: Optional[str] = None  # "natural" | "artificial"
    harmonic_fret: Optional[int] = None  # Node fret (e.g., 12, 7, 5 for natural; fret+12 for artificial)

@dataclass
class FingeredNote:
    """Note with assigned physical string, fret, fingering, and articulations."""
    measure_index: int
    beat_position: float
    duration_beats: float
    pitch_midi: int
    string_index: int
    fret: int
    finger: int = 0
    velocity: float = 0.8
    is_rest: bool = False
    start_time_ms: float = 0.0
    duration_ms: float = 0.0
    raw_start_time_sec: float = 0.0
    raw_duration_sec: float = 0.0
    bend: BendType = BendType.NONE
    slide: SlideType = SlideType.NONE
    legato: LegatoType = LegatoType.NONE
    is_palm_muted: bool = False
    dynamics: Optional[str] = None
    spelled_pitch: Optional[str] = None
    voice: int = 1
    tie_start: bool = False
    tie_stop: bool = False
    is_triplet: bool = False
    chord_symbol: Optional[str] = None
    stroke_direction: Optional[str] = None
    is_harmonic: bool = False
    harmonic_type: Optional[str] = None
    harmonic_fret: Optional[int] = None
    canonical_measure_index: Optional[int] = None
    staff: int = 1

@dataclass
class TimeSignature:
    numerator: int = 4
    denominator: int = 4

    @property
    def quarter_beats_per_measure(self) -> float:
        """Measure length in quarter-note beats (e.g., 4/4->4.0, 3/4->3.0, 6/8->3.0)."""
        return float(self.numerator) * (4.0 / float(self.denominator))

@dataclass
class TuningConfig:
    name: str = "Standard"
    string_midi_notes: List[int] = field(default_factory=lambda: [64, 59, 55, 50, 45, 40]) # String 1 down to 6
    capo: int = 0

    @classmethod
    def from_note_names(cls, names: List[str], capo: int = 0) -> "TuningConfig":
        # String 6 to 1 input (e.g. ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'])
        midi_notes = [note_name_to_midi(n) + capo for n in names]
        # Invert to string 1 to 6
        return cls(name="Custom", string_midi_notes=list(reversed(midi_notes)), capo=capo)

@dataclass
class Measure:
    index: int
    time_signature: TimeSignature = field(default_factory=TimeSignature)
    bpm: float = 120.0
    start_time_ms: float = 0.0
    duration_ms: float = 2000.0
    notes: List[FingeredNote] = field(default_factory=list)
    chord_symbols: Dict[float, str] = field(default_factory=dict)
    repeat_open: bool = False
    repeat_close: int = 0
    is_folded_repeat: bool = False
    canonical_measure_index: Optional[int] = None
    staff_clefs: Dict[int, str] = field(default_factory=dict)

@dataclass
class ScoreAST:
    """Complete abstract syntax tree of the transcribed score."""
    title: str = "Transcribed Guitar Score"
    tempo_bpm: float = 120.0
    time_signature: TimeSignature = field(default_factory=TimeSignature)
    tuning: TuningConfig = field(default_factory=TuningConfig)
    key_signature: str = "C Major"
    measures: List[Measure] = field(default_factory=list)
    beat_times_sec: List[float] = field(default_factory=list)
    downbeat_times_sec: List[float] = field(default_factory=list)
    beat_unit_quarters: float = 1.0
    instrument: str = "guitar"
    pedal_events: List[Dict[str, float]] = field(default_factory=list)

    def model_dump(self) -> Dict[str, Any]:
        """Convert AST to serializable dictionary."""
        return asdict(self)
