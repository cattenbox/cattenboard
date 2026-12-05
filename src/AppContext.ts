import type { JSONContent } from '@tiptap/core';
import { createContext, useContext } from 'react';
import type { BoardShape, BoardSnapshot, BoardStyle, Language, Point, Tool } from './types';
import type {
  ArticleDraftDiffEntry,
  BoardDraftDetail,
  BoardDraftSummary,
  BoardRole,
  CollaboratorPresence,
  CommentControlEvent,
  DraftConflictResolution,
  DraftThreeWayDiffResult,
  EffectiveMode,
  SeatMode,
  ShapeDiffItem,
} from './types/collaboration';
import type { BoardCollaborationStore, BunWebSocketProvider } from '@/features/collaboration';
import type {
  CollaborationConnectionStatus,
  FollowedCollaboratorInfo,
} from '@/components/collaboration';
import type { Messages } from './i18n';
import type { ToastKind } from '@/lib/notifications';
import type { PngExportResult } from '@/features/board/pngExport';
import type { AiJobPublicSummary } from '../shared/aiJobs';
import type { CapsuleJobItem } from '@/components/ai-jobs/AiJobProgressCapsule';
import type {
  AiJobSettledListener,
  EnqueueAiJobOptions,
} from '@/features/ai-jobs/useActiveBoardAiJobs';
import type { PendingImageInsertTarget } from '@/features/ai-jobs/aiJobClientHelpers';

export type AppContextValue = {
  // Auth & config
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;

  // Collaboration store & real-time room state
  collaborationStore: BoardCollaborationStore;
  collabProvider: BunWebSocketProvider | null;
  remoteSyncActive: boolean;
  collabReadOnly: boolean;
  collabCanComment: boolean;
  collabRole: BoardRole;
  collabSeatMode: SeatMode;
  collabEffectiveMode: EffectiveMode;
  collabStatus: CollaborationConnectionStatus;
  collabShowSyncedFlash: boolean;
  collabCanClaimSeat: boolean;
  collabClaimingSeat: boolean;
  collabSeatLimit: number | null;
  collabUserId: string | null;
  collabColor: string | null;
  collabDisplayName: string;
  collabRemotePresences: CollaboratorPresence[];
  collabOnlineCollaborators: CollaboratorPresence[];
  followingUserId: string | null;
  followedCollaborator: FollowedCollaboratorInfo | null;
  activeBoardOwnerId?: string;
  activeShareToken?: string;
  onToggleFollowCollaborator: (userId: string) => void;
  onStopFollowingCollaborator: () => void;
  onClaimEditSeat: () => void;
  onCursorWorldMove: (point: Point | null) => void;
  subscribeCommentEvent: (listener: (event: CommentControlEvent) => void) => () => void;

  // Phase 2: Human-AI Draft Review, Visual Diff & AI Preference
  activeDrafts: BoardDraftSummary[];
  activeDraftCount: number;
  draftReviewOpen: boolean;
  draftReviewMode: 'draft' | 'version';
  activeDraftDetail: BoardDraftDetail | null;
  versionDiffMeta: {
    versionId: string;
    label: string;
    revision: number;
    createdAt?: string;
  } | null;
  activeDiffResult: DraftThreeWayDiffResult | null;
  selectedDiffShapeIds: ReadonlySet<string>;
  selectedDiffArticleIds: ReadonlySet<string>;
  diffConflictResolutions: Readonly<Record<string, DraftConflictResolution>>;
  focusedDiffShapeId: string | null;
  draftActionBusy: boolean;
  canReviewDraft: boolean;
  activeArticleDiff: ArticleDraftDiffEntry | null;
  alwaysPreviewAiDraft: boolean;
  onToggleAlwaysPreviewAiDraft: () => void;
  onOpenDraftReview: (draftId?: string) => void;
  onExitDraftReview: () => void;
  onToggleDiffShapeIncluded: (shapeId: string) => void;
  onToggleAllDiffShapes: (selectAll: boolean) => void;
  onToggleDiffArticleIncluded: (articleId: string) => void;
  onResolveDiffConflict: (shapeId: string, resolution: DraftConflictResolution) => void;
  onFocusDiffShape: (item: ShapeDiffItem) => void;
  onOpenArticleDiff: (entry: ArticleDraftDiffEntry) => void;
  onCloseArticleDiff: () => void;
  onMergeActiveDraft: () => void | Promise<void>;
  onRequestChangesActiveDraft: (reviewNote: string) => void | Promise<void>;
  onDiscardActiveDraft: () => void | Promise<void>;
  onRestorePreviewedVersion: () => void | Promise<void>;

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
  /** Canonical Y.Doc shapes (never polluted by remoteDrags). */
  shapes: BoardShape[];
  /** Canvas display shapes (canonical shapes + local drag preview + remoteDrags). */
  renderedShapes: BoardShape[];
  snapshot: BoardSnapshot;
  style: BoardStyle;

  // Split-view article state & bridge (Capability 1)
  splitArticleId: string | null;
  splitPaneWidth: number;
  splitInitialDraft: { title: string; content: JSONContent } | null;
  splitPendingAppend: { id: string; blocks: JSONContent[] } | null;
  onSelectSplitArticle: (articleId: string) => void;
  onToggleSplitArticle: () => void;
  onCloseSplitArticle: () => void;
  onSplitPaneWidthChange: (width: number) => void;
  onConsumedSplitAppend: (id: string) => void;
  onSendSelectionToArticle: () => void;
  onSendArticleSelectionToCanvas: (blocks: JSONContent[], plainText: string) => void;
  onConvertArticleSelectionToDiagram: (plainText: string) => void;
  onSyncArticleMetaToBoard: (meta: { articleId: string; title: string; excerpt: string }) => void;

  // Presentation mode (Capability 3)
  presenting: boolean;
  presentationIndex: number;
  onStartPresentation: () => void;
  onExitPresentation: () => void;
  onPresentationIndexChange: (index: number) => void;

  // Context AI, Rich Media, Templates, MCP & History/Comments (Capabilities 2, 4, 5, 6, 7)
  commentsVisible: boolean;
  placingComment: boolean;
  parentBoardCrumb: { boardId: string; name: string } | null;
  onNavigateParentBoard: () => void;
  onToggleComments: () => void;
  onPlacingCommentChange: (placing: boolean) => void;
  onOpenCommandPalette: () => void;
  onOpenTemplates: () => void;
  onOpenApiTokens: () => void;
  onOpenVersionHistory: () => void;
  onAiClusterSelection: () => void;
  onAiSynthesizeArticleFromSelection: () => void;
  onExportMermaid: () => void;
  onImportPdfClick: () => void;
  onInsertPdfFiles: (files: File[], at: Point) => void;
  onInsertVideoFiles: (files: File[], at: Point) => void;
  onPasteSpecialText: (text: string, at: Point) => boolean;
  onOpenBookmark: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => void;
  onOpenVideo: (video: Extract<BoardShape, { type: 'video' }>) => void;
  onOpenSubBoard: (boardRef: Extract<BoardShape, { type: 'boardRef' }>) => void;
  onOpenPdfPage: (pdfPage: Extract<BoardShape, { type: 'pdfPage' }>) => void;
  onExtractPdfSticky: (pdfShape: Extract<BoardShape, { type: 'pdfPage' }>, customExcerpt?: string) => void;
  onConvertBookmarkToArticle: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => void;

  // Board actions
  /** Load the board named by the URL when it differs from the one in state. */
  onOpenBoardById: (boardId: string, scope?: { boardOwnerId?: string; shareToken?: string }) => void;
  onLeaveBoardRoute: () => void;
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
  onShapesPreviewPatches: (
    patches: ReadonlyArray<{ id: string; patch: Partial<BoardShape> }>,
    additions?: readonly BoardShape[],
  ) => void;
  onShapesCommitPatches: (
    patches: ReadonlyArray<{ id: string; patch: Partial<BoardShape> }>,
    options?: { additions?: readonly BoardShape[]; deleteIds?: readonly string[] },
  ) => void;
  /** Applies the changed settings to the selection and makes them the default for new shapes. */
  onStyleChange: (patch: Partial<BoardStyle>) => void;
  onTextChange: (text: string) => void;
  onToolChange: (tool: Tool) => void;
  onUndo: () => void;
  onViewportChange: (viewport: { scale?: number; position?: Point }) => void;
  resetView: () => void;
  clearBoard: () => void;

  // Durable AI Jobs (Trigger.dev v4 Realtime & Reload Recovery)
  aiJobCapsuleItems: CapsuleJobItem[];
  aiJobCancelingIds: ReadonlySet<string>;
  onEnqueueAiJob: (job: AiJobPublicSummary, options?: EnqueueAiJobOptions) => void;
  onCancelAiJob: (jobId: string) => void | Promise<void>;
  onDismissAiJob: (jobId: string) => void;
  onReviewAiJobDraft: (job: CapsuleJobItem) => void;
  onOpenAiJobResult: (job: CapsuleJobItem) => void;
  onUndoAiDirectResult: (job: CapsuleJobItem) => void;
  onRetryAiJob: (job: CapsuleJobItem) => void;
  subscribeAiJobSettled: (listener: AiJobSettledListener) => () => void;
  onRegisterPendingImageInsertTarget: (
    jobId: string,
    target: PendingImageInsertTarget,
  ) => void;
  registerArticleImageInserter: (
    articleId: string,
    inserter: (src: string, name: string) => void,
  ) => () => void;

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

export function useOptionalAppContext(): AppContextValue | null {
  return useContext(AppContext);
}
