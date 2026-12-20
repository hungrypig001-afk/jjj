import { useCallback, useState } from 'react';

interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

export interface UndoRedoController<T> {
  value: T;
  set: (next: T | ((prev: T) => T)) => void;
  undo: () => void;
  redo: () => void;
  reset: (next: T) => void;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
}

function isEqualSnapshot<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function useUndoRedo<T>(
  initialValue: T | (() => T),
  maxDepth = 50
): UndoRedoController<T> {
  const [state, setState] = useState<HistoryState<T>>(() => ({
    past: [],
    present:
      typeof initialValue === 'function'
        ? (initialValue as () => T)()
        : initialValue,
    future: [],
  }));

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setState((prev) => {
        const nextValue =
          typeof next === 'function'
            ? (next as (p: T) => T)(prev.present)
            : next;
        if (isEqualSnapshot(prev.present, nextValue)) return prev;
        const past =
          prev.past.length >= maxDepth
            ? [...prev.past.slice(prev.past.length - maxDepth + 1), prev.present]
            : [...prev.past, prev.present];
        return { past, present: nextValue, future: [] };
      });
    },
    [maxDepth]
  );

  const undo = useCallback(() => {
    setState((prev) => {
      if (prev.past.length === 0) return prev;
      const previous = prev.past[prev.past.length - 1];
      return {
        past: prev.past.slice(0, -1),
        present: previous,
        future: [prev.present, ...prev.future].slice(0, maxDepth),
      };
    });
  }, [maxDepth]);

  const redo = useCallback(() => {
    setState((prev) => {
      if (prev.future.length === 0) return prev;
      const next = prev.future[0];
      return {
        past: [...prev.past, prev.present].slice(-maxDepth),
        present: next,
        future: prev.future.slice(1),
      };
    });
  }, [maxDepth]);

  const reset = useCallback((next: T) => {
    setState({ past: [], present: next, future: [] });
  }, []);

  return {
    value: state.present,
    set,
    undo,
    redo,
    reset,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    undoCount: state.past.length,
    redoCount: state.future.length,
  };
}
