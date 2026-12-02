export type JobStatus =
  | "QUEUED"
  | "SEPARATING"
  | "TRANSCRIBING"
  | "OPTIMIZING"
  | "COMPLETED"
  | "FAILED";

export interface CapoScoreEntry {
  capo: number;
  score: number;
  open_ratio: number;
  low_pos_ratio: number;
  str6_low_fret_count: number;
  out_of_range_ratio?: number;
  mean_fret?: number;
}

export interface TuningAnalysis {
  current_tuning: string[];
  current_tuning_name: string;
  current_capo: number;
  drop_d_recommended: boolean;
  drop_d_reason: string;
  recommended_tuning: string[];
  recommended_tuning_name: string;
  recommended_capo: number;
  capo_reason: string;
  has_recommendation: boolean;
  str6_low_fret_count: number;
  sub_e2_count: number;
  open_string_ratio_current: number;
  open_string_ratio_recommended: number;
  capo_scores?: CapoScoreEntry[];
}

export interface RepeatBlockInfo {
  start_measure: number;
  end_measure: number;
  length: number;
  repeat_count: number;
  similarity: number;
  is_consecutive: boolean;
}

export interface RepeatSummary {
  has_repeats: boolean;
  repeat_block_count: number;
  consecutive_repeat_count: number;
  folded_measure_count: number;
  unified_note_count: number;
  blocks: RepeatBlockInfo[];
}

export interface NoteEvent {
  measure_index: number;
  canonical_measure_index?: number;
  folded_measure_index?: number;
  beat_position: number;
  duration_beats?: number;
  pitch_midi: number;
  string_index: number;
  fret: number;
  voice?: number;
  staff?: number;
  tie_start?: boolean;
  tie_stop?: boolean;
  is_triplet?: boolean;
  is_harmonic?: boolean;
  harmonic_type?: "natural" | "artificial" | null;
  harmonic_fret?: number | null;
  chord_symbol?: string | null;
  stroke_direction?: string | null;
  start_time_ms?: number;
  duration_ms?: number;
  raw_start_time_sec?: number;
  raw_duration_sec?: number;
}

export interface JobState {
  jobId: string;
  job_id?: string;
  title?: string;
  status: JobStatus;
  instrument: string;
  instrumentProfile?: string;
  progress: number;
  audioPath: string;
  gp5Url?: string;
  midiUrl?: string;
  musicxmlUrl?: string;
  jsonUrl?: string;
  alphaTex?: string;
  alphaTexUnfolded?: string;
  notes?: NoteEvent[];
  pedal_events?: Array<{ onset: number; offset: number }>;
  bpm?: number;
  time_signature?: string;
  key_signature?: string;
  chords?: string[];
  sourceType?: "solo" | "band_mix";
  noteCount?: number;
  tuning: string[];
  tuningName?: string;
  capo: number;
  tuningAnalysis?: TuningAnalysis | null;
  repeatSummary?: RepeatSummary | null;
  harmonicsCount?: number;
  errorMessage?: string | null;
}

export interface PinnedNoteAnchor {
  measure_index: number;
  beat_position: number;
  pitch_midi: number;
  string_index: number;
  fret: number;
  raw_start_time_sec?: number;
}
