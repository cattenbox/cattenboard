import { useCallback, useRef, type ChangeEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAppAuth } from '@/lib/appAuth';
import { showToast as notify } from '@/lib/notifications';
import type { RouterContext } from '@/routeTree';
import { createBoardId, isBoardSnapshot } from '@/features/home/homeUtils';
import { resolveRecoveryCopyWorkspaceScope } from '@/features/collaboration/boardLoadGuards';
import { boardSaveClient } from './boardSaveClient';
import { dataUrlToBlob, downloadBlobSafely, type PngExportResult } from './pngExport';
import { shapesToMermaid } from './mermaidExport';
import type { BoardSession } from './useBoardSession';

export function useBoardFiles(session: BoardSession, { t, apiEndpoint, authEnabled, language }: RouterContext) {
  const { editor, callerWorkspaceId, collabProviderRef, openBoard, persistence } = session;
  const { collaborationStore, boardName, selectedShapes, shapes, position, scale, snapshot } = editor.context;
  const { boardId, projectId } = editor;
  const { signal, setSaveStatus } = persistence;
  const { isSignedIn, orgId, getToken } = useAppAuth();
  const navigate = useNavigate();
  const importInputRef = useRef<HTMLInputElement>(null);
  const pngExporterRef = useRef<(() => PngExportResult) | null>(null);
  const registerPngExporter = useCallback((exporter: (() => PngExportResult) | null) => {
    pngExporterRef.current = exporter;
  }, []);

  const sanitizeFileName = (name: string) =>
    (name.trim() || t.appTitle)
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .slice(0, 80);

  const downloadFile = (href: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = fileName;
    link.click();
  };

  const exportBoardPng = () => {
    try {
      const result = pngExporterRef.current?.() ?? ({ status: 'empty' } as PngExportResult);
      if (result.status === 'empty') {
        notify(t.exportPngEmpty, 'info');
        return;
      }
      if (result.status === 'blocked') {
        notify(t.exportPngBlocked, 'error');
        return;
      }
      const fileName = `${sanitizeFileName(boardName)}.png`;
      try {
        const blob = dataUrlToBlob(result.dataUrl);
        downloadBlobSafely(blob, fileName);
      } catch {
        downloadFile(result.dataUrl, fileName);
      }
      notify(t.exported, 'success');
    } catch {
      notify(t.exportPngFailed, 'error');
    }
  };

  const exportBoard = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json',
    });
    downloadBlobSafely(blob, `${sanitizeFileName(boardName)}.whiteboard.json`);
    setSaveStatus(t.exported);
    notify(t.exported, 'success');
  };

  const handleRecoveryExportJson = useCallback(() => {
    const baseSnapshot = collaborationStore.exportSnapshot({
      boardId,
      workspaceId: callerWorkspaceId,
      projectId,
      name: boardName.trim() || t.appTitle,
      language,
      viewport: { scale, position },
    });
    const openArticles = collabProviderRef.current?.exportOpenArticlesBackup() ?? [];
    const payload =
      openArticles.length > 0
        ? { ...baseSnapshot, unsyncedArticles: openArticles }
        : baseSnapshot;
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    downloadBlobSafely(blob, `${sanitizeFileName(boardName)}-recovery.whiteboard.json`);
  }, [boardId, boardName, callerWorkspaceId, collaborationStore, language, position, projectId, scale, t.appTitle]);

  const handleRecoverySavePersonalCopy = async () => {
    if (!authEnabled || !apiEndpoint || !isSignedIn) {
      throw new Error('Authentication required');
    }
    const copyId = createBoardId();
    const copyName = `${boardName.trim() || t.appTitle} (Copy)`;
    const writableWorkspace = resolveRecoveryCopyWorkspaceScope(orgId);
    const copySnapshot = collaborationStore.exportSnapshot({
      boardId: copyId,
      workspaceId: writableWorkspace ?? undefined,
      projectId: 'default',
      name: copyName,
      language,
      viewport: { scale, position },
    });
    await boardSaveClient.save({
      endpoint: apiEndpoint.replace(/\/$/, ''),
      snapshot: copySnapshot,
      force: true,
      workspaceId: writableWorkspace,
      getToken: writableWorkspace
        ? () => getToken({ organizationId: writableWorkspace, skipCache: true })
        : () => getToken(),
    });
    if (signal.aborted) return;
    collaborationStore.markSynced();
    void navigate({ to: '/boards/$boardId', params: { boardId: copyId } });
  };

  const exportBoardMermaid = () => {
    const sourceShapes = selectedShapes.length > 0 ? selectedShapes : shapes;
    const mermaid = shapesToMermaid(sourceShapes);
    void navigator.clipboard
      ?.writeText(mermaid)
      .then(() => notify(t.mermaidExported, 'success'))
      .catch(() => notify(t.markdownCopyFailed, 'error'));
  };

  const handleImportInputChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (signal.aborted) return;
      if (!isBoardSnapshot(parsed)) throw new Error('Invalid board snapshot');
      const importedBoardId = parsed.boardId || createBoardId();
      openBoard(importedBoardId, parsed);
      void navigate({ to: '/boards/$boardId', params: { boardId: importedBoardId } });
      setSaveStatus(t.imported);
      notify(t.imported, 'success');
    } catch {
      if (signal.aborted) return;
      setSaveStatus(t.importFailed);
      notify(t.importFailed, 'error');
    }
  };

  return {
    importInputRef, handleImportInputChange, handleRecoveryExportJson, handleRecoverySavePersonalCopy,
    context: {
      onExport: exportBoard,
      onExportPng: exportBoardPng,
      onRegisterPngExporter: registerPngExporter,
      onExportMermaid: exportBoardMermaid,
      onImport: () => importInputRef.current?.click(),
    },
  };
}
