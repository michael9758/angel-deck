/**
 * Synthesizes an authentic, purely mechanical cassette deck REW / FFWD transport
 * sound using Web Audio (zero vocal/cue bleed):
 *  - Soft broadband magnetic-tape ribbon rush across the guides
 *  - Subtle lower-mid plastic reel / gear chatter with organic two-LFO flutter
 *  - Very quiet pure sine DC motor hum tucked underneath for natural speed feel
 */

export type ShuttleDirection = 'rew' | 'ffwd';

const noiseBufferCache: WeakMap<AudioContext, AudioBuffer> = new WeakMap();

function getLoopingTapeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const cached = noiseBufferCache.get(ctx);
  if (cached) return cached;

  const length = Math.floor(ctx.sampleRate * 2.0);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);

  // Soft warm noise with gentle natural grain (avoids harsh digital fizz)
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.996 * b0 + white * 0.032;
    b1 = 0.980 * b1 + white * 0.04;
    b2 = 0.935 * b2 + white * 0.055;
    data[i] = (b0 + b1 + b2 + white * 0.22) * 1.15;
  }

  noiseBufferCache.set(ctx, buffer);
  return buffer;
}

export class ShuttleSoundPlayer {
  private ctx: AudioContext | null = null;
  private active = false;
  private direction: ShuttleDirection = 'ffwd';

  private masterGain: GainNode | null = null;

  // Tape ribbon rush (broadband filtered noise)
  private noiseSource: AudioBufferSourceNode | null = null;
  private rushFilter: BiquadFilterNode | null = null;
  private rushGain: GainNode | null = null;

  // Cassette shell / gear chatter (focused mid-band noise with organic spool flutter)
  private chatterFilter: BiquadFilterNode | null = null;
  private chatterGain: GainNode | null = null;
  private lfoMain: OscillatorNode | null = null;
  private lfoMainDepth: GainNode | null = null;
  private lfoFlutter: OscillatorNode | null = null;
  private lfoFlutterDepth: GainNode | null = null;

  // Quiet pure sine DC motor hum tucked underneath (no buzzy sawtooth)
  private motorOsc: OscillatorNode | null = null;
  private motorGain: GainNode | null = null;

  private cleanupTimer: ReturnType<typeof setTimeout> | null = null;

  start(params: {
    ctx: AudioContext;
    direction: ShuttleDirection;
    multiplier: 1 | 2 | 3;
    enableMechanismSound: boolean;
  }): void {
    this.stopImmediate();

    const { ctx, direction, multiplier, enableMechanismSound } = params;
    if (!enableMechanismSound) return;

    this.ctx = ctx;
    this.active = true;
    this.direction = direction;

    const now = ctx.currentTime;
    const p = this.getParams(direction, multiplier);

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(0.5, now + 0.075);
    master.connect(ctx.destination);
    this.masterGain = master;

    // Shared looped noise source for tape rush & shell chatter
    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = getLoopingTapeNoiseBuffer(ctx);
    noiseSource.loop = true;

    // 1. Magnetic tape ribbon rush across heads & guides
    const rushFilter = ctx.createBiquadFilter();
    rushFilter.type = 'bandpass';
    rushFilter.frequency.setValueAtTime(p.rushFreq * 0.65, now);
    rushFilter.frequency.exponentialRampToValueAtTime(p.rushFreq, now + 0.16);
    rushFilter.Q.setValueAtTime(0.8, now);

    const rushGain = ctx.createGain();
    rushGain.gain.setValueAtTime(p.rushLevel, now);

    noiseSource.connect(rushFilter);
    rushFilter.connect(rushGain);
    rushGain.connect(master);

    // 2. Plastic spool / gear mechanism chatter with subtle two-LFO cadence
    const chatterFilter = ctx.createBiquadFilter();
    chatterFilter.type = 'bandpass';
    chatterFilter.frequency.setValueAtTime(p.chatterFreq * 0.7, now);
    chatterFilter.frequency.exponentialRampToValueAtTime(p.chatterFreq, now + 0.16);
    chatterFilter.Q.setValueAtTime(2.0, now);

    const chatterGain = ctx.createGain();
    chatterGain.gain.setValueAtTime(p.chatterLevel, now);

    const lfoMain = ctx.createOscillator();
    lfoMain.type = 'sine';
    lfoMain.frequency.setValueAtTime(p.lfoFreq, now);
    const lfoMainDepth = ctx.createGain();
    lfoMainDepth.gain.setValueAtTime(p.chatterLevel * 0.42, now);

    // Slightly offset secondary LFO breaks up robotic regularity
    const lfoFlutter = ctx.createOscillator();
    lfoFlutter.type = 'sine';
    lfoFlutter.frequency.setValueAtTime(p.lfoFreq * 1.63, now);
    const lfoFlutterDepth = ctx.createGain();
    lfoFlutterDepth.gain.setValueAtTime(p.chatterLevel * 0.18, now);

    lfoMain.connect(lfoMainDepth);
    lfoMainDepth.connect(chatterGain.gain);
    lfoFlutter.connect(lfoFlutterDepth);
    lfoFlutterDepth.connect(chatterGain.gain);

    noiseSource.connect(chatterFilter);
    chatterFilter.connect(chatterGain);
    chatterGain.connect(master);

    // 3. Soft, warm pure-sine DC motor hum tucked low behind the tape noise
    const motorOsc = ctx.createOscillator();
    motorOsc.type = 'sine';
    motorOsc.frequency.setValueAtTime(p.motorFreq * 0.65, now);
    motorOsc.frequency.exponentialRampToValueAtTime(p.motorFreq, now + 0.18);

    const motorGain = ctx.createGain();
    motorGain.gain.setValueAtTime(p.motorLevel, now);

    motorOsc.connect(motorGain);
    motorGain.connect(master);

    noiseSource.start(now);
    lfoMain.start(now);
    lfoFlutter.start(now);
    motorOsc.start(now);

    this.noiseSource = noiseSource;
    this.rushFilter = rushFilter;
    this.rushGain = rushGain;
    this.chatterFilter = chatterFilter;
    this.chatterGain = chatterGain;
    this.lfoMain = lfoMain;
    this.lfoMainDepth = lfoMainDepth;
    this.lfoFlutter = lfoFlutter;
    this.lfoFlutterDepth = lfoFlutterDepth;
    this.motorOsc = motorOsc;
    this.motorGain = motorGain;
  }

  private getParams(direction: ShuttleDirection, multiplier: 1 | 2 | 3) {
    // Rewind sits just a touch lower/darker than fast-forward
    const dirTone = direction === 'rew' ? 0.92 : 1.04;
    const speedRatio = multiplier === 1 ? 1.0 : multiplier === 2 ? 1.38 : 1.72;
    const chatterLevel = 0.028 + (multiplier - 1) * 0.008;
    return {
      rushFreq: 2100 * dirTone * speedRatio,
      rushLevel: 0.036 + (multiplier - 1) * 0.011,
      chatterFreq: 680 * dirTone * speedRatio,
      chatterLevel,
      lfoFreq: (direction === 'rew' ? 6.2 : 6.8) * (1 + (multiplier - 1) * 0.65),
      motorFreq: 158 * dirTone * speedRatio,
      motorLevel: 0.009 + (multiplier - 1) * 0.003,
    };
  }

  updateSpeed(multiplier: 1 | 2 | 3): void {
    if (!this.active || !this.ctx) return;
    const now = this.ctx.currentTime;
    const p = this.getParams(this.direction, multiplier);

    this.rushFilter?.frequency.setTargetAtTime(p.rushFreq, now, 0.07);
    this.rushGain?.gain.setTargetAtTime(p.rushLevel, now, 0.07);

    this.chatterFilter?.frequency.setTargetAtTime(p.chatterFreq, now, 0.07);
    this.chatterGain?.gain.setTargetAtTime(p.chatterLevel, now, 0.07);

    this.lfoMain?.frequency.setTargetAtTime(p.lfoFreq, now, 0.06);
    this.lfoMainDepth?.gain.setTargetAtTime(p.chatterLevel * 0.42, now, 0.06);
    this.lfoFlutter?.frequency.setTargetAtTime(p.lfoFreq * 1.63, now, 0.06);
    this.lfoFlutterDepth?.gain.setTargetAtTime(p.chatterLevel * 0.18, now, 0.06);

    this.motorOsc?.frequency.setTargetAtTime(p.motorFreq, now, 0.07);
    this.motorGain?.gain.setTargetAtTime(p.motorLevel, now, 0.07);
  }

  stop(): void {
    if (!this.active || !this.ctx || !this.masterGain) {
      this.stopImmediate();
      return;
    }

    this.active = false;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const fadeOutSec = 0.14;

    try {
      this.rushFilter?.frequency.setTargetAtTime(850, now, 0.055);
      this.chatterFilter?.frequency.setTargetAtTime(340, now, 0.055);
      this.motorOsc?.frequency.setTargetAtTime(72, now, 0.055);
      this.lfoMain?.frequency.setTargetAtTime(2.5, now, 0.05);

      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
      this.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + fadeOutSec);
    } catch {
      // Ignore audio node state errors during teardown
    }

    if (this.cleanupTimer) clearTimeout(this.cleanupTimer);
    this.cleanupTimer = setTimeout(() => {
      this.cleanupNodes();
    }, Math.ceil((fadeOutSec + 0.04) * 1000));
  }

  stopImmediate(): void {
    if (this.cleanupTimer) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.active = false;
    this.cleanupNodes();
  }

  private cleanupNodes(): void {
    const safeStop = (node: AudioScheduledSourceNode | null) => {
      if (!node) return;
      try {
        node.stop();
      } catch {
        // Already stopped
      }
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    };

    const safeDisconnect = (node: AudioNode | null) => {
      if (!node) return;
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    };

    safeStop(this.noiseSource);
    safeStop(this.lfoMain);
    safeStop(this.lfoFlutter);
    safeStop(this.motorOsc);

    safeDisconnect(this.rushFilter);
    safeDisconnect(this.rushGain);
    safeDisconnect(this.chatterFilter);
    safeDisconnect(this.chatterGain);
    safeDisconnect(this.lfoMainDepth);
    safeDisconnect(this.lfoFlutterDepth);
    safeDisconnect(this.motorGain);
    safeDisconnect(this.masterGain);

    this.noiseSource = null;
    this.rushFilter = null;
    this.rushGain = null;
    this.chatterFilter = null;
    this.chatterGain = null;
    this.lfoMain = null;
    this.lfoMainDepth = null;
    this.lfoFlutter = null;
    this.lfoFlutterDepth = null;
    this.motorOsc = null;
    this.motorGain = null;
    this.masterGain = null;
  }
}
