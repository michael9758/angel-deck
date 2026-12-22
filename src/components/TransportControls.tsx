import {
  FastForward,
  Pause,
  Play,
  Rewind,
  Square,
} from 'lucide-react';
import type { TransportMode } from '../types';

interface TransportControlsProps {
  mode: TransportMode;
  isPaused: boolean;
  hasAudio: boolean;
  position: number;
  duration: number;
  onRewind: () => void;
  onPlay: () => void;
  onFastForward: () => void;
  onPause: () => void;
  onStop: () => void;
  onRecord: () => void;
}

export function TransportControls({
  mode,
  isPaused,
  hasAudio,
  position,
  duration,
  onRewind,
  onPlay,
  onFastForward,
  onPause,
  onStop,
  onRecord,
}: TransportControlsProps) {
  const isRecActive = mode === 'recording';
  const isPlayActive = mode === 'playing';
  const isRewActive = mode === 'rewinding';
  const isFwdActive = mode === 'fastForwarding';
  const isStopActive = mode === 'stopped' && !isPaused;

  // Order matches the iconic classic deck render (RECORD, PLAY, REW, FFWD, STOP, PAUSE)
  const keys = [
    {
      id: 'rec',
      label: 'RECORD',
      hint: 'R',
      active: isRecActive,
      disabled: false,
      onClick: onRecord,
      title: 'Record audio (R) — mutes speakers automatically',
      isRec: true,
      icon: (
        <span className="block w-4 h-4 rounded-full border-2 border-white/95 shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]" />
      ),
    },
    {
      id: 'play',
      label: 'PLAY',
      hint: 'Space',
      active: isPlayActive,
      disabled: !hasAudio && !isPlayActive,
      onClick: onPlay,
      title: 'Play recording (Space)',
      isRec: false,
      icon: <Play className="w-5 h-5 stroke-[1.9]" />,
    },
    {
      id: 'rew',
      label: 'REW',
      hint: '← Left',
      active: isRewActive,
      disabled: position <= 0 && !isRewActive,
      onClick: onRewind,
      title: 'Rewind continuously (Left Arrow)',
      isRec: false,
      icon: <Rewind className="w-5 h-5 stroke-[1.9]" />,
    },
    {
      id: 'fwd',
      label: 'FFWD',
      hint: 'Right →',
      active: isFwdActive,
      disabled: position >= duration && !isFwdActive,
      onClick: onFastForward,
      title: 'Fast-forward continuously (Right Arrow)',
      isRec: false,
      icon: <FastForward className="w-5 h-5 stroke-[1.9]" />,
    },
    {
      id: 'stop',
      label: 'STOP',
      hint: 'S / Esc',
      active: isStopActive,
      disabled: false,
      onClick: onStop,
      title: 'Stop transport (S or Esc)',
      isRec: false,
      icon: <Square className="w-4 h-4 stroke-[1.9]" />,
    },
    {
      id: 'pause',
      label: 'PAUSE',
      hint: 'P',
      active: isPaused,
      disabled: false,
      onClick: onPause,
      title: 'Pause or resume (P)',
      isRec: false,
      icon: <Pause className="w-5 h-5 stroke-[1.9]" />,
    },
  ];

  return (
    <div className="flex flex-col gap-2">
        <div className="px-2 grid grid-cols-6 gap-[3px] items-center text-center">
          {keys.map((key) => (
            <div key={`lbl-${key.id}`} className="flex items-center justify-center gap-1.5">
              {key.isRec && (
                <div className="jewel-bezel w-4 h-4 rounded-full flex items-center justify-center shrink-0">
                  <span
                    className={`w-2.5 h-2.5 rounded-full transition-all duration-150 ${
                      isRecActive ? 'rec-lamp-on' : 'rec-lamp-off'
                    }`}
                    aria-hidden="true"
                  />
                </div>
              )}
              <span
                className={`text-[11px] font-semibold tracking-[0.08em] uppercase whitespace-nowrap ${
                  key.isRec
                    ? isRecActive
                      ? 'text-[#b5271d]'
                      : 'text-[#8e2820]'
                    : 'text-[#28303b]'
                }`}
              >
                {key.label}
              </span>
            </div>
          ))}
        </div>

        {/* Deeply recessed trough containing tightly nestled brushed-metal piano keys */}
        <div className="transport-trough rounded-[8px] px-2 pt-1.5 pb-3.5">
          <div className="grid grid-cols-6 gap-[3px]">
            {keys.map((key) => (
              <button
                key={key.id}
                type="button"
                onClick={key.onClick}
                disabled={key.disabled}
                title={key.title}
                aria-pressed={key.active}
                aria-label={`${key.label} (${key.hint})`}
                className={`relative flex flex-col items-center justify-start rounded-[3px] min-h-[112px] sm:min-h-[126px] pt-4 pb-6 px-1 cursor-pointer select-none disabled:opacity-50 disabled:cursor-not-allowed ${
                  key.isRec ? 'piano-key piano-key-rec' : 'piano-key'
                } ${key.active ? 'is-pressed' : ''}`}
              >
                <div className="flex items-center justify-center h-7 drop-shadow-[0_1px_0_rgba(255,255,255,0.55)]">
                  {key.icon}
                </div>
              </button>
            ))}
          </div>

          {/* Shortcut keycaps share the exact same grid-cols-6 gap-[3px] columns */}
          <div className="grid grid-cols-6 gap-[3px] pt-2.5 text-center">
            {keys.map((key) => (
              <div key={`hint-${key.id}`} className="flex justify-center">
                <kbd className="text-[11px] font-mono font-semibold leading-none px-1.5 py-0.5 rounded bg-black/45 border border-white/20 text-[#f1f5f9] whitespace-nowrap">
                  {key.hint}
                </kbd>
              </div>
            ))}
          </div>
      </div>
    </div>
  );
}
