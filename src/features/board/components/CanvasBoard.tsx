import { CONNECTOR_LABEL_NODE_NAME, getConnectorLabelCenter, getConnectorLabelEditorRect, getConnectorLabelEditorStyle, withConnectorLabel } from '../connectorLabel';
import { isSecondConnectorClick } from '../drawGesture';
import type { ClickSample } from '../drawGesture';
import { getConnectorSnap } from '../connectorAnchors';
import type { ConnectorSnap } from '../connectorAnchors';
import { createLinkedNode, getViewportToReveal } from '../linkedNode';
import type { LinkedNodeDirection } from '../linkedNode';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { Circle, Group, Layer, Line, Rect, Stage, Transformer } from 'react-konva';
import Konva from 'konva';
import {
  ArrowDownToLine,
  ArrowUpToLine,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Lock,
  LockOpen,
  Map as MapIcon,
  Maximize2,
  MousePointer2,
  RotateCcw,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Textarea } from '@/components/ui/textarea';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { BoardShape, Point, Tool } from '@/types';
import { GRID_SIZE, MAX_SCALE, createId, getFitViewport, getConnectorEndpointsForShapes, getPointer, getRenderedBounds, getShapeBounds, hasPosition, hasBounds, movePositionedShapeInShapes, translateConnectorPoints, getConnectorPointsForShapes, getShapeCenter, resolveConnectorStoredPoints } from '../canvasGeometry';
import type { ConnectorShape } from '../canvasGeometry';
import type { CanvasBoardProps, EditableShape, SnapPreview, TextEditorState, BoundedShape } from '../types';
import { updateShapeTextAndAutoHeight, estimateMarkdownTextHeight } from '../textSizing';
import { ShapeNode } from './ShapeNode';
import type { ShapeNodeCallbacks } from './ShapeNode';
import { translateBounds, unionBounds } from '../alignmentSnap';
import { DragAlignment } from '../dragAlignment';
import type { AlignmentGuide, Bounds } from '../alignmentSnap';
import { TOOL_LOCK_SHORTCUT, commandForKey, isViewCommand, toolForKey } from '../canvasShortcuts';
import type { BoardCommand, ViewCommand } from '../canvasShortcuts';
import { alignShapes, distributeShapes } from '../alignDistribute';
import type { AlignMode, ArrangeUnit } from '../alignDistribute';
import { expandIdsToGroups, groupShapes, hasGroupedShape, ungroupShapes } from '../groups';
import { reorderShapes } from '../zOrder';
import { enforceFrameStackingOrder, expandIdsWithFrameChildren, frameSelection, rebindShapesToContainingFrames } from '../frames';
import { isBoxShape, isBoxTool, isTextBearingShape } from '../shapeKinds';
import { simplifyPoints } from '../simplifyPoints';
import { CanvasContextMenu } from './CanvasContextMenu';
import { boxFromDrag, isClickSizedDrag, snapPointToAngle } from '../drawGesture';
import { ZOOM_STEP, getPinchViewport, zoomAroundPoint } from '../viewportMath';
import type { PinchStart, Viewport } from '../viewportMath';
import { cloneShapes, collectShapesForCopy, insertCopiesBehind } from '../shapeClipboard';
import { idsInMarquee, mergeSelection, rectFromPoints, translateShapes } from '../selectionGeometry';
import type { Rect as MarqueeRect } from '../selectionGeometry';
import { filterVisibleShapes, getBoardShapeRects, screenToWorldRect } from '../boardVisibility';
import type { BoardShapeRectCache } from '../boardVisibility';
import { CanvasMinimap } from './CanvasMinimap';
import { loadBoardImage } from '../imageLoader';
import { ImageTextureLruCache } from '../imageTextureCache';
import {
  PNG_EXPORT_MAX_SIDE,
  computeClampedPngExportPixelRatio,
  isCanvasTaintedError,
} from '../pngExport';
import type { PngExportResult } from '../pngExport';
import {
  TOUCH_LONG_PRESS_MS,
  computeInlineTextareaStyle,
  computeKeyboardAvoidanceDeltaY,
  isTouchDoubleTap,
  shouldCancelLongPress,
  type TouchTapSample,
} from '../touchGestures';

// Konva lets the middle button drag shapes by default; here it pans the canvas.
Konva.dragButtons = [0];

const ALIGN_MODES: Partial<Record<BoardCommand, AlignMode>> = {
  alignLeft: 'left',
  alignCenterX: 'centerX',
  alignRight: 'right',
  alignTop: 'top',
  alignCenterY: 'centerY',
  alignBottom: 'bottom',
};

/** Fixed accent for canvas selection handles — intentionally distinct from user
 *  content and the theme accent so handles never blend into drawn shapes. */
const CANVAS_HANDLE_ACCENT = '#0891b2';
const CANVAS_HANDLE_FILL = '#ffffff';
const ALIGNMENT_GUIDE_COLOR = '#f43f5e';
const PASTE_OFFSET = 24;
/** Written to the system clipboard on copy, so a later paste can tell "our shapes" from text copied elsewhere. */
const CLIPBOARD_MARKER = 'cattenbox:shapes';
/** Freehand points closer than this (screen px) to the line through their neighbours are dropped on release. */
const PEN_SIMPLIFY_TOLERANCE = 0.6;
/** The eraser samples the pointer path at least this often (screen px), so fast strokes do not skip shapes. */
const ERASER_SAMPLE_DISTANCE = 6;
const NO_IDS: ReadonlySet<string> = new Set();
/** Angles the rotate handle is drawn to: the right angles normally, every 15° with Shift. */
const ROTATION_SNAPS = [0, 90, 180, 270];
const ROTATION_SNAPS_SHIFT = Array.from({ length: 24 }, (_, index) => index * 15);

/** Degrees in [0, 360) to one decimal; whole turns and near-zero become 0. */
function normalizeRotation(degrees: number): number {
  const rounded = Math.round((((degrees % 360) + 360) % 360) * 10) / 10;
  return rounded === 360 ? 0 : rounded;
}
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set(['range', 'color', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file']);
const SPACE_ACTIVATED_SELECTOR = 'button, a[href], summary, [role="button"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"]';
/** Screen pixels the pointer must travel before a press on the canvas becomes a marquee. */
const MARQUEE_MIN_DRAG = 4;
/** Two plain clicks on empty canvas this close in time (ms) and space (screen px) add a text. */
const CANVAS_DOUBLE_CLICK_MS = 400;
const CANVAS_DOUBLE_CLICK_DISTANCE = 6;
/** A rectangle or ellipse "drawn" with a click gets this size instead of a 1px speck. */
const DEFAULT_SHAPE_SIZE = { width: 220, height: 132 };
const DEFAULT_FRAME_SIZE = { width: 480, height: 320 };
const PNG_EXPORT_PADDING = 32;
const CULLING_MIN_SHAPES = 80;
const CULLING_OVERSCAN_PX = 200;
const LOCKED_OUTLINE_COLOR = '#6b7280';

// Shared by every board in this tab, so shapes can be copied from one board
// and pasted into another.
const shapeClipboard: { shapes: BoardShape[]; pasteCount: number } = { shapes: [], pasteCount: 0 };

export const textEditorTextareaClassName =
  'fixed z-[20] resize-none rounded-none border-0 bg-transparent p-0 text-slate-700 shadow-none outline-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent';

export function shouldRenderEditableShapeText(shapeId: string, editor: Pick<TextEditorState, 'shapeId'> | null) {
  return editor?.shapeId !== shapeId;
}

export function shouldShowTransformerForShape(shapeId: string | undefined, shapeType: BoardShape['type'] | undefined, editor: Pick<TextEditorState, 'shapeId'> | null) {
  return Boolean(shapeId && shapeType && shapeType !== 'connector' && editor?.shapeId !== shapeId);
}

export function getTextEditorTextareaStyle(textEditor: Pick<TextEditorState, 'x' | 'y' | 'width' | 'height' | 'color' | 'fontFamily' | 'fontSize'>, scale: number): CSSProperties {
  return computeInlineTextareaStyle(textEditor, scale);
}

export function getTextEditorSelectionEnd(value: string) {
  return value.length;
}

// Zoom factor per wheel event, clamped so a single notch stays controllable
// while small trackpad pinch deltas remain continuous.
export function getWheelZoomFactor(deltaY: number) {
  return Math.min(1.25, Math.max(0.8, Math.exp(-deltaY * 0.01)));
}

export function CanvasBoard({
  activeTool: activeToolProp,
  shapes,
  canonicalShapes,
  selectedIds,
  style,
  t,
  onShapesChange,
  onShapesPreview,
  onShapesPreviewPatches,
  onShapesCommitPatches,
  onSelectionChange,
  scale,
  position,
  onViewportChange,
  resourceSummaries,
  onResourceOpen,
  onArticleOpen,
  onToolChange,
  readOnly = false,
  onUndo,
  onRedo,
  onRegisterPngExporter,
  toolLocked = false,
  onToolLockChange,
  onOpenShortcuts,
  onRegisterCommandRunner,
  onInsertImageFiles,
  onInsertPdfFiles,
  onInsertVideoFiles,
  onPasteSpecialText,
  onOpenBookmark,
  onOpenVideo,
  onOpenSubBoard,
  onOpenPdfPage,
  onActiveGestureChange,
  onCursorWorldMove,
  onRegisterQuickSticky,
  compactBottomOffsetPx = 56,
  diffDimActive = false,
  diffHighlightedShapeIds,
}: CanvasBoardProps) {
  const viewport = useWorkspaceViewport();
  const isTouch = viewport.isTouch;
  const isTouchRef = useRef(isTouch);
  isTouchRef.current = isTouch;
  const isCompactWorkspace = viewport.isCompactWorkspace;
  const canvasInstructionsId = useId();
  const activeTool: Tool = readOnly ? 'hand' : activeToolProp;
  const canvasRegionRef = useRef<HTMLElement>(null);
  const stageRef = useRef<Konva.Stage>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const contentLayerRef = useRef<Konva.Layer>(null);
  const overlayGroupRef = useRef<Konva.Group>(null);
  const shapeRefs = useRef<Record<string, Konva.Node | null>>({});
  const shapeRectCacheRef = useRef<BoardShapeRectCache>(new WeakMap());
  const textureCacheRef = useRef<ImageTextureLruCache<HTMLImageElement>>(new ImageTextureLruCache(48));
  const [loadedImages, setLoadedImages] = useState<Record<string, HTMLImageElement>>({});
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);
  const [renderAllForExport, setRenderAllForExport] = useState(false);
  const [minimapOpen, setMinimapOpen] = useState(() => !viewport.isCompactWorkspace);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [touchContextMenu, setTouchContextMenu] = useState<{
    x: number;
    y: number;
    worldPoint: Point;
    shapeId?: string;
  } | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [shiftHeld, setShiftHeld] = useState(false);
  const [snapPreview, setSnapPreview] = useState<SnapPreview | null>(null);
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null);
  const [hoveredId, setHoveredId] = useState<string | undefined>(undefined);
  // Shapes the eraser has passed over in the current stroke; removed on release.
  const [erasingIds, setErasingIds] = useState<ReadonlySet<string>>(NO_IDS);
  const eraseRef = useRef<{ ids: Set<string>; last: Point | null } | null>(null);
  // A press on empty canvas: becomes a marquee once the pointer moves far enough.
  // Shape bounds are measured once when the drag starts; `appliedKey` is the
  // selection last pushed, so it is only updated when the hit set changes.
  const marqueeRef = useRef<{
    start: Point;
    current: Point;
    /** Where the press happened on screen. */
    screen: Point;
    baseIds: string[];
    active: boolean;
    rects: Array<{ id: string; rect: MarqueeRect }>;
    appliedKey: string;
  } | null>(null);
  // The last plain click on empty canvas. Konva's own dblclick also fires for
  // a click that follows the end of a drag elsewhere, so this is tracked here.
  const lastConnectorClickRef = useRef<ClickSample | null>(null);
  const lastCanvasClickRef = useRef<{ time: number; screen: Point } | null>(null);
  const marqueeRafRef = useRef<number | null>(null);
  // Every shape drag owns one session, even when snapping is bypassed.
  // Touch handlers use its presence to avoid starting a second gesture.
  const dragAlignmentRef = useRef<DragAlignment | null>(null);
  // Set while several selected shapes are dragged together.
  // The transformer drags every attached node along with the one under the
  // pointer, so each selected shape reports its own drag events; only the
  // leader's are acted on.
  const groupDragRef = useRef<{
    draggedId: string;
    ids: Set<string>;
    previewIds: Set<string>;
    origin: BoardShape[];
    start: Point;
    /** Where every selected node sat when the drag began. */
    nodeOrigins: Map<string, Point>;
    /** The selection's combined bounds when the drag started. */
    bounds?: Bounds;
    /** How far the selection has moved, alignment snapping included. */
    delta: Point;
    finished: boolean;
  } | null>(null);
  // True while an Alt-drag has left copies behind that are not committed yet.
  const duplicatedDragRef = useRef(false);
  const duplicatedDragCopiesRef = useRef<BoardShape[]>([]);
  const alignmentGuidesKeyRef = useRef('');
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const [stageSize, setStageSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const textEditorElementRef = useRef<HTMLTextAreaElement | null>(null);
  const originalTextRef = useRef<string | null>(null);
  const originalHeightRef = useRef<number | null>(null);
  const pendingImagesRef = useRef<Set<string>>(new Set());
  const lastTouchTapRef = useRef<TouchTapSample | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressStartRef = useRef<{ screen: Point; world: Point; shapeId?: string } | null>(null);
  const touchEmptyPanRef = useRef<{ startScreen: Point; moved: boolean; lockedShapeId?: string } | null>(null);

  // Gesture state lives in refs: drafts and per-frame previews must not depend
  // on React render timing.
  const draftIdRef = useRef<string | null>(null);
  const draftStartRef = useRef<Point | null>(null);
  const selectPlaceholderRef = useRef(false);
  // The line tool draws connectors that do not attach to shapes.
  const draftFreeRef = useRef(false);
  const penDraftPointsRef = useRef<number[] | null>(null);
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  const canonicalShapesRef = useRef(canonicalShapes ?? shapes);
  canonicalShapesRef.current = canonicalShapes ?? shapes;
  const previewShapesRef = useRef<BoardShape[] | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const pendingPreviewApplyRef = useRef<(() => void) | null>(null);
  const pendingViewportRef = useRef<{ scale: number; position: Point } | null>(null);
  const viewportRafRef = useRef<number | null>(null);
  const touchPointsRef = useRef(new Map<number, Point>());
  const pinchRef = useRef<PinchStart | null>(null);

  const propsRef = useRef({
    onShapesChange,
    onShapesPreview,
    onShapesPreviewPatches,
    onShapesCommitPatches,
    onSelectionChange,
    onToolChange,
    onResourceOpen,
    onArticleOpen,
    onViewportChange,
    onUndo,
    onRedo,
    toolLocked,
    onToolLockChange,
    onOpenShortcuts,
    onInsertImageFiles,
    onInsertPdfFiles,
    onInsertVideoFiles,
    onPasteSpecialText,
    onOpenBookmark,
    onOpenVideo,
    onOpenSubBoard,
    onOpenPdfPage,
    onActiveGestureChange,
  });
  propsRef.current = {
    onShapesChange,
    onShapesPreview,
    onShapesPreviewPatches,
    onShapesCommitPatches,
    onSelectionChange,
    onToolChange,
    onResourceOpen,
    onArticleOpen,
    onViewportChange,
    onUndo,
    onRedo,
    toolLocked,
    onToolLockChange,
    onOpenShortcuts,
    onInsertImageFiles,
    onInsertPdfFiles,
    onInsertVideoFiles,
    onPasteSpecialText,
    onOpenBookmark,
    onOpenVideo,
    onOpenSubBoard,
    onOpenPdfPage,
    onActiveGestureChange,
  };
  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  // The selection lives with the parent so panels outside the canvas can act on it.
  const effectiveSelectedIds = selectedIds;
  const effectiveSelectedIdsRef = useRef(effectiveSelectedIds);
  effectiveSelectedIdsRef.current = effectiveSelectedIds;
  // Single-shape affordances (connector handles) only show for a lone selection.
  const selectedId = selectedIds.length === 1 ? selectedIds[0] : undefined;
  const lockedIds = useMemo(() => new Set(shapes.filter((shape) => shape.locked).map((shape) => shape.id)), [shapes]);
  const shapeById = useMemo(() => new Map(shapes.map((shape) => [shape.id, shape])), [shapes]);
  const lockedIdsRef = useRef(lockedIds);
  lockedIdsRef.current = lockedIds;

  // Back to the select tool after placing something, unless the tool is locked.
  const finishTool = () => {
    if (!toolLocked) onToolChange?.('select');
  };

  // During a gesture the canonical shapes prop can lag one frame behind the last
  // local preview, so event handlers always read through here (NEVER reading remoteDrags!).
  const latestShapes = useCallback(() => previewShapesRef.current ?? canonicalShapesRef.current, []);

  // Immediately cancel any active inline text editor if permissions flip to read-only.
  useEffect(() => {
    if (!readOnly) return;
    dragAlignmentRef.current = null;
    previewShapesRef.current = null;
    originalTextRef.current = null;
    originalHeightRef.current = null;
    setTextEditor(null);
  }, [readOnly]);

  // Every selection made on the canvas goes through here: picking one member
  // of a group picks the whole group.
  const setSelection = useCallback((ids: string[]) => {
    onSelectionChange(expandIdsToGroups(latestShapes(), ids));
  }, [latestShapes, onSelectionChange]);
  const selectSingle = useCallback((id?: string) => setSelection(id ? [id] : []), [setSelection]);
  const onSelect = selectSingle;

  const cancelScheduledPreview = useCallback(() => {
    if (previewRafRef.current !== null) {
      cancelAnimationFrame(previewRafRef.current);
      previewRafRef.current = null;
    }
    pendingPreviewApplyRef.current = null;
  }, []);

  const flushScheduledPreview = useCallback(() => {
    const apply = pendingPreviewApplyRef.current;
    cancelScheduledPreview();
    apply?.();
  }, [cancelScheduledPreview]);

  // Coalesces high-frequency pointer events into one state update per frame.
  const schedulePreview = useCallback((apply: () => void) => {
    pendingPreviewApplyRef.current = apply;
    if (previewRafRef.current === null) {
      previewRafRef.current = requestAnimationFrame(() => {
        previewRafRef.current = null;
        const pendingApply = pendingPreviewApplyRef.current;
        pendingPreviewApplyRef.current = null;
        pendingApply?.();
      });
    }
  }, []);

  // Preview updates shape state without pushing undo history; commit records
  // a single history entry at the end of a gesture.
  const previewShapes = useCallback((nextShapes: BoardShape[]) => {
    previewShapesRef.current = nextShapes;
    const { onShapesPreview: preview, onShapesChange: change } = propsRef.current;
    (preview ?? change)(nextShapes);
  }, []);

  const previewShapePatches = useCallback(
    (
      patches: ReadonlyArray<{ id: string; patch: Partial<BoardShape> }>,
      additions: readonly BoardShape[] = [],
    ) => {
      const { onShapesPreviewPatches: patchPreview } = propsRef.current;
      if (patchPreview) {
        patchPreview(patches, additions);
        return;
      }
      const patchById = new Map(patches.map((entry) => [entry.id, entry.patch]));
      const next = canonicalShapesRef.current.map((shape) => {
        const patch = patchById.get(shape.id);
        return patch ? ({ ...shape, ...patch } as BoardShape) : shape;
      });
      if (additions.length > 0) {
        const existing = new Set(next.map((s) => s.id));
        for (const item of additions) {
          if (!existing.has(item.id)) next.push(item);
        }
      }
      previewShapes(next);
    },
    [previewShapes],
  );

  const commitShapes = useCallback((nextShapes: BoardShape[]) => {
    cancelScheduledPreview();
    previewShapesRef.current = null;
    propsRef.current.onShapesChange(nextShapes);
  }, [cancelScheduledPreview]);

  const commitShapePatches = useCallback(
    (
      patches: ReadonlyArray<{ id: string; patch: Partial<BoardShape> }>,
      options?: { additions?: readonly BoardShape[]; deleteIds?: readonly string[] },
    ) => {
      cancelScheduledPreview();
      previewShapesRef.current = null;
      const { onShapesCommitPatches: patchCommit, onShapesChange: change } = propsRef.current;
      if (patchCommit) {
        patchCommit(patches, options);
        return;
      }
      const deleteSet = new Set(options?.deleteIds ?? []);
      const patchById = new Map(patches.map((entry) => [entry.id, entry.patch]));
      const next = canonicalShapesRef.current
        .filter((shape) => !deleteSet.has(shape.id))
        .map((shape) => {
          const patch = patchById.get(shape.id);
          return patch ? ({ ...shape, ...patch } as BoardShape) : shape;
        });
      if (options?.additions?.length) {
        const existing = new Set(next.map((s) => s.id));
        for (const item of options.additions) {
          if (!existing.has(item.id)) next.push(item);
        }
      }
      change(next);
    },
    [cancelScheduledPreview],
  );

  const applyShapePatch = (shapesList: BoardShape[], id: string, patch: Partial<BoardShape>) =>
    shapesList.map((shape) => (shape.id === id ? ({ ...shape, ...patch } as BoardShape) : shape));

  const updateShapePreview = (id: string, patch: Partial<BoardShape>) => previewShapes(applyShapePatch(latestShapes(), id, patch));

  const updateShapeCommit = (id: string, patch: Partial<BoardShape>) => commitShapes(applyShapePatch(latestShapes(), id, patch));

  // Viewport changes (zoom/pan) are also coalesced to one update per frame.
  const scheduleViewportUpdate = useCallback((viewport: { scale: number; position: Point }) => {
    pendingViewportRef.current = viewport;
    if (viewportRafRef.current === null) {
      viewportRafRef.current = requestAnimationFrame(() => {
        viewportRafRef.current = null;
        const pending = pendingViewportRef.current;
        pendingViewportRef.current = null;
        if (pending) propsRef.current.onViewportChange(pending);
      });
    }
  }, []);

  const cancelScheduledViewportUpdate = useCallback(() => {
    if (viewportRafRef.current !== null) {
      cancelAnimationFrame(viewportRafRef.current);
      viewportRafRef.current = null;
    }
    pendingViewportRef.current = null;
  }, []);

  const runViewCommand = (command: ViewCommand) => {
    const current: Viewport = pendingViewportRef.current ?? { scale, position };
    const center = { x: stageSize.width / 2, y: stageSize.height / 2 };
    let next: Viewport | null = null;
    if (command === 'zoomIn') next = zoomAroundPoint(current, current.scale * ZOOM_STEP, center);
    else if (command === 'zoomOut') next = zoomAroundPoint(current, current.scale / ZOOM_STEP, center);
    else if (command === 'zoomReset') next = zoomAroundPoint(current, 1, center);
    else if (command === 'zoomToFit') next = getFitViewport(shapes, stageSize);
    else if (command === 'zoomToSelection') {
      const selected = new Set(effectiveSelectedIds);
      const target = shapes.filter((shape) => selected.has(shape.id));
      // With nothing selected this is the same as fitting everything.
      next = target.length > 0 ? getFitViewport(target, stageSize, { maxScale: MAX_SCALE }) : getFitViewport(shapes, stageSize);
    }
    if (!next || next === current) return;
    cancelScheduledViewportUpdate();
    onViewportChange(next);
  };
  const runViewCommandRef = useRef(runViewCommand);
  runViewCommandRef.current = runViewCommand;

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  useEffect(() => () => {
    if (previewRafRef.current !== null) cancelAnimationFrame(previewRafRef.current);
    if (viewportRafRef.current !== null) cancelAnimationFrame(viewportRafRef.current);
    if (marqueeRafRef.current !== null) cancelAnimationFrame(marqueeRafRef.current);
    cancelLongPress();
  }, [cancelLongPress]);

  useEffect(() => {
    const syncSize = () => {
      const container = canvasRegionRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          setStageSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
          return;
        }
      }
      setStageSize({ width: window.innerWidth, height: window.innerHeight });
    };
    syncSize();
    const container = canvasRegionRef.current;
    const ro =
      typeof ResizeObserver !== 'undefined' && container
        ? new ResizeObserver(() => syncSize())
        : null;
    if (ro && container) ro.observe(container);
    window.addEventListener('resize', syncSize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncSize);
    };
  }, []);

  // Collapse minimap by default when entering compact workspace (<1024px)
  useEffect(() => {
    if (isCompactWorkspace) {
      setMinimapOpen(false);
    }
  }, [isCompactWorkspace]);

  // Cap Konva Stage pixelRatio at <=2 on touch / <1280px devices to prevent WebKit Jetsam OOM on 3x Retina
  useEffect(() => {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const targetRatio = viewport.isTouch || viewport.width < 1280 ? Math.min(dpr, 2) : dpr;
    Konva.pixelRatio = targetRatio;
    const stage = stageRef.current;
    if (stage) {
      for (const layer of stage.getLayers()) {
        layer.getCanvas().setPixelRatio(targetRatio);
        layer.batchDraw();
      }
    }
  }, [viewport.isTouch, viewport.width]);

  // visualViewport keyboard avoidance: shift Stage y so active <textarea> stays >= 32px above soft keyboard
  useEffect(() => {
    if (!textEditor || typeof window === 'undefined') return undefined;
    const adjustForKeyboard = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const keyboardTop = vv.offsetTop + vv.height;
      const regionRect = canvasRegionRef.current?.getBoundingClientRect();
      const regionTop = regionRect?.top ?? 0;
      const editorBottom = regionTop + textEditor.y + textEditor.height;
      const deltaY = computeKeyboardAvoidanceDeltaY(editorBottom, keyboardTop, 32);
      if (deltaY < 0) {
        const nextPos = { x: position.x, y: position.y + deltaY };
        onViewportChange({ position: nextPos });
        setTextEditor((prev) => (prev ? { ...prev, y: prev.y + deltaY } : prev));
      }
    };
    adjustForKeyboard();
    const vv = window.visualViewport;
    vv?.addEventListener?.('resize', adjustForKeyboard);
    vv?.addEventListener?.('scroll', adjustForKeyboard);
    return () => {
      vv?.removeEventListener?.('resize', adjustForKeyboard);
      vv?.removeEventListener?.('scroll', adjustForKeyboard);
    };
  }, [textEditor?.shapeId, viewport.visualViewportHeight, viewport.keyboardInset]);

  useEffect(() => {
    if (!textEditor) return;

    const element = textEditorElementRef.current;
    if (!element) return;

    const selectionEnd = getTextEditorSelectionEnd(textEditor.value);
    element.focus();
    // A text that was just created holds placeholder words: select them so
    // typing replaces them. Existing text gets the caret at its end.
    element.setSelectionRange(selectPlaceholderRef.current ? 0 : selectionEnd, selectionEnd);
    selectPlaceholderRef.current = false;
  }, [textEditor?.shapeId]);

  useEffect(() => {
    const transformer = transformerRef.current;
    if (!transformer) return;

    // Multi-select: show transformer around all selected unlocked nodes
    const typeById = new Map(shapes.map((shape) => [shape.id, shape.type]));
    const nodes = effectiveSelectedIds
      .map((id) => {
        if (lockedIds.has(id)) return null;
        const type = typeById.get(id);
        if (!type || !shouldShowTransformerForShape(id, type, textEditor)) return null;
        return shapeRefs.current[id];
      })
      .filter((n): n is Konva.Node => n != null);

    // This runs on every preview frame of a drag; re-attaching the same nodes
    // would rebind all of the transformer's listeners each time.
    const attached = transformer.nodes();
    const unchanged = attached.length === nodes.length && nodes.every((node, index) => node === attached[index]);
    if (!unchanged) transformer.nodes(nodes);
    else if (nodes.length > 0) transformer.forceUpdate();
    transformer.getLayer()?.batchDraw();
  }, [effectiveSelectedIds, shapes, textEditor]);

  useEffect(() => {
    const cache = textureCacheRef.current;
    shapes.forEach((shape) => {
      if (shape.type !== 'image' || pendingImagesRef.current.has(shape.id)) return;
      const cached = cache.get(shape.id);
      if (cached) {
        if (loadedImages[shape.id] !== cached) {
          setLoadedImages((current) => ({ ...current, [shape.id]: cached }));
        }
        return;
      }
      if (loadedImages[shape.id]) return;

      pendingImagesRef.current.add(shape.id);
      loadBoardImage(shape.src)
        .then((image) => {
          pendingImagesRef.current.delete(shape.id);
          const evicted = cache.set(shape.id, image);
          setLoadedImages((current) => {
            const next = { ...current, [shape.id]: image };
            for (const evictedId of evicted) {
              delete next[evictedId];
            }
            return next;
          });
        })
        .catch(() => {
          pendingImagesRef.current.delete(shape.id);
        });
    });
  }, [loadedImages, shapes]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') setShiftHeld(true);
      // Already handled elsewhere, e.g. Escape closing a menu or dialog.
      if (readOnly || event.defaultPrevented) return;
      const target = event.target;
      // Sliders, colour pickers and the like keep focus after use but take no
      // typing, so canvas shortcuts stay live there (except the keys such a
      // control uses itself).
      const onControl = target instanceof HTMLInputElement && NON_TEXT_INPUT_TYPES.has(target.type);
      const isEditingText =
        (target instanceof HTMLInputElement && !onControl) ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      if (onControl && (event.key.startsWith('Arrow') || event.key === 'Tab' || event.key === 'Enter' || event.code === 'Space' || event.key === 'Home' || event.key === 'End')) return;
      // Space activates a focused button or link instead of starting a pan.
      if (event.code === 'Space' && target instanceof Element && target.closest(SPACE_ACTIVATED_SELECTOR)) return;

      if (!isEditingText && event.code === 'Space') {
        event.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (isEditingText) return;
      // A modal or an open menu owns the keyboard.
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;

      const command = commandForKey(event);
      if (command === 'undo' || command === 'redo') {
        event.preventDefault();
        (command === 'undo' ? propsRef.current.onUndo : propsRef.current.onRedo)?.();
        return;
      }

      if (command && isViewCommand(command)) {
        event.preventDefault();
        runViewCommandRef.current(command);
        return;
      }

      // Copy, cut and paste are handled on the clipboard events these keys
      // trigger, where the system clipboard can be read and written.
      if (command === 'copy' || command === 'cut' || command === 'paste') return;

      if (command) {
        // Always claimed: the browser defaults (bookmark, select page text, ...) are never wanted here.
        event.preventDefault();
        runBoardCommandRef.current(command);
        return;
      }

      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key === 'Escape') {
          selectSingle(undefined);
          propsRef.current.onToolChange?.('select');
          return;
        }
        if (event.key === '?') {
          event.preventDefault();
          propsRef.current.onOpenShortcuts?.();
          return;
        }
        if (event.key.toUpperCase() === TOOL_LOCK_SHORTCUT) {
          event.preventDefault();
          propsRef.current.onToolLockChange?.(!propsRef.current.toolLocked);
          return;
        }
        const tool = event.key.length === 1 ? toolForKey(event.key) : undefined;
        if (tool) {
          event.preventDefault();
          propsRef.current.onToolChange?.(tool);
          return;
        }
      }

      // Tab / Shift+Tab: cycle selection through shapes. Only the canvas itself
      // (or an unfocused page) cycles; other controls keep the native Tab order.
      if (event.key === 'Tab' && shapes.length > 0) {
        if (target !== canvasRegionRef.current && target !== document.body) return;
        const selectableShapes = shapes.filter((s) => s.type !== 'connector' && !s.locked);
        if (selectableShapes.length === 0) return;
        const currentId = effectiveSelectedIds[0];
        const currentIndex = currentId ? selectableShapes.findIndex((s) => s.id === currentId) : -1;
        // Past either end, let Tab leave the canvas so the minimap and later
        // controls stay reachable from the keyboard.
        const atEnd = event.shiftKey ? currentIndex === 0 : currentIndex === selectableShapes.length - 1;
        if (atEnd) return;
        event.preventDefault();
        const nextIndex = event.shiftKey
          ? (currentIndex < 0 ? selectableShapes.length - 1 : currentIndex - 1)
          : currentIndex + 1;
        selectSingle(selectableShapes[nextIndex].id);
        return;
      }

      // Arrow keys: nudge all selected shapes (1px, or 10px with Shift)
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const movable = new Set(effectiveSelectedIds.filter((id) => !lockedIds.has(id)));
        if (movable.size === 0) return;
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        onShapesChange(translateShapes(shapes, movable, dx, dy));
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (runBoardCommandRef.current('delete')) event.preventDefault();
        return;
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') setShiftHeld(false);
      if (event.code === 'Space') {
        setSpacePressed(false);
      }
    };
    // Key-up events are lost when the window loses focus mid-press.
    const handleBlur = () => {
      setShiftHeld(false);
      setSpacePressed(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [effectiveSelectedIds, lockedIds, onShapesChange, readOnly, selectSingle, shapes]);

  const findConnector = (connectorId: string) =>
    latestShapes().find((shape): shape is ConnectorShape => shape.id === connectorId && shape.type === 'connector');

  const findSnapTarget = (point: Point, ignoredId?: string) =>
    latestShapes().find((shape) => {
      if (shape.id === ignoredId || shape.type === 'connector' || shape.type === 'pen' || !hasBounds(shape)) return false;

      const bounds = getShapeBounds(shape);
      return point.x >= bounds.left - 18 && point.x <= bounds.right + 18 && point.y >= bounds.top - 18 && point.y <= bounds.bottom + 18;
    });

  const addShape = (point: Point, tool: Tool = activeTool, mode: 'draw' | 'drop' = 'draw') => {
    const current = latestShapes();
    const common = {
      fill: style.fill,
      stroke: style.stroke,
      strokeWidth: style.strokeWidth,
      opacity: style.opacity,
    };

    if (tool === 'pen') {
      const id = createId('pen');
      const penPoints = mode === 'drop'
        ? [point.x - 36, point.y, point.x - 12, point.y - 20, point.x + 14, point.y + 22, point.x + 42, point.y - 8]
        : [point.x, point.y, point.x, point.y];
      const shape: BoardShape = { id, type: 'pen', points: penPoints, stroke: style.stroke, strokeWidth: style.strokeWidth };
      if (mode === 'draw') {
        draftIdRef.current = id;
        draftStartRef.current = point;
        penDraftPointsRef.current = [...penPoints];
        previewShapes([...current, shape]);
      } else {
        commitShapes([...current, shape]);
      }
      return;
    }

    if (tool === 'connector' || tool === 'line') {
      const id = createId('connector');
      const free = tool === 'line';
      const snapTarget = free ? undefined : findSnapTarget(point);
      const startSnap = snapTarget ? getConnectorSnap(snapTarget, point, scaleRef.current, { x: point.x + 1, y: point.y + 1 }) : undefined;
      const startBindingId = startSnap?.shapeId;
      const startBindingPoint = startSnap?.bindingPoint;
      const shape: BoardShape = {
        id,
        type: 'connector',
        points: mode === 'drop' ? [point.x - 80, point.y, point.x + 80, point.y] : [point.x, point.y, point.x + 1, point.y + 1],
        stroke: style.stroke,
        strokeWidth: style.strokeWidth,
        routing: style.connectorRouting,
        lineStyle: style.lineStyle,
        arrowHead: free ? 'none' : style.connectorArrowHead,
        startBindingId,
        startBindingPoint,
        startAnchor: startSnap?.anchor,
      };
      if (mode === 'draw') {
        draftIdRef.current = id;
        draftStartRef.current = point;
        draftFreeRef.current = free;
        previewShapes([...current, shape]);
      } else {
        commitShapes([...current, shape]);
        finishTool();
      }
      return;
    }

    if (tool === 'frame') {
      const id = createId('frame');
      const existingFrames = current.filter((s) => s.type === 'frame').length;
      const width = mode === 'drop' ? DEFAULT_FRAME_SIZE.width : 1;
      const height = mode === 'drop' ? DEFAULT_FRAME_SIZE.height : 1;
      const frame: BoardShape = {
        id,
        type: 'frame',
        x: point.x - (mode === 'drop' ? width / 2 : 0),
        y: point.y - (mode === 'drop' ? height / 2 : 0),
        width,
        height,
        title: `${t.frameDefaultTitle} ${existingFrames + 1}`,
        fill: '#f8fafc',
        stroke: '#cbd5e1',
        opacity: 0.92,
        order: existingFrames + 1,
      };
      const stacked = enforceFrameStackingOrder([frame, ...current]);
      if (mode === 'draw') {
        draftIdRef.current = id;
        draftStartRef.current = point;
        previewShapes(stacked);
      } else {
        const allNonFrameIds = new Set(stacked.filter((s) => s.type !== 'frame').map((s) => s.id));
        commitShapes(rebindShapesToContainingFrames(stacked, allNonFrameIds));
        finishTool();
      }
      onSelect(id);
      return;
    }

    if (isBoxTool(tool)) {
      const id = createId(tool);
      const width = mode === 'drop' ? DEFAULT_SHAPE_SIZE.width : 1;
      const height = mode === 'drop' ? DEFAULT_SHAPE_SIZE.height : 1;
      const shape: BoardShape = { id, type: tool, x: point.x - (mode === 'drop' ? width / 2 : 0), y: point.y - (mode === 'drop' ? height / 2 : 0), width, height, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign, ...common, ...(style.lineStyle !== 'solid' ? { strokeStyle: style.lineStyle } : {}), ...(tool === 'rectangle' && style.sharpCorners ? { sharpCorners: true } : {}), ...(tool === 'diamond' ? { textAlign: 'center' as const, verticalAlign: 'middle' as const } : {}) };
      if (mode === 'draw') {
        draftIdRef.current = id;
        draftStartRef.current = point;
        previewShapes([...current, shape]);
      } else {
        commitShapes([...current, shape]);
        finishTool();
      }
      onSelect(id);
      return;
    }

    if (tool === 'sticky') {
      const id = createId('sticky');
      commitShapes([...current, { id, type: 'sticky', x: point.x - 80, y: point.y - 48, width: 178, height: 120, fill: '#fde68a', text: t.newIdea, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign }]);
      onSelect(id);
      finishTool();
      return;
    }

    if (tool === 'text') {
      const id = createId('text');
      const newTextShape = { id, type: 'text' as const, x: point.x, y: point.y, text: t.newText, fill: style.stroke, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign };
      commitShapes([...current, newTextShape]);
      onSelect(id);
      selectPlaceholderRef.current = true;
      setTimeout(() => openTextEditor(newTextShape), 0);
      finishTool();
      return;
    }
  };

  const connectorTowardPoint = (connector: ConnectorShape, handle: 'start' | 'end'): Point => {
    if (handle === 'start') {
      const other = latestShapes().find((shape) => shape.id === connector.endBindingId);
      return other && hasBounds(other)
        ? getShapeCenter(other)
        : { x: connector.points[connector.points.length - 2] ?? 0, y: connector.points[connector.points.length - 1] ?? 0 };
    }
    const other = latestShapes().find((shape) => shape.id === connector.startBindingId);
    return other && hasBounds(other)
      ? getShapeCenter(other)
      : { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
  };

  const snapConnectorEnd = (connector: ConnectorShape, handle: 'start' | 'end', point: Point): { target?: BoundedShape; snap?: ConnectorSnap } => {
    const target = findSnapTarget(point, handle === 'start' ? connector.endBindingId : connector.startBindingId);
    if (!target || !hasBounds(target)) return {};
    return { target, snap: getConnectorSnap(target, point, scaleRef.current, connectorTowardPoint(connector, handle)) };
  };

  const updateConnectorEndpoint = (connectorId: string, handle: 'start' | 'end', point: Point, commit = false) => {
    const connector = findConnector(connectorId);
    if (!connector) return;
    const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
    const { snap } = commit ? snapConnectorEnd(connector, handle, point) : { snap: undefined };
    const nextPoint = snap?.point ?? point;
    const storedInterior = connector.points.length > 4 ? connector.points.slice(2, -2) : [];
    const apply = commit ? updateShapeCommit : updateShapePreview;
    const bindingPatch = handle === 'start'
      ? { startBindingId: snap?.shapeId, startBindingPoint: snap?.bindingPoint, startAnchor: snap?.anchor }
      : { endBindingId: snap?.shapeId, endBindingPoint: snap?.bindingPoint, endAnchor: snap?.anchor };
    apply(connector.id, {
      points: handle === 'start'
        ? [nextPoint.x, nextPoint.y, ...storedInterior, rawEnd.x, rawEnd.y]
        : [rawStart.x, rawStart.y, ...storedInterior, nextPoint.x, nextPoint.y],
      ...bindingPatch,
    } as Partial<BoardShape>);
  };

  const updateSnapPreview = (connectorId: string, handle: 'start' | 'end', point: Point) => {
    const connector = findConnector(connectorId);
    if (!connector) return;
    const { target, snap } = snapConnectorEnd(connector, handle, point);
    setSnapPreview(target && snap ? { targetId: target.id, point: snap.point } : null);
  };

  // Shapes are rendered as groups, so the node under the pointer is usually a child.
  const findShapeIdForNode = (node: Konva.Node | null): string | undefined => {
    for (let current: Konva.Node | null = node; current; current = current.getParent()) {
      const id = current.id().replace(/-(hit|label)$/, '');
      if (id && shapeRefs.current[id]) return id;
    }
    return undefined;
  };

  // Selection frame, resize anchors and connector handles.
  const isOverlayNode = (node: Konva.Node | null) => {
    const overlay = overlayGroupRef.current;
    for (let current: Konva.Node | null = node; current && overlay; current = current.getParent()) {
      if (current === overlay) return true;
    }
    return false;
  };

  const handlePointerDown = (event: Konva.KonvaEventObject<PointerEvent>) => {
    const stage = stageRef.current;
    if (!stage) return;

    const native = event.evt as Partial<PointerEvent> | undefined;
    const button = native?.button ?? 0;

    if (touchContextMenu) {
      setTouchContextMenu(null);
    }

    if (native?.pointerType === 'touch') {
      touchPointsRef.current.set(native.pointerId ?? 0, { x: native.clientX ?? 0, y: native.clientY ?? 0 });
      if (pinchRef.current) return;

      if (touchPointsRef.current.size === 2 && !dragAlignmentRef.current) {
        event.evt.preventDefault();
        cancelLongPress();
        touchEmptyPanRef.current = null;
        const draftId = draftIdRef.current;
        if (draftId) {
          cancelScheduledPreview();
          previewShapes(latestShapes().filter((shape) => shape.id !== draftId));
          previewShapesRef.current = null;
          draftIdRef.current = null;
          draftStartRef.current = null;
          draftFreeRef.current = false;
          penDraftPointsRef.current = null;
          setSnapPreview(null);
        }
        marqueeRef.current = null;
        setMarquee(null);
        eraseRef.current = null;
        setErasingIds(NO_IDS);
        stage.stopDrag();
        stage.draggable(false);

        const [first, second] = Array.from(touchPointsRef.current.values());
        const current = pendingViewportRef.current ?? { scale, position };
        pinchRef.current = {
          distance: Math.hypot(second.x - first.x, second.y - first.y),
          center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
          scale: current.scale,
          position: current.position,
        };
        propsRef.current.onActiveGestureChange?.(true);
        return;
      }

      // Do not let a second finger start another draw/select gesture. A shape
      // already being dragged owns this touch sequence until all fingers lift.
      if (touchPointsRef.current.size > 1) return;

      // Single-finger touch long-press (~450ms, <10px movement) opens touch context menu (z-120)
      if (!readOnlyRef.current && (activeTool === 'select' || activeTool === 'hand')) {
        const clientScreen = { x: native.clientX ?? 0, y: native.clientY ?? 0 };
        const worldPt = getPointer(stage);
        const pressedShapeId = findShapeIdForNode(event.target);
        cancelLongPress();
        longPressStartRef.current = { screen: clientScreen, world: worldPt, shapeId: pressedShapeId };
        longPressTimerRef.current = setTimeout(() => {
          const info = longPressStartRef.current;
          longPressTimerRef.current = null;
          longPressStartRef.current = null;
          if (!info || dragAlignmentRef.current || pinchRef.current) return;
          stageRef.current?.stopDrag();
          touchEmptyPanRef.current = null;
          if (info.shapeId) {
            if (!effectiveSelectedIdsRef.current.includes(info.shapeId)) {
              if (lockedIdsRef.current.has(info.shapeId)) {
                propsRef.current.onSelectionChange([info.shapeId]);
              } else {
                setSelection([info.shapeId]);
              }
            }
          } else {
            propsRef.current.onSelectionChange([]);
          }
          setTouchContextMenu({
            x: info.screen.x,
            y: info.screen.y,
            worldPoint: info.world,
            shapeId: info.shapeId,
          });
        }, TOUCH_LONG_PRESS_MS);
      }
    }

    // Middle button pans from anywhere, whatever the tool.
    if (button === 1) {
      // (Not preventDefault-ed here: that would also suppress the mouse
      // events Konva drags with. Autoscroll is stopped on mousedown instead.)
      stage.draggable(true);
      // No event passed: Konva tracks drags by mouse events, whose pointer id
      // differs from this pointer event's, and picks the pointer up itself.
      stage.startDrag();
      return;
    }
    if (button !== 0) return;

    const additive = Boolean(native?.shiftKey || native?.metaKey || native?.ctrlKey);
    // A locked shape is part of the background as far as dragging goes, though tapping on touch selects it.
    const pressedId = findShapeIdForNode(event.target);
    const isLockedTarget = pressedId !== undefined && lockedIds.has(pressedId);
    const clickedCanvas = event.target === stage || isLockedTarget;

    // Explicit `marquee` (`框选`) tool performs rectangular multi-selection on both touch and mouse
    if (activeTool === 'marquee' && !spacePressed && !isOverlayNode(event.target)) {
      if (!additive) selectSingle(undefined);
      const baseIds = additive ? effectiveSelectedIds : [];
      const point = getPointer(stage);
      const screen = stage.getPointerPosition() ?? { x: 0, y: 0 };
      stage.draggable(false);
      marqueeRef.current = { start: point, current: point, screen, baseIds, active: false, rects: [], appliedKey: baseIds.join('|') };
      return;
    }

    // Browse/Select mode on touch: 1-finger drag on empty canvas pans Stage smoothly; tap selects locked shape or deselects
    if (activeTool === 'select' && !spacePressed && clickedCanvas && native?.pointerType === 'touch') {
      const startScreen = { x: native.clientX ?? 0, y: native.clientY ?? 0 };
      touchEmptyPanRef.current = {
        startScreen,
        moved: false,
        lockedShapeId: isLockedTarget ? pressedId : undefined,
      };
      stage.draggable(true);
      return;
    }

    if (activeTool === 'select' && !spacePressed && clickedCanvas) {
      // A plain press on empty canvas deselects right away; Shift/Cmd keeps
      // the selection so a marquee can add to it.
      if (!additive) selectSingle(undefined);
      const baseIds = additive ? effectiveSelectedIds : [];
      const point = getPointer(stage);
      const screen = stage.getPointerPosition() ?? { x: 0, y: 0 };

      // Double-click on empty canvas: add a text there and start typing.
      const lastClick = lastCanvasClickRef.current;
      lastCanvasClickRef.current = null;
      if (
        !additive &&
        lastClick &&
        performance.now() - lastClick.time < CANVAS_DOUBLE_CLICK_MS &&
        Math.hypot(screen.x - lastClick.screen.x, screen.y - lastClick.screen.y) < CANVAS_DOUBLE_CLICK_DISTANCE
      ) {
        addShape(point, 'text');
        return;
      }

      marqueeRef.current = { start: point, current: point, screen, baseIds, active: false, rects: [], appliedKey: baseIds.join('|') };
      return;
    }

    if (activeTool === 'hand' || spacePressed) {
      stage.draggable(true);
      return;
    }

    if (activeTool === 'eraser') {
      eraseRef.current = { ids: new Set(), last: null };
      eraseAlongPointer(stage);
      return;
    }

    // Drawing tools start anywhere, including on top of existing shapes.
    if (activeTool !== 'select' && activeTool !== 'marquee' && !isOverlayNode(event.target)) {
      addShape(getPointer(stage));
    }
  };

  // Marks every unlocked shape under the pointer's path since the last sample.
  const eraseAlongPointer = (stage: Konva.Stage) => {
    const erase = eraseRef.current;
    const position = stage.getPointerPosition();
    if (!erase || !position) return;

    const from = erase.last ?? position;
    const steps = Math.max(1, Math.ceil(Math.hypot(position.x - from.x, position.y - from.y) / ERASER_SAMPLE_DISTANCE));
    let changed = false;
    for (let step = 1; step <= steps; step += 1) {
      const sample = { x: from.x + ((position.x - from.x) * step) / steps, y: from.y + ((position.y - from.y) * step) / steps };
      const id = findShapeIdForNode(stage.getIntersection(sample));
      if (id && !lockedIds.has(id) && !erase.ids.has(id)) {
        erase.ids.add(id);
        changed = true;
      }
    }
    erase.last = position;
    if (changed) setErasingIds(new Set(erase.ids));
  };

  const handlePointerMove = (event: Konva.KonvaEventObject<PointerEvent>) => {
    if (onCursorWorldMove && stageRef.current) {
      const worldPoint = getPointer(stageRef.current);
      if (Number.isFinite(worldPoint.x) && Number.isFinite(worldPoint.y)) {
        onCursorWorldMove(worldPoint);
      }
    }
    const native = event.evt as Partial<PointerEvent> | undefined;
    if (native?.pointerType === 'touch') {
      const currentPt = { x: native.clientX ?? 0, y: native.clientY ?? 0 };
      touchPointsRef.current.set(native.pointerId ?? 0, currentPt);
      if (longPressStartRef.current && shouldCancelLongPress(longPressStartRef.current.screen, currentPt)) {
        cancelLongPress();
      }
      if (touchEmptyPanRef.current && !touchEmptyPanRef.current.moved) {
        if (Math.hypot(currentPt.x - touchEmptyPanRef.current.startScreen.x, currentPt.y - touchEmptyPanRef.current.startScreen.y) >= 6) {
          touchEmptyPanRef.current.moved = true;
        }
      }
      const pinch = pinchRef.current;
      if (pinch) {
        event.evt.preventDefault();
        if (touchPointsRef.current.size >= 2) {
          const [first, second] = Array.from(touchPointsRef.current.values());
          const next = getPinchViewport(pinch, {
            distance: Math.hypot(second.x - first.x, second.y - first.y),
            center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
          });
          scheduleViewportUpdate(next);
        }
        return;
      }
      if (touchPointsRef.current.size > 1) return;
    }

    const pendingMarquee = marqueeRef.current;
    if (pendingMarquee) {
      const stage = stageRef.current;
      if (!stage) return;
      const point = getPointer(stage);
      pendingMarquee.current = point;
      if (!pendingMarquee.active) {
        const layer = contentLayerRef.current;
        if (isClickSizedDrag(pendingMarquee.start, point, scale, MARQUEE_MIN_DRAG) || !layer) return;
        pendingMarquee.active = true;
        pendingMarquee.rects = latestShapes().flatMap((shape) => {
          const node = shape.locked ? null : shapeRefs.current[shape.id];
          return node ? [{ id: shape.id, rect: node.getClientRect({ relativeTo: layer }) }] : [];
        });
      }
      // One marquee/selection update per frame, however fast the pointer moves.
      if (marqueeRafRef.current === null) {
        marqueeRafRef.current = requestAnimationFrame(() => {
          marqueeRafRef.current = null;
          applyMarqueeRef.current();
        });
      }
      return;
    }

    if (eraseRef.current) {
      if (stageRef.current) eraseAlongPointer(stageRef.current);
      return;
    }

    const draftId = draftIdRef.current;
    if (!draftId) return;
    const stage = stageRef.current;
    if (!stage) return;

    const point = getPointer(stage);
    const draft = latestShapes().find((shape) => shape.id === draftId);
    if (!draft) return;

    if (draft.type === 'pen') {
      penDraftPointsRef.current?.push(point.x, point.y);
      schedulePreview(() => {
        const penPoints = penDraftPointsRef.current;
        if (!penPoints) return;
        previewShapes(
          latestShapes().map((shape) => (shape.id === draftId && shape.type === 'pen' ? { ...shape, points: penPoints.slice() } : shape)),
        );
      });
      return;
    }

    if (draft.type === 'connector') {
      const { target: bounded, snap } = draftFreeRef.current ? {} : snapConnectorEnd({ ...draft, endBindingId: undefined }, 'end', point);
      const freePoint = event.evt?.shiftKey ? snapPointToAngle({ x: draft.points[0], y: draft.points[1] }, point) : point;
      const endPoint = snap?.point ?? freePoint;
      schedulePreview(() => {
        setSnapPreview(bounded && snap ? { targetId: bounded.id, point: snap.point } : null);
        previewShapes(
          latestShapes().map((shape) =>
            shape.id === draftId && shape.type === 'connector'
              ? { ...shape, points: [shape.points[0], shape.points[1], endPoint.x, endPoint.y], endBindingId: snap?.shapeId, endBindingPoint: snap?.bindingPoint, endAnchor: snap?.anchor }
              : shape,
          ),
        );
      });
      return;
    }

    if (isBoxShape(draft) || draft.type === 'frame') {
      // Shift: square / circle. Alt: grow from the centre.
      const box = boxFromDrag(draftStartRef.current ?? { x: draft.x, y: draft.y }, point, {
        square: Boolean(event.evt?.shiftKey),
        fromCenter: Boolean(event.evt?.altKey),
      });
      schedulePreview(() => {
        previewShapes(
          latestShapes().map((shape) =>
            shape.id === draftId && (isBoxShape(shape) || shape.type === 'frame') ? { ...shape, ...box } : shape,
          ),
        );
      });
    }
  };

  // Draws the marquee and selects what it currently touches, live while dragging.
  const applyMarquee = () => {
    const pending = marqueeRef.current;
    if (!pending?.active) return;
    const area = rectFromPoints(pending.start, pending.current);
    setMarquee(area);
    const ids = mergeSelection(pending.baseIds, idsInMarquee(area, pending.rects));
    const key = ids.join('|');
    if (key === pending.appliedKey) return;
    pending.appliedKey = key;
    setSelection(ids);
  };
  const applyMarqueeRef = useRef(applyMarquee);
  applyMarqueeRef.current = applyMarquee;

  const finishMarquee = () => {
    const pending = marqueeRef.current;
    if (!pending) return;
    const wasExplicitMarquee = activeToolRef.current === 'marquee' && pending.active;
    // A press that never became a drag is a click; remember it for double-click.
    if (!pending.active) lastCanvasClickRef.current = { time: performance.now(), screen: pending.screen };
    if (marqueeRafRef.current !== null) {
      cancelAnimationFrame(marqueeRafRef.current);
      marqueeRafRef.current = null;
    }
    // Pick up any movement since the last frame before letting go.
    applyMarquee();
    marqueeRef.current = null;
    setMarquee(null);
    if (wasExplicitMarquee && !propsRef.current.toolLocked) {
      propsRef.current.onToolChange?.('select');
    }
  };

  const handlePointerUp = (event: { evt: PointerEvent }) => {
    const native = event.evt as Partial<PointerEvent> | undefined;
    if (native?.pointerType === 'touch') {
      cancelLongPress();
      touchPointsRef.current.delete(native.pointerId ?? 0);
      if (pinchRef.current) {
        if (touchPointsRef.current.size === 0) {
          const pending = pendingViewportRef.current;
          cancelScheduledViewportUpdate();
          if (pending) onViewportChange(pending);
          pinchRef.current = null;
          stageRef.current?.draggable(activeTool === 'hand' || spacePressed);
          propsRef.current.onActiveGestureChange?.(false);
        }
        return;
      }
      const emptyPan = touchEmptyPanRef.current;
      touchEmptyPanRef.current = null;
      if (emptyPan && !emptyPan.moved) {
        if (emptyPan.lockedShapeId) {
          // Tapping a locked shape selects it so dashed outline + Unlock Bar render cleanly
          onSelectionChange([emptyPan.lockedShapeId]);
        } else {
          selectSingle(undefined);
        }
      }
      if (touchPointsRef.current.size > 0) return;
    }

    finishMarquee();
    stageRef.current?.draggable(activeTool === 'hand' || spacePressed);

    const erase = eraseRef.current;
    if (erase) {
      eraseRef.current = null;
      setErasingIds(NO_IDS);
      if (erase.ids.size > 0) {
        commitShapes(latestShapes().filter((shape) => !erase.ids.has(shape.id)));
        if (effectiveSelectedIds.some((id) => erase.ids.has(id))) onSelectionChange(effectiveSelectedIds.filter((id) => !erase.ids.has(id)));
      }
    }

    const draftId = draftIdRef.current;
    if (draftId) {
      flushScheduledPreview();
      const current = latestShapes();
      const draft = current.find((shape) => shape.id === draftId);
      const origin = { x: 0, y: 0 };
      let discarded = false;

      if (draft && draft.type === 'frame') {
        const center = draftStartRef.current ?? { x: draft.x, y: draft.y };
        const sized = isClickSizedDrag(origin, { x: draft.width, y: draft.height }, scale)
          ? current.map((shape) =>
              shape.id === draftId
                ? { ...draft, x: center.x - DEFAULT_FRAME_SIZE.width / 2, y: center.y - DEFAULT_FRAME_SIZE.height / 2, ...DEFAULT_FRAME_SIZE }
                : shape,
            )
          : current;
        const candidateIds = new Set(sized.filter((s) => s.type !== 'frame').map((s) => s.id));
        commitShapes(rebindShapesToContainingFrames(enforceFrameStackingOrder(sized), candidateIds));
      } else if (draft && isBoxShape(draft) && isClickSizedDrag(origin, { x: draft.width, y: draft.height }, scale)) {
        // A click rather than a drag: place a default-sized shape there.
        const center = draftStartRef.current ?? { x: draft.x, y: draft.y };
        const placed = current.map((shape) =>
          shape.id === draftId
            ? { ...draft, x: center.x - DEFAULT_SHAPE_SIZE.width / 2, y: center.y - DEFAULT_SHAPE_SIZE.height / 2, ...DEFAULT_SHAPE_SIZE }
            : shape,
        );
        commitShapes(rebindShapesToContainingFrames(placed, new Set([draftId])));
      } else if (
        draft?.type === 'connector' &&
        isClickSizedDrag({ x: draft.points[0], y: draft.points[1] }, { x: draft.points[draft.points.length - 2], y: draft.points[draft.points.length - 1] }, scale)
      ) {
        // Too short to be a line. The draft was only ever a preview, so
        // dropping it leaves no trace in the undo history.
        discarded = true;
        cancelScheduledPreview();
        previewShapes(current.filter((shape) => shape.id !== draftId));
        previewShapesRef.current = null;
      } else if (draft?.type === 'pen') {
        // Pointer events arrive far denser than the stroke needs.
        const points = simplifyPoints(draft.points, PEN_SIMPLIFY_TOLERANCE / scale);
        commitShapes(points === draft.points ? current : current.map((shape) => (shape.id === draftId ? { ...draft, points } : shape)));
      } else if (previewShapesRef.current) {
        commitShapes(rebindShapesToContainingFrames(previewShapesRef.current, new Set([draftId])));
      }

      if (activeTool !== 'pen' && !discarded) finishTool();
    }
    setSnapPreview(null);
    draftIdRef.current = null;
    draftStartRef.current = null;
    draftFreeRef.current = false;
    penDraftPointsRef.current = null;
  };
  const handlePointerUpRef = useRef(handlePointerUp);
  handlePointerUpRef.current = handlePointerUp;

  // The pointer can be released outside the canvas (over a panel, or outside
  // the window); the stage never hears about that. Running this twice for a
  // release over the stage is harmless: the second pass finds nothing pending.
  useEffect(() => {
    const handleWindowPointerUp = (event: PointerEvent) => handlePointerUpRef.current({ evt: event });
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, []);

  const handleWheel = (event: Konva.KonvaEventObject<WheelEvent>) => {
    event.evt.preventDefault();
    const stage = stageRef.current;
    if (!stage) return;

    const current = pendingViewportRef.current ?? { scale, position };
    const { deltaX, deltaY, ctrlKey, metaKey, shiftKey } = event.evt;

    // Pinch gestures and ctrl/cmd+wheel zoom toward the pointer; plain wheel
    // pans, matching trackpad two-finger scrolling.
    if (ctrlKey || metaKey) {
      const pointer = stage.getPointerPosition();
      if (!pointer) return;

      const next = zoomAroundPoint(current, current.scale * getWheelZoomFactor(deltaY), pointer);
      if (next !== current) scheduleViewportUpdate(next);
      return;
    }

    const panX = shiftKey && deltaX === 0 ? deltaY : deltaX;
    const panY = shiftKey && deltaX === 0 ? 0 : deltaY;
    scheduleViewportUpdate({
      scale: current.scale,
      position: { x: current.position.x - panX, y: current.position.y - panY },
    });
  };

  const handleStageDragStart = (event: Konva.KonvaEventObject<DragEvent>) => {
    if (event.target !== stageRef.current) return;
    cancelLongPress();
    propsRef.current.onActiveGestureChange?.(true);
  };

  const handleStageDragMove = (event: Konva.KonvaEventObject<DragEvent>) => {
    if (event.target !== stageRef.current) return;
    scheduleViewportUpdate({ scale, position: event.target.position() });
  };

  const handleStageDragEnd = (event: Konva.KonvaEventObject<DragEvent>) => {
    if (event.target !== stageRef.current) return;
    cancelScheduledViewportUpdate();
    onViewportChange({ position: event.target.position() });
    propsRef.current.onActiveGestureChange?.(false);
  };

  const getCanvasPointFromClient = (clientX: number, clientY: number): Point => ({
    x: (clientX - position.x) / scale,
    y: (clientY - position.y) / scale,
  });

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (readOnly) return;
    const point = getCanvasPointFromClient(event.clientX, event.clientY);

    const droppedFiles = Array.from(event.dataTransfer.files);
    const pdfFiles = droppedFiles.filter((file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'));
    if (pdfFiles.length > 0 && onInsertPdfFiles) {
      onInsertPdfFiles(pdfFiles, point);
      return;
    }

    const videoFiles = droppedFiles.filter((file) => file.type.startsWith('video/'));
    if (videoFiles.length > 0 && onInsertVideoFiles) {
      onInsertVideoFiles(videoFiles, point);
      return;
    }

    const imageFiles = droppedFiles.filter((file) => file.type.startsWith('image/'));
    if (imageFiles.length > 0) {
      onInsertImageFiles?.(imageFiles, point);
      return;
    }

    const tool = event.dataTransfer.getData('application/x-whiteboard-tool') as Tool;
    if (!tool || tool === 'select' || tool === 'hand' || tool === 'eraser') return;

    addShape(point, tool, 'drop');
  };

  const openTextEditor = (shape: EditableShape) => {
    originalTextRef.current = shape.text ?? '';
    originalHeightRef.current = 'height' in shape ? shape.height : null;
    const width = shape.type === 'text' ? 420 : Math.max(120, Math.abs(shape.width) - 28);
    const height = shape.type === 'text' ? 120 : Math.max(72, Math.abs(shape.height) - 28);
    // The editor itself is never rotated; for a rotated shape it sits upright
    // over the shape's centre instead of at its (turned) corner.
    const origin =
      shape.type !== 'text' && shape.rotation
        ? (() => {
            const center = getShapeCenter(shape);
            return { x: center.x - Math.abs(shape.width) / 2, y: center.y - Math.abs(shape.height) / 2 };
          })()
        : { x: shape.x, y: shape.y };
    const x = (origin.x + (shape.type === 'text' ? 0 : 14)) * scale + position.x;
    const y = (origin.y + (shape.type === 'text' ? 0 : 14)) * scale + position.y;
    const nextValue = shape.text ?? '';

    // Mount and focus synchronously inside the user tap/double-tap call stack so iOS Safari opens the soft keyboard reliably.
    flushSync(() => {
      setTextEditor({
        shapeId: shape.id,
        value: nextValue,
        x,
        y,
        width: width * scale,
        height: height * scale,
        color: 'textColor' in shape ? shape.textColor ?? ('fill' in shape ? shape.fill : '#334155') : '#334155',
        fontFamily: 'fontFamily' in shape ? shape.fontFamily ?? 'Inter, ui-sans-serif, system-ui' : 'Inter, ui-sans-serif, system-ui',
        fontSize: 'fontSize' in shape ? shape.fontSize ?? 18 : 18,
      });
    });
    const el = textEditorElementRef.current;
    if (el) {
      const selectionEnd = getTextEditorSelectionEnd(nextValue);
      el.focus();
      el.setSelectionRange(selectPlaceholderRef.current ? 0 : selectionEnd, selectionEnd);
      selectPlaceholderRef.current = false;
    }
    onSelect(shape.id);
  };

  const openTextEditorRef = useRef(openTextEditor);
  openTextEditorRef.current = openTextEditor;

  const openConnectorLabelEditor = (connector: ConnectorShape) => {
    if (readOnlyRef.current || activeToolRef.current !== 'select' || connector.locked) return;
    const currentShapes = latestShapes();
    const byId = new Map(currentShapes.map((shape) => [shape.id, shape]));
    const points = getConnectorPointsForShapes(connector, byId);
    const center = getConnectorLabelCenter(points, connector.routing);
    const labelStyle = getConnectorLabelEditorStyle(connector, style);
    const rect = getConnectorLabelEditorRect(center, { scale, stagePosition: position, fontSize: labelStyle.fontSize });
    originalTextRef.current = connector.label ?? '';
    originalHeightRef.current = null;
    selectPlaceholderRef.current = false;
    setTextEditor({
      shapeId: connector.id,
      value: connector.label ?? '',
      color: labelStyle.textColor,
      fontFamily: labelStyle.fontFamily,
      fontSize: labelStyle.fontSize,
      ...rect,
    });
    onSelect(connector.id);
  };
  const openConnectorLabelEditorRef = useRef(openConnectorLabelEditor);
  openConnectorLabelEditorRef.current = openConnectorLabelEditor;

  const trackConnectorClick = (connectorId: string, additive = false, primary = true) => {
    if (!primary) { lastConnectorClickRef.current = null; return; }
    if (readOnlyRef.current || activeToolRef.current !== 'select' || lockedIdsRef.current.has(connectorId)) return;
    const connector = latestShapes().find((shape): shape is ConnectorShape => shape.id === connectorId && shape.type === 'connector');
    if (!connector) return;
    if (additive) {
      toggleSelectionRef.current(connectorId);
      lastConnectorClickRef.current = null;
      return;
    }
    selectSingleRef.current(connectorId);
    const screen = stageRef.current?.getPointerPosition() ?? { x: 0, y: 0 };
    const sample: ClickSample = { time: performance.now(), screen, shapeId: connectorId };
    if (isSecondConnectorClick(lastConnectorClickRef.current, sample)) {
      lastConnectorClickRef.current = null;
      openConnectorLabelEditorRef.current(connector);
    } else {
      lastConnectorClickRef.current = sample;
    }
  };
  const trackConnectorClickRef = useRef(trackConnectorClick);
  trackConnectorClickRef.current = trackConnectorClick;

  const openFrameTitleEditor = (frame: Extract<BoardShape, { type: 'frame' }>) => {
    if (readOnlyRef.current || activeToolRef.current !== 'select' || frame.locked) return;
    originalTextRef.current = frame.title;
    originalHeightRef.current = null;
    selectPlaceholderRef.current = false;
    setTextEditor({
      shapeId: frame.id,
      value: frame.title,
      x: frame.x * scale + position.x,
      y: (frame.y - 30) * scale + position.y,
      width: Math.max(180, Math.min(320, Math.abs(frame.width))) * scale,
      height: 30 * scale,
      color: '#0f172a',
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 13,
    });
    onSelect(frame.id);
  };
  const openFrameTitleEditorRef = useRef(openFrameTitleEditor);
  openFrameTitleEditorRef.current = openFrameTitleEditor;

  const applyTextToShapes = (shapesList: BoardShape[], shapeId: string, text: string) =>
    shapesList.map((shape) => {
      if (shape.id !== shapeId) return shape;
      if (shape.type === 'frame') {
        return { ...shape, title: text.replace(/\r?\n/g, ' ').trim() || t.frameDefaultTitle };
      }
      if (shape.type === 'connector') {
        return withConnectorLabel(shape, text, getConnectorLabelEditorStyle(shape, style)) as BoardShape;
      }
      return isTextBearingShape(shape) ? updateShapeTextAndAutoHeight(shape, text, originalHeightRef.current ?? undefined) : shape;
    });

  const commitTextEditor = () => {
    if (!textEditor) return;
    if (readOnlyRef.current) {
      previewShapesRef.current = null;
      originalTextRef.current = null;
      originalHeightRef.current = null;
      setTextEditor(null);
      return;
    }

    if (originalTextRef.current !== null && textEditor.value === originalTextRef.current) {
      previewShapesRef.current = null;
      originalTextRef.current = null;
      originalHeightRef.current = null;
      setTextEditor(null);
      return;
    }

    const prevShape = canonicalShapesRef.current.find((s) => s.id === textEditor.shapeId);
    const updatedShapes = applyTextToShapes(canonicalShapesRef.current, textEditor.shapeId, textEditor.value);
    const updatedShape = updatedShapes.find((s) => s.id === textEditor.shapeId);
    if (updatedShape) {
      const { id: _id, ...nextFields } = updatedShape;
      const patch: Record<string, unknown> = { ...nextFields };
      if (prevShape) {
        for (const key of Object.keys(prevShape)) {
          if (key !== 'id' && !(key in nextFields)) {
            patch[key] = undefined;
          }
        }
      }
      commitShapePatches([{ id: updatedShape.id, patch: patch as Partial<BoardShape> }]);
    }
    originalTextRef.current = null;
    originalHeightRef.current = null;
    setTextEditor(null);
  };

  const showAlignmentGuides = useCallback((guides: AlignmentGuide[]) => {
    // Drag events fire far more often than the guides change.
    const key = guides.map((guide) => `${guide.orientation}:${guide.position}:${guide.start}:${guide.end}`).join('|');
    if (key === alignmentGuidesKeyRef.current) return;
    alignmentGuidesKeyRef.current = key;
    setAlignmentGuides(guides);
  }, []);

  const handleShapeDragStart = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => {
    // The transformer starts a drag on every other selected node too; those
    // follow the leader set up below.
    const current = groupDragRef.current;
    if (current && !current.finished) return;

    const canonicalAtStart = canonicalShapesRef.current;
    // Dragging a shape that is not selected selects it (and its group) first.
    let selected = effectiveSelectedIdsRef.current;
    if (!selected.includes(shape.id)) {
      selected = expandIdsToGroups(canonicalAtStart, [shape.id]);
      propsRef.current.onSelectionChange(selected);
    }

    // Alt-drag duplicates: copies stay where the shapes were. They are only
    // previewed here; the drop commits copies and move as one undo step.
    duplicatedDragRef.current = Boolean(event.evt?.altKey);
    duplicatedDragCopiesRef.current = [];
    if (duplicatedDragRef.current) {
      cancelScheduledPreview();
      const withCopies = insertCopiesBehind(canonicalAtStart, selected, createId);
      const existingIds = new Set(canonicalAtStart.map((s) => s.id));
      const copies = withCopies.filter((s) => !existingIds.has(s.id));
      duplicatedDragCopiesRef.current = copies;
      previewShapePatches([], copies);
    }

    propsRef.current.onActiveGestureChange?.(true);
    const ids = new Set(expandIdsWithFrameChildren(canonicalAtStart, selected));
    dragAlignmentRef.current = new DragAlignment(ids);

    if (ids.size < 2) {
      groupDragRef.current = null;
      return;
    }

    const origin = canonicalAtStart.filter((item) => ids.has(item.id));
    // Pen strokes are moved by their node offset while dragging, so their
    // points wait for the drop.
    const previewIds = new Set(origin.filter((item) => item.type !== 'pen').map((item) => item.id));
    // Connectors are left out: they are drawn from their points, which the
    // preview already moves.
    const nodeOrigins = new Map<string, Point>();
    for (const item of origin) {
      if (item.type === 'connector') continue;
      const node = shapeRefs.current[item.id];
      if (node) nodeOrigins.set(item.id, node.position());
    }
    groupDragRef.current = {
      draggedId: shape.id,
      ids,
      previewIds,
      origin,
      start: { x: event.target.x(), y: event.target.y() },
      nodeOrigins,
      bounds: unionBounds(origin.filter(hasBounds).map(getShapeBounds)),
      delta: { x: 0, y: 0 },
      finished: false,
    };
  }, [cancelScheduledPreview, previewShapePatches]);

  const handleShapeDragMove = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => {
    const alignment = dragAlignmentRef.current;
    const groupDrag = groupDragRef.current;
    if (groupDrag) {
      if (shape.id !== groupDrag.draggedId) {
        // A follower: Konva placed it by the raw pointer offset; put it where
        // the (possibly snapped) selection actually is.
        const nodeOrigin = groupDrag.nodeOrigins.get(shape.id);
        if (nodeOrigin) event.target.position({ x: nodeOrigin.x + groupDrag.delta.x, y: nodeOrigin.y + groupDrag.delta.y });
        return;
      }

      // The leader: the whole selection moves by its offset, snapping the
      // selection's combined bounds to other shapes (hold Cmd/Ctrl to place freely).
      let delta = { x: event.target.x() - groupDrag.start.x, y: event.target.y() - groupDrag.start.y };
      if (groupDrag.bounds && alignment) {
        const snap = alignment.snap(
          translateBounds(groupDrag.bounds, delta.x, delta.y),
          canonicalShapesRef.current,
          scaleRef.current,
          event.evt,
        );
        if (snap.dx !== 0 || snap.dy !== 0) {
          delta = { x: delta.x + snap.dx, y: delta.y + snap.dy };
          event.target.position({ x: groupDrag.start.x + delta.x, y: groupDrag.start.y + delta.y });
        }
        showAlignmentGuides(snap.guides);
      } else {
        showAlignmentGuides([]);
      }
      groupDrag.delta = delta;
      // Move the other nodes right away. The transformer only drags along
      // nodes it was already attached to, which a selection made by this very
      // drag is not yet; and pen strokes have no previewed position at all.
      for (const [id, nodeOrigin] of groupDrag.nodeOrigins) {
        if (id !== groupDrag.draggedId) shapeRefs.current[id]?.position({ x: nodeOrigin.x + delta.x, y: nodeOrigin.y + delta.y });
      }
      schedulePreview(() => {
        const translatedOrigin = translateShapes(groupDrag.origin, groupDrag.previewIds, delta.x, delta.y);
        const patches: Array<{ id: string; patch: Partial<BoardShape> }> = [];
        for (const item of translatedOrigin) {
          if (!groupDrag.previewIds.has(item.id)) continue;
          if (item.type === 'connector') {
            patches.push({ id: item.id, patch: { points: item.points } });
          } else if (hasPosition(item)) {
            patches.push({ id: item.id, patch: { x: item.x, y: item.y } });
          }
        }
        previewShapePatches(patches, duplicatedDragCopiesRef.current);
      });
      return;
    }

    if (!hasPosition(shape)) return;
    let nextPosition = { x: event.target.x(), y: event.target.y() };

    // Snap edges and centers to other shapes; hold Cmd/Ctrl to place freely.
    if (hasBounds(shape) && alignment) {
      const snap = alignment.snap(
        getShapeBounds({ ...shape, ...nextPosition }),
        canonicalShapesRef.current,
        scaleRef.current,
        event.evt,
      );
      if (snap.dx !== 0 || snap.dy !== 0) {
        nextPosition = { x: nextPosition.x + snap.dx, y: nextPosition.y + snap.dy };
        event.target.position(nextPosition);
      }
      showAlignmentGuides(snap.guides);
    } else {
      showAlignmentGuides([]);
    }

    schedulePreview(() => {
      previewShapePatches(
        [{ id: shape.id, patch: { x: nextPosition.x, y: nextPosition.y } }],
        duplicatedDragCopiesRef.current,
      );
    });
  }, [previewShapePatches, schedulePreview, showAlignmentGuides]);

  const handleShapeDragEnd = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => {
    const groupDrag = groupDragRef.current;
    if (groupDrag && (shape.id !== groupDrag.draggedId || groupDrag.finished)) return;

    dragAlignmentRef.current = null;
    propsRef.current.onActiveGestureChange?.(false);
    showAlignmentGuides([]);
    const additions = duplicatedDragCopiesRef.current;
    duplicatedDragCopiesRef.current = [];
    const currentCanonical = canonicalShapesRef.current;
    const canonicalById = new Map(currentCanonical.map((s) => [s.id, s]));

    const buildTargetedRebindPatches = (
      movedShapes: BoardShape[],
      rebindCandidates: Set<string>,
      touchedIds: Set<string>,
    ): Array<{ id: string; patch: Partial<BoardShape> }> => {
      const rebound = rebindShapesToContainingFrames(movedShapes, rebindCandidates);
      const patches: Array<{ id: string; patch: Partial<BoardShape> }> = [];
      for (const nextItem of rebound) {
        const prevItem = canonicalById.get(nextItem.id);
        if (!prevItem) continue;
        const isDragged = touchedIds.has(nextItem.id);
        const frameChanged = (prevItem.frameId ?? undefined) !== (nextItem.frameId ?? undefined);
        if (!isDragged && !frameChanged) continue;

        const patch: Record<string, unknown> = {};
        if (isDragged) {
          if (nextItem.type === 'pen' || nextItem.type === 'connector') {
            patch.points = nextItem.points;
          } else if (hasPosition(nextItem)) {
            patch.x = nextItem.x;
            patch.y = nextItem.y;
          }
        }
        if (frameChanged) {
          patch.frameId = nextItem.frameId;
        }
        if (Object.keys(patch).length > 0) {
          patches.push({ id: nextItem.id, patch: patch as Partial<BoardShape> });
        }
      }
      return patches;
    };

    if (groupDrag) {
      // Followers report their own drag end in this same event; keep the
      // group around until they have, so each is not committed separately.
      groupDrag.finished = true;
      setTimeout(() => {
        if (groupDragRef.current === groupDrag) groupDragRef.current = null;
      }, 0);

      const dx = event.target.x() - groupDrag.start.x;
      const dy = event.target.y() - groupDrag.start.y;
      for (const item of groupDrag.origin) {
        if (item.type === 'pen' && groupDrag.ids.has(item.id)) shapeRefs.current[item.id]?.position({ x: 0, y: 0 });
      }
      const originById = new Map(groupDrag.origin.map((item) => [item.id, item]));
      const translatedOrigin = translateShapes(groupDrag.origin, groupDrag.ids, dx, dy);
      const translatedById = new Map(translatedOrigin.map((item) => [item.id, item]));

      // Merge ONLY dragged geometry onto current live canonical shapes so peer additions/edits/deletions survive!
      const mergedLive = currentCanonical.map((live) => {
        if (!groupDrag.ids.has(live.id)) return live;
        const moved = translatedById.get(live.id);
        if (!moved || !originById.has(live.id)) return live;
        if (live.type === 'pen' && moved.type === 'pen') {
          return { ...live, points: moved.points };
        }
        if (live.type === 'connector' && moved.type === 'connector') {
          return { ...live, points: moved.points };
        }
        if (hasPosition(live) && hasPosition(moved)) {
          return { ...live, x: moved.x, y: moved.y };
        }
        return live;
      });
      const patches = buildTargetedRebindPatches(mergedLive, groupDrag.ids, groupDrag.ids);
      commitShapePatches(patches, additions.length > 0 ? { additions } : undefined);
      return;
    }
    if (shape.type === 'pen') {
      const node = event.target;
      const dx = node.x();
      const dy = node.y();
      node.position({ x: 0, y: 0 });
      // (An Alt-drag still has its previewed copy to commit.)
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && !duplicatedDragRef.current) return;
      const movedPen = currentCanonical.map((current) =>
        current.id === shape.id && current.type === 'pen' ? { ...current, points: translateConnectorPoints(current.points, dx, dy) } : current,
      );
      const touched = new Set([shape.id]);
      const patches = buildTargetedRebindPatches(movedPen, touched, touched);
      commitShapePatches(patches, additions.length > 0 ? { additions } : undefined);
      return;
    }

    if (!hasPosition(shape)) return;
    const movedSingle = movePositionedShapeInShapes(currentCanonical, shape.id, { x: event.target.x(), y: event.target.y() });
    const rebindCandidates = shape.type === 'frame'
      ? new Set(movedSingle.filter((s) => s.type !== 'frame').map((s) => s.id))
      : new Set([shape.id]);
    const patches = buildTargetedRebindPatches(movedSingle, rebindCandidates, new Set([shape.id]));
    commitShapePatches(patches, additions.length > 0 ? { additions } : undefined);
  }, [commitShapePatches, showAlignmentGuides]);

  // Resizing a multi-selection ends with one transformend per shape, all in
  // the same tick; they are folded into a single atomic commit (one undo step).
  const pendingTransformPatchesRef = useRef<Map<string, Partial<BoardShape>> | null>(null);
  const queueTransformPatch = useCallback((id: string, patch: Partial<BoardShape>) => {
    const first = pendingTransformPatchesRef.current === null;
    if (!pendingTransformPatchesRef.current) {
      pendingTransformPatchesRef.current = new Map();
    }
    const existing = pendingTransformPatchesRef.current.get(id);
    pendingTransformPatchesRef.current.set(
      id,
      existing ? ({ ...existing, ...patch } as Partial<BoardShape>) : patch,
    );
    if (!first) return;
    queueMicrotask(() => {
      const map = pendingTransformPatchesRef.current;
      pendingTransformPatchesRef.current = null;
      if (!map || map.size === 0) return;
      const patches = Array.from(map.entries()).map(([shapeId, shapePatch]) => ({
        id: shapeId,
        patch: shapePatch,
      }));
      commitShapePatches(patches);
    });
  }, [commitShapePatches]);

  const handleShapeTransformEnd = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<Event>) => {
    const node = event.target;
    const scaleX = node.scaleX();
    const scaleY = node.scaleY();
    const rotation = node.rotation();
    const scaled = Math.abs(scaleX - 1) >= 0.001 || Math.abs(scaleY - 1) >= 0.001;
    const current = canonicalShapesRef.current.find((item) => item.id === shape.id);
    if (!current) return;

    if (current.type === 'pen') {
      // Strokes are not rotated (the handle is hidden for them); keep the node clean regardless.
      node.rotation(0);
      if (!scaled) return;
      const x = node.x();
      const y = node.y();
      node.scaleX(1);
      node.scaleY(1);
      node.position({ x: 0, y: 0 });
      queueTransformPatch(current.id, {
        points: current.points.map((value, index) => (index % 2 === 0 ? x + value * scaleX : y + value * scaleY)),
      });
      return;
    }

    const rotated = Math.abs(normalizeRotation(rotation) - normalizeRotation(current.rotation ?? 0)) >= 0.05;
    if (!scaled && !rotated) return;
    node.scaleX(1);
    node.scaleY(1);
    // Rotating turns the shape around its centre, which moves its origin too.
    const x = node.x();
    const y = node.y();
    const normalizedRot = normalizeRotation(rotation);

    if (current.type === 'text') {
      queueTransformPatch(current.id, {
        x,
        y,
        fontSize: scaled ? Math.max(8, Math.round((current.fontSize ?? 18) * scaleY)) : current.fontSize,
        rotation: normalizedRot === 0 ? undefined : normalizedRot,
      });
      return;
    }

    if (!hasBounds(current)) return;
    if (!scaled) {
      queueTransformPatch(current.id, {
        x,
        y,
        rotation: normalizedRot === 0 ? undefined : normalizedRot,
      });
      return;
    }
    const minSize = current.type === 'image' ? 40 : 20;
    const signWidth = current.width < 0 ? -1 : 1;
    const signHeight = current.height < 0 ? -1 : 1;
    queueTransformPatch(current.id, {
      x,
      y,
      width: signWidth * Math.max(minSize, Math.abs(current.width * scaleX)),
      height: signHeight * Math.max(minSize, Math.abs(current.height * scaleY)),
      rotation: normalizedRot === 0 ? undefined : normalizedRot,
    });
  }, [queueTransformPatch]);

  const handleConnectorTranslateEnd = useCallback((shape: ConnectorShape, event: Konva.KonvaEventObject<DragEvent>) => {
    event.cancelBubble = true;
    const dx = event.target.x();
    const dy = event.target.y();
    event.target.position({ x: 0, y: 0 });
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    const currentShapes = canonicalShapesRef.current;
    const current = currentShapes.find((item): item is ConnectorShape => item.id === shape.id && item.type === 'connector');
    if (!current) return;
    commitShapePatches([
      {
        id: current.id,
        patch: {
          points: translateConnectorPoints(resolveConnectorStoredPoints(current, currentShapes), dx, dy),
          startBindingId: undefined,
          endBindingId: undefined,
          startBindingPoint: undefined,
          endBindingPoint: undefined,
          startAnchor: undefined,
          endAnchor: undefined,
        },
      },
    ]);
  }, [commitShapePatches]);

  // Stable callbacks so memoized ShapeNodes skip re-rendering untouched shapes.
  const selectSingleRef = useRef(selectSingle);
  selectSingleRef.current = selectSingle;
  const toggleSelectionRef = useRef((_id: string) => {});
  toggleSelectionRef.current = (id: string) => {
    // Shift-click adds or removes the shape together with the rest of its group.
    const members = expandIdsToGroups(latestShapes(), [id]);
    const selected = new Set(effectiveSelectedIds);
    if (members.every((member) => selected.has(member))) {
      const removed = new Set(members);
      onSelectionChange(effectiveSelectedIds.filter((current) => !removed.has(current)));
    } else {
      onSelectionChange(mergeSelection(effectiveSelectedIds, members));
    }
  };
  const shapeCallbacks = useMemo<ShapeNodeCallbacks>(() => ({
    registerNode: (id, node) => {
      shapeRefs.current[id] = node;
    },
    onSelectShape: (id, additive) => {
      // With a drawing tool a press on a shape starts a new one instead.
      if (readOnlyRef.current || activeToolRef.current !== 'select') return;
      if (lockedIdsRef.current.has(id)) {
        // On touch, tapping a locked shape selects it so the dashed outline + Unlock Bar render cleanly
        if (isTouchRef.current) {
          propsRef.current.onSelectionChange([id]);
        }
        return;
      }
      if (additive) {
        toggleSelectionRef.current(id);
        return;
      }
      selectSingleRef.current(id);

      // Touch double-tap tolerance (<=24px, <=320ms) enters inline text editing reliably
      if (isTouchRef.current) {
        const screen = stageRef.current?.getPointerPosition() ?? { x: 0, y: 0 };
        const sample: TouchTapSample = { time: performance.now(), screen, targetId: id };
        if (isTouchDoubleTap(lastTouchTapRef.current, sample)) {
          lastTouchTapRef.current = null;
          const shape = latestShapes().find((s) => s.id === id);
          if (shape && isTextBearingShape(shape) && !shape.locked) {
            openTextEditorRef.current(shape);
          } else if (shape && shape.type === 'frame' && !shape.locked) {
            openFrameTitleEditorRef.current(shape);
          }
        } else {
          lastTouchTapRef.current = sample;
        }
      }
    },
    onShapeDragStart: handleShapeDragStart,
    onShapeDragMove: handleShapeDragMove,
    onShapeDragEnd: handleShapeDragEnd,
    onShapeTransformEnd: handleShapeTransformEnd,
    onConnectorTranslateEnd: handleConnectorTranslateEnd,
    onConnectorClick: (id, additive, primary) => trackConnectorClickRef.current(id, additive, primary),
    onHoverShape: (id) => setHoveredId(readOnlyRef.current || activeToolRef.current !== 'select' || (id !== undefined && lockedIdsRef.current.has(id)) ? undefined : id),
    onOpenTextEditor: (shape) => { if (!readOnlyRef.current && activeToolRef.current === 'select' && !shape.locked) openTextEditorRef.current(shape); },
    onOpenResource: (ref) => propsRef.current.onResourceOpen?.(ref),
    onOpenArticle: (articleId) => propsRef.current.onArticleOpen?.(articleId),
    onRenameFrame: (frame) => openFrameTitleEditorRef.current(frame),
    onOpenBookmark: (bookmark) => propsRef.current.onOpenBookmark?.(bookmark),
    onOpenVideo: (video) => propsRef.current.onOpenVideo?.(video),
    onOpenSubBoard: (boardRef) => propsRef.current.onOpenSubBoard?.(boardRef),
    onOpenPdfPage: (pdfPage) => propsRef.current.onOpenPdfPage?.(pdfPage),
  }), [handleConnectorTranslateEnd, handleShapeDragEnd, handleShapeDragMove, handleShapeDragStart, handleShapeTransformEnd]);

  const connectorPointsById = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const shape of shapes) {
      if (shape.type === 'connector') {
        map.set(shape.id, getConnectorPointsForShapes(shape, shapeById));
      }
    }
    return map;
  }, [shapeById, shapes]);

  const shapeRectsById = useMemo(
    () => getBoardShapeRects(shapes, connectorPointsById, shapeRectCacheRef.current),
    [connectorPointsById, shapes],
  );
  const worldViewport = useMemo(
    () => screenToWorldRect({ scale, position }, stageSize),
    [position, scale, stageSize],
  );
  const cullingViewport = useMemo(
    () => screenToWorldRect({ scale, position }, stageSize, CULLING_OVERSCAN_PX),
    [position, scale, stageSize],
  );
  const alwaysIncludeIds = useMemo(() => new Set([
    ...effectiveSelectedIds,
    ...(textEditor ? [textEditor.shapeId] : []),
    ...(hoveredId ? [hoveredId] : []),
  ]), [effectiveSelectedIds, hoveredId, textEditor]);
  const visibleShapes = useMemo(() => {
    if (renderAllForExport || shapes.length < CULLING_MIN_SHAPES) return shapes;
    return filterVisibleShapes(shapes, cullingViewport, alwaysIncludeIds, shapeRectsById);
  }, [alwaysIncludeIds, cullingViewport, renderAllForExport, shapeRectsById, shapes]);

  // Pin currently visible image shapes in LRU cache and release evicted offscreen entries
  useEffect(() => {
    const visibleImageIds = visibleShapes
      .filter((shape) => shape.type === 'image')
      .map((shape) => shape.id);
    const evicted = textureCacheRef.current.pin(visibleImageIds);
    if (evicted.length > 0) {
      setLoadedImages((current) => {
        const next = { ...current };
        let changed = false;
        for (const id of evicted) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : current;
      });
    }
  }, [visibleShapes]);
  const minimapItems = useMemo(() => shapes.flatMap((shape) => {
    const rect = shapeRectsById.get(shape.id);
    if (!rect) return [];
    const color = 'stroke' in shape ? shape.stroke : 'fill' in shape ? shape.fill : shape.type === 'article' ? '#8b5cf6' : '#94a3b8';
    return [{
      id: shape.id,
      ...rect,
      color,
      kind: shape.type === 'pen' || shape.type === 'connector' ? 'line' as const : 'box' as const,
    }];
  }), [shapeRectsById, shapes]);

  const renderConnectorHandles = () => {
    if (readOnly) return null;
    const connector = shapes.find((shape): shape is ConnectorShape => shape.id === selectedId && shape.type === 'connector');
    if (!connector || connector.locked) return null;

    const { start, end } = getConnectorEndpointsForShapes(connector, shapeById);

    const handleRadius = 7 / scale;
    const handleStroke = 2 / scale;
    const hitRadius = Math.max(20 / scale, handleRadius + 10 / scale);

    const renderHandle = (point: Point, handle: 'start' | 'end') => (
      <Group key={`${connector.id}-${handle}`} x={point.x} y={point.y} draggable
        onDragStart={(event) => { event.cancelBubble = true; }}
        onDragMove={(event) => {
          event.cancelBubble = true;
          const dragPoint = { x: event.target.x(), y: event.target.y() };
          schedulePreview(() => {
            updateSnapPreview(connector.id, handle, dragPoint);
            updateConnectorEndpoint(connector.id, handle, dragPoint);
          });
        }}
        onDragEnd={(event) => {
          event.cancelBubble = true;
          setSnapPreview(null);
          updateConnectorEndpoint(connector.id, handle, { x: event.target.x(), y: event.target.y() }, true);
        }}
        onMouseEnter={(event) => {
          const container = event.target.getStage()?.container();
          if (container) container.style.cursor = 'grab';
        }}
        onMouseLeave={(event) => {
          const container = event.target.getStage()?.container();
          if (container) container.style.cursor = '';
        }}
      >
        {/* Invisible hit area for easier grabbing */}
        <Circle radius={hitRadius} fill="transparent"
          onClick={(event) => { event.cancelBubble = true; onSelect(connector.id); }}
          onTap={(event) => { event.cancelBubble = true; onSelect(connector.id); }}
        />
        <Circle radius={handleRadius} fill={CANVAS_HANDLE_FILL} stroke={CANVAS_HANDLE_ACCENT} strokeWidth={handleStroke} listening={false} />
      </Group>
    );

    // Curve/Straight: single control point handle
    const renderConnectorControlPoint = () => {
      const isCurve = connector.routing === 'curve';
      // Get Q position: from stored points (6 numbers) or compute midpoint
      const q = connector.points.length >= 6
        ? { x: connector.points[2], y: connector.points[3] }
        : { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };

      const cpRadius = (isCurve ? 6 : 5) / scale;
      const cpStroke = 2 / scale;
      const cpHitRadius = Math.max(22 / scale, cpRadius + 12 / scale);

      const updateControlPoint = (newPos: Point, commit = false) => {
        const current = findConnector(connector.id);
        if (!current) return;
        const rawStart = { x: current.points[0], y: current.points[1] };
        const rawEnd = { x: current.points[current.points.length - 2], y: current.points[current.points.length - 1] };
        const apply = commit ? updateShapeCommit : updateShapePreview;
        apply(connector.id, {
          routing: 'curve',
          points: [rawStart.x, rawStart.y, newPos.x, newPos.y, rawEnd.x, rawEnd.y],
        } as Partial<BoardShape>);
      };

      const resetToStraight = () => {
        const current = findConnector(connector.id);
        if (!current) return;
        const rawStart = { x: current.points[0], y: current.points[1] };
        const rawEnd = { x: current.points[current.points.length - 2], y: current.points[current.points.length - 1] };
        updateShapeCommit(connector.id, {
          routing: 'straight',
          points: [rawStart.x, rawStart.y, rawEnd.x, rawEnd.y],
        } as Partial<BoardShape>);
      };

      return (
        <Group key={`${connector.id}-cp`}>
          {/* Guide lines from endpoints to control point */}
          <Line
            points={[start.x, start.y, q.x, q.y, end.x, end.y]}
            stroke={CANVAS_HANDLE_ACCENT}
            strokeWidth={1 / scale}
            dash={[6 / scale, 4 / scale]}
            opacity={isCurve ? 0.4 : 0.2}
            listening={false}
          />
          {/* Invisible hit area for easier grabbing */}
          <Group x={q.x} y={q.y} draggable
            onDragStart={(event) => { event.cancelBubble = true; }}
            onDragMove={(event) => {
              event.cancelBubble = true;
              const dragPoint = { x: event.target.x(), y: event.target.y() };
              schedulePreview(() => updateControlPoint(dragPoint));
            }}
            onDragEnd={(event) => {
              event.cancelBubble = true;
              updateControlPoint({ x: event.target.x(), y: event.target.y() }, true);
            }}
            onMouseEnter={(event) => {
              const container = event.target.getStage()?.container();
              if (container) container.style.cursor = 'move';
            }}
            onMouseLeave={(event) => {
              const container = event.target.getStage()?.container();
              if (container) container.style.cursor = '';
            }}
          >
            <Circle
              radius={cpHitRadius}
              fill="transparent"
              onClick={(event) => {
                event.cancelBubble = true;
                if (event.evt.button !== 0) return;
                if (isCurve) {
                  lastConnectorClickRef.current = null;
                  onSelect(connector.id);
                } else trackConnectorClickRef.current(connector.id, Boolean(event.evt.shiftKey || event.evt.metaKey || event.evt.ctrlKey));
              }}
              onTap={(event) => {
                event.cancelBubble = true;
                if (isCurve) {
                  lastConnectorClickRef.current = null;
                  onSelect(connector.id);
                } else trackConnectorClickRef.current(connector.id);
              }}
              onDblClick={(event) => {
                event.cancelBubble = true;
                if (isCurve) resetToStraight();
              }}
              onDblTap={(event) => {
                event.cancelBubble = true;
                if (isCurve) resetToStraight();
              }}
            />
            {/* Visual handle - different style for straight midpoint vs curve control point */}
            <Circle
              radius={cpRadius}
              fill={isCurve ? CANVAS_HANDLE_ACCENT : CANVAS_HANDLE_FILL}
              stroke={isCurve ? CANVAS_HANDLE_FILL : CANVAS_HANDLE_ACCENT}
              strokeWidth={cpStroke}
              dash={isCurve ? undefined : [3 / scale, 2 / scale]}
              listening={false}
            />
          </Group>
        </Group>
      );
    };

    return (
      <>
        {connector.routing === 'elbow' ? null : renderConnectorControlPoint()}
        {renderHandle(start, 'start')}
        {renderHandle(end, 'end')}
      </>
    );
  };

  const renderSnapPreview = () => {
    if (!snapPreview) return null;
    const target = shapes.find((shape) => shape.id === snapPreview.targetId);
    if (!target || !hasBounds(target)) return null;

    const bounds = getShapeBounds(target);
    const x = bounds.left - 8;
    const y = bounds.top - 8;
    const width = bounds.right - bounds.left + 16;
    const height = bounds.bottom - bounds.top + 16;

    return (
      <Group listening={false}>
        <Rect x={x} y={y} width={width} height={height} stroke={CANVAS_HANDLE_ACCENT} strokeWidth={2} dash={[8, 6]} cornerRadius={12} fill="rgba(8, 145, 178, 0.07)" />
        <Circle x={snapPreview.point.x} y={snapPreview.point.y} radius={10} fill={CANVAS_HANDLE_FILL} stroke={CANVAS_HANDLE_ACCENT} strokeWidth={3} />
        <Circle x={snapPreview.point.x} y={snapPreview.point.y} radius={4} fill={CANVAS_HANDLE_ACCENT} />
      </Group>
    );
  };

  const renderAlignmentGuides = () =>
    alignmentGuides.map((guide) => (
      <Line
        key={`${guide.orientation}-${guide.position}`}
        points={
          guide.orientation === 'vertical'
            ? [guide.position, guide.start, guide.position, guide.end]
            : [guide.start, guide.position, guide.end, guide.position]
        }
        stroke={ALIGNMENT_GUIDE_COLOR}
        strokeWidth={1 / scale}
        listening={false}
      />
    ));

  // --- Commands: shared by keyboard shortcuts, the context menu and the style panel.

  /** What is drawn for each unit of the selection: single shapes, and groups as one piece. */
  const measureArrangeUnits = (ids: string[], list: BoardShape[]): ArrangeUnit[] => {
    const layer = contentLayerRef.current;
    if (!layer) return [];
    const picked = new Set(ids);
    const byUnit = new Map<string, ArrangeUnit>();
    for (const shape of list) {
      if (!picked.has(shape.id)) continue;
      // An attached connector follows the shapes it joins; it is not arranged itself.
      if (shape.type === 'connector' && (shape.startBindingId || shape.endBindingId)) continue;
      const node = shapeRefs.current[shape.id];
      if (!node) continue;
      const rect = node.getClientRect({ relativeTo: layer, skipShadow: true, skipStroke: true });
      const bounds: Bounds = {
        left: rect.x,
        right: rect.x + rect.width,
        top: rect.y,
        bottom: rect.y + rect.height,
        centerX: rect.x + rect.width / 2,
        centerY: rect.y + rect.height / 2,
      };
      const key = shape.groupId ? `group:${shape.groupId}` : shape.id;
      const unit = byUnit.get(key);
      if (unit) {
        unit.ids.push(shape.id);
        unit.bounds = unionBounds([unit.bounds, bounds]) ?? bounds;
      } else {
        byUnit.set(key, { ids: [shape.id], bounds });
      }
    }
    return [...byUnit.values()];
  };

  /** Runs a command; false when there was nothing for it to act on. */
  const runBoardCommand = (command: BoardCommand): boolean => {
    if (readOnly) return false;
    const current = latestShapes();
    const existing = new Set(current.map((shape) => shape.id));
    const ids = effectiveSelectedIds.filter((id) => existing.has(id));
    // Locked shapes can be selected (by right-click) but only copied or unlocked.
    const editable = new Set(ids.filter((id) => !lockedIds.has(id)));
    const commitIfChanged = (next: BoardShape[]) => {
      if (next === current) return false;
      commitShapes(next);
      return true;
    };
    const selectPasted = (pasted: BoardShape[]) => {
      const selectable = pasted.filter((shape) => shape.type !== 'connector').map((shape) => shape.id);
      onSelectionChange(selectable.length > 0 ? selectable : pasted.slice(0, 1).map((shape) => shape.id));
    };

    const linkedDirection: LinkedNodeDirection | undefined =
      command === 'addLinkedNodeRight' ? 'right' :
      command === 'addLinkedNodeLeft' ? 'left' :
      command === 'addLinkedNodeUp' ? 'up' :
      command === 'addLinkedNodeDown' ? 'down' : undefined;
    if (linkedDirection) {
      // Cmd/Ctrl+Arrow now creates instead of nudging, and only for one editable node.
      if (ids.length !== 1 || editable.size !== 1) return false;
      const result = createLinkedNode(current, ids[0], linkedDirection, style, { createId });
      if (!result) return false;
      commitShapes(result.shapes);
      onSelectionChange(result.selectionIds);
      const rect = { x: result.node.x, y: result.node.y, width: result.node.width, height: result.node.height };
      const nextPosition = getViewportToReveal(rect, pendingViewportRef.current ?? { scale, position }, stageSize);
      if (nextPosition) onViewportChange({ position: nextPosition });
      return true;
    }

    switch (command) {
      case 'copy':
      case 'cut': {
        const source = command === 'cut' ? [...editable] : ids;
        if (source.length === 0) return false;
        shapeClipboard.shapes = collectShapesForCopy(current, source).map((shape) => ({ ...shape, locked: undefined, ...(shape.type === 'connector' ? { points: resolveConnectorStoredPoints(shape, current) } : {}) }));
        // A cut pastes back in place; a copy lands offset from the original.
        shapeClipboard.pasteCount = command === 'cut' ? -1 : 0;
        if (command === 'cut') {
          commitShapes(current.filter((shape) => !editable.has(shape.id)));
          onSelectionChange([]);
        }
        return true;
      }
      case 'paste': {
        if (shapeClipboard.shapes.length === 0) return false;
        shapeClipboard.pasteCount += 1;
        const distance = PASTE_OFFSET * shapeClipboard.pasteCount;
        const pasted = cloneShapes(shapeClipboard.shapes, { x: distance, y: distance }, createId);
        commitShapes([...current, ...pasted]);
        selectPasted(pasted);
        return true;
      }
      case 'duplicate': {
        if (editable.size === 0) return false;
        const duplicated = cloneShapes(collectShapesForCopy(current, [...editable]), { x: PASTE_OFFSET, y: PASTE_OFFSET }, createId, current);
        commitShapes([...current, ...duplicated]);
        selectPasted(duplicated);
        return true;
      }
      case 'delete': {
        if (editable.size === 0) return false;
        const remaining = current
          .filter((shape) => !editable.has(shape.id))
          .map((shape) => {
            if (shape.frameId && editable.has(shape.frameId)) {
              const { frameId: _orphaned, ...rest } = shape;
              return rest as BoardShape;
            }
            return shape;
          });
        commitShapes(remaining);
        onSelectionChange([]);
        toast(t.shapeDeleted, {
          duration: 4000,
          action: propsRef.current.onUndo
            ? {
                label: t.undo,
                onClick: () => propsRef.current.onUndo?.(),
              }
            : undefined,
        });
        return true;
      }
      case 'frameSelection': {
        const framed = frameSelection(current, [...editable], createId, t.frameDefaultTitle);
        if (!framed) return false;
        commitShapes(framed.shapes);
        onSelectionChange([framed.frameId]);
        return true;
      }
      case 'selectAll': {
        const all = current.filter((shape) => shape.type !== 'connector' && !shape.locked).map((shape) => shape.id);
        if (all.length === 0) return false;
        onSelectionChange(all);
        return true;
      }
      case 'bringToFront':
        return commitIfChanged(enforceFrameStackingOrder(reorderShapes(current, editable, 'front')));
      case 'sendToBack':
        return commitIfChanged(enforceFrameStackingOrder(reorderShapes(current, editable, 'back')));
      case 'bringForward':
        return commitIfChanged(enforceFrameStackingOrder(reorderShapes(current, editable, 'forward')));
      case 'sendBackward':
        return commitIfChanged(enforceFrameStackingOrder(reorderShapes(current, editable, 'backward')));
      case 'group':
        return commitIfChanged(groupShapes(current, editable, createId('group')));
      case 'ungroup':
        return commitIfChanged(ungroupShapes(current, editable));
      case 'lock': {
        if (editable.size === 0) return false;
        commitShapes(current.map((shape) => (editable.has(shape.id) ? { ...shape, locked: true } : shape)));
        onSelectionChange([]);
        return true;
      }
      case 'unlock': {
        const picked = new Set(ids);
        if (!current.some((shape) => picked.has(shape.id) && shape.locked)) return false;
        commitShapes(
          current.map((shape) => {
            if (!picked.has(shape.id) || !shape.locked) return shape;
            const { locked: _locked, ...rest } = shape;
            return rest as BoardShape;
          }),
        );
        return true;
      }
      case 'toggleLock':
        return runBoardCommand(ids.some((id) => lockedIds.has(id)) ? 'unlock' : 'lock');
      case 'distributeHorizontal':
      case 'distributeVertical':
        return commitIfChanged(
          distributeShapes(current, measureArrangeUnits([...editable], current), command === 'distributeHorizontal' ? 'horizontal' : 'vertical'),
        );
      default: {
        const mode = ALIGN_MODES[command];
        return mode ? commitIfChanged(alignShapes(current, measureArrangeUnits([...editable], current), mode)) : false;
      }
    }
  };
  const runBoardCommandRef = useRef(runBoardCommand);
  runBoardCommandRef.current = runBoardCommand;

  useEffect(() => {
    if (!onRegisterCommandRunner) return undefined;
    onRegisterCommandRunner((command) => runCommandFromUiRef.current(command));
    return () => onRegisterCommandRunner(null);
  }, [onRegisterCommandRunner]);

  // Commands started from a menu or a panel have no clipboard event to write
  // to, so the marker goes through the async clipboard API (best effort).
  const runCommandFromUi = (command: BoardCommand) => {
    const handled = runBoardCommandRef.current(command);
    if (handled && (command === 'copy' || command === 'cut')) {
      void navigator.clipboard?.writeText(CLIPBOARD_MARKER).catch(() => {});
    }
  };
  const runCommandFromUiRef = useRef(runCommandFromUi);
  runCommandFromUiRef.current = runCommandFromUi;

  const viewCenter = (): Point => ({ x: (stageSize.width / 2 - position.x) / scale, y: (stageSize.height / 2 - position.y) / scale });

  const createQuickStickyAtPoint = (worldPoint: Point) => {
    if (readOnlyRef.current) return;
    const id = createId('sticky');
    const stickyShape: Extract<BoardShape, { type: 'sticky' }> = {
      id,
      type: 'sticky',
      x: worldPoint.x - 89,
      y: worldPoint.y - 60,
      width: 178,
      height: 120,
      fill: '#fde68a',
      text: t.newIdea,
      textColor: style.textColor,
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      textAlign: style.textAlign,
      verticalAlign: style.verticalAlign,
    };
    commitShapes([...latestShapes(), stickyShape]);
    selectPlaceholderRef.current = true;
    openTextEditorRef.current(stickyShape);
  };
  const createQuickStickyAtCenterRef = useRef<() => void>(() => {});
  createQuickStickyAtCenterRef.current = () => createQuickStickyAtPoint(viewCenter());

  useEffect(() => {
    if (!onRegisterQuickSticky) return undefined;
    onRegisterQuickSticky(() => createQuickStickyAtCenterRef.current());
    return () => onRegisterQuickSticky(null);
  }, [onRegisterQuickSticky]);

  /** Text copied from somewhere else becomes a bookmark, Mermaid diagram, or text shape in the middle of the view. */
  const pasteText = (text: string) => {
    const center = viewCenter();
    if (propsRef.current.onPasteSpecialText?.(text, center)) return;
    const id = createId('text');
    commitShapes([
      ...latestShapes(),
      { id, type: 'text', x: center.x - 120, y: center.y - 20, text: text.slice(0, 5000), fill: style.stroke, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign },
    ]);
    onSelectionChange([id]);
  };
  const clipboardHandlersRef = useRef({ pasteText, viewCenter });
  clipboardHandlersRef.current = { pasteText, viewCenter };

  useEffect(() => {
    if (readOnly) return undefined;

    const belongsElsewhere = (event: ClipboardEvent) => {
      const target = event.target;
      return (
        (target instanceof HTMLInputElement && !NON_TEXT_INPUT_TYPES.has(target.type)) ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable) ||
        Boolean(document.querySelector('[role="dialog"], [role="menu"]'))
      );
    };

    const handleCopyOrCut = (event: ClipboardEvent) => {
      if (belongsElsewhere(event)) return;
      if (!runBoardCommandRef.current(event.type === 'cut' ? 'cut' : 'copy')) return;
      event.clipboardData?.setData('text/plain', CLIPBOARD_MARKER);
      event.preventDefault();
    };

    const handlePaste = (event: ClipboardEvent) => {
      if (belongsElsewhere(event)) return;
      const data = event.clipboardData;

      const pastedFiles = data ? Array.from(data.files) : [];
      const pdfFiles = pastedFiles.filter((file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'));
      if (pdfFiles.length > 0 && propsRef.current.onInsertPdfFiles) {
        event.preventDefault();
        propsRef.current.onInsertPdfFiles(pdfFiles, clipboardHandlersRef.current.viewCenter());
        return;
      }
      const videoFiles = pastedFiles.filter((file) => file.type.startsWith('video/'));
      if (videoFiles.length > 0 && propsRef.current.onInsertVideoFiles) {
        event.preventDefault();
        propsRef.current.onInsertVideoFiles(videoFiles, clipboardHandlersRef.current.viewCenter());
        return;
      }
      const imageFiles = pastedFiles.filter((file) => file.type.startsWith('image/'));
      if (imageFiles.length > 0) {
        event.preventDefault();
        propsRef.current.onInsertImageFiles?.(imageFiles, clipboardHandlersRef.current.viewCenter());
        return;
      }

      const text = data?.getData('text/plain') ?? '';
      if (text === CLIPBOARD_MARKER || text.trim() === '') {
        if (runBoardCommandRef.current('paste')) event.preventDefault();
        return;
      }
      event.preventDefault();
      clipboardHandlersRef.current.pasteText(text);
    };

    window.addEventListener('copy', handleCopyOrCut);
    window.addEventListener('cut', handleCopyOrCut);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('copy', handleCopyOrCut);
      window.removeEventListener('cut', handleCopyOrCut);
      window.removeEventListener('paste', handlePaste);
    };
  }, [readOnly]);

  // Right-click acts on what is under the pointer: an unselected shape becomes
  // the selection (a locked one too, so it can be unlocked), empty canvas clears it.
  const handleStageContextMenu = (event: Konva.KonvaEventObject<PointerEvent>) => {
    if (readOnly) return;
    const id = findShapeIdForNode(event.target);
    if (id) {
      if (effectiveSelectedIds.includes(id)) return;
      if (lockedIds.has(id)) onSelectionChange([id]);
      else setSelection([id]);
    } else if (!isOverlayNode(event.target)) {
      onSelectionChange([]);
    }
  };

  const selectionSet = new Set(effectiveSelectedIds);
  const editableSelectionCount = effectiveSelectedIds.filter((id) => !lockedIds.has(id)).length;
  const contextMenuState = {
    selectionCount: effectiveSelectedIds.length,
    editableCount: editableSelectionCount,
    hasLocked: effectiveSelectedIds.some((id) => lockedIds.has(id)),
    hasGroup: hasGroupedShape(shapes, selectionSet),
    canPaste: shapeClipboard.shapes.length > 0,
  };

  // Connectors get no transformer frame, so in a multi-selection they are
  // marked with a highlight along the line instead.
  const renderSelectedConnectors = () => {
    if (effectiveSelectedIds.length < 2) return null;
    return shapes
      .filter((shape): shape is ConnectorShape => shape.type === 'connector' && selectionSet.has(shape.id))
      .map((connector) => (
        <Line
          key={`${connector.id}-selected`}
          points={connectorPointsById.get(connector.id) ?? connector.points}
          stroke={CANVAS_HANDLE_ACCENT}
          strokeWidth={connector.strokeWidth + 6 / scale}
          opacity={0.3}
          lineCap="round"
          lineJoin="round"
          bezier={connector.routing === 'curve'}
          listening={false}
        />
      ));
  };

  // Renders locked shape dashed outline + top-right 20px lock badge when a locked shape is selected (Spec §3.4)
  const renderSelectedLockedOutlines = () => {
    const lockedSelected = shapes.filter((shape) => selectionSet.has(shape.id) && shape.locked);
    if (lockedSelected.length === 0) return null;
    return lockedSelected.map((shape) => {
      const rect = shapeRectsById.get(shape.id);
      if (!rect) return null;
      const badgeSize = 20 / scale;
      const badgeX = rect.x + rect.width - badgeSize * 0.65;
      const badgeY = rect.y - badgeSize * 0.35;
      return (
        <Group key={`${shape.id}-locked-outline`} listening={false}>
          <Rect
            x={rect.x - 3 / scale}
            y={rect.y - 3 / scale}
            width={rect.width + 6 / scale}
            height={rect.height + 6 / scale}
            stroke={LOCKED_OUTLINE_COLOR}
            strokeWidth={1.5 / scale}
            dash={[6 / scale, 4 / scale]}
            cornerRadius={8 / scale}
            fill="rgba(107, 114, 128, 0.04)"
          />
          <Rect
            x={badgeX}
            y={badgeY}
            width={badgeSize}
            height={badgeSize}
            cornerRadius={badgeSize / 2}
            fill="#1f2937"
            stroke="#ffffff"
            strokeWidth={1.5 / scale}
          />
          <Rect
            x={badgeX + badgeSize * 0.28}
            y={badgeY + badgeSize * 0.46}
            width={badgeSize * 0.44}
            height={badgeSize * 0.34}
            cornerRadius={1.5 / scale}
            fill="#ffffff"
          />
          <Line
            points={[
              badgeX + badgeSize * 0.36,
              badgeY + badgeSize * 0.46,
              badgeX + badgeSize * 0.36,
              badgeY + badgeSize * 0.3,
              badgeX + badgeSize * 0.64,
              badgeY + badgeSize * 0.3,
              badgeX + badgeSize * 0.64,
              badgeY + badgeSize * 0.46,
            ]}
            stroke="#ffffff"
            strokeWidth={1.6 / scale}
            lineCap="round"
            lineJoin="round"
          />
        </Group>
      );
    });
  };

  // A light outline on the shape under the pointer, so it is clear what a
  // click or drag will act on.
  const hoverCandidate = activeTool === 'select' && hoveredId ? shapes.find((shape) => shape.id === hoveredId) : undefined;
  const hoverTarget = hoverCandidate?.locked ? undefined : hoverCandidate;
  const renderHoverHighlight = () => {
    if (!hoverTarget || hoverTarget.type === 'connector' || marquee || effectiveSelectedIds.includes(hoverTarget.id)) return null;
    const node = shapeRefs.current[hoverTarget.id];
    const layer = contentLayerRef.current;
    if (!node || !layer) return null;
    const rect = node.getClientRect({ relativeTo: layer, skipShadow: true });
    return <Rect x={rect.x} y={rect.y} width={rect.width} height={rect.height} stroke={CANVAS_HANDLE_ACCENT} strokeWidth={1.5 / scale} opacity={0.55} listening={false} />;
  };

  const selectedForRatio = effectiveSelectedIds.length === 1 ? shapes.find((shape) => shape.id === effectiveSelectedIds[0]) : undefined;
  // Images and text always resize in proportion; other shapes do with Shift.
  const keepRatio = selectedForRatio?.type === 'image' || selectedForRatio?.type === 'text';

  // Pen strokes and connectors are stored as points and do not rotate, so the
  // handle only shows when everything selected can turn.
  const canRotate =
    effectiveSelectedIds.length > 0 &&
    editableSelectionCount === effectiveSelectedIds.length &&
    shapes.every((shape) => !selectionSet.has(shape.id) || (shape.type !== 'pen' && shape.type !== 'connector'));

  const panning = activeTool === 'hand' || spacePressed;
  const canvasCursor = panning ? undefined : activeTool === 'select' ? (hoverTarget ? 'move' : 'default') : activeTool === 'text' ? 'text' : 'crosshair';

  // Renders every shape, including content outside the current viewport. The
  // content layer has no editing chrome, so export stays clean at any zoom.
  const exportPng = (): PngExportResult => {
    if (!contentLayerRef.current) return { status: 'empty' };
    flushScheduledPreview();
    flushSync(() => setRenderAllForExport(true));

    try {
      const layer = contentLayerRef.current;
      if (!layer) return { status: 'empty' };
      layer.batchDraw();
      const rects = latestShapes()
        .flatMap((shape) => {
          const node = shapeRefs.current[shape.id];
          if (!node) return [];
          const label = shape.type === 'connector' ? node.getParent()?.findOne(`.${CONNECTOR_LABEL_NODE_NAME}`) : undefined;
          return label ? [node, label] : [node];
        })
        .filter((node): node is Konva.Node => node != null)
        .map((node) => node.getClientRect());
      if (rects.length === 0) return { status: 'empty' };

      const padding = PNG_EXPORT_PADDING * scale;
      const x = Math.min(...rects.map((rect) => rect.x)) - padding;
      const y = Math.min(...rects.map((rect) => rect.y)) - padding;
      const width = Math.max(...rects.map((rect) => rect.x + rect.width)) + padding - x;
      const height = Math.max(...rects.map((rect) => rect.y + rect.height)) + padding - y;
      // 2x of the board's natural size, capped at 4096px max edge so iOS/WebKit stays OOM-safe.
      const pixelRatio = computeClampedPngExportPixelRatio(width, height, scale, PNG_EXPORT_MAX_SIDE);
      const content = layer.toCanvas({ x, y, width, height, pixelRatio });
      const output = document.createElement('canvas');
      output.width = content.width;
      output.height = content.height;
      const context = output.getContext('2d');
      if (!context) return { status: 'empty' };
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, output.width, output.height);
      context.drawImage(content, 0, 0);
      return { status: 'ok', dataUrl: output.toDataURL('image/png') };
    } catch (error) {
      // Cross-origin images without CORS taint canvases; other errors are not user-fixable.
      if (isCanvasTaintedError(error)) return { status: 'blocked' };
      throw error;
    } finally {
      flushSync(() => setRenderAllForExport(false));
    }
  };
  const exportPngRef = useRef(exportPng);
  exportPngRef.current = exportPng;

  useEffect(() => {
    if (!onRegisterPngExporter) return undefined;
    onRegisterPngExporter(() => exportPngRef.current());
    return () => onRegisterPngExporter(null);
  }, [onRegisterPngExporter]);

  // The grid is a plain CSS background tracking the viewport — far cheaper
  // than re-rendering hundreds of Konva lines while panning or zooming.
  const baseGridCell = GRID_SIZE * scale;
  const gridCell = baseGridCell < 14 ? baseGridCell * 4 : baseGridCell;
  const gridStyle: CSSProperties = {
    backgroundColor: 'var(--surface-subtle, #f7f8fa)',
    backgroundImage:
      'linear-gradient(90deg, rgba(31,41,55,0.055) 1px, transparent 1px), linear-gradient(rgba(31,41,55,0.055) 1px, transparent 1px)',
    backgroundSize: `${gridCell}px ${gridCell}px`,
    backgroundPosition: `${position.x}px ${position.y}px`,
  };

  return (
    <CanvasContextMenu disabled={readOnly} state={contextMenuState} t={t} onCommand={(command) => runCommandFromUiRef.current(command)}>
    <main
      ref={canvasRegionRef}
      className={`touch-callout-none absolute inset-0 touch-none outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-600 ${panning ? 'cursor-grab active:cursor-grabbing' : ''}`}
      style={{ ...gridStyle, cursor: canvasCursor }}
      role="region"
      aria-label={t.canvasRegion}
      aria-describedby={canvasInstructionsId}
      tabIndex={0}
      onPointerDownCapture={(event) => {
        if (event.target instanceof HTMLCanvasElement) event.currentTarget.focus({ preventScroll: true });
      }}
      onMouseDown={(event) => {
        // Keep the middle button for panning instead of the browser's autoscroll.
        if (event.button === 1) event.preventDefault();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('application/x-whiteboard-tool') || (onInsertImageFiles && event.dataTransfer.types.includes('Files'))) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={handleDrop}
      onPointerLeave={() => onCursorWorldMove?.(null)}
    >
      <Stage
        ref={stageRef}
        width={stageSize.width}
        height={stageSize.height}
        scaleX={scale}
        scaleY={scale}
        x={position.x}
        y={position.y}
        draggable={activeTool === 'hand' || spacePressed}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onContextMenu={handleStageContextMenu}
        onWheel={handleWheel}
        onDragStart={handleStageDragStart}
        onDragMove={handleStageDragMove}
        onDragEnd={handleStageDragEnd}
      >
        <Layer ref={contentLayerRef}>
          {visibleShapes.map((shape) => (
            <ShapeNode
              key={shape.id}
              shape={shape}
              draggable={activeTool === 'select' && !shape.locked}
              showText={shouldRenderEditableShapeText(shape.id, textEditor)}
              image={shape.type === 'image' ? loadedImages[shape.id] : undefined}
              connectorPoints={shape.type === 'connector' ? connectorPointsById.get(shape.id) : undefined}
              erasing={erasingIds.has(shape.id)}
              dimmed={diffDimActive && !diffHighlightedShapeIds?.has(shape.id)}
              resourceSummary={shape.type === 'resource' ? resourceSummaries?.get(shape.resourceId) : undefined}
              resourceLabel={shape.type === 'resource' ? shape.resourceKind === 'slides' ? t.arrangeSlides : t.openMap : undefined}
              emptyArticleText={t.emptyArticle}
              openArticleText={t.doubleClickOpenArticle}
              callbacks={shapeCallbacks}
            />
          ))}
        </Layer>
        {/* A separate layer keeps hover and selection chrome from redrawing board content. */}
        <Layer>
          <Group ref={overlayGroupRef}>
            {renderAlignmentGuides()}
            {renderHoverHighlight()}
            {renderSelectedLockedOutlines()}
            {renderSelectedConnectors()}
            {marquee ? (
              <Rect
                x={marquee.x}
                y={marquee.y}
                width={marquee.width}
                height={marquee.height}
                fill="rgba(8, 145, 178, 0.08)"
                stroke={CANVAS_HANDLE_ACCENT}
                strokeWidth={1 / scale}
                listening={false}
              />
            ) : null}
            {renderSnapPreview()}
            {renderConnectorHandles()}
            {readOnly ? null : (
              <Transformer
                ref={transformerRef}
                rotateEnabled={canRotate}
                rotationSnaps={shiftHeld ? ROTATION_SNAPS_SHIFT : ROTATION_SNAPS}
                rotationSnapTolerance={shiftHeld ? 7.5 : 3}
                rotateAnchorOffset={isTouch ? 36 : 28}
                keepRatio={keepRatio}
                resizeEnabled={editableSelectionCount === effectiveSelectedIds.length && editableSelectionCount > 0}
                borderStroke={CANVAS_HANDLE_ACCENT}
                anchorFill={CANVAS_HANDLE_FILL}
                anchorStroke={CANVAS_HANDLE_ACCENT}
                anchorStrokeWidth={isTouch ? 1.5 : 1}
                anchorSize={isTouch ? 12 : 9}
                anchorCornerRadius={isTouch ? 3 : 1}
                anchorStyleFunc={(anchor) => {
                  anchor.strokeWidth(isTouch ? 1.5 : 1);
                  anchor.hitStrokeWidth(isTouch ? 32 : 4);
                }}
              />
            )}
          </Group>
        </Layer>
      </Stage>
      <p id={canvasInstructionsId} className="sr-only">{t.canvasInstructions}</p>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {t.tools[activeTool]}. {effectiveSelectedIds.length === 0 ? t.noShapesSelected : `${effectiveSelectedIds.length} ${t.shapesSelected}`}
      </div>

      {/* Zoom Capsule + Collapsible Minimap (<1024px) vs Desktop Minimap (>=1024px) */}
      {isCompactWorkspace ? (
        <div
          data-slot="compact-zoom-capsule-region"
          className="fixed right-3 z-[50] flex flex-col items-end gap-2"
          style={{
            bottom: `calc(${compactBottomOffsetPx}px + max(8px, var(--safe-bottom)) + 12px)`,
          }}
        >
          {minimapOpen && shapes.length > 0 ? (
            <CanvasMinimap
              items={minimapItems}
              viewport={worldViewport}
              label={t.canvasMinimap}
              navigationHint={t.minimapNavigationHint}
              className="!w-[148px] glass-panel"
              onNavigate={(center) => {
                scheduleViewportUpdate({
                  scale,
                  position: {
                    x: stageSize.width / 2 - center.x * scale,
                    y: stageSize.height / 2 - center.y * scale,
                  },
                });
              }}
            />
          ) : null}

          {zoomMenuOpen ? (
            <div
              role="menu"
              aria-label={t.zoomMenuLabel}
              data-slot="compact-zoom-popover"
              className="glass-strong z-[120] flex min-w-44 flex-col gap-0.5 rounded-[14px] border border-[color:var(--line-strong)] p-1.5"
              onPointerDown={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  runViewCommand('zoomToFit');
                  setZoomMenuOpen(false);
                }}
                className="flex min-h-11 items-center gap-2.5 rounded-[10px] px-3 text-left text-xs font-bold text-[color:var(--ink)] hover:bg-[color:var(--surface-hover)]"
              >
                <Maximize2 size={15} />
                <span>{t.zoomFitScreen}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  runViewCommand('zoomReset');
                  setZoomMenuOpen(false);
                }}
                className="flex min-h-11 items-center gap-2.5 rounded-[10px] px-3 text-left text-xs font-bold text-[color:var(--ink)] hover:bg-[color:var(--surface-hover)]"
              >
                <RotateCcw size={15} />
                <span>{t.zoomReset100}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMinimapOpen((open) => !open);
                  setZoomMenuOpen(false);
                }}
                className="flex min-h-11 items-center gap-2.5 rounded-[10px] px-3 text-left text-xs font-bold text-[color:var(--ink)] hover:bg-[color:var(--surface-hover)]"
              >
                <MapIcon size={15} />
                <span>{minimapOpen ? t.hideMinimap : t.showMinimap}</span>
              </button>
            </div>
          ) : null}

          <button
            type="button"
            data-slot="compact-zoom-capsule"
            aria-label={t.zoomMenuLabel}
            aria-expanded={zoomMenuOpen}
            onClick={() => setZoomMenuOpen((open) => !open)}
            className="relative flex min-h-11 min-w-11 items-center justify-center"
          >
            <span className="glass-panel inline-flex h-9 items-center justify-center rounded-full border border-[color:var(--line)] px-3 text-xs font-bold text-[color:var(--ink)] transition-transform active:scale-95">
              {Math.round(scale * 100)}%
            </span>
          </button>
        </div>
      ) : (
        <div className="absolute bottom-4 right-4 z-[50] flex flex-col items-end gap-2">
          {minimapOpen && shapes.length > 0 ? (
            <CanvasMinimap
              items={minimapItems}
              viewport={worldViewport}
              label={t.canvasMinimap}
              navigationHint={t.minimapNavigationHint}
              onNavigate={(center) => {
                scheduleViewportUpdate({
                  scale,
                  position: {
                    x: stageSize.width / 2 - center.x * scale,
                    y: stageSize.height / 2 - center.y * scale,
                  },
                });
              }}
            />
          ) : null}
          <button
            type="button"
            className={`glass-panel flex items-center justify-center rounded-lg text-slate-600 transition-colors hover:text-[color:var(--theme)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-600 dark:text-slate-300 ${
              isTouch ? 'size-11' : 'size-9'
            }`}
            aria-label={minimapOpen ? t.hideMinimap : t.showMinimap}
            aria-pressed={minimapOpen}
            title={minimapOpen ? t.hideMinimap : t.showMinimap}
            onClick={() => setMinimapOpen((open) => !open)}
          >
            <MapIcon size={17} />
          </button>
        </div>
      )}

      {/* Touch Long-Press Context Menu (z-120, >=44px rows) */}
      {touchContextMenu && !readOnly ? (() => {
        const hasTargetShape = Boolean(touchContextMenu.shapeId);
        const targetLocked = Boolean(touchContextMenu.shapeId && lockedIds.has(touchContextMenu.shapeId));
        const menuW = 200;
        const clampedLeft = Math.min(Math.max(12, touchContextMenu.x - menuW / 2), Math.max(12, window.innerWidth - menuW - 12));
        const clampedTop = Math.min(Math.max(64, touchContextMenu.y - 24), Math.max(64, window.innerHeight - 280));
        const rowClass =
          'flex min-h-11 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-sm font-semibold text-[color:var(--ink)] hover:bg-[color:var(--surface-hover)]';

        return (
          <div
            role="menu"
            data-slot="touch-long-press-menu"
            style={{ left: `${Math.round(clampedLeft)}px`, top: `${Math.round(clampedTop)}px`, width: `${menuW}px` }}
            className="glass-strong fixed z-[120] flex flex-col gap-0.5 rounded-[14px] border border-[color:var(--line-strong)] p-1.5 animate-in fade-in-0 zoom-in-95 duration-150"
            onPointerDown={(event) => event.stopPropagation()}
          >
            {hasTargetShape ? (
              <>
                {!targetLocked ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={rowClass}
                    onClick={() => {
                      runCommandFromUiRef.current('duplicate');
                      setTouchContextMenu(null);
                    }}
                  >
                    <CopyPlus size={16} />
                    <span>{t.commandLabels.duplicate}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className={rowClass}
                  onClick={() => {
                    runCommandFromUiRef.current('copy');
                    setTouchContextMenu(null);
                  }}
                >
                  <Copy size={16} />
                  <span>{t.commandLabels.copy}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={rowClass}
                  onClick={() => {
                    runCommandFromUiRef.current(targetLocked ? 'unlock' : 'lock');
                    setTouchContextMenu(null);
                  }}
                >
                  {targetLocked ? <LockOpen size={16} /> : <Lock size={16} />}
                  <span>{targetLocked ? t.commandLabels.unlock : t.commandLabels.lock}</span>
                </button>
                {!targetLocked ? (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      className={rowClass}
                      onClick={() => {
                        runCommandFromUiRef.current('bringToFront');
                        setTouchContextMenu(null);
                      }}
                    >
                      <ArrowUpToLine size={16} />
                      <span>{t.commandLabels.bringToFront}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={rowClass}
                      onClick={() => {
                        runCommandFromUiRef.current('sendToBack');
                        setTouchContextMenu(null);
                      }}
                    >
                      <ArrowDownToLine size={16} />
                      <span>{t.commandLabels.sendToBack}</span>
                    </button>
                    <div className="my-0.5 h-px bg-[color:var(--line)]" />
                    <button
                      type="button"
                      role="menuitem"
                      className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-3 text-left text-sm font-semibold text-[#e11d48] transition-colors hover:bg-rose-500/10 active:bg-rose-500/15 dark:text-rose-400"
                      onClick={() => {
                        runCommandFromUiRef.current('delete');
                        setTouchContextMenu(null);
                      }}
                    >
                      <Trash2 size={16} />
                      <span>{t.commandLabels.delete}</span>
                    </button>
                  </>
                ) : null}
              </>
            ) : (
              <>
                {contextMenuState.canPaste ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={rowClass}
                    onClick={() => {
                      runCommandFromUiRef.current('paste');
                      setTouchContextMenu(null);
                    }}
                  >
                    <ClipboardPaste size={16} />
                    <span>{t.commandLabels.paste}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className={rowClass}
                  onClick={() => {
                    const pt = touchContextMenu.worldPoint;
                    setTouchContextMenu(null);
                    createQuickStickyAtPoint(pt);
                  }}
                >
                  <StickyNote size={16} />
                  <span>{t.touchContextNewSticky}</span>
                </button>
              </>
            )}
          </div>
        );
      })() : null}
      {/* Empty canvas hint — shown when no shapes exist and no tool is active */}
      {shapes.length === 0 && activeTool === 'select' && !textEditor ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl glass-subtle px-5 py-3">
            <MousePointer2 size={16} className="shrink-0 text-slate-400" />
            <span className="text-sm font-semibold text-slate-500">{t.canvasEmptyHint}</span>
          </div>
        </div>
      ) : null}
      {textEditor ? (() => {
        const editingShape = shapes.find((s) => s.id === textEditor.shapeId);
        let dynamicHeight = textEditor.height;
        if (editingShape) {
          if ('height' in editingShape) {
            dynamicHeight = Math.max(72, Math.abs(editingShape.height) - 28) * scale;
          } else if (editingShape.type === 'text') {
            const textHeight = estimateMarkdownTextHeight(
              textEditor.value,
              420,
              editingShape.fontSize,
              editingShape.textColor ?? editingShape.fill
            );
            dynamicHeight = Math.max(120, textHeight) * scale;
          }
        }
        const editingConnector = editingShape?.type === 'connector';
        const dynamicStyle = {
          ...getTextEditorTextareaStyle({ ...textEditor, height: dynamicHeight }, scale),
          ...(editingConnector ? { textAlign: 'center' as const, backgroundColor: '#f7f8fa', borderRadius: 6, padding: 6 } : {}),
        };
        return (
          <Textarea
            ref={textEditorElementRef}
            className={textEditorTextareaClassName}
            value={textEditor.value}
            autoFocus
            style={dynamicStyle}
            onChange={(event) => {
              const nextValue = event.target.value;
              setTextEditor({ ...textEditor, value: nextValue });
              previewShapes(applyTextToShapes(latestShapes(), textEditor.shapeId, nextValue));
            }}
            onBlur={commitTextEditor}
            onContextMenu={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                if (originalTextRef.current !== null) {
                  previewShapes(applyTextToShapes(latestShapes(), textEditor.shapeId, originalTextRef.current));
                }
                previewShapesRef.current = null;
                originalTextRef.current = null;
                originalHeightRef.current = null;
                setTextEditor(null);
              }
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault();
                commitTextEditor();
              }
            }}
          />
        );
      })() : null}
    </main>
    </CanvasContextMenu>
  );
}
