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
  showWaveform: true,
  lowCutEnabled: true,
  limiterEnabled: true,
  noiseReduction: true,
  mechanicalClicks: true,
};

export interface UndoEntry {
  previousSamples: Float32Array;
  takeStartPosition: number;
  takeEndPosition: number;
}

export interface RedoEntry {
  nextSamples: Float32Array;
  endPosition: number;
}

export interface SavedTapeRecord {
  id: string;
  title: string;
  sampleRate: number;
  pcmBuffer: ArrayBuffer; // Float32Array underlying bytes
  position: number;
  lastTakeStart: number | null;
  undoEntry: {
    previousBuffer: ArrayBuffer;
    takeStartPosition: number;
    takeEndPosition: number;
  } | null;
  redoEntry: {
    nextBuffer: ArrayBuffer;
    endPosition: number;
  } | null;
  settings: AudioSettings;
  updatedAt: number;
}

export interface TapeEngineState {
  mode: TransportMode;
  isPaused: boolean;
  isMicLive: boolean;
  micPermission: 'prompt' | 'granted' | 'denied';
  position: number;
  duration: number;
  sampleRate: number;
  hasAudio: boolean;
  lastTakeStart: number | null;
  canUndo: boolean;
  canRedo: boolean;
  undoTargetPosition: number | null;
  waveformPeaks: Float32Array;
  error: string | null;
}

export interface MeterReading {
  rms: number; // 0..1 linear
  peak: number; // 0..1+ linear
  source: 'mic' | 'playback' | 'none';
}

export interface TapeProjectMeta {
  filetypeVersion: number;
  format: 'silver-deck-tape';
  title: string;
  sampleRate: number;
  bitDepth: 16;
  samples: number;
  position: number;
  lastTakeStart: number | null;
  savedAt: string;
}
