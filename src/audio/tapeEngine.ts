import type {
  AudioSettings,
  MeterReading,
  SliceUndoEntry,
  TapeEngineState,
  TransportMode,
} from '../types';
import { DEFAULT_SETTINGS, MAX_UNDO_STEPS } from '../types';
import { playMechanicalClick, type ClickSound } from './clickFx';
import { ShuttleSoundPlayer } from './shuttleFx';

const WORKLET_CODE = `
class SingleTrackCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = false;
    this.limiterEnabled = true;
    this.port.onmessage = (event) => {
      if (!event.data) return;
      if (typeof event.data.active === 'boolean') {
        this.active = event.data.active;
      }
      if (typeof event.data.limiterEnabled === 'boolean') {
        this.limiterEnabled = event.data.limiterEnabled;
      }
    };
  }
  process(inputs) {
    if (!this.active) return true;
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      const src = input[0];
      const chunk = new Float32Array(src.length);
      if (this.limiterEnabled) {
        // Transparent soft limiter above 0.85 (-1.4 dBFS): ZERO makeup gain, ZERO hiss boost.
        const threshold = 0.85;
        const head = 1 - threshold;
        for (let i = 0; i < src.length; i++) {
          const x = src[i];
          const abs = x < 0 ? -x : x;
          if (abs <= threshold) {
            chunk[i] = x;
          } else {
            const limited = threshold + head * 0.93 * Math.tanh((abs - threshold) / head);
            chunk[i] = x < 0 ? -limited : limited;
          }
        }
      } else {
        chunk.set(src);
      }
      this.port.postMessage(chunk, [chunk.buffer]);
    }
    return true;
  }
}
registerProcessor('single-track-capture', SingleTrackCaptureProcessor);
`;

const BASE_SHUTTLE_SPEED = 2.8; // 30% slower than previous 4x default (2.8x / 5.6x / 8.4x)
const RECORD_START_CLICK_DELAY_MS = 450; // Clears click, output buffer, room ring, & mic buffer before capture begins
const RECORD_STOP_CLICK_DELAY_MS = 85; // Lets in-flight audio buffers flush before stop click plays

const TAKE_MARKER_DEDUPE_SEC = 0.15;

function applySoftLimitSample(x: number): number {
  const threshold = 0.85;
  const abs = Math.abs(x);
  if (abs <= threshold) return x;
  const head = 1 - threshold;
  const limited = threshold + head * 0.93 * Math.tanh((abs - threshold) / head);
  return x < 0 ? -limited : limited;
}

/**
 * Losslessly replaces [startSample .. startSample + removeLength) in `current`
 * with `insertSamples`, returning both the updated buffer and the exact removed slice.
 */
function applySlicePatch(
  current: Float32Array,
  startSample: number,
  removeLength: number,
  insertSamples: Float32Array
): { next: Float32Array; removed: Float32Array } {
  const start = Math.max(0, Math.min(startSample, current.length));
  const remEnd = Math.max(start, Math.min(start + removeLength, current.length));
  const removed = current.slice(start, remEnd);
  const tailLen = current.length - remEnd;
  const next = new Float32Array(start + insertSamples.length + tailLen);
  if (start > 0) {
    next.set(current.subarray(0, start), 0);
  }
  if (insertSamples.length > 0) {
    next.set(insertSamples, start);
  }
  if (tailLen > 0) {
    next.set(current.subarray(remEnd), start + insertSamples.length);
  }
  return { next, removed };
}

function addSortedMarker(markers: number[], timeSec: number): number[] {
  const t = Math.max(0, Number(timeSec.toFixed(3)));
  if (markers.some((m) => Math.abs(m - t) <= TAKE_MARKER_DEDUPE_SEC)) {
    return [...markers];
  }
  return [...markers, t].sort((a, b) => a - b);
}

export type EngineChangeListener = (state: TapeEngineState, reason?: string) => void;

export class TapeEngine {
  private ctx: AudioContext | null = null;
  private settings: AudioSettings = { ...DEFAULT_SETTINGS };

  // Recorded audio storage (mono PCM at native sample rate)
  private pcmSamples: Float32Array = new Float32Array(0);
  private sampleRate = 48000;
  private waveformVersion = 0;

  // Transport state
  private mode: TransportMode = 'stopped';
  private isPaused = false;
  private shuttleSpeed: 1 | 2 | 3 = 1;
  private position = 0;
  private lastTakeStart: number | null = null;
  private takeMarkers: number[] = [];
  private error: string | null = null;

  // Rolling slice-based Undo / Redo (up to MAX_UNDO_STEPS = 10)
  private undoStack: SliceUndoEntry[] = [];
  private redoStack: SliceUndoEntry[] = [];

  // Mic graph (NEVER connected to destination -> always silent monitoring, zero compressor hiss)
  private micStream: MediaStream | null = null;
  private micPermission: 'prompt' | 'granted' | 'denied' = 'prompt';
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micGain: GainNode | null = null;
  private lowCutFilter: BiquadFilterNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private silentSink: GainNode | null = null;
  private workletLoaded = false;

  // Playback graph (caches one AudioBuffer until pcmSamples reference changes)
  private playbackSource: AudioBufferSourceNode | null = null;
  private cachedPlaybackBuffer: AudioBuffer | null = null;
  private cachedPlaybackSamplesRef: Float32Array | null = null;
  private cachedPlaybackRate = 0;
  private speakerGain: GainNode | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private playStartedAtCtxTime = 0;
  private playStartedAtPos = 0;

  // Live capture accumulator (no full-tape clone needed while recording)
  private recordingChunks: Float32Array[] = [];
  private recordingTotalSamples = 0;
  private activeTakeStartPos = 0;
  private activeTakeStartSamples = 0;
  private liveTakeBuckets: number[] = [];
  private currentBucketPeak = 0;
  private currentBucketSamples = 0;
  private bucketSampleSize = 2400;

  // Timers & scratch buffers
  private shuttleTimer: ReturnType<typeof setInterval> | null = null;
  private positionTimer: ReturnType<typeof setInterval> | null = null;
  private recordArmTimer: ReturnType<typeof setTimeout> | null = null;
  private postRecordClickTimer: ReturnType<typeof setTimeout> | null = null;
  private postRecordShuttleTimer: ReturnType<typeof setTimeout> | null = null;
  private takeSpoolTimer: ReturnType<typeof setInterval> | null = null;
  private isTakeSpooling = false;
  private captureAccepting = false;
  private meterBuffer = new Float32Array(1024);
  private shuttleSound = new ShuttleSoundPlayer();

  private listeners = new Set<EngineChangeListener>();

  subscribe(listener: EngineChangeListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(reason?: string): void {
    const snapshot = this.getState();
    this.listeners.forEach((fn) => fn(snapshot, reason));
  }

  getState(): TapeEngineState {
    const duration = this.getDuration();
    const topUndo = this.undoStack.length > 0 ? this.undoStack[this.undoStack.length - 1] : null;
    const findTakeNumber = (entry: SliceUndoEntry): number | null => {
      if (entry.nextLastTakeStart === null) return null;
      const targetTime = entry.nextLastTakeStart;
      // Prefer exact lookup against current takeMarkers so numbers match UI reliably
      const liveIdx = this.takeMarkers.findIndex((m) => Math.abs(m - targetTime) <= 0.16);
      if (liveIdx >= 0) return liveIdx + 1;
      const entryIdx = entry.nextMarkers.findIndex((m) => Math.abs(m - targetTime) <= 0.16);
      return entryIdx >= 0 ? entryIdx + 1 : null;
    };
    const undoTargetTakeNumber = topUndo ? findTakeNumber(topUndo) : null;
    const undoableTakeNumbers: number[] = [];
    for (const entry of this.undoStack) {
      const n = findTakeNumber(entry);
      if (n !== null && !undoableTakeNumbers.includes(n)) {
        undoableTakeNumbers.push(n);
      }
    }
    return {
      mode: this.mode,
      isPaused: this.isPaused,
      shuttleSpeed: this.shuttleSpeed,
      isTakeSpooling: this.isTakeSpooling,
      isMicLive: Boolean(this.micStream && this.micStream.active),
      micPermission: this.micPermission,
      position: Math.max(0, Math.min(this.position, duration)),
      duration,
      sampleRate: this.sampleRate,
      hasAudio: this.pcmSamples.length > 0 || (this.mode === 'recording' && this.recordingTotalSamples > 0),
      lastTakeStart: this.mode === 'recording' ? this.activeTakeStartPos : this.lastTakeStart,
      takeMarkers: this.takeMarkers,
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
      undoTargetPosition: topUndo ? topUndo.prevPosition : null,
      undoTargetTakeNumber,
      undoableTakeNumbers,
      waveformVersion: this.waveformVersion,
      error: this.error,
    };
  }

  getDuration(): number {
    const baseDuration = this.pcmSamples.length / this.sampleRate;
    if (this.mode === 'recording') {
      const recordedEnd =
        (this.activeTakeStartSamples + this.recordingTotalSamples) / this.sampleRate;
      return Math.max(baseDuration, recordedEnd);
    }
    return baseDuration;
  }

  getRawAudio(): {
    samples: Float32Array;
    sampleRate: number;
    position: number;
    lastTakeStart: number | null;
    takeMarkers: number[];
    undoStack: SliceUndoEntry[];
    redoStack: SliceUndoEntry[];
  } {
    return {
      samples: this.pcmSamples,
      sampleRate: this.sampleRate,
      position: this.position,
      lastTakeStart: this.lastTakeStart,
      takeMarkers: this.takeMarkers,
      undoStack: this.undoStack,
      redoStack: this.redoStack,
    };
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.sampleRate = this.ctx.sampleRate;

      // Setup playback gain + analyser -> destination
      this.speakerGain = this.ctx.createGain();
      this.playbackAnalyser = this.ctx.createAnalyser();
      this.playbackAnalyser.fftSize = 1024;
      this.playbackAnalyser.smoothingTimeConstant = 0.25;

      this.speakerGain.connect(this.playbackAnalyser);
      this.playbackAnalyser.connect(this.ctx.destination);
      this.applySpeakerGain();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private triggerClick(sound: ClickSound, onStarted?: () => void): void {
    if (!this.settings.mechanicalClicks) {
      onStarted?.();
      return;
    }
    try {
      const ctx = this.ensureContext();
      playMechanicalClick(ctx, sound, onStarted);
    } catch {
      // Ignore if audio context is unavailable
      onStarted?.();
    }
  }

  triggerDetentClick(): void {
    if (!this.settings.mechanicalClicks) return;
    // Stay silent if actively recording so notch ticks never bleed into the mic
    if (this.mode === 'recording') return;
    try {
      const ctx = this.ensureContext();
      playMechanicalClick(ctx, 'detent');
    } catch {
      // Ignore if audio context is unavailable
    }
  }

  private clearPostRecordClickTimer(): void {
    if (this.postRecordClickTimer) {
      clearTimeout(this.postRecordClickTimer);
      this.postRecordClickTimer = null;
    }
    if (this.postRecordShuttleTimer) {
      clearTimeout(this.postRecordShuttleTimer);
      this.postRecordShuttleTimer = null;
    }
  }

  private schedulePostRecordClick(sound: ClickSound): void {
    if (!this.settings.mechanicalClicks) return;
    if (this.postRecordClickTimer) {
      clearTimeout(this.postRecordClickTimer);
    }
    this.postRecordClickTimer = setTimeout(() => {
      this.postRecordClickTimer = null;
      this.triggerClick(sound);
    }, RECORD_STOP_CLICK_DELAY_MS);
  }

  private startShuttleSound(direction: 'rew' | 'ffwd', multiplier: 1 | 2 | 3): void {
    try {
      const ctx = this.ensureContext();
      this.shuttleSound.start({
        ctx,
        direction,
        multiplier,
        enableMechanismSound: this.settings.mechanicalClicks,
      });
    } catch {
      // Ignore if audio context is unavailable
    }
  }

  private applySpeakerGain(): void {
    if (!this.ctx || !this.speakerGain) return;
    const now = this.ctx.currentTime;
    const shouldSilence = this.settings.isMuted || this.mode === 'recording';
    const target = shouldSilence ? 0 : Math.max(0, Math.min(1, this.settings.speakerVolume));
    this.speakerGain.gain.cancelScheduledValues(now);
    this.speakerGain.gain.setValueAtTime(target, now);
  }

  private updateMicProcessingChain(): void {
    if (!this.ctx || !this.micGain || !this.lowCutFilter) return;
    const now = this.ctx.currentTime;
    this.micGain.gain.setTargetAtTime(
      Math.max(0, Math.min(1.5, this.settings.micVolume)),
      now,
      0.015
    );

    // Low-cut rumble filter (80 Hz Butterworth high-pass vs near-DC bypass)
    this.lowCutFilter.type = 'highpass';
    this.lowCutFilter.frequency.setTargetAtTime(
      this.settings.lowCutEnabled ? 80 : 12,
      now,
      0.02
    );
    this.lowCutFilter.Q.setTargetAtTime(0.707, now, 0.02);

    // Update transparent limiter setting inside the capture worklet (zero makeup gain)
    this.workletNode?.port.postMessage({ limiterEnabled: this.settings.limiterEnabled });
  }

  async applySettings(next: AudioSettings): Promise<void> {
    const prevNoise = this.settings.noiseReduction;
    const prevClicks = this.settings.mechanicalClicks;
    this.settings = { ...next };
    this.applySpeakerGain();
    this.updateMicProcessingChain();

    if (this.mode === 'rewinding' || this.mode === 'fastForwarding') {
      if (prevClicks !== next.mechanicalClicks) {
        this.startShuttleSound(this.mode === 'rewinding' ? 'rew' : 'ffwd', this.shuttleSpeed);
      }
    }

    // If mic noise reduction toggled while mic is active, rebuild stream cleanly
    if (prevNoise !== next.noiseReduction && this.micStream) {
      const wasRecording = this.mode === 'recording' && !this.isPaused;
      if (wasRecording) {
        this.pause();
      }
      this.releaseMicStream();
      await this.enableMic();
    }
  }

  clearError(): void {
    this.error = null;
    this.emit();
  }

  async enableMic(): Promise<boolean> {
    if (this.micStream && this.micStream.active) {
      this.ensureContext();
      return true;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      this.error = 'This browser does not support microphone recording.';
      this.micPermission = 'denied';
      this.emit();
      return false;
    }

    try {
      const ctx = this.ensureContext();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          noiseSuppression: this.settings.noiseReduction,
          echoCancellation: this.settings.noiseReduction,
          // Always keep autoGainControl off so quiet pauses between stanzas never pump room hiss up
          autoGainControl: false,
        },
      });

      this.micStream = stream;
      this.micPermission = 'granted';
      this.error = null;

      this.micSource = ctx.createMediaStreamSource(stream);
      this.micGain = ctx.createGain();
      this.lowCutFilter = ctx.createBiquadFilter();
      this.micAnalyser = ctx.createAnalyser();
      this.micAnalyser.fftSize = 1024;
      this.micAnalyser.smoothingTimeConstant = 0.2;

      // Clean direct path with NO DynamicsCompressorNode (avoids automatic makeup-gain hiss!)
      this.micSource.connect(this.micGain);
      this.micGain.connect(this.lowCutFilter);
      this.lowCutFilter.connect(this.micAnalyser);

      this.updateMicProcessingChain();
      await this.setupCaptureNode(ctx, this.micAnalyser);
      this.emit('mic-ready');
      return true;
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.micPermission = 'denied';
        this.error =
          'Microphone access is blocked. Please allow the microphone in your browser address bar, then try again.';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        this.error = 'No microphone was found. Please plug in or connect a microphone and try again.';
      } else {
        this.error = 'Could not start the microphone. Please check your audio input and try again.';
      }
      this.emit();
      return false;
    }
  }

  private async setupCaptureNode(ctx: AudioContext, sourceNode: AudioNode): Promise<void> {
    if (ctx.audioWorklet && !this.workletLoaded) {
      try {
        const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        await ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);
        this.workletLoaded = true;
      } catch {
        this.workletLoaded = false;
      }
    }

    const silentSink = ctx.createGain();
    silentSink.gain.value = 0;
    silentSink.connect(ctx.destination);
    this.silentSink = silentSink;

    if (this.workletLoaded) {
      try {
        this.workletNode = new AudioWorkletNode(ctx, 'single-track-capture');
        this.workletNode.port.postMessage({ limiterEnabled: this.settings.limiterEnabled });
        this.workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
          if (this.mode !== 'recording' || this.isPaused || !this.captureAccepting) return;
          this.appendRecordingChunk(event.data);
        };
        sourceNode.connect(this.workletNode);
        // Zero-gain sink keeps browser pulling the worklet graph silently
        this.workletNode.connect(silentSink);
        return;
      } catch {
        this.workletNode = null;
      }
    }

    // Safe fallback for environments without AudioWorklet
    const scriptNode = ctx.createScriptProcessor(2048, 1, 1);
    scriptNode.onaudioprocess = (event) => {
      if (this.mode !== 'recording' || this.isPaused || !this.captureAccepting) return;
      const input = event.inputBuffer.getChannelData(0);
      const chunk = new Float32Array(input.length);
      if (this.settings.limiterEnabled) {
        for (let i = 0; i < input.length; i++) {
          chunk[i] = applySoftLimitSample(input[i]);
        }
      } else {
        chunk.set(input);
      }
      this.appendRecordingChunk(chunk);
    };
    sourceNode.connect(scriptNode);
    scriptNode.connect(silentSink);
    this.scriptNode = scriptNode;
  }

  private appendRecordingChunk(chunk: Float32Array): void {
    this.recordingChunks.push(chunk);
    this.recordingTotalSamples += chunk.length;
    this.position = (this.activeTakeStartSamples + this.recordingTotalSamples) / this.sampleRate;

    // Track 50ms block peaks for zero-jank real-time waveform updates
    for (let i = 0; i < chunk.length; i++) {
      const abs = chunk[i] < 0 ? -chunk[i] : chunk[i];
      if (abs > this.currentBucketPeak) this.currentBucketPeak = abs;
      this.currentBucketSamples++;
      if (this.currentBucketSamples >= this.bucketSampleSize) {
        this.liveTakeBuckets.push(Math.min(1, this.currentBucketPeak));
        this.currentBucketPeak = 0;
        this.currentBucketSamples = 0;
      }
    }
  }

  private sampleBasePeakRange(base: Float32Array, start: number, end: number): number {
    const s = Math.max(0, start);
    const e = Math.min(base.length, end);
    if (e <= s) return 0;
    const span = e - s;
    const stride = span > 48 ? Math.floor(span / 48) : 1;
    let maxAbs = 0;
    for (let i = s; i < e; i += stride) {
      const v = base[i] < 0 ? -base[i] : base[i];
      if (v > maxAbs) maxAbs = v;
    }
    return maxAbs > 1 ? 1 : maxAbs;
  }

  /**
   * Computes peak bars strictly for the visible [viewStart .. viewStart + viewDuration]
   * window directly from pcmSamples (blending live capture buckets while recording).
   * Sub-millisecond even on long multi-minute recordings with zero extra RAM cache.
   */
  getWaveformWindowPeaks(viewStart: number, viewDuration: number, bins: number): Float32Array {
    const safeBins = Math.max(16, Math.min(600, Math.floor(bins)));
    const out = new Float32Array(safeBins);
    if (viewDuration <= 0) return out;

    const base = this.pcmSamples;
    const isRec = this.mode === 'recording';
    const startSample = isRec ? Math.max(0, Math.min(this.activeTakeStartSamples, base.length)) : 0;
    const takeEnd = isRec ? startSample + this.recordingTotalSamples : 0;
    const totalSamples = isRec ? Math.max(base.length, takeEnd) : base.length;
    if (totalSamples <= 0) return out;

    const winStartSample = Math.max(0, Math.floor(viewStart * this.sampleRate));
    const winSpanSamples = Math.max(1, viewDuration * this.sampleRate);
    const step = winSpanSamples / safeBins;

    const bucketSize = this.bucketSampleSize;
    const completedBuckets = this.liveTakeBuckets.length;
    const hasPartial = this.currentBucketSamples > 0;

    for (let b = 0; b < safeBins; b++) {
      const binStart = Math.floor(winStartSample + b * step);
      const binEnd = Math.floor(winStartSample + (b + 1) * step);
      if (binStart >= totalSamples) break;
      const clampedEnd = Math.min(totalSamples, Math.max(binStart + 1, binEnd));
      let peak = 0;

      if (!isRec) {
        peak = this.sampleBasePeakRange(base, binStart, clampedEnd);
      } else {
        // Region 1: untouched audio before active take
        if (binStart < startSample) {
          const p = this.sampleBasePeakRange(base, binStart, Math.min(clampedEnd, startSample));
          if (p > peak) peak = p;
        }
        // Region 2: live captured audio inside active take
        const liveStart = Math.max(binStart, startSample);
        const liveEnd = Math.min(clampedEnd, takeEnd);
        if (liveEnd > liveStart) {
          const relStart = liveStart - startSample;
          const relEnd = liveEnd - startSample;
          const bStart = Math.floor(relStart / bucketSize);
          const bEnd = Math.min(completedBuckets - 1, Math.floor((relEnd - 1) / bucketSize));
          for (let k = Math.max(0, bStart); k <= bEnd; k++) {
            const bp = this.liveTakeBuckets[k];
            if (bp > peak) peak = bp;
          }
          if (hasPartial && relEnd > completedBuckets * bucketSize) {
            const partialPeak = Math.min(1, this.currentBucketPeak);
            if (partialPeak > peak) peak = partialPeak;
          }
        }
        // Region 3: untouched audio after active take (when punching in mid-tape)
        if (clampedEnd > takeEnd && takeEnd < base.length) {
          const p = this.sampleBasePeakRange(base, Math.max(binStart, takeEnd), clampedEnd);
          if (p > peak) peak = p;
        }
      }

      out[b] = peak;
    }

    return out;
  }

  private setWorkletActive(active: boolean): void {
    this.captureAccepting = active;
    this.workletNode?.port.postMessage({ active });
  }

  private armRecordingCaptureAfterDelay(): void {
    if (this.recordArmTimer) {
      clearTimeout(this.recordArmTimer);
      this.recordArmTimer = null;
    }
    const extraLatencyMs = this.ctx
      ? Math.min(
          250,
          Math.round(((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)) * 1000)
        )
      : 0;
    const delayMs = this.settings.mechanicalClicks
      ? RECORD_START_CLICK_DELAY_MS + extraLatencyMs
      : 0;
    if (delayMs === 0) {
      this.setWorkletActive(true);
      this.startRecordingTimer();
      return;
    }
    this.recordArmTimer = setTimeout(() => {
      this.recordArmTimer = null;
      if (this.mode !== 'recording' || this.isPaused) return;
      this.setWorkletActive(true);
      this.startRecordingTimer();
    }, delayMs);
  }

  private releaseMicStream(): void {
    this.setWorkletActive(false);
    try {
      this.workletNode?.disconnect();
      this.scriptNode?.disconnect();
      this.silentSink?.disconnect();
      this.micSource?.disconnect();
      this.micGain?.disconnect();
      this.lowCutFilter?.disconnect();
      this.micAnalyser?.disconnect();
    } catch {
      // Ignore disconnect errors during rebuild
    }
    this.workletNode = null;
    this.scriptNode = null;
    this.silentSink = null;
    this.micSource = null;
    this.micGain = null;
    this.lowCutFilter = null;
    this.micAnalyser = null;

    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
  }

  private clearTimers(): void {
    if (this.shuttleTimer) {
      clearInterval(this.shuttleTimer);
      this.shuttleTimer = null;
    }
    if (this.positionTimer) {
      clearInterval(this.positionTimer);
      this.positionTimer = null;
    }
    if (this.recordArmTimer) {
      clearTimeout(this.recordArmTimer);
      this.recordArmTimer = null;
    }
    if (this.takeSpoolTimer) {
      clearInterval(this.takeSpoolTimer);
      this.takeSpoolTimer = null;
    }
    this.isTakeSpooling = false;
  }

  private stopPlaybackSource(): void {
    if (this.playbackSource) {
      try {
        this.playbackSource.onended = null;
        this.playbackSource.stop();
        this.playbackSource.disconnect();
      } catch {
        // Already stopped
      }
      this.playbackSource = null;
    }
  }

  private mergeCapturedTake(): void {
    if (this.recordingTotalSamples === 0) {
      this.recordingChunks = [];
      this.recordingTotalSamples = 0;
      this.liveTakeBuckets = [];
      this.currentBucketPeak = 0;
      this.currentBucketSamples = 0;
      return;
    }

    const base = this.pcmSamples;
    const startSample = Math.max(0, Math.min(this.activeTakeStartSamples, base.length));
    const takeLen = this.recordingTotalSamples;
    const replaceLen = Math.min(takeLen, Math.max(0, base.length - startSample));

    // Flatten captured take so we can apply clean micro-fades (zero splice pop/click)
    const takeSamples = new Float32Array(takeLen);
    let writeOffset = 0;
    for (const chunk of this.recordingChunks) {
      takeSamples.set(chunk, writeOffset);
      writeOffset += chunk.length;
    }

    const fadeSamples = Math.min(Math.floor(this.sampleRate * 0.012), Math.floor(takeLen / 4));
    for (let i = 0; i < fadeSamples; i++) {
      const gain = i / fadeSamples;
      takeSamples[i] *= gain;
      takeSamples[takeLen - 1 - i] *= gain;
    }

    const { next: merged, removed: replacedSlice } = applySlicePatch(
      base,
      startSample,
      replaceLen,
      takeSamples
    );

    const takeEndPos = (startSample + takeLen) / this.sampleRate;
    const prevMarkers = [...this.takeMarkers];
    const nextMarkers = addSortedMarker(prevMarkers, this.activeTakeStartPos);
    const prevLastTakeStart = this.lastTakeStart;
    const nextLastTakeStart = this.activeTakeStartPos;

    // Push lightweight reversible slice patch onto the rolling 10-step undo stack
    this.undoStack.push({
      startSample,
      patchSamples: replacedSlice,
      replacedLength: takeLen,
      prevPosition: this.activeTakeStartPos,
      nextPosition: takeEndPos,
      prevMarkers,
      nextMarkers,
      prevLastTakeStart,
      nextLastTakeStart,
    });
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }
    this.redoStack = [];

    this.pcmSamples = merged;
    this.position = takeEndPos;
    this.takeMarkers = nextMarkers;
    this.lastTakeStart = nextLastTakeStart;
    this.waveformVersion++;

    this.recordingChunks = [];
    this.recordingTotalSamples = 0;
    this.liveTakeBuckets = [];
    this.currentBucketPeak = 0;
    this.currentBucketSamples = 0;
  }

  private haltCurrentMode(commitRecording: boolean): void {
    this.clearTimers();
    this.shuttleSound.stop();
    this.setWorkletActive(false);
    this.stopPlaybackSource();

    if (this.mode === 'recording' && commitRecording) {
      this.mergeCapturedTake();
    } else if (this.mode === 'recording') {
      this.recordingChunks = [];
      this.recordingTotalSamples = 0;
      this.liveTakeBuckets = [];
      this.currentBucketPeak = 0;
      this.currentBucketSamples = 0;
    }
  }

  play(): void {
    if (this.mode === 'playing' && !this.isPaused) return;
    if (this.pcmSamples.length === 0) {
      if (this.mode !== 'recording') this.triggerClick('play');
      return;
    }

    const wasRecording = this.mode === 'recording';
    this.haltCurrentMode(true);
    this.shuttleSpeed = 1;
    if (wasRecording) {
      this.schedulePostRecordClick('play');
    } else {
      this.triggerClick('play');
    }

    // If parked right at the end, play the last 3 seconds and stop automatically at the end
    const duration = this.getDuration();
    if (this.position >= duration - 0.05) {
      this.position = Math.max(0, duration - 3);
    }

    this.mode = 'playing';
    this.applySpeakerGain();

    if (!this.isPaused) {
      this.startPlaybackFromCurrentPosition();
    }
    this.emit('play');
  }

  private startPlaybackFromCurrentPosition(): void {
    const ctx = this.ensureContext();
    if (!this.speakerGain || this.pcmSamples.length === 0) return;

    this.stopPlaybackSource();
    if (
      !this.cachedPlaybackBuffer ||
      this.cachedPlaybackSamplesRef !== this.pcmSamples ||
      this.cachedPlaybackRate !== this.sampleRate
    ) {
      const created = ctx.createBuffer(1, this.pcmSamples.length, this.sampleRate);
      created.getChannelData(0).set(this.pcmSamples);
      this.cachedPlaybackBuffer = created;
      this.cachedPlaybackSamplesRef = this.pcmSamples;
      this.cachedPlaybackRate = this.sampleRate;
    }
    const buffer = this.cachedPlaybackBuffer;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.speakerGain);

    const startOffset = Math.max(0, Math.min(this.position, buffer.duration));
    this.playStartedAtCtxTime = ctx.currentTime;
    this.playStartedAtPos = startOffset;

    source.onended = () => {
      if (this.mode === 'playing' && !this.isPaused && this.playbackSource === source) {
        this.clearTimers();
        this.playbackSource = null;
        this.position = this.getDuration();
        this.mode = 'stopped';
        this.triggerClick('stop');
        this.emit('ended');
      }
    };

    this.playbackSource = source;
    this.applySpeakerGain();
    source.start(0, startOffset);

    this.positionTimer = setInterval(() => {
      if (!this.ctx || this.mode !== 'playing' || this.isPaused) return;
      const elapsed = this.ctx.currentTime - this.playStartedAtCtxTime;
      this.position = Math.min(this.getDuration(), this.playStartedAtPos + elapsed);
      this.emit('tick');
    }, 50);
  }

  async record(): Promise<boolean> {
    if (this.mode === 'recording' && !this.isPaused) return true;

    this.clearPostRecordClickTimer();
    this.haltCurrentMode(true);
    this.shuttleSpeed = 1;

    const ok = await this.enableMic();
    if (!ok) {
      this.mode = 'stopped';
      this.applySpeakerGain();
      this.emit();
      return false;
    }

    // Prepare take anchored at current cursor position (zero full-tape copy)
    this.activeTakeStartPos = Math.max(0, Math.min(this.position, this.getDuration()));
    this.activeTakeStartSamples = Math.round(this.activeTakeStartPos * this.sampleRate);
    this.recordingChunks = [];
    this.recordingTotalSamples = 0;
    this.liveTakeBuckets = [];
    this.currentBucketPeak = 0;
    this.currentBucketSamples = 0;
    this.bucketSampleSize = Math.max(256, Math.round(this.sampleRate * 0.05));

    this.mode = 'recording';
    this.applySpeakerGain(); // Strictly mutes speaker output while recording

    // Play the mechanical record latch sound immediately, then delay mic capture
    // strictly after it begins (plus audio latency & decay) so nothing bleeds in.
    if (!this.isPaused) {
      this.triggerClick('record', () => {
        if (this.mode === 'recording' && !this.isPaused) {
          this.armRecordingCaptureAfterDelay();
        }
      });
    } else {
      this.triggerClick('record');
    }
    this.emit('record');
    return true;
  }

  private startRecordingTimer(): void {
    this.positionTimer = setInterval(() => {
      if (this.mode !== 'recording' || this.isPaused) return;
      this.waveformVersion++;
      this.emit('tick');
    }, 60);
  }

  pause(): void {
    const isRecMode = this.mode === 'recording';
    this.isPaused = !this.isPaused;

    if (this.isPaused) {
      this.clearTimers();
      if (this.mode === 'playing') {
        this.triggerClick('pause');
        if (this.ctx && this.playbackSource) {
          const elapsed = this.ctx.currentTime - this.playStartedAtCtxTime;
          this.position = Math.min(this.getDuration(), this.playStartedAtPos + elapsed);
        }
        this.stopPlaybackSource();
      } else if (isRecMode) {
        this.setWorkletActive(false);
        this.schedulePostRecordClick('pause');
      } else if (this.mode === 'rewinding' || this.mode === 'fastForwarding') {
        this.shuttleSound.stop();
        this.shuttleSpeed = 1;
        this.triggerClick('pause');
        this.mode = 'stopped';
      } else {
        this.triggerClick('pause');
      }
      this.applySpeakerGain();
      this.emit('pause');
    } else {
      if (this.mode === 'playing') {
        this.triggerClick('pause');
        this.startPlaybackFromCurrentPosition();
      } else if (isRecMode) {
        this.clearPostRecordClickTimer();
        this.applySpeakerGain();
        this.triggerClick('pause', () => {
          if (this.mode === 'recording' && !this.isPaused) {
            this.armRecordingCaptureAfterDelay();
          }
        });
      } else {
        this.triggerClick('pause');
      }
      this.emit('resume');
    }
  }

  stop(silent = false): void {
    const wasRecording = this.mode === 'recording';
    const hadRecording = wasRecording && this.recordingTotalSamples > 0;
    this.haltCurrentMode(true);
    this.mode = 'stopped';
    this.isPaused = false;
    this.shuttleSpeed = 1;
    this.applySpeakerGain();
    if (!silent) {
      if (wasRecording) {
        this.schedulePostRecordClick('stop');
      } else {
        this.triggerClick('stop');
      }
    }
    this.emit(hadRecording ? 'recorded' : 'stop');
  }

  toggleRewind(): void {
    if (this.mode === 'rewinding') {
      // Multi-tap / multi-click cycles 1x -> 2x -> 3x -> 1x
      this.shuttleSpeed = this.shuttleSpeed === 1 ? 2 : this.shuttleSpeed === 2 ? 3 : 1;
      this.triggerClick('rew');
      this.shuttleSound.updateSpeed(this.shuttleSpeed);
      this.emit('rew-speed');
      return;
    }
    if (this.position <= 0) {
      if (this.mode !== 'recording') this.triggerClick('rew');
      return;
    }

    const wasRecording = this.mode === 'recording';
    this.haltCurrentMode(true);
    this.mode = 'rewinding';
    this.isPaused = false;
    this.shuttleSpeed = 1;
    this.applySpeakerGain();

    if (wasRecording) {
      this.schedulePostRecordClick('rew');
      this.postRecordShuttleTimer = setTimeout(() => {
        this.postRecordShuttleTimer = null;
        if (this.mode === 'rewinding') {
          this.startShuttleSound('rew', this.shuttleSpeed);
        }
      }, RECORD_STOP_CLICK_DELAY_MS);
    } else {
      this.triggerClick('rew');
      this.startShuttleSound('rew', this.shuttleSpeed);
    }

    let lastShuttleAt = performance.now();
    this.shuttleTimer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.15, Math.max(0.005, (now - lastShuttleAt) / 1000));
      lastShuttleAt = now;
      const step = BASE_SHUTTLE_SPEED * this.shuttleSpeed * dt;
      const next = this.position - step;
      if (next <= 0) {
        this.position = 0;
        this.clearTimers();
        this.shuttleSound.stop();
        this.shuttleSpeed = 1;
        this.mode = 'stopped';
        this.triggerClick('stop');
        this.emit('shuttle-end');
      } else {
        this.position = next;
        this.emit('tick');
      }
    }, 50);
    this.emit('rew');
  }

  toggleFastForward(): void {
    if (this.mode === 'fastForwarding') {
      // Multi-tap / multi-click cycles 1x -> 2x -> 3x -> 1x
      this.shuttleSpeed = this.shuttleSpeed === 1 ? 2 : this.shuttleSpeed === 2 ? 3 : 1;
      this.triggerClick('ffwd');
      this.shuttleSound.updateSpeed(this.shuttleSpeed);
      this.emit('ffwd-speed');
      return;
    }
    const duration = this.getDuration();
    if (this.position >= duration) {
      if (this.mode !== 'recording') this.triggerClick('ffwd');
      return;
    }

    const wasRecording = this.mode === 'recording';
    this.haltCurrentMode(true);
    this.mode = 'fastForwarding';
    this.isPaused = false;
    this.shuttleSpeed = 1;
    this.applySpeakerGain();

    if (wasRecording) {
      this.schedulePostRecordClick('ffwd');
      this.postRecordShuttleTimer = setTimeout(() => {
        this.postRecordShuttleTimer = null;
        if (this.mode === 'fastForwarding') {
          this.startShuttleSound('ffwd', this.shuttleSpeed);
        }
      }, RECORD_STOP_CLICK_DELAY_MS);
    } else {
      this.triggerClick('ffwd');
      this.startShuttleSound('ffwd', this.shuttleSpeed);
    }

    let lastShuttleAt = performance.now();
    this.shuttleTimer = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.15, Math.max(0.005, (now - lastShuttleAt) / 1000));
      lastShuttleAt = now;
      const maxDur = this.getDuration();
      const step = BASE_SHUTTLE_SPEED * this.shuttleSpeed * dt;
      const next = this.position + step;
      if (next >= maxDur) {
        this.position = maxDur;
        this.clearTimers();
        this.shuttleSound.stop();
        this.shuttleSpeed = 1;
        this.mode = 'stopped';
        this.triggerClick('stop');
        this.emit('shuttle-end');
      } else {
        this.position = next;
        this.emit('tick');
      }
    }, 50);
    this.emit('ffwd');
  }

  seek(targetSeconds: number): void {
    const duration = this.getDuration();
    const clamped = Math.max(0, Math.min(targetSeconds, duration));
    if (this.mode === 'recording') {
      this.stop(true);
    }
    const wasPlaying = this.mode === 'playing' && !this.isPaused;
    this.position = clamped;
    if (wasPlaying) {
      this.startPlaybackFromCurrentPosition();
    }
    this.emit('seek');
  }

  rewindToStart(): void {
    const wasRecording = this.mode === 'recording';
    this.seek(0);
    if (wasRecording) {
      this.schedulePostRecordClick('rew');
    } else {
      this.triggerClick('rew');
    }
  }

  /**
   * Computes the target for jumping backward through take markers without mutating state.
   */
  private resolvePreviousTakeTarget(): { position: number; index: number; total: number } | null {
    const markers = this.takeMarkers;
    const duration = this.getDuration();
    if (duration <= 0 && markers.length === 0) return null;

    const currentPos = this.position;
    let targetIdx = -1;
    for (let i = markers.length - 1; i >= 0; i--) {
      if (markers[i] < currentPos - 0.25) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) {
      if (currentPos <= 0.05) return null;
      const isFirstMarkerAtStart = markers.length > 0 && markers[0] <= 0.15;
      return {
        position: 0,
        index: isFirstMarkerAtStart ? 1 : 0,
        total: markers.length,
      };
    }

    const targetPos = Math.max(0, Math.min(markers[targetIdx], duration));
    return { position: targetPos, index: targetIdx + 1, total: markers.length };
  }

  /**
   * Computes the target for jumping forward through take markers without mutating state.
   */
  private resolveNextTakeTarget(): { position: number; index: number; total: number } | null {
    const markers = this.takeMarkers;
    const duration = this.getDuration();
    if (duration <= 0 && markers.length === 0) return null;

    const currentPos = this.position;
    let targetIdx = -1;
    for (let i = 0; i < markers.length; i++) {
      if (markers[i] > currentPos + 0.25) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) {
      if (currentPos >= duration - 0.05) return null;
      return {
        position: duration,
        index: markers.length + 1,
        total: markers.length,
      };
    }

    const targetPos = Math.max(0, Math.min(markers[targetIdx], duration));
    return { position: targetPos, index: targetIdx + 1, total: markers.length };
  }

  /**
   * Computes a natural proportional spool duration (450ms..2500ms) and
   * matching reel/motor shuttle speed (1x, 2x, or 3x) from the tape distance.
   */
  private resolveTakeSpoolProfile(distanceSec: number): {
    durationMs: number;
    speed: 1 | 2 | 3;
  } {
    const safeDist = Math.max(0, distanceSec);
    const speed: 1 | 2 | 3 = safeDist >= 25 ? 3 : safeDist >= 8 ? 2 : 1;
    const durationMs = Math.round(
      Math.max(450, Math.min(2500, 400 + Math.sqrt(safeDist) * 220))
    );
    return { durationMs, speed };
  }

  /**
   * Runs a proportional directional cassette spool animation + shuttle sound,
   * then lands cleanly, plays the stop click, and executes onComplete.
   */
  private startTakeSpool(params: {
    direction: 'rew' | 'ffwd';
    targetPosition: number;
    clickSound: ClickSound;
    onComplete: () => void;
  }): void {
    const { direction, targetPosition, clickSound, onComplete } = params;
    const wasRecording = this.mode === 'recording';
    this.haltCurrentMode(true);

    const startPos = this.position;
    const maxDur = this.getDuration();
    const clampedTarget = Math.max(0, Math.min(targetPosition, maxDur));
    // Use the unclamped distance so Redo still scales with the restored take length
    const distanceSec = Math.abs(targetPosition - startPos);
    const { durationMs, speed } = this.resolveTakeSpoolProfile(distanceSec);

    this.mode = direction === 'rew' ? 'rewinding' : 'fastForwarding';
    this.isPaused = false;
    this.shuttleSpeed = speed;
    this.isTakeSpooling = true;
    this.applySpeakerGain();

    if (wasRecording) {
      this.schedulePostRecordClick(clickSound);
      this.postRecordShuttleTimer = setTimeout(() => {
        this.postRecordShuttleTimer = null;
        if (this.isTakeSpooling && (this.mode === 'rewinding' || this.mode === 'fastForwarding')) {
          this.startShuttleSound(direction, this.shuttleSpeed);
        }
      }, RECORD_STOP_CLICK_DELAY_MS);
    } else {
      this.triggerClick(clickSound);
      this.startShuttleSound(direction, this.shuttleSpeed);
    }

    const startedAt = performance.now();
    this.emit(direction === 'rew' ? 'take-spool-rew' : 'take-spool-ffwd');

    this.takeSpoolTimer = setInterval(() => {
      const elapsed = performance.now() - startedAt;
      const t = Math.max(0, Math.min(1, elapsed / durationMs));
      // Smooth cubic ease-in-out simulating inertia & gentle braking onto the take cue
      const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

      if (Math.abs(clampedTarget - startPos) > 0.001) {
        this.position = startPos + (clampedTarget - startPos) * eased;
      }

      if (t >= 1) {
        if (this.takeSpoolTimer) {
          clearInterval(this.takeSpoolTimer);
          this.takeSpoolTimer = null;
        }
        this.shuttleSound.stop();
        this.mode = 'stopped';
        this.isPaused = false;
        this.shuttleSpeed = 1;
        this.isTakeSpooling = false;
        this.position = clampedTarget;
        this.applySpeakerGain();
        this.triggerClick('stop');
        onComplete();
      } else {
        this.emit('tick');
      }
    }, 33);
  }

  /**
   * Spools backward proportionally, then lands on the previous take marker (or start).
   */
  spoolToPreviousTake(
    onComplete?: (res: { position: number; index: number; total: number }) => void
  ): boolean {
    const target = this.resolvePreviousTakeTarget();
    if (!target) return false;

    this.startTakeSpool({
      direction: 'rew',
      targetPosition: target.position,
      clickSound: 'rew',
      onComplete: () => {
        this.emit('seek');
        onComplete?.(target);
      },
    });
    return true;
  }

  /**
   * Spools forward proportionally, then lands on the next take marker (or end).
   */
  spoolToNextTake(
    onComplete?: (res: { position: number; index: number; total: number }) => void
  ): boolean {
    const target = this.resolveNextTakeTarget();
    if (!target) return false;

    this.startTakeSpool({
      direction: 'ffwd',
      targetPosition: target.position,
      clickSound: 'ffwd',
      onComplete: () => {
        this.emit('seek');
        onComplete?.(target);
      },
    });
    return true;
  }

  /**
   * Validates the undo target, spools proportionally in the appropriate direction,
   * then undoes that take and notifies onComplete.
   * Returns 'blocked' immediately if a newer overlapping take prevents undo.
   */
  spoolToUndoTake(
    targetTakeNumber: number | null,
    onComplete?: (res: { position: number; takeNumber: number; remaining: number }) => void
  ): 'started' | 'blocked' | 'none' {
    if (this.undoStack.length === 0) return 'none';

    let matchIdx = this.undoStack.length - 1;

    if (targetTakeNumber !== null && targetTakeNumber > 0) {
      const markerTime = this.takeMarkers[targetTakeNumber - 1];
      if (markerTime === undefined) return 'none';
      matchIdx = -1;
      for (let i = this.undoStack.length - 1; i >= 0; i--) {
        const e = this.undoStack[i];
        if (e.nextLastTakeStart !== null && Math.abs(e.nextLastTakeStart - markerTime) <= 0.16) {
          matchIdx = i;
          break;
        }
      }
      if (matchIdx === -1) return 'none';
    }

    const entry = this.undoStack[matchIdx];
    if (matchIdx < this.undoStack.length - 1) {
      const entryStart = entry.startSample;
      const entryEnd = entry.startSample + entry.replacedLength;
      for (let j = matchIdx + 1; j < this.undoStack.length; j++) {
        const later = this.undoStack[j];
        const laterStart = later.startSample;
        const laterEnd = later.startSample + later.replacedLength;
        if (laterStart < entryEnd && laterEnd > entryStart) {
          return 'blocked';
        }
      }
    }

    const direction: 'rew' | 'ffwd' = entry.prevPosition > this.position + 0.05 ? 'ffwd' : 'rew';
    this.startTakeSpool({
      direction,
      targetPosition: entry.prevPosition,
      clickSound: 'undo',
      onComplete: () => {
        const res = this.undoTakeByNumber(targetTakeNumber, true);
        if (res && !res.blockedByOverlap) {
          onComplete?.(res);
        } else {
          this.emit('undo');
        }
      },
    });
    return 'started';
  }

  /**
   * Spools proportionally in the appropriate direction, then restores the last undone take.
   */
  spoolToRedoTake(
    onComplete?: (res: { position: number; remaining: number }) => void
  ): boolean {
    if (this.redoStack.length === 0) return false;
    const entry = this.redoStack[this.redoStack.length - 1];
    const direction: 'rew' | 'ffwd' = entry.prevPosition < this.position - 0.05 ? 'rew' : 'ffwd';

    this.startTakeSpool({
      direction,
      targetPosition: entry.prevPosition,
      clickSound: 'undo',
      onComplete: () => {
        const res = this.redoLastTake(true);
        if (res) {
          onComplete?.(res);
        } else {
          this.emit('redo');
        }
      },
    });
    return true;
  }

  /**
   * Jumps backward through recorded take markers (wrapping around to the latest
   * marker when already at or before the earliest marker).
   */
  goToPreviousTake(): { position: number; index: number; total: number } | null {
    const target = this.resolvePreviousTakeTarget();
    if (!target) return null;
    this.seek(target.position);
    return target;
  }

  /**
   * Jumps forward through recorded take markers, then to the end of the recording.
   */
  goToNextTake(): { position: number; index: number; total: number } | null {
    const target = this.resolveNextTakeTarget();
    if (!target) return null;
    this.seek(target.position);
    return target;
  }

  /**
   * Undoes the specified take number (1-based). If it is the top undo entry,
   * pops it directly. If it is an earlier non-overlapping entry in the rolling
   * 10-step stack, removes just that take safely and shifts later offsets.
   */
  undoTakeByNumber(
    targetTakeNumber: number | null,
    silentClick = false
  ): { position: number; takeNumber: number; remaining: number; blockedByOverlap?: boolean } | null {
    if (targetTakeNumber === null || targetTakeNumber <= 0) {
      const res = this.undoLastTake(silentClick);
      return res ? { ...res, takeNumber: this.undoStack.length + 1 } : null;
    }

    const markerTime = this.takeMarkers[targetTakeNumber - 1];
    if (markerTime === undefined) {
      return null;
    }

    // Find matching entry from top down (prefer most recent recording at that marker)
    let matchIdx = -1;
    for (let i = this.undoStack.length - 1; i >= 0; i--) {
      const e = this.undoStack[i];
      if (e.nextLastTakeStart !== null && Math.abs(e.nextLastTakeStart - markerTime) <= 0.16) {
        matchIdx = i;
        break;
      }
    }
    if (matchIdx === -1) return null;

    // Fast exact path: target take is right on top of the undo stack
    if (matchIdx === this.undoStack.length - 1) {
      const res = this.undoLastTake(silentClick);
      return res ? { ...res, takeNumber: targetTakeNumber } : null;
    }

    const wasRecording = this.mode === 'recording';
    if (wasRecording) {
      this.stop(true);
    } else if (this.mode !== 'stopped') {
      this.haltCurrentMode(true);
      this.mode = 'stopped';
      this.isPaused = false;
      this.shuttleSpeed = 1;
    }

    const entry = this.undoStack[matchIdx];
    const entryStart = entry.startSample;
    const entryEnd = entry.startSample + entry.replacedLength;

    // Verify no newer undo entry overlaps this take's sample range
    for (let j = matchIdx + 1; j < this.undoStack.length; j++) {
      const later = this.undoStack[j];
      const laterStart = later.startSample;
      const laterEnd = later.startSample + later.replacedLength;
      if (laterStart < entryEnd && laterEnd > entryStart) {
        return {
          position: this.position,
          takeNumber: targetTakeNumber,
          remaining: this.undoStack.length,
          blockedByOverlap: true,
        };
      }
    }

    if (!silentClick) {
      if (wasRecording) {
        this.schedulePostRecordClick('undo');
      } else {
        this.triggerClick('undo');
      }
    }

    const { next: restored, removed: redoPatch } = applySlicePatch(
      this.pcmSamples,
      entryStart,
      entry.replacedLength,
      entry.patchSamples
    );

    const deltaSamples = entry.patchSamples.length - entry.replacedLength;
    const deltaSec = deltaSamples / this.sampleRate;

    // Remove entry and adjust any later non-overlapping stack entries
    this.undoStack.splice(matchIdx, 1);
    const markerExistedBefore = entry.prevMarkers.some(
      (m) => Math.abs(m - markerTime) <= 0.16
    );
    const adjustMarkers = (list: number[]) =>
      list
        .filter((m) => markerExistedBefore || Math.abs(m - markerTime) > 0.16)
        .map((m) => (m > markerTime + 0.16 ? Math.max(0, Number((m + deltaSec).toFixed(3))) : m));

    for (let j = matchIdx; j < this.undoStack.length; j++) {
      const later = this.undoStack[j];
      if (later.startSample >= entryEnd) {
        later.startSample = Math.max(0, later.startSample + deltaSamples);
        later.prevPosition = Math.max(0, later.prevPosition + deltaSec);
        later.nextPosition = Math.max(0, later.nextPosition + deltaSec);
        if (later.prevLastTakeStart !== null && later.prevLastTakeStart > markerTime + 0.16) {
          later.prevLastTakeStart = Math.max(0, later.prevLastTakeStart + deltaSec);
        }
        if (later.nextLastTakeStart !== null && later.nextLastTakeStart > markerTime + 0.16) {
          later.nextLastTakeStart = Math.max(0, later.nextLastTakeStart + deltaSec);
        }
      }
      later.prevMarkers = adjustMarkers(later.prevMarkers);
      later.nextMarkers = adjustMarkers(later.nextMarkers);
    }

    const prevMarkersLive = [...this.takeMarkers];
    const nextMarkersLive = adjustMarkers(prevMarkersLive);
    this.takeMarkers = nextMarkersLive;

    this.redoStack.push({
      startSample: entryStart,
      patchSamples: redoPatch,
      replacedLength: entry.patchSamples.length,
      prevPosition: entry.nextPosition,
      nextPosition: entry.prevPosition,
      prevMarkers: nextMarkersLive,
      nextMarkers: prevMarkersLive,
      prevLastTakeStart: entry.nextLastTakeStart,
      nextLastTakeStart: entry.prevLastTakeStart,
    });
    if (this.redoStack.length > MAX_UNDO_STEPS) {
      this.redoStack.shift();
    }

    this.pcmSamples = restored;
    this.lastTakeStart =
      this.takeMarkers.length > 0 ? this.takeMarkers[this.takeMarkers.length - 1] : null;
    this.position = Math.max(0, Math.min(entry.prevPosition, this.getDuration()));
    this.waveformVersion++;
    this.applySpeakerGain();
    this.emit('undo');
    return { position: this.position, takeNumber: targetTakeNumber, remaining: this.undoStack.length };
  }

  undoLastTake(silentClick = false): { position: number; remaining: number } | null {
    const wasRecording = this.mode === 'recording';
    if (wasRecording) {
      this.stop(true);
    } else if (this.mode !== 'stopped') {
      this.haltCurrentMode(true);
      this.mode = 'stopped';
      this.isPaused = false;
      this.shuttleSpeed = 1;
    }

    const entry = this.undoStack.pop();
    if (!entry) return null;

    if (!silentClick) {
      if (wasRecording) {
        this.schedulePostRecordClick('undo');
      } else {
        this.triggerClick('undo');
      }
    }

    const { next: restored, removed: redoPatch } = applySlicePatch(
      this.pcmSamples,
      entry.startSample,
      entry.replacedLength,
      entry.patchSamples
    );

    this.redoStack.push({
      startSample: entry.startSample,
      patchSamples: redoPatch,
      replacedLength: entry.patchSamples.length,
      prevPosition: entry.nextPosition,
      nextPosition: entry.prevPosition,
      prevMarkers: entry.nextMarkers,
      nextMarkers: entry.prevMarkers,
      prevLastTakeStart: entry.nextLastTakeStart,
      nextLastTakeStart: entry.prevLastTakeStart,
    });
    if (this.redoStack.length > MAX_UNDO_STEPS) {
      this.redoStack.shift();
    }

    this.pcmSamples = restored;
    this.takeMarkers = [...entry.prevMarkers];
    this.lastTakeStart = entry.prevLastTakeStart;
    this.position = Math.max(0, Math.min(entry.prevPosition, this.getDuration()));
    this.waveformVersion++;
    this.applySpeakerGain();
    this.emit('undo');
    return { position: this.position, remaining: this.undoStack.length };
  }

  redoLastTake(silentClick = false): { position: number; remaining: number } | null {
    const wasRecording = this.mode === 'recording';
    if (wasRecording) {
      this.stop(true);
    } else if (this.mode !== 'stopped') {
      this.haltCurrentMode(true);
      this.mode = 'stopped';
      this.isPaused = false;
      this.shuttleSpeed = 1;
    }

    const entry = this.redoStack.pop();
    if (!entry) return null;

    if (!silentClick) {
      if (wasRecording) {
        this.schedulePostRecordClick('undo');
      } else {
        this.triggerClick('undo');
      }
    }

    const { next: restored, removed: undoPatch } = applySlicePatch(
      this.pcmSamples,
      entry.startSample,
      entry.replacedLength,
      entry.patchSamples
    );

    this.undoStack.push({
      startSample: entry.startSample,
      patchSamples: undoPatch,
      replacedLength: entry.patchSamples.length,
      prevPosition: entry.nextPosition,
      nextPosition: entry.prevPosition,
      prevMarkers: entry.nextMarkers,
      nextMarkers: entry.prevMarkers,
      prevLastTakeStart: entry.nextLastTakeStart,
      nextLastTakeStart: entry.prevLastTakeStart,
    });
    if (this.undoStack.length > MAX_UNDO_STEPS) {
      this.undoStack.shift();
    }

    this.pcmSamples = restored;
    this.takeMarkers = [...entry.prevMarkers];
    this.lastTakeStart = entry.prevLastTakeStart;
    this.position = Math.max(0, Math.min(entry.prevPosition, this.getDuration()));
    this.waveformVersion++;
    this.applySpeakerGain();
    this.emit('redo');
    return { position: this.position, remaining: this.redoStack.length };
  }

  loadData(params: {
    samples: Float32Array;
    sampleRate: number;
    position?: number;
    lastTakeStart?: number | null;
    takeMarkers?: number[];
    undoStack?: SliceUndoEntry[];
    redoStack?: SliceUndoEntry[];
  }): void {
    this.haltCurrentMode(false);
    this.mode = 'stopped';
    this.isPaused = false;
    this.shuttleSpeed = 1;

    this.sampleRate = params.sampleRate || this.ctx?.sampleRate || 48000;
    this.pcmSamples = new Float32Array(params.samples);
    const duration = this.pcmSamples.length / this.sampleRate;
    this.position = Math.max(0, Math.min(params.position ?? 0, duration));
    this.lastTakeStart = params.lastTakeStart ?? null;
    this.takeMarkers = Array.isArray(params.takeMarkers)
      ? [...params.takeMarkers].filter((m) => Number.isFinite(m) && m >= 0 && m <= duration).sort((a, b) => a - b)
      : params.lastTakeStart !== null && params.lastTakeStart !== undefined
        ? [Math.max(0, Math.min(params.lastTakeStart, duration))]
        : [];
    this.undoStack = Array.isArray(params.undoStack) ? params.undoStack.slice(-MAX_UNDO_STEPS) : [];
    this.redoStack = Array.isArray(params.redoStack) ? params.redoStack.slice(-MAX_UNDO_STEPS) : [];
    this.waveformVersion++;
    this.error = null;
    this.applySpeakerGain();
    this.emit('loaded');
  }

  clearTape(): void {
    this.haltCurrentMode(false);
    this.mode = 'stopped';
    this.isPaused = false;
    this.shuttleSpeed = 1;
    this.pcmSamples = new Float32Array(0);
    this.cachedPlaybackBuffer = null;
    this.cachedPlaybackSamplesRef = null;
    this.position = 0;
    this.lastTakeStart = null;
    this.takeMarkers = [];
    this.undoStack = [];
    this.redoStack = [];
    this.waveformVersion++;
    this.error = null;
    this.applySpeakerGain();
    this.emit('cleared');
  }

  getMeterLevel(): MeterReading {
    const usePlayback = this.mode === 'playing' && !this.isPaused;
    const analyser = usePlayback ? this.playbackAnalyser : this.micAnalyser;
    const source: MeterReading['source'] = usePlayback
      ? 'playback'
      : this.micStream && this.micStream.active
        ? 'mic'
        : 'none';

    if (!analyser || source === 'none') {
      return { rms: 0, peak: 0, source: 'none' };
    }

    if (this.meterBuffer.length !== analyser.fftSize) {
      this.meterBuffer = new Float32Array(analyser.fftSize);
    }
    analyser.getFloatTimeDomainData(this.meterBuffer);

    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.meterBuffer.length; i++) {
      const sample = this.meterBuffer[i];
      sumSq += sample * sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }

    const rms = Math.sqrt(sumSq / this.meterBuffer.length);
    return { rms, peak, source };
  }

  dispose(): void {
    this.clearPostRecordClickTimer();
    this.shuttleSound.stopImmediate();
    this.haltCurrentMode(false);
    this.cachedPlaybackBuffer = null;
    this.cachedPlaybackSamplesRef = null;
    this.releaseMicStream();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
