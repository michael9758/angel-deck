import type { ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, X } from 'lucide-react';
import type { AudioSettings } from '../types';

interface SettingsModalProps {
  open: boolean;
  settings: AudioSettings;
  sampleRate: number;
  onUpdate: (patch: Partial<AudioSettings>) => void;
  onClose: () => void;
}

function SettingToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3.5 py-3.5 border-b border-black/10 last:border-b-0">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className="deck-toggle-track relative shrink-0 w-10 h-5 rounded-full cursor-pointer bg-[#949eab] mt-0.5"
      >
        <span
          className={`deck-toggle-knob absolute top-0.5 left-0.5 w-4 h-4 rounded-full transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold text-[#1b2028]">{label}</span>
        <span className="text-[13px] text-[#4b5461] leading-relaxed">{description}</span>
      </div>
    </div>
  );
}

const SHORTCUTS: { id: string; keys: ReactNode; desc: string }[] = [
  { id: 'space', keys: 'Space', desc: 'Play / Stop' },
  { id: 'pause', keys: 'P', desc: 'Pause / Resume' },
  { id: 'rec', keys: 'R', desc: 'Start Recording' },
  { id: 'stop', keys: 'S / Esc', desc: 'Stop' },
  {
    id: 'seek',
    keys: (
      <>
        <span className="sr-only">Left or Right Arrow</span>
        <ArrowLeft className="w-3.5 h-3.5 stroke-[2.6]" aria-hidden="true" />
        <span className="px-0.5 opacity-60" aria-hidden="true">/</span>
        <ArrowRight className="w-3.5 h-3.5 stroke-[2.6]" aria-hidden="true" />
      </>
    ),
    desc: 'Rew / Ffwd (tap for 1× / 2× / 3×)',
  },
  { id: 'home', keys: 'Home', desc: 'Back to 00:00' },
  { id: 'undo', keys: 'Ctrl + Z', desc: 'Undo take (up to 10 steps)' },
  { id: 'redo', keys: 'Ctrl + Y', desc: 'Redo take' },
  { id: 'mute', keys: 'M', desc: 'Mute / Unmute speaker' },
  {
    id: 'takes',
    keys: (
      <>
        <span className="sr-only">Up or Down Arrow</span>
        <ArrowUp className="w-3.5 h-3.5 stroke-[2.6]" aria-hidden="true" />
        <span className="px-0.5 opacity-60" aria-hidden="true">/</span>
        <ArrowDown className="w-3.5 h-3.5 stroke-[2.6]" aria-hidden="true" />
      </>
    ),
    desc: 'Next / Previous take',
  },
];

export function SettingsModal({
  open,
  settings,
  sampleRate,
  onUpdate,
  onClose,
}: SettingsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-title"
    >
      <div
        className="w-full max-w-lg rounded-2xl brushed-aluminum p-5 sm:p-6 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-4 border-b border-black/15">
          <div>
            <h2 id="settings-title" className="text-lg font-bold text-[#1b2028]">
              Angel Deck Settings
            </h2>
            <p className="text-xs font-mono text-[#4b5461] mt-0.5">
              Angel Deck records at a native {(sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz mono
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="deck-action-btn p-2 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-2">
          <SettingToggle
            label="Low-Cut Rumble Filter (80 Hz)"
            description="Gently removes desk bumps, footsteps, and room hum without affecting audio warmth."
            checked={settings.lowCutEnabled}
            onChange={(val) => onUpdate({ lowCutEnabled: val })}
          />
          <SettingToggle
            label="Soft Safety Limiter"
            description="Carefully handles sudden loud sounds so recordings stay smooth and free of harsh distortion."
            checked={settings.limiterEnabled}
            onChange={(val) => onUpdate({ limiterEnabled: val })}
          />
          <SettingToggle
            label="Mic Hiss & Noise Reduction"
            description="Keep On for quiet pauses and clean hiss-free recordings. Turn Off only if using a studio mic interface in a silent room."
            checked={settings.noiseReduction}
            onChange={(val) => onUpdate({ noiseReduction: val })}
          />
          <SettingToggle
            label="Mechanical Button & Tape Sounds"
            description="Turn on for physical key clicks and motor whir. These sounds don't affect recordings."
            checked={settings.mechanicalClicks}
            onChange={(val) => onUpdate({ mechanicalClicks: val })}
          />
        </div>

        <div className="mt-5 pt-4 border-t border-black/15">
          <h3 className="text-xs font-semibold tracking-[0.08em] uppercase text-[#1b2028] mb-3">
            Keyboard Shortcuts
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
            {SHORTCUTS.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 text-[13px] py-1 border-b border-black/5"
              >
                <span className="text-[#4b5461]">{item.desc}</span>
                <kbd className="inline-flex items-center justify-center min-h-[22px] font-mono font-semibold text-[11px] leading-none text-[#1b2028] bg-white/75 border border-black/15 rounded px-1.5 py-0.5 whitespace-nowrap shrink-0">
                  {item.keys}
                </kbd>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-[#4b5461]">
            © 2026 michael9758 ·{' '}
            <a
              href="https://github.com/michael9758/angel-deck/blob/main/LICENSE"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 hover:text-[#1b2028] transition-colors"
            >
              GPL-3.0
            </a>{' '}
            ·{' '}
            <a
              href="https://github.com/michael9758/angel-deck"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 hover:text-[#1b2028] transition-colors"
            >
              GitHub
            </a>
          </p>
          <button
            type="button"
            onClick={onClose}
            className="deck-action-btn-primary px-5 py-2 rounded-lg text-sm font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
