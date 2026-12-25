import type { TransportMode } from '../types';
import { formatTime } from '../audio/format';
import { WaveformTimeline } from './WaveformTimeline';

const CASSETTE_IMAGE_PATH =
  `${import.meta.env.BASE_URL}assets/aistudio/17980942352584786767463125599626_a5473454.jpg`;

interface CassetteDeckProps {
  mode: TransportMode;
  isPaused: boolean;
  shuttleSpeed: 1 | 2 | 3;
  position: number;
  duration: number;
  showWaveform: boolean;
  onToggleWaveform: () => void;
  getWindowPeaks: (viewStart: number, viewDuration: number, bins: number) => Float32Array;
  waveformVersion: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
  pageFocusToken: number;
  onSeek: (seconds: number) => void;
}

function SpinningCassetteHub({
  leftPct,
  topPct,
  spinClass,
  durationCss,
}: {
  leftPct: string;
  topPct: string;
  spinClass: string;
  durationCss: string;
}) {
  return (
    <div
      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-[11.2%] aspect-square rounded-full flex items-center justify-center"
      style={{ left: leftPct, top: topPct }}
    >
      {/* Rotating white 6-tooth reel hub seated directly inside the real cassette shell cutout */}
      <div
        className={`w-full h-full flex items-center justify-center rounded-full ${spinClass}`}
        style={{ '--reel-duration': durationCss } as React.CSSProperties}
      >
        <svg viewBox="0 0 100 100" className="w-full h-full drop-shadow-[0_1px_2px_rgba(0,0,0,0.65)]">
          {/* Outer dark rim shadow matching the recessed tape cavity */}
          <circle cx="50" cy="50" r="49" fill="#23262c" />
          {/* White molded plastic hub ring */}
          <circle cx="50" cy="50" r="45" fill="#e6e8ec" stroke="#8f959f" strokeWidth="1.5" />
          {/* Recessed dark deck spindle well */}
          <circle cx="50" cy="50" r="34" fill="#181b20" />
          {/* 6 classic white drive teeth */}
          {[0, 60, 120, 180, 240, 300].map((deg) => (
            <rect
              key={deg}
              x="44"
              y="15"
              width="12"
              height="16"
              rx="2"
              fill="#f1f3f6"
              stroke="#686e78"
              strokeWidth="1"
              transform={`rotate(${deg} 50 50)`}
            />
          ))}
          {/* Brushed steel center drive spindle cap */}
          <circle cx="50" cy="50" r="14" fill="#3a404a" stroke="#7d8591" strokeWidth="2" />
          <circle cx="50" cy="50" r="7" fill="#0d0f13" />
        </svg>
      </div>

      {/* Stationary subtle specular catch-light over the spinning hub */}
      <div
        className="absolute inset-0 rounded-full pointer-events-none"
        style={{
          background:
            'linear-gradient(135deg, rgba(255,255,255,0.22) 0%, transparent 45%, rgba(0,0,0,0.32) 100%)',
        }}
      />
    </div>
  );
}

export function CassetteDeck({
  mode,
  isPaused,
  shuttleSpeed,
  position,
  duration,
  showWaveform,
  onToggleWaveform,
  getWindowPeaks,
  waveformVersion,
  lastTakeStart,
  takeMarkers,
  pageFocusToken,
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
    mode === 'rewinding' || mode === 'fastForwarding'
      ? shuttleSpeed === 1
        ? '1.3s'
        : shuttleSpeed === 2
          ? '0.65s'
          : '0.43s'
      : '3.2s';

  // Shift visible wound magnetic tape packs smoothly between spools inside the center window (reversed per user preference)
  const progress = duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
  const leftPackSize = 113 + progress * 72; // % of window height
  const rightPackSize = 185 - progress * 72;

  return (
    <div className="cassette-door rounded-xl p-3.5 sm:p-6 flex flex-col justify-between gap-4 relative overflow-hidden">
      {/* Smoked glass cassette viewing bay — exact mockup proportions locked at all viewport widths */}
      <div className="relative shrink-0 cassette-window bg-[#0b0d10] rounded-[6px] w-full aspect-[462/198] overflow-hidden select-none">
        {/* Keep cassette layer permanently mounted & decoded so switching from waveform is instantaneous */}
        <div
          aria-hidden={showWaveform}
          className={`absolute inset-0 overflow-hidden ${
            showWaveform ? 'opacity-0 invisible pointer-events-none' : 'opacity-100 visible'
          }`}
        >
          <div
            className="absolute left-1/2 top-1/2 aspect-[474/308] overflow-hidden"
            style={{
              width: '103.5%',
              maxWidth: 'none',
              transform: 'translate(-50%, -42.86%) translateZ(0)',
            }}
          >
            {/* Authentic black TDK SA 90 cassette tape body cropped tightly like the front-loader mockup */}
            <img
              src={CASSETTE_IMAGE_PATH}
              alt="Cassette tape"
              draggable={false}
              loading="eager"
              decoding="sync"
              fetchPriority="high"
              className="cassette-shell-img block w-full h-full max-w-none object-cover select-none pointer-events-none brightness-[0.95] contrast-[1.04]"
            />

            {/* Live center tape window cavity with shifting wound magnetic tape packs */}
            <div
              className="pointer-events-none absolute overflow-hidden rounded-[2px]"
              style={{
                left: '39.24%',
                top: '33.12%',
                width: '22.15%',
                height: '25.32%',
                background:
                  'linear-gradient(180deg, #101318 0%, #1c2026 48%, #0e1014 100%)',
                boxShadow: 'inset 0 2px 6px rgba(0,0,0,0.9)',
              }}
            >
              {/* Left wound magnetic tape spool visible through the clear window */}
              <div
                className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full transition-all duration-150"
                style={{
                  left: '-44%',
                  height: `${leftPackSize}%`,
                  aspectRatio: '1 / 1',
                  background:
                    'repeating-radial-gradient(circle, #3e2b1d 0px, #3e2b1d 2px, #25180f 2px, #25180f 4px)',
                  boxShadow: 'inset 0 0 12px rgba(0,0,0,0.85), 0 0 6px rgba(0,0,0,0.75)',
                }}
              />
              {/* Right wound magnetic tape spool visible through the clear window */}
              <div
                className="absolute top-1/2 -translate-y-1/2 translate-x-1/2 rounded-full transition-all duration-150"
                style={{
                  right: '-44%',
                  height: `${rightPackSize}%`,
                  aspectRatio: '1 / 1',
                  background:
                    'repeating-radial-gradient(circle, #3e2b1d 0px, #3e2b1d 2px, #25180f 2px, #25180f 4px)',
                  boxShadow: 'inset 0 0 12px rgba(0,0,0,0.85), 0 0 6px rgba(0,0,0,0.75)',
                }}
              />
              {/* Iconic 5 vertical gauge lines etched into the clear window */}
              <div className="absolute inset-x-[18%] top-[24%] bottom-[24%] flex items-center justify-between opacity-55">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <span
                    key={idx}
                    className={`block w-[1.5px] bg-[#e2e7ee] ${
                      idx === 2 ? 'h-full' : 'h-[78%]'
                    }`}
                  />
                ))}
              </div>
              {/* Subtle seasonal warm backlight inside the center tape cavity */}
              <div
                aria-hidden="true"
                className="cassette-slot-glow pointer-events-none absolute inset-0"
              />
              {/* Clear window inner glass sheen */}
              <div
                className="absolute inset-0"
                style={{
                  background:
                    'linear-gradient(125deg, rgba(255,255,255,0.16) 0%, transparent 48%, rgba(255,255,255,0.06) 100%)',
                }}
              />
            </div>

            {/* Live spinning 6-tooth drive hubs aligned exactly to the cassette holes */}
            <SpinningCassetteHub
              leftPct="29.32%"
              topPct="46.43%"
              spinClass={showWaveform ? '' : spinClass}
              durationCss={durationCss}
            />
            <SpinningCassetteHub
              leftPct="70.46%"
              topPct="46.43%"
              spinClass={showWaveform ? '' : spinClass}
              durationCss={durationCss}
            />
          </div>

          {/* Subtle recessed cavity shadow around the cassette edges */}
          <div
            className="pointer-events-none absolute inset-0 z-10 rounded-[6px]"
            style={{
              boxShadow:
                'inset 12px 0 18px rgba(0,0,0,0.68), inset -12px 0 18px rgba(0,0,0,0.68), inset 0 6px 12px rgba(0,0,0,0.5), inset 0 -6px 12px rgba(0,0,0,0.55)',
            }}
          />
        </div>

        {/* Mount waveform viewer on demand so its canvas loop consumes zero CPU while viewing the cassette */}
        {showWaveform && (
          <div className="relative z-10 w-full h-full">
            <WaveformTimeline
              getWindowPeaks={getWindowPeaks}
              waveformVersion={waveformVersion}
              mode={mode}
              isPaused={isPaused}
              position={position}
              duration={duration}
              lastTakeStart={lastTakeStart}
              takeMarkers={takeMarkers}
              isRecording={mode === 'recording'}
              pageFocusToken={pageFocusToken}
              onSeek={onSeek}
            />
          </div>
        )}

        {/* Seasonal warm under-lid incandescent illumination inside the cassette bay */}
        <div
          aria-hidden="true"
          className={`cassette-warm-light pointer-events-none absolute inset-0 z-[15] rounded-[6px] ${
            showWaveform ? 'is-waveform' : ''
          }`}
        />

        {/* Realistic diagonal smoked-glass door glare reflection */}
        <div
          className="pointer-events-none absolute inset-0 z-20"
          style={{
            background:
              'linear-gradient(122deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.04) 24%, transparent 25%, transparent 62%, rgba(255,255,255,0.025) 100%)',
          }}
        />
      </div>

      {/* Bottom row: Show Waveform toggle styled identically to MIC VOL + compact drum counter */}
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          role="switch"
          aria-checked={showWaveform}
          onClick={onToggleWaveform}
          className="inline-flex items-center gap-2.5 cursor-pointer select-none group"
        >
          <span
            className="deck-toggle-track relative w-10 h-5 rounded-full shrink-0 bg-[#949eab]"
          >
            <span
              className={`deck-toggle-knob absolute top-0.5 left-0.5 w-4 h-4 rounded-full transition-transform ${
                showWaveform ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </span>
          <span className="text-xs font-semibold tracking-[0.12em] uppercase text-[#1e232a] whitespace-nowrap leading-5 group-hover:text-[#0f1318] transition-colors">
            {showWaveform ? 'Hide Waveform' : 'Show Waveform'}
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
