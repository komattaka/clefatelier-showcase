"""
Music Theory and Enharmonic Spelling Module (Phase 2.67.4)
Implements Krumhansl-Schmuckler Key Signature estimation and proper enharmonic spelling.
"""

from typing import List, Tuple
import math

class KrumhanslSchmuckler:
    """Estimates the Key Signature of a piece using the Krumhansl & Kessler (1990) profiles."""
    
    # Exact K&K (1990) weights
    MAJOR_WEIGHTS = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
    MINOR_WEIGHTS = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
    
    PITCH_CLASS_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
    PITCH_CLASS_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
    
    def __init__(self):
        self.pcp = [0.0] * 12 # Pitch Class Profile
        
    def add_note(self, pitch_midi: int, duration_beats: float, velocity: float):
        """
        Accumulates the pitch class profile.
        Weight is duration * velocity to prioritize long/loud notes (e.g. chords) over passing notes.
        """
        pitch_class = pitch_midi % 12
        weight = duration_beats * velocity
        self.pcp[pitch_class] += weight
        
    def _pearson_correlation(self, x: List[float], y: List[float]) -> float:
        """Calculates the Pearson correlation coefficient between two lists."""
        n = len(x)
        if n == 0 or sum(x) == 0:
            return 0.0
            
        mean_x = sum(x) / n
        mean_y = sum(y) / n
        
        numerator = sum((xi - mean_x) * (yi - mean_y) for xi, yi in zip(x, y))
        den_x = sum((xi - mean_x) ** 2 for xi in x)
        den_y = sum((yi - mean_y) ** 2 for yi in y)
        
        if den_x == 0 or den_y == 0:
            return 0.0
            
        return numerator / math.sqrt(den_x * den_y)
        
    def estimate_key(self) -> str:
        """
        Correlates the accumulated PCP against all 24 possible keys and returns the best match.
        Returns a string like "G Major" or "E Minor".
        """
        if sum(self.pcp) == 0:
            return "C Major" # Default fallback
            
        best_correlation = -2.0
        best_key = "C Major"
        
        for i in range(12):
            # Shift the weights so that 'i' is the tonic
            shifted_major = self.MAJOR_WEIGHTS[-i:] + self.MAJOR_WEIGHTS[:-i]
            shifted_minor = self.MINOR_WEIGHTS[-i:] + self.MINOR_WEIGHTS[:-i]
            
            corr_major = self._pearson_correlation(self.pcp, shifted_major)
            corr_minor = self._pearson_correlation(self.pcp, shifted_minor)
            
            # Use flat names for natural flat keys to ensure canonical naming
            # C, Db, D, Eb, E, F, Gb/F#, G, Ab, A, Bb, B
            # Sharp prefered for: C, G, D, A, E, B, F#
            # Flat prefered for: F, Bb, Eb, Ab, Db, Gb
            if i in [1, 3, 8, 10]: # C#/Db -> Db, D#/Eb -> Eb, G#/Ab -> Ab, A#/Bb -> Bb
                tonic_name = self.PITCH_CLASS_NAMES_FLAT[i]
            elif i == 6:
                # F# Major is more common than Gb Major in guitar music
                tonic_name = "F#"
            else:
                tonic_name = self.PITCH_CLASS_NAMES_SHARP[i]
                
            if corr_major > best_correlation:
                best_correlation = corr_major
                best_key = f"{tonic_name} Major"
                
            # For minor keys: 
            # Sharp prefered: A, E, B, F#, C#, G#, D#
            # Flat prefered: D, G, C, F, Bb, Eb
            if i in [3, 10]: # D#/Eb -> Eb (Eb minor), A#/Bb -> Bb minor
                tonic_name_minor = self.PITCH_CLASS_NAMES_FLAT[i]
            elif i in [1, 6, 8]: # C# minor, F# minor, G# minor are more common
                tonic_name_minor = self.PITCH_CLASS_NAMES_SHARP[i]
            else:
                tonic_name_minor = self.PITCH_CLASS_NAMES_SHARP[i]
                
            if corr_minor > best_correlation:
                best_correlation = corr_minor
                best_key = f"{tonic_name_minor} Minor"
                
        return best_key


def spell_pitch(pitch_midi: int, key_signature: str) -> str:
    """
    Translates an integer MIDI pitch into a correctly spelled note name (e.g. D# vs Eb)
    based on the detected key signature.
    """
    pitch_class = pitch_midi % 12
    octave = (pitch_midi // 12) - 1
    
    # Define which keys use sharps and which use flats
    # Sharp Keys (Major): C, G, D, A, E, B, F#, C#
    # Sharp Keys (Minor): A, E, B, F#, C#, G#, D#
    # Flat Keys (Major): F, Bb, Eb, Ab, Db, Gb, Cb
    # Flat Keys (Minor): D, G, C, F, Bb, Eb, Ab
    
    flat_keys = [
        "F Major", "Bb Major", "Eb Major", "Ab Major", "Db Major", "Gb Major", "Cb Major",
        "D Minor", "G Minor", "C Minor", "F Minor", "Bb Minor", "Eb Minor", "Ab Minor"
    ]
    
    if key_signature in flat_keys:
        names = KrumhanslSchmuckler.PITCH_CLASS_NAMES_FLAT
    else:
        # Default to sharps for sharp keys and unknown keys
        names = KrumhanslSchmuckler.PITCH_CLASS_NAMES_SHARP
        
    return f"{names[pitch_class]}{octave}"
