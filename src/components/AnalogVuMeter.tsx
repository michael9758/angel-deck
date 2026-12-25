import { memo, useEffect, useRef, useState } from 'react';
import type { MeterReading, TransportMode } from '../types';

interface AnalogVuMeterProps {
  getMeterLevel: () => MeterReading;
  mode: TransportMode;
  isMicLive: boolean;
  onRequestMic: () => void;
}

const MIN_ANGLE = -46; // -20 dB resting left
const MAX_ANGLE = 44; // +3 dB full right

// Standard VU scale marks mapped along -46° .. +44°
// subdivisions = number of equal intervals to the next major mark
const SCALE_MARKS = [
  { db: -20, label: '20', angle: -46, red: false, subdivisions: 4 },
  { db: -10, label: '10', angle: -27, red: false, subdivisions: 3 },
  { db: -7, label: '7', angle: -17, red: false, subdivisions: 2 },
  { db: -5, label: '5', angle: -8, red: false, subdivisions: 2 },
  { db: -3, label: '3', angle: 2, red: false, subdivisions: 3 },
  { db: 0, label: '0', angle: 18, red: false, subdivisions: 2 },
  { db: 1, label: '1', angle: 27, red: true, subdivisions: 2 },
  { db: 2, label: '2', angle: 36, red: true, subdivisions: 2 },
  { db: 3, label: '3', angle: 44, red: true, subdivisions: 0 },
];

const MINOR_TICKS = SCALE_MARKS.flatMap((mark, idx) => {
  const next = SCALE_MARKS[idx + 1];
  if (!next || mark.subdivisions < 2) return [];
  const ticks: { key: string; angle: number; isRed: boolean }[] = [];
  for (let step = 1; step < mark.subdivisions; step++) {
    const t = step / mark.subdivisions;
    const angle = mark.angle + t * (next.angle - mark.angle);
    ticks.push({
      key: `${mark.db}-${step}`,
      angle,
      isRed: mark.angle >= 18,
    });
  }
  return ticks;
});

function rmsToAngle(rms: number): number {
  if (rms <= 0.0001) return MIN_ANGLE;
  // Convert RMS to dBFS with standard VU calibration offset (~ -16 dBFS = 0 VU)
  const dbFs = 20 * Math.log10(rms);
  const vuDb = dbFs + 18;
  // Map -23..+3 VU smoothly onto arc angle
  if (vuDb <= -20) {
    const t = Math.max(0, (vuDb + 38) / 18);
    return MIN_ANGLE + t * 2;
  }
  const normalized = Math.max(0, Math.min(1, (vuDb + 20) / 23));
  // Slight exponential curve matching classic analog meter deflection
  const curved = Math.pow(normalized, 1.35);
  return MIN_ANGLE + curved * (MAX_ANGLE - MIN_ANGLE);
}

export const AnalogVuMeter = memo(function AnalogVuMeter({
  getMeterLevel,
  mode,
  isMicLive,
  onRequestMic,
}: AnalogVuMeterProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const needleRef = useRef<SVGGElement | null>(null);
  const shadowNeedleRef = useRef<SVGGElement | null>(null);
  const peakLampRef = useRef<HTMLDivElement | null>(null);
  const [sourceLabel, setSourceLabel] = useState<'mic' | 'playback' | 'none'>('none');

  const currentAngleRef = useRef(MIN_ANGLE);
  const peakHoldRef = useRef(0);
  const lastSourceRef = useRef<'mic' | 'playback' | 'none'>('none');

  useEffect(() => {
    const el = rootRef.current;
    let rafId = 0;
    let lastTime = performance.now();
    let isIntersecting = true;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const canRun = () => isIntersecting && !document.hidden;

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = (now: number) => {
      if (!canRun()) {
        rafId = 0;
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const reading = getMeterLevel();
      if (reading.source !== lastSourceRef.current) {
        lastSourceRef.current = reading.source;
        setSourceLabel(reading.source);
      }

      const targetAngle = rmsToAngle(reading.rms);
      const prevAngle = currentAngleRef.current;

      // Analog VU ballistics: brisk attack (~55ms), warm smooth fallback (~280ms)
      const isRising = targetAngle > prevAngle;
      const tau = isRising ? 0.055 : 0.26;
      const alpha = prefersReduced ? 1 : 1 - Math.exp(-dt / tau);
      const nextAngle = prevAngle + (targetAngle - prevAngle) * alpha;
      currentAngleRef.current = nextAngle;

      const transform = `rotate(${nextAngle.toFixed(2)} 160 158)`;
      if (needleRef.current) needleRef.current.setAttribute('transform', transform);
      if (shadowNeedleRef.current) {
        shadowNeedleRef.current.setAttribute(
          'transform',
          `rotate(${(nextAngle + 1.1).toFixed(2)} 160 161)`
        );
      }

      // Peak indicator lamp lights cleanly above -1.5 dBFS
      if (reading.peak > 0.84) {
        peakHoldRef.current = now + 450;
      }
      if (peakLampRef.current) {
        const isHot = now < peakHoldRef.current;
        peakLampRef.current.style.opacity = isHot ? '1' : '0.24';
        peakLampRef.current.style.boxShadow = isHot
          ? '0 0 10px rgba(239, 59, 45, 0.9), inset 0 1px 1px rgba(255,220,210,0.85)'
          : 'inset 0 1px 2px rgba(0,0,0,0.5)';
      }

      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId || !canRun()) return;
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (canRun()) startLoop();
      else stopLoop();
    };

    let observer: IntersectionObserver | null = null;
    if (el && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          isIntersecting = Boolean(entry?.isIntersecting);
          if (canRun()) startLoop();
          else stopLoop();
        },
        { threshold: 0 }
      );
      observer.observe(el);
    }

    document.addEventListener('visibilitychange', onVisibility);
    startLoop();

    return () => {
      stopLoop();
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [getMeterLevel]);

  const isBacklit = isMicLive || mode === 'playing' || mode === 'recording';
  const showMicPrompt = !isMicLive && mode !== 'playing';

  return (
    <div ref={rootRef} className="instrument-bezel rounded-xl p-2.5 sm:p-3 flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <span className="text-[11px] font-medium tracking-[0.14em] uppercase text-slate-300">
          {sourceLabel === 'playback'
            ? 'Playback Level'
            : isMicLive
              ? 'Mic Level · Live'
              : 'Analog VU Meter'}
        </span>

        <div className="flex items-center gap-2">
          {showMicPrompt && (
            <button
              type="button"
              onClick={onRequestMic}
              className="vu-check-mic text-[11px] font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
              title="Turn on microphone to check speaking level before recording"
            >
              Check Mic
            </button>
          )}
          <div className="flex items-center gap-1.5">
            <div
              ref={peakLampRef}
              className="w-2.5 h-2.5 rounded-full bg-[#e53935] transition-opacity duration-75"
              style={{ opacity: 0.24 }}
              aria-hidden="true"
            />
            <span className="text-[11px] font-mono tracking-wider uppercase text-slate-400">
              Peak
            </span>
          </div>
        </div>
      </div>

      {/* Glowing amber backlit glass meter face */}
      <div
        className={`relative rounded-lg overflow-hidden select-none transition-all duration-300 ${
          isBacklit ? 'vu-glass' : 'vu-glass-off'
        }`}
        style={{ aspectRatio: '320 / 150' }}
      >
        <svg
          viewBox="0 0 320 150"
          className="w-full h-full block"
          role="img"
          aria-label="Analog VU volume level meter"
        >
          <defs>
            <radialGradient id="vuPivotGrad" cx="40%" cy="35%" r="65%">
              <stop offset="0%" stopColor="#464d56" />
              <stop offset="100%" stopColor="#14181e" />
            </radialGradient>
          </defs>

          {/* Subtle inner glass arc rail (-20 to 0 dB) */}
          <path
            d="M 82.3 83.0 A 108 108 0 0 1 193.4 55.3"
            fill="none"
            stroke="#2a1f10"
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.88"
          />
          {/* Red overload zone arc (0 to +3 dB) */}
          <path
            d="M 193.4 55.3 A 108 108 0 0 1 235.0 80.3"
            fill="none"
            stroke="#b71c1c"
            strokeWidth="4.5"
            strokeLinecap="round"
            opacity="0.92"
          />

          {/* Fine minor ticks aligned strictly between major dB marks */}
          {MINOR_TICKS.map((tick) => {
            const rad = ((tick.angle - 90) * Math.PI) / 180;
            const r1 = 104;
            const r2 = 111;
            return (
              <line
                key={tick.key}
                x1={160 + Math.cos(rad) * r1}
                y1={158 + Math.sin(rad) * r1}
                x2={160 + Math.cos(rad) * r2}
                y2={158 + Math.sin(rad) * r2}
                stroke={tick.isRed ? '#a81818' : '#2a1f10'}
                strokeWidth="1.25"
                strokeLinecap="round"
                opacity="0.78"
              />
            );
          })}

          {/* Major dB ticks & crisp engraved labels */}
          {SCALE_MARKS.map((mark) => {
            const rad = ((mark.angle - 90) * Math.PI) / 180;
            const tx = 160 + Math.cos(rad) * 124;
            const ty = 158 + Math.sin(rad) * 124;
            const x1 = 160 + Math.cos(rad) * 100;
            const y1 = 158 + Math.sin(rad) * 100;
            const x2 = 160 + Math.cos(rad) * 114;
            const y2 = 158 + Math.sin(rad) * 114;
            return (
              <g key={mark.db}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={mark.red ? '#a81818' : '#241a0d'}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <text
                  x={tx}
                  y={ty}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill={mark.red ? '#9e1515' : '#241a0d'}
                  fontFamily="IBM Plex Mono, monospace"
                  fontSize="11.5"
                  fontWeight="600"
                >
                  {mark.label}
                </text>
              </g>
            );
          })}

          {/* Center VU lettering & scale signs */}
          <text
            x="64"
            y="84"
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#2c2010"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="13"
            fontWeight="600"
          >
            -
          </text>
          <text
            x="253"
            y="82"
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#9e1515"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="13"
            fontWeight="700"
          >
            +
          </text>
          <text
            x="160"
            y="106"
            textAnchor="middle"
            fill="#2c2010"
            fontFamily="DM Sans, sans-serif"
            fontSize="24"
            fontWeight="700"
            letterSpacing="0.06em"
            opacity="0.88"
          >
            VU
          </text>
          <text
            x="160"
            y="122"
            textAnchor="middle"
            fill="#3a2a14"
            fontFamily="IBM Plex Mono, monospace"
            fontSize="8.5"
            fontWeight="500"
            letterSpacing="0.16em"
            opacity="0.72"
          >
            dB
          </text>

          {/* Soft needle shadow cast onto backlit face */}
          <g ref={shadowNeedleRef} transform={`rotate(${MIN_ANGLE + 1.1} 160 161)`}>
            <line
              x1="160"
              y1="158"
              x2="160"
              y2="46"
              stroke="rgba(35, 18, 2, 0.28)"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
          </g>

          {/* Precision tapered VU needle */}
          <g ref={needleRef} transform={`rotate(${MIN_ANGLE} 160 158)`}>
            <polygon
              points="158.2,158 161.8,158 160.7,45 159.3,45"
              fill="#191612"
            />
          </g>

          {/* Bottom pivot cap */}
          <circle cx="160" cy="158" r="24" fill="url(#vuPivotGrad)" />
          <circle
            cx="160"
            cy="158"
            r="23"
            fill="none"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="1"
          />
        </svg>

        {/* Subtle curved glass reflection sheen */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 h-[40%]"
          style={{
            background:
              'linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0.06) 60%, transparent 100%)',
          }}
        />
      </div>
    </div>
  );
});
