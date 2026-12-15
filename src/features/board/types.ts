import type { Messages } from '@/i18n';
import type { PngExportResult } from './pngExport';
import type { BoardShape, BoardStyle, Point, Tool } from '@/types';
import type { BoardCommand } from './canvasShortcuts';
import type { TextBearingShape } from './shapeKinds';

export type CanvasBoardProps = {
  activeTool: Tool;
  shapes: BoardShape[];
  /** Canonical Y.Doc shapes without remoteDrags/ephemeral preview, used as mutation base. Defaults to `shapes`. */
  canonicalShapes?: BoardShape[];
  /** Ids of the selected shapes, in the order they were picked. */
  selectedIds: string[];
  style: BoardStyle;
  t: Messages;
  onShapesChange: (shapes: BoardShape[]) => void;
  /** Live gesture updates (drag/draw/typing) that should not create undo history. Falls back to onShapesChange when omitted. */
  onShapesPreview?: (shapes: BoardShape[]) => void;
  /** Per-shape ephemeral drag/transform preview patches (preserves concurrent remote additions/edits). */
  onShapesPreviewPatches?: (
    patches: ReadonlyArray<{ id: string; patch: Partial<BoardShape> }>,
    additions?: readonly BoardShape[],
  ) => void;
  /** Per-shape atomic drag/transform commit patches (preserves concurrent remote additions/edits/deletions). */
  onShapesCommitPatches?: (
    patches: ReadonlyArray<{ id: string; patch: Partial<BoardShape> }>,
    options?: { additions?: readonly BoardShape[]; deleteIds?: readonly string[] },
  ) => void;
  onSelectionChange: (ids: string[]) => void;
  scale: number;
  position: Point;
  onViewportChange: (viewport: { scale?: number; position?: Point }) => void;
  resourceSummaries?: ReadonlyMap<string, import('../../../shared/resources').ResourceSummary>;
  onResourceOpen?: (ref: import('../../../shared/resources').ResourceReference) => void;
  onArticleOpen?: (articleId: string) => void;
  onToolChange?: (tool: Tool) => void;
  /** Public viewer mode: pan/zoom only; no selection, editing, drops or shortcuts. */
  readOnly?: boolean;
  /** Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z. History lives with the parent. */
  onUndo?: () => void;
  onRedo?: () => void;
  /**
   * Hands the parent a function that renders the board content to a PNG data
   * URL (null when the board is empty), and `null` again on unmount.
   */
  onRegisterPngExporter?: (exporter: (() => PngExportResult) | null) => void;
  /** Keep the current drawing tool after placing a shape instead of returning to select. */
  toolLocked?: boolean;
  onToolLockChange?: (locked: boolean) => void;
  /** "?" was pressed: show the keyboard shortcut reference. */
  onOpenShortcuts?: () => void;
  /**
   * Hands the parent a function that runs a board command (arrange, group,
   * lock, clipboard...) on the current selection, and `null` again on unmount.
   */
  onRegisterCommandRunner?: (run: ((command: BoardCommand) => void) | null) => void;
  /**
   * Image files were pasted or dropped together. `point` is where their batch
   * should be centred, in board coordinates. Selection/undo belong to the parent.
   */
  onInsertImageFiles?: (files: File[], point: Point) => void;
  onInsertPdfFiles?: (files: File[], point: Point) => void;
  onInsertVideoFiles?: (files: File[], point: Point) => void;
  /** Returns true when pasted plain text was consumed as a URL bookmark or Mermaid diagram. */
  onPasteSpecialText?: (text: string, point: Point) => boolean;
  onOpenBookmark?: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => void;
  onOpenVideo?: (video: Extract<BoardShape, { type: 'video' }>) => void;
  onOpenSubBoard?: (boardRef: Extract<BoardShape, { type: 'boardRef' }>) => void;
  onOpenPdfPage?: (pdfPage: Extract<BoardShape, { type: 'pdfPage' }>) => void;
  onActiveGestureChange?: (busy: boolean) => void;
  /** Emits pointer world coordinates for multiplayer cursor presence (`null` on pointer leave). */
  onCursorWorldMove?: (point: Point | null) => void;
  /** Register quick-create sticky at viewport center with immediate inline focus (Phone Dock). */
  onRegisterQuickSticky?: (runner: (() => void) | null) => void;
  /** Active bottom chrome height (px) on <1024px so Zoom Capsule clears the active bottom bar by 12px. */
  compactBottomOffsetPx?: number;
  /** When true (Draft / Version Diff review mode), unchanged shapes dim to 0.45 opacity. */
  diffDimActive?: boolean;
  /** Shape IDs actively highlighted in Diff review mode (kept at full opacity when `diffDimActive` is true). */
  diffHighlightedShapeIds?: ReadonlySet<string>;
};


export type MarkdownBlock = {
  text: string;
  fontSize: number;
  fontStyle: string;
  fill: string;
  indent: number;
  lineHeight: number;
  quote?: boolean;
  code?: boolean;
};

export type EditableShape = TextBearingShape;

export type TextEditorState = {
  shapeId: string;
  value: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  fontFamily: string;
  fontSize: number;
};

export type SnapPreview = {
  targetId: string;
  point: Point;
};

export type BoundedShape = Extract<BoardShape, { x: number; y: number; width: number; height: number }>;
export type ConnectorSegmentDragState = {
  connectorId: string;
  segmentIndex: number;
  points: Point[];
};
