export type TransportMode =
  | 'stopped'
  | 'playing'
  | 'recording'
  | 'rewinding'
  | 'fastForwarding';

export interface AudioSettings {
  micVolume: number; // 0 to 1.5 (1.0 = 100%)
  speakerVolume: number; // 0 to 1.0
  isMuted: boolean;
  showWaveform: boolean;
  lowCutEnabled: boolean; // 80 Hz rumble filter
  limiterEnabled: boolean; // Transparent zero-makeup-gain soft limiter
  noiseReduction: boolean; // Browser noise suppression & echo cancellation (AGC always off)
  mechanicalClicks: boolean; // Tactile key click sound effects (never played during recording)
}

export const DEFAULT_SETTINGS: AudioSettings = {
  micVolume: 1.0,
  speakerVolume: 0.85,
  isMuted: false,
  showWaveform: false,
  lowCutEnabled: true,
  limiterEnabled: true,
  noiseReduction: true,
  mechanicalClicks: true,
};

export const MAX_UNDO_STEPS = 10;

export interface SliceUndoEntry {
  startSample: number;
  patchSamples: Float32Array; // Audio slice to restore when applying this entry
  replacedLength: number; // Number of samples at startSample to remove when applying this entry
  prevPosition: number;
  nextPosition: number;
  prevMarkers: number[];
  nextMarkers: number[];
  prevLastTakeStart: number | null;
  nextLastTakeStart: number | null;
}

export interface SerializedSliceUndoEntry {
  startSample: number;
  patchBuffer: ArrayBuffer;
  replacedLength: number;
  prevPosition: number;
  nextPosition: number;
  prevMarkers: number[];
  nextMarkers: number[];
  prevLastTakeStart: number | null;
  nextLastTakeStart: number | null;
}

export interface SavedTapeRecord {
  id: string;
  title: string;
  sampleRate: number;
  pcmBuffer: ArrayBuffer; // Float32Array underlying bytes
  position: number;
  lastTakeStart: number | null;
  takeMarkers?: number[];
  undoStack?: SerializedSliceUndoEntry[];
  redoStack?: SerializedSliceUndoEntry[];
  settings: AudioSettings;
  updatedAt: number;
}

export interface SavedTapeMetaRecord {
  id: string;
  title: string;
  sampleRate: number;
  position: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
  settings: AudioSettings;
  updatedAt: number;
}

export interface SavedTapeAudioRecord {
  id: string;
  sampleRate: number;
  pcmBuffer: ArrayBuffer;
  undoStack: SerializedSliceUndoEntry[];
  redoStack: SerializedSliceUndoEntry[];
  updatedAt: number;
}

export interface TapeEngineState {
  mode: TransportMode;
  isPaused: boolean;
  shuttleSpeed: 1 | 2 | 3;
  isTakeSpooling: boolean;
  isMicLive: boolean;
  micPermission: 'prompt' | 'granted' | 'denied';
  position: number;
  duration: number;
  sampleRate: number;
  hasAudio: boolean;
  lastTakeStart: number | null;
  takeMarkers: number[];
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  undoTargetPosition: number | null;
  undoTargetTakeNumber: number | null;
  undoableTakeNumbers: number[];
  waveformVersion: number;
  error: string | null;
}

export interface MeterReading {
  rms: number; // 0..1 linear
  peak: number; // 0..1+ linear
  source: 'mic' | 'playback' | 'none';
}

export interface TapeProjectMeta {
  filetypeVersion: number;
  format: 'Angel-deck-tape';
  title: string;
  sampleRate: number;
  bitDepth: 16;
  samples: number;
  position: number;
  lastTakeStart: number | null;
  takeMarkers?: number[];
  savedAt: string;
}
