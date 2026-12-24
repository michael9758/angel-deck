import type { TapeProjectMeta } from '../types';
import { sanitizeFilename } from './format';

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

function triggerDownload(blob: Blob, filename: string): void {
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
 * Encodes mono Float32 PCM into a standard 16-bit RIFF/WAVE file at native sample rate.
 */
export function exportWavFile(
  samples: Float32Array,
  sampleRate: number,
  title: string
): void {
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

  const blob = new Blob([buffer], { type: 'audio/wav' });
  triggerDownload(blob, `${sanitizeFilename(title)}.wav`);
}

/**
 * Saves a lossless single-track `.tape` project file:
 * [4-byte uint32 LE metadata length][UTF-8 JSON metadata][16-bit LE PCM samples]
 */
export function saveTapeProjectFile(params: {
  title: string;
  sampleRate: number;
  samples: Float32Array;
  position: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
}): void {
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
  triggerDownload(blob, `${sanitizeFilename(meta.title)}.tape`);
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
