import { useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { sanitizeFilename } from '../audio/format';

interface SaveAsModalProps {
  open: boolean;
  title: string;
  folderName: string | null;
  supportsNativePicker: boolean;
  saving: boolean;
  replaceTarget: string | null;
  onClearReplaceTarget: () => void;
  onSave: (saveTitle: string, allowReplace: boolean) => void;
  onChangeFolder?: () => void;
  onClose: () => void;
}

const DEFAULT_TITLE = 'Untitled Recording';

function isUnnamedValue(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || trimmed.toLowerCase() === DEFAULT_TITLE.toLowerCase();
}

export function SaveAsModal({
  open,
  title,
  folderName,
  supportsNativePicker,
  saving,
  replaceTarget,
  onClearReplaceTarget,
  onSave,
  onChangeFolder,
  onClose,
}: SaveAsModalProps) {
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
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [open, title]);

  if (!open) return null;

  const hasValidName = !isUnnamedValue(fileName);
  const previewName = hasValidName
    ? `${sanitizeFilename(fileName)}.tape`
    : 'Filename.tape';
  const destinationLabel = folderName || 'Downloads';

  const handleSubmit = (allowReplace: boolean) => {
    if (!hasValidName) {
      setNameHighlight(true);
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    onSave(fileName.trim(), allowReplace);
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
        if (!saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-as-modal-title"
    >
      <div
        className="w-full max-w-lg rounded-2xl brushed-aluminum p-5 sm:p-6 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-black/15">
          <div>
            <h2 id="save-as-modal-title" className="text-lg font-bold text-[#1b2028]">
              Save Tape As...
            </h2>
            <p className="text-[13px] text-[#4b5461] mt-0.5">
              Choose a new name for this tape
            </p>
            <p className="text-[12.5px] text-[#4b5461]/90 mt-1.5 leading-relaxed">
              The tape is being autosaved in this browser. Save As... allows a .tape file to be
              opened on another device or a backup copy to be made.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close Save As dialog"
            className="p-2 rounded-lg text-[#4b5461] hover:text-[#1b2028] hover:bg-black/5 transition-colors cursor-pointer shrink-0 min-h-[40px] min-w-[40px] inline-flex items-center justify-center disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-col gap-1.5">
          <label
            htmlFor="save-as-file-name"
            className="text-sm font-semibold text-[#1b2028]"
          >
            File name
          </label>
          <input
            ref={inputRef}
            id="save-as-file-name"
            type="text"
            value={fileName}
            disabled={saving}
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
              if (e.key === 'Enter' && !saving && !replaceTarget) {
                e.preventDefault();
                handleSubmit(false);
              }
            }}
            className={`deck-title-input w-full bg-white/70 hover:bg-white/85 focus:bg-white text-[#1e232a] font-semibold text-base px-3 py-2 rounded-md border border-black/18 shadow-inner transition-colors disabled:opacity-60 ${
              nameHighlight ? 'deck-title-input-highlight' : ''
            }`}
          />
        </div>

        {replaceTarget ? (
          <div
            role="alert"
            className="mt-4 rounded-xl bg-[#fbeae9] border border-[#d68d88] px-4 py-3 text-sm text-[#7e1c16] leading-relaxed"
          >
            <p className="font-semibold">
              &ldquo;{replaceTarget}&rdquo; already exists in {destinationLabel}.
            </p>
            <p className="mt-1">
              Do you want to replace the existing file with this recording?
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
                  disabled={saving}
                  onClick={onChangeFolder}
                  className="font-medium text-[#2d3540] underline underline-offset-4 hover:text-[#11151b] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  {folderName ? 'Change folder' : 'Choose a folder'}
                </button>
              </>
            )}
          </p>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          {replaceTarget ? (
            <>
              <button
                type="button"
                onClick={handleChooseDifferentName}
                disabled={saving}
                className="deck-action-btn px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
              >
                Choose different name
              </button>
              <button
                type="button"
                onClick={() => handleSubmit(true)}
                disabled={saving}
                className="deck-action-btn-danger inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{saving ? 'Replacing...' : 'Replace'}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="deck-action-btn px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSubmit(false)}
                disabled={saving}
                className="deck-action-btn inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                <span>{saving ? 'Saving...' : 'Save'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
