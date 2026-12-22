import { useRef } from 'react';
import { Volume2, VolumeX } from 'lucide-react';

interface FaderSliderProps {
  id: string;
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  detentValue?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  isAutoMuted?: boolean;
  isMuted?: boolean;
  onToggleMute?: () => void;
  shortcutHint?: string;
}

export function FaderSlider({
  id,
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  detentValue,
  onChange,
  disabled = false,
  isAutoMuted = false,
  isMuted = false,
  onToggleMute,
  shortcutHint,
}: FaderSliderProps) {
  const isEffectivelyMuted = isMuted || isAutoMuted;
  const railRef = useRef<HTMLDivElement | null>(null);
  const ratio = Math.max(0, Math.min(1, (value - min) / (max - min)));
  const percentDisplay = Math.round(value * 100);
  const detentRatio =
    detentValue !== undefined
      ? Math.max(0, Math.min(1, (detentValue - min) / (max - min)))
      : null;
  const isAtDetent =
    detentValue !== undefined && Math.abs(value - detentValue) < 0.005;

  const updateFromClientY = (clientY: number) => {
    if (!railRef.current || disabled) return;
    const rect = railRef.current.getBoundingClientRect();
    const raw = 1 - (clientY - rect.top) / rect.height;
    const clamped = Math.max(0, Math.min(1, raw));
    let next = min + clamped * (max - min);

    // Gentle magnetic snap onto the detent notch (e.g. 100%)
    if (detentValue !== undefined && Math.abs(next - detentValue) <= 0.035) {
      next = detentValue;
    } else {
      next = Math.round(next / step) * step;
    }

    onChange(Math.max(min, Math.min(max, Number(next.toFixed(3)))));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientY(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    updateFromClientY(e.clientY);
  };

  const handleDoubleClick = () => {
    if (disabled || detentValue === undefined) return;
    onChange(detentValue);
  };

  // Evenly spaced scale ticks along exact cap-center travel
  const tickRatios = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0];

  return (
    <div className="flex flex-col items-center gap-2 select-none">
      {/* Top action slot (Mute button sits cleanly above the % readout; keeps both sliders on exact horizontal baselines) */}
      <div className="h-8 flex items-center justify-center">
        {onToggleMute && (
          <button
            type="button"
            onClick={onToggleMute}
            disabled={isAutoMuted}
            aria-pressed={isEffectivelyMuted}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-55 disabled:cursor-not-allowed ${
              isEffectivelyMuted
                ? 'bg-[#c4362c] text-white hover:bg-[#ad2f26] disabled:hover:bg-[#c4362c]'
                : 'deck-action-btn text-[#1e232a]'
            }`}
            title={
              isAutoMuted
                ? 'Speaker stays muted while recording to prevent feedback'
                : isMuted
                  ? 'Unmute speaker output (M)'
                  : 'Mute speaker output (M)'
            }
          >
            {isEffectivelyMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span>{isEffectivelyMuted ? 'Unmute' : 'Mute'}</span>
          </button>
        )}
      </div>

      {/* Numeric readout */}
      <span
        className={`text-xs font-mono tabular-nums font-semibold ${
          isEffectivelyMuted ? 'text-[#9e271f]' : 'text-[#2b323d]'
        }`}
      >
        {isAutoMuted ? 'Auto-muted' : isMuted ? 'Muted' : `${percentDisplay}%`}
      </span>

      {/* Wide recessed vertical fader bay (exact 166px trough height: 126px travel + 20px top + 20px bottom) */}
      <div className="relative h-[166px] w-[124px] flex items-center justify-center">
        <div className="relative w-full h-[126px]">
          {/* Fine engraved scale ticks on left side (original mark widths preserved) */}
          {tickRatios.map((r, idx) => (
            <div
              key={r}
              className="pointer-events-none absolute left-2 flex items-center"
              style={{ bottom: `${r * 100}%`, transform: 'translateY(50%)' }}
            >
              <span
                className={`block bg-[#4b5462] ${
                  idx % 5 === 0 ? 'w-3 h-[1.5px]' : 'w-2 h-px opacity-75'
                }`}
              />
            </div>
          ))}

          {/* Fine right-side ticks (original mark widths preserved) */}
          {[1, 0.5, 0].map((r) => (
            <div
              key={`r-${r}`}
              className="pointer-events-none absolute right-2 flex items-center"
              style={{ bottom: `${r * 100}%`, transform: 'translateY(50%)' }}
            >
              <span className="block w-2 h-px bg-[#66707f]" />
            </div>
          ))}

          {/* Bold machined detent notch ONLY (no text label, original mark widths preserved) */}
          {detentRatio !== null && (
            <div
              className="pointer-events-none absolute left-1 right-1 flex items-center justify-between z-0"
              style={{ bottom: `${detentRatio * 100}%`, transform: 'translateY(50%)' }}
            >
              <span
                className={`block h-[3px] w-4 rounded-full transition-colors ${
                  isAtDetent ? 'bg-[#e06a22]' : 'bg-[#1d2229]'
                }`}
              />
              <span
                className={`block h-[3px] w-4 rounded-full transition-colors ${
                  isAtDetent ? 'bg-[#e06a22]' : 'bg-[#1d2229]'
                }`}
              />
            </div>
          )}

          {/* Wide (68px = 2x original 34px) deep angled fader trough & interactive rail */}
          <div
            ref={railRef}
            id={id}
            role="slider"
            tabIndex={0}
            aria-label={label}
            aria-valuemin={Math.round(min * 100)}
            aria-valuemax={Math.round(max * 100)}
            aria-valuenow={percentDisplay}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onDoubleClick={handleDoubleClick}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                e.preventDefault();
                onChange(Math.min(max, Number((value + 0.05).toFixed(2))));
              } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                e.preventDefault();
                onChange(Math.max(min, Number((value - 0.05).toFixed(2))));
              }
            }}
            title={
              detentValue !== undefined
                ? `Double-click to snap to ${Math.round(detentValue * 100)}%`
                : undefined
            }
            className={`absolute inset-y-0 left-1/2 -translate-x-1/2 w-[68px] flex items-center justify-center cursor-ns-resize touch-none z-10 ${
              disabled ? 'opacity-60' : ''
            }`}
          >
            {/* Dark recessed trough extending slightly above/below cap center travel */}
            <div className="pointer-events-none absolute -inset-y-5 inset-x-0 rounded-[5px] fader-trough flex items-center justify-center py-5">
              {/* Inner black slot */}
              <div className="relative h-full w-2.5 rounded-full fader-slot overflow-hidden">
                <div
                  className="absolute bottom-0 inset-x-0 rounded-full transition-colors"
                  style={{
                    height: `${Math.max(0, Math.min(100, ratio * 100))}%`,
                    background:
                      isEffectivelyMuted
                        ? 'rgba(196, 54, 44, 0.5)'
                        : 'rgba(232, 122, 42, 0.55)',
                  }}
                />
              </div>
            </div>

            {/* Wide ribbed metallic fader cap with orange bar centered exactly on ratio */}
            <div
              className="absolute left-[3px] right-[3px] h-11 rounded-[4px] fader-cap-metallic pointer-events-none flex items-center justify-center"
              style={{
                bottom: `${ratio * 100}%`,
                transform: 'translateY(50%)',
              }}
            >
              <span
                className="block w-full h-[3px] shadow-sm"
                style={{
                  background:
                    isEffectivelyMuted ? '#b83228' : '#e67224',
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Engraved uppercase hardware label (exact 20px height + 8px parent gap = 28px below trough) */}
      <div className="relative h-5 flex items-center justify-center">
        <span className="text-xs font-semibold tracking-[0.12em] uppercase text-[#1e232a] whitespace-nowrap leading-5">
          {label}
        </span>
      </div>
    </div>
  );
}
