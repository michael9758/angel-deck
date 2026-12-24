import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatTime } from '../audio/format';
import type { TransportMode } from '../types';

const PAGE_DURATION_SEC = 60;

interface WaveformTimelineProps {
  getWindowPeaks: (viewStart: number, viewDuration: number, bins: number) => Float32Array;
  waveformVersion: number;
  mode: TransportMode;
  isPaused: boolean;
  position: number;
  duration: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
  isRecording?: boolean;
  pageFocusToken: number;
  onSeek: (seconds: number) => void;
}

export function WaveformTimeline({
  getWindowPeaks,
  waveformVersion,
  mode,
  isPaused,
  position,
  duration,
  lastTakeStart,
  takeMarkers,
  isRecording = false,
  pageFocusToken,
  onSeek,
}: WaveformTimelineProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [viewStart, setViewStart] = useState(() =>
    Math.floor(Math.max(0, position) / PAGE_DURATION_SEC) * PAGE_DURATION_SEC
  );

  const effectiveDuration = Math.max(duration, position);
  const maxPageStart = Math.max(
    0,
    Math.floor(Math.max(0, effectiveDuration - 0.001) / PAGE_DURATION_SEC) * PAGE_DURATION_SEC
  );
  const totalPages = Math.floor(maxPageStart / PAGE_DURATION_SEC) + 1;
  const currentPage = Math.floor(viewStart / PAGE_DURATION_SEC) + 1;
  const viewEnd = viewStart + PAGE_DURATION_SEC;

  // Keep viewStart within valid page bounds when tape shrinks (e.g. undo/clear)
  useEffect(() => {
    if (viewStart > maxPageStart) {
      setViewStart(maxPageStart);
    }
  }, [viewStart, maxPageStart]);

  // Auto-page when playhead crosses either edge during playback, recording, or shuttle
  const isTransportMoving =
    !isPaused &&
    (mode === 'playing' ||
      mode === 'recording' ||
      mode === 'rewinding' ||
      mode === 'fastForwarding');

  useEffect(() => {
    if (!isTransportMoving) return;
    if (position < viewStart || position >= viewStart + PAGE_DURATION_SEC) {
      const targetStart =
        Math.floor(Math.max(0, position) / PAGE_DURATION_SEC) * PAGE_DURATION_SEC;
      if (targetStart !== viewStart) {
        setViewStart(targetStart);
      }
    }
  }, [isTransportMoving, position, viewStart]);

  // Explicitly focus the playhead's page on jumps (Go to take, Undo/Redo, Home, Load, Clear)
  const lastFocusTokenRef = useRef(pageFocusToken);
  useEffect(() => {
    if (pageFocusToken === lastFocusTokenRef.current) return;
    lastFocusTokenRef.current = pageFocusToken;
    const targetStart =
      Math.floor(Math.max(0, position) / PAGE_DURATION_SEC) * PAGE_DURATION_SEC;
    setViewStart(targetStart);
  }, [pageFocusToken, position]);

  // Attach ResizeObserver once on mount and defer updates to rAF
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let rafId = 0;
    const measure = () => {
      const rect = container.getBoundingClientRect();
      const nextW = Math.max(160, Math.floor(rect.width));
      const nextH = Math.max(68, Math.floor(rect.height));
      setSize((prev) =>
        prev.width === nextW && prev.height === nextH
          ? prev
          : { width: nextW, height: nextH }
      );
    };

    measure();
    const observer = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(measure);
    });
    observer.observe(container);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  // Cache visible 60s window peaks so playback/shuttle only moves the playhead line
  const barCount = size.width > 0 ? Math.max(24, Math.floor(size.width / 3)) : 0;
  const cachedPeaks = useMemo(() => {
    if (barCount <= 0 || (duration <= 0 && !isRecording)) return null;
    return getWindowPeaks(viewStart, PAGE_DURATION_SEC, barCount);
    // waveformVersion explicitly invalidates when recorded audio changes
  }, [getWindowPeaks, waveformVersion, viewStart, barCount, isRecording, duration]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width <= 0 || size.height <= 0) return;

    const { width, height } = size;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = width * dpr;
    const targetH = height * dpr;

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, width, height);

    // Subtle 10-second vertical grid ticks across the 60s window
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (let sec = 10; sec < PAGE_DURATION_SEC; sec += 10) {
      const gx = (sec / PAGE_DURATION_SEC) * width;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }

    // Subtle horizontal calibration center line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();

    if (duration <= 0 && !isRecording) {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.font = '13px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Press Record to begin capturing audio', width / 2, height / 2);
      return;
    }

    const timeToX = (t: number) => ((t - viewStart) / PAGE_DURATION_SEC) * width;
    const tapeEndX = Math.max(0, Math.min(width, timeToX(duration)));

    // Subtle darker shading past the recorded end of tape inside this 60s view
    if (duration < viewStart + PAGE_DURATION_SEC) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.fillRect(tapeEndX, 0, width - tapeEndX, height);
    }

    const playInView = position >= viewStart && position <= viewStart + PAGE_DURATION_SEC;
    const playX = Math.max(0, Math.min(width, timeToX(position)));

    // Subtle played or actively-recording region tint within this page
    if (isRecording && lastTakeStart !== null) {
      const recStartX = Math.max(0, Math.min(width, timeToX(lastTakeStart)));
      if (position > viewStart) {
        const beforeEnd = Math.max(0, Math.min(playX, recStartX));
        if (beforeEnd > 0) {
          ctx.fillStyle = 'rgba(245, 166, 35, 0.08)';
          ctx.fillRect(0, 0, beforeEnd, height);
        }
        if (playX > recStartX && lastTakeStart < viewStart + PAGE_DURATION_SEC) {
          ctx.fillStyle = 'rgba(201, 52, 43, 0.22)';
          ctx.fillRect(recStartX, 0, playX - recStartX, height);
        }
      }
    } else if (position > viewStart) {
      const tintEnd = position >= viewStart + PAGE_DURATION_SEC ? tapeEndX : playX;
      if (tintEnd > 0) {
        ctx.fillStyle = 'rgba(245, 166, 35, 0.1)';
        ctx.fillRect(0, 0, tintEnd, height);
      }
    }

    // Draw memoized visible 60s window peaks
    const peaks = cachedPeaks ?? new Float32Array(barCount);
    const barGap = width / barCount;
    const barWidth = Math.max(1.5, barGap * 0.62);
    const midY = height / 2;

    for (let i = 0; i < barCount; i++) {
      const barTime = viewStart + ((i + 0.5) / barCount) * PAGE_DURATION_SEC;
      if (barTime > duration + 0.05) break;

      const val = Math.min(1, (peaks[i] ?? 0) * 1.5);
      const barH = Math.max(2, val * (height - 28));
      const x = i * barGap;
      const isActiveTakeBar =
        isRecording &&
        lastTakeStart !== null &&
        barTime >= lastTakeStart &&
        barTime <= position;
      const isPlayed = barTime <= position;

      if (isActiveTakeBar) {
        ctx.fillStyle = '#ff6d61';
      } else if (isPlayed) {
        ctx.fillStyle = '#f5b84b';
      } else {
        ctx.fillStyle = '#8b97a8';
      }
      ctx.fillRect(x, midY - barH / 2, barWidth, barH);
    }

    // Draw all punch-in take markers that fall inside this 60s window
    const markersToDraw = [...takeMarkers];
    if (isRecording && lastTakeStart !== null) {
      markersToDraw.push(lastTakeStart);
    }

    for (const markerTime of markersToDraw) {
      if (markerTime < viewStart || markerTime > viewStart + PAGE_DURATION_SEC) continue;
      const mx = timeToX(markerTime);
      const isLatest = lastTakeStart !== null && Math.abs(markerTime - lastTakeStart) < 0.16;

      ctx.save();
      ctx.strokeStyle = isLatest ? 'rgba(239, 98, 86, 0.92)' : 'rgba(245, 184, 75, 0.6)';
      ctx.lineWidth = isLatest ? 1.5 : 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(mx, 0);
      ctx.lineTo(mx, height);
      ctx.stroke();

      // Tiny top triangular pin indicator for readability
      ctx.setLineDash([]);
      ctx.fillStyle = isLatest ? '#ff6d61' : '#f5b84b';
      ctx.beginPath();
      ctx.moveTo(mx - 4, 0);
      ctx.lineTo(mx + 4, 0);
      ctx.lineTo(mx, 5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Crisp playhead needle (only drawn when on the visible page)
    if (playInView) {
      ctx.fillStyle = isRecording ? '#ff564a' : '#ffffff';
      ctx.fillRect(Math.max(0, Math.min(width - 2, playX - 1)), 0, 2, height);
    }
  }, [
    size,
    cachedPeaks,
    barCount,
    viewStart,
    position,
    duration,
    lastTakeStart,
    takeMarkers,
    isRecording,
  ]);

  const handlePointer = (clientX: number) => {
    if (duration <= 0 || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const targetSec = viewStart + ratio * PAGE_DURATION_SEC;
    onSeek(Math.max(0, Math.min(targetSec, duration)));
  };

  const canPagePrev = viewStart > 0;
  const canPageNext = viewStart < maxPageStart;

  const handlePrevPage = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!canPagePrev) return;
    setViewStart((prev) => Math.max(0, prev - PAGE_DURATION_SEC));
  };

  const handleNextPage = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!canPageNext) return;
    setViewStart((prev) => Math.min(maxPageStart, prev + PAGE_DURATION_SEC));
  };

  return (
    <div
      ref={containerRef}
      role="slider"
      tabIndex={duration > 0 ? 0 : -1}
      aria-label="Tape waveform timeline"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(position)}
      onClick={(e) => handlePointer(e.clientX)}
      onKeyDown={(e) => {
        if (duration <= 0) return;
        if (e.key === 'Home') {
          e.preventDefault();
          onSeek(0);
          setViewStart(0);
        } else if (e.key === 'End') {
          e.preventDefault();
          onSeek(duration);
          setViewStart(maxPageStart);
        } else if (e.key === 'PageUp') {
          e.preventDefault();
          setViewStart((prev) => Math.max(0, prev - PAGE_DURATION_SEC));
        } else if (e.key === 'PageDown') {
          e.preventDefault();
          setViewStart((prev) => Math.min(maxPageStart, prev + PAGE_DURATION_SEC));
        }
      }}
      className={`relative w-full h-full overflow-hidden ${
        duration > 0 ? 'cursor-pointer' : 'cursor-default'
      }`}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* Left / right brushed-aluminum page arrows centered directly above their start/end timestamps */}
      <div className="absolute left-2.5 bottom-1.5 z-30 flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={handlePrevPage}
          disabled={!canPagePrev}
          aria-label="Previous 60-second waveform page"
          title="Previous 60s page"
          className="deck-action-btn w-7 h-7 rounded-[5px] flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          <ChevronLeft className="w-4 h-4 stroke-[2.2]" />
        </button>
        <span className="pointer-events-none text-[12.6px] sm:text-[14px] font-mono tabular-nums text-slate-200/95 px-1.5 py-0.5 rounded bg-black/50 leading-none">
          {formatTime(viewStart)}
        </span>
      </div>

      <div className="absolute right-2.5 bottom-1.5 z-30 flex flex-col items-center gap-1">
        <button
          type="button"
          onClick={handleNextPage}
          disabled={!canPageNext}
          aria-label="Next 60-second waveform page"
          title="Next 60s page"
          className="deck-action-btn w-7 h-7 rounded-[5px] flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-default"
        >
          <ChevronRight className="w-4 h-4 stroke-[2.2]" />
        </button>
        <span className="pointer-events-none text-[12.6px] sm:text-[14px] font-mono tabular-nums text-slate-200/95 px-1.5 py-0.5 rounded bg-black/50 leading-none">
          {formatTime(viewEnd)}
        </span>
      </div>

      {/* Centered status / page label aligned with bottom timestamps */}
      <div className="pointer-events-none absolute inset-x-0 bottom-1.5 flex items-center justify-center text-[12.6px] sm:text-[14px] font-mono tabular-nums">
        {isRecording && lastTakeStart !== null ? (
          <span className="text-red-300 px-2 py-0.5 rounded bg-black/50 leading-none">
            Recording from {formatTime(lastTakeStart)}
          </span>
        ) : totalPages > 1 ? (
          <span className="text-slate-300/90 px-2 py-0.5 rounded bg-black/50 leading-none">
            Page {currentPage} / {totalPages}
            {takeMarkers.length > 0 ? ` · ${takeMarkers.length} takes` : ''}
          </span>
        ) : duration > 0 ? (
          <span className="text-slate-300/85 px-2 py-0.5 rounded bg-black/50 leading-none">
            {takeMarkers.length > 1 ? `${takeMarkers.length} takes · Click to cue` : 'Click to cue'}
          </span>
        ) : null}
      </div>
    </div>
  );
}
