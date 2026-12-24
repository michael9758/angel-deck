export type ClickSound =
  | 'play'
  | 'stop'
  | 'record'
  | 'pause'
  | 'rew'
  | 'ffwd'
  | 'undo'
  | 'detent';

const noiseBufferCache: WeakMap<AudioContext, AudioBuffer> = new WeakMap();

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

function scheduleClick(ctx: AudioContext, sound: ClickSound): void {
  if (ctx.state !== 'running') return;

  const now = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(sound === 'detent' ? 0.09 : 0.11, now);
  master.connect(ctx.destination);

  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);

  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();

  const thump = ctx.createOscillator();
  const thumpEnv = ctx.createGain();

  switch (sound) {
    case 'record':
      // Same crisp latch snap + sine thump as Stop, with slightly firmer mechanical weight
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(660, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.88, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.036);

      thump.type = 'sine';
      thump.frequency.setValueAtTime(122, now);
      thump.frequency.exponentialRampToValueAtTime(44, now + 0.034);
      thumpEnv.gain.setValueAtTime(0.62, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
      break;

    case 'play':
      // Crisp Stop-style aluminum piano-key latch
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(760, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.82, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.031);

      thump.type = 'sine';
      thump.frequency.setValueAtTime(138, now);
      thump.frequency.exponentialRampToValueAtTime(52, now + 0.029);
      thumpEnv.gain.setValueAtTime(0.54, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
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
      // Lighter Stop-style latch snap
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(860, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.75, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.026);

      thump.type = 'sine';
      thump.frequency.setValueAtTime(150, now);
      thump.frequency.exponentialRampToValueAtTime(62, now + 0.024);
      thumpEnv.gain.setValueAtTime(0.45, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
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
    case 'ffwd': {
      // Crisp Stop-style aluminum piano-key latch matching the other transport buttons
      const isRew = sound === 'rew';
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(isRew ? 780 : 820, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.8, now + 0.002);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.03);

      thump.type = 'sine';
      thump.frequency.setValueAtTime(isRew ? 136 : 144, now);
      thump.frequency.exponentialRampToValueAtTime(isRew ? 50 : 56, now + 0.028);
      thumpEnv.gain.setValueAtTime(0.52, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      break;
    }

    case 'detent':
      // Crisp, tactile center-detent notch tick for the mic level fader
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2400, now);
      filter.Q.setValueAtTime(4.2, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.5, now + 0.0015);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.016);

      thump.type = 'sine';
      thump.frequency.setValueAtTime(340, now);
      thump.frequency.exponentialRampToValueAtTime(160, now + 0.014);
      thumpEnv.gain.setValueAtTime(0.4, now);
      thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
      break;
  }

  noise.connect(filter);
  filter.connect(env);
  env.connect(master);

  thump.connect(thumpEnv);
  thumpEnv.connect(master);

  noise.start(now);
  noise.stop(now + 0.055);
  thump.start(now);
  thump.stop(now + 0.055);
}

/**
 * Synthesizes subtle mechanical solenoid / key-latch clicks using Web Audio.
 * Connected directly to destination only (never into the mic capture bus).
 */
export function playMechanicalClick(
  ctx: AudioContext | null,
  sound: ClickSound,
  onStarted?: () => void
): void {
  if (!ctx) {
    onStarted?.();
    return;
  }
  if (ctx.state === 'running') {
    scheduleClick(ctx, sound);
    onStarted?.();
  } else if (ctx.state === 'suspended') {
    ctx
      .resume()
      .then(() => {
        scheduleClick(ctx, sound);
        onStarted?.();
      })
      .catch(() => {
        onStarted?.();
      });
  } else {
    onStarted?.();
  }
}
