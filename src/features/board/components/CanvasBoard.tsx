import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Circle, Group, Layer, Line, Rect, Stage, Transformer } from 'react-konva';
import type Konva from 'konva';
import { Textarea } from '@/components/ui/textarea';
import type { BoardShape, Point, Tool } from '@/types';
import { GRID_SIZE, MAX_SCALE, MIN_SCALE, createId, getCardinalAnchorPoint, getConnectorEndpointsForShapes, getPointer, getRenderedBounds, getShapeBounds, hasPosition, hasBounds, movePositionedShapeInShapes, translateConnectorPoints, getConnectorPointsForShapes } from '../canvasGeometry';
import type { ConnectorShape } from '../canvasGeometry';
import type { CanvasBoardProps, EditableShape, SnapPreview, TextEditorState } from '../types';
import { updateShapeTextAndAutoHeight, estimateMarkdownTextHeight } from '../textSizing';
import { ShapeNode } from './ShapeNode';
import type { ShapeNodeCallbacks } from './ShapeNode';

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
  activeTool,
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
}: CanvasBoardProps) {
  const stageRef = useRef<Konva.Stage>(null);
  const transformerRef = useRef<Konva.Transformer>(null);
  const shapeRefs = useRef<Record<string, Konva.Node | null>>({});
  const [loadedImages, setLoadedImages] = useState<Record<string, HTMLImageElement>>({});
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [snapPreview, setSnapPreview] = useState<SnapPreview | null>(null);
  const [stageSize, setStageSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const textEditorElementRef = useRef<HTMLTextAreaElement | null>(null);
  const originalTextRef = useRef<string | null>(null);
  const originalHeightRef = useRef<number | null>(null);
  const pendingImagesRef = useRef<Set<string>>(new Set());

  // Gesture state lives in refs: drafts and per-frame previews must not depend
  // on React render timing.
  const draftIdRef = useRef<string | null>(null);
  const penDraftPointsRef = useRef<number[] | null>(null);
  const draggingHandleRef = useRef<'start' | 'end' | null>(null);
  const shapesRef = useRef(shapes);
  shapesRef.current = shapes;
  const previewShapesRef = useRef<BoardShape[] | null>(null);
  const previewRafRef = useRef<number | null>(null);
  const pendingPreviewApplyRef = useRef<(() => void) | null>(null);
  const pendingViewportRef = useRef<{ scale: number; position: Point } | null>(null);
  const viewportRafRef = useRef<number | null>(null);

  const propsRef = useRef({ onShapesChange, onShapesPreview, onSelect, onToolChange, onArticleOpen, onViewportChange });
  propsRef.current = { onShapesChange, onShapesPreview, onSelect, onToolChange, onArticleOpen, onViewportChange };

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
    const selectedShape = selectedId ? shapes.find((shape) => shape.id === selectedId) : undefined;
    const node =
      selectedId && shouldShowTransformerForShape(selectedId, selectedShape?.type, textEditor)
        ? shapeRefs.current[selectedId]
        : undefined;
    if (node && transformerRef.current) {
      transformerRef.current.nodes([node]);
      transformerRef.current.getLayer()?.batchDraw();
    } else {
      transformerRef.current?.nodes([]);
    }
  }, [selectedId, shapes, textEditor]);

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

      if (isEditingText || !selectedId || (event.key !== 'Delete' && event.key !== 'Backspace')) return;

      event.preventDefault();
      onShapesChange(shapes.filter((shape) => shape.id !== selectedId));
      onSelect(undefined);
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
  }, [onSelect, onShapesChange, selectedId, shapes]);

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
      const shape: BoardShape = {
        id,
        type: 'connector',
        points: mode === 'drop' ? [point.x - 80, point.y, point.x + 80, point.y] : [point.x, point.y, point.x + 1, point.y + 1],
        stroke: style.stroke,
        strokeWidth: style.strokeWidth,
        routing: style.connectorRouting,
        lineStyle: style.lineStyle,
        arrowHead: style.connectorArrowHead,
        // No fixed binding side: bound endpoints re-anchor dynamically as shapes move.
        startBindingId: snapTarget?.id,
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
    const snapTarget = findSnapTarget(point, handle === 'start' ? connector.endBindingId : connector.startBindingId);
    const bounded = snapTarget && hasBounds(snapTarget) ? snapTarget : undefined;
    // While dragging, keep the raw point under the pointer (the bound endpoint
    // renders at its anchor); on commit, store the resolved anchor so the line
    // keeps its position if the binding target is later deleted.
    const opposite = handle === 'start' ? rawEnd : rawStart;
    const nextPoint = commit && bounded ? getCardinalAnchorPoint(bounded, opposite) : point;

    // Preserve interior control points (if any)
    const storedInterior = connector.points.length > 4 ? connector.points.slice(2, -2) : [];

    const apply = commit ? updateShapeCommit : updateShapePreview;
    apply(connector.id, {
      points: handle === 'start'
        ? [nextPoint.x, nextPoint.y, ...storedInterior, rawEnd.x, rawEnd.y]
        : [rawStart.x, rawStart.y, ...storedInterior, nextPoint.x, nextPoint.y],
      ...(handle === 'start'
        ? { startBindingId: bounded?.id, startBindingPoint: undefined }
        : { endBindingId: bounded?.id, endBindingPoint: undefined }),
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

    const opposite = handle === 'start'
      ? { x: connector.points[connector.points.length - 2] ?? 0, y: connector.points[connector.points.length - 1] ?? 0 }
      : { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    setSnapPreview({
      targetId: snapTarget.id,
      point: getCardinalAnchorPoint(snapTarget, opposite),
    });
  };

  const handlePointerDown = (event: Konva.KonvaEventObject<PointerEvent>) => {
    const stage = stageRef.current;
    if (!stage) return;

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
      const startPoint = { x: draft.points[0] ?? 0, y: draft.points[1] ?? 0 };
      const endPoint = bounded ? getCardinalAnchorPoint(bounded, startPoint) : point;
      schedulePreview(() => {
        setSnapPreview(bounded ? { targetId: bounded.id, point: endPoint } : null);
        previewShapes(
          latestShapes().map((shape) =>
            shape.id === draftId && shape.type === 'connector'
              ? { ...shape, points: [shape.points[0], shape.points[1], endPoint.x, endPoint.y], endBindingId: bounded?.id, endBindingPoint: undefined }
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

  const isDegenerateConnectorDraft = (draft: BoardShape | undefined) => {
    if (draft?.type !== 'connector' || draft.endBindingId) return false;
    const dx = (draft.points[draft.points.length - 2] ?? 0) - (draft.points[0] ?? 0);
    const dy = (draft.points[draft.points.length - 1] ?? 0) - (draft.points[1] ?? 0);
    return Math.hypot(dx, dy) < 4;
  };

  const handlePointerUp = () => {
    stageRef.current?.draggable(activeTool === 'hand' || spacePressed);
    const draftId = draftIdRef.current;
    if (draftId) {
      flushScheduledPreview();
      const next = previewShapesRef.current;
      if (next) {
        if (isDegenerateConnectorDraft(next.find((shape) => shape.id === draftId))) {
          // A click without a drag leaves an invisible 1px connector — drop it
          // without recording history.
          previewShapes(next.filter((shape) => shape.id !== draftId));
          previewShapesRef.current = null;
        } else {
          commitShapes(next);
        }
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

  const handleShapeDragMove = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => {
    if (!hasPosition(shape)) return;
    const nextPosition = { x: event.target.x(), y: event.target.y() };
    schedulePreview(() => {
      previewShapes(movePositionedShapeInShapes(latestShapes(), shape.id, nextPosition));
    });
  }, [latestShapes, previewShapes, schedulePreview]);

  const handleShapeDragEnd = useCallback((shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => {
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
  }, [commitShapes, latestShapes]);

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
  const shapeCallbacks = useMemo<ShapeNodeCallbacks>(() => ({
    registerNode: (id, node) => {
      shapeRefs.current[id] = node;
    },
    onSelectShape: (id) => propsRef.current.onSelect(id),
    onShapeDragMove: handleShapeDragMove,
    onShapeDragEnd: handleShapeDragEnd,
    onShapeTransformEnd: handleShapeTransformEnd,
    onConnectorTranslateEnd: handleConnectorTranslateEnd,
    onOpenTextEditor: (shape) => openTextEditorRef.current(shape),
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
    const connector = shapes.find((shape): shape is ConnectorShape => shape.id === selectedId && shape.type === 'connector');
    if (!connector) return null;

    const { start, end } = getConnectorEndpointsForShapes(connector, shapes);
    const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    const rawEnd = { x: connector.points[connector.points.length - 2] ?? 0, y: connector.points[connector.points.length - 1] ?? 0 };

    const handleRadius = 7 / scale;
    const handleStroke = 2 / scale;
    const hitRadius = Math.max(20 / scale, handleRadius + 10 / scale);

    const renderHandle = (resolved: Point, raw: Point, handle: 'start' | 'end') => {
      // While this handle is being dragged it must follow the pointer (the raw
      // point), not the snapped anchor, or React would fight Konva's drag.
      const point = draggingHandleRef.current === handle ? raw : resolved;
      return (
        <Group
          key={`${connector.id}-${handle}`}
          x={point.x}
          y={point.y}
          draggable
          onDragStart={(event) => {
            event.cancelBubble = true;
            draggingHandleRef.current = handle;
          }}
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
            draggingHandleRef.current = null;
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
          <Circle
            radius={hitRadius}
            fill="transparent"
            onClick={(event) => { event.cancelBubble = true; onSelect(connector.id); }}
            onTap={(event) => { event.cancelBubble = true; onSelect(connector.id); }}
          />
          <Circle radius={handleRadius} fill="#ffffff" stroke="#0891b2" strokeWidth={handleStroke} listening={false} />
        </Group>
      );
    };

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
            stroke="#0891b2"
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
              fill={isCurve ? '#0891b2' : '#ffffff'}
              stroke={isCurve ? '#ffffff' : '#0891b2'}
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
        {renderHandle(start, rawStart, 'start')}
        {renderHandle(end, rawEnd, 'end')}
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
        <Rect x={x} y={y} width={width} height={height} stroke="#0891b2" strokeWidth={2 / scale} dash={[8 / scale, 6 / scale]} cornerRadius={12} fill="rgba(8, 145, 178, 0.07)" />
        <Circle x={snapPreview.point.x} y={snapPreview.point.y} radius={10 / scale} fill="#ffffff" stroke="#0891b2" strokeWidth={3 / scale} />
        <Circle x={snapPreview.point.x} y={snapPreview.point.y} radius={4 / scale} fill="#0891b2" />
      </Group>
    );
  };

  // The grid is a plain CSS background tracking the viewport — far cheaper
  // than re-rendering hundreds of Konva lines while panning or zooming.
  const baseGridCell = GRID_SIZE * scale;
  const gridCell = baseGridCell < 14 ? baseGridCell * 4 : baseGridCell;
  const gridStyle: CSSProperties = {
    backgroundColor: '#f7f8fa',
    backgroundImage:
      'linear-gradient(90deg, rgba(31,35,40,0.055) 1px, transparent 1px), linear-gradient(rgba(31,35,40,0.055) 1px, transparent 1px)',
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
        <Layer>
          {shapes.map((shape) => (
            <ShapeNode
              key={shape.id}
              shape={shape}
              draggable={activeTool === 'select'}
              showText={shouldRenderEditableShapeText(shape.id, textEditor)}
              isSelected={shape.id === selectedId}
              hitScale={shape.type === 'connector' ? Math.min(1, scale) : undefined}
              image={shape.type === 'image' ? loadedImages[shape.id] : undefined}
              connectorPoints={shape.type === 'connector' ? connectorPointsById.get(shape.id) : undefined}
              emptyArticleText={t.emptyArticle}
              openArticleText={t.doubleClickOpenArticle}
              callbacks={shapeCallbacks}
            />
          ))}
          {renderSnapPreview()}
          {renderConnectorHandles()}
          <Transformer ref={transformerRef} rotateEnabled={false} borderStroke="#0891b2" anchorFill="#ffffff" anchorStroke="#0891b2" anchorSize={9} />
        </Layer>
      </Stage>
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
