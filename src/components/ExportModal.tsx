import { useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  estimateExportSizeBytes,
  type ExportAudioFormat,
} from '../audio/fileIO';
import { formatFileSize } from '../audio/groupFolder';
import { sanitizeFilename } from '../audio/format';

interface ExportModalProps {
  open: boolean;
  title: string;
  sampleCount: number;
  sampleRate: number;
  folderName: string | null;
  supportsNativePicker: boolean;
  exporting: boolean;
  progress: number;
  replaceTarget: string | null;
  onClearReplaceTarget: () => void;
  onExport: (format: ExportAudioFormat, exportTitle: string, allowReplace: boolean) => void;
  onChangeFolder?: () => void;
  onClose: () => void;
}

const DEFAULT_TITLE = 'Untitled Recording';

function isUnnamedValue(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || trimmed.toLowerCase() === DEFAULT_TITLE.toLowerCase();
}

const FORMAT_OPTIONS: {
  id: ExportAudioFormat;
  label: string;
  tip: string;
}[] = [
  {
    id: 'mp3',
    label: 'MP3 audio file',
    tip: 'Lower quality format and smaller file size — quicker to share and play on any device.',
  },
  {
    id: 'wav',
    label: 'WAV audio file',
    tip: 'Highest quality format and largest file size — best for archiving and as an edit source.',
  },
];

export function ExportModal({
  open,
  title,
  sampleCount,
  sampleRate,
  folderName,
  supportsNativePicker,
  exporting,
  progress,
  replaceTarget,
  onClearReplaceTarget,
  onExport,
  onChangeFolder,
  onClose,
}: ExportModalProps) {
  const [selected, setSelected] = useState<ExportAudioFormat>('mp3');
  const [fileName, setFileName] = useState('');
  const [nameHighlight, setNameHighlight] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    if (isUnnamedValue(title)) {
      setFileName('');
      setNameHighlight(true);
      requestAnimationFrame(() => inputRef.current?.focus());
    } else {
      setFileName(title.trim());
      setNameHighlight(false);
    }
  }, [open, title]);

  if (!open) return null;

  const hasValidName = !isUnnamedValue(fileName);
  const previewName = hasValidName
    ? `${sanitizeFilename(fileName)}.${selected}`
    : `Filename.${selected}`;
  const destinationLabel = folderName ? `${folderName}` : 'Downloads';

  const handleSubmit = (allowReplace: boolean) => {
    if (!hasValidName) {
      setNameHighlight(true);
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    onExport(selected, fileName.trim(), allowReplace);
  };

  const handleChooseDifferentName = () => {
    onClearReplaceTarget();
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      onClick={() => {
        if (!exporting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div
        className="w-full max-w-lg rounded-2xl brushed-aluminum p-5 sm:p-6 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-black/15">
          <div>
            <h2 id="export-modal-title" className="text-lg font-bold text-[#1b2028]">
              Export Tape
            </h2>
            <p className="text-[13px] text-[#4b5461] mt-0.5">
              Choose a name and format for the export file
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={exporting}
            aria-label="Close export dialog"
            className="p-2 rounded-lg text-[#4b5461] hover:text-[#1b2028] hover:bg-black/5 transition-colors cursor-pointer shrink-0 min-h-[40px] min-w-[40px] inline-flex items-center justify-center disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-1.5">
          <label
            htmlFor="export-file-name"
            className="text-sm font-semibold text-[#1b2028]"
          >
            File name
          </label>
          <input
            ref={inputRef}
            id="export-file-name"
            type="text"
            value={fileName}
            disabled={exporting}
            maxLength={80}
            placeholder="Untitled Recording"
            onChange={(e) => {
              const next = e.target.value;
              setFileName(next);
              if (replaceTarget) {
                onClearReplaceTarget();
              }
              if (nameHighlight && !isUnnamedValue(next)) {
                setNameHighlight(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !exporting && !replaceTarget) {
                e.preventDefault();
                handleSubmit(false);
              }
            }}
            className={`deck-title-input w-full bg-white/70 hover:bg-white/85 focus:bg-white text-[#1e232a] font-semibold text-base px-3 py-2 rounded-md border border-black/18 shadow-inner transition-colors disabled:opacity-60 ${
              nameHighlight ? 'deck-title-input-highlight' : ''
            }`}
          />
        </div>

        <fieldset className="mt-5 flex flex-col gap-2.5" disabled={exporting}>
          <legend className="text-sm font-semibold text-[#1b2028] mb-1">
            Audio format
          </legend>
          {FORMAT_OPTIONS.map((option) => {
            const isActive = selected === option.id;
            const estBytes = estimateExportSizeBytes(sampleCount, sampleRate, option.id);
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                onClick={() => {
                  if (selected !== option.id && replaceTarget) {
                    onClearReplaceTarget();
                  }
                  setSelected(option.id);
                }}
                className={`w-full text-left rounded-xl px-4 py-3.5 transition-colors cursor-pointer min-h-[68px] border ${
                  isActive
                    ? 'bg-white/80 border-[#1d2229] shadow-sm'
                    : 'bg-white/35 border-black/15 hover:bg-white/55'
                } disabled:cursor-not-allowed`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                        isActive ? 'border-[#1d2229]' : 'border-[#4b5461]/60'
                      }`}
                    >
                      {isActive && (
                        <span className="w-2 h-2 rounded-full bg-[#1d2229]" />
                      )}
                    </span>
                    <span className="text-[15px] font-semibold text-[#1b2028]">
                      {option.label}
                    </span>
                  </div>
                  <span className="text-xs font-mono tabular-nums font-semibold text-[#3c4552] whitespace-nowrap shrink-0">
                    ~{formatFileSize(estBytes)}
                  </span>
                </div>
                <p className="mt-1.5 pl-6 text-[13px] text-[#4b5461] leading-relaxed">
                  {option.tip}
                </p>
              </button>
            );
          })}
        </fieldset>

        {replaceTarget ? (
          <div
            role="alert"
            className="mt-4 rounded-xl bg-[#fbeae9] border border-[#d68d88] px-4 py-3 text-sm text-[#7e1c16] leading-relaxed"
          >
            <p className="font-semibold">
              &ldquo;{replaceTarget}&rdquo; already exists in {destinationLabel}.
            </p>
            <p className="mt-1">
              Do you want to replace the existing file with this export?
            </p>
          </div>
        ) : (
          <p className="mt-4 text-[13px] text-[#3c4552] leading-relaxed">
            {folderName ? (
              <>
                <span className="font-semibold text-[#1b2028]">{previewName}</span> will be saved to{' '}
                <span className="font-semibold text-[#1b2028]">{destinationLabel}</span> folder.
              </>
            ) : supportsNativePicker ? (
              <>
                <span className="font-semibold text-[#1b2028]">{previewName}</span> — you&apos;ll
                choose where to save it in the next step.
              </>
            ) : (
              <>
                <span className="font-semibold text-[#1b2028]">{previewName}</span> will be saved to{' '}
                <span className="font-semibold text-[#1b2028]">Downloads</span> folder.
              </>
            )}
            {onChangeFolder && (
              <>
                {' '}
                <button
                  type="button"
                  disabled={exporting}
                  onClick={onChangeFolder}
                  className="font-medium text-[#2d3540] underline underline-offset-4 hover:text-[#11151b] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {folderName ? 'Change folder' : 'Choose a folder'}
                </button>
              </>
            )}
          </p>
        )}

        {exporting && selected === 'mp3' && (
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs font-medium text-[#3c4552] mb-1.5">
              <span>Creating MP3 file...</span>
              <span className="font-mono tabular-nums">{Math.round(progress * 100)}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-black/10 overflow-hidden">
              <div
                className="h-full bg-[#1d2229] transition-all duration-150"
                style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }}
              />
            </div>
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          {replaceTarget ? (
            <>
              <button
                type="button"
                onClick={handleChooseDifferentName}
                disabled={exporting}
                className="deck-action-btn px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
              >
                Choose different name
              </button>
              <button
                type="button"
                onClick={() => handleSubmit(true)}
                disabled={exporting}
                className="deck-action-btn-danger inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
              >
                {exporting && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{exporting ? 'Replacing...' : 'Replace'}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={exporting}
                className="deck-action-btn px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSubmit(false)}
                disabled={exporting}
                className="deck-action-btn inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
              >
                {exporting && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{exporting ? 'Exporting...' : `Export ${selected.toUpperCase()}`}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
