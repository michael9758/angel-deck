import { memo } from 'react';
import {
  ArrowLeft,
  ArrowRight,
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
  shuttleSpeed: 1 | 2 | 3;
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

export const TransportControls = memo(function TransportControls({
  mode,
  isPaused,
  shuttleSpeed,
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
      disabled: false,
      onClick: onPlay,
      title: 'Play recording (Space)',
      isRec: false,
      icon: <Play className="w-5 h-5 stroke-[1.9]" />,
    },
    {
      id: 'rew',
      label: 'REW',
      hint: '← Left',
      hintContent: (
        <>
          <ArrowLeft className="w-3.5 h-3.5 stroke-[2.6]" aria-hidden="true" />
          <span>Left</span>
        </>
      ),
      active: isRewActive,
      speedLabel: isRewActive ? `${shuttleSpeed}×` : null,
      disabled: false,
      onClick: onRewind,
      title: 'Rewind (Left Arrow) — tap repeatedly for 1×, 2×, 3× speed',
      isRec: false,
      icon: <Rewind className="w-5 h-5 stroke-[1.9]" />,
    },
    {
      id: 'fwd',
      label: 'FFWD',
      hint: 'Right →',
      hintContent: (
        <>
          <span>Right</span>
          <ArrowRight className="w-3.5 h-3.5 stroke-[2.6]" aria-hidden="true" />
        </>
      ),
      active: isFwdActive,
      speedLabel: isFwdActive ? `${shuttleSpeed}×` : null,
      disabled: false,
      onClick: onFastForward,
      title: 'Fast-forward (Right Arrow) — tap repeatedly for 1×, 2×, 3× speed',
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
            <div key={`lbl-${key.id}`} className="flex items-center justify-center gap-1 sm:gap-1.5 min-w-0">
              {key.isRec && (
                <div className="jewel-bezel w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full flex items-center justify-center shrink-0">
                  <span
                    className={`w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full transition-all duration-150 ${
                      isRecActive ? 'rec-lamp-on' : 'rec-lamp-off'
                    }`}
                    aria-hidden="true"
                  />
                </div>
              )}
              <span
                className={`text-[10.5px] sm:text-[11px] font-semibold tracking-[0.06em] sm:tracking-[0.08em] uppercase whitespace-nowrap ${
                  key.isRec
                    ? isRecActive
                      ? 'deck-label-rec-active text-[#b5271d]'
                      : 'deck-label-rec text-[#8e2820]'
                    : 'deck-label text-[#28303b]'
                }`}
              >
                {key.isRec ? (
                  <>
                    <span className="sm:hidden">REC</span>
                    <span className="hidden sm:inline">RECORD</span>
                  </>
                ) : (
                  key.label
                )}
              </span>
            </div>
          ))}
        </div>

        {/* Deeply recessed trough containing tightly nestled brushed-metal piano keys */}
        <div className="transport-trough rounded-[8px] px-2 pt-1.5 pb-2.5 lg:pb-3.5">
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
                <div className="flex flex-col items-center justify-center gap-1 drop-shadow-[0_1px_0_rgba(255,255,255,0.55)]">
                  <div className="flex items-center justify-center h-7">
                    {key.icon}
                  </div>
                  {'speedLabel' in key && key.speedLabel && (
                    <span className="deck-speed-badge text-[10px] font-mono font-bold leading-none px-1.5 py-0.5 rounded bg-[#1d2229] text-[#ffcf7a] tracking-tight">
                      {key.speedLabel}
                    </span>
                  )}
                </div>
              </button>
            ))}
          </div>

          {/* Shortcut keycaps share the exact same grid-cols-6 gap-[3px] columns */}
          <div className="hidden lg:grid grid-cols-6 gap-[3px] pt-2.5 text-center">
            {keys.map((key) => (
              <div key={`hint-${key.id}`} className="flex justify-center min-w-0">
                <kbd className="deck-keycap inline-flex items-center justify-center gap-0.5 min-h-[21px] text-[10px] sm:text-[11px] font-mono font-semibold leading-none px-1 sm:px-1.5 py-0.5 rounded bg-black/45 border border-white/20 text-[#f1f5f9] whitespace-nowrap">
                  {'hintContent' in key && key.hintContent ? key.hintContent : key.hint}
                </kbd>
              </div>
            ))}
          </div>
      </div>
    </div>
  );
});
