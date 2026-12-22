export type ClickSound = 'play' | 'stop' | 'record' | 'pause' | 'rew' | 'ffwd' | 'undo';

let noiseBufferCache: WeakMap<AudioContext, AudioBuffer> = new WeakMap();

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const cached = noiseBufferCache.get(ctx);
  if (cached) return cached;

  const length = Math.floor(ctx.sampleRate * 0.08);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  noiseBufferCache.set(ctx, buffer);
  return buffer;
}

/**
 * Synthesizes subtle mechanical solenoid / key-latch clicks using Web Audio.
 * Connected directly to destination only (never into the mic capture bus).
 */
export function playMechanicalClick(ctx: AudioContext | null, sound: ClickSound): void {
  if (!ctx || ctx.state !== 'running') return;

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.11, now);
  master.connect(ctx.destination);

  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();

  const thump = ctx.createOscillator();
  const thumpEnv = ctx.createGain();

  switch (sound) {
    case 'record':
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(920, now);
      filter.Q.setValueAtTime(1.8, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.9, now + 0.003);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.048);

      thump.type = 'triangle';
      thump.frequency.setValueAtTime(145, now);
      thump.frequency.exponentialRampToValueAtTime(52, now + 0.045);
      thumpEnv.gain.setValueAtTime(0.65, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      break;

    case 'play':
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1350, now);
      filter.Q.setValueAtTime(2.0, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.75, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.036);

      thump.type = 'triangle';
      thump.frequency.setValueAtTime(190, now);
      thump.frequency.exponentialRampToValueAtTime(75, now + 0.035);
      thumpEnv.gain.setValueAtTime(0.45, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
      break;

    case 'stop':
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(720, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.85, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

      thump.type = 'sine';
      thump.frequency.setValueAtTime(130, now);
      thump.frequency.exponentialRampToValueAtTime(48, now + 0.03);
      thumpEnv.gain.setValueAtTime(0.55, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
      break;

    case 'pause':
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1650, now);
      filter.Q.setValueAtTime(2.8, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.55, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.025);

      thump.type = 'sine';
      thump.frequency.setValueAtTime(260, now);
      thump.frequency.exponentialRampToValueAtTime(120, now + 0.022);
      thumpEnv.gain.setValueAtTime(0.25, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
      break;

    case 'undo':
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1100, now);
      filter.Q.setValueAtTime(2.2, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.5, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.028);

      thump.type = 'sine';
      thump.frequency.setValueAtTime(220, now);
      thump.frequency.exponentialRampToValueAtTime(140, now + 0.04);
      thumpEnv.gain.setValueAtTime(0.32, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      break;

    case 'rew':
    case 'ffwd':
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(sound === 'rew' ? 1050 : 1220, now);
      filter.Q.setValueAtTime(2.4, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.6, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.03);

      thump.type = 'triangle';
      thump.frequency.setValueAtTime(165, now);
      thump.frequency.exponentialRampToValueAtTime(88, now + 0.028);
      thumpEnv.gain.setValueAtTime(0.35, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.034);
      break;
  }

  noise.connect(filter);
  filter.connect(env);
  env.connect(master);

  thump.connect(thumpEnv);
  thumpEnv.connect(master);

  noise.start(now);
  noise.stop(now + 0.07);
  thump.start(now);
  thump.stop(now + 0.07);
}
