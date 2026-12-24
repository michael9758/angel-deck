import { X } from 'lucide-react';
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
    <div className="flex items-start justify-between gap-4 py-3.5 border-b border-black/10 last:border-b-0">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-semibold text-[#1b2028]">{label}</span>
        <span className="text-xs text-[#4b5461] leading-relaxed">{description}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative shrink-0 w-12 h-7 rounded-full transition-colors cursor-pointer ${
          checked ? 'bg-[#1d2229]' : 'bg-[#aeb6c2]'
        }`}
      >
        <span
          className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );
}

const SHORTCUTS = [
  { keys: 'Space', desc: 'Play / Stop' },
  { keys: 'P', desc: 'Pause / Resume' },
  { keys: 'R', desc: 'Start Recording' },
  { keys: 'S / Esc', desc: 'Stop' },
  { keys: '← / →', desc: 'Rew / Ffwd (tap for 1× / 2× / 3×)' },
  { keys: 'Home', desc: 'Back to 00:00' },
  { keys: 'Ctrl + Z', desc: 'Undo take (up to 10 steps)' },
  { keys: 'Ctrl + Y', desc: 'Redo take' },
  { keys: 'M', desc: 'Mute / Unmute speaker' },
  { keys: '↑ / ↓', desc: 'Speaker volume' },
  { keys: 'Shift + ↑ / ↓', desc: 'Mic volume' },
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
              Deck Settings
            </h2>
            <p className="text-xs font-mono text-[#4b5461] mt-0.5">
              Recording at native {(sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz mono · Zero tape hiss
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
            description="Gently removes desk bumps, footsteps, and room hum without affecting voice warmth."
            checked={settings.lowCutEnabled}
            onChange={(val) => onUpdate({ lowCutEnabled: val })}
          />
          <SettingToggle
            label="Soft Safety Limiter"
            description="Quietly catches sudden loud lines so recordings stay smooth and free of harsh distortion."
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
            description="Play physical switch clicks, motor whir for rew/ffwd, and the mic fader notch tick (delayed around recording so clicks are never captured)."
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
                key={item.keys}
                className="flex items-center justify-between gap-2 text-xs py-1 border-b border-black/5"
              >
                <span className="text-[#4b5461]">{item.desc}</span>
                <kbd className="font-mono font-semibold text-[11px] text-[#1b2028] bg-white/75 border border-black/15 rounded px-1.5 py-0.5 whitespace-nowrap shrink-0">
                  {item.keys}
                </kbd>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-6 flex justify-end">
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
