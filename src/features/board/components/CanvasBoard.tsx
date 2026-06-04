import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Arrow, Circle, Ellipse, Group, Image as KonvaImage, Layer, Line, Rect, Stage, Text, Transformer } from 'react-konva';
import type Konva from 'konva';
import { Textarea } from '@/components/ui/textarea';
import { ARTICLE_REFERENCE_EXCERPT_FONT_SIZE, ARTICLE_REFERENCE_ICON_SIZE, ARTICLE_REFERENCE_PADDING, ARTICLE_REFERENCE_TITLE_FONT_SIZE, ARTICLE_REFERENCE_TITLE_LINE_HEIGHT, ARTICLE_REFERENCE_TITLE_X, getArticleReferenceLayout } from '@/articleLayout';
import type { BoardShape, Point, Tool } from '@/types';
import { GRID_SIZE, MAX_SCALE, MIN_SCALE, createId, getCardinalAnchorPoint, getConnectorEndpointsForShapes, getConnectorPointsForShapes, getPointer, getRenderedBounds, getSegmentOrientation, getShapeBounds, hasPosition, hasBounds, moveConnectorSegment, movePositionedShapeInShapes, pointListFromNumbers, pointListToNumbers, translateConnectorPoints, getCardinalSide, getCardinalPointForSide } from '../canvasGeometry';
import type { CanvasBoardProps, ConnectorSegmentDragState, EditableShape, SnapPreview, TextEditorState } from '../types';
import { updateShapeTextAndAutoHeight, estimateMarkdownTextHeight } from '../textSizing';
import { MarkdownText } from './MarkdownText';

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

export function CanvasBoard({
  activeTool,
  shapes,
  selectedId,
  style,
  t,
  onShapesChange,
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
  const [draftId, setDraftId] = useState<string | null>(null);
  const [loadedImages, setLoadedImages] = useState<Record<string, HTMLImageElement>>({});
  const [textEditor, setTextEditor] = useState<TextEditorState | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [snapPreview, setSnapPreview] = useState<SnapPreview | null>(null);
  const [stageSize, setStageSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const segmentDragRef = useRef<ConnectorSegmentDragState | null>(null);
  const textEditorElementRef = useRef<HTMLTextAreaElement | null>(null);
  const originalTextRef = useRef<string | null>(null);
  const originalHeightRef = useRef<number | null>(null);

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
      if (shape.type !== 'image' || loadedImages[shape.id]) return;

      const image = new window.Image();
      image.onload = () => {
        setLoadedImages((current) => ({ ...current, [shape.id]: image }));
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

  const gridLines = useMemo(() => {
    const lines = [];
    const buffer = 1200 / scale;
    const startX = Math.floor((-position.x / scale - buffer) / GRID_SIZE) * GRID_SIZE;
    const endX = Math.ceil((-position.x / scale + stageSize.width / scale + buffer) / GRID_SIZE) * GRID_SIZE;
    const startY = Math.floor((-position.y / scale - buffer) / GRID_SIZE) * GRID_SIZE;
    const endY = Math.ceil((-position.y / scale + stageSize.height / scale + buffer) / GRID_SIZE) * GRID_SIZE;

    for (let x = startX; x <= endX; x += GRID_SIZE) {
      lines.push(<Line key={`v-${x}`} points={[x, startY, x, endY]} stroke="#dbe3ea" strokeWidth={1 / scale} />);
    }

    for (let y = startY; y <= endY; y += GRID_SIZE) {
      lines.push(<Line key={`h-${y}`} points={[startX, y, endX, y]} stroke="#dbe3ea" strokeWidth={1 / scale} />);
    }

    return lines;
  }, [position.x, position.y, scale, stageSize.height, stageSize.width]);

  const addShape = (point: Point, tool: Tool = activeTool, mode: 'draw' | 'drop' = 'draw') => {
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
      onShapesChange([...shapes, { id, type: 'pen', points: penPoints, stroke: style.stroke, strokeWidth: style.strokeWidth }]);
      if (mode === 'draw') setDraftId(id);
      return;
    }

    if (tool === 'connector') {
      const id = createId('connector');
      const snapTarget = findSnapTarget(point);
      const startBindingId = snapTarget?.id;
      const startBindingPoint = snapTarget && hasBounds(snapTarget) ? getCardinalSide(snapTarget, point) : undefined;
      onShapesChange([
        ...shapes,
        {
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
        },
      ]);
      if (mode === 'draw') setDraftId(id);
      if (mode === 'drop') onToolChange?.('select');
      return;
    }

    if (tool === 'rectangle' || tool === 'ellipse') {
      const id = createId(tool);
      const width = mode === 'drop' ? 220 : 1;
      const height = mode === 'drop' ? 132 : 1;
      onShapesChange([...shapes, { id, type: tool, x: point.x - (mode === 'drop' ? width / 2 : 0), y: point.y - (mode === 'drop' ? height / 2 : 0), width, height, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign, ...common }]);
      if (mode === 'draw') setDraftId(id);
      onSelect(id);
      if (mode === 'drop') onToolChange?.('select');
      return;
    }

    if (tool === 'sticky') {
      const id = createId('sticky');
      onShapesChange([...shapes, { id, type: 'sticky', x: point.x - 80, y: point.y - 48, width: 178, height: 120, fill: '#fde68a', text: t.newIdea, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign }]);
      onSelect(id);
      onToolChange?.('select');
      return;
    }

    if (tool === 'text') {
      const id = createId('text');
      const newTextShape = { id, type: 'text' as const, x: point.x, y: point.y, text: t.newText, fill: style.stroke, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign };
      onShapesChange([...shapes, newTextShape]);
      onSelect(id);
      setTimeout(() => openTextEditor(newTextShape), 0);
      onToolChange?.('select');
      return;
    }
  };

  const updateShape = (id: string, patch: Partial<BoardShape>) => {
    onShapesChange(shapes.map((shape) => (shape.id === id ? ({ ...shape, ...patch } as BoardShape) : shape)));
  };

  const findSnapTarget = (point: Point, ignoredId?: string) =>
    shapes.find((shape) => {
      if (shape.id === ignoredId || shape.type === 'connector' || shape.type === 'pen' || !hasBounds(shape)) return false;

      const bounds = getShapeBounds(shape);
      return point.x >= bounds.left - 18 && point.x <= bounds.right + 18 && point.y >= bounds.top - 18 && point.y <= bounds.bottom + 18;
    });

  const getConnectorPoints = (connector: Extract<BoardShape, { type: 'connector' }>) => getConnectorPointsForShapes(connector, shapes);

  const getConnectorEndpoints = (connector: Extract<BoardShape, { type: 'connector' }>) => getConnectorEndpointsForShapes(connector, shapes);

  const updateConnectorEndpoint = (connector: Extract<BoardShape, { type: 'connector' }>, handle: 'start' | 'end', point: Point, commit = false) => {
    const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
    const snapTarget = commit ? findSnapTarget(point, handle === 'start' ? connector.endBindingId : connector.startBindingId) : undefined;
    const side = snapTarget && hasBounds(snapTarget) ? getCardinalSide(snapTarget, point) : undefined;
    const nextPoint = snapTarget && hasBounds(snapTarget) && side ? getCardinalPointForSide(snapTarget, side) : point;

    // Preserve interior control points (if any)
    const storedInterior = connector.points.length > 4 ? connector.points.slice(2, -2) : [];

    updateShape(connector.id, {
      points: handle === 'start'
        ? [nextPoint.x, nextPoint.y, ...storedInterior, rawEnd.x, rawEnd.y]
        : [rawStart.x, rawStart.y, ...storedInterior, nextPoint.x, nextPoint.y],
      ...(handle === 'start'
        ? { startBindingId: snapTarget?.id, startBindingPoint: side }
        : { endBindingId: snapTarget?.id, endBindingPoint: side }),
    } as Partial<BoardShape>);
  };

  const updateSnapPreview = (connector: Extract<BoardShape, { type: 'connector' }>, handle: 'start' | 'end', point: Point) => {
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
    if (!draftId) return;
    const stage = stageRef.current;
    if (!stage) return;

    const point = getPointer(stage);
    const draft = shapes.find((shape) => shape.id === draftId);
    if (!draft) return;

    if (draft.type === 'pen') {
      updateShape(draftId, { points: [...draft.points, point.x, point.y] } as Partial<BoardShape>);
    }

    if (draft.type === 'connector') {
      const snapTarget = findSnapTarget(point, draft.startBindingId);
      const side = snapTarget && hasBounds(snapTarget) ? getCardinalSide(snapTarget, point) : undefined;
      const endPoint = snapTarget && hasBounds(snapTarget) && side ? getCardinalPointForSide(snapTarget, side) : point;
      if (snapTarget && hasBounds(snapTarget)) {
        setSnapPreview({ targetId: snapTarget.id, point: endPoint });
      } else {
        setSnapPreview(null);
      }
      updateShape(draftId, {
        points: [draft.points[0], draft.points[1], endPoint.x, endPoint.y],
        endBindingId: snapTarget?.id,
        endBindingPoint: side,
      } as Partial<BoardShape>);
    }

    if (draft.type === 'rectangle' || draft.type === 'ellipse') {
      updateShape(draftId, { width: point.x - draft.x, height: point.y - draft.y } as Partial<BoardShape>);
    }
  };

  const handlePointerUp = () => {
    stageRef.current?.draggable(activeTool === 'hand' || spacePressed);
    setSnapPreview(null);
    if (draftId && activeTool !== 'pen') {
      onToolChange?.('select');
    }
    setDraftId(null);
  };

  const handleWheel = (event: Konva.KonvaEventObject<WheelEvent>) => {
    event.evt.preventDefault();
    const stage = stageRef.current;
    const pointer = stage?.getPointerPosition();
    if (!stage || !pointer) return;

    const oldScale = scale;
    const direction = event.evt.deltaY > 0 ? -1 : 1;
    const nextScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, oldScale * (direction > 0 ? 1.08 : 0.92)));
    const mousePointTo = {
      x: (pointer.x - position.x) / oldScale,
      y: (pointer.y - position.y) / oldScale,
    };

    onViewportChange({
      scale: nextScale,
      position: {
        x: pointer.x - mousePointTo.x * nextScale,
        y: pointer.y - mousePointTo.y * nextScale,
      },
    });
  };

  const handleDragEnd = (event: Konva.KonvaEventObject<DragEvent>) => {
    if (event.target === stageRef.current) {
      onViewportChange({ position: event.target.position() });
    }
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

  const commitTextEditor = () => {
    if (!textEditor) return;

    onShapesChange(
      shapes.map((shape) =>
        shape.id === textEditor.shapeId && (shape.type === 'sticky' || shape.type === 'text' || shape.type === 'rectangle' || shape.type === 'ellipse')
          ? updateShapeTextAndAutoHeight(shape, textEditor.value, originalHeightRef.current ?? undefined)
          : shape,
      ),
    );
    originalTextRef.current = null;
    originalHeightRef.current = null;
    setTextEditor(null);
  };

  const renderConnectorHandles = () => {
    const connector = shapes.find((shape): shape is Extract<BoardShape, { type: 'connector' }> => shape.id === selectedId && shape.type === 'connector');
    if (!connector) return null;

    const { start, end } = getConnectorEndpoints(connector);

    const renderHandle = (point: Point, handle: 'start' | 'end') => (
      <Circle
        key={`${connector.id}-${handle}`}
        x={point.x}
        y={point.y}
        radius={7}
        fill="#ffffff"
        stroke="#0891b2"
        strokeWidth={2}
        draggable
        onClick={(event) => {
          event.cancelBubble = true;
          onSelect(connector.id);
        }}
        onDragMove={(event) => {
          event.cancelBubble = true;
          const point = { x: event.target.x(), y: event.target.y() };
          updateSnapPreview(connector, handle, point);
          updateConnectorEndpoint(connector, handle, point);
        }}
        onDragEnd={(event) => {
          event.cancelBubble = true;
          setSnapPreview(null);
          updateConnectorEndpoint(connector, handle, { x: event.target.x(), y: event.target.y() }, true);
        }}
      />
    );

    // Curve/Straight: single control point handle
    const renderConnectorControlPoint = () => {
      // Get Q position: from stored points (6 numbers) or compute midpoint
      const q = connector.points.length >= 6
        ? { x: connector.points[2], y: connector.points[3] }
        : { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };

      const updateControlPoint = (newPos: Point) => {
        const rawStart = { x: connector.points[0], y: connector.points[1] };
        const rawEnd = { x: connector.points[connector.points.length - 2], y: connector.points[connector.points.length - 1] };
        updateShape(connector.id, {
          routing: 'curve',
          points: [rawStart.x, rawStart.y, newPos.x, newPos.y, rawEnd.x, rawEnd.y],
        } as Partial<BoardShape>);
      };

      const resetToStraight = () => {
        const rawStart = { x: connector.points[0], y: connector.points[1] };
        const rawEnd = { x: connector.points[connector.points.length - 2], y: connector.points[connector.points.length - 1] };
        updateShape(connector.id, {
          routing: 'straight',
          points: [rawStart.x, rawStart.y, rawEnd.x, rawEnd.y],
        } as Partial<BoardShape>);
      };

      return (
        <Group key={`${connector.id}-cp`}>
          {connector.routing === 'curve' && (
            <Line
              points={[start.x, start.y, q.x, q.y, end.x, end.y]}
              stroke="#0891b2"
              strokeWidth={1 / scale}
              dash={[6 / scale, 4 / scale]}
              opacity={0.4}
              listening={false}
            />
          )}
          <Circle
            x={q.x}
            y={q.y}
            radius={6}
            fill="#0891b2"
            stroke="#ffffff"
            strokeWidth={2}
            draggable
            onMouseEnter={(event) => {
              const container = event.target.getStage()?.container();
              if (container) container.style.cursor = 'move';
            }}
            onMouseLeave={(event) => {
              const container = event.target.getStage()?.container();
              if (container) container.style.cursor = '';
            }}
            onClick={(event) => { event.cancelBubble = true; }}
            onDblClick={(event) => {
              event.cancelBubble = true;
              resetToStraight();
            }}
            onDblTap={(event) => {
              event.cancelBubble = true;
              resetToStraight();
            }}
            onDragMove={(event) => {
              event.cancelBubble = true;
              updateControlPoint({ x: event.target.x(), y: event.target.y() });
            }}
            onDragEnd={(event) => {
              event.cancelBubble = true;
            }}
          />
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
        <Rect x={x} y={y} width={width} height={height} stroke="#0891b2" strokeWidth={2} dash={[8, 6]} cornerRadius={12} fill="rgba(8, 145, 178, 0.07)" />
        <Circle x={snapPreview.point.x} y={snapPreview.point.y} radius={10} fill="#ffffff" stroke="#0891b2" strokeWidth={3} />
        <Circle x={snapPreview.point.x} y={snapPreview.point.y} radius={4} fill="#0891b2" />
      </Group>
    );
  };

  const updateDraggedShapePosition = (shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => {
    if (!hasPosition(shape)) return;
    onShapesChange(movePositionedShapeInShapes(shapes, shape.id, { x: event.target.x(), y: event.target.y() }));
  };

  const renderShape = (shape: BoardShape) => {
    const common = {
      id: shape.id,
      ref: (node: Konva.Node | null) => {
        shapeRefs.current[shape.id] = node;
      },
      draggable: activeTool === 'select',
      onClick: () => onSelect(shape.id),
      onTap: () => onSelect(shape.id),
      onDragMove: (event: Konva.KonvaEventObject<DragEvent>) => updateDraggedShapePosition(shape, event),
      onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) => {
        updateDraggedShapePosition(shape, event);
      },
    };

    if (shape.type === 'pen') {
      return <Line key={shape.id} {...common} points={shape.points} stroke={shape.stroke} strokeWidth={shape.strokeWidth} tension={0.45} lineCap="round" lineJoin="round" />;
    }

    if (shape.type === 'connector') {
      const connectorPoints = getConnectorPoints(shape);
      const connectorDragHandlers = {
        draggable: activeTool === 'select',
        onDragStart: (event: Konva.KonvaEventObject<DragEvent>) => {
          event.cancelBubble = true;
          onSelect(shape.id);
        },
        onDragMove: (event: Konva.KonvaEventObject<DragEvent>) => {
          event.cancelBubble = true;
        },
        onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) => {
          event.cancelBubble = true;
          const dx = event.target.x();
          const dy = event.target.y();
          event.target.position({ x: 0, y: 0 });
          if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
          updateShape(shape.id, {
            points: translateConnectorPoints(shape.points, dx, dy),
            startBindingId: undefined,
            endBindingId: undefined,
            startBindingPoint: undefined,
            endBindingPoint: undefined,
          } as Partial<BoardShape>);
        },
      };
      const isCurve = shape.routing === 'curve';
      const visualProps = {
        ...common,
        points: connectorPoints,
        stroke: shape.stroke,
        fill: shape.stroke,
        strokeWidth: shape.strokeWidth,
        dash: shape.lineStyle === 'dashed' ? [12, 8] : undefined,
        lineCap: 'round' as const,
        lineJoin: 'round' as const,
        bezier: isCurve,
      };

      return (
        <Group key={shape.id} {...connectorDragHandlers}>
          <Line
            id={`${shape.id}-hit`}
            points={connectorPoints}
            stroke="rgba(0,0,0,0.01)"
            strokeWidth={Math.max(18, shape.strokeWidth + 14)}
            lineCap="round"
            lineJoin="round"
            bezier={isCurve}
            onClick={() => onSelect(shape.id)}
            onTap={() => onSelect(shape.id)}
          />
          {shape.arrowHead === 'none' ? (
            <Line {...visualProps} />
          ) : (
            <Arrow
              {...visualProps}
              pointerAtBeginning={shape.arrowHead === 'both'}
              pointerAtEnding={shape.arrowHead === 'end' || shape.arrowHead === 'both'}
              pointerLength={15}
              pointerWidth={15}
            />
          )}
        </Group>
      );
    }

    if (shape.type === 'rectangle') {
      const shouldRenderText = shouldRenderEditableShapeText(shape.id, textEditor);
      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y} onDblClick={() => openTextEditor(shape)} onDblTap={() => openTextEditor(shape)}>
          <Rect width={shape.width} height={shape.height} fill={shape.fill} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={shape.opacity} cornerRadius={12} />
          {shape.text && shouldRenderText ? <MarkdownText text={shape.text} x={16} y={16} width={Math.abs(shape.width) - 32} height={Math.abs(shape.height) - 32} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
        </Group>
      );
    }

    if (shape.type === 'ellipse') {
      const shouldRenderText = shouldRenderEditableShapeText(shape.id, textEditor);
      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y} onDblClick={() => openTextEditor(shape)} onDblTap={() => openTextEditor(shape)}>
          <Ellipse x={shape.width / 2} y={shape.height / 2} radiusX={Math.abs(shape.width / 2)} radiusY={Math.abs(shape.height / 2)} fill={shape.fill} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={shape.opacity} />
          {shape.text && shouldRenderText ? <MarkdownText text={shape.text} x={22} y={16} width={Math.abs(shape.width) - 44} height={Math.abs(shape.height) - 32} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
        </Group>
      );
    }

    if (shape.type === 'sticky') {
      const shouldRenderText = shouldRenderEditableShapeText(shape.id, textEditor);
      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y} onDblClick={() => openTextEditor(shape)} onDblTap={() => openTextEditor(shape)}>
          <Rect width={shape.width} height={shape.height} fill={shape.fill} shadowColor="#94a3b8" shadowBlur={16} shadowOpacity={0.18} cornerRadius={8} />
          {shouldRenderText ? <MarkdownText text={shape.text} x={18} y={18} width={shape.width - 36} height={shape.height - 36} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
        </Group>
      );
    }

    if (shape.type === 'image') {
      return (
        <KonvaImage
          key={shape.id}
          {...common}
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          image={loadedImages[shape.id]}
          opacity={shape.opacity}
          cornerRadius={8}
          onTransformEnd={(event) => {
            const node = event.target;
            updateShape(shape.id, {
              x: node.x(),
              y: node.y(),
              width: Math.max(40, shape.width * node.scaleX()),
              height: Math.max(40, shape.height * node.scaleY()),
            } as Partial<BoardShape>);
            node.scaleX(1);
            node.scaleY(1);
          }}
        />
      );
    }

    if (shape.type === 'article') {
      const articleLayout = getArticleReferenceLayout({ title: shape.title, width: shape.width, height: shape.height });
      const articleWidth = articleLayout.width;
      const articleHeight = articleLayout.height;

      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y} onDblClick={() => onArticleOpen?.(shape.articleId)} onDblTap={() => onArticleOpen?.(shape.articleId)}>
          <Rect width={articleWidth} height={articleHeight} fill="#ffffff" stroke="#c4b5fd" strokeWidth={2} cornerRadius={10} shadowColor="#94a3b8" shadowBlur={14} shadowOpacity={0.16} />
          <Rect x={ARTICLE_REFERENCE_PADDING} y={ARTICLE_REFERENCE_PADDING} width={ARTICLE_REFERENCE_ICON_SIZE} height={ARTICLE_REFERENCE_ICON_SIZE} fill="#f5f3ff" stroke="#ddd6fe" strokeWidth={1} cornerRadius={8} />
          <Text x={24} y={20} text="T" fontSize={20} fontStyle="bold" fill="#7c3aed" fontFamily="Inter, ui-sans-serif, system-ui" />
          <Text
            x={ARTICLE_REFERENCE_TITLE_X}
            y={ARTICLE_REFERENCE_PADDING}
            width={articleLayout.contentWidth}
            height={articleLayout.titleHeight}
            text={shape.title}
            fontSize={ARTICLE_REFERENCE_TITLE_FONT_SIZE}
            fontStyle="bold"
            lineHeight={ARTICLE_REFERENCE_TITLE_LINE_HEIGHT}
            fill="#171717"
            fontFamily="Inter, ui-sans-serif, system-ui"
            wrap="char"
          />
          {articleLayout.excerptHeight >= ARTICLE_REFERENCE_EXCERPT_FONT_SIZE ? (
            <Text
              x={ARTICLE_REFERENCE_TITLE_X}
              y={articleLayout.excerptY}
              width={articleLayout.contentWidth}
              height={articleLayout.excerptHeight}
              text={shape.excerpt || t.emptyArticle}
              fontSize={ARTICLE_REFERENCE_EXCERPT_FONT_SIZE}
              lineHeight={1.18}
              fill="#6b7280"
              fontFamily="Inter, ui-sans-serif, system-ui"
              wrap="word"
              ellipsis
            />
          ) : null}
          <Text x={ARTICLE_REFERENCE_PADDING} y={articleLayout.footerY} text={t.doubleClickOpenArticle} fontSize={11} fill="#7c3aed" fontFamily="Inter, ui-sans-serif, system-ui" />
        </Group>
      );
    }

    if (shape.type === 'text') {
      const shouldRenderText = shouldRenderEditableShapeText(shape.id, textEditor);
      return (
        <Group
          key={shape.id}
          {...common}
          x={shape.x}
          y={shape.y}
          onDblClick={() => openTextEditor(shape)}
          onDblTap={() => openTextEditor(shape)}
        >
          {shouldRenderText ? <MarkdownText text={shape.text} x={0} y={0} width={420} height={160} baseFontSize={shape.fontSize} fill={shape.textColor ?? shape.fill} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
        </Group>
      );
    }

    return null;
  };

  return (
    <main
      className={`absolute inset-0 bg-[#f7f8fa] [background:linear-gradient(90deg,rgba(31,35,40,0.055)_1px,transparent_1px),linear-gradient(rgba(31,35,40,0.055)_1px,transparent_1px),#f7f8fa] [background-size:40px_40px] ${spacePressed ? 'cursor-grab active:cursor-grabbing' : ''}`}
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
        onDragEnd={handleDragEnd}
      >
        <Layer listening={false}>{gridLines}</Layer>
        <Layer>
          {shapes.map(renderShape)}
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
              onShapesChange(
                shapes.map((s) =>
                  s.id === textEditor.shapeId && (s.type === 'sticky' || s.type === 'text' || s.type === 'rectangle' || s.type === 'ellipse')
                    ? updateShapeTextAndAutoHeight(s, nextValue, originalHeightRef.current ?? undefined)
                    : s,
                ),
              );
            }}
            onBlur={commitTextEditor}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                if (originalTextRef.current !== null) {
                  onShapesChange(
                    shapes.map((s) =>
                      s.id === textEditor.shapeId && (s.type === 'sticky' || s.type === 'text' || s.type === 'rectangle' || s.type === 'ellipse')
                        ? updateShapeTextAndAutoHeight(s, originalTextRef.current!, originalHeightRef.current ?? undefined)
                        : s,
                    ),
                  );
                }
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
