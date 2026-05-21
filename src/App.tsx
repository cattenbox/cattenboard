import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ArticleInsertModal } from './components/ArticleInsertModal';
import { ArticleLibrary } from './components/ArticleLibrary';
import { AssetLibrary } from './components/AssetLibrary';
import { BoardHome } from './components/BoardHome';
import { CanvasBoard } from './components/CanvasBoard';
import { ClerkSaveControls, ClerkUserMenu } from './components/ClerkSaveControls';
import { ImageInsertModal } from './components/ImageInsertModal';
import { Inspector } from './components/Inspector';
import { Toolbar } from './components/Toolbar';
import { Topbar } from './components/Topbar';
import { createSeedShapes } from './boardData';
import { getInitialLanguage, messages } from './i18n';
import type { Messages } from './i18n';
import type { ArticleSummary, BoardShape, BoardSnapshot, BoardStyle, Language, Point, Tool } from './types';

const initialStyle: BoardStyle = {
  fill: '#e0f2fe',
  stroke: '#0284c7',
  strokeWidth: 3,
  opacity: 1,
  fontSize: 26,
};

type AppProps = {
  authEnabled: boolean;
};

type HomeRouteProps = {
  authEnabled: boolean;
  databaseEndpoint?: string;
  language: Language;
  t: Messages;
  onLanguageChange: (language: Language) => void;
  onNewBoard: () => string;
  onImport: () => void;
  onOpenAssets: () => void;
  onOpenArticle: (articleId: string) => void;
  onOpenBoard: (boardId: string, snapshot: BoardSnapshot) => void;
};

type EditorRouteProps = {
  activeTool: Tool;
  authEnabled: boolean;
  boardName: string;
  canRedo: boolean;
  canUndo: boolean;
  databaseEndpoint?: string;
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
  onExport: () => void;
  onArticleInsert: () => void;
  onArticleOpen: (articleId: string) => void;
  onImageInsert: () => void;
  onImport: () => void;
  onOpenAssets: () => void;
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
      onNewBoard={() => navigate(`/boards/${encodeURIComponent(onNewBoard())}`)}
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
  canRedo,
  canUndo,
  databaseEndpoint,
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
  onExport,
  onArticleInsert,
  onArticleOpen,
  onImageInsert,
  onImport,
  onOpenAssets,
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
        onZoomOut={() => onViewportChange({ scale: Math.max(0.2, scale / 1.15) })}
        onResetView={resetView}
        onUndo={onUndo}
        onRedo={onRedo}
        onNewBoard={() => navigate(`/boards/${encodeURIComponent(onNewBoard())}`)}
        onOpenHome={() => navigate('/')}
        onBoardNameChange={onBoardNameChange}
        onLanguageChange={onLanguageChange}
        onExport={onExport}
        onImport={onImport}
        onOpenAssets={onOpenAssets}
        onOpenArticles={onOpenArticles}
        canUndo={canUndo}
        canRedo={canRedo}
        saveStatus={authEnabled && databaseEndpoint ? saveStatus : saveStatus || t.authSetupRequired}
        authControls={
          authEnabled ? (
            <ClerkSaveControls
              t={t}
              databaseEndpoint={databaseEndpoint}
              boardId={routeBoardId}
              snapshot={{ ...snapshot, boardId: routeBoardId }}
            />
          ) : null
        }
        userControls={authEnabled ? <ClerkUserMenu /> : null}
      />
      <Toolbar activeTool={activeTool} t={t} onToolChange={onToolChange} onImageInsert={onImageInsert} onArticleInsert={onArticleInsert} />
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
      <div className="statusbar">
        <span>{t.tools[activeTool]}</span>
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
  databaseEndpoint?: string;
  language: Language;
  t: Messages;
  onNotify: (message: string) => void;
  onLanguageChange: (language: Language) => void;
};

function ArticleRoute(props: ArticleRouteProps) {
  const navigate = useNavigate();
  const params = useParams();

  return (
    <ArticleLibrary
      {...props}
      articleId={params.articleId}
      onBack={() => navigate('/')}
      onOpenArticle={(articleId) => navigate(`/articles/${encodeURIComponent(articleId)}`)}
      onOpenBoard={(nextBoardId) => navigate(`/boards/${encodeURIComponent(nextBoardId)}`)}
    />
  );
}

export function App({ authEnabled }: AppProps) {
  const navigate = useNavigate();
  const importInputRef = useRef<HTMLInputElement>(null);
  const databaseEndpoint = import.meta.env.VITE_BOARD_DATABASE_ENDPOINT as string | undefined;
  const [language, setLanguage] = useState<Language>(() => getInitialLanguage());
  const t = messages[language];
  const initialShapes = useMemo(() => createSeedShapes(t), []);
  const [boardId, setBoardId] = useState(() => createBoardId());
  const [boardName, setBoardName] = useState<string>(() => t.appTitle);
  const [activeTool, setActiveTool] = useState<Tool>('select');
  const [shapes, setShapes] = useState<BoardShape[]>(initialShapes);
  const [history, setHistory] = useState<BoardShape[][]>([initialShapes]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();
  const [style, setStyle] = useState<BoardStyle>(initialStyle);
  const [saveStatus, setSaveStatus] = useState('');
  const [toastMessage, setToastMessage] = useState('');
  const [imageInsertOpen, setImageInsertOpen] = useState(false);
  const [articleInsertOpen, setArticleInsertOpen] = useState(false);
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState<Point>({ x: window.innerWidth / 2 - 60, y: window.innerHeight / 2 + 24 });

  const notify = useCallback((message: string) => {
    setToastMessage(message);
  }, []);

  useEffect(() => {
    if (!toastMessage) return undefined;

    const timer = window.setTimeout(() => setToastMessage(''), 2600);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const selectedShape = useMemo(() => shapes.find((shape) => shape.id === selectedId), [selectedId, shapes]);
  const snapshot = useMemo<BoardSnapshot>(
    () => ({
      version: 1,
      boardId,
      name: boardName.trim() || t.appTitle,
      savedAt: new Date().toISOString(),
      language,
      shapes,
      viewport: {
        scale,
        position,
      },
    }),
    [boardId, boardName, language, position, scale, shapes, t.appTitle],
  );

  const restoreSnapshot = (nextSnapshot: BoardSnapshot, nextBoardId = nextSnapshot.boardId || boardId) => {
    setBoardId(nextBoardId);
    setLanguage(nextSnapshot.language);
    setBoardName(nextSnapshot.name || messages[nextSnapshot.language].appTitle);
    setShapes(nextSnapshot.shapes);
    setHistory([nextSnapshot.shapes]);
    setHistoryIndex(0);
    setScale(nextSnapshot.viewport.scale);
    setPosition(nextSnapshot.viewport.position);
    setSelectedId(undefined);
    document.documentElement.lang = nextSnapshot.language === 'zh' ? 'zh-CN' : 'en';
  };

  const handleLanguageChange = (nextLanguage: Language) => {
    const currentMessages = messages[language];
    const nextMessages = messages[nextLanguage];
    const translateSeedContent = (items: BoardShape[]) =>
      items.map((shape) => {
        if (shape.id === 'sticky-1' && shape.type === 'sticky' && shape.text === currentMessages.seedSticky) {
          return { ...shape, text: nextMessages.seedSticky };
        }

        if (shape.id === 'text-1' && shape.type === 'text' && shape.text === currentMessages.seedText) {
          return { ...shape, text: nextMessages.seedText };
        }

        return shape;
      });

    const nextShapes = translateSeedContent(shapes);
    setShapes(nextShapes);
    setHistory((current) => current.map((entry, index) => (index === historyIndex ? nextShapes : entry)));
    setLanguage(nextLanguage);
    document.documentElement.lang = nextLanguage === 'zh' ? 'zh-CN' : 'en';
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
    },
    [historyIndex],
  );

  const handleUndo = () => {
    if (historyIndex === 0) return;
    const nextIndex = historyIndex - 1;
    setHistoryIndex(nextIndex);
    setShapes(history[nextIndex]);
    setSelectedId(undefined);
  };

  const handleRedo = () => {
    if (historyIndex >= history.length - 1) return;
    const nextIndex = historyIndex + 1;
    setHistoryIndex(nextIndex);
    setShapes(history[nextIndex]);
    setSelectedId(undefined);
  };

  const updateViewport = ({ scale: nextScale, position: nextPosition }: { scale?: number; position?: Point }) => {
    if (nextScale !== undefined) setScale(nextScale);
    if (nextPosition) setPosition(nextPosition);
  };

  const resetView = () => {
    setScale(1);
    setPosition({ x: window.innerWidth / 2 - 60, y: window.innerHeight / 2 + 24 });
  };

  const clearBoard = () => {
    commitShapes([]);
    setSelectedId(undefined);
  };

  const createNewBoard = () => {
    const emptyShapes: BoardShape[] = [];
    const emptyBoardId = createBoardId();
    setBoardId(emptyBoardId);
    setShapes(emptyShapes);
    setHistory([emptyShapes]);
    setHistoryIndex(0);
    setSelectedId(undefined);
    setActiveTool('select');
    setBoardName(t.appTitle);
    setSaveStatus('');
    resetView();
    return emptyBoardId;
  };

  const sanitizeFileName = (name: string) =>
    (name.trim() || t.appTitle)
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .slice(0, 80);

  const exportBoard = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeFileName(boardName)}.whiteboard.json`;
    link.click();
    URL.revokeObjectURL(url);
    setSaveStatus(t.exported);
  };

  const importBoard = (file: File) => {
    const reader = new FileReader();

    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as BoardSnapshot;
        if (parsed.version !== 1 || !Array.isArray(parsed.shapes) || !parsed.viewport?.position) {
          setSaveStatus(t.importFailed);
          return;
        }
        restoreSnapshot({ ...parsed, boardId: parsed.boardId || createBoardId() });
        setSaveStatus(t.imported);
      } catch {
        setSaveStatus(t.importFailed);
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
      const ratio = Math.min(maxSize / image.naturalWidth, maxSize / image.naturalHeight, 1);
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
    const width = 270;
    const height = 126;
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

  const handleStyleChange = (nextStyle: BoardStyle) => {
    setStyle(nextStyle);

    if (!selectedShape) return;

    if (selectedShape.type === 'rectangle' || selectedShape.type === 'ellipse') {
      commitShapes(
        shapes.map((shape) =>
          shape.id === selectedShape.id
            ? {
                ...shape,
                fill: nextStyle.fill,
                stroke: nextStyle.stroke,
                strokeWidth: nextStyle.strokeWidth,
                opacity: nextStyle.opacity,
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
                fontSize: nextStyle.fontSize,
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
    if (!selectedShape || (selectedShape.type !== 'sticky' && selectedShape.type !== 'text')) return;

    commitShapes(
      shapes.map((shape) =>
        shape.id === selectedShape.id && (shape.type === 'sticky' || shape.type === 'text')
          ? {
              ...shape,
              text,
            }
          : shape,
      ),
    );
  };

  return (
    <div className="app">
      <input ref={importInputRef} className="file-input" type="file" accept=".json,.whiteboard.json,application/json" onChange={handleImportInputChange} />
      <Routes>
        <Route
          path="/"
          element={
            <HomeRoute
              authEnabled={authEnabled}
              databaseEndpoint={databaseEndpoint}
              language={language}
              t={t}
              onLanguageChange={handleLanguageChange}
              onNewBoard={createNewBoard}
              onImport={() => importInputRef.current?.click()}
              onOpenAssets={() => navigate('/assets')}
              onOpenArticle={(articleId) => navigate(`/articles/${encodeURIComponent(articleId)}`)}
              onOpenBoard={(nextBoardId, nextSnapshot) => restoreSnapshot(nextSnapshot, nextBoardId)}
            />
          }
        />
        <Route
          path="/assets"
          element={
            <AssetLibrary
              authEnabled={authEnabled}
              databaseEndpoint={databaseEndpoint}
              language={language}
              t={t}
              onBack={() => navigate('/')}
              onLanguageChange={handleLanguageChange}
            />
          }
        />
        <Route path="/articles" element={<Navigate to="/" replace />} />
        <Route
          path="/articles/:articleId"
          element={
            <ArticleRoute
              authEnabled={authEnabled}
              databaseEndpoint={databaseEndpoint}
              language={language}
              onNotify={notify}
              t={t}
              onLanguageChange={handleLanguageChange}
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
              canRedo={historyIndex < history.length - 1}
              canUndo={historyIndex > 0}
              databaseEndpoint={databaseEndpoint}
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
              onBoardNameChange={setBoardName}
              onExport={exportBoard}
              onArticleInsert={() => setArticleInsertOpen(true)}
              onArticleOpen={(articleId) => navigate(`/articles/${encodeURIComponent(articleId)}`)}
              onImageInsert={() => setImageInsertOpen(true)}
              onImport={() => importInputRef.current?.click()}
              onOpenAssets={() => navigate('/assets')}
              onOpenArticles={() => navigate('/')}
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
          databaseEndpoint={databaseEndpoint}
          t={t}
          onClose={() => setImageInsertOpen(false)}
          onInsert={insertImageFromSource}
        />
      ) : null}
      {articleInsertOpen ? (
        <ArticleInsertModal
          authEnabled={authEnabled}
          databaseEndpoint={databaseEndpoint}
          currentBoardId={boardId}
          t={t}
          onClose={() => setArticleInsertOpen(false)}
          onInsert={insertArticleReference}
        />
      ) : null}
      {toastMessage ? (
        <div className="global-toast" role="status" aria-live="polite">
          {toastMessage}
        </div>
      ) : null}
    </div>
  );
}

function createBoardId() {
  if ('randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `board-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
