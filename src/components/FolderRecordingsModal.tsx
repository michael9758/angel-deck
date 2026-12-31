import { useEffect, useState } from 'react';
import { FolderOpen, Loader2, Trash2, X } from 'lucide-react';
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
  deletingFilename: string | null;
  onSelectEntry: (entry: FolderTapeEntry) => void;
  onDeleteEntry: (entry: FolderTapeEntry) => Promise<boolean>;
  onBrowseOther: () => void;
  onChangeFolder?: () => void;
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
  deletingFilename,
  onSelectEntry,
  onDeleteEntry,
  onBrowseOther,
  onChangeFolder,
  onRetry,
  onClose,
}: FolderRecordingsModalProps) {
  const [confirmDeleteFilename, setConfirmDeleteFilename] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteFilename(null);
    }
  }, [open]);

  if (!open) return null;

  const isBusy = Boolean(openingFilename || deletingFilename);

  const handleConfirmDelete = async (entry: FolderTapeEntry) => {
    const deleted = await onDeleteEntry(entry);
    if (deleted) {
      setConfirmDeleteFilename((curr) => (curr === entry.filename ? null : curr));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 backdrop-blur-[2px]"
      onClick={() => {
        if (!isBusy) onClose();
      }}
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
            <p className="text-[13px] text-[#4b5461] mt-0.5 leading-relaxed">
              Angel Deck tapes saved in this folder.
              {onChangeFolder && (
                <>
                  {' '}
                  <button
                    type="button"
                    onClick={onChangeFolder}
                    disabled={isBusy}
                    className="font-medium text-[#2d3540] underline underline-offset-4 hover:text-[#11151b] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    Change folder
                  </button>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            aria-label="Close recordings list"
            className="p-2 rounded-lg text-[#4b5461] hover:text-[#1b2028] hover:bg-black/5 transition-colors cursor-pointer shrink-0 min-h-[40px] min-w-[40px] inline-flex items-center justify-center disabled:opacity-45 disabled:cursor-not-allowed"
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
                Tape recordings will appear here once you save them with Save As....
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-black/10">
              {entries.map((entry) => {
                const isOpening = openingFilename === entry.filename;
                const isDeleting = deletingFilename === entry.filename;
                const isConfirmingDelete = confirmDeleteFilename === entry.filename;
                const savedDate = formatSavedDate(entry.lastModified);
                const sizeText = formatFileSize(entry.sizeBytes);

                return (
                  <li
                    key={entry.filename}
                    className={`py-3 transition-colors ${
                      isConfirmingDelete ? 'bg-[#fbeae9]/85 -mx-2 px-2 rounded-lg' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setConfirmDeleteFilename(null);
                            onSelectEntry(entry);
                          }}
                          className="text-left text-[15px] font-semibold text-[#1b2028] hover:underline decoration-black/50 underline-offset-2 transition-colors cursor-pointer break-words whitespace-normal leading-snug disabled:opacity-55 disabled:cursor-not-allowed"
                        >
                          {entry.displayTitle}
                        </button>
                        {isOpening && (
                          <span className="ml-2 inline-flex items-center gap-1 text-[12px] font-medium text-[#4b5461] align-middle">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            <span>Opening...</span>
                          </span>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[#4b5461] font-mono tabular-nums">
                          {savedDate && <span>{savedDate}</span>}
                          {savedDate && <span aria-hidden="true">·</span>}
                          <span>{sizeText}</span>
                        </div>
                      </div>

                      {!isConfirmingDelete && (
                        <button
                          type="button"
                          disabled={isBusy}
                          title="Delete file"
                          aria-label="Delete file"
                          onClick={() => setConfirmDeleteFilename(entry.filename)}
                          className="p-2 rounded-lg text-[#555f6e] hover:text-[#b52d25] hover:bg-[#fbeae9]/80 transition-colors cursor-pointer shrink-0 min-h-[40px] min-w-[40px] inline-flex items-center justify-center disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>

                    {isConfirmingDelete && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#d68d88]/45">
                        <span className="text-[13px] font-medium text-[#7e1c16]">
                          Delete this file from {folderName}?
                        </span>
                        <div className="flex items-center gap-2.5 pr-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteFilename(null)}
                            className="deck-action-btn px-3 py-1.5 rounded-md text-xs font-semibold min-h-[34px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => void handleConfirmDelete(entry)}
                            className="deck-action-btn-danger inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold min-h-[34px] cursor-pointer whitespace-nowrap disabled:cursor-not-allowed"
                          >
                            {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                            <span>{isDeleting ? 'Deleting...' : 'Delete'}</span>
                          </button>
                        </div>
                      </div>
                    )}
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
            disabled={isBusy}
            className="text-sm font-medium text-[#2d3540] underline underline-offset-4 hover:text-[#11151b] transition-colors cursor-pointer disabled:opacity-50"
          >
            Open from another location...
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={isBusy}
            className="deck-action-btn px-4 py-2 rounded-lg text-sm font-semibold min-h-[42px] cursor-pointer whitespace-nowrap shrink-0 disabled:cursor-not-allowed"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
