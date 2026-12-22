/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  FolderOpen,
  Redo2,
  RotateCcw,
  Save,
  Settings,
  SkipBack,
  Undo2,
  AlertCircle,
  X,
} from 'lucide-react';
import { TapeEngine } from './audio/tapeEngine';
import { formatTime } from './audio/format';
import {
  exportWavFile,
  loadTapeProjectFile,
  saveTapeProjectFile,
} from './audio/fileIO';
import {
  clearTapeFromIndexedDB,
  loadTapeFromIndexedDB,
  saveTapeToIndexedDB,
} from './audio/storage';
import {
  DEFAULT_SETTINGS,
  type AudioSettings,
  type TapeEngineState,
} from './types';
import { AnalogVuMeter } from './components/AnalogVuMeter';
import { CassetteDeck } from './components/CassetteDeck';
import { FaderSlider } from './components/FaderSlider';
import { TransportControls } from './components/TransportControls';
import { SettingsModal } from './components/SettingsModal';
import { ConfirmModal } from './components/ConfirmModal';

const INITIAL_ENGINE_STATE: TapeEngineState = {
  mode: 'stopped',
  isPaused: false,
  isMicLive: false,
  micPermission: 'prompt',
  position: 0,
  duration: 0,
  sampleRate: 48000,
  hasAudio: false,
  lastTakeStart: null,
  canUndo: false,
  canRedo: false,
  undoTargetPosition: null,
  waveformPeaks: new Float32Array(360),
  error: null,
};

function getTransportStatusLabel(mode: TapeEngineState['mode'], isPaused: boolean): string {
  if (mode === 'recording') return isPaused ? 'Record Paused' : 'Recording';
  if (mode === 'playing') return isPaused ? 'Paused' : 'Playing';
  if (mode === 'rewinding') return 'Rewinding';
  if (mode === 'fastForwarding') return 'Fast-Forward';
  if (isPaused) return 'Paused';
  return 'Ready';
}

export default function App() {
  const engineRef = useRef<TapeEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedRef = useRef(false);

  const [engineState, setEngineState] = useState<TapeEngineState>(INITIAL_ENGINE_STATE);
  const [title, setTitle] = useState('Untitled Recording');
  const [settings, setSettings] = useState<AudioSettings>(DEFAULT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmNewOpen, setConfirmNewOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [autoSaveNote, setAutoSaveNote] = useState<string | null>(null);

  const titleRef = useRef(title);
  const settingsRef = useRef(settings);
  const modalOpenRef = useRef(false);
  titleRef.current = title;
  settingsRef.current = settings;
  modalOpenRef.current = settingsOpen || confirmNewOpen;

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const scheduleAutoSave = useCallback(() => {
    if (!hydratedRef.current || !engineRef.current) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

    saveTimerRef.current = setTimeout(async () => {
      const engine = engineRef.current;
      if (!engine) return;
      const raw = engine.getRawAudio();
      try {
        await saveTapeToIndexedDB({
          title: titleRef.current,
          sampleRate: raw.sampleRate,
          samples: raw.samples,
          position: raw.position,
          lastTakeStart: raw.lastTakeStart,
          undoEntry: raw.undoEntry,
          redoEntry: raw.redoEntry,
          settings: settingsRef.current,
        });
        setAutoSaveNote('Saved locally');
      } catch {
        setAutoSaveNote(null);
      }
    }, 350);
  }, []);

  // Initialize TapeEngine and restore any auto-saved session from IndexedDB
  useEffect(() => {
    const engine = new TapeEngine();
    engineRef.current = engine;

    const unsubscribe = engine.subscribe((nextState, reason) => {
      setEngineState(nextState);
      if (
        reason &&
        ['recorded', 'undo', 'redo', 'loaded', 'cleared', 'stop', 'ended'].includes(reason)
      ) {
        scheduleAutoSave();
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
          undoEntry: saved.undoEntry,
          redoEntry: saved.redoEntry,
        });
        if (saved.samples.length > 0) {
          setAutoSaveNote('Restored last session');
        }
      } else {
        await engine.applySettings(DEFAULT_SETTINGS);
      }
      hydratedRef.current = true;
    })();

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      unsubscribe();
      engine.dispose();
      engineRef.current = null;
    };
  }, [scheduleAutoSave]);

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

  const handleSeek = useCallback(
    (sec: number) => {
      engineRef.current?.seek(sec);
      scheduleAutoSave();
    },
    [scheduleAutoSave]
  );

  const handleUndo = useCallback(() => {
    const cued = engineRef.current?.undoLastTake();
    if (cued !== null && cued !== undefined) {
      showToast(`Last take undone — cued back to ${formatTime(cued)}`);
    }
  }, [showToast]);

  const handleGoToLastTake = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const target = engine.getState().lastTakeStart;
    if (target === null) return;
    engine.seek(target);
    showToast(`Cued to last take (${formatTime(target)})`);
    scheduleAutoSave();
  }, [showToast, scheduleAutoSave]);

  const handleRedo = useCallback(() => {
    const pos = engineRef.current?.redoLastTake();
    if (pos !== null && pos !== undefined) {
      showToast(`Take restored — cued to ${formatTime(pos)}`);
    }
  }, [showToast]);

  const handleCheckMic = useCallback(async () => {
    const ok = await engineRef.current?.enableMic();
    if (ok) {
      showToast('Microphone is live — speak to check the VU needle');
    }
  }, [showToast]);

  // File Save / Load / Export / New Tape
  const handleSaveProject = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const raw = engine.getRawAudio();
    saveTapeProjectFile({
      title,
      sampleRate: raw.sampleRate,
      samples: raw.samples,
      position: raw.position,
      lastTakeStart: raw.lastTakeStart,
    });
    showToast('Project file (.tape) saved');
  }, [title, showToast]);

  const handleLoadClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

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
        });
        showToast(`Loaded "${parsed.title}"`);
        scheduleAutoSave();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load that project file.';
        showToast(msg);
      }
    },
    [showToast, scheduleAutoSave]
  );

  const handleExportWav = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const raw = engine.getRawAudio();
    if (raw.samples.length === 0) {
      showToast('Record some audio first before exporting WAV');
      return;
    }
    exportWavFile(raw.samples, raw.sampleRate, title);
    showToast(`Exported WAV at ${(raw.sampleRate / 1000).toFixed(1).replace(/\.0$/, '')} kHz`);
  }, [title, showToast]);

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
    setTitle('Untitled Recording');
    await clearTapeFromIndexedDB();
    setAutoSaveNote('Blank tape ready');
    showToast('Ready for a fresh recording');
  }, [showToast]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Allow closing modals with Escape
      if (e.key === 'Escape') {
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (confirmNewOpen) {
          setConfirmNewOpen(false);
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

      // Ignore key repeats on toggles
      if (e.repeat && [' ', 'p', 'r', 's', 'm'].includes(lower)) {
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
          if (e.shiftKey) {
            const nextMic = Math.min(1.5, Number((settingsRef.current.micVolume + 0.05).toFixed(2)));
            updateSettings({ micVolume: nextMic });
          } else {
            const nextSpk = Math.min(1, Number((settingsRef.current.speakerVolume + 0.05).toFixed(2)));
            updateSettings({ speakerVolume: nextSpk, isMuted: false });
          }
          break;
        case 'arrowdown':
          e.preventDefault();
          if (e.shiftKey) {
            const nextMic = Math.max(0, Number((settingsRef.current.micVolume - 0.05).toFixed(2)));
            updateSettings({ micVolume: nextMic });
          } else {
            const nextSpk = Math.max(0, Number((settingsRef.current.speakerVolume - 0.05).toFixed(2)));
            updateSettings({ speakerVolume: nextSpk });
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    settingsOpen,
    confirmNewOpen,
    handlePlay,
    handleStop,
    handlePause,
    handleRecord,
    handleRewind,
    handleFastForward,
    handleUndo,
    handleRedo,
    updateSettings,
    showToast,
  ]);

  const getMeterLevel = useCallback(() => {
    return engineRef.current?.getMeterLevel() ?? { rms: 0, peak: 0, source: 'none' };
  }, []);

  const isRecording = engineState.mode === 'recording';
  const statusText = getTransportStatusLabel(engineState.mode, engineState.isPaused);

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
      <main className="relative w-full max-w-[1080px] rounded-[18px] brushed-aluminum overflow-hidden flex flex-col">
        {/* Top Fascia Bar: Brand + Power Jewel + Editable Title + Save / Load / Export / New / Settings */}
        <header className="px-5 py-4 sm:px-7 sm:py-4.5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0 flex-1">
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-[18.5px] leading-none font-bold tracking-[0.14em] uppercase text-[#c4362c] whitespace-nowrap">
                Angel Deck
              </span>
              {autoSaveNote && (
                <span className="text-xs text-[#535d6c] whitespace-nowrap hidden xl:inline">
                  · {autoSaveNote}
                </span>
              )}
            </div>

            <input
              type="text"
              value={title}
              onChange={(e) => handleTitleChange(e.target.value)}
              aria-label="Recording title"
              placeholder="Untitled Recording"
              maxLength={80}
              className="w-full max-w-sm bg-white/55 hover:bg-white/75 focus:bg-white text-[#1e232a] font-semibold text-base sm:text-lg px-3 py-1.5 rounded-md border border-black/18 shadow-inner transition-colors"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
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
              onClick={handleExportWav}
              disabled={!engineState.hasAudio}
              title="Export recording as a WAV file"
              className="deck-action-btn-primary inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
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
              <RotateCcw className="w-4 h-4 shrink-0" />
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
        </header>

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

        {/* Main Deck Body: Split by a continuous machined vertical seam groove */}
        <div className="grid grid-cols-1 lg:grid-cols-[5fr_2px_7fr]">
          {/* LEFT BAY: Analog VU Meter, Drum Tape Counter & Matching Vertical Faders */}
          <div className="p-5 sm:p-6 flex flex-col gap-5 justify-between">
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
                <div className="aluminum-well rounded-lg px-4 py-3 flex items-center justify-between gap-3">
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
                    <span className="text-xs font-mono tabular-nums font-semibold text-[#2b323d]">
                      / {formatTime(engineState.duration)}
                    </span>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span
                      className={`inline-flex items-center text-[11px] font-semibold tracking-[0.06em] uppercase px-2 py-1 rounded ${
                        isRecording
                          ? 'bg-[#c4362c] text-white'
                          : engineState.mode === 'playing'
                            ? 'bg-[#e89820] text-[#1a150b]'
                            : 'bg-[#2a313b] text-slate-100'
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
                onChange={(val) => updateSettings({ speakerVolume: val, isMuted: false })}
                isMuted={settings.isMuted}
                isAutoMuted={isRecording}
                onToggleMute={() => updateSettings({ isMuted: !settings.isMuted })}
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
                onChange={(val) => updateSettings({ micVolume: val })}
              />
            </div>
          </div>

          {/* Continuous vertical machined parting seam */}
          <div className="hidden lg:block machined-seam-v h-full" aria-hidden="true" />

          {/* RIGHT BAY: Flush Cassette Door (with toggleable window waveform), Take Controls & Tall Piano-Key Transport */}
          <div className="p-5 sm:p-6 flex flex-col gap-6 justify-between">
            <div className="flex flex-col gap-4">
              <CassetteDeck
                mode={engineState.mode}
                isPaused={engineState.isPaused}
                position={engineState.position}
                duration={engineState.duration}
                showWaveform={settings.showWaveform}
                onToggleWaveform={() =>
                  updateSettings({ showWaveform: !settings.showWaveform })
                }
                peaks={engineState.waveformPeaks}
                lastTakeStart={engineState.lastTakeStart}
                onSeek={handleSeek}
              />

              {/* Take navigation & undo/redo controls seated directly below the cassette door */}
              <div className="flex flex-wrap items-center justify-end gap-2.5 sm:gap-3">
                <button
                  type="button"
                  onClick={handleGoToLastTake}
                  disabled={engineState.lastTakeStart === null}
                  title={
                    engineState.lastTakeStart !== null
                      ? `Cue tape back to where the last take started (${formatTime(engineState.lastTakeStart)})`
                      : 'No previous take to jump to yet'
                  }
                  className="deck-action-btn inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <SkipBack className="w-4 h-4 shrink-0" />
                  <span>Go to last take</span>
                </button>

                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!engineState.canUndo}
                  title={
                    engineState.undoTargetPosition !== null
                      ? `Restore previous recording and cue back to ${formatTime(engineState.undoTargetPosition)} (Ctrl+Z)`
                      : 'Restore previous recording and cue back to where the last take started (Ctrl+Z)'
                  }
                  className="deck-action-btn inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Undo2 className="w-4 h-4 shrink-0" />
                  <span>Undo Last Take</span>
                </button>

                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!engineState.canRedo}
                  title="Restore the take you just undid (Ctrl+Y or Ctrl+Shift+Z)"
                  className="deck-action-btn inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Redo2 className="w-4 h-4 shrink-0" />
                  <span>Redo</span>
                </button>
              </div>
            </div>

            <div className="lg:pb-[28px]">
              <TransportControls
                mode={engineState.mode}
                isPaused={engineState.isPaused}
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

      {/* Calm transient feedback toast */}
      <div
        aria-live="polite"
        className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-40 transition-all duration-200 ${
          toast ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-2 pointer-events-none'
        }`}
      >
        <div className="rounded-lg bg-[#1d2229] text-[#f8fafc] px-4 py-2.5 text-sm font-medium shadow-xl border border-white/10 whitespace-nowrap">
          {toast}
        </div>
      </div>

      {/* Settings & Keyboard Shortcuts Modal */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        sampleRate={engineState.sampleRate}
        onUpdate={updateSettings}
        onClose={() => setSettingsOpen(false)}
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
