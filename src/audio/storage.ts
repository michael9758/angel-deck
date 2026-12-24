import type {
  AudioSettings,
  SavedTapeRecord,
  SerializedSliceUndoEntry,
  SliceUndoEntry,
} from '../types';

const DB_NAME = 'silver-deck-recorder';
const DB_VERSION = 1;
const STORE_NAME = 'tapes';
const ACTIVE_KEY = 'active-tape';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open local database.'));
  });
}

function cloneToArrayBuffer(arr: Float32Array): ArrayBuffer {
  const copy = new Float32Array(arr.length);
  copy.set(arr);
  return copy.buffer;
}

function serializeStack(stack: SliceUndoEntry[]): SerializedSliceUndoEntry[] {
  return stack.map((entry) => ({
    startSample: entry.startSample,
    patchBuffer: cloneToArrayBuffer(entry.patchSamples),
    replacedLength: entry.replacedLength,
    prevPosition: entry.prevPosition,
    nextPosition: entry.nextPosition,
    prevMarkers: [...entry.prevMarkers],
    nextMarkers: [...entry.nextMarkers],
    prevLastTakeStart: entry.prevLastTakeStart,
    nextLastTakeStart: entry.nextLastTakeStart,
  }));
}

function deserializeStack(raw: SerializedSliceUndoEntry[] | undefined): SliceUndoEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => ({
    startSample: entry.startSample,
    patchSamples: new Float32Array(entry.patchBuffer),
    replacedLength: entry.replacedLength,
    prevPosition: Number.isFinite(entry.prevPosition) ? entry.prevPosition : 0,
    nextPosition: Number.isFinite(entry.nextPosition) ? entry.nextPosition : 0,
    prevMarkers: Array.isArray(entry.prevMarkers) ? entry.prevMarkers : [],
    nextMarkers: Array.isArray(entry.nextMarkers) ? entry.nextMarkers : [],
    prevLastTakeStart: entry.prevLastTakeStart ?? null,
    nextLastTakeStart: entry.nextLastTakeStart ?? null,
  }));
}

export async function saveTapeToIndexedDB(params: {
  title: string;
  sampleRate: number;
  samples: Float32Array;
  position: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
  undoStack: SliceUndoEntry[];
  redoStack: SliceUndoEntry[];
  settings: AudioSettings;
}): Promise<void> {
  const db = await openDatabase();
  const record: SavedTapeRecord = {
    id: ACTIVE_KEY,
    title: params.title,
    sampleRate: params.sampleRate,
    pcmBuffer: cloneToArrayBuffer(params.samples),
    position: params.position,
    lastTakeStart: params.lastTakeStart,
    takeMarkers: [...params.takeMarkers],
    undoStack: serializeStack(params.undoStack),
    redoStack: serializeStack(params.redoStack),
    settings: params.settings,
    updatedAt: Date.now(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save recording locally.'));
    };
  });
}

export interface LoadedLocalTape {
  title: string;
  sampleRate: number;
  samples: Float32Array;
  position: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
  undoStack: SliceUndoEntry[];
  redoStack: SliceUndoEntry[];
  settings: AudioSettings;
  updatedAt: number;
}

export async function loadTapeFromIndexedDB(): Promise<LoadedLocalTape | null> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const request = tx.objectStore(STORE_NAME).get(ACTIVE_KEY);
      request.onsuccess = () => {
        const record = request.result as SavedTapeRecord | undefined;
        db.close();
        if (!record) {
          resolve(null);
          return;
        }
        const markers = Array.isArray(record.takeMarkers)
          ? record.takeMarkers.filter((m) => Number.isFinite(m) && m >= 0)
          : record.lastTakeStart !== null && Number.isFinite(record.lastTakeStart)
            ? [record.lastTakeStart]
            : [];
        resolve({
          title: record.title || 'Untitled Recording',
          sampleRate: record.sampleRate || 48000,
          samples: new Float32Array(record.pcmBuffer),
          position: Number.isFinite(record.position) ? record.position : 0,
          lastTakeStart: record.lastTakeStart ?? null,
          takeMarkers: markers,
          undoStack: deserializeStack(record.undoStack),
          redoStack: deserializeStack(record.redoStack),
          settings: record.settings,
          updatedAt: record.updatedAt,
        });
      };
      request.onerror = () => {
        db.close();
        reject(request.error);
      };
    });
  } catch {
    return null;
  }
}

export async function clearTapeFromIndexedDB(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(ACTIVE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Ignore cleanup errors
  }
}
