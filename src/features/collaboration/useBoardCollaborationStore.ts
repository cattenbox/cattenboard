import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import type { BoardShape } from '@/types';
import {
  BoardCollaborationStore,
  type BoardCollaborationStoreOptions,
  type CommitShapePatchesOptions,
  type ShapePatchEntry,
} from './BoardCollaborationStore';
import type { BoardMeta } from './boardYjsCodec';

export type UseBoardCollaborationStoreOptions = {
  initialShapes: BoardShape[];
  initialMeta?: Partial<BoardMeta>;
  markBoardDirty: () => void;
  storeOptions?: Omit<BoardCollaborationStoreOptions, 'initialShapes' | 'initialMeta'>;
};

/**
 * React hook bridging `BoardCollaborationStore` to `App.tsx` with an API drop-in
 * compatible with `useBoardHistory`, plus direct access to the underlying CRDT store
 * for Wave 3/4 WebSocket Provider, Presence, and read-only seat enforcement.
 */
export function useBoardCollaborationStore({
  initialShapes,
  initialMeta,
  markBoardDirty,
  storeOptions,
}: UseBoardCollaborationStoreOptions) {
  const storeRef = useRef<BoardCollaborationStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new BoardCollaborationStore({
      ...storeOptions,
      initialShapes,
      initialMeta,
    });
  }
  const store = storeRef.current;

  const unmountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (unmountTimerRef.current !== null) {
      clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
    return () => {
      const target = storeRef.current;
      unmountTimerRef.current = setTimeout(() => {
        unmountTimerRef.current = null;
        if (target && storeRef.current === target) {
          target.destroy();
        }
      }, 0);
    };
  }, []);

  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);

  const previewShapes = useCallback(
    (nextShapes: BoardShape[]) => {
      store.previewShapes(nextShapes);
    },
    [store],
  );

  const previewShapePatches = useCallback(
    (patches: ReadonlyArray<ShapePatchEntry>, additions?: readonly BoardShape[]) => {
      store.previewShapePatches(patches, additions);
    },
    [store],
  );

  const commitShapes = useCallback(
    (nextShapes: BoardShape[]) => {
      if (store.isReadOnly()) return;
      store.commitShapes(nextShapes);
      markBoardDirty();
    },
    [store, markBoardDirty],
  );

  const commitShapePatches = useCallback(
    (patches: ReadonlyArray<ShapePatchEntry>, options?: CommitShapePatchesOptions) => {
      if (store.isReadOnly()) return;
      store.commitShapePatches(patches, options);
      markBoardDirty();
    },
    [store, markBoardDirty],
  );

  const undoHistory = useCallback(() => {
    const undone = store.undo();
    if (!undone) return false;
    markBoardDirty();
    return true;
  }, [store, markBoardDirty]);

  const redoHistory = useCallback(() => {
    const redone = store.redo();
    if (!redone) return false;
    markBoardDirty();
    return true;
  }, [store, markBoardDirty]);

  const resetHistory = useCallback(
    (nextShapes: BoardShape[], nextMeta?: Partial<BoardMeta>) => {
      store.resetShapes(nextShapes, nextMeta);
    },
    [store],
  );

  const replaceCurrentShapes = useCallback(
    (nextShapes: BoardShape[]) => {
      store.replaceShapesWithoutHistory(nextShapes);
    },
    [store],
  );

  const getShapes = useCallback(() => store.getShapes(), [store]);

  const rewriteHistory = useCallback(
    (transform: (shapes: BoardShape[]) => BoardShape[]) => {
      return store.rewriteShapesWithoutHistory(transform);
    },
    [store],
  );

  return {
    store,
    shapes: state.shapes,
    renderedShapes: state.renderedShapes,
    committedShapes: state.committedShapes,
    meta: state.meta,
    getShapes,
    canUndo: state.canUndo,
    canRedo: state.canRedo,
    readOnly: state.readOnly,
    role: state.role,
    effectiveMode: state.effectiveMode,
    hasUnsyncedLocalChanges: state.hasUnsyncedLocalChanges,
    remoteSyncActive: state.remoteSyncActive,
    remotePresences: state.remotePresences,
    previewShapes,
    previewShapePatches,
    commitShapes,
    commitShapePatches,
    undoHistory,
    redoHistory,
    resetHistory,
    replaceCurrentShapes,
    rewriteHistory,
  };
}
