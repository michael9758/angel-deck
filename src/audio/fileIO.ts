import { Mp3Encoder } from '@breezystack/lamejs';
import type { TapeProjectMeta } from '../types';
import { sanitizeFilename } from './format';

export type ExportAudioFormat = 'wav' | 'mp3';

export const MP3_BITRATE_KBPS = 128;

function floatToInt16Array(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function floatToInt16Buffer(samples: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

function int16BufferToFloat(buffer: ArrayBuffer, byteOffset: number, sampleCount: number): Float32Array {
  const view = new DataView(buffer, byteOffset, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Estimates output file size for WAV or mono 128 kbps MP3 exports.
 */
export function estimateExportSizeBytes(
  sampleCount: number,
  sampleRate: number,
  format: ExportAudioFormat
): number {
  if (sampleCount <= 0 || sampleRate <= 0) return 0;
  if (format === 'wav') {
    return 44 + sampleCount * 2;
  }
  const durationSeconds = sampleCount / sampleRate;
  return Math.max(1024, Math.round(durationSeconds * ((MP3_BITRATE_KBPS * 1000) / 8)));
}

/**
 * Builds a standard mono 16-bit RIFF/WAVE Blob at native sample rate.
 */
export function buildWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const dataLength = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate (1 ch * 16 bit)
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeString(36, 'data');
  view.setUint32(40, dataLength, true);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * Encodes mono Float32 PCM into a standard 16-bit RIFF/WAVE file at native sample rate.
 */
export function exportWavFile(
  samples: Float32Array,
  sampleRate: number,
  title: string
): string {
  const filename = `${sanitizeFilename(title)}.wav`;
  const blob = buildWavBlob(samples, sampleRate);
  triggerDownload(blob, filename);
  return filename;
}

const VALID_MP3_RATES = new Set([8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]);

/**
 * Builds a compact mono MP3 Blob using @breezystack/lamejs.
 * Yields periodically to the event loop so the UI stays responsive on longer recordings.
 */
export async function buildMp3Blob(
  samples: Float32Array,
  sampleRate: number,
  onProgress?: (fraction: number) => void
): Promise<Blob> {
  const safeRate = VALID_MP3_RATES.has(sampleRate) ? sampleRate : 44100;
  const int16 = floatToInt16Array(samples);
  const encoder = new Mp3Encoder(1, safeRate, MP3_BITRATE_KBPS);
  const blockSize = 1152;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const total = int16.length;

  let blocksSinceYield = 0;
  for (let offset = 0; offset < total; offset += blockSize) {
    const slice = int16.subarray(offset, Math.min(offset + blockSize, total));
    const encoded = encoder.encodeBuffer(slice);
    if (encoded.length > 0) {
      chunks.push(new Uint8Array(encoded));
    }
    blocksSinceYield++;
    if (blocksSinceYield >= 48) {
      blocksSinceYield = 0;
      onProgress?.(Math.min(0.95, offset / Math.max(1, total)));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    chunks.push(new Uint8Array(tail));
  }
  onProgress?.(1);

  return new Blob(chunks, { type: 'audio/mpeg' });
}

/**
 * Builds a lossless single-track `.tape` project Blob:
 * [4-byte uint32 LE metadata length][UTF-8 JSON metadata][16-bit LE PCM samples]
 */
export function buildTapeProjectBlob(params: {
  title: string;
  sampleRate: number;
  samples: Float32Array;
  position: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
}): { blob: Blob; filename: string } {
  const meta: TapeProjectMeta = {
    filetypeVersion: 1,
    format: 'Angel-deck-tape',
    title: params.title.slice(0, 120) || 'Untitled Recording',
    sampleRate: params.sampleRate,
    bitDepth: 16,
    samples: params.samples.length,
    position: params.position,
    lastTakeStart: params.lastTakeStart,
    takeMarkers: [...params.takeMarkers],
    savedAt: new Date().toISOString(),
  };

  const encoder = new TextEncoder();
  const metaBytes = encoder.encode(JSON.stringify(meta));
  const lengthHeader = new Uint32Array([metaBytes.byteLength]);
  const pcmBuffer = floatToInt16Buffer(params.samples);

  const blob = new Blob([lengthHeader.buffer, metaBytes, pcmBuffer], {
    type: 'application/octet-stream',
  });
  return { blob, filename: `${sanitizeFilename(meta.title)}.tape` };
}

/**
 * Saves a lossless single-track `.tape` project file via browser download.
 */
export function saveTapeProjectFile(params: {
  title: string;
  sampleRate: number;
  samples: Float32Array;
  position: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
}): string {
  const { blob, filename } = buildTapeProjectBlob(params);
  triggerDownload(blob, filename);
  return filename;
}

export interface ParsedTapeProject {
  title: string;
  sampleRate: number;
  samples: Float32Array;
  position: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
}

export async function loadTapeProjectFile(file: File): Promise<ParsedTapeProject> {
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength < 8) {
    throw new Error('This file is too short to be a valid project file.');
  }

  const headerView = new DataView(buffer, 0, 4);
  const metaLen = headerView.getUint32(0, true);
  if (metaLen <= 0 || 4 + metaLen > buffer.byteLength) {
    throw new Error('This file is not a valid Angel Deck (.tape) project.');
  }

  const decoder = new TextDecoder();
  let meta: TapeProjectMeta;
  try {
    const jsonText = decoder.decode(new Uint8Array(buffer, 4, metaLen));
    meta = JSON.parse(jsonText) as TapeProjectMeta;
  } catch {
    throw new Error('Could not read project metadata from this file.');
  }

  const rawFormat = meta.format as string;
  if ((rawFormat !== 'Angel-deck-tape' && rawFormat !== 'silver-deck-tape') || meta.filetypeVersion !== 1) {
    throw new Error('Unsupported project format. Please choose a .tape project file.');
  }

  const pcmOffset = 4 + metaLen;
  const expectedBytes = meta.samples * 2;
  if (pcmOffset + expectedBytes > buffer.byteLength) {
    throw new Error('This project file appears to be incomplete or damaged.');
  }

  const samples = int16BufferToFloat(buffer, pcmOffset, meta.samples);
  const sampleRate =
    Number.isFinite(meta.sampleRate) && meta.sampleRate >= 8000 ? meta.sampleRate : 48000;

  const markers = Array.isArray(meta.takeMarkers)
    ? meta.takeMarkers.filter((m) => Number.isFinite(m) && m >= 0)
    : Number.isFinite(meta.lastTakeStart ?? NaN)
      ? [meta.lastTakeStart as number]
      : [];

  return {
    title: meta.title || file.name.replace(/\.tape$/i, '') || 'Untitled Recording',
    sampleRate,
    samples,
    position: Number.isFinite(meta.position) ? meta.position : 0,
    lastTakeStart: Number.isFinite(meta.lastTakeStart ?? NaN) ? meta.lastTakeStart : null,
    takeMarkers: markers,
  };
}
