import type { AudioSettings, RedoEntry, SavedTapeRecord, UndoEntry } from '../types';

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

export async function saveTapeToIndexedDB(params: {
  title: string;
  sampleRate: number;
  samples: Float32Array;
  position: number;
  lastTakeStart: number | null;
  undoEntry: UndoEntry | null;
  redoEntry: RedoEntry | null;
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
    undoEntry: params.undoEntry
      ? {
          previousBuffer: cloneToArrayBuffer(params.undoEntry.previousSamples),
          takeStartPosition: params.undoEntry.takeStartPosition,
          takeEndPosition: params.undoEntry.takeEndPosition,
        }
      : null,
    redoEntry: params.redoEntry
      ? {
          nextBuffer: cloneToArrayBuffer(params.redoEntry.nextSamples),
          endPosition: params.redoEntry.endPosition,
        }
      : null,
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
  undoEntry: UndoEntry | null;
  redoEntry: RedoEntry | null;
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
        resolve({
          title: record.title || 'Untitled Recording',
          sampleRate: record.sampleRate || 48000,
          samples: new Float32Array(record.pcmBuffer),
          position: Number.isFinite(record.position) ? record.position : 0,
          lastTakeStart: record.lastTakeStart ?? null,
          undoEntry: record.undoEntry
            ? {
                previousSamples: new Float32Array(record.undoEntry.previousBuffer),
                takeStartPosition: record.undoEntry.takeStartPosition,
                takeEndPosition: record.undoEntry.takeEndPosition,
              }
            : null,
          redoEntry: record.redoEntry
            ? {
                nextSamples: new Float32Array(record.redoEntry.nextBuffer),
                endPosition: record.redoEntry.endPosition,
              }
            : null,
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
