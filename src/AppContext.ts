import { createContext, useContext } from 'react';
import type { AgentSummary, BoardShape, BoardSnapshot, BoardStyle, Language, Point, Tool } from './types';
import type { Messages } from './i18n';
import type { ToastKind } from '@/lib/notifications';
import type { PngExportResult } from '@/features/board/pngExport';

export type AppContextValue = {
  // Auth & config
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;

  // Workspace scope
  workspaceId: string;
  projectId: string;

  // Board state
  activeTool: Tool;
  boardName: string;
  boardSaving: boolean;
  canRedo: boolean;
  canUndo: boolean;
  position: Point;
  saveStatus: string;
  scale: number;
  selectedIds: string[];
  /** The first selected shape. */
  selectedShape?: BoardShape;
  selectedShapes: BoardShape[];
  shapes: BoardShape[];
  snapshot: BoardSnapshot;
  style: BoardStyle;

  // Board actions
  /** Load the board named by the URL when it differs from the one in state. */
  onOpenBoardById: (boardId: string) => void;
  onBoardNameChange: (name: string) => void;
  onBoardSave: () => void | Promise<void>;
  onOpenShare: () => void;
  onExport: () => void;
  onExportPng: () => void;
  onRegisterPngExporter: (exporter: (() => PngExportResult) | null) => void;
  onArticleInsert: () => void;
  onArticleOpen: (articleId: string) => void;
  onImageInsert: () => void;
  /** Inserts all valid files in one undoable batch, centred on a board-coordinate point. */
  onInsertImageFiles: (files: File[], at: Point) => void;
  onImport: () => void;
  onAIGenerateBoard: () => void;
  onOpenAssets: () => void;
  onOpenBilling: () => void;
  onOpenArticles: () => void;
  onLanguageChange: (language: Language) => void;
  onNewBoard: (scope?: { workspaceId: string; projectId: string }) => string;
  onRedo: () => void;
  onSelect: (id?: string) => void;
  onSelectionChange: (ids: string[]) => void;
  onShapesChange: (shapes: BoardShape[]) => void;
  onShapesPreview: (shapes: BoardShape[]) => void;
  /** Applies the changed settings to the selection and makes them the default for new shapes. */
  onStyleChange: (patch: Partial<BoardStyle>) => void;
  onTextChange: (text: string) => void;
  onToolChange: (tool: Tool) => void;
  onUndo: () => void;
  onViewportChange: (viewport: { scale?: number; position?: Point }) => void;
  resetView: () => void;
  clearBoard: () => void;

  // Navigation helpers
  /** `revision` is the server revision the snapshot was loaded at, when it came from the server. */
  onOpenBoard: (boardId: string, snapshot: BoardSnapshot, revision?: number) => void;
  onUsageLimitExceeded: () => void;
  notify: (message: string, kind?: ToastKind) => void;
};

export const AppContext = createContext<AppContextValue | null>(null);

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppContext must be used within AppContext.Provider');
  return ctx;
}
