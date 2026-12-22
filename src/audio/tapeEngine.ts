import type {
  AudioSettings,
  MeterReading,
  RedoEntry,
  TapeEngineState,
  TransportMode,
  UndoEntry,
} from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { computeWaveformPeaks } from './format';
import { playMechanicalClick, type ClickSound } from './clickFx';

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

const SHUTTLE_SPEED = 8; // Matches original deck continuous Rew / Fwd speed

function applySoftLimitSample(x: number): number {
  const threshold = 0.85;
  const abs = Math.abs(x);
  if (abs <= threshold) return x;
  const head = 1 - threshold;
  const limited = threshold + head * 0.93 * Math.tanh((abs - threshold) / head);
  return x < 0 ? -limited : limited;
}

export type EngineChangeListener = (state: TapeEngineState, reason?: string) => void;

export class TapeEngine {
  private ctx: AudioContext | null = null;
  private settings: AudioSettings = { ...DEFAULT_SETTINGS };

  // Recorded audio storage (mono PCM at native sample rate)
  private pcmSamples: Float32Array = new Float32Array(0);
  private sampleRate = 48000;
  private waveformPeaks: Float32Array = new Float32Array(360);

  // Transport state
  private mode: TransportMode = 'stopped';
  private isPaused = false;
  private position = 0;
  private lastTakeStart: number | null = null;
  private error: string | null = null;

  // Undo / Redo (single-step forgiving snapshot)
  private undoEntry: UndoEntry | null = null;
  private redoEntry: RedoEntry | null = null;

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

  // Playback graph
  private playbackSource: AudioBufferSourceNode | null = null;
  private speakerGain: GainNode | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private playStartedAtCtxTime = 0;
  private playStartedAtPos = 0;

  // Live capture accumulator
  private recordingChunks: Float32Array[] = [];
  private recordingTotalSamples = 0;
  private activeTakeStartPos = 0;
  private activeTakeStartSamples = 0;
  private activeTakeBaselineSamples: Float32Array | null = null;
  private liveTakeBuckets: number[] = [];
  private currentBucketPeak = 0;
  private currentBucketSamples = 0;
  private bucketSampleSize = 2400;

  // Timers & scratch buffers
  private shuttleTimer: ReturnType<typeof setInterval> | null = null;
  private positionTimer: ReturnType<typeof setInterval> | null = null;
  private meterBuffer = new Float32Array(1024);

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
    return {
      mode: this.mode,
      isPaused: this.isPaused,
      isMicLive: Boolean(this.micStream && this.micStream.active),
      micPermission: this.micPermission,
      position: Math.max(0, Math.min(this.position, duration)),
      duration,
      sampleRate: this.sampleRate,
      hasAudio: this.pcmSamples.length > 0 || (this.mode === 'recording' && this.recordingTotalSamples > 0),
      lastTakeStart: this.mode === 'recording' ? this.activeTakeStartPos : this.lastTakeStart,
      canUndo: this.undoEntry !== null,
      canRedo: this.redoEntry !== null,
      undoTargetPosition: this.undoEntry ? this.undoEntry.takeStartPosition : null,
      waveformPeaks: this.waveformPeaks,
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
    undoEntry: UndoEntry | null;
    redoEntry: RedoEntry | null;
  } {
    return {
      samples: this.pcmSamples,
      sampleRate: this.sampleRate,
      position: this.position,
      lastTakeStart: this.lastTakeStart,
      undoEntry: this.undoEntry,
      redoEntry: this.redoEntry,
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

  private triggerClick(sound: ClickSound): void {
    if (!this.settings.mechanicalClicks) return;
    // Never emit click sounds through the speakers while recording is active or starting
    if (this.mode === 'recording' || sound === 'record') return;
    try {
      const ctx = this.ensureContext();
      playMechanicalClick(ctx, sound);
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
    this.settings = { ...next };
    this.applySpeakerGain();
    this.updateMicProcessingChain();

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
          if (this.mode !== 'recording' || this.isPaused) return;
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
      if (this.mode !== 'recording' || this.isPaused) return;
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
    const stride = span > 64 ? Math.floor(span / 64) : 1;
    let maxAbs = 0;
    for (let i = s; i < e; i += stride) {
      const v = base[i] < 0 ? -base[i] : base[i];
      if (v > maxAbs) maxAbs = v;
    }
    return maxAbs > 1 ? 1 : maxAbs;
  }

  private computeLiveWaveformPeaks(bins = 360): Float32Array {
    const out = new Float32Array(bins);
    const base = this.activeTakeBaselineSamples ?? this.pcmSamples;
    const startSample = Math.max(0, Math.min(this.activeTakeStartSamples, base.length));
    const takeEnd = startSample + this.recordingTotalSamples;
    const totalSamples = Math.max(base.length, takeEnd);
    if (totalSamples <= 0) return out;

    const bucketSize = this.bucketSampleSize;
    const completedBuckets = this.liveTakeBuckets.length;
    const hasPartial = this.currentBucketSamples > 0;
    const step = totalSamples / bins;

    for (let b = 0; b < bins; b++) {
      const binStart = Math.floor(b * step);
      const binEnd = Math.min(totalSamples, Math.max(binStart + 1, Math.floor((b + 1) * step)));
      let peak = 0;

      // Region 1: untouched audio before the active take
      if (binStart < startSample) {
        const p = this.sampleBasePeakRange(base, binStart, Math.min(binEnd, startSample));
        if (p > peak) peak = p;
      }

      // Region 2: live captured audio inside the active take
      const liveStart = Math.max(binStart, startSample);
      const liveEnd = Math.min(binEnd, takeEnd);
      if (liveEnd > liveStart) {
        const relStart = liveStart - startSample;
        const relEnd = liveEnd - startSample;
        const bStart = Math.floor(relStart / bucketSize);
        const bEnd = Math.min(completedBuckets - 1, Math.floor((relEnd - 1) / bucketSize));
        for (let k = Math.max(0, bStart); k <= bEnd; k++) {
          const bp = this.liveTakeBuckets[k];
          if (bp > peak) peak = bp;
        }
        // Include trailing partial bucket so the rightmost live edge responds instantly
        if (hasPartial && relEnd > completedBuckets * bucketSize) {
          const partialPeak = Math.min(1, this.currentBucketPeak);
          if (partialPeak > peak) peak = partialPeak;
        }
      }

      // Region 3: untouched audio after the active take (when punching in mid-tape)
      if (binEnd > takeEnd && takeEnd < base.length) {
        const p = this.sampleBasePeakRange(base, Math.max(binStart, takeEnd), binEnd);
        if (p > peak) peak = p;
      }

      out[b] = peak;
    }

    return out;
  }

  private setWorkletActive(active: boolean): void {
    this.workletNode?.port.postMessage({ active });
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
    if (this.recordingTotalSamples === 0 || !this.activeTakeBaselineSamples) {
      this.recordingChunks = [];
      this.recordingTotalSamples = 0;
      this.activeTakeBaselineSamples = null;
      return;
    }

    const base = this.activeTakeBaselineSamples;
    const startSample = Math.max(0, Math.min(this.activeTakeStartSamples, base.length));
    const takeLen = this.recordingTotalSamples;
    const newLength = Math.max(base.length, startSample + takeLen);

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

    // Cassette splice-overwrite: preserve audio before startSample and after endSample
    const merged = new Float32Array(newLength);
    if (startSample > 0) {
      merged.set(base.subarray(0, startSample), 0);
    }
    merged.set(takeSamples, startSample);
    if (startSample + takeLen < base.length) {
      merged.set(base.subarray(startSample + takeLen), startSample + takeLen);
    }

    const takeEndPos = (startSample + takeLen) / this.sampleRate;

    // Commit single-step Undo/Redo snapshot
    this.undoEntry = {
      previousSamples: base,
      takeStartPosition: this.activeTakeStartPos,
      takeEndPosition: takeEndPos,
    };
    this.redoEntry = null;
    this.lastTakeStart = this.activeTakeStartPos;

    this.pcmSamples = merged;
    this.position = takeEndPos;
    this.waveformPeaks = computeWaveformPeaks(this.pcmSamples);

    this.recordingChunks = [];
    this.recordingTotalSamples = 0;
    this.activeTakeBaselineSamples = null;
    this.liveTakeBuckets = [];
    this.currentBucketPeak = 0;
    this.currentBucketSamples = 0;
  }

  private haltCurrentMode(commitRecording: boolean): void {
    this.clearTimers();
    this.setWorkletActive(false);
    this.stopPlaybackSource();

    if (this.mode === 'recording' && commitRecording) {
      this.mergeCapturedTake();
    } else if (this.mode === 'recording') {
      this.recordingChunks = [];
      this.recordingTotalSamples = 0;
      this.activeTakeBaselineSamples = null;
      this.liveTakeBuckets = [];
      this.currentBucketPeak = 0;
      this.currentBucketSamples = 0;
    }
  }

  play(): void {
    if (this.mode === 'playing' && !this.isPaused) return;
    if (this.pcmSamples.length === 0) return;

    const wasRecording = this.mode === 'recording';
    this.haltCurrentMode(true);
    if (!wasRecording) {
      this.triggerClick('play');
    }

    // If parked right at the end, cue back to beginning automatically
    const duration = this.getDuration();
    if (this.position >= duration - 0.05) {
      this.position = 0;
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
    const buffer = ctx.createBuffer(1, this.pcmSamples.length, this.sampleRate);
    buffer.getChannelData(0).set(this.pcmSamples);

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

    // Never emit click sounds when entering recording mode (prevents speaker click bleeding into mic)
    this.haltCurrentMode(true);

    const ok = await this.enableMic();
    if (!ok) {
      this.mode = 'stopped';
      this.applySpeakerGain();
      this.emit();
      return false;
    }

    // Prepare take snapshot anchored at current cursor position
    this.activeTakeBaselineSamples = new Float32Array(this.pcmSamples);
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

    if (!this.isPaused) {
      this.setWorkletActive(true);
      this.startRecordingTimer();
    }
    this.emit('record');
    return true;
  }

  private startRecordingTimer(): void {
    this.positionTimer = setInterval(() => {
      if (this.mode !== 'recording' || this.isPaused) return;
      this.waveformPeaks = this.computeLiveWaveformPeaks();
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
      } else if (this.mode === 'rewinding' || this.mode === 'fastForwarding') {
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
        this.applySpeakerGain();
        this.setWorkletActive(true);
        this.startRecordingTimer();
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
    this.applySpeakerGain();
    // Never emit stop click sound when finishing a recording so zero click leaks into the mic/speakers
    if (!silent && !wasRecording) {
      this.triggerClick('stop');
    }
    this.emit(hadRecording ? 'recorded' : 'stop');
  }

  toggleRewind(): void {
    if (this.mode === 'rewinding') {
      this.stop();
      return;
    }
    if (this.position <= 0) return;

    const wasRecording = this.mode === 'recording';
    this.haltCurrentMode(true);
    if (!wasRecording) {
      this.triggerClick('rew');
    }
    this.mode = 'rewinding';
    this.isPaused = false;
    this.applySpeakerGain();

    this.shuttleTimer = setInterval(() => {
      const next = this.position - SHUTTLE_SPEED / 50;
      if (next <= 0) {
        this.position = 0;
        this.clearTimers();
        this.mode = 'stopped';
        this.triggerClick('stop');
        this.emit('shuttle-end');
      } else {
        this.position = next;
        this.emit('tick');
      }
    }, 20);
    this.emit('rew');
  }

  toggleFastForward(): void {
    if (this.mode === 'fastForwarding') {
      this.stop();
      return;
    }
    const duration = this.getDuration();
    if (this.position >= duration) return;

    const wasRecording = this.mode === 'recording';
    this.haltCurrentMode(true);
    if (!wasRecording) {
      this.triggerClick('ffwd');
    }
    this.mode = 'fastForwarding';
    this.isPaused = false;
    this.applySpeakerGain();

    this.shuttleTimer = setInterval(() => {
      const maxDur = this.getDuration();
      const next = this.position + SHUTTLE_SPEED / 50;
      if (next >= maxDur) {
        this.position = maxDur;
        this.clearTimers();
        this.mode = 'stopped';
        this.triggerClick('stop');
        this.emit('shuttle-end');
      } else {
        this.position = next;
        this.emit('tick');
      }
    }, 20);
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
    if (!wasRecording) {
      this.triggerClick('rew');
    }
  }

  undoLastTake(): number | null {
    if (this.mode === 'recording') {
      this.stop(true);
    } else if (this.mode !== 'stopped') {
      this.haltCurrentMode(true);
      this.mode = 'stopped';
      this.isPaused = false;
    }

    if (!this.undoEntry) return null;

    this.triggerClick('undo');
    const currentSamples = new Float32Array(this.pcmSamples);
    const currentEnd = this.position;

    const restored = new Float32Array(this.undoEntry.previousSamples);
    const cuePos = this.undoEntry.takeStartPosition;

    this.redoEntry = {
      nextSamples: currentSamples,
      endPosition: currentEnd,
    };
    this.undoEntry = null;

    this.pcmSamples = restored;
    this.position = Math.max(0, Math.min(cuePos, this.getDuration()));
    this.waveformPeaks = computeWaveformPeaks(this.pcmSamples);
    this.lastTakeStart = this.position;
    this.applySpeakerGain();
    this.emit('undo');
    return this.position;
  }

  redoLastTake(): number | null {
    if (this.mode === 'recording') {
      this.stop(true);
    } else if (this.mode !== 'stopped') {
      this.haltCurrentMode(true);
      this.mode = 'stopped';
      this.isPaused = false;
    }

    if (!this.redoEntry) return null;

    this.triggerClick('undo');
    const previousSamples = new Float32Array(this.pcmSamples);
    const startPos = this.position;

    const restored = new Float32Array(this.redoEntry.nextSamples);
    const endPos = this.redoEntry.endPosition;

    this.undoEntry = {
      previousSamples,
      takeStartPosition: startPos,
      takeEndPosition: endPos,
    };
    this.redoEntry = null;

    this.pcmSamples = restored;
    this.position = Math.max(0, Math.min(endPos, this.getDuration()));
    this.waveformPeaks = computeWaveformPeaks(this.pcmSamples);
    this.lastTakeStart = startPos;
    this.applySpeakerGain();
    this.emit('redo');
    return this.position;
  }

  loadData(params: {
    samples: Float32Array;
    sampleRate: number;
    position?: number;
    lastTakeStart?: number | null;
    undoEntry?: UndoEntry | null;
    redoEntry?: RedoEntry | null;
  }): void {
    this.haltCurrentMode(false);
    this.mode = 'stopped';
    this.isPaused = false;

    this.sampleRate = params.sampleRate || this.ctx?.sampleRate || 48000;
    this.pcmSamples = new Float32Array(params.samples);
    const duration = this.pcmSamples.length / this.sampleRate;
    this.position = Math.max(0, Math.min(params.position ?? 0, duration));
    this.lastTakeStart = params.lastTakeStart ?? null;
    this.undoEntry = params.undoEntry ?? null;
    this.redoEntry = params.redoEntry ?? null;
    this.waveformPeaks = computeWaveformPeaks(this.pcmSamples);
    this.error = null;
    this.applySpeakerGain();
    this.emit('loaded');
  }

  clearTape(): void {
    this.haltCurrentMode(false);
    this.mode = 'stopped';
    this.isPaused = false;
    this.pcmSamples = new Float32Array(0);
    this.position = 0;
    this.lastTakeStart = null;
    this.undoEntry = null;
    this.redoEntry = null;
    this.waveformPeaks = new Float32Array(360);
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
    this.haltCurrentMode(false);
    this.releaseMicStream();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
