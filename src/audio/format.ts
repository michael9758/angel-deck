export function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalSeconds = Math.floor(safe);
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function sanitizeFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .toLowerCase();
  return cleaned || 'untitled-recording';
}

/**
 * Downsamples a mono Float32Array into normalized peak bins (0..1)
 * for smooth waveform canvas rendering.
 */
export function computeWaveformPeaks(
  samples: Float32Array,
  bins = 360
): Float32Array {
  const out = new Float32Array(bins);
  if (samples.length === 0) return out;

  const step = samples.length / bins;
  for (let i = 0; i < bins; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * step)));
    let maxAbs = 0;
    // Sample with small stride for very long recordings so peak updates stay instant
    const stride = end - start > 2000 ? Math.floor((end - start) / 1000) : 1;
    for (let j = start; j < end; j += stride) {
      const v = Math.abs(samples[j]);
      if (v > maxAbs) maxAbs = v;
    }
    out[i] = Math.min(1, maxAbs);
  }
  return out;
}
