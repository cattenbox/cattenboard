import type { Messages } from '@/i18n';
import type { BoardShape, BoardStyle, Point, Tool } from '@/types';

export type CanvasBoardProps = {
  activeTool: Tool;
  shapes: BoardShape[];
  selectedId?: string;
  style: BoardStyle;
  t: Messages;
  onShapesChange: (shapes: BoardShape[]) => void;
  /** Live gesture updates (drag/draw/typing) that should not create undo history. Falls back to onShapesChange when omitted. */
  onShapesPreview?: (shapes: BoardShape[]) => void;
  onSelect: (id?: string) => void;
  scale: number;
  position: Point;
  onViewportChange: (viewport: { scale?: number; position?: Point }) => void;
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
  onRegisterPngExporter?: (exporter: (() => string | null) | null) => void;
  /** Keep the current drawing tool after placing a shape instead of returning to select. */
  toolLocked?: boolean;
  onToolLockChange?: (locked: boolean) => void;
  /** "?" was pressed: show the keyboard shortcut reference. */
  onOpenShortcuts?: () => void;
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

export type EditableShape = Extract<BoardShape, { type: 'sticky' | 'text' | 'rectangle' | 'ellipse' }>;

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
