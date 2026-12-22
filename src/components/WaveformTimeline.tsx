import { useEffect, useRef, useState } from 'react';
import { formatTime } from '../audio/format';

interface WaveformTimelineProps {
  peaks: Float32Array;
  position: number;
  duration: number;
  lastTakeStart: number | null;
  isRecording?: boolean;
  onSeek: (seconds: number) => void;
}

export function WaveformTimeline({
  peaks,
  position,
  duration,
  lastTakeStart,
  isRecording = false,
  onSeek,
}: WaveformTimelineProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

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

    // Clear transparent so the smoked cassette window background shines through
    ctx.clearRect(0, 0, width, height);

    // Subtle horizontal calibration center line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();

    if (duration <= 0 || peaks.length === 0) {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.font = '13px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        isRecording ? 'Listening for voice…' : 'Press Record to begin capturing audio',
        width / 2,
        height / 2
      );
      return;
    }

    const playRatio = Math.max(0, Math.min(1, position / duration));
    const playX = playRatio * width;
    const takeStartX =
      lastTakeStart !== null && lastTakeStart >= 0 && lastTakeStart <= duration
        ? (lastTakeStart / duration) * width
        : null;

    // Subtle played or actively-recording region tint
    if (isRecording && takeStartX !== null && playX > takeStartX) {
      ctx.fillStyle = 'rgba(245, 166, 35, 0.08)';
      ctx.fillRect(0, 0, takeStartX, height);
      ctx.fillStyle = 'rgba(201, 52, 43, 0.22)';
      ctx.fillRect(takeStartX, 0, playX - takeStartX, height);
    } else {
      ctx.fillStyle = 'rgba(245, 166, 35, 0.1)';
      ctx.fillRect(0, 0, playX, height);
    }

    // Draw crisp waveform amplitude bars inside the cassette glass window
    const barCount = Math.min(peaks.length, Math.floor(width / 3));
    const barGap = width / barCount;
    const barWidth = Math.max(1.5, barGap * 0.62);
    const midY = height / 2;

    for (let i = 0; i < barCount; i++) {
      const peakIdx = Math.floor((i / barCount) * peaks.length);
      const val = Math.min(1, (peaks[peakIdx] ?? 0) * 1.5);
      const barH = Math.max(2, val * (height - 26));
      const x = i * barGap;
      const isActiveTakeBar =
        isRecording && takeStartX !== null && x >= takeStartX && x <= playX;
      const isPlayed = x <= playX;

      if (isActiveTakeBar) {
        ctx.fillStyle = '#ff6d61';
      } else if (isPlayed) {
        ctx.fillStyle = '#f5b84b';
      } else {
        ctx.fillStyle = '#8b97a8';
      }
      ctx.fillRect(x, midY - barH / 2, barWidth, barH);
    }

    // Dashed marker for last take start position
    if (takeStartX !== null) {
      ctx.save();
      ctx.strokeStyle = 'rgba(239, 98, 86, 0.9)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(takeStartX, 0);
      ctx.lineTo(takeStartX, height);
      ctx.stroke();
      ctx.restore();
    }

    // Crisp playhead needle
    ctx.fillStyle = isRecording ? '#ff564a' : '#ffffff';
    ctx.fillRect(Math.max(0, Math.min(width - 2, playX - 1)), 0, 2, height);
  }, [size, peaks, position, duration, lastTakeStart, isRecording]);

  const handlePointer = (clientX: number) => {
    if (duration <= 0 || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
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
        } else if (e.key === 'End') {
          e.preventDefault();
          onSeek(duration);
        }
      }}
      className={`relative w-full h-full overflow-hidden ${
        duration > 0 ? 'cursor-pointer' : 'cursor-default'
      }`}
    >
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* Subtle inlaid timestamps right inside the bottom edge of the glass slot */}
      <div className="pointer-events-none absolute inset-x-2.5 bottom-1 flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-300/85">
        <span>00:00</span>
        {isRecording && lastTakeStart !== null ? (
          <span className="text-red-300">Recording from {formatTime(lastTakeStart)}</span>
        ) : lastTakeStart !== null && duration > 0 ? (
          <span className="text-amber-200/80">Take start {formatTime(lastTakeStart)}</span>
        ) : duration > 0 ? (
          <span>Click to cue</span>
        ) : null}
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}
