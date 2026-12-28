import { FolderOpen, Loader2, X } from 'lucide-react';
import {
  formatFileSize,
  formatSavedDate,
  type FolderTapeEntry,
} from '../audio/groupFolder';

interface FolderRecordingsModalProps {
  open: boolean;
  folderName: string;
  entries: FolderTapeEntry[];
  loading: boolean;
  error: string | null;
  openingFilename: string | null;
  onSelectEntry: (entry: FolderTapeEntry) => void;
  onBrowseOther: () => void;
  onRetry: () => void;
  onClose: () => void;
}

export function FolderRecordingsModal({
  open,
  folderName,
  entries,
  loading,
  error,
  openingFilename,
  onSelectEntry,
  onBrowseOther,
  onRetry,
  onClose,
}: FolderRecordingsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="folder-modal-title"
    >
      <div
        className="w-full max-w-lg rounded-2xl brushed-aluminum p-5 sm:p-6 max-h-[85vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-black/15">
          <div className="min-w-0">
            <h2 id="folder-modal-title" className="text-lg font-bold text-[#1b2028]">
              Open from <span className="angel-brand text-[#c4362c]">{folderName}</span>
            </h2>
            <p className="text-[13px] text-[#4b5461] mt-0.5">
              Angel Deck tapes (.tape files) saved in this folder
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close recordings list"
            className="p-2 rounded-lg text-[#4b5461] hover:text-[#1b2028] hover:bg-black/5 transition-colors cursor-pointer shrink-0 min-h-[40px] min-w-[40px] inline-flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="mt-2 flex-1 overflow-y-auto min-h-[160px] max-h-[50vh] -mx-2 px-2 py-1">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-[#4b5461]">
              <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
              <span className="text-sm font-medium">Looking inside {folderName}...</span>
            </div>
          ) : error ? (
            <div className="py-8 flex flex-col items-center text-center gap-3">
              <p className="text-sm text-[#7e1c16] max-w-sm leading-relaxed">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="deck-action-btn px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap"
              >
                Try Again
              </button>
            </div>
          ) : entries.length === 0 ? (
            <div className="py-10 flex flex-col items-center text-center gap-2">
              <FolderOpen className="w-6 h-6 text-[#4b5461]/70" aria-hidden="true" />
              <p className="text-sm font-semibold text-[#1b2028]">
                No recordings in this folder yet
              </p>
              <p className="text-[13px] text-[#4b5461] max-w-xs leading-relaxed">
                Tape recordings will appear here once you Save them.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-black/10">
              {entries.map((entry) => {
                const isOpening = openingFilename === entry.filename;
                const savedDate = formatSavedDate(entry.lastModified);
                const sizeText = formatFileSize(entry.sizeBytes);
                return (
                  <li
                    key={entry.filename}
                    className="py-3 flex items-center justify-between gap-3 min-h-[56px]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold text-[#1b2028] truncate">
                        {entry.displayTitle}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[#4b5461] font-mono tabular-nums">
                        {savedDate && <span>{savedDate}</span>}
                        {savedDate && <span aria-hidden="true">·</span>}
                        <span>{sizeText}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(openingFilename)}
                      onClick={() => onSelectEntry(entry)}
                      className="deck-action-btn px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0 disabled:cursor-not-allowed"
                    >
                      {isOpening ? 'Opening...' : 'Open'}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="mt-4 pt-4 border-t border-black/15 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBrowseOther}
            disabled={Boolean(openingFilename)}
            className="text-sm font-medium text-[#2d3540] underline underline-offset-4 hover:text-[#11151b] transition-colors cursor-pointer disabled:opacity-50"
          >
            Open from another location...
          </button>
          <button
            type="button"
            onClick={onClose}
            className="deck-action-btn px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
