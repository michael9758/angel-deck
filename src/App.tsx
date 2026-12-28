/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  FilePlus,
  FolderOpen,
  Menu,
  Redo2,
  Save,
  Settings,
  SkipBack,
  SkipForward,
  Undo2,
  AlertCircle,
  X,
} from 'lucide-react';
import { TapeEngine } from './audio/tapeEngine';
import { formatTime, sanitizeFilename } from './audio/format';
import {
  buildMp3Blob,
  buildTapeProjectBlob,
  buildWavBlob,
  loadTapeProjectFile,
  triggerDownload,
  type ExportAudioFormat,
} from './audio/fileIO';
import {
  ensureFolderPermission,
  getPresetFolderSupport,
  isNotFoundError,
  listTapeFilesInFolder,
  pickGroupFolder,
  queryFolderPermission,
  resolveUniqueFilename,
  writeBlobToFolder,
  type DirectoryHandleLike,
  type FolderSupportStatus,
  type FolderTapeEntry,
} from './audio/groupFolder';
import {
  clearGroupFolderHandle,
  clearTapeFromIndexedDB,
  loadGroupFolderHandle,
  loadTapeFromIndexedDB,
  saveGroupFolderHandle,
  saveTapeMetaToIndexedDB,
  saveTapeToIndexedDB,
} from './audio/storage';
import {
  DEFAULT_SETTINGS,
  MAX_UNDO_STEPS,
  type AudioSettings,
  type TapeEngineState,
} from './types';
import { AnalogVuMeter } from './components/AnalogVuMeter';
import { CassetteDeck } from './components/CassetteDeck';
import { FaderSlider } from './components/FaderSlider';
import { TransportControls } from './components/TransportControls';
import { SettingsModal } from './components/SettingsModal';
import { ConfirmModal } from './components/ConfirmModal';
import { FolderRecordingsModal } from './components/FolderRecordingsModal';
import { ExportModal } from './components/ExportModal';
import {
  BrassCornerScrews,
  HollyHeaderArtwork,
} from './components/HollySprig';
import { useChristmasSeason } from './utils/season';

const INITIAL_ENGINE_STATE: TapeEngineState = {
  mode: 'stopped',
  isPaused: false,
  shuttleSpeed: 1,
  isTakeSpooling: false,
  isMicLive: false,
  micPermission: 'prompt',
  position: 0,
  duration: 0,
  sampleRate: 48000,
  hasAudio: false,
  lastTakeStart: null,
  takeMarkers: [],
  canUndo: false,
  canRedo: false,
  undoCount: 0,
  redoCount: 0,
  undoTargetPosition: null,
  undoTargetTakeNumber: null,
  undoableTakeNumbers: [],
  waveformVersion: 0,
  error: null,
};

function getTransportStatusLabel(
  mode: TapeEngineState['mode'],
  isPaused: boolean,
  shuttleSpeed: 1 | 2 | 3
): string {
  if (mode === 'recording') return isPaused ? 'Record Paused' : 'Recording';
  if (mode === 'playing') return isPaused ? 'Paused' : 'Playing';
  if (mode === 'rewinding') return `Rewinding ${shuttleSpeed}×`;
  if (mode === 'fastForwarding') return `Fast-Fwd ${shuttleSpeed}×`;
  if (isPaused) return 'Paused';
  return 'Ready';
}

const DEFAULT_TITLE = 'Untitled Recording';

function isUnnamedTitle(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || trimmed.toLowerCase() === DEFAULT_TITLE.toLowerCase();
}

export default function App() {
  const isChristmas = useChristmasSeason();
  const engineRef = useRef<TapeEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const desktopTitleInputRef = useRef<HTMLInputElement | null>(null);
  const mobileTitleInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleHighlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedRef = useRef(false);
  const pendingSaveAudioRef = useRef(false);
  const pendingSaveToastRef = useRef(false);

  const [engineState, setEngineState] = useState<TapeEngineState>(INITIAL_ENGINE_STATE);
  const [title, setTitle] = useState('Untitled Recording');
  const [settings, setSettings] = useState<AudioSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmNewOpen, setConfirmNewOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [metersOpen, setMetersOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [titleHighlight, setTitleHighlight] = useState(false);
  const [pageFocusToken, setPageFocusToken] = useState(0);

  // Preset Google Drive for Desktop folder state
  const [folderSupport] = useState<FolderSupportStatus>(() => getPresetFolderSupport());
  const [groupFolderHandle, setGroupFolderHandle] = useState<DirectoryHandleLike | null>(null);
  const [groupFolderName, setGroupFolderName] = useState<string | null>(null);
  const [folderNeedsPermission, setFolderNeedsPermission] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderEntries, setFolderEntries] = useState<FolderTapeEntry[]>([]);
  const [folderLoading, setFolderLoading] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [openingFilename, setOpeningFilename] = useState<string | null>(null);

  // Export modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportAudioSnapshot, setExportAudioSnapshot] = useState<{
    samples: Float32Array;
    sampleRate: number;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  const titleRef = useRef(title);
  const settingsRef = useRef(settings);
  const modalOpenRef = useRef(false);
  const currentTakeNumberRef = useRef(0);
  const frozenTakeButtonsRef = useRef({
    canGoPrevTake: false,
    canGoNextTake: false,
    canUndoCurrentTake: false,
    canRedo: false,
  });
  titleRef.current = title;
  settingsRef.current = settings;
  modalOpenRef.current = settingsOpen || confirmNewOpen || folderModalOpen || exportModalOpen;

  const showToast = useCallback((message: string, durationMs = 4200) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), durationMs);
  }, []);

  const promptForTapeName = useCallback(() => {
    setTitleHighlight(true);
    if (titleHighlightTimerRef.current) clearTimeout(titleHighlightTimerRef.current);
    titleHighlightTimerRef.current = setTimeout(() => setTitleHighlight(false), 3200);
    showToast('Please give the tape a name before saving');

    const input =
      desktopTitleInputRef.current && desktopTitleInputRef.current.offsetParent !== null
        ? desktopTitleInputRef.current
        : mobileTitleInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [showToast]);

  const scheduleAutoSave = useCallback(
    (includeAudio = false, notify = false) => {
      if (!hydratedRef.current || !engineRef.current) return;
      if (includeAudio) {
        pendingSaveAudioRef.current = true;
      }
      if (notify) {
        pendingSaveToastRef.current = true;
      }
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

      saveTimerRef.current = setTimeout(async () => {
        const engine = engineRef.current;
        if (!engine) return;
        const shouldWriteAudio = pendingSaveAudioRef.current;
        const shouldNotify = pendingSaveToastRef.current;
        pendingSaveAudioRef.current = false;
        pendingSaveToastRef.current = false;
        const raw = engine.getRawAudio();
        try {
          if (shouldWriteAudio) {
            await saveTapeToIndexedDB({
              title: titleRef.current,
              sampleRate: raw.sampleRate,
              samples: raw.samples,
              position: raw.position,
              lastTakeStart: raw.lastTakeStart,
              takeMarkers: raw.takeMarkers,
              undoStack: raw.undoStack,
              redoStack: raw.redoStack,
              settings: settingsRef.current,
            });
          } else {
            await saveTapeMetaToIndexedDB({
              title: titleRef.current,
              sampleRate: raw.sampleRate,
              position: raw.position,
              lastTakeStart: raw.lastTakeStart,
              takeMarkers: raw.takeMarkers,
              settings: settingsRef.current,
            });
          }
          if (shouldNotify) {
            showToast('Saved locally');
          }
        } catch {
          // Ignore storage quota / private browsing errors silently
        }
      }, 350);
    },
    [showToast]
  );

  // Initialize TapeEngine and restore any auto-saved session from IndexedDB
  useEffect(() => {
    const engine = new TapeEngine();
    engineRef.current = engine;

    const unsubscribe = engine.subscribe((nextState, reason) => {
      setEngineState(nextState);
      if (reason && ['recorded', 'undo', 'redo', 'loaded', 'cleared'].includes(reason)) {
        scheduleAutoSave(true, reason === 'recorded');
      } else if (reason && ['stop', 'ended'].includes(reason)) {
        scheduleAutoSave(false);
      }
    });

    (async () => {
      const saved = await loadTapeFromIndexedDB();
      if (saved) {
        const mergedSettings: AudioSettings = {
          ...DEFAULT_SETTINGS,
          ...saved.settings,
        };
        setTitle(saved.title);
        setSettings(mergedSettings);
        await engine.applySettings(mergedSettings);
        engine.loadData({
          samples: saved.samples,
          sampleRate: saved.sampleRate,
          position: saved.position,
          lastTakeStart: saved.lastTakeStart,
          takeMarkers: saved.takeMarkers,
          undoStack: saved.undoStack,
          redoStack: saved.redoStack,
        });
        setPageFocusToken((t) => t + 1);
        if (saved.samples.length > 0) {
          showToast('Restored last session');
        }
      } else {
        await engine.applySettings(DEFAULT_SETTINGS);
      }
      const savedFolder = await loadGroupFolderHandle();
      if (savedFolder && folderSupport === 'ok') {
        const handle = savedFolder.handle as unknown as DirectoryHandleLike;
        setGroupFolderHandle(handle);
        setGroupFolderName(savedFolder.name || handle.name || 'Group Folder');
        const perm = await queryFolderPermission(handle, 'readwrite');
        setFolderNeedsPermission(perm !== 'granted');
      }

      hydratedRef.current = true;
    })();

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (titleHighlightTimerRef.current) clearTimeout(titleHighlightTimerRef.current);
      unsubscribe();
      engine.dispose();
      engineRef.current = null;
    };
  }, [scheduleAutoSave, showToast, folderSupport]);

  // Keep engine synced whenever settings change
  const updateSettings = useCallback(
    (patch: Partial<AudioSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        void engineRef.current?.applySettings(next);
        return next;
      });
      scheduleAutoSave();
    },
    [scheduleAutoSave]
  );

  // Title edits also trigger auto-save
  const handleTitleChange = (nextTitle: string) => {
    setTitle(nextTitle);
    if (titleHighlight && !isUnnamedTitle(nextTitle)) {
      setTitleHighlight(false);
      if (titleHighlightTimerRef.current) clearTimeout(titleHighlightTimerRef.current);
    }
    scheduleAutoSave();
  };

  // Transport actions
  const handlePlay = useCallback(() => {
    engineRef.current?.play();
  }, []);

  const handleStop = useCallback(() => {
    engineRef.current?.stop();
  }, []);

  const handlePause = useCallback(() => {
    engineRef.current?.pause();
  }, []);

  const handleRecord = useCallback(() => {
    void engineRef.current?.record();
  }, []);

  const handleRewind = useCallback(() => {
    engineRef.current?.toggleRewind();
  }, []);

  const handleFastForward = useCallback(() => {
    engineRef.current?.toggleFastForward();
  }, []);

  const handleMicDetent = useCallback(() => {
    engineRef.current?.triggerDetentClick();
  }, []);

  const handleSpeakerVolumeChange = useCallback(
    (val: number) => updateSettings({ speakerVolume: val, isMuted: false }),
    [updateSettings]
  );

  const handleToggleMute = useCallback(
    () => updateSettings({ isMuted: !settingsRef.current.isMuted }),
    [updateSettings]
  );

  const handleMicVolumeChange = useCallback(
    (val: number) => updateSettings({ micVolume: val }),
    [updateSettings]
  );

  const handleSeek = useCallback(
    (sec: number) => {
      engineRef.current?.seek(sec);
      scheduleAutoSave();
    },
    [scheduleAutoSave]
  );

  const handleUndo = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const target = currentTakeNumberRef.current || null;
    const status = engine.spoolToUndoTake(target, (res) => {
      setPageFocusToken((t) => t + 1);
      showToast(`Take ${res.takeNumber} undone — cued to ${formatTime(res.position)}`);
    });
    if (status === 'blocked') {
      showToast(
        `Undo the newer overlapping take before undoing take ${target ?? ''}`.trim()
      );
    }
  }, [showToast]);

  const handlePrevTake = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.spoolToPreviousTake((res) => {
      setPageFocusToken((t) => t + 1);
      showToast(
        res.index === 0
          ? `Start of recording — ${formatTime(res.position)}`
          : `Take ${res.index} of ${res.total} — ${formatTime(res.position)}`
      );
      scheduleAutoSave();
    });
  }, [showToast, scheduleAutoSave]);

  const handleNextTake = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.spoolToNextTake((res) => {
      setPageFocusToken((t) => t + 1);
      showToast(
        res.index > res.total
          ? `End of recording — ${formatTime(res.position)}`
          : `Take ${res.index} of ${res.total} — ${formatTime(res.position)}`
      );
      scheduleAutoSave();
    });
  }, [showToast, scheduleAutoSave]);

  const handleRedo = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.spoolToRedoTake((res) => {
      setPageFocusToken((t) => t + 1);
      showToast(`Take restored — cued to ${formatTime(res.position)}`);
    });
  }, [showToast]);

  const getWindowPeaks = useCallback(
    (viewStart: number, viewDuration: number, bins: number) => {
      return (
        engineRef.current?.getWaveformWindowPeaks(viewStart, viewDuration, bins) ??
        new Float32Array(bins)
      );
    },
    []
  );

  const handleCheckMic = useCallback(async () => {
    const ok = await engineRef.current?.enableMic();
    if (ok) {
      showToast('Microphone is live — speak to check the VU needle');
    }
  }, [showToast]);

  // Preset Google Drive folder setup helpers
  const handleChooseGroupFolder = useCallback(async () => {
    try {
      const handle = await pickGroupFolder();
      if (!handle) return;
      await saveGroupFolderHandle(handle as unknown as FileSystemDirectoryHandle);
      setGroupFolderHandle(handle);
      setGroupFolderName(handle.name || 'Group Folder');
      setFolderNeedsPermission(false);
      showToast(`Connected "${handle.name || 'Group Folder'}" folder in GDrive.`);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not connect that folder.';
      showToast(msg);
    }
  }, [showToast]);

  const handleReconnectGroupFolder = useCallback(async () => {
    if (!groupFolderHandle) return;
    const granted = await ensureFolderPermission(groupFolderHandle, 'readwrite');
    setFolderNeedsPermission(!granted);
    if (granted) {
      showToast(`Ready to use "${groupFolderName || groupFolderHandle.name}" folder in GDrive.`);
    } else {
      showToast('Folder access was not allowed — Save and Export will use Downloads folder.');
    }
  }, [groupFolderHandle, groupFolderName, showToast]);

  const handleDisconnectGroupFolder = useCallback(async () => {
    await clearGroupFolderHandle();
    setGroupFolderHandle(null);
    setGroupFolderName(null);
    setFolderNeedsPermission(false);
    setFolderModalOpen(false);
    showToast('Disconnected group folder — Save and Export will use Downloads folder.');
  }, [showToast]);

  const refreshFolderEntries = useCallback(async (handle: DirectoryHandleLike) => {
    setFolderLoading(true);
    setFolderError(null);
    try {
      const list = await listTapeFilesInFolder(handle);
      setFolderEntries(list);
    } catch (err) {
      const msg = isNotFoundError(err)
        ? 'That folder could not be found. Check that Google Drive for Desktop is running, or pick the folder again in Settings.'
        : 'Could not read recordings from that folder. Check that Google Drive for Desktop is running and try again.';
      setFolderError(msg);
      setFolderEntries([]);
    } finally {
      setFolderLoading(false);
    }
  }, []);

  // File Save (.tape) / Load / Export (WAV or MP3) / New Tape
  const handleSaveProject = useCallback(async (): Promise<boolean> => {
    const engine = engineRef.current;
    if (!engine) return false;
    if (isUnnamedTitle(title)) {
      promptForTapeName();
      return false;
    }

    const raw = engine.getRawAudio();
    const { blob, filename } = buildTapeProjectBlob({
      title,
      sampleRate: raw.sampleRate,
      samples: raw.samples,
      position: raw.position,
      lastTakeStart: raw.lastTakeStart,
      takeMarkers: raw.takeMarkers,
    });

    if (folderSupport === 'ok' && groupFolderHandle) {
      const folderLabel = groupFolderName || groupFolderHandle.name || 'Group Folder';
      const granted = await ensureFolderPermission(groupFolderHandle, 'readwrite');
      setFolderNeedsPermission(!granted);

      if (granted) {
        try {
          const uniqueName = await resolveUniqueFilename(groupFolderHandle, title, '.tape');
          await writeBlobToFolder(groupFolderHandle, uniqueName, blob);
          showToast(`Saved "${uniqueName}" to ${folderLabel} folder in GDrive.`);
          return true;
        } catch {
          triggerDownload(blob, filename);
          showToast(`Could not reach ${folderLabel} — saved "${filename}" to Downloads folder.`);
          return true;
        }
      }
    }

    triggerDownload(blob, filename);
    showToast(`Saved "${filename}" to Downloads folder.`);
    return true;
  }, [title, folderSupport, groupFolderHandle, groupFolderName, showToast, promptForTapeName]);

  const handleLoadClick = useCallback(async () => {
    if (folderSupport === 'ok' && groupFolderHandle) {
      const granted = await ensureFolderPermission(groupFolderHandle, 'read');
      if (granted) {
        const rwState = await queryFolderPermission(groupFolderHandle, 'readwrite');
        setFolderNeedsPermission(rwState !== 'granted');
        setFolderModalOpen(true);
        void refreshFolderEntries(groupFolderHandle);
        return;
      }
      setFolderNeedsPermission(true);
      showToast('Folder access was not allowed — choose a recording from your computer.');
    }
    fileInputRef.current?.click();
  }, [folderSupport, groupFolderHandle, refreshFolderEntries, showToast]);

  const handleRetryFolderLoad = useCallback(async () => {
    if (!groupFolderHandle) return;
    const granted = await ensureFolderPermission(groupFolderHandle, 'read');
    setFolderNeedsPermission(!granted);
    if (granted) {
      void refreshFolderEntries(groupFolderHandle);
    }
  }, [groupFolderHandle, refreshFolderEntries]);

  const handleOpenFolderEntry = useCallback(
    async (entry: FolderTapeEntry) => {
      if (!engineRef.current) return;
      setOpeningFilename(entry.filename);
      try {
        const file = await entry.handle.getFile();
        const parsed = await loadTapeProjectFile(file);
        setTitle(parsed.title);
        engineRef.current.loadData({
          samples: parsed.samples,
          sampleRate: parsed.sampleRate,
          position: parsed.position,
          lastTakeStart: parsed.lastTakeStart,
          takeMarkers: parsed.takeMarkers,
        });
        setPageFocusToken((t) => t + 1);
        setFolderModalOpen(false);
        showToast(`Loaded "${parsed.title}"`);
        scheduleAutoSave(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load that recording.';
        showToast(msg);
      } finally {
        setOpeningFilename(null);
      }
    },
    [showToast, scheduleAutoSave]
  );

  const handleFileSelected = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || !engineRef.current) return;

      try {
        const parsed = await loadTapeProjectFile(file);
        setTitle(parsed.title);
        engineRef.current.loadData({
          samples: parsed.samples,
          sampleRate: parsed.sampleRate,
          position: parsed.position,
          lastTakeStart: parsed.lastTakeStart,
          takeMarkers: parsed.takeMarkers,
        });
        setPageFocusToken((t) => t + 1);
        showToast(`Loaded "${parsed.title}"`);
        scheduleAutoSave(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load that project file.';
        showToast(msg);
      }
    },
    [showToast, scheduleAutoSave]
  );

  const handleOpenExportModal = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const raw = engine.getRawAudio();
    if (raw.samples.length === 0) {
      showToast('Record some audio first before exporting');
      return;
    }
    setExportAudioSnapshot({
      samples: raw.samples.slice(),
      sampleRate: raw.sampleRate,
    });
    setExportProgress(0);
    setExportModalOpen(true);
  }, [showToast]);

  const handleConfirmExport = useCallback(
    async (format: ExportAudioFormat, exportTitle: string) => {
      const snapshot = exportAudioSnapshot;
      if (!snapshot) return;

      const resolvedTitle = exportTitle.trim() || title;

      // Request folder permission up front while Chrome user activation is fresh
      let canWriteToFolder = false;
      const folderLabel = groupFolderName || groupFolderHandle?.name || 'Group Folder';
      if (folderSupport === 'ok' && groupFolderHandle) {
        const granted = await ensureFolderPermission(groupFolderHandle, 'readwrite');
        setFolderNeedsPermission(!granted);
        canWriteToFolder = granted;
      }

      setIsExporting(true);
      setExportProgress(0);

      try {
        const ext = format === 'mp3' ? '.mp3' : '.wav';
        const blob =
          format === 'mp3'
            ? await buildMp3Blob(snapshot.samples, snapshot.sampleRate, setExportProgress)
            : buildWavBlob(snapshot.samples, snapshot.sampleRate);

        const fallbackFilename = `${sanitizeFilename(resolvedTitle)}${ext}`;

        if (canWriteToFolder && groupFolderHandle) {
          try {
            const uniqueName = await resolveUniqueFilename(groupFolderHandle, resolvedTitle, ext);
            await writeBlobToFolder(groupFolderHandle, uniqueName, blob);
            setExportModalOpen(false);
            showToast(`Saved "${uniqueName}" to ${folderLabel} folder in GDrive.`);
            return;
          } catch {
            triggerDownload(blob, fallbackFilename);
            setExportModalOpen(false);
            showToast(
              `Could not reach ${folderLabel} — saved "${fallbackFilename}" to Downloads folder.`
            );
            return;
          }
        }

        triggerDownload(blob, fallbackFilename);
        setExportModalOpen(false);
        showToast(`Saved "${fallbackFilename}" to Downloads folder.`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not export this recording.';
        showToast(msg);
      } finally {
        setIsExporting(false);
        setExportProgress(0);
      }
    },
    [exportAudioSnapshot, folderSupport, groupFolderHandle, groupFolderName, title, showToast]
  );

  const handleRequestNewTape = useCallback(() => {
    if (!engineState.hasAudio && title === 'Untitled Recording') {
      engineRef.current?.clearTape();
      return;
    }
    setConfirmNewOpen(true);
  }, [engineState.hasAudio, title]);

  const handleConfirmNewTape = useCallback(async () => {
    setConfirmNewOpen(false);
    engineRef.current?.clearTape();
    setPageFocusToken((t) => t + 1);
    setTitle('Untitled Recording');
    await clearTapeFromIndexedDB();
    showToast('Ready for a fresh recording');
  }, [showToast]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Allow closing modals or the compact menu with Escape
      if (e.key === 'Escape') {
        if (exportModalOpen) {
          if (!isExporting) setExportModalOpen(false);
          return;
        }
        if (folderModalOpen) {
          setFolderModalOpen(false);
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (confirmNewOpen) {
          setConfirmNewOpen(false);
          return;
        }
        if (menuOpen) {
          setMenuOpen(false);
          return;
        }
      }

      // Skip shortcuts while typing in text inputs or when a modal is open
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        modalOpenRef.current ||
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }

      const engine = engineRef.current;
      if (!engine) return;

      const isMod = e.ctrlKey || e.metaKey;
      const lower = e.key.toLowerCase();

      // Undo / Redo
      if (isMod && lower === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (isMod && lower === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (isMod) return; // Don't hijack browser Ctrl+R, Ctrl+S, etc.

      const state = engine.getState();

      // Ignore key repeats on toggles and multi-tap speed cycling
      if (
        e.repeat &&
        [' ', 'p', 'r', 's', 'm', 'arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(lower)
      ) {
        e.preventDefault();
        return;
      }

      switch (lower) {
        case ' ':
          e.preventDefault();
          if (state.mode === 'stopped' && state.hasAudio) {
            handlePlay();
          } else {
            handleStop();
          }
          break;
        case 'p':
          e.preventDefault();
          handlePause();
          break;
        case 'r':
          e.preventDefault();
          handleRecord();
          break;
        case 's':
        case 'escape':
          e.preventDefault();
          handleStop();
          break;
        case 'arrowleft':
          e.preventDefault();
          handleRewind();
          break;
        case 'arrowright':
          e.preventDefault();
          handleFastForward();
          break;
        case 'home':
          e.preventDefault();
          engine.rewindToStart();
          setPageFocusToken((t) => t + 1);
          showToast('Cued to 00:00');
          break;
        case 'm':
          e.preventDefault();
          if (state.mode !== 'recording') {
            updateSettings({ isMuted: !settingsRef.current.isMuted });
          }
          break;
        case 'arrowup':
          e.preventDefault();
          handleNextTake();
          break;
        case 'arrowdown':
          e.preventDefault();
          handlePrevTake();
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    settingsOpen,
    confirmNewOpen,
    folderModalOpen,
    exportModalOpen,
    isExporting,
    menuOpen,
    handlePlay,
    handleStop,
    handlePause,
    handleRecord,
    handleRewind,
    handleFastForward,
    handleUndo,
    handleRedo,
    handleNextTake,
    handlePrevTake,
    updateSettings,
    showToast,
  ]);

  const getMeterLevel = useCallback(() => {
    return engineRef.current?.getMeterLevel() ?? { rms: 0, peak: 0, source: 'none' };
  }, []);

  const isRecording = engineState.mode === 'recording';
  const statusText = getTransportStatusLabel(
    engineState.mode,
    engineState.isPaused,
    engineState.shuttleSpeed
  );
  const currentTakeNumber = (() => {
    const markers = engineState.takeMarkers;
    if (markers.length === 0) return 0;
    let idx = 0;
    for (let i = 0; i < markers.length; i++) {
      if (markers[i] <= engineState.position + 0.15) {
        idx = i;
      } else {
        break;
      }
    }
    return idx + 1;
  })();
  currentTakeNumberRef.current = currentTakeNumber;
  const totalTakes = engineState.takeMarkers.length;
  const liveCanGoPrevTake =
    (engineState.hasAudio || totalTakes > 0) && engineState.position > 0.05;
  const liveCanGoNextTake =
    (engineState.hasAudio || totalTakes > 0) &&
    engineState.position < engineState.duration - 0.05;
  const liveCanUndoCurrentTake =
    currentTakeNumber > 0
      ? engineState.undoableTakeNumbers.includes(currentTakeNumber)
      : engineState.canUndo;
  const liveCanRedo = engineState.canRedo;

  if (!engineState.isTakeSpooling) {
    frozenTakeButtonsRef.current = {
      canGoPrevTake: liveCanGoPrevTake,
      canGoNextTake: liveCanGoNextTake,
      canUndoCurrentTake: liveCanUndoCurrentTake,
      canRedo: liveCanRedo,
    };
  }

  const canGoPrevTake = engineState.isTakeSpooling
    ? frozenTakeButtonsRef.current.canGoPrevTake
    : liveCanGoPrevTake;
  const canGoNextTake = engineState.isTakeSpooling
    ? frozenTakeButtonsRef.current.canGoNextTake
    : liveCanGoNextTake;
  const canUndoCurrentTake = engineState.isTakeSpooling
    ? frozenTakeButtonsRef.current.canUndoCurrentTake
    : liveCanUndoCurrentTake;
  const canRedo = engineState.isTakeSpooling
    ? frozenTakeButtonsRef.current.canRedo
    : liveCanRedo;

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center px-3 py-5 sm:px-6 sm:py-8">
      {/* Hidden file picker for Load Project (.tape) */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".tape,application/octet-stream"
        onChange={handleFileSelected}
        className="hidden"
        aria-hidden="true"
      />

      {/* Main Brushed Aluminum Hardware Deck */}
      <div className="relative w-full max-w-[1080px]">
        {isChristmas && <HollyHeaderArtwork />}
        <main className="relative w-full rounded-[18px] brushed-aluminum overflow-hidden flex flex-col">
          {isChristmas && <BrassCornerScrews />}
          {/* Top Fascia Bar: Brand + Editable Title + Actions (desktop) or Hamburger Menu (narrower viewports) */}
          <header className="px-4 py-3.5 sm:px-7 sm:py-4.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 shrink-0">
              <span className="angel-brand text-[23.125px] leading-none font-bold tracking-[0.14em] uppercase text-[#c4362c] whitespace-nowrap">
                Angel Deck
              </span>
            </div>

          {/* Desktop inline title input & action buttons */}
          <div className="hidden lg:flex flex-nowrap items-center justify-end gap-2 min-w-0 flex-1">
            <input
              ref={desktopTitleInputRef}
              type="text"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              aria-label="Recording title"
              placeholder="Untitled Recording"
              maxLength={80}
              className={`deck-title-input w-[288px] min-w-[140px] max-w-full mr-1 bg-white/55 hover:bg-white/75 focus:bg-white text-[#1e232a] font-semibold text-base sm:text-lg px-3 py-1.5 rounded-md border border-black/18 shadow-inner transition-colors ${
                titleHighlight ? 'deck-title-input-highlight' : ''
              }`}
            />

            <button
              type="button"
              onClick={handleSaveProject}
              title="Save project file"
              className="deck-action-btn inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Save className="w-4 h-4 shrink-0" />
              <span>Save</span>
            </button>

            <button
              type="button"
              onClick={handleLoadClick}
              title="Load project file"
              className="deck-action-btn inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0"
            >
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span>Load</span>
            </button>

            <button
              type="button"
              onClick={handleOpenExportModal}
              disabled={!engineState.hasAudio}
              title="Export recording as MP3 or WAV"
              className="deck-action-btn inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>Export</span>
            </button>

            <button
              type="button"
              onClick={handleRequestNewTape}
              title="Clear and start a new blank tape"
              className="deck-action-btn inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0"
            >
              <FilePlus className="w-4 h-4 shrink-0" />
              <span>New</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="Audio quality settings and keyboard shortcuts"
              aria-label="Open deck settings and keyboard shortcuts"
              className="deck-action-btn inline-flex items-center justify-center p-2 rounded-md min-h-[42px] min-w-[42px] cursor-pointer shrink-0"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>

          {/* Narrower viewport hamburger menu button */}
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-controls="deck-mobile-menu"
            aria-label={menuOpen ? 'Close tape menu' : 'Open tape menu'}
            title={menuOpen ? 'Close menu' : 'Tape title & file menu'}
            className="lg:hidden deck-action-btn inline-flex items-center justify-center p-2 rounded-md min-h-[42px] min-w-[42px] cursor-pointer shrink-0"
          >
            {menuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </header>

        {/* Slide-down brushed-aluminum fascia menu for narrower viewports */}
        {menuOpen && (
          <div id="deck-mobile-menu" className="lg:hidden">
            <div className="machined-seam-h w-full" aria-hidden="true" />
            <div className="px-4 py-4 sm:px-6 bg-black/[0.04] shadow-[inset_0_3px_8px_rgba(0,0,0,0.08)] flex flex-col gap-3.5">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="mobile-recording-title"
                  className="text-[11px] font-semibold tracking-[0.12em] uppercase text-[#28303b]"
                >
                  Tape Title
                </label>
                <input
                  ref={mobileTitleInputRef}
                  id="mobile-recording-title"
                  type="text"
                  value={title}
                  onChange={(e) => handleTitleChange(e.target.value)}
                  aria-label="Recording title"
                  placeholder="Untitled Recording"
                  maxLength={80}
                  className={`deck-title-input w-full bg-white/75 focus:bg-white text-[#1e232a] font-semibold text-base px-3 py-2 rounded-md border border-black/18 shadow-inner transition-colors ${
                    titleHighlight ? 'deck-title-input-highlight' : ''
                  }`}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (isUnnamedTitle(title)) {
                      promptForTapeName();
                      return;
                    }
                    setMenuOpen(false);
                    void handleSaveProject();
                  }}
                  title="Save project file"
                  className="deck-action-btn inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap"
                >
                  <Save className="w-4 h-4 shrink-0" />
                  <span>Save</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void handleLoadClick();
                  }}
                  title="Load project file"
                  className="deck-action-btn inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap"
                >
                  <FolderOpen className="w-4 h-4 shrink-0" />
                  <span>Load</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    handleOpenExportModal();
                  }}
                  disabled={!engineState.hasAudio}
                  title="Export recording as MP3 or WAV"
                  className="deck-action-btn inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Export</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleRequestNewTape();
                    setMenuOpen(false);
                  }}
                  title="Clear and start a new blank tape"
                  className="deck-action-btn inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap"
                >
                  <FilePlus className="w-4 h-4 shrink-0" />
                  <span>New</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(true);
                    setMenuOpen(false);
                  }}
                  title="Audio quality settings and keyboard shortcuts"
                  aria-label="Open deck settings and keyboard shortcuts"
                  className="deck-action-btn col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap"
                >
                  <Settings className="w-4 h-4 shrink-0" />
                  <span>Settings</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Continuous horizontal machined parting seam */}
        <div className="machined-seam-h w-full" aria-hidden="true" />

        {/* Friendly inline error banner if microphone permission is denied/unavailable */}
        {engineState.error && (
          <div
            role="alert"
            className="mx-5 sm:mx-7 mt-4 flex items-start justify-between gap-3 rounded-lg bg-[#fbeae9] border border-[#d68d88] px-4 py-3 text-sm text-[#7e1c16]"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{engineState.error}</span>
            </div>
            <button
              type="button"
              onClick={() => engineRef.current?.clearError()}
              aria-label="Dismiss error"
              className="p-1 rounded hover:bg-black/5 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Main Deck Body: Split by a continuous machined vertical seam groove on desktop; meters fold under a retro hinged cover on narrower viewports */}
        <div className="grid grid-cols-1 lg:grid-cols-[5fr_2px_7fr]">
          {/* LEFT BAY (ordered below Cassette/Transport on < lg inside a retro disclosure cover) */}
          <div className="order-3 lg:order-1 flex flex-col">
            <div className="lg:hidden machined-seam-h w-full" aria-hidden="true" />

            {/* Authentic retro flip-down control door header (narrower viewports only) */}
            <button
              type="button"
              onClick={() => setMetersOpen((prev) => !prev)}
              aria-expanded={metersOpen}
              aria-controls="deck-meters-panel"
              className="lg:hidden group relative w-full px-4 py-3 sm:px-6 flex items-center justify-between gap-3 cursor-pointer select-none transition-colors hover:bg-black/[0.025] active:bg-black/[0.045]"
              style={{
                background:
                  'linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(0,0,0,0.025) 100%)',
                boxShadow: metersOpen
                  ? 'inset 0 -1px 0 rgba(0,0,0,0.16), inset 0 1px 0 rgba(255,255,255,0.65)'
                  : 'inset 0 1px 0 rgba(255,255,255,0.65)',
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  aria-hidden="true"
                  className="deck-toggle-track relative w-10 h-5 rounded-full shrink-0 bg-[#949eab]"
                >
                  <span
                    className={`deck-toggle-knob absolute top-0.5 left-0.5 w-4 h-4 rounded-full transition-transform ${
                      metersOpen ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
                <span className="text-[11px] font-semibold tracking-[0.12em] sm:tracking-[0.14em] uppercase text-[#1e232a] whitespace-nowrap">
                  <span className="sm:hidden">VU Meter &amp; Levels</span>
                  <span className="hidden sm:inline">VU Meter · Counter · Levels</span>
                </span>
              </div>

              {/* Subtle horizontal ribbed aluminum finger-latch grip (center, tablet+) */}
              <div
                aria-hidden="true"
                className="hidden sm:flex flex-col gap-[2px] w-16 opacity-60 group-hover:opacity-85 transition-opacity"
              >
                <span className="h-[1.5px] rounded-full bg-black/25 border-b border-white/60" />
                <span className="h-[1.5px] rounded-full bg-black/25 border-b border-white/60" />
                <span className="h-[1.5px] rounded-full bg-black/25 border-b border-white/60" />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`inline-flex items-center text-[10px] font-semibold tracking-[0.06em] uppercase px-2 py-0.5 rounded ${
                    isRecording
                      ? 'deck-status-rec bg-[#c4362c] text-white'
                      : engineState.mode === 'playing'
                        ? 'deck-status-play bg-[#e89820] text-[#1a150b]'
                        : 'deck-status-ready bg-[#2a313b] text-slate-100'
                  }`}
                >
                  {statusText}
                </span>
              </div>
            </button>

            {/* Collapsible inner hardware bay (always open on desktop lg+) */}
            <div
              id="deck-meters-panel"
              className={`${
                metersOpen ? 'flex' : 'hidden lg:flex'
              } p-4 sm:p-6 flex-col gap-5 justify-between flex-1 bg-black/[0.03] lg:bg-transparent shadow-[inset_0_4px_10px_rgba(0,0,0,0.09)] lg:shadow-none`}
            >
              <div className="flex flex-col gap-4">
                <AnalogVuMeter
                  getMeterLevel={getMeterLevel}
                  mode={engineState.mode}
                  isMicLive={engineState.isMicLive}
                  onRequestMic={handleCheckMic}
                />

                {/* Mechanical Drum-Style Tape Counter */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-semibold tracking-[0.08em] uppercase whitespace-nowrap text-[#28303b]">
                    Tape Counter / Status
                  </span>
                  <div className="aluminum-well rounded-lg px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                    <div className="flex items-center gap-2">
                      <div
                        className="drum-counter-bezel rounded-[4px] p-1 inline-flex items-center gap-[2px]"
                        aria-label={`Tape position ${formatTime(engineState.position)}`}
                      >
                        {formatTime(engineState.position)
                          .split('')
                          .map((char, idx) =>
                            char === ':' ? (
                              <span
                                key={`sep-${idx}`}
                                className="px-0.5 font-mono text-xl sm:text-2xl font-bold text-[#c8cfd8] leading-none"
                              >
                                :
                              </span>
                            ) : (
                              <span
                                key={`d-${idx}`}
                                className="drum-digit w-7 sm:w-8 h-9 sm:h-10 rounded-[2px] flex items-center justify-center font-mono tabular-nums text-2xl sm:text-[26px] font-semibold leading-none"
                              >
                                {char}
                              </span>
                            )
                          )}
                      </div>
                      <span className="text-[14px] font-mono tabular-nums font-semibold text-[#2b323d] whitespace-nowrap">
                        / {formatTime(engineState.duration)}
                      </span>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span
                        className={`inline-flex items-center text-[11px] font-semibold tracking-[0.06em] uppercase px-2 py-1 rounded ${
                          isRecording
                            ? 'deck-status-rec bg-[#c4362c] text-white'
                            : engineState.mode === 'playing'
                              ? 'deck-status-play bg-[#e89820] text-[#1a150b]'
                              : 'deck-status-ready bg-[#2a313b] text-slate-100'
                        }`}
                      >
                        {statusText}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="machined-seam-h w-full" aria-hidden="true" />

              {/* Matching Realistic Vertical Faders */}
              <div className="flex items-start justify-around gap-4 pt-1">
                <FaderSlider
                  id="speaker-volume"
                  label="Speaker Vol"
                  value={settings.speakerVolume}
                  min={0}
                  max={1}
                  step={0.01}
                  onChange={handleSpeakerVolumeChange}
                  isMuted={settings.isMuted}
                  isAutoMuted={isRecording}
                  onToggleMute={handleToggleMute}
                />

                <div className="machined-seam-v self-stretch my-2" aria-hidden="true" />

                <FaderSlider
                  id="mic-volume"
                  label="Mic Vol"
                  value={settings.micVolume}
                  min={0}
                  max={1.5}
                  step={0.01}
                  detentValue={1}
                  onDetentEnter={handleMicDetent}
                  onChange={handleMicVolumeChange}
                />
              </div>
            </div>
          </div>

          {/* Continuous vertical machined parting seam */}
          <div className="order-2 hidden lg:block machined-seam-v h-full" aria-hidden="true" />

          {/* RIGHT BAY: Flush Cassette Door (with toggleable window waveform), Take Controls & Tall Piano-Key Transport */}
          <div className="order-1 lg:order-3 p-4 sm:p-6 flex flex-col gap-5 sm:gap-6 justify-between">
            <div className="flex flex-col gap-4">
              <CassetteDeck
                mode={engineState.mode}
                isPaused={engineState.isPaused}
                shuttleSpeed={engineState.shuttleSpeed}
                position={engineState.position}
                duration={engineState.duration}
                showWaveform={settings.showWaveform}
                onToggleWaveform={() =>
                  updateSettings({ showWaveform: !settings.showWaveform })
                }
                getWindowPeaks={getWindowPeaks}
                waveformVersion={engineState.waveformVersion}
                lastTakeStart={engineState.lastTakeStart}
                takeMarkers={engineState.takeMarkers}
                pageFocusToken={pageFocusToken}
                onSeek={handleSeek}
              />

              {/* Take navigation & undo/redo controls: TAKE   Prev   Next   Undo   Redo (icon-only below sm so buttons stay on one row) */}
              <div className="flex flex-nowrap items-center justify-end gap-1.5 sm:gap-2.5">
                <span className="text-xs font-semibold tracking-[0.12em] uppercase text-[#1e232a] whitespace-nowrap leading-5 mr-0.5 sm:mr-1">
                  Take
                </span>

                <button
                  type="button"
                  onClick={handlePrevTake}
                  disabled={!canGoPrevTake}
                  aria-label="Previous take"
                  title={
                    canGoPrevTake
                      ? currentTakeNumber > 1
                        ? `Previous take (currently at ${currentTakeNumber} of ${totalTakes}) — ↓`
                        : 'Jump to start of recording (00:00) — ↓'
                      : engineState.hasAudio || totalTakes > 0
                        ? 'Already at the start of the recording (↓)'
                        : 'No recording yet (↓)'
                  }
                  className="deck-action-btn inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg text-sm font-semibold min-h-[40px] min-w-[40px] cursor-pointer whitespace-nowrap shrink-0 disabled:cursor-not-allowed"
                >
                  <SkipBack className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Prev</span>
                </button>

                <button
                  type="button"
                  onClick={handleNextTake}
                  disabled={!canGoNextTake}
                  aria-label="Next take"
                  title={
                    canGoNextTake
                      ? totalTakes > 0 && currentTakeNumber < totalTakes
                        ? `Next take (currently at ${currentTakeNumber} of ${totalTakes}) — ↑`
                        : `Jump to end of recording (${formatTime(engineState.duration)}) — ↑`
                      : engineState.hasAudio || totalTakes > 0
                        ? 'Already at the end of the recording (↑)'
                        : 'No recording yet (↑)'
                  }
                  className="deck-action-btn inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg text-sm font-semibold min-h-[40px] min-w-[40px] cursor-pointer whitespace-nowrap shrink-0 disabled:cursor-not-allowed"
                >
                  <span className="hidden sm:inline">Next</span>
                  <SkipForward className="w-4 h-4 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndoCurrentTake}
                  aria-label="Undo take"
                  title={
                    canUndoCurrentTake
                      ? `Undo take ${currentTakeNumber} (${engineState.undoCount}/${MAX_UNDO_STEPS} steps) — Ctrl+Z`
                      : currentTakeNumber > 0
                        ? `Take ${currentTakeNumber} is outside the 10-step undo history`
                        : 'No takes to undo yet (Ctrl+Z)'
                  }
                  className="deck-action-btn inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg text-sm font-semibold min-h-[40px] min-w-[40px] cursor-pointer whitespace-nowrap shrink-0 disabled:cursor-not-allowed"
                >
                  <Undo2 className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Undo</span>
                </button>

                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo}
                  aria-label="Redo take"
                  title={
                    canRedo
                      ? `Redo take (${engineState.redoCount} available) — Ctrl+Y or Ctrl+Shift+Z`
                      : 'Nothing to redo (Ctrl+Y or Ctrl+Shift+Z)'
                  }
                  className="deck-action-btn inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg text-sm font-semibold min-h-[40px] min-w-[40px] cursor-pointer whitespace-nowrap shrink-0 disabled:cursor-not-allowed"
                >
                  <Redo2 className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Redo</span>
                </button>
              </div>
            </div>

            <div className="lg:pb-[28px]">
              <TransportControls
                mode={engineState.mode}
                isPaused={engineState.isPaused}
                shuttleSpeed={engineState.shuttleSpeed}
                hasAudio={engineState.hasAudio}
                position={engineState.position}
                duration={engineState.duration}
                onRewind={handleRewind}
                onPlay={handlePlay}
                onFastForward={handleFastForward}
                onPause={handlePause}
                onStop={handleStop}
                onRecord={handleRecord}
              />
            </div>
          </div>
        </div>
        </main>
      </div>

      {/* Calm transient feedback toast */}
      <div
        aria-live="polite"
        className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-40 transition-all duration-200 max-w-[calc(100vw-2rem)] ${
          toast ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none'
        }`}
      >
        <div className="deck-toast rounded-lg bg-[#1d2229] text-[#f8fafc] px-4 py-2.5 text-sm font-medium shadow-xl border border-white/10 text-center">
          {toast}
        </div>
      </div>

      {/* Settings & Keyboard Shortcuts Modal */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        sampleRate={engineState.sampleRate}
        folderSupport={folderSupport}
        folderName={groupFolderName}
        folderNeedsPermission={folderNeedsPermission}
        onChooseFolder={() => void handleChooseGroupFolder()}
        onReconnectFolder={() => void handleReconnectGroupFolder()}
        onDisconnectFolder={() => void handleDisconnectGroupFolder()}
        onUpdate={updateSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {/* Preset Group Folder Recordings List */}
      <FolderRecordingsModal
        open={folderModalOpen}
        folderName={groupFolderName || 'Group Folder'}
        entries={folderEntries}
        loading={folderLoading}
        error={folderError}
        openingFilename={openingFilename}
        onSelectEntry={(entry) => void handleOpenFolderEntry(entry)}
        onBrowseOther={() => {
          setFolderModalOpen(false);
          fileInputRef.current?.click();
        }}
        onRetry={() => void handleRetryFolderLoad()}
        onClose={() => setFolderModalOpen(false)}
      />

      {/* Export Audio Format Picker (MP3 or WAV) */}
      <ExportModal
        open={exportModalOpen}
        title={title}
        sampleCount={exportAudioSnapshot?.samples.length ?? 0}
        sampleRate={exportAudioSnapshot?.sampleRate ?? engineState.sampleRate}
        folderName={
          folderSupport === 'ok' && groupFolderHandle
            ? groupFolderName || groupFolderHandle.name || 'Group Folder'
            : null
        }
        exporting={isExporting}
        progress={exportProgress}
        onExport={(fmt, exportTitle) => void handleConfirmExport(fmt, exportTitle)}
        onClose={() => setExportModalOpen(false)}
      />

      {/* Safe New Tape Confirmation */}
      <ConfirmModal
        open={confirmNewOpen}
        title="Start a fresh blank tape?"
        message="This will clear the current recording from the deck. Make sure you've clicked Save or Export if you'd like to keep a copy."
        confirmLabel="Clear & Start New"
        onConfirm={handleConfirmNewTape}
        onCancel={() => setConfirmNewOpen(false)}
      />
    </div>
  );
}
