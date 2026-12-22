import type { TransportMode } from '../types';
import { formatTime } from '../audio/format';
import { WaveformTimeline } from './WaveformTimeline';

interface CassetteDeckProps {
  mode: TransportMode;
  isPaused: boolean;
  position: number;
  duration: number;
  showWaveform: boolean;
  onToggleWaveform: () => void;
  peaks: Float32Array;
  lastTakeStart: number | null;
  onSeek: (seconds: number) => void;
}

function RealisticReelHub({ spinClass, durationCss }: { spinClass: string; durationCss: string }) {
  return (
    <div className="relative w-[78px] h-[78px] sm:w-[92px] sm:h-[92px] rounded-full flex items-center justify-center shrink-0">
      {/* Stationary outer metallic rim & recessed bowl base */}
      <svg
        viewBox="0 0 100 100"
        className="absolute inset-0 w-full h-full drop-shadow-[0_2px_6px_rgba(0,0,0,0.85)]"
      >
        <defs>
          <radialGradient id="hubMetalRing" cx="35%" cy="30%" r="72%">
            <stop offset="0%" stopColor="#f4f6f9" />
            <stop offset="45%" stopColor="#adb5c0" />
            <stop offset="80%" stopColor="#6c7480" />
            <stop offset="100%" stopColor="#2a2f37" />
          </radialGradient>
          <radialGradient id="hubInnerShade" cx="45%" cy="42%" r="55%">
            <stop offset="60%" stopColor="#14181e" />
            <stop offset="88%" stopColor="#2c323c" />
            <stop offset="100%" stopColor="#0e1115" />
          </radialGradient>
          <linearGradient id="hubSpecularSweep" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
            <stop offset="42%" stopColor="rgba(255,255,255,0.03)" />
            <stop offset="68%" stopColor="rgba(0,0,0,0.08)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.42)" />
          </linearGradient>
        </defs>

        {/* Stationary brushed outer rim */}
        <circle cx="50" cy="50" r="46" fill="url(#hubMetalRing)" stroke="#1a1f26" strokeWidth="1.5" />
        <circle cx="50" cy="50" r="39" fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
        <circle cx="50" cy="50" r="33" fill="url(#hubInnerShade)" />

        {/* Subtle circular flange ribs */}
        <circle cx="50" cy="50" r="29" fill="none" stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
        <circle cx="50" cy="50" r="24" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="1" />
      </svg>

      {/* ONLY the inner mechanical drive teeth & subtle hub fins rotate */}
      <div
        className={`relative w-full h-full flex items-center justify-center ${spinClass}`}
        style={{ '--reel-duration': durationCss } as React.CSSProperties}
      >
        <svg viewBox="0 0 100 100" className="w-full h-full">
          {[0, 60, 120, 180, 240, 300].map((deg) => (
            <g key={deg} transform={`rotate(${deg} 50 50)`}>
              {/* Outer chamfered drive tooth */}
              <rect
                x="46.5"
                y="18"
                width="7"
                height="11"
                rx="1.2"
                fill="#d9dfe8"
                stroke="#2c323c"
                strokeWidth="0.7"
              />
              {/* Subtle recessed spoke rib */}
              <rect
                x="48.5"
                y="29"
                width="3"
                height="7"
                rx="0.6"
                fill="rgba(210,218,228,0.22)"
              />
            </g>
          ))}
        </svg>
      </div>

      {/* Stationary fixed lighting sheen & deep center spindle hole on top */}
      <svg
        viewBox="0 0 100 100"
        className="pointer-events-none absolute inset-0 w-full h-full"
      >
        <defs>
          <linearGradient id="hubSpecularSweep" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.28)" />
            <stop offset="42%" stopColor="rgba(255,255,255,0.03)" />
            <stop offset="68%" stopColor="rgba(0,0,0,0.08)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.42)" />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r="33" fill="url(#hubSpecularSweep)" />
        <circle cx="50" cy="50" r="14" fill="#0d1014" stroke="#4c5563" strokeWidth="1.5" />
        <circle cx="50" cy="50" r="8" fill="#050608" />
        {/* Subtle stationary rim catch-light at top-left */}
        <path
          d="M 21 39 A 32 32 0 0 1 61 19"
          fill="none"
          stroke="rgba(255,255,255,0.22)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      </svg>
    </div>
  );
}

export function CassetteDeck({
  mode,
  isPaused,
  position,
  duration,
  showWaveform,
  onToggleWaveform,
  peaks,
  lastTakeStart,
  onSeek,
}: CassetteDeckProps) {
  const isMoving =
    !isPaused &&
    (mode === 'playing' ||
      mode === 'recording' ||
      mode === 'rewinding' ||
      mode === 'fastForwarding');
  const spinClass = !isMoving
    ? ''
    : mode === 'rewinding'
      ? 'reel-spin-reverse'
      : 'reel-spin';

  const durationCss =
    mode === 'rewinding' || mode === 'fastForwarding' ? '0.45s' : '3.2s';

  // Shift visible dark wound magnetic tape pancake smoothly between spools
  const progress = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
  const leftTapeSize = 132 - progress * 34;
  const rightTapeSize = 98 + progress * 34;

  return (
    <div className="cassette-door rounded-xl p-5 sm:p-7 flex flex-col justify-between gap-5 relative overflow-hidden">
      {/* Iconic smoked glass viewing slot — displays either spinning cassette reels OR live waveform */}
      <div
        className={`relative cassette-window rounded-[6px] h-[168px] sm:h-[188px] flex items-center justify-between overflow-hidden select-none ${
          showWaveform ? 'px-0' : 'px-4 sm:px-8'
        }`}
      >
        {showWaveform ? (
          <div className="relative z-10 w-full h-full">
            <WaveformTimeline
              peaks={peaks}
              position={position}
              duration={duration}
              lastTakeStart={lastTakeStart}
              isRecording={mode === 'recording'}
              onSeek={onSeek}
            />
          </div>
        ) : (
          <>
            {/* Left warm amber tape duration stencil (mirrors '46' in render) */}
            <span
              className="hidden sm:block text-xl font-serif italic font-medium tracking-wider select-none z-10"
              style={{ color: 'rgba(202, 168, 98, 0.42)' }}
              aria-hidden="true"
            >
              60
            </span>

            {/* Center spool bay with wound brown magnetic tape behind hubs */}
            <div className="relative flex-1 flex items-center justify-center gap-6 sm:gap-12 h-full overflow-hidden">
              {/* Left reel & wound tape pancake */}
              <div className="relative flex items-center justify-center">
                <div
                  className="absolute rounded-full transition-all duration-150 pointer-events-none"
                  style={{
                    width: `${leftTapeSize}px`,
                    height: `${leftTapeSize}px`,
                    background:
                      'repeating-radial-gradient(circle, #3c291b 0px, #3c291b 2px, #281a10 2px, #281a10 4px)',
                    boxShadow: 'inset 0 0 18px rgba(0,0,0,0.85)',
                  }}
                />
                <RealisticReelHub spinClass={spinClass} durationCss={durationCss} />
              </div>

              {/* Minimal gold center bridge dots (mirrors render) */}
              <div className="hidden md:flex items-center gap-2 z-10 opacity-75" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((dot) => (
                  <span
                    key={dot}
                    className={`rounded-full ${
                      dot === 2 ? 'w-1.5 h-1.5 bg-[#d6b267]' : 'w-1 h-1 bg-[#b89752]'
                    }`}
                  />
                ))}
              </div>

              {/* Right reel & wound tape pancake */}
              <div className="relative flex items-center justify-center">
                <div
                  className="absolute rounded-full transition-all duration-150 pointer-events-none"
                  style={{
                    width: `${rightTapeSize}px`,
                    height: `${rightTapeSize}px`,
                    background:
                      'repeating-radial-gradient(circle, #3c291b 0px, #3c291b 2px, #281a10 2px, #281a10 4px)',
                    boxShadow: 'inset 0 0 18px rgba(0,0,0,0.85)',
                  }}
                />
                <RealisticReelHub spinClass={spinClass} durationCss={durationCss} />
              </div>
            </div>

            {/* Right warm amber side stencil (mirrors 'A' in render) */}
            <span
              className="hidden sm:block text-2xl font-serif italic font-medium select-none z-10"
              style={{ color: 'rgba(202, 168, 98, 0.5)' }}
              aria-hidden="true"
            >
              A
            </span>
          </>
        )}

        {/* Realistic diagonal smoked-glass glare reflection */}
        <div
          className="pointer-events-none absolute inset-0 z-20"
          style={{
            background:
              'linear-gradient(122deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.05) 24%, transparent 25%, transparent 62%, rgba(255,255,255,0.03) 100%)',
          }}
        />
      </div>

      {/* Bottom row: waveform toggle on left, compact drum tape counter flush right with the cassette window */}
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          role="switch"
          aria-checked={showWaveform}
          onClick={onToggleWaveform}
          className="inline-flex items-center gap-2.5 cursor-pointer select-none group"
        >
          <span
            className={`relative w-10 h-5 rounded-full transition-colors shrink-0 ${
              showWaveform ? 'bg-[#1d2229]' : 'bg-[#949eab]'
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${
                showWaveform ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </span>
          <span className="text-xs font-semibold tracking-[0.06em] uppercase text-[#28303b] group-hover:text-[#11151a] transition-colors">
            {showWaveform ? 'Hide Audio Waveform' : 'Show Audio Waveform'}
          </span>
        </button>

        <div
          className="drum-counter-bezel rounded-[4px] p-[3px] inline-flex items-center gap-[1.5px] shrink-0"
          aria-label={`Tape position ${formatTime(position)}`}
        >
          {formatTime(position)
            .split('')
            .map((char, idx) =>
              char === ':' ? (
                <span
                  key={`mini-sep-${idx}`}
                  className="px-0.5 font-mono text-sm font-bold text-[#c8cfd8] leading-none"
                >
                  :
                </span>
              ) : (
                <span
                  key={`mini-d-${idx}`}
                  className="drum-digit w-5 h-6 rounded-[2px] flex items-center justify-center font-mono tabular-nums text-sm font-semibold leading-none"
                >
                  {char}
                </span>
              )
            )}
        </div>
      </div>
    </div>
  );
}
