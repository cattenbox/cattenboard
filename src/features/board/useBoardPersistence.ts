import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { toast } from 'sonner';
import { flushBoard, type BunWebSocketProvider } from '@/features/collaboration';
import { shouldFlushInsteadOfRestPut, type BoardSessionTarget } from '@/features/collaboration/boardLoadGuards';
import { useSaveBoardMutation } from '@/hooks/useSaveBoardMutation';
import { showToast as notify } from '@/lib/notifications';
import type { Messages } from '@/i18n';
import { BoardConflictError, boardSaveClient } from './boardSaveClient';
import type { BoardEditor } from './useBoardEditor';

const AUTOSAVE_DELAY_MS = 1400;
const BOARD_CONFLICT_TOAST_ID = 'board-save-conflict';

type PersistenceOptions = {
  editor: BoardEditor;
  t: Messages;
  apiEndpoint: string;
  authEnabled: boolean;
  isSignedIn: boolean | undefined;
  getActiveWorkspaceToken: () => Promise<string | null>;
  callerWorkspaceId: string;
  target: BoardSessionTarget;
  provider: BunWebSocketProvider | null;
  isPersistedOnServer: boolean;
  onSaved: () => void;
  loadLatest: () => Promise<void>;
};

export function useBoardPersistence({
  editor, t, apiEndpoint, authEnabled, isSignedIn, getActiveWorkspaceToken,
  callerWorkspaceId, target, provider, isPersistedOnServer, onSaved, loadLatest,
}: PersistenceOptions) {
  const { snapshot, boardChangeVersion, boardChangeVersionRef } = editor;
  const { remoteSyncActive } = editor.history;
  const [saveStatus, setSaveStatus] = useState('');
  const { mutateAsync, isPending, reset } = useSaveBoardMutation({
    apiEndpoint,
    getToken: getActiveWorkspaceToken,
  });
  const enabled = authEnabled && Boolean(apiEndpoint) && isSignedIn;
  const lastSavedBoardVersionRef = useRef(0);
  const boardConflictRef = useRef(false);
  const savingVersion = useRef<number | null>(null);
  const [session, setSession] = useState(() => new AbortController());
  const { signal } = session;
  const isDirty = () => boardChangeVersionRef.current > lastSavedBoardVersionRef.current;
  const scope = {
    boardOwnerId: target.boardOwnerId,
    shareToken: target.shareToken,
    workspaceId: callerWorkspaceId,
  };

  const clearBoardConflict = useCallback(() => {
    boardConflictRef.current = false;
    toast.dismiss(BOARD_CONFLICT_TOAST_ID);
  }, []);

  const markBoardSaved = (version = boardChangeVersionRef.current) => {
    lastSavedBoardVersionRef.current = version;
    clearBoardConflict();
  };

  const conflictActions = useRef({ overwrite: () => {}, loadLatest: () => {} });
  const showBoardConflict = () => {
    boardConflictRef.current = true;
    setSaveStatus(t.saveConflict);
    toast.warning(t.saveConflict, {
      id: BOARD_CONFLICT_TOAST_ID,
      description: t.saveConflictDescription,
      duration: Infinity,
      action: {
        label: t.saveConflictOverwrite,
        onClick: () => !signal.aborted && conflictActions.current.overwrite(),
      },
      cancel: {
        label: t.saveConflictLoadLatest,
        onClick: () => !signal.aborted && conflictActions.current.loadLatest(),
      },
    });
  };

  async function persist(mode: 'manual' | 'auto' | 'share', force = false) {
    if (signal.aborted) return false;
    if (!enabled) {
      const message = authEnabled ? t.authSetupRequired : t.noDatabase;
      setSaveStatus(message);
      if (mode !== 'auto') notify(message, 'error');
      return false;
    }
    const version = boardChangeVersionRef.current;
    savingVersion.current = version;
    if (mode !== 'share') setSaveStatus(mode === 'auto' ? t.autosaving : t.saving);
    try {
      await mutateAsync({
        snapshot,
        getToken: getActiveWorkspaceToken,
        mode: mode === 'auto' ? 'auto' : 'manual',
        force,
        ...scope,
      });
      if (signal.aborted) return false;
      markBoardSaved(version);
      if (!isDirty()) {
        setSaveStatus(mode === 'auto' ? t.autosaved : t.saved);
        onSaved();
      }
      if (mode === 'manual') notify(t.saved, 'success');
      return true;
    } catch (error) {
      if (signal.aborted) {
        notify(snapshot.name + ' — ' + t.saveFailed, 'error');
      } else if (error instanceof BoardConflictError) {
        showBoardConflict();
      } else {
        setSaveStatus(t.saveFailed);
        notify(t.saveFailed, 'error');
      }
      return false;
    } finally {
      if (!signal.aborted && savingVersion.current === version) savingVersion.current = null;
    }
  }

  conflictActions.current = {
    overwrite: () => { void persist('manual', true); },
    loadLatest: () => {
      void loadLatest().catch(() => {
        if (signal.aborted) return;
        notify(t.loadFailed, 'error');
        showBoardConflict();
      });
    },
  };

  async function ensureBoardSaved() {
    if (signal.aborted) return false;
    if (!enabled || !shouldFlushInsteadOfRestPut({
      remoteSyncActive,
      wsStatus: provider?.getState().status,
      isPersistedOnServer,
    })) {
      return persist('share');
    }
    // A connected room owns the current revision. Share its projection directly.
    try {
      const res = await flushBoard(
        { apiEndpoint, getToken: getActiveWorkspaceToken }, target.boardId, scope,
      );
      if (signal.aborted) return false;
      if (typeof res.revision === 'number') boardSaveClient.setRevision(target.boardId, res.revision);
      return true;
    } catch (error) {
      if (signal.aborted) return false;
      if ((error as { status?: number })?.status === 404) return true;
      notify(t.saveFailed, 'error');
      return false;
    }
  }

  const saveIfDirty = () => {
    if (!enabled || signal.aborted || remoteSyncActive || boardConflictRef.current) return;
    if (!isDirty() || savingVersion.current === boardChangeVersionRef.current) return;
    void persist('auto');
  };

  // Presence and progress updates must not restart the debounce timer.
  const autosave = useEffectEvent(saveIfDirty);
  useEffect(() => {
    if (!enabled || remoteSyncActive || boardChangeVersion <= lastSavedBoardVersionRef.current) return;
    const timer = window.setTimeout(() => {
      if (!signal.aborted) autosave();
    }, AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [enabled, remoteSyncActive, boardChangeVersion, signal]);

  function endSession(flush: boolean) {
    // Submit edits still inside the debounce window using the outgoing scope.
    // The request can finish, but its completion no longer owns the editor.
    if (flush) saveIfDirty();
    session.abort();
    setSession(new AbortController());
    reset();
    savingVersion.current = null;
    setSaveStatus('');
    markBoardSaved();
  }

  return {
    saveStatus, setSaveStatus, boardSaving: isPending, ensureBoardSaved,
    markBoardSaved, isDirty, endSession, signal,
    onBoardSave: async () => { await persist('manual'); },
  };
}
