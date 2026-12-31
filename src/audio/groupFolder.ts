import type { TapeProjectMeta } from '../types';
import { sanitizeFilename } from './format';

export type FolderPermissionState = 'granted' | 'prompt' | 'denied';
export type FolderSupportStatus = 'ok' | 'iframe' | 'unsupported';

interface PermissionOptions {
  mode: 'read' | 'readwrite';
}

export interface DirectoryHandleLike {
  readonly kind: 'directory';
  readonly name: string;
  queryPermission?: (descriptor: PermissionOptions) => Promise<FolderPermissionState>;
  requestPermission?: (descriptor: PermissionOptions) => Promise<FolderPermissionState>;
  entries?: () => AsyncIterable<[string, FileSystemHandle]>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<FileSystemFileHandle>;
  removeEntry?: (name: string) => Promise<void>;
}

/**
 * Detects whether Chrome's File System Access API directory picker is available
 * and usable (cross-origin preview iframes block showDirectoryPicker).
 */
export function getPresetFolderSupport(): FolderSupportStatus {
  if (typeof window === 'undefined') return 'unsupported';
  if (typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker !== 'function') {
    return 'unsupported';
  }
  try {
    if (window.self !== window.top) {
      return 'iframe';
    }
  } catch {
    return 'iframe';
  }
  return 'ok';
}

/**
 * Opens Chrome's folder picker so the user (or helper) can choose a preset folder once.
 */
export async function pickGroupFolder(): Promise<DirectoryHandleLike | null> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: {
        id?: string;
        mode?: 'read' | 'readwrite';
        startIn?: string;
      }) => Promise<DirectoryHandleLike>;
    }
  ).showDirectoryPicker;

  if (typeof picker !== 'function') {
    throw new Error('This browser does not support choosing a preset folder.');
  }

  try {
    return await picker({
      id: 'angel-deck-group-folder',
      mode: 'readwrite',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

export async function queryFolderPermission(
  handle: DirectoryHandleLike,
  mode: 'read' | 'readwrite'
): Promise<FolderPermissionState> {
  if (typeof handle.queryPermission !== 'function') {
    return 'granted';
  }
  try {
    return await handle.queryPermission({ mode });
  } catch {
    return 'prompt';
  }
}

export async function requestFolderPermission(
  handle: DirectoryHandleLike,
  mode: 'read' | 'readwrite'
): Promise<FolderPermissionState> {
  if (typeof handle.requestPermission !== 'function') {
    return 'granted';
  }
  try {
    return await handle.requestPermission({ mode });
  } catch {
    return 'denied';
  }
}

/**
 * Ensures folder permission synchronously from a user gesture. Avoids prompting
 * when Chrome already remembers permission for the current session.
 */
export async function ensureFolderPermission(
  handle: DirectoryHandleLike,
  mode: 'read' | 'readwrite'
): Promise<boolean> {
  const current = await queryFolderPermission(handle, mode);
  if (current === 'granted') return true;
  const next = await requestFolderPermission(handle, mode);
  return next === 'granted';
}

/**
 * Detects whether Chrome's File System Access API save file picker is available
 * and usable (cross-origin preview iframes block showSaveFilePicker).
 */
export function getSaveFilePickerSupport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker !== 'function') {
    return false;
  }
  try {
    if (window.self !== window.top) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

/**
 * Opens the browser's native Save As dialog so the user can choose a location
 * and confirm any overwrite natively. Returns null if cancelled.
 */
export async function pickSaveFile(
  suggestedName: string,
  options: { description: string; mimeType: string; extension: string }
): Promise<FileSystemFileHandle | null> {
  const picker = (
    window as unknown as {
      showSaveFilePicker?: (opts?: {
        suggestedName?: string;
        types?: { description: string; accept: Record<string, string[]> }[];
      }) => Promise<FileSystemFileHandle>;
    }
  ).showSaveFilePicker;

  if (typeof picker !== 'function') {
    throw new Error('This browser does not support choosing a save location.');
  }

  const ext = options.extension.startsWith('.') ? options.extension : `.${options.extension}`;
  try {
    return await picker({
      suggestedName,
      types: [
        {
          description: options.description,
          accept: { [options.mimeType]: [ext] },
        },
      ],
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

/**
 * Finds an existing file in the target folder matching the desired filename
 * (case-insensitive) and returns its actual stored name, or null if none exists.
 */
export async function findExistingFilename(
  dirHandle: DirectoryHandleLike,
  title: string,
  extension: string
): Promise<string | null> {
  const safeExt = extension.startsWith('.') ? extension : `.${extension}`;
  const candidate = `${sanitizeFilename(title)}${safeExt}`;
  const targetLower = candidate.toLowerCase();

  if (typeof dirHandle.entries === 'function') {
    for await (const [name, entryHandle] of dirHandle.entries()) {
      if (entryHandle.kind === 'file' && name.toLowerCase() === targetLower) {
        return name;
      }
    }
    return null;
  }

  try {
    await dirHandle.getFileHandle(candidate, { create: false });
    return candidate;
  } catch (err) {
    if (isNotFoundError(err)) {
      return null;
    }
    throw err;
  }
}

export async function writeBlobToFileHandle(
  fileHandle: FileSystemFileHandle,
  blob: Blob
): Promise<void> {
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // Ignore abort errors
    }
    throw err;
  }
}

export async function writeBlobToFolder(
  dirHandle: DirectoryHandleLike,
  filename: string,
  blob: Blob
): Promise<void> {
  const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
  await writeBlobToFileHandle(fileHandle, blob);
}

export async function deleteFileFromFolder(
  dirHandle: DirectoryHandleLike,
  filename: string
): Promise<void> {
  if (typeof dirHandle.removeEntry !== 'function') {
    throw new Error('This browser cannot delete files from the selected folder.');
  }
  await dirHandle.removeEntry(filename);
}

export interface FolderTapeEntry {
  filename: string;
  displayTitle: string;
  lastModified: number;
  sizeBytes: number;
  handle: FileSystemFileHandle;
}

/**
 * Reads only the small JSON header of a .tape file so listing many recordings
 * in a synced folder stays fast and lightweight.
 */
async function peekTapeTitle(file: File): Promise<string | null> {
  try {
    if (file.size < 8) return null;
    const lenBuf = await file.slice(0, 4).arrayBuffer();
    const metaLen = new DataView(lenBuf).getUint32(0, true);
    if (metaLen <= 0 || metaLen > 32_768 || 4 + metaLen > file.size) {
      return null;
    }
    const metaBuf = await file.slice(4, 4 + metaLen).arrayBuffer();
    const meta = JSON.parse(new TextDecoder().decode(metaBuf)) as Partial<TapeProjectMeta>;
    const rawFormat = meta.format as string | undefined;
    if (rawFormat !== 'Angel-deck-tape' && rawFormat !== 'silver-deck-tape') {
      return null;
    }
    return typeof meta.title === 'string' && meta.title.trim() ? meta.title.trim() : null;
  } catch {
    return null;
  }
}

export async function listTapeFilesInFolder(
  dirHandle: DirectoryHandleLike
): Promise<FolderTapeEntry[]> {
  if (typeof dirHandle.entries !== 'function') {
    throw new Error('This browser cannot list files inside the selected folder.');
  }

  const results: FolderTapeEntry[] = [];
  for await (const [name, entryHandle] of dirHandle.entries()) {
    if (entryHandle.kind !== 'file' || !name.toLowerCase().endsWith('.tape')) {
      continue;
    }
    const fileHandle = entryHandle as FileSystemFileHandle;
    try {
      const file = await fileHandle.getFile();
      const headerTitle = await peekTapeTitle(file);
      results.push({
        filename: name,
        displayTitle: headerTitle || name.replace(/\.tape$/i, ''),
        lastModified: file.lastModified,
        sizeBytes: file.size,
        handle: fileHandle,
      });
    } catch {
      // Skip unreadable or still-syncing entries rather than breaking the whole list
    }
  }

  results.sort((a, b) => b.lastModified - a.lastModified);
  return results;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function formatSavedDate(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  try {
    return new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return '';
  }
}

export function isNotFoundError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'NotFoundError';
}
