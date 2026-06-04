import { useAuth } from '@clerk/clerk-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { AgentLibrary } from '@/features/agents/components/AgentLibrary';
import { AgentSelect } from '@/features/agents/components/AgentSelect';
import { ArticleInsertModal } from './components/ArticleInsertModal';
import { ArticleLibrary } from '@/features/articles/components/ArticleLibrary';
import { PublicArticleView } from '@/features/articles/components/PublicArticleView';
import { AssetLibrary } from '@/features/assets/components/AssetLibrary';
import { AuthPanel } from './components/AuthPanel';
import { BillingModal } from './components/BillingModal';
import { BoardHome } from '@/features/home/components/BoardHome';
import { LandingPage } from './components/LandingPage';
import { authRoutePageClassName } from '@/features/home/components/homeStyles';
import { homeSectionPath } from '@/features/home/homeRoutes';
import { CanvasBoard } from '@/features/board/components/CanvasBoard';
import { updateShapeTextAndAutoHeight } from '@/features/board/textSizing';
import {
  ClerkSaveControls,
  ClerkUserMenu,
} from './components/ClerkSaveControls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Toaster } from '@/components/ui/sonner';
import { Textarea } from '@/components/ui/textarea';
import { ImageInsertModal } from '@/features/assets/components/ImageInsertModal';
import { Inspector } from './components/Inspector';
import { Toolbar } from './components/Toolbar';
import { Topbar } from './components/Topbar';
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
import type { GeneratedDiagram } from './diagramGeneration';
import { messages } from './i18n';
import type { Messages } from './i18n';
import { readAiErrorMessage } from '@/lib/apiErrors';
import { showToast, type ToastKind } from '@/lib/notifications';
import type {
  AgentLayout,
  AgentSummary,
  ArticleSummary,
  BoardShape,
  BoardSnapshot,
  BoardStyle,
  Language,
  Point,
  Tool,
} from './types';

const initialStyle: BoardStyle = {
  fill: '#e0f2fe',
  stroke: '#0284c7',
  strokeWidth: 3,
  opacity: 1,
  textColor: '#334155',
  fontFamily: 'Inter, ui-sans-serif, system-ui',
  fontSize: 26,
  connectorRouting: 'straight',
  lineStyle: 'solid',
  connectorArrowHead: 'end',
  textAlign: 'left',
  verticalAlign: 'top',
};

type AppProps = {
  authEnabled: boolean;
  language: Language;
  onLanguageChange: (language: Language) => void;
};

type GeneratedBoardResponse = {
  board?: {
    name?: string;
    agent?: string;
    agentId?: string;
    agentLayout?: AgentLayout;
    diagram?: GeneratedDiagram;
    articles?: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>;
  };
};

const AUTOSAVE_DELAY_MS = 1400;

type AuthRouteProps = {
  mode: 'sign-in' | 'sign-up';
  t: Messages;
};

function AuthRoute({ mode, t }: AuthRouteProps) {
  return (
    <main className={authRoutePageClassName}>
      <AuthPanel mode={mode} routed t={t} />
    </main>
  );
}

type HomeRouteProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;
  onLanguageChange: (language: Language) => void;
  onNewBoard: (scope?: { workspaceId: string; projectId: string }) => string;
  onImport: () => void;
  onOpenAssets: () => void;
  onOpenBilling: () => void;
  onOpenAgent: (
    agentId: string,
    scope: { workspaceId: string; projectId: string },
  ) => void;
  onOpenArticle: (articleId: string) => void;
  onOpenBoard: (boardId: string, snapshot: BoardSnapshot) => void;
  onUsageLimitExceeded: () => void;
};

type EditorRouteProps = {
  activeTool: Tool;
  authEnabled: boolean;
  boardName: string;
  boardSaving: boolean;
  canRedo: boolean;
  canUndo: boolean;
  apiEndpoint?: string;
  language: Language;
  position: Point;
  saveStatus: string;
  scale: number;
  selectedShape?: BoardShape;
  shapes: BoardShape[];
  snapshot: BoardSnapshot;
  style: BoardStyle;
  t: Messages;
  onBoardIdChange: (boardId: string) => void;
  onBoardNameChange: (name: string) => void;
  onBoardSave: () => void | Promise<void>;
  onExport: () => void;
  onArticleInsert: () => void;
  onArticleOpen: (articleId: string) => void;
  onImageInsert: () => void;
  onImport: () => void;
  onAIGenerateBoard: () => void;
  onOpenAssets: () => void;
  onOpenBilling: () => void;
  onOpenArticles: () => void;
  onLanguageChange: (language: Language) => void;
  onNewBoard: () => string;
  onRedo: () => void;
  onSelect: (id?: string) => void;
  onShapesChange: (shapes: BoardShape[]) => void;
  onStyleChange: (style: BoardStyle) => void;
  onTextChange: (text: string) => void;
  onToolChange: (tool: Tool) => void;
  onUndo: () => void;
  onViewportChange: (viewport: { scale?: number; position?: Point }) => void;
  resetView: () => void;
  clearBoard: () => void;
};

function HomeRoute({ onNewBoard, onOpenBoard, ...props }: HomeRouteProps) {
  const navigate = useNavigate();

  return (
    <BoardHome
      {...props}
      onNewBoard={(scope) =>
        navigate(`/boards/${encodeURIComponent(onNewBoard(scope))}`)
      }
      onOpenBoard={(boardId, snapshot) => {
        onOpenBoard(boardId, snapshot);
        navigate(`/boards/${encodeURIComponent(boardId)}`);
      }}
    />
  );
}

function EditorRoute({
  activeTool,
  authEnabled,
  boardName,
  boardSaving,
  canRedo,
  canUndo,
  apiEndpoint,
  language,
  position,
  saveStatus,
  scale,
  selectedShape,
  shapes,
  snapshot,
  style,
  t,
  onBoardIdChange,
  onBoardNameChange,
  onBoardSave,
  onExport,
  onArticleInsert,
  onArticleOpen,
  onAIGenerateBoard,
  onImageInsert,
  onImport,
  onOpenAssets,
  onOpenBilling,
  onOpenArticles,
  onLanguageChange,
  onNewBoard,
  onRedo,
  onSelect,
  onShapesChange,
  onStyleChange,
  onTextChange,
  onToolChange,
  onUndo,
  onViewportChange,
  resetView,
  clearBoard,
}: EditorRouteProps) {
  const navigate = useNavigate();
  const params = useParams();
  const routeBoardId = params.boardId;

  if (!routeBoardId) {
    return <Navigate to="/" replace />;
  }

  useEffect(() => {
    if (snapshot.boardId !== routeBoardId) {
      onBoardIdChange(routeBoardId);
    }
  }, [onBoardIdChange, routeBoardId, snapshot.boardId]);

  return (
    <>
      <Topbar
        zoom={scale}
        language={language}
        boardName={boardName}
        t={t}
        onZoomIn={() => onViewportChange({ scale: Math.min(3, scale * 1.15) })}
        onZoomOut={() =>
          onViewportChange({ scale: Math.max(0.2, scale / 1.15) })
        }
        onResetView={resetView}
        onUndo={onUndo}
        onRedo={onRedo}
        onNewBoard={() =>
          navigate(`/boards/${encodeURIComponent(onNewBoard())}`)
        }
        onOpenHome={() => navigate(homeSectionPath('boards'))}
        onBoardNameChange={onBoardNameChange}
        onLanguageChange={onLanguageChange}
        onExport={onExport}
        onImport={onImport}
        onAIGenerateBoard={onAIGenerateBoard}
        onOpenBilling={onOpenBilling}
        onOpenAssets={onOpenAssets}
        onOpenArticles={onOpenArticles}
        canUndo={canUndo}
        canRedo={canRedo}
        saveStatus={
          authEnabled && apiEndpoint
            ? saveStatus
            : saveStatus || t.authSetupRequired
        }
        authControls={
          authEnabled ? (
            <ClerkSaveControls t={t} busy={boardSaving} onSave={onBoardSave} />
          ) : null
        }
        userControls={authEnabled ? <ClerkUserMenu /> : null}
      />
      <Toolbar
        activeTool={activeTool}
        t={t}
        onToolChange={onToolChange}
        onImageInsert={onImageInsert}
        onArticleInsert={onArticleInsert}
      />
      <CanvasBoard
        activeTool={activeTool}
        shapes={shapes}
        selectedId={selectedShape?.id}
        style={style}
        t={t}
        onShapesChange={onShapesChange}
        onSelect={onSelect}
        scale={scale}
        position={position}
        onViewportChange={onViewportChange}
        onArticleOpen={onArticleOpen}
        onToolChange={onToolChange}
      />
      <Inspector
        selectedShape={selectedShape}
        style={style}
        t={t}
        shapeCount={shapes.length}
        onStyleChange={onStyleChange}
        onTextChange={onTextChange}
        onClear={clearBoard}
      />
      <div className="fixed bottom-4 left-5 z-40 flex items-center gap-3 rounded-lg border border-[color:var(--line)] bg-white/95 px-4 py-2 text-sm font-semibold text-slate-500 shadow-sm backdrop-blur-md">
        <span className="text-cyan-700">{t.tools[activeTool]}</span>
        <span>{Math.round(scale * 100)}%</span>
        <span>
          {shapes.length}
          {language === 'zh' ? t.objects : ` ${t.objects}`}
        </span>
      </div>
    </>
  );
}

type ArticleRouteProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;
  onNotify: (message: string, kind?: ToastKind) => void;
  onLanguageChange: (language: Language) => void;
  onUsageLimitExceeded: () => void;
};

function ArticleRoute(props: ArticleRouteProps) {
  const navigate = useNavigate();
  const params = useParams();

  return (
    <ArticleLibrary
      {...props}
      articleId={params.articleId}
      onBack={() => navigate(homeSectionPath('articles'))}
      onOpenArticle={(articleId) =>
        navigate(`/articles/${encodeURIComponent(articleId)}`)
      }
      onOpenBoard={(nextBoardId) =>
        navigate(`/boards/${encodeURIComponent(nextBoardId)}`)
      }
    />
  );
}

function PublicArticleRoute({
  apiEndpoint,
  t,
}: Pick<ArticleRouteProps, 'apiEndpoint' | 't'>) {
  const params = useParams();

  return (
    <PublicArticleView
      apiEndpoint={apiEndpoint}
      shareId={params.shareId}
      t={t}
    />
  );
}

type AgentRouteProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;
  onNotify: (message: string, kind?: ToastKind) => void;
  onLanguageChange: (language: Language) => void;
  onUsageLimitExceeded: () => void;
};

function AgentRoute(props: AgentRouteProps) {
  const navigate = useNavigate();
  const params = useParams();
  const [searchParams] = useSearchParams();

  return (
    <AgentLibrary
      {...props}
      agentId={params.agentId}
      initialWorkspaceId={searchParams.get('workspaceId') || 'default'}
      initialProjectId={searchParams.get('projectId') || 'default'}
      onBack={() => navigate(homeSectionPath('agents'))}
    />
  );
}

export function App({ authEnabled, language, onLanguageChange }: AppProps) {
  const navigate = useNavigate();
  const { getToken, isSignedIn, orgId } = useAuth();
  const importInputRef = useRef<HTMLInputElement>(null);
  const configuredApiEndpoint = import.meta.env.VITE_API_ENDPOINT as
    | string
    | undefined;
  const apiEndpoint = configuredApiEndpoint?.trim() || window.location.origin;
  const t = messages[language];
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
  const [style, setStyle] = useState<BoardStyle>(initialStyle);
  const [saveStatus, setSaveStatus] = useState('');
  const [boardSaving, setBoardSaving] = useState(false);
  const [boardChangeVersion, setBoardChangeVersion] = useState(0);
  const [imageInsertOpen, setImageInsertOpen] = useState(false);
  const [articleInsertOpen, setArticleInsertOpen] = useState(false);
  const [billingModalOpen, setBillingModalOpen] = useState(false);
  const [aiBoardOpen, setAiBoardOpen] = useState(false);
  const [aiBoardPrompt, setAiBoardPrompt] = useState('');
  const [aiBoardAgentId, setAiBoardAgentId] = useState('');
  const [aiBoardAgents, setAiBoardAgents] = useState<AgentSummary[]>([]);
  const [aiBoardGenerating, setAiBoardGenerating] = useState(false);
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState<Point>({
    x: window.innerWidth / 2 - 60,
    y: window.innerHeight / 2 + 24,
  });
  const boardChangeVersionRef = useRef(0);
  const lastSavedBoardVersionRef = useRef(0);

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
    setBillingModalOpen(true);
  }, []);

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
    if (!aiBoardOpen || !apiEndpoint || !isSignedIn) return undefined;

    const controller = new AbortController();
    const loadAgents = async () => {
      try {
        const token = await getActiveWorkspaceToken();
        const query = `workspaceId=${encodeURIComponent(workspaceId)}&projectId=${encodeURIComponent(projectId)}`;
        const response = await fetch(
          `${apiEndpoint.replace(/\/$/, '')}/agents?${query}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            signal: controller.signal,
          },
        );
        if (!response.ok) throw new Error('Failed to load agents');
        const data = (await response.json()) as { agents?: AgentSummary[] };
        setAiBoardAgents(data.agents ?? []);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError')
          return;
        setAiBoardAgents([]);
        notify(t.agentsLoadFailed, 'error');
      }
    };

    void loadAgents();
    return () => controller.abort();
  }, [
    aiBoardOpen,
    apiEndpoint,
    getActiveWorkspaceToken,
    isSignedIn,
    notify,
    projectId,
    t.agentsLoadFailed,
    workspaceId,
  ]);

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
    async (mode: 'manual' | 'auto' = 'manual') => {
      if (!authEnabled || !apiEndpoint || !isSignedIn) {
        setSaveStatus(authEnabled ? t.authSetupRequired : t.noDatabase);
        if (mode === 'manual')
          notify(authEnabled ? t.authSetupRequired : t.noDatabase, 'error');
        return;
      }

      const saveVersion = boardChangeVersionRef.current;
      setBoardSaving(true);
      setSaveStatus(mode === 'auto' ? t.autosaving : t.saving);

      try {
        const token = await getActiveWorkspaceToken();
        const response = await fetch(
          `${apiEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(snapshot.boardId)}`,
          {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              snapshot,
              workspaceId: snapshot.workspaceId,
              projectId: snapshot.projectId,
            }),
          },
        );

        if (!response.ok) throw new Error('Save failed');

        lastSavedBoardVersionRef.current = saveVersion;
        if (boardChangeVersionRef.current === saveVersion) {
          setSaveStatus(mode === 'auto' ? t.autosaved : t.saved);
        }
        if (mode === 'manual') notify(t.saved, 'success');
      } catch {
        setSaveStatus(t.saveFailed);
        notify(t.saveFailed, 'error');
      } finally {
        setBoardSaving(false);
      }
    },
    [
      apiEndpoint,
      authEnabled,
      getActiveWorkspaceToken,
      isSignedIn,
      notify,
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

  useEffect(() => {
    if (!authEnabled || !apiEndpoint || !isSignedIn) return undefined;
    if (boardChangeVersion <= lastSavedBoardVersionRef.current)
      return undefined;

    const timer = window.setTimeout(() => {
      void saveBoard('auto');
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [apiEndpoint, authEnabled, boardChangeVersion, isSignedIn, saveBoard]);

  const restoreSnapshot = (
    nextSnapshot: BoardSnapshot,
    nextBoardId = nextSnapshot.boardId || boardId,
  ) => {
    setBoardId(nextBoardId);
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
    markBoardSaved();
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

  const commitShapes = useCallback(
    (nextShapes: BoardShape[]) => {
      setShapes(nextShapes);
      setHistory((current) => {
        const next = current.slice(0, historyIndex + 1);
        next.push(nextShapes);
        return next.slice(-80);
      });
      setHistoryIndex((index) => Math.min(index + 1, 79));
      markBoardDirty();
    },
    [historyIndex, markBoardDirty],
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
    setBoardId(emptyBoardId);
    setWorkspaceId(scope?.workspaceId || 'default');
    setProjectId(scope?.projectId || 'default');
    setShapes(emptyShapes);
    setHistory([emptyShapes]);
    setHistoryIndex(0);
    setSelectedId(undefined);
    setActiveTool('select');
    setBoardName(t.appTitle);
    setSaveStatus('');
    resetView();
    markBoardDirty();
    return emptyBoardId;
  };

  const sanitizeFileName = (name: string) =>
    (name.trim() || t.appTitle)
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .slice(0, 80);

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
        restoreSnapshot({
          ...parsed,
          boardId: parsed.boardId || createBoardId(),
        });
        markBoardDirty();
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
        fontFamily: initialStyle.fontFamily,
        fontSize: 34,
      },
      ...connectors,
      ...articleShapes,
    ];
  };

  const generateBoardWithAI = async () => {
    const endpoint = apiEndpoint?.replace(/\/$/, '');
    const prompt = aiBoardPrompt.trim();

    if (!endpoint) {
      notify(t.noDatabase, 'error');
      return;
    }
    if (!prompt) {
      notify(t.promptRequired, 'warning');
      return;
    }


    setAiBoardGenerating(true);
    notify(t.generatingBoard, 'loading');
    try {
      const token = await getActiveWorkspaceToken();
      const response = await fetch(`${endpoint}/boards/generate-content`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt,
          language,
          agentId: aiBoardAgentId,
          workspaceId,
          projectId,
        }),
      });
      if (!response.ok) {
        const errMsg = await readAiErrorMessage(response, 'Failed to generate board', t, handleUsageLimitExceeded);
        throw new Error(errMsg);
      }

      const data = (await response.json()) as GeneratedBoardResponse;
      const generatedDiagram = data.board?.diagram;
      const generatedArticles = data.board?.articles ?? [];
      if (
        !hasGeneratedDiagramContent(generatedDiagram) &&
        !generatedArticles.length
      )
        throw new Error('Missing generated board');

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
      setBoardId(nextBoardId);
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
      navigate(`/boards/${encodeURIComponent(nextBoardId)}`);
    } catch (err) {
      notify(err instanceof Error ? err.message : t.boardGenerateFailed, 'error');
    } finally {
      setAiBoardGenerating(false);
    }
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

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-transparent">
      <Input
        ref={importInputRef}
        className="hidden"
        type="file"
        accept=".json,.whiteboard.json,application/json"
        onChange={handleImportInputChange}
      />
      <Routes>
        <Route path="/sign-in/*" element={<AuthRoute mode="sign-in" t={t} />} />
        <Route path="/sign-up/*" element={<AuthRoute mode="sign-up" t={t} />} />
        <Route
          path="/"
          element={
            <LandingPage
              authEnabled={authEnabled}
              isSignedIn={isSignedIn}
              language={language}
              t={t}
              onLanguageChange={handleLanguageChange}
            />
          }
        />
        <Route
          path="/app"
          element={
            <HomeRoute
              authEnabled={authEnabled}
              apiEndpoint={apiEndpoint}
              language={language}
              t={t}
              onLanguageChange={handleLanguageChange}
              onNewBoard={createNewBoard}
              onImport={() => importInputRef.current?.click()}
              onOpenAssets={() => navigate('/assets')}
              onOpenBilling={() => setBillingModalOpen(true)}
              onOpenAgent={(agentId, scope) =>
                navigate(
                  `/agents/${encodeURIComponent(agentId)}?workspaceId=${encodeURIComponent(scope.workspaceId)}&projectId=${encodeURIComponent(scope.projectId)}`,
                )
              }
              onOpenArticle={(articleId) =>
                navigate(`/articles/${encodeURIComponent(articleId)}`)
              }
              onOpenBoard={(nextBoardId, nextSnapshot) =>
                restoreSnapshot(nextSnapshot, nextBoardId)
              }
              onUsageLimitExceeded={handleUsageLimitExceeded}
            />
          }
        />
        <Route
          path="/public/articles/:shareId"
          element={<PublicArticleRoute apiEndpoint={apiEndpoint} t={t} />}
        />
        <Route
          path="/assets"
          element={
            <AssetLibrary
              authEnabled={authEnabled}
              apiEndpoint={apiEndpoint}
              language={language}
              t={t}
              onBack={() => navigate('/app')}
              onLanguageChange={handleLanguageChange}
              onUsageLimitExceeded={handleUsageLimitExceeded}
            />
          }
        />
        <Route
          path="/articles"
          element={<Navigate to={homeSectionPath('articles')} replace />}
        />
        <Route
          path="/articles/:articleId"
          element={
            <ArticleRoute
              authEnabled={authEnabled}
              apiEndpoint={apiEndpoint}
              language={language}
              onNotify={notify}
              t={t}
              onLanguageChange={handleLanguageChange}
              onUsageLimitExceeded={handleUsageLimitExceeded}
            />
          }
        />
        <Route
          path="/agents"
          element={<Navigate to={homeSectionPath('agents')} replace />}
        />
        <Route
          path="/agents/:agentId"
          element={
            <AgentRoute
              authEnabled={authEnabled}
              apiEndpoint={apiEndpoint}
              language={language}
              onNotify={notify}
              t={t}
              onLanguageChange={handleLanguageChange}
              onUsageLimitExceeded={handleUsageLimitExceeded}
            />
          }
        />
        <Route
          path="/boards/:boardId"
          element={
            <EditorRoute
              activeTool={activeTool}
              authEnabled={authEnabled}
              boardName={boardName}
              boardSaving={boardSaving}
              canRedo={historyIndex < history.length - 1}
              canUndo={historyIndex > 0}
              apiEndpoint={apiEndpoint}
              language={language}
              position={position}
              saveStatus={saveStatus}
              scale={scale}
              selectedShape={selectedShape}
              shapes={shapes}
              snapshot={snapshot}
              style={style}
              t={t}
              onBoardIdChange={setBoardId}
              onBoardNameChange={handleBoardNameChange}
              onBoardSave={() => saveBoard('manual')}
              onExport={exportBoard}
              onArticleInsert={() => setArticleInsertOpen(true)}
              onArticleOpen={(articleId) =>
                navigate(`/articles/${encodeURIComponent(articleId)}`)
              }
              onImageInsert={() => setImageInsertOpen(true)}
              onImport={() => importInputRef.current?.click()}
              onAIGenerateBoard={() => setAiBoardOpen(true)}
              onOpenBilling={() => setBillingModalOpen(true)}
              onOpenAssets={() => navigate('/assets')}
              onOpenArticles={() => navigate(homeSectionPath('articles'))}
              onLanguageChange={handleLanguageChange}
              onNewBoard={createNewBoard}
              onRedo={handleRedo}
              onSelect={setSelectedId}
              onShapesChange={commitShapes}
              onStyleChange={handleStyleChange}
              onTextChange={handleTextChange}
              onToolChange={setActiveTool}
              onUndo={handleUndo}
              onViewportChange={updateViewport}
              resetView={resetView}
              clearBoard={clearBoard}
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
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
      <BillingModal
        apiEndpoint={apiEndpoint}
        open={billingModalOpen}
        t={t}
        onClose={() => setBillingModalOpen(false)}
      />
      {aiBoardOpen ? (
        <div
          className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/35 p-5 backdrop-blur-sm"
          role="presentation"
          onMouseDown={() =>
            aiBoardGenerating ? undefined : setAiBoardOpen(false)
          }
        >
          <section
            className="grid max-h-[min(840px,calc(100vh-40px))] w-[min(720px,calc(100vw-40px))] gap-4 overflow-auto rounded-lg border border-[color:var(--line)] bg-white/95 p-5 shadow-sm backdrop-blur-md"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ai-board-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 max-[680px]:flex-col">
              <div>
                <h2
                  className="m-0 text-xl font-black text-slate-950"
                  id="ai-board-title"
                >
                  {t.aiGenerateBoardTitle}
                </h2>
                <p className="m-0 text-sm text-slate-500">
                  {t.aiGenerateBoardSubtitle}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                title={t.close}
                aria-label={t.close}
                disabled={aiBoardGenerating}
                onClick={() => setAiBoardOpen(false)}
              >
                X
              </Button>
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
              <Button
                type="button"
                variant="outline"
                disabled={aiBoardGenerating}
                onClick={() => setAiBoardOpen(false)}
              >
                {t.close}
              </Button>
              <Button
                type="button"
                disabled={aiBoardGenerating || !aiBoardPrompt.trim()}
                onClick={() => void generateBoardWithAI()}
              >
                {aiBoardGenerating ? t.generatingBoard : t.generate}
              </Button>
            </div>
          </section>
        </div>
      ) : null}
      <Toaster richColors position="bottom-right" />
    </div>
  );
}

function createBoardId() {
  if ('randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `board-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
