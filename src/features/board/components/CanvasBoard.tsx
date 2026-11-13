import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Circle, Group, Layer, Line, Rect, Stage, Transformer } from 'react-konva';
import type Konva from 'konva';
import { MousePointer2 } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { showToast } from '@/lib/notifications';
import type { BoardShape, Point, Tool } from '@/types';
import { GRID_SIZE, MAX_SCALE, MIN_SCALE, createId, getConnectorEndpointsForShapes, getPointer, getRenderedBounds, getShapeBounds, hasPosition, hasBounds, movePositionedShapeInShapes, translateConnectorPoints, getCardinalSide, getCardinalPointForSide, getConnectorPointsForShapes } from '../canvasGeometry';
import type { ConnectorShape } from '../canvasGeometry';
import type { CanvasBoardProps, EditableShape, SnapPreview, TextEditorState } from '../types';
import { updateShapeTextAndAutoHeight, estimateMarkdownTextHeight } from '../textSizing';
import { ShapeNode } from './ShapeNode';
import type { ShapeNodeCallbacks } from './ShapeNode';
import { computeAlignmentSnap } from '../alignmentSnap';
import type { AlignmentGuide } from '../alignmentSnap';
import { commandForKey, toolForKey } from '../canvasShortcuts';
import { cloneShapes, collectShapesForCopy } from '../shapeClipboard';

/** Fixed accent for canvas selection handles — intentionally distinct from user
 *  content and the theme accent so handles never blend into drawn shapes. */
const CANVAS_HANDLE_ACCENT = '#0891b2';
const CANVAS_HANDLE_FILL = '#ffffff';
const ALIGNMENT_GUIDE_COLOR = '#f43f5e';
/** Screen pixels within which a dragged shape snaps to another shape's edge or center. */
const ALIGNMENT_SNAP_DISTANCE = 6;
const PASTE_OFFSET = 24;
const PNG_EXPORT_PADDING = 32;
const PNG_EXPORT_MAX_SIDE = 8000;

// Shared by every board in this tab, so shapes can be copied from one board
// and pasted into another.
const shapeClipboard: { shapes: BoardShape[]; pasteCount: number } = { shapes: [], pasteCount: 0 };

export const textEditorTextareaClassName =
  'fixed z-30 resize-none rounded-none border-0 bg-transparent p-0 text-slate-700 shadow-none outline-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent';

export function shouldRenderEditableShapeText(shapeId: string, editor: Pick<TextEditorState, 'shapeId'> | null) {
  return editor?.shapeId !== shapeId;
}

export function shouldShowTransformerForShape(shapeId: string | undefined, shapeType: BoardShape['type'] | undefined, editor: Pick<TextEditorState, 'shapeId'> | null) {
  return Boolean(shapeId && shapeType && shapeType !== 'connector' && editor?.shapeId !== shapeId);
}

export function getTextEditorTextareaStyle(textEditor: Pick<TextEditorState, 'x' | 'y' | 'width' | 'height' | 'color' | 'fontFamily' | 'fontSize'>, scale: number): CSSProperties {
  return {
    left: textEditor.x,
    top: textEditor.y,
    width: textEditor.width,
    height: textEditor.height,
    color: textEditor.color,
    fontFamily: textEditor.fontFamily,
    fontSize: `${Math.max(14, textEditor.fontSize * scale)}px`,
    backgroundColor: 'transparent',
    border: 0,
    borderRadius: 0,
    boxShadow: 'none',
  };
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
  selectedId,
  style,
  t,
  onShapesChange,
  onShapesPreview,
  onSelect,
  scale,
  position,
  onViewportChange,
  onArticleOpen,
  onToolChange,
  readOnly = false,
  onUndo,
  onRedo,
  onRegisterPngExporter,
}: CanvasBoardProps) {
  const activeTool: Tool = readOnly ? 'hand' : activeToolProp;
  const stageRef = useRef<Konva.Stage>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const contentLayerRef = useRef<Konva.Layer>(null);
  const overlayGroupRef = useRef<Konva.Group>(null);
  const shapeRefs = useRef<Record<string, Konva.Node | null>>({});
  const [loadedImages, setLoadedImages] = useState<Record<string, HTMLImageElement>>({});
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [multiSelectedIds, setMultiSelectedIds] = useState<string[]>([]);
  const [snapPreview, setSnapPreview] = useState<SnapPreview | null>(null);
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);
  const alignmentGuidesKeyRef = useRef('');
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const [stageSize, setStageSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const textEditorElementRef = useRef<HTMLTextAreaElement | null>(null);
  const originalTextRef = useRef<string | null>(null);
  const originalHeightRef = useRef<number | null>(null);
  const pendingImagesRef = useRef<Set<string>>(new Set());

  // Gesture state lives in refs: drafts and per-frame previews must not depend
  // on React render timing.
  const draftIdRef = useRef<string | null>(null);
  const penDraftPointsRef = useRef<number[] | null>(null);
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  const previewShapesRef = useRef<BoardShape[] | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const pendingPreviewApplyRef = useRef<(() => void) | null>(null);
  const pendingViewportRef = useRef<{ scale: number; position: Point } | null>(null);
  const viewportRafRef = useRef<number | null>(null);

  const propsRef = useRef({ onShapesChange, onShapesPreview, onSelect, onToolChange, onArticleOpen, onViewportChange, onUndo, onRedo });
  propsRef.current = { onShapesChange, onShapesPreview, onSelect, onToolChange, onArticleOpen, onViewportChange, onUndo, onRedo };
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;

  // Multi-select: effective IDs are either the explicit multi-selection (Cmd+A)
  // or the single parent-managed selection.
  const effectiveSelectedIds = useMemo(
    () => multiSelectedIds.length > 0 ? multiSelectedIds : (selectedId ? [selectedId] : []),
    [multiSelectedIds, selectedId],
  );

  // Clear multi-select on any single-click selection.
  const selectSingle = useCallback((id?: string) => {
    setMultiSelectedIds([]);
    onSelect(id);
  }, [onSelect]);

  // During a gesture the props.shapes can lag one frame behind the last
  // preview, so event handlers always read through here.
  const latestShapes = useCallback(() => previewShapesRef.current ?? shapesRef.current, []);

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

  const commitShapes = useCallback((nextShapes: BoardShape[]) => {
    cancelScheduledPreview();
    previewShapesRef.current = null;
    propsRef.current.onShapesChange(nextShapes);
  }, [cancelScheduledPreview]);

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

  useEffect(() => () => {
    if (previewRafRef.current !== null) cancelAnimationFrame(previewRafRef.current);
    if (viewportRafRef.current !== null) cancelAnimationFrame(viewportRafRef.current);
  }, []);

  useEffect(() => {
    const handleResize = () => setStageSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!textEditor) return;

    const element = textEditorElementRef.current;
    if (!element) return;

    const selectionEnd = getTextEditorSelectionEnd(textEditor.value);
    element.focus();
    element.setSelectionRange(selectionEnd, selectionEnd);
  }, [textEditor?.shapeId]);

  useEffect(() => {
    if (!transformerRef.current) return;

    // Multi-select: show transformer around all selected nodes
    const nodes = effectiveSelectedIds
      .map((id) => {
        const shape = shapes.find((s) => s.id === id);
        if (!shape || !shouldShowTransformerForShape(id, shape.type, textEditor)) return null;
        return shapeRefs.current[id];
      })
      .filter((n): n is Konva.Node => n != null);

    if (nodes.length > 0) {
      transformerRef.current.nodes(nodes);
      transformerRef.current.getLayer()?.batchDraw();
    } else {
      transformerRef.current.nodes([]);
    }
  }, [effectiveSelectedIds, shapes, textEditor]);

  useEffect(() => {
    shapes.forEach((shape) => {
      if (shape.type !== 'image' || loadedImages[shape.id] || pendingImagesRef.current.has(shape.id)) return;

      pendingImagesRef.current.add(shape.id);
      const image = new window.Image();
      image.onload = () => {
        pendingImagesRef.current.delete(shape.id);
        setLoadedImages((current) => ({ ...current, [shape.id]: image }));
      };
      image.onerror = () => {
        pendingImagesRef.current.delete(shape.id);
      };
      image.src = shape.src;
    });
  }, [loadedImages, shapes]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (readOnly) return;
      const target = event.target;
      const isEditingText =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable);

      if (!isEditingText && event.code === 'Space') {
        event.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (isEditingText) return;
      // A modal owns the keyboard while it is open.
      if (document.querySelector('[role="dialog"]')) return;

      const command = commandForKey(event);
      if (command === 'undo' || command === 'redo') {
        event.preventDefault();
        setMultiSelectedIds([]);
        (command === 'undo' ? propsRef.current.onUndo : propsRef.current.onRedo)?.();
        return;
      }

      const selectPasted = (pasted: BoardShape[]) => {
        const selectable = pasted.filter((shape) => shape.type !== 'connector').map((shape) => shape.id);
        if (selectable.length > 1) {
          setMultiSelectedIds(selectable);
          onSelect(selectable[0]);
        } else {
          selectSingle(selectable[0] ?? pasted[0]?.id);
        }
      };

      if (command === 'copy' || command === 'cut') {
        if (effectiveSelectedIds.length === 0) return;
        event.preventDefault();
        shapeClipboard.shapes = collectShapesForCopy(shapes, effectiveSelectedIds);
        // A cut pastes back in place; a copy lands offset from the original.
        shapeClipboard.pasteCount = command === 'cut' ? -1 : 0;
        if (command === 'cut') {
          const removed = new Set(effectiveSelectedIds);
          onShapesChange(shapes.filter((shape) => !removed.has(shape.id)));
          selectSingle(undefined);
        }
        return;
      }

      if (command === 'paste') {
        if (shapeClipboard.shapes.length === 0) return;
        event.preventDefault();
        shapeClipboard.pasteCount += 1;
        const distance = PASTE_OFFSET * shapeClipboard.pasteCount;
        const pasted = cloneShapes(shapeClipboard.shapes, { x: distance, y: distance }, createId);
        onShapesChange([...shapes, ...pasted]);
        selectPasted(pasted);
        return;
      }

      if (command === 'duplicate') {
        // Always claimed: the browser default (bookmark this page) is never wanted here.
        event.preventDefault();
        if (effectiveSelectedIds.length === 0) return;
        const duplicated = cloneShapes(collectShapesForCopy(shapes, effectiveSelectedIds), { x: PASTE_OFFSET, y: PASTE_OFFSET }, createId);
        onShapesChange([...shapes, ...duplicated]);
        selectPasted(duplicated);
        return;
      }

      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key === 'Escape') {
          selectSingle(undefined);
          propsRef.current.onToolChange?.('select');
          return;
        }
        const tool = event.key.length === 1 ? toolForKey(event.key) : undefined;
        if (tool) {
          event.preventDefault();
          propsRef.current.onToolChange?.(tool);
          return;
        }
      }

      // Cmd/Ctrl+A: select all shapes
      if ((event.metaKey || event.ctrlKey) && event.key === 'a') {
        event.preventDefault();
        const allIds = shapes.filter((s) => s.type !== 'connector').map((s) => s.id);
        if (allIds.length === 0) return;
        setMultiSelectedIds(allIds);
        onSelect(allIds[0]);
        return;
      }

      // Tab / Shift+Tab: cycle selection through shapes
      if (event.key === 'Tab' && shapes.length > 0) {
        event.preventDefault();
        const selectableShapes = shapes.filter((s) => s.type !== 'connector');
        if (selectableShapes.length === 0) return;
        const currentIndex = selectedId ? selectableShapes.findIndex((s) => s.id === selectedId) : -1;
        const nextIndex = event.shiftKey
          ? (currentIndex <= 0 ? selectableShapes.length - 1 : currentIndex - 1)
          : (currentIndex + 1) % selectableShapes.length;
        selectSingle(selectableShapes[nextIndex].id);
        return;
      }

      const ids = effectiveSelectedIds;
      const idSet = new Set(ids);

      // Arrow keys: nudge all selected shapes (1px, or 10px with Shift)
      if (ids.length > 0 && (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
        const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
        onShapesChange(
          shapes.map((s) => {
            if (!idSet.has(s.id)) return s;
            if (hasPosition(s)) return { ...s, x: s.x + dx, y: s.y + dy } as BoardShape;
            if ('points' in s) return { ...s, points: translateConnectorPoints(s.points, dx, dy) } as BoardShape;
            return s;
          }),
        );
        return;
      }

      // Delete / Backspace: remove all selected shapes with undo hint
      if (ids.length > 0 && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        onShapesChange(shapes.filter((shape) => !idSet.has(shape.id)));
        selectSingle(undefined);
        showToast(t.shapeDeleted, 'info');
        return;
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        setSpacePressed(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [effectiveSelectedIds, onSelect, onShapesChange, readOnly, selectSingle, selectedId, shapes, t.shapeDeleted]);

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
        penDraftPointsRef.current = [...penPoints];
        previewShapes([...current, shape]);
      } else {
        commitShapes([...current, shape]);
      }
      return;
    }

    if (tool === 'connector') {
      const id = createId('connector');
      const snapTarget = findSnapTarget(point);
      const startBindingId = snapTarget?.id;
      const startBindingPoint = snapTarget && hasBounds(snapTarget) ? getCardinalSide(snapTarget, point) : undefined;
      const shape: BoardShape = {
        id,
        type: 'connector',
        points: mode === 'drop' ? [point.x - 80, point.y, point.x + 80, point.y] : [point.x, point.y, point.x + 1, point.y + 1],
        stroke: style.stroke,
        strokeWidth: style.strokeWidth,
        routing: style.connectorRouting,
        lineStyle: style.lineStyle,
        arrowHead: style.connectorArrowHead,
        startBindingId,
        startBindingPoint,
      };
      if (mode === 'draw') {
        draftIdRef.current = id;
        previewShapes([...current, shape]);
      } else {
        commitShapes([...current, shape]);
        onToolChange?.('select');
      }
      return;
    }

    if (tool === 'rectangle' || tool === 'ellipse') {
      const id = createId(tool);
      const width = mode === 'drop' ? 220 : 1;
      const height = mode === 'drop' ? 132 : 1;
      const shape: BoardShape = { id, type: tool, x: point.x - (mode === 'drop' ? width / 2 : 0), y: point.y - (mode === 'drop' ? height / 2 : 0), width, height, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign, ...common };
      if (mode === 'draw') {
        draftIdRef.current = id;
        previewShapes([...current, shape]);
      } else {
        commitShapes([...current, shape]);
        onToolChange?.('select');
      }
      onSelect(id);
      return;
    }

    if (tool === 'sticky') {
      const id = createId('sticky');
      commitShapes([...current, { id, type: 'sticky', x: point.x - 80, y: point.y - 48, width: 178, height: 120, fill: '#fde68a', text: t.newIdea, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign }]);
      onSelect(id);
      onToolChange?.('select');
      return;
    }

    if (tool === 'text') {
      const id = createId('text');
      const newTextShape = { id, type: 'text' as const, x: point.x, y: point.y, text: t.newText, fill: style.stroke, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign };
      commitShapes([...current, newTextShape]);
      onSelect(id);
      setTimeout(() => openTextEditor(newTextShape), 0);
      onToolChange?.('select');
      return;
    }
  };

  const updateConnectorEndpoint = (connectorId: string, handle: 'start' | 'end', point: Point, commit = false) => {
    const connector = findConnector(connectorId);
    if (!connector) return;

    const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
    const snapTarget = commit ? findSnapTarget(point, handle === 'start' ? connector.endBindingId : connector.startBindingId) : undefined;
    const side = snapTarget && hasBounds(snapTarget) ? getCardinalSide(snapTarget, point) : undefined;
    const nextPoint = snapTarget && hasBounds(snapTarget) && side ? getCardinalPointForSide(snapTarget, side) : point;

    // Preserve interior control points (if any)
    const storedInterior = connector.points.length > 4 ? connector.points.slice(2, -2) : [];

    const apply = commit ? updateShapeCommit : updateShapePreview;
    apply(connector.id, {
      points: handle === 'start'
        ? [nextPoint.x, nextPoint.y, ...storedInterior, rawEnd.x, rawEnd.y]
        : [rawStart.x, rawStart.y, ...storedInterior, nextPoint.x, nextPoint.y],
      ...(handle === 'start'
        ? { startBindingId: snapTarget?.id, startBindingPoint: side }
        : { endBindingId: snapTarget?.id, endBindingPoint: side }),
    } as Partial<BoardShape>);
  };

  const updateSnapPreview = (connectorId: string, handle: 'start' | 'end', point: Point) => {
    const connector = findConnector(connectorId);
    if (!connector) return;

    const snapTarget = findSnapTarget(point, handle === 'start' ? connector.endBindingId : connector.startBindingId);
    if (!snapTarget || !hasBounds(snapTarget)) {
      setSnapPreview(null);
      return;
    }

    const side = getCardinalSide(snapTarget, point);
    setSnapPreview({
      targetId: snapTarget.id,
      point: getCardinalPointForSide(snapTarget, side),
    });
  };

  const handlePointerDown = (event: Konva.KonvaEventObject<PointerEvent>) => {
    const stage = stageRef.current;
    if (!stage) return;

    // Any pointer interaction clears multi-select (Cmd+A)
    if (multiSelectedIds.length > 0) setMultiSelectedIds([]);

    const clickedCanvas = event.target === stage;
    if (activeTool === 'select' && !spacePressed && clickedCanvas) {
      onSelect(undefined);
      return;
    }

    if (activeTool === 'hand' || spacePressed) {
      stage.draggable(true);
      return;
    }

    const point = getPointer(stage);
    if (clickedCanvas && activeTool !== 'select') {
      addShape(point);
    }
  };

  const handlePointerMove = () => {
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
      const snapTarget = findSnapTarget(point, draft.startBindingId);
      const bounded = snapTarget && hasBounds(snapTarget) ? snapTarget : undefined;
      const side = bounded ? getCardinalSide(bounded, point) : undefined;
      const endPoint = bounded && side ? getCardinalPointForSide(bounded, side) : point;
      schedulePreview(() => {
        setSnapPreview(bounded ? { targetId: bounded.id, point: endPoint } : null);
        previewShapes(
          latestShapes().map((shape) =>
            shape.id === draftId && shape.type === 'connector'
              ? { ...shape, points: [shape.points[0], shape.points[1], endPoint.x, endPoint.y], endBindingId: bounded?.id, endBindingPoint: side }
              : shape,
          ),
        );
      });
      return;
    }

    if (draft.type === 'rectangle' || draft.type === 'ellipse') {
      schedulePreview(() => {
        previewShapes(
          latestShapes().map((shape) =>
            shape.id === draftId && (shape.type === 'rectangle' || shape.type === 'ellipse')
              ? { ...shape, width: point.x - shape.x, height: point.y - shape.y }
              : shape,
          ),
        );
      });
    }
  };

  const handlePointerUp = () => {
    stageRef.current?.draggable(activeTool === 'hand' || spacePressed);
    if (draftIdRef.current) {
      flushScheduledPreview();
      if (previewShapesRef.current) {
        commitShapes(previewShapesRef.current);
      }
      if (activeTool !== 'pen') {
        onToolChange?.('select');
      }
    }
    setSnapPreview(null);
    draftIdRef.current = null;
    penDraftPointsRef.current = null;
  };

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

      const factor = getWheelZoomFactor(deltaY);
      const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current.scale * factor));
      if (nextScale === current.scale) return;

      const mousePointTo = {
        x: (pointer.x - current.position.x) / current.scale,
        y: (pointer.y - current.position.y) / current.scale,
      };

      scheduleViewportUpdate({
        scale: nextScale,
        position: {
          x: pointer.x - mousePointTo.x * nextScale,
          y: pointer.y - mousePointTo.y * nextScale,
        },
      });
      return;
    }

    const panX = shiftKey && deltaX === 0 ? deltaY : deltaX;
    const panY = shiftKey && deltaX === 0 ? 0 : deltaY;
    scheduleViewportUpdate({
      scale: current.scale,
      position: { x: current.position.x - panX, y: current.position.y - panY },
    });
  };

  const handleStageDragMove = (event: Konva.KonvaEventObject<DragEvent>) => {
    if (event.target !== stageRef.current) return;
    scheduleViewportUpdate({ scale, position: event.target.position() });
  };

  const handleStageDragEnd = (event: Konva.KonvaEventObject<DragEvent>) => {
    if (event.target !== stageRef.current) return;
    cancelScheduledViewportUpdate();
    onViewportChange({ position: event.target.position() });
  };

  const getCanvasPointFromClient = (clientX: number, clientY: number): Point => ({
    x: (clientX - position.x) / scale,
    y: (clientY - position.y) / scale,
  });

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (readOnly) return;
    const tool = event.dataTransfer.getData('application/x-whiteboard-tool') as Tool;
    if (!tool || tool === 'select' || tool === 'hand') return;

    addShape(getCanvasPointFromClient(event.clientX, event.clientY), tool, 'drop');
  };

  const openTextEditor = (shape: EditableShape) => {
    originalTextRef.current = shape.text ?? '';
    originalHeightRef.current = 'height' in shape ? shape.height : null;
    const width = shape.type === 'text' ? 420 : Math.max(120, Math.abs(shape.width) - 28);
    const height = shape.type === 'text' ? 120 : Math.max(72, Math.abs(shape.height) - 28);
    const x = (shape.x + (shape.type === 'text' ? 0 : 14)) * scale + position.x;
    const y = (shape.y + (shape.type === 'text' ? 0 : 14)) * scale + position.y;

    setTextEditor({
      shapeId: shape.id,
      value: shape.text ?? '',
      x,
      y,
      width: width * scale,
      height: height * scale,
      color: 'textColor' in shape ? shape.textColor ?? ('fill' in shape ? shape.fill : '#334155') : '#334155',
      fontFamily: 'fontFamily' in shape ? shape.fontFamily ?? 'Inter, ui-sans-serif, system-ui' : 'Inter, ui-sans-serif, system-ui',
      fontSize: 'fontSize' in shape ? shape.fontSize ?? 18 : 18,
    });
    onSelect(shape.id);
  };

  const openTextEditorRef = useRef(openTextEditor);
  openTextEditorRef.current = openTextEditor;

  const applyTextToShapes = (shapesList: BoardShape[], shapeId: string, text: string) =>
    shapesList.map((shape) =>
      shape.id === shapeId && (shape.type === 'sticky' || shape.type === 'text' || shape.type === 'rectangle' || shape.type === 'ellipse')
        ? updateShapeTextAndAutoHeight(shape, text, originalHeightRef.current ?? undefined)
        : shape,
    );

  const commitTextEditor = () => {
    if (!textEditor) return;

    if (originalTextRef.current !== null && textEditor.value === originalTextRef.current) {
      previewShapesRef.current = null;
      originalTextRef.current = null;
      originalHeightRef.current = null;
      setTextEditor(null);
      return;
    }

    commitShapes(applyTextToShapes(latestShapes(), textEditor.shapeId, textEditor.value));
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

  const handleShapeDragMove = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => {
    if (!hasPosition(shape)) return;
    let nextPosition = { x: event.target.x(), y: event.target.y() };

    // Snap edges and centers to other shapes; hold Alt to place freely.
    if (hasBounds(shape) && !event.evt?.altKey) {
      const others = latestShapes()
        .filter((other): other is Extract<BoardShape, { width: number }> => other.id !== shape.id && hasBounds(other))
        .map(getShapeBounds);
      const snap = computeAlignmentSnap(
        getShapeBounds({ ...shape, ...nextPosition }),
        others,
        ALIGNMENT_SNAP_DISTANCE / scaleRef.current,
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
      previewShapes(movePositionedShapeInShapes(latestShapes(), shape.id, nextPosition));
    });
  }, [latestShapes, previewShapes, schedulePreview, showAlignmentGuides]);

  const handleShapeDragEnd = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => {
    showAlignmentGuides([]);
    if (shape.type === 'pen') {
      const node = event.target;
      const dx = node.x();
      const dy = node.y();
      node.position({ x: 0, y: 0 });
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      commitShapes(
        latestShapes().map((current) =>
          current.id === shape.id && current.type === 'pen' ? { ...current, points: translateConnectorPoints(current.points, dx, dy) } : current,
        ),
      );
      return;
    }

    if (!hasPosition(shape)) return;
    commitShapes(movePositionedShapeInShapes(latestShapes(), shape.id, { x: event.target.x(), y: event.target.y() }));
  }, [commitShapes, latestShapes, showAlignmentGuides]);

  const handleShapeTransformEnd = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<Event>) => {
    const node = event.target;
    const scaleX = node.scaleX();
    const scaleY = node.scaleY();
    if (Math.abs(scaleX - 1) < 0.001 && Math.abs(scaleY - 1) < 0.001) return;
    node.scaleX(1);
    node.scaleY(1);
    const x = node.x();
    const y = node.y();

    if (shape.type === 'pen') {
      node.position({ x: 0, y: 0 });
      commitShapes(
        latestShapes().map((current) =>
          current.id === shape.id && current.type === 'pen'
            ? { ...current, points: current.points.map((value, index) => (index % 2 === 0 ? x + value * scaleX : y + value * scaleY)) }
            : current,
        ),
      );
      return;
    }

    if (shape.type === 'text') {
      commitShapes(
        latestShapes().map((current) =>
          current.id === shape.id && current.type === 'text'
            ? { ...current, x, y, fontSize: Math.max(8, Math.round((current.fontSize ?? 18) * scaleY)) }
            : current,
        ),
      );
      return;
    }

    commitShapes(
      latestShapes().map((current) => {
        if (current.id !== shape.id || !hasBounds(current)) return current;
        const minSize = current.type === 'image' ? 40 : 20;
        const signWidth = current.width < 0 ? -1 : 1;
        const signHeight = current.height < 0 ? -1 : 1;
        return {
          ...current,
          x,
          y,
          width: signWidth * Math.max(minSize, Math.abs(current.width * scaleX)),
          height: signHeight * Math.max(minSize, Math.abs(current.height * scaleY)),
        } as BoardShape;
      }),
    );
  }, [commitShapes, latestShapes]);

  const handleConnectorTranslateEnd = useCallback((shape: ConnectorShape, event: Konva.KonvaEventObject<DragEvent>) => {
    event.cancelBubble = true;
    const dx = event.target.x();
    const dy = event.target.y();
    event.target.position({ x: 0, y: 0 });
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    commitShapes(
      latestShapes().map((current) =>
        current.id === shape.id && current.type === 'connector'
          ? {
              ...current,
              points: translateConnectorPoints(current.points, dx, dy),
              startBindingId: undefined,
              endBindingId: undefined,
              startBindingPoint: undefined,
              endBindingPoint: undefined,
            }
          : current,
      ),
    );
  }, [commitShapes, latestShapes]);

  // Stable callbacks so memoized ShapeNodes skip re-rendering untouched shapes.
  const selectSingleRef = useRef(selectSingle);
  selectSingleRef.current = selectSingle;
  const shapeCallbacks = useMemo<ShapeNodeCallbacks>(() => ({
    registerNode: (id, node) => {
      shapeRefs.current[id] = node;
    },
    onSelectShape: (id) => { if (!readOnlyRef.current) selectSingleRef.current(id); },
    onShapeDragMove: handleShapeDragMove,
    onShapeDragEnd: handleShapeDragEnd,
    onShapeTransformEnd: handleShapeTransformEnd,
    onConnectorTranslateEnd: handleConnectorTranslateEnd,
    onOpenTextEditor: (shape) => { if (!readOnlyRef.current) openTextEditorRef.current(shape); },
    onOpenArticle: (articleId) => propsRef.current.onArticleOpen?.(articleId),
  }), [handleConnectorTranslateEnd, handleShapeDragEnd, handleShapeDragMove, handleShapeTransformEnd]);

  const connectorPointsById = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const shape of shapes) {
      if (shape.type === 'connector') {
        map.set(shape.id, getConnectorPointsForShapes(shape, shapes));
      }
    }
    return map;
  }, [shapes]);

  const renderConnectorHandles = () => {
    if (readOnly) return null;
    const connector = shapes.find((shape): shape is ConnectorShape => shape.id === selectedId && shape.type === 'connector');
    if (!connector) return null;

    const { start, end } = getConnectorEndpointsForShapes(connector, shapes);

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
              onClick={(event) => { event.cancelBubble = true; }}
              onTap={(event) => { event.cancelBubble = true; }}
              onDblClick={(event) => {
                event.cancelBubble = true;
                resetToStraight();
              }}
              onDblTap={(event) => {
                event.cancelBubble = true;
                resetToStraight();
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
        {renderConnectorControlPoint()}
        {renderHandle(start, 'start')}
        {renderHandle(end, 'end')}
      </>
    );
  };

  const renderSnapPreview = () => {
    if (!snapPreview) return null;
    const target = shapes.find((shape) => shape.id === snapPreview.targetId);
    if (!target || !hasBounds(target)) return null;

    const bounds = getRenderedBounds(target);
    const x = Math.min(target.x, target.x + bounds.width) - 8;
    const y = Math.min(target.y, target.y + bounds.height) - 8;
    const width = Math.abs(bounds.width) + 16;
    const height = Math.abs(bounds.height) + 16;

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

  // Renders the shapes (without selection handles or guides) on a white
  // background, cropped to the content and independent of the current zoom.
  const exportPng = (): string | null => {
    const layer = contentLayerRef.current;
    const overlay = overlayGroupRef.current;
    if (!layer) return null;

    const rects = latestShapes()
      .map((shape) => shapeRefs.current[shape.id])
      .filter((node): node is Konva.Node => node != null)
      .map((node) => node.getClientRect());
    if (rects.length === 0) return null;

    const padding = PNG_EXPORT_PADDING * scale;
    const x = Math.min(...rects.map((rect) => rect.x)) - padding;
    const y = Math.min(...rects.map((rect) => rect.y)) - padding;
    const width = Math.max(...rects.map((rect) => rect.x + rect.width)) + padding - x;
    const height = Math.max(...rects.map((rect) => rect.y + rect.height)) + padding - y;
    // 2x of the board's natural size, capped so huge boards stay exportable.
    const pixelRatio = Math.min(2 / scale, PNG_EXPORT_MAX_SIDE / Math.max(width, height));

    overlay?.visible(false);
    try {
      const content = layer.toCanvas({ x, y, width, height, pixelRatio });
      const output = document.createElement('canvas');
      output.width = content.width;
      output.height = content.height;
      const context = output.getContext('2d');
      if (!context) return null;
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, output.width, output.height);
      context.drawImage(content, 0, 0);
      return output.toDataURL('image/png');
    } finally {
      overlay?.visible(true);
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
    <main
      className={`absolute inset-0 ${spacePressed ? 'cursor-grab active:cursor-grabbing' : ''}`}
      style={gridStyle}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('application/x-whiteboard-tool')) {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={handleDrop}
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
        onWheel={handleWheel}
        onDragMove={handleStageDragMove}
        onDragEnd={handleStageDragEnd}
      >
        <Layer ref={contentLayerRef}>
          {shapes.map((shape) => (
            <ShapeNode
              key={shape.id}
              shape={shape}
              draggable={activeTool === 'select'}
              showText={shouldRenderEditableShapeText(shape.id, textEditor)}
              image={shape.type === 'image' ? loadedImages[shape.id] : undefined}
              connectorPoints={shape.type === 'connector' ? connectorPointsById.get(shape.id) : undefined}
              emptyArticleText={t.emptyArticle}
              openArticleText={t.doubleClickOpenArticle}
              callbacks={shapeCallbacks}
            />
          ))}
          {/* Editing chrome: hidden while exporting an image. */}
          <Group ref={overlayGroupRef}>
            {renderAlignmentGuides()}
            {renderSnapPreview()}
            {renderConnectorHandles()}
            {readOnly ? null : <Transformer ref={transformerRef} rotateEnabled={false} borderStroke={CANVAS_HANDLE_ACCENT} anchorFill={CANVAS_HANDLE_FILL} anchorStroke={CANVAS_HANDLE_ACCENT} anchorSize={9} />}
          </Group>
        </Layer>
      </Stage>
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
        const dynamicStyle = {
          ...getTextEditorTextareaStyle(textEditor, scale),
          height: dynamicHeight,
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
  );
}
