import { useAuth } from '@clerk/clerk-react';
import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Outlet, useNavigate, useRouteContext } from '@tanstack/react-router';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { AgentSelect } from '@/features/agents/components/AgentSelect';
import { ArticleInsertModal } from './components/ArticleInsertModal';
import { ShareBoardModal } from './components/ShareBoardModal';
import { BillingModal } from './components/BillingModal';
import { updateShapeTextAndAutoHeight } from '@/features/board/textSizing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Toaster } from '@/components/ui/sonner';
import { toast } from 'sonner';
import { BoardConflictError, boardSaveClient } from '@/features/board/boardSaveClient';
import { isBoardSnapshot } from '@/features/home/homeUtils';
import { Textarea } from '@/components/ui/textarea';
import { ImageInsertModal } from '@/features/assets/components/ImageInsertModal';
import {
  ARTICLE_REFERENCE_MIN_HEIGHT,
  ARTICLE_REFERENCE_WIDTH,
  getArticleReferenceLayout,
} from './articleLayout';
import { getAgentLayout, getGenerationAgents } from './agents';
import { createSeedShapes } from './boardData';
import {
  buildGeneratedDiagramShapes,
  hasGeneratedDiagramContent,
} from './diagramGeneration';
import { messages } from './i18n';
import type { Messages } from './i18n';
import { showToast, type ToastKind } from '@/lib/notifications';
import { AppContext } from './AppContext';
import { useAgentsQuery } from '@/hooks/useAgentsQuery';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import { useSaveBoardMutation } from '@/hooks/useSaveBoardMutation';
import { useGenerateBoardMutation } from '@/hooks/useGenerateBoardMutation';
import type {
  AgentLayout,
  ArticleSummary,
  BoardShape,
  BoardSnapshot,
  BoardStyle,
  Language,
  Point,
  Tool,
} from './types';

const AUTOSAVE_DELAY_MS = 1400;
const BOARD_CONFLICT_TOAST_ID = 'board-save-conflict';

export function App() {
  const ctx = useRouteContext({ strict: false }) as {
    authEnabled: boolean;
    apiEndpoint: string;
    language: Language;
    t: Messages;
    onLanguageChange: (language: Language) => void;
  };
  const { authEnabled, apiEndpoint, language, t, onLanguageChange } = ctx;
  const navigate = useNavigate();
  const { getToken, isSignedIn, orgId } = useAuth();
  const importInputRef = useRef<HTMLInputElement>(null);
  const initialShapes = useMemo(() => createSeedShapes(t), []);
  const [boardId, setBoardId] = useState(() => createBoardId());
  const [workspaceId, setWorkspaceId] = useState('default');
  const [projectId, setProjectId] = useState('default');
  const [boardName, setBoardName] = useState<string>(() => t.appTitle);
  const [activeTool, setActiveTool] = useState<Tool>('select');
  const [shapes, setShapes] = useState<BoardShape[]>(initialShapes);
  const [history, setHistory] = useState<BoardShape[][]>([initialShapes]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [style, setStyle] = useState<BoardStyle>(DEFAULT_BOARD_STYLE);
  const [saveStatus, setSaveStatus] = useState('');
  const [boardChangeVersion, setBoardChangeVersion] = useState(0);
  const [imageInsertOpen, setImageInsertOpen] = useState(false);
  const [articleInsertOpen, setArticleInsertOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [billingModalOpen, setBillingModalOpen] = useState(false);
  const [billingUrgentMode, setBillingUrgentMode] = useState(false);
  const [aiBoardOpen, setAiBoardOpen] = useState(false);
  const [aiBoardPrompt, setAiBoardPrompt] = useState('');
  const [aiBoardAgentId, setAiBoardAgentId] = useState('');
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState<Point>({
    x: window.innerWidth / 2 - 60,
    y: window.innerHeight / 2 + 24,
  });
  const boardChangeVersionRef = useRef(0);
  const lastSavedBoardVersionRef = useRef(0);
  // True while the server holds a newer copy of this board than this tab.
  // Autosave pauses until the user picks which copy to keep.
  const boardConflictRef = useRef(false);
  const pngExporterRef = useRef<(() => string | null) | null>(null);
  const registerPngExporter = useCallback((exporter: (() => string | null) | null) => {
    pngExporterRef.current = exporter;
  }, []);
  // The board held in state, updated synchronously (state lags a render behind).
  const currentBoardIdRef = useRef(boardId);
  const routeBoardLoadRef = useRef<string | undefined>(undefined);
  const openBoardByIdRef = useRef<(boardId: string) => void>(() => {});
  const resolveBoardConflictRef = useRef<{ overwrite: () => void; loadLatest: () => void }>({
    overwrite: () => {},
    loadLatest: () => {},
  });

  const getActiveWorkspaceToken = useCallback(() => {
    return workspaceId && workspaceId !== 'default'
      ? getToken({ organizationId: workspaceId, skipCache: true })
      : getToken();
  }, [getToken, workspaceId]);

  useEffect(() => {
    if (isSignedIn && orgId && workspaceId !== orgId) {
      setWorkspaceId(orgId);
      setProjectId('default');
    }
  }, [isSignedIn, orgId, workspaceId]);

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    showToast(message, kind);
  }, []);
  const handleUsageLimitExceeded = useCallback(() => {
    setBillingUrgentMode(true);
    setBillingModalOpen(true);
  }, []);

  // Billing status
  const billing = useBillingStatus(apiEndpoint);

  // Handle ?checkout=success&plan=... redirect from Creem
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get('checkout');
    const plan = params.get('plan');
    const checkoutId = params.get('checkout_id');
    if (checkout === 'success' && plan && checkoutId && apiEndpoint) {
      // Remove query params from URL without reload
      const url = new URL(window.location.href);
      url.searchParams.delete('checkout');
      url.searchParams.delete('plan');
      url.searchParams.delete('checkout_id');
      url.searchParams.delete('order_id');
      url.searchParams.delete('customer_id');
      url.searchParams.delete('subscription_id');
      url.searchParams.delete('product_id');
      window.history.replaceState({}, '', url.pathname + url.search);

      // Verify checkout and apply the plan server-side
      const endpoint = apiEndpoint.replace(/\/$/, '');
      void (async () => {
        try {
          const token = await getToken();
          const res = await fetch(`${endpoint}/billing/verify-checkout`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            // The server looks the checkout up at Creem; nothing else is trusted.
            body: JSON.stringify({ checkoutId }),
          });
          if (res.ok) {
            showToast(t.checkoutSuccess, 'success');
          } else {
            showToast(t.checkoutFailed, 'error');
          }
        } catch {
          showToast(t.checkoutFailed, 'error');
        }
        void billing.refresh();
      })();
    }
  }, []);

  // TanStack Query hooks
  const agentsQuery = useAgentsQuery({
    apiEndpoint,
    workspaceId,
    projectId,
    getToken: getActiveWorkspaceToken,
    enabled: aiBoardOpen && !!isSignedIn,
  });
  const aiBoardAgents = agentsQuery.data ?? [];

  const saveBoardMutation = useSaveBoardMutation({
    apiEndpoint,
    getToken: getActiveWorkspaceToken,
  });
  const boardSaving = saveBoardMutation.isPending;

  const generateBoardMutation = useGenerateBoardMutation({
    apiEndpoint,
    getToken: getActiveWorkspaceToken,
    t,
    onUsageLimitExceeded: handleUsageLimitExceeded,
  });
  const aiBoardGenerating = generateBoardMutation.isPending;

  const markBoardDirty = useCallback(() => {
    boardChangeVersionRef.current += 1;
    setBoardChangeVersion(boardChangeVersionRef.current);
  }, []);

  const markBoardSaved = useCallback(
    (version = boardChangeVersionRef.current) => {
      lastSavedBoardVersionRef.current = version;
    },
    [],
  );

  // Every board switch goes through here so the ref never lags the state.
  const applyBoardId = useCallback((nextBoardId: string) => {
    currentBoardIdRef.current = nextBoardId;
    setBoardId(nextBoardId);
  }, []);

  const openBoardByIdStable = useCallback(
    (targetBoardId: string) => openBoardByIdRef.current(targetBoardId),
    // A new identity when auth settles makes the board route ask again.
    [isSignedIn],
  );

  const clearBoardConflict = useCallback(() => {
    boardConflictRef.current = false;
    toast.dismiss(BOARD_CONFLICT_TOAST_ID);
  }, []);

  const showBoardConflict = useCallback(() => {
    boardConflictRef.current = true;
    setSaveStatus(t.saveConflict);
    toast.warning(t.saveConflict, {
      id: BOARD_CONFLICT_TOAST_ID,
      description: t.saveConflictDescription,
      duration: Infinity,
      action: {
        label: t.saveConflictOverwrite,
        onClick: () => resolveBoardConflictRef.current.overwrite(),
      },
      cancel: {
        label: t.saveConflictLoadLatest,
        onClick: () => resolveBoardConflictRef.current.loadLatest(),
      },
    });
  }, [t.saveConflict, t.saveConflictDescription, t.saveConflictLoadLatest, t.saveConflictOverwrite]);

  const selectedShape = useMemo(
    () => shapes.find((shape) => shape.id === selectedId),
    [selectedId, shapes],
  );
  const availableAiBoardAgents = useMemo(
    () => getGenerationAgents(aiBoardAgents),
    [aiBoardAgents],
  );
  const snapshot = useMemo<BoardSnapshot>(
    () => ({
      version: 1,
      boardId,
      workspaceId,
      projectId,
      name: boardName.trim() || t.appTitle,
      savedAt: new Date().toISOString(),
      language,
      shapes,
      viewport: {
        scale,
        position,
      },
    }),
    [
      boardId,
      boardName,
      language,
      position,
      projectId,
      scale,
      shapes,
      t.appTitle,
      workspaceId,
    ],
  );


  useEffect(() => {
    if (!availableAiBoardAgents.length) {
      setAiBoardAgentId('');
    } else if (
      aiBoardAgentId !== '' &&
      !availableAiBoardAgents.some((agent) => agent.agentId === aiBoardAgentId)
    ) {
      setAiBoardAgentId('');
    }
  }, [aiBoardAgentId, availableAiBoardAgents]);

  const saveBoard = useCallback(
    (mode: 'manual' | 'auto' = 'manual', force = false) => {
      if (!authEnabled || !apiEndpoint || !isSignedIn) {
        setSaveStatus(authEnabled ? t.authSetupRequired : t.noDatabase);
        if (mode === 'manual')
          notify(authEnabled ? t.authSetupRequired : t.noDatabase, 'error');
        return;
      }

      const saveVersion = boardChangeVersionRef.current;
      setSaveStatus(mode === 'auto' ? t.autosaving : t.saving);

      saveBoardMutation.mutate(
        { snapshot, mode, force },
        {
          onSuccess: () => {
            clearBoardConflict();
            lastSavedBoardVersionRef.current = saveVersion;
            if (boardChangeVersionRef.current === saveVersion) {
              setSaveStatus(mode === 'auto' ? t.autosaved : t.saved);
            }
            if (mode === 'manual') notify(t.saved, 'success');
          },
          onError: (error) => {
            if (error instanceof BoardConflictError) {
              showBoardConflict();
              return;
            }
            setSaveStatus(t.saveFailed);
            notify(t.saveFailed, 'error');
          },
        },
      );
    },
    [
      apiEndpoint,
      authEnabled,
      clearBoardConflict,
      showBoardConflict,
      isSignedIn,
      notify,
      saveBoardMutation,
      snapshot,
      t.authSetupRequired,
      t.autosaved,
      t.autosaving,
      t.noDatabase,
      t.saveFailed,
      t.saved,
      t.saving,
    ],
  );

  const ensureBoardSaved = useCallback(async () => {
    if (!authEnabled || !apiEndpoint || !isSignedIn) {
      notify(authEnabled ? t.authSetupRequired : t.noDatabase, 'error');
      return false;
    }
    const saveVersion = boardChangeVersionRef.current;
    try {
      await saveBoardMutation.mutateAsync({ snapshot, mode: 'manual' });
      clearBoardConflict();
      lastSavedBoardVersionRef.current = saveVersion;
      if (boardChangeVersionRef.current === saveVersion) setSaveStatus(t.saved);
      return true;
    } catch (error) {
      if (error instanceof BoardConflictError) {
        showBoardConflict();
        return false;
      }
      notify(t.saveFailed, 'error');
      return false;
    }
  }, [apiEndpoint, authEnabled, clearBoardConflict, isSignedIn, notify, saveBoardMutation, showBoardConflict, snapshot, t.authSetupRequired, t.noDatabase, t.saveFailed, t.saved]);

  useEffect(() => {
    if (!authEnabled || !apiEndpoint || !isSignedIn) return undefined;
    if (boardChangeVersion <= lastSavedBoardVersionRef.current)
      return undefined;
    // Retrying would only hit the same conflict; wait for the user's choice.
    if (boardConflictRef.current) return undefined;

    const timer = window.setTimeout(() => {
      void saveBoard('auto');
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [apiEndpoint, authEnabled, boardChangeVersion, isSignedIn, saveBoard]);

  const restoreSnapshot = (
    nextSnapshot: BoardSnapshot,
    nextBoardId = nextSnapshot.boardId || boardId,
  ) => {
    applyBoardId(nextBoardId);
    setWorkspaceId(nextSnapshot.workspaceId || 'default');
    setProjectId(nextSnapshot.projectId || 'default');
    setBoardName(nextSnapshot.name || t.appTitle);
    setShapes(nextSnapshot.shapes);
    setHistory([nextSnapshot.shapes]);
    setHistoryIndex(0);
    setScale(nextSnapshot.viewport.scale);
    setPosition(nextSnapshot.viewport.position);
    setSelectedId(undefined);
    setSaveStatus('');
    clearBoardConflict();
    markBoardSaved();
  };

  const fetchSavedBoard = async (targetBoardId: string) => {
    if (!apiEndpoint) throw new Error('No API endpoint');
    const token = await getActiveWorkspaceToken();
    const response = await fetch(
      `${apiEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(targetBoardId)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (response.status === 404) return undefined;
    if (!response.ok) throw new Error('Failed to load board');

    const data = (await response.json()) as { snapshot?: unknown; revision?: unknown };
    if (!isBoardSnapshot(data.snapshot)) throw new Error('Invalid board snapshot');
    return {
      snapshot: data.snapshot,
      revision: typeof data.revision === 'number' ? data.revision : undefined,
    };
  };

  const loadLatestBoard = async () => {
    const targetBoardId = boardId;
    try {
      const saved = await fetchSavedBoard(targetBoardId);
      if (!saved) throw new Error('No saved board');

      boardSaveClient.setRevision(targetBoardId, saved.revision);
      restoreSnapshot(saved.snapshot, targetBoardId);
      notify(t.loaded, 'success');
    } catch {
      notify(t.loadFailed, 'error');
      // Keep the choice on screen; the local edits are still unsaved.
      showBoardConflict();
    }
  };

  // The board URL names a board that is not the one in state: a page refresh,
  // a direct link, browser back/forward, or a board opened from an article.
  // Load it instead of relabelling whatever is on the canvas with its id.
  const openBoardById = async (targetBoardId: string) => {
    if (targetBoardId === currentBoardIdRef.current) return;
    if (routeBoardLoadRef.current === targetBoardId) return;

    // Clerk is still restoring the session (page refresh). The route asks
    // again once it settles; taking the id now would skip the load.
    if (authEnabled && apiEndpoint && isSignedIn === undefined) return;

    if (!authEnabled || !apiEndpoint || !isSignedIn) {
      // Nothing to load from; local-only boards just take the id.
      applyBoardId(targetBoardId);
      return;
    }

    routeBoardLoadRef.current = targetBoardId;
    setSaveStatus(t.loading);
    try {
      const saved = await fetchSavedBoard(targetBoardId);
      // A newer navigation took over while this one was loading.
      if (routeBoardLoadRef.current !== targetBoardId) return;

      if (saved) {
        boardSaveClient.setRevision(targetBoardId, saved.revision);
        restoreSnapshot(saved.snapshot, targetBoardId);
      } else {
        // Not stored yet: start blank under this id. It is saved on first edit.
        boardSaveClient.setRevision(targetBoardId, undefined);
        restoreSnapshot(
          {
            version: 1,
            boardId: targetBoardId,
            workspaceId,
            projectId,
            name: t.appTitle,
            savedAt: new Date().toISOString(),
            language,
            shapes: [],
            viewport: {
              scale: 1,
              position: { x: window.innerWidth / 2 - 60, y: window.innerHeight / 2 + 24 },
            },
          },
          targetBoardId,
        );
      }
      routeBoardLoadRef.current = undefined;
    } catch {
      if (routeBoardLoadRef.current !== targetBoardId) return;
      routeBoardLoadRef.current = undefined;
      setSaveStatus(t.loadFailed);
      notify(t.loadFailed, 'error');
      // The canvas still holds another board; don't leave it under this URL.
      void navigate({ to: '/app', search: { section: 'boards' } });
    }
  };
  openBoardByIdRef.current = (targetBoardId) => void openBoardById(targetBoardId);

  resolveBoardConflictRef.current = {
    overwrite: () => saveBoard('manual', true),
    loadLatest: () => void loadLatestBoard(),
  };

  useEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
    localStorage.setItem('whiteboard-language', language);
  }, [language]);

  const handleLanguageChange = (nextLanguage: Language) => {
    const currentMessages = messages[language];
    const nextMessages = messages[nextLanguage];
    const translateSeedContent = (items: BoardShape[]) =>
      items.map((shape) => {
        if (
          shape.id === 'sticky-1' &&
          shape.type === 'sticky' &&
          shape.text === currentMessages.seedSticky
        ) {
          return { ...shape, text: nextMessages.seedSticky };
        }

        if (
          shape.id === 'text-1' &&
          shape.type === 'text' &&
          shape.text === currentMessages.seedText
        ) {
          return { ...shape, text: nextMessages.seedText };
        }

        return shape;
      });

    const nextShapes = translateSeedContent(shapes);
    setShapes(nextShapes);
    setHistory((current) =>
      current.map((entry, index) =>
        index === historyIndex ? nextShapes : entry,
      ),
    );
    markBoardDirty();
    onLanguageChange(nextLanguage);
  };

  // Live gesture updates (drag/draw/typing). Keeps the canvas responsive
  // without flooding undo history or the autosave timer; the gesture's final
  // state arrives through commitShapes.
  const previewShapes = useCallback((nextShapes: BoardShape[]) => {
    setShapes(nextShapes);
  }, []);

  // Mirrors historyIndex but advances synchronously, so several commits in
  // one event (before React re-renders) each append after the previous one
  // instead of all branching from the same stale index.
  const historyIndexRef = useRef(historyIndex);
  historyIndexRef.current = historyIndex;

  const commitShapes = useCallback(
    (nextShapes: BoardShape[]) => {
      const baseIndex = historyIndexRef.current;
      const nextIndex = Math.min(baseIndex + 1, 79);
      historyIndexRef.current = nextIndex;
      setShapes(nextShapes);
      setHistory((current) => {
        const next = current.slice(0, baseIndex + 1);
        next.push(nextShapes);
        return next.slice(-80);
      });
      setHistoryIndex(nextIndex);
      markBoardDirty();
    },
    [markBoardDirty],
  );

  const handleUndo = () => {
    if (historyIndex === 0) return;
    const nextIndex = historyIndex - 1;
    setHistoryIndex(nextIndex);
    setShapes(history[nextIndex]);
    setSelectedId(undefined);
    markBoardDirty();
  };

  const handleRedo = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIndex = historyIndex + 1;
    setHistoryIndex(nextIndex);
    setShapes(history[nextIndex]);
    setSelectedId(undefined);
    markBoardDirty();
  };

  const updateViewport = ({
    scale: nextScale,
    position: nextPosition,
  }: {
    scale?: number;
    position?: Point;
  }) => {
    if (nextScale !== undefined) setScale(nextScale);
    if (nextPosition) setPosition(nextPosition);
    markBoardDirty();
  };

  const resetView = () => {
    setScale(1);
    setPosition({
      x: window.innerWidth / 2 - 60,
      y: window.innerHeight / 2 + 24,
    });
    markBoardDirty();
  };

  const handleBoardNameChange = (name: string) => {
    setBoardName(name);
    markBoardDirty();
  };

  const clearBoard = () => {
    commitShapes([]);
    setSelectedId(undefined);
  };

  const createNewBoard = (scope?: {
    workspaceId: string;
    projectId: string;
  }) => {
    const emptyShapes: BoardShape[] = [];
    const emptyBoardId = createBoardId();
    applyBoardId(emptyBoardId);
    setWorkspaceId(scope?.workspaceId || 'default');
    setProjectId(scope?.projectId || 'default');
    setShapes(emptyShapes);
    setHistory([emptyShapes]);
    setHistoryIndex(0);
    setSelectedId(undefined);
    setActiveTool('select');
    setBoardName(t.appTitle);
    setSaveStatus('');
    clearBoardConflict();
    resetView();
    markBoardDirty();
    return emptyBoardId;
  };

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
      const dataUrl = pngExporterRef.current?.();
      if (!dataUrl) {
        notify(t.exportPngEmpty, 'info');
        return;
      }
      downloadFile(dataUrl, `${sanitizeFileName(boardName)}.png`);
      notify(t.exported, 'success');
    } catch {
      // Images loaded from another origin without CORS headers taint the canvas.
      notify(t.exportPngFailed, 'error');
    }
  };

  const exportBoard = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeFileName(boardName)}.whiteboard.json`;
    link.click();
    URL.revokeObjectURL(url);
    setSaveStatus(t.exported);
    notify(t.exported, 'success');
  };

  const importBoard = (file: File) => {
    const reader = new FileReader();

    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as BoardSnapshot;
        if (
          parsed.version !== 1 ||
          !Array.isArray(parsed.shapes) ||
          !parsed.viewport?.position
        ) {
          setSaveStatus(t.importFailed);
          notify(t.importFailed, 'error');
          return;
        }
        const importedBoardId = parsed.boardId || createBoardId();
        restoreSnapshot({ ...parsed, boardId: importedBoardId });
        markBoardDirty();
        // Keep the URL on the imported board; otherwise a refresh would reopen
        // the board that was on screen before the import.
        if (window.location.pathname.startsWith('/boards/')) {
          void navigate({ to: '/boards/$boardId', params: { boardId: importedBoardId } });
        }
        setSaveStatus(t.imported);
        notify(t.imported, 'success');
      } catch {
        setSaveStatus(t.importFailed);
        notify(t.importFailed, 'error');
      }
    };

    reader.readAsText(file);
  };

  const handleImportInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      importBoard(file);
    }
    event.target.value = '';
  };

  const insertImageFromSource = (src: string, name: string) => {
    const image = new Image();

    image.onload = () => {
      const maxSize = 320;
      const ratio = Math.min(
        maxSize / image.naturalWidth,
        maxSize / image.naturalHeight,
        1,
      );
      const width = Math.max(80, image.naturalWidth * ratio);
      const height = Math.max(80, image.naturalHeight * ratio);
      const center = {
        x: (window.innerWidth / 2 - position.x) / scale,
        y: (window.innerHeight / 2 - position.y) / scale,
      };
      const id = `image-${Math.random().toString(36).slice(2, 9)}`;

      commitShapes([
        ...shapes,
        {
          id,
          type: 'image',
          x: center.x - width / 2,
          y: center.y - height / 2,
          width,
          height,
          src,
          name,
          opacity: 1,
        },
      ]);
      setSelectedId(id);
      setActiveTool('select');
    };

    image.src = src;
  };

  const insertArticleReference = (article: ArticleSummary) => {
    const width = ARTICLE_REFERENCE_WIDTH;
    const height = getArticleReferenceLayout({
      title: article.title,
      width,
    }).height;
    const center = {
      x: (window.innerWidth / 2 - position.x) / scale,
      y: (window.innerHeight / 2 - position.y) / scale,
    };
    const id = `article-${Math.random().toString(36).slice(2, 9)}`;

    commitShapes([
      ...shapes,
      {
        id,
        type: 'article',
        x: center.x - width / 2,
        y: center.y - height / 2,
        width,
        height,
        articleId: article.articleId,
        title: article.title,
        excerpt: article.excerpt,
      },
    ]);
    setSelectedId(id);
    setActiveTool('select');
  };

  const buildGeneratedBoardShapes = (
    articles: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>,
    name: string,
    layout: AgentLayout,
  ): BoardShape[] => {
    const cardWidth = ARTICLE_REFERENCE_WIDTH;
    const cardHeights = articles.map(
      (article) =>
        getArticleReferenceLayout({ title: article.title, width: cardWidth })
          .height,
    );
    const cardHeight = Math.max(ARTICLE_REFERENCE_MIN_HEIGHT, ...cardHeights);
    const gapX = layout === 'travel' ? 92 : 72;
    const gapY = layout === 'travel' ? 78 : 68;
    const columns =
      layout === 'travel'
        ? Math.min(4, Math.max(1, articles.length))
        : Math.min(3, Math.max(1, articles.length));
    const rows = Math.ceil(articles.length / columns);
    const totalWidth = columns * cardWidth + (columns - 1) * gapX;
    const startX = -totalWidth / 2;
    const startY =
      rows > 1 ? (-rows * (cardHeight + gapY)) / 2 : -cardHeight / 2;
    const articleShapes = articles.map(
      (article, index): Extract<BoardShape, { type: 'article' }> => {
        const column = index % columns;
        const row = Math.floor(index / columns);
        const yOffset = layout === 'travel' && row % 2 === 1 ? 26 : 0;
        return {
          id: `article-${article.articleId}`,
          type: 'article',
          x: startX + column * (cardWidth + gapX),
          y: startY + row * (cardHeight + gapY) + yOffset,
          width: cardWidth,
          height: cardHeights[index] ?? cardHeight,
          articleId: article.articleId,
          title: article.title,
          excerpt: article.excerpt,
        };
      },
    );
    const connectors = articleShapes
      .slice(0, -1)
      .map((shape, index): BoardShape => {
        const next = articleShapes[index + 1];
        return {
          id: `connector-generated-${index}`,
          type: 'connector',
          points: [
            shape.x + shape.width,
            shape.y + shape.height / 2,
            next.x,
            next.y + next.height / 2,
          ],
          stroke:
            layout === 'travel'
              ? '#0891b2'
              : layout === 'architecture'
                ? '#7c3aed'
                : '#0f766e',
          strokeWidth: 3,
          routing: layout === 'travel' ? 'curve' : 'straight',
          lineStyle: 'solid',
        };
      });

    return [
      {
        id: `generated-title-${Date.now()}`,
        type: 'text',
        x: startX,
        y: startY - 90,
        text: name,
        fill: '#0f172a',
        textColor: '#0f172a',
        fontFamily: DEFAULT_BOARD_STYLE.fontFamily,
        fontSize: 34,
      },
      ...connectors,
      ...articleShapes,
    ];
  };

  const generateBoardWithAI = () => {
    const prompt = aiBoardPrompt.trim();

    if (!apiEndpoint) {
      notify(t.noDatabase, 'error');
      return;
    }
    if (!prompt) {
      notify(t.promptRequired, 'warning');
      return;
    }

    notify(t.generatingBoard, 'loading');
    generateBoardMutation.mutate(
      { prompt, language, agentId: aiBoardAgentId, workspaceId, projectId },
      {
        onSuccess: (data) => {
          const generatedDiagram = data.board?.diagram;
          const generatedArticles = data.board?.articles ?? [];
          if (
            !hasGeneratedDiagramContent(generatedDiagram) &&
            !generatedArticles.length
          ) {
            notify(t.boardGenerateFailed, 'error');
            return;
          }

          const generatedName = data.board?.name?.trim() || t.appTitle;
          const generatedLayout =
            data.board?.agentLayout ||
            getAgentLayout(
              data.board?.agentId || data.board?.agent || aiBoardAgentId,
            );
          const nextBoardId = createBoardId();
          const nextShapes = hasGeneratedDiagramContent(generatedDiagram)
            ? buildGeneratedDiagramShapes(
                generatedDiagram,
                generatedName,
                generatedLayout,
              )
            : buildGeneratedBoardShapes(
                generatedArticles,
                generatedName,
                generatedLayout,
              );
          applyBoardId(nextBoardId);
          setWorkspaceId(workspaceId);
          setProjectId(projectId);
          setBoardName(generatedName);
          setShapes(nextShapes);
          setHistory([nextShapes]);
          setHistoryIndex(0);
          setSelectedId(undefined);
          setActiveTool('select');
          setScale(1);
          setPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 + 20 });
          setSaveStatus('');
          markBoardDirty();
          setAiBoardPrompt('');
          setAiBoardOpen(false);
          notify(t.boardGenerated, 'success');
          void navigate({ to: '/boards/$boardId', params: { boardId: nextBoardId } });
        },
        onError: (err) => {
          // Keep modal open and prompt intact so the user can retry
          notify(err instanceof Error ? err.message : t.boardGenerateFailed, 'error');
        },
      },
    );
  };

  const handleStyleChange = (nextStyle: BoardStyle) => {
    setStyle(nextStyle);

    if (!selectedShape) return;

    if (
      selectedShape.type === 'rectangle' ||
      selectedShape.type === 'ellipse'
    ) {
      commitShapes(
        shapes.map((shape) =>
          shape.id === selectedShape.id
            ? {
                ...shape,
                fill: nextStyle.fill,
                stroke: nextStyle.stroke,
                strokeWidth: nextStyle.strokeWidth,
                opacity: nextStyle.opacity,
                textColor: nextStyle.textColor,
                fontFamily: nextStyle.fontFamily,
                fontSize: nextStyle.fontSize,
              }
            : shape,
        ),
      );
    }

    if (selectedShape.type === 'pen' || selectedShape.type === 'connector') {
      commitShapes(
        shapes.map((shape) =>
          shape.id === selectedShape.id
            ? {
                ...shape,
                stroke: nextStyle.stroke,
                strokeWidth: nextStyle.strokeWidth,
                ...(shape.type === 'connector'
                  ? {
                      routing: nextStyle.connectorRouting,
                      lineStyle: nextStyle.lineStyle,
                      arrowHead: nextStyle.connectorArrowHead,
                    }
                  : {}),
              }
            : shape,
        ),
      );
    }

    if (selectedShape.type === 'sticky') {
      commitShapes(
        shapes.map((shape) =>
          shape.id === selectedShape.id
            ? {
                ...shape,
                fill: nextStyle.fill,
                textColor: nextStyle.textColor,
                fontFamily: nextStyle.fontFamily,
                fontSize: nextStyle.fontSize,
              }
            : shape,
        ),
      );
    }

    if (selectedShape.type === 'text') {
      commitShapes(
        shapes.map((shape) =>
          shape.id === selectedShape.id
            ? {
                ...shape,
                fill: nextStyle.stroke,
                textColor: nextStyle.textColor,
                fontFamily: nextStyle.fontFamily,
                fontSize: nextStyle.fontSize,
                textAlign: nextStyle.textAlign,
                verticalAlign: nextStyle.verticalAlign,
              }
            : shape,
        ),
      );
    }

    if (
      selectedShape.type === 'rectangle' ||
      selectedShape.type === 'ellipse' ||
      selectedShape.type === 'sticky'
    ) {
      commitShapes(
        shapes.map((shape) =>
          shape.id === selectedShape.id &&
          (shape.type === 'rectangle' ||
            shape.type === 'ellipse' ||
            shape.type === 'sticky')
            ? {
                ...shape,
                textAlign: nextStyle.textAlign,
                verticalAlign: nextStyle.verticalAlign,
              }
            : shape,
        ),
      );
    }

    if (selectedShape.type === 'image') {
      commitShapes(
        shapes.map((shape) =>
          shape.id === selectedShape.id
            ? {
                ...shape,
                opacity: nextStyle.opacity,
              }
            : shape,
        ),
      );
    }
  };

  const handleTextChange = (text: string) => {
    if (
      !selectedShape ||
      (selectedShape.type !== 'sticky' &&
        selectedShape.type !== 'text' &&
        selectedShape.type !== 'rectangle' &&
        selectedShape.type !== 'ellipse')
    )
      return;

    commitShapes(
      shapes.map((shape) =>
        shape.id === selectedShape.id &&
        (shape.type === 'sticky' ||
          shape.type === 'text' ||
          shape.type === 'rectangle' ||
          shape.type === 'ellipse')
          ? updateShapeTextAndAutoHeight(shape, text)
          : shape,
      ),
    );
  };

  const appContextValue = useMemo(
    () => ({
      authEnabled,
      apiEndpoint,
      language,
      t,
      workspaceId,
      projectId,
      activeTool,
      boardName,
      boardSaving,
      canRedo: historyIndex < history.length - 1,
      canUndo: historyIndex > 0,
      position,
      saveStatus,
      scale,
      selectedShape,
      shapes,
      snapshot,
      style,
      onOpenBoardById: openBoardByIdStable,
      onBoardNameChange: handleBoardNameChange,
      onBoardSave: () => saveBoard('manual'),
      onExport: exportBoard,
      onExportPng: exportBoardPng,
      onRegisterPngExporter: registerPngExporter,
      onArticleInsert: () => setArticleInsertOpen(true),
      onArticleOpen: (articleId: string) =>
        void navigate({ to: '/articles/$articleId', params: { articleId } }),
      onImageInsert: () => setImageInsertOpen(true),
      onImport: () => importInputRef.current?.click(),
      onAIGenerateBoard: () => setAiBoardOpen(true),
      onOpenAssets: () => void navigate({ to: '/assets' }),
      onOpenBilling: () => setBillingModalOpen(true),
      onOpenShare: () => setShareOpen(true),
      onOpenArticles: () => void navigate({ to: '/app', search: { section: 'articles' } }),
      onLanguageChange: handleLanguageChange,
      onNewBoard: createNewBoard,
      onRedo: handleRedo,
      onSelect: setSelectedId,
      onShapesChange: commitShapes,
      onShapesPreview: previewShapes,
      onStyleChange: handleStyleChange,
      onTextChange: handleTextChange,
      onToolChange: setActiveTool,
      onUndo: handleUndo,
      onViewportChange: updateViewport,
      resetView,
      clearBoard,
      onOpenBoard: (nextBoardId: string, nextSnapshot: BoardSnapshot, revision?: number) => {
        // Boards loaded from the server carry a revision; generated ones don't yet.
        boardSaveClient.setRevision(nextBoardId, revision);
        restoreSnapshot(nextSnapshot, nextBoardId);
      },
      onUsageLimitExceeded: handleUsageLimitExceeded,
      notify,
    }),
    [
      activeTool, apiEndpoint, authEnabled, boardName, boardSaving, clearBoard,
      commitShapes, createNewBoard, exportBoard, handleBoardNameChange,
      handleLanguageChange, handleRedo, handleStyleChange, handleTextChange,
      handleUndo, handleUsageLimitExceeded, history.length, historyIndex,
      language, navigate, notify, position, previewShapes, projectId, resetView,
      saveBoard, saveStatus, scale, selectedShape, shapes, snapshot, style, t,
      updateViewport, workspaceId,
    ],
  );

  return (
    <AppContext.Provider value={appContextValue}>
      <div className="relative h-screen w-screen overflow-hidden bg-transparent">
        <Input
          ref={importInputRef}
          className="hidden"
          type="file"
          accept=".json,.whiteboard.json,application/json"
          onChange={handleImportInputChange}
        />
        <Outlet />
      {imageInsertOpen ? (
        <ImageInsertModal
          authEnabled={authEnabled}
          apiEndpoint={apiEndpoint}
          t={t}
          onClose={() => setImageInsertOpen(false)}
          onInsert={insertImageFromSource}
          onUsageLimitExceeded={handleUsageLimitExceeded}
        />
      ) : null}
      {articleInsertOpen ? (
        <ArticleInsertModal
          authEnabled={authEnabled}
          apiEndpoint={apiEndpoint}
          currentBoardId={boardId}
          t={t}
          onClose={() => setArticleInsertOpen(false)}
          onInsert={insertArticleReference}
        />
      ) : null}
      {shareOpen ? (
        <ShareBoardModal
          apiEndpoint={apiEndpoint}
          boardId={boardId}
          workspaceId={workspaceId}
          articleCount={new Set(shapes.filter((shape) => shape.type === 'article').map((shape) => shape.articleId)).size}
          t={t}
          getToken={getActiveWorkspaceToken}
          ensureSaved={ensureBoardSaved}
          onClose={() => setShareOpen(false)}
        />
      ) : null}
      <BillingModal
        open={billingModalOpen}
        urgentMode={billingUrgentMode}
        apiEndpoint={apiEndpoint}
        billingStatus={billing.status}
        t={t}
        onClose={() => {
          setBillingModalOpen(false);
          setBillingUrgentMode(false);
        }}
        onRefresh={billing.refresh}
      />
      <Dialog.Root open={aiBoardOpen} onOpenChange={(open) => { if (!aiBoardGenerating) setAiBoardOpen(open); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] grid max-h-[min(840px,calc(100vh-40px))] w-[min(720px,calc(100vw-40px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-lg glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
            <div className="flex items-start justify-between gap-4 max-[680px]:flex-col">
              <div>
                <Dialog.Title className="m-0 text-xl font-black text-slate-950">
                  {t.aiGenerateBoardTitle}
                </Dialog.Title>
                <Dialog.Description className="m-0 text-sm text-slate-500">
                  {t.aiGenerateBoardSubtitle}
                </Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title={t.close}
                  aria-label={t.close}
                  disabled={aiBoardGenerating}
                >
                  <X size={16} />
                </Button>
              </Dialog.Close>
            </div>
            <Textarea
              value={aiBoardPrompt}
              autoFocus
              placeholder={t.aiBoardPromptPlaceholder}
              disabled={aiBoardGenerating}
              onChange={(event) => setAiBoardPrompt(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void generateBoardWithAI();
                }
              }}
            />
            <AgentSelect
              agents={availableAiBoardAgents}
              value={aiBoardAgentId}
              label={t.aiAgent}
              emptyLabel={t.noGenerationAgents}
              placeholder={t.selectAgentPlaceholder}
              disabled={aiBoardGenerating}
              onChange={setAiBoardAgentId}
            />
            <div className="flex items-center gap-2">
              <Dialog.Close asChild>
                <Button
                  type="button"
                  variant="outline"
                  disabled={aiBoardGenerating}
                >
                  {t.close}
                </Button>
              </Dialog.Close>
              <Button
                type="button"
                disabled={aiBoardGenerating || !aiBoardPrompt.trim()}
                onClick={() => void generateBoardWithAI()}
              >
                {aiBoardGenerating ? t.generatingBoard : t.generate}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
        <Toaster richColors position="bottom-right" />
      </div>
    </AppContext.Provider>
  );
}

function createBoardId() {
  if ('randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `board-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
