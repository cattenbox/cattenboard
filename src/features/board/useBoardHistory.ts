import { useCallback, useRef, useState } from 'react';
import type { BoardShape } from '@/types';

const BOARD_HISTORY_LIMIT = 80;

export type BoardHistoryState = {
  shapes: BoardShape[];
  history: BoardShape[][];
  historyIndex: number;
};

function createHistoryState(shapes: BoardShape[]): BoardHistoryState {
  return { shapes, history: [shapes], historyIndex: 0 };
}

/** Mutable controller for synchronous same-event updates; the hook publishes each immutable state. */
export function createBoardHistoryController(initialShapes: BoardShape[]) {
  let state = createHistoryState(initialShapes);

  return {
    getState(): BoardHistoryState {
      return state;
    },

    preview(nextShapes: BoardShape[]): BoardHistoryState {
      state = { ...state, shapes: nextShapes };
      return state;
    },

    commit(nextShapes: BoardShape[]): BoardHistoryState {
      const nextHistory = state.history.slice(0, state.historyIndex + 1);
      nextHistory.push(nextShapes);
      state = {
        shapes: nextShapes,
        history: nextHistory.slice(-BOARD_HISTORY_LIMIT),
        historyIndex: Math.min(state.historyIndex + 1, BOARD_HISTORY_LIMIT - 1),
      };
      return state;
    },

    undo(): BoardHistoryState | null {
      if (state.historyIndex === 0) return null;
      const historyIndex = state.historyIndex - 1;
      state = { ...state, shapes: state.history[historyIndex], historyIndex };
      return state;
    },

    redo(): BoardHistoryState | null {
      if (state.historyIndex >= state.history.length - 1) return null;
      const historyIndex = state.historyIndex + 1;
      state = { ...state, shapes: state.history[historyIndex], historyIndex };
      return state;
    },

    reset(nextShapes: BoardShape[]): BoardHistoryState {
      state = createHistoryState(nextShapes);
      return state;
    },

    replaceCurrent(nextShapes: BoardShape[]): BoardHistoryState {
      state = {
        ...state,
        shapes: nextShapes,
        history: state.history.map((entry, index) =>
          index === state.historyIndex ? nextShapes : entry,
        ),
      };
      return state;
    },
  };
}

type BoardHistoryController = ReturnType<typeof createBoardHistoryController>;

type UseBoardHistoryOptions = {
  initialShapes: BoardShape[];
  markBoardDirty: () => void;
};

export function useBoardHistory({ initialShapes, markBoardDirty }: UseBoardHistoryOptions) {
  const controllerRef = useRef<BoardHistoryController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createBoardHistoryController(initialShapes);
  }
  const controller = controllerRef.current;
  const [state, setState] = useState<BoardHistoryState>(() => controller.getState());

  const previewShapes = useCallback((nextShapes: BoardShape[]) => {
    setState(controller.preview(nextShapes));
  }, [controller]);

  const commitShapes = useCallback((nextShapes: BoardShape[]) => {
    setState(controller.commit(nextShapes));
    markBoardDirty();
  }, [controller, markBoardDirty]);

  const undoHistory = useCallback(() => {
    const next = controller.undo();
    if (!next) return false;
    setState(next);
    markBoardDirty();
    return true;
  }, [controller, markBoardDirty]);

  const redoHistory = useCallback(() => {
    const next = controller.redo();
    if (!next) return false;
    setState(next);
    markBoardDirty();
    return true;
  }, [controller, markBoardDirty]);

  const resetHistory = useCallback((nextShapes: BoardShape[]) => {
    setState(controller.reset(nextShapes));
  }, [controller]);

  const replaceCurrentShapes = useCallback((nextShapes: BoardShape[]) => {
    setState(controller.replaceCurrent(nextShapes));
  }, [controller]);

  return {
    shapes: state.shapes,
    canUndo: state.historyIndex > 0,
    canRedo: state.historyIndex < state.history.length - 1,
    previewShapes,
    commitShapes,
    undoHistory,
    redoHistory,
    resetHistory,
    replaceCurrentShapes,
  };
}
