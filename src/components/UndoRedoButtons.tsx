import React from 'react';
import { Redo2, Undo2 } from 'lucide-react';

interface UndoRedoButtonsProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  undoCount?: number;
  redoCount?: number;
  compact?: boolean;
}

export const UndoRedoButtons: React.FC<UndoRedoButtonsProps> = ({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  undoCount,
  redoCount,
  compact = false,
}) => {
  const pad = compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs';
  return (
    <div
      className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 p-0.5 shrink-0"
      role="group"
      aria-label="실행 취소 및 다시 실행"
    >
      <button
        type="button"
        disabled={!canUndo}
        onClick={onUndo}
        title="실행 취소 (Ctrl+Z)"
        aria-label="실행 취소 (Ctrl+Z)"
        className={`inline-flex items-center gap-1 rounded-md font-medium whitespace-nowrap transition-colors ${pad} ${
          canUndo
            ? 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer'
            : 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
        }`}
      >
        <Undo2 className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
        <span>취소</span>
        {undoCount !== undefined && undoCount > 0 && (
          <span className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-400">
            {undoCount}
          </span>
        )}
      </button>
      <span className="h-3.5 w-px bg-slate-200 dark:bg-slate-700 mx-0.5" aria-hidden="true" />
      <button
        type="button"
        disabled={!canRedo}
        onClick={onRedo}
        title="다시 실행 (Ctrl+Y)"
        aria-label="다시 실행 (Ctrl+Y)"
        className={`inline-flex items-center gap-1 rounded-md font-medium whitespace-nowrap transition-colors ${pad} ${
          canRedo
            ? 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer'
            : 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
        }`}
      >
        <Redo2 className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
        <span>다시</span>
        {redoCount !== undefined && redoCount > 0 && (
          <span className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-400">
            {redoCount}
          </span>
        )}
      </button>
    </div>
  );
};
