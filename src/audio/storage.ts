import type {
  AudioSettings,
  SavedTapeAudioRecord,
  SavedTapeMetaRecord,
  SavedTapeRecord,
  SerializedSliceUndoEntry,
  SliceUndoEntry,
} from '../types';

const DB_NAME = 'silver-deck-recorder';
const DB_VERSION = 2;
const STORE_NAME = 'tapes';
const FOLDER_STORE_NAME = 'groupFolder';
const FOLDER_KEY = 'default-group-folder';
const LEGACY_ACTIVE_KEY = 'active-tape';
const META_KEY = 'active-meta';
const AUDIO_KEY = 'active-audio';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      dbPromise = null;
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(FOLDER_STORE_NAME)) {
        db.createObjectStore(FOLDER_STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open local database.'));
    };
  });
  return dbPromise;
}

/**
 * Avoids allocating a full JS copy when the Float32Array owns its entire ArrayBuffer
 * (IndexedDB structured cloning reads synchronously during store.put).
 */
function toArrayBuffer(arr: Float32Array): ArrayBuffer {
  if (
    arr.byteOffset === 0 &&
    arr.byteLength === arr.buffer.byteLength &&
    arr.buffer instanceof ArrayBuffer
  ) {
    return arr.buffer;
  }
  const copy = new Float32Array(arr.length);
  copy.set(arr);
  return copy.buffer;
}

function serializeStack(stack: SliceUndoEntry[]): SerializedSliceUndoEntry[] {
  return stack.map((entry) => ({
    startSample: entry.startSample,
    patchBuffer: toArrayBuffer(entry.patchSamples),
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

export async function saveTapeMetaToIndexedDB(params: {
  title: string;
  sampleRate: number;
  position: number;
  lastTakeStart: number | null;
  takeMarkers: number[];
  settings: AudioSettings;
}): Promise<void> {
  const db = await openDatabase();
  const record: SavedTapeMetaRecord = {
    id: META_KEY,
    title: params.title,
    sampleRate: params.sampleRate,
    position: params.position,
    lastTakeStart: params.lastTakeStart,
    takeMarkers: [...params.takeMarkers],
    settings: params.settings,
    updatedAt: Date.now(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save metadata locally.'));
  });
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
  const now = Date.now();
  const metaRecord: SavedTapeMetaRecord = {
    id: META_KEY,
    title: params.title,
    sampleRate: params.sampleRate,
    position: params.position,
    lastTakeStart: params.lastTakeStart,
    takeMarkers: [...params.takeMarkers],
    settings: params.settings,
    updatedAt: now,
  };
  const audioRecord: SavedTapeAudioRecord = {
    id: AUDIO_KEY,
    sampleRate: params.sampleRate,
    pcmBuffer: toArrayBuffer(params.samples),
    undoStack: serializeStack(params.undoStack),
    redoStack: serializeStack(params.redoStack),
    updatedAt: now,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(metaRecord);
    store.put(audioRecord);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to save recording locally.'));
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
      const store = tx.objectStore(STORE_NAME);
      const metaReq = store.get(META_KEY);
      const audioReq = store.get(AUDIO_KEY);
      const legacyReq = store.get(LEGACY_ACTIVE_KEY);

      tx.oncomplete = () => {
        const meta = metaReq.result as SavedTapeMetaRecord | undefined;
        const audio = audioReq.result as SavedTapeAudioRecord | undefined;
        const legacy = legacyReq.result as SavedTapeRecord | undefined;

        if (meta) {
          const markers = Array.isArray(meta.takeMarkers)
            ? meta.takeMarkers.filter((m) => Number.isFinite(m) && m >= 0)
            : meta.lastTakeStart !== null && Number.isFinite(meta.lastTakeStart)
              ? [meta.lastTakeStart]
              : [];
          const rawBuf = audio?.pcmBuffer ?? legacy?.pcmBuffer;
          resolve({
            title: meta.title || 'Untitled Recording',
            sampleRate: meta.sampleRate || audio?.sampleRate || 48000,
            samples: rawBuf ? new Float32Array(rawBuf) : new Float32Array(0),
            position: Number.isFinite(meta.position) ? meta.position : 0,
            lastTakeStart: meta.lastTakeStart ?? null,
            takeMarkers: markers,
            undoStack: deserializeStack(audio?.undoStack ?? legacy?.undoStack),
            redoStack: deserializeStack(audio?.redoStack ?? legacy?.redoStack),
            settings: meta.settings,
            updatedAt: meta.updatedAt,
          });
          return;
        }

        if (legacy) {
          const markers = Array.isArray(legacy.takeMarkers)
            ? legacy.takeMarkers.filter((m) => Number.isFinite(m) && m >= 0)
            : legacy.lastTakeStart !== null && Number.isFinite(legacy.lastTakeStart)
              ? [legacy.lastTakeStart]
              : [];
          resolve({
            title: legacy.title || 'Untitled Recording',
            sampleRate: legacy.sampleRate || 48000,
            samples: new Float32Array(legacy.pcmBuffer),
            position: Number.isFinite(legacy.position) ? legacy.position : 0,
            lastTakeStart: legacy.lastTakeStart ?? null,
            takeMarkers: markers,
            undoStack: deserializeStack(legacy.undoStack),
            redoStack: deserializeStack(legacy.redoStack),
            settings: legacy.settings,
            updatedAt: legacy.updatedAt,
          });
          return;
        }

        resolve(null);
      };
      tx.onerror = () => reject(tx.error);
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
      const store = tx.objectStore(STORE_NAME);
      store.delete(META_KEY);
      store.delete(AUDIO_KEY);
      store.delete(LEGACY_ACTIVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

export interface StoredGroupFolder {
  id: string;
  handle: FileSystemDirectoryHandle;
  name: string;
  connectedAt: number;
}

export async function saveGroupFolderHandle(
  handle: FileSystemDirectoryHandle
): Promise<void> {
  const db = await openDatabase();
  const record: StoredGroupFolder = {
    id: FOLDER_KEY,
    handle,
    name: handle.name || 'Group Folder',
    connectedAt: Date.now(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(FOLDER_STORE_NAME, 'readwrite');
    tx.objectStore(FOLDER_STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Failed to remember folder.'));
  });
}

export async function loadGroupFolderHandle(): Promise<StoredGroupFolder | null> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(FOLDER_STORE_NAME, 'readonly');
      const req = tx.objectStore(FOLDER_STORE_NAME).get(FOLDER_KEY);
      tx.oncomplete = () => {
        const result = req.result as StoredGroupFolder | undefined;
        resolve(result ?? null);
      };
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

export async function clearGroupFolderHandle(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(FOLDER_STORE_NAME, 'readwrite');
      tx.objectStore(FOLDER_STORE_NAME).delete(FOLDER_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore cleanup errors
  }
}

