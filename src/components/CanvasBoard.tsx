import { useEffect, useMemo, useRef, useState } from 'react';
import { Arrow, Circle, Ellipse, Group, Image as KonvaImage, Layer, Line, Rect, Stage, Text, Transformer } from 'react-konva';
import type Konva from 'konva';
import {
  ARTICLE_REFERENCE_EXCERPT_FONT_SIZE,
  ARTICLE_REFERENCE_ICON_SIZE,
  ARTICLE_REFERENCE_PADDING,
  ARTICLE_REFERENCE_TITLE_FONT_SIZE,
  ARTICLE_REFERENCE_TITLE_LINE_HEIGHT,
  ARTICLE_REFERENCE_TITLE_X,
  getArticleReferenceLayout,
} from '../articleLayout';
import type { Messages } from '../i18n';
import type { BoardShape, BoardStyle, Point, TextHorizontalAlign, TextVerticalAlign, Tool } from '../types';

type CanvasBoardProps = {
  activeTool: Tool;
  shapes: BoardShape[];
  selectedId?: string;
  style: BoardStyle;
  t: Messages;
  onShapesChange: (shapes: BoardShape[]) => void;
  onSelect: (id?: string) => void;
  scale: number;
  position: Point;
  onViewportChange: (viewport: { scale?: number; position?: Point }) => void;
  onArticleOpen?: (articleId: string) => void;
};

const GRID_SIZE = 40;
const MIN_SCALE = 0.2;
const MAX_SCALE = 3;

type MarkdownBlock = {
  text: string;
  fontSize: number;
  fontStyle: string;
  fill: string;
  indent: number;
  lineHeight: number;
  quote?: boolean;
  code?: boolean;
};

type EditableShape = Extract<BoardShape, { type: 'sticky' | 'text' | 'rectangle' | 'ellipse' }>;

type TextEditorState = {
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

type SnapPreview = {
  targetId: string;
  point: Point;
};

type BoundedShape = Extract<BoardShape, { x: number; y: number; width: number; height: number }>;
type ConnectorSegmentDragState = {
  connectorId: string;
  segmentIndex: number;
  points: Point[];
};

function createId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function getPointer(stage: Konva.Stage): Point {
  const pointer = stage.getPointerPosition();
  const scale = stage.scaleX();
  const position = stage.position();

  if (!pointer) {
    return { x: 0, y: 0 };
  }

  return {
    x: (pointer.x - position.x) / scale,
    y: (pointer.y - position.y) / scale,
  };
}

function hasBounds(shape: BoardShape): shape is BoundedShape {
  return 'x' in shape && 'y' in shape && 'width' in shape && 'height' in shape;
}

function getRenderedBounds(shape: BoundedShape) {
  if (shape.type !== 'article') {
    return { width: shape.width, height: shape.height };
  }

  const layout = getArticleReferenceLayout({ title: shape.title, width: shape.width, height: shape.height });

  return {
    width: shape.width < 0 ? -layout.width : layout.width,
    height: shape.height < 0 ? -layout.height : layout.height,
  };
}

function getShapeBounds(shape: BoundedShape) {
  const bounds = getRenderedBounds(shape);
  const left = Math.min(shape.x, shape.x + bounds.width);
  const right = Math.max(shape.x, shape.x + bounds.width);
  const top = Math.min(shape.y, shape.y + bounds.height);
  const bottom = Math.max(shape.y, shape.y + bounds.height);

  return {
    left,
    right,
    top,
    bottom,
    centerX: (left + right) / 2,
    centerY: (top + bottom) / 2,
  };
}

function getShapeCenter(shape: BoundedShape): Point {
  const bounds = getShapeBounds(shape);

  return {
    x: bounds.centerX,
    y: bounds.centerY,
  };
}

function getCardinalAnchorPoint(shape: BoundedShape, toward: Point): Point {
  const bounds = getShapeBounds(shape);
  const dx = toward.x - bounds.centerX;
  const dy = toward.y - bounds.centerY;

  if (Math.abs(dx) >= Math.abs(dy)) {
    return {
      x: dx >= 0 ? bounds.right : bounds.left,
      y: bounds.centerY,
    };
  }

  return {
    x: bounds.centerX,
    y: dy >= 0 ? bounds.bottom : bounds.top,
  };
}

function compactConnectorPoints(points: Point[]) {
  return points
    .filter((point, index) => {
      const previous = points[index - 1];
      return !previous || Math.abs(previous.x - point.x) > 0.5 || Math.abs(previous.y - point.y) > 0.5;
    })
    .flatMap((point) => [point.x, point.y]);
}

function pointListFromNumbers(points: number[]): Point[] {
  const pointList: Point[] = [];
  for (let index = 0; index < points.length - 1; index += 2) {
    pointList.push({ x: points[index], y: points[index + 1] });
  }
  return pointList;
}

function pointListToNumbers(points: Point[]) {
  return points.flatMap((point) => [point.x, point.y]);
}

function getSegmentOrientation(start: Point, end: Point): 'horizontal' | 'vertical' {
  return Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? 'horizontal' : 'vertical';
}

function moveConnectorSegment(points: Point[], segmentIndex: number, delta: Point) {
  if (segmentIndex <= 0 || segmentIndex >= points.length - 2) {
    return points;
  }

  const nextPoints = points.map((point) => ({ ...point }));
  const segmentStart = nextPoints[segmentIndex];
  const segmentEnd = nextPoints[segmentIndex + 1];
  const orientation = getSegmentOrientation(segmentStart, segmentEnd);

  if (orientation === 'horizontal') {
    segmentStart.y += delta.y;
    segmentEnd.y += delta.y;
  } else {
    segmentStart.x += delta.x;
    segmentEnd.x += delta.x;
  }

  return nextPoints;
}

function makeConnectorPoints(start: Point, end: Point, routing: 'straight' | 'elbow' = 'straight') {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  if (routing !== 'elbow' || Math.abs(dx) < 4 || Math.abs(dy) < 4) {
    return [start.x, start.y, end.x, end.y];
  }

  if (Math.abs(dy) > Math.abs(dx) * 1.15) {
    const midY = start.y + dy / 2;
    return compactConnectorPoints([
      start,
      { x: start.x, y: midY },
      { x: end.x, y: midY },
      end,
    ]);
  }

  const midX = start.x + dx / 2;
  return compactConnectorPoints([
    start,
    { x: midX, y: start.y },
    { x: midX, y: end.y },
    end,
  ]);
}

function stripInlineMarkdown(text: string) {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
}

function parseMarkdown(text: string, baseFontSize: number, fill: string): MarkdownBlock[] {
  return text.split('\n').map((line) => {
    const raw = line.trimEnd();
    const bold = /\*\*[^*]+\*\*|__[^_]+__/.test(raw);
    const italic = /(^|[^*])\*[^*]+\*|(^|[^_])_[^_]+_/.test(raw);
    const code = /`[^`]+`/.test(raw);
    const heading = raw.match(/^(#{1,3})\s+(.+)$/);
    const task = raw.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    const unordered = raw.match(/^[-*+]\s+(.+)$/);
    const ordered = raw.match(/^(\d+\.)\s+(.+)$/);
    const quote = raw.match(/^>\s*(.+)$/);

    if (!raw.trim()) {
      return { text: ' ', fontSize: baseFontSize, fontStyle: 'normal', fill, indent: 0, lineHeight: 1.15 };
    }

    if (heading) {
      const level = heading[1].length;
      return {
        text: stripInlineMarkdown(heading[2]),
        fontSize: Math.round(baseFontSize * (level === 1 ? 1.42 : level === 2 ? 1.22 : 1.08)),
        fontStyle: 'bold',
        fill,
        indent: 0,
        lineHeight: 1.15,
      };
    }

    if (task) {
      return {
        text: `${task[1].toLowerCase() === 'x' ? '☑' : '☐'} ${stripInlineMarkdown(task[2])}`,
        fontSize: baseFontSize,
        fontStyle: bold ? 'bold' : italic ? 'italic' : 'normal',
        fill,
        indent: 8,
        lineHeight: 1.22,
      };
    }

    if (unordered) {
      return {
        text: `• ${stripInlineMarkdown(unordered[1])}`,
        fontSize: baseFontSize,
        fontStyle: bold ? 'bold' : italic ? 'italic' : 'normal',
        fill,
        indent: 8,
        lineHeight: 1.22,
      };
    }

    if (ordered) {
      return {
        text: `${ordered[1]} ${stripInlineMarkdown(ordered[2])}`,
        fontSize: baseFontSize,
        fontStyle: bold ? 'bold' : italic ? 'italic' : 'normal',
        fill,
        indent: 8,
        lineHeight: 1.22,
      };
    }

    if (quote) {
      return {
        text: stripInlineMarkdown(quote[1]),
        fontSize: baseFontSize,
        fontStyle: italic ? 'italic' : 'normal',
        fill: '#64748b',
        indent: 12,
        lineHeight: 1.22,
        quote: true,
      };
    }

    return {
      text: stripInlineMarkdown(raw),
      fontSize: baseFontSize,
      fontStyle: code ? 'normal' : bold ? 'bold' : italic ? 'italic' : 'normal',
      fill,
      indent: 0,
      lineHeight: 1.2,
      code,
    };
  });
}

function estimateBlockHeight(block: MarkdownBlock, width: number) {
  const averageCharWidth = block.fontSize * (block.code ? 0.62 : 0.54);
  const availableWidth = Math.max(40, width - block.indent);
  const estimatedLines = Math.max(1, Math.ceil((block.text.length * averageCharWidth) / availableWidth));
  return estimatedLines * block.fontSize * block.lineHeight + 4;
}

function MarkdownText({
  text,
  x,
  y,
  width,
  baseFontSize,
  fill,
  fontFamily,
  align = 'left',
  verticalAlign = 'top',
  height,
}: {
  text: string;
  x: number;
  y: number;
  width: number;
  baseFontSize: number;
  fill: string;
  fontFamily?: string;
  align?: TextHorizontalAlign;
  verticalAlign?: TextVerticalAlign;
  height?: number;
}) {
  const blocks = parseMarkdown(text, baseFontSize, fill);
  const blockHeights = blocks.map((block) => estimateBlockHeight(block, width));
  const totalHeight = blockHeights.reduce((sum, value) => sum + value, 0);
  let cursorY = height && verticalAlign === 'middle' ? Math.max(0, (height - totalHeight) / 2) : height && verticalAlign === 'bottom' ? Math.max(0, height - totalHeight) : 0;

  return (
    <Group x={x} y={y}>
      {blocks.map((block, index) => {
        const blockY = cursorY;
        const blockHeight = blockHeights[index];
        cursorY += blockHeight;

        return (
          <Group key={`${index}-${block.text}`} y={blockY}>
            {block.quote ? <Rect x={0} y={2} width={3} height={Math.max(18, blockHeight - 8)} fill="#94a3b8" cornerRadius={2} /> : null}
            {block.code ? <Rect x={block.indent - 2} y={0} width={Math.min(width, block.text.length * block.fontSize * 0.64 + 12)} height={block.fontSize * 1.42} fill="#e2e8f0" cornerRadius={5} /> : null}
            <Text
              x={block.indent + (block.quote ? 8 : 0)}
              y={0}
              width={width - block.indent}
              text={block.text}
              align={align}
              fontFamily={block.code ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : fontFamily ?? 'Inter, ui-sans-serif, system-ui'}
              fontSize={block.fontSize}
              fontStyle={block.fontStyle}
              lineHeight={block.lineHeight}
              fill={block.fill}
              wrap="word"
            />
          </Group>
        );
      })}
    </Group>
  );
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

  useEffect(() => {
    const handleResize = () => setStageSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const selectedShape = selectedId ? shapes.find((shape) => shape.id === selectedId) : undefined;
    const node = selectedId && selectedShape?.type !== 'connector' ? shapeRefs.current[selectedId] : undefined;
    if (node && transformerRef.current) {
      transformerRef.current.nodes([node]);
      transformerRef.current.getLayer()?.batchDraw();
    } else {
      transformerRef.current?.nodes([]);
    }
  }, [selectedId, shapes]);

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
      onShapesChange([...shapes, { id, type: 'pen', points: [point.x - 36, point.y, point.x - 12, point.y - 20, point.x + 14, point.y + 22, point.x + 42, point.y - 8], stroke: style.stroke, strokeWidth: style.strokeWidth }]);
      if (mode === 'draw') setDraftId(id);
      return;
    }

    if (tool === 'connector') {
      const id = createId('connector');
      const startBindingId = findSnapTarget(point)?.id;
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
          startBindingId,
        },
      ]);
      if (mode === 'draw') setDraftId(id);
      return;
    }

    if (tool === 'rectangle' || tool === 'ellipse') {
      const id = createId(tool);
      const width = mode === 'drop' ? 220 : 1;
      const height = mode === 'drop' ? 132 : 1;
      onShapesChange([...shapes, { id, type: tool, x: point.x - (mode === 'drop' ? width / 2 : 0), y: point.y - (mode === 'drop' ? height / 2 : 0), width, height, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign, ...common }]);
      if (mode === 'draw') setDraftId(id);
      onSelect(id);
      return;
    }

    if (tool === 'sticky') {
      const id = createId('sticky');
      onShapesChange([...shapes, { id, type: 'sticky', x: point.x - 80, y: point.y - 48, width: 178, height: 120, fill: '#fde68a', text: t.newIdea, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign }]);
      onSelect(id);
      return;
    }

    if (tool === 'text') {
      const id = createId('text');
      onShapesChange([...shapes, { id, type: 'text', x: point.x, y: point.y, text: t.newText, fill: style.stroke, textColor: style.textColor, fontFamily: style.fontFamily, fontSize: style.fontSize, textAlign: style.textAlign, verticalAlign: style.verticalAlign }]);
      onSelect(id);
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

  const getConnectorPoints = (connector: Extract<BoardShape, { type: 'connector' }>) => {
    const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
    const findBoundShape = (shapeId?: string) => {
      const shape = shapeId ? shapes.find((item) => item.id === shapeId) : undefined;
      return shape && hasBounds(shape) ? shape : undefined;
    };
    const startTarget = findBoundShape(connector.startBindingId);
    const endTarget = findBoundShape(connector.endBindingId);
    const startToward = endTarget ? getShapeCenter(endTarget) : rawEnd;
    const endToward = startTarget ? getShapeCenter(startTarget) : rawStart;
    const start = startTarget && hasBounds(startTarget) ? getCardinalAnchorPoint(startTarget, startToward) : rawStart;
    const end = endTarget && hasBounds(endTarget) ? getCardinalAnchorPoint(endTarget, endToward) : rawEnd;
    const storedPoints = pointListFromNumbers(connector.points);
    const manualInteriorPoints = connector.routing === 'elbow' && storedPoints.length > 2 ? storedPoints.slice(1, -1) : [];

    if (manualInteriorPoints.length > 0) {
      return pointListToNumbers([start, ...manualInteriorPoints, end]);
    }

    return makeConnectorPoints(start, end, connector.routing);
  };

  const getConnectorEndpoints = (connector: Extract<BoardShape, { type: 'connector' }>) => {
    const points = getConnectorPoints(connector);
    return {
      start: { x: points[0] ?? 0, y: points[1] ?? 0 },
      end: { x: points[points.length - 2] ?? 0, y: points[points.length - 1] ?? 0 },
    };
  };

  const updateConnectorEndpoint = (connector: Extract<BoardShape, { type: 'connector' }>, handle: 'start' | 'end', point: Point, commit = false) => {
    const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
    const otherPoint = handle === 'start' ? rawEnd : rawStart;
    const snapTarget = commit ? findSnapTarget(point, handle === 'start' ? connector.endBindingId : connector.startBindingId) : undefined;
    const nextPoint = snapTarget && hasBounds(snapTarget) ? getCardinalAnchorPoint(snapTarget, otherPoint) : point;

    updateShape(connector.id, {
      points: handle === 'start' ? [nextPoint.x, nextPoint.y, rawEnd.x, rawEnd.y] : [rawStart.x, rawStart.y, nextPoint.x, nextPoint.y],
      ...(handle === 'start' ? { startBindingId: snapTarget?.id } : { endBindingId: snapTarget?.id }),
    } as Partial<BoardShape>);
  };

  const updateSnapPreview = (connector: Extract<BoardShape, { type: 'connector' }>, handle: 'start' | 'end', point: Point) => {
    const snapTarget = findSnapTarget(point, handle === 'start' ? connector.endBindingId : connector.startBindingId);
    if (!snapTarget || !hasBounds(snapTarget)) {
      setSnapPreview(null);
      return;
    }

    const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
    const otherPoint = handle === 'start' ? rawEnd : rawStart;
    setSnapPreview({
      targetId: snapTarget.id,
      point: getCardinalAnchorPoint(snapTarget, otherPoint),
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
      const endPoint = snapTarget && hasBounds(snapTarget) ? getCardinalAnchorPoint(snapTarget, { x: draft.points[0], y: draft.points[1] }) : point;
      if (snapTarget && hasBounds(snapTarget)) {
        setSnapPreview({ targetId: snapTarget.id, point: endPoint });
      } else {
        setSnapPreview(null);
      }
      updateShape(draftId, {
        points: [draft.points[0], draft.points[1], endPoint.x, endPoint.y],
        endBindingId: snapTarget?.id,
      } as Partial<BoardShape>);
    }

    if (draft.type === 'rectangle' || draft.type === 'ellipse') {
      updateShape(draftId, { width: point.x - draft.x, height: point.y - draft.y } as Partial<BoardShape>);
    }
  };

  const handlePointerUp = () => {
    stageRef.current?.draggable(activeTool === 'hand' || spacePressed);
    setSnapPreview(null);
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
          ? ({ ...shape, text: textEditor.value } as BoardShape)
          : shape,
      ),
    );
    setTextEditor(null);
  };

  const renderConnectorHandles = () => {
    const connector = shapes.find((shape): shape is Extract<BoardShape, { type: 'connector' }> => shape.id === selectedId && shape.type === 'connector');
    if (!connector) return null;

    const { start, end } = getConnectorEndpoints(connector);
    const connectorPointList = pointListFromNumbers(getConnectorPoints(connector));
    const renderSegmentHandle = (segmentStart: Point, segmentEnd: Point, segmentIndex: number) => {
      const orientation = getSegmentOrientation(segmentStart, segmentEnd);
      const cursor = orientation === 'horizontal' ? 'ns-resize' : 'ew-resize';

      return (
        <Line
          key={`${connector.id}-segment-${segmentIndex}`}
          x={0}
          y={0}
          points={[segmentStart.x, segmentStart.y, segmentEnd.x, segmentEnd.y]}
          stroke="rgba(8, 145, 178, 0.01)"
          strokeWidth={Math.max(22, connector.strokeWidth + 18)}
          lineCap="round"
          lineJoin="round"
          draggable
          onMouseEnter={(event) => {
            const container = event.target.getStage()?.container();
            if (container) container.style.cursor = cursor;
          }}
          onMouseLeave={(event) => {
            const container = event.target.getStage()?.container();
            if (container) container.style.cursor = '';
          }}
          onClick={(event) => {
            event.cancelBubble = true;
            onSelect(connector.id);
          }}
          onTap={(event) => {
            event.cancelBubble = true;
            onSelect(connector.id);
          }}
          onDragStart={(event) => {
            event.cancelBubble = true;
            onSelect(connector.id);
            segmentDragRef.current = {
              connectorId: connector.id,
              segmentIndex,
              points: pointListFromNumbers(getConnectorPoints(connector)),
            };
          }}
          onDragMove={(event) => {
            event.cancelBubble = true;
            const dragState = segmentDragRef.current;
            if (!dragState || dragState.connectorId !== connector.id || dragState.segmentIndex !== segmentIndex) return;

            const delta = { x: event.target.x(), y: event.target.y() };
            if (Math.abs(delta.x) < 0.5 && Math.abs(delta.y) < 0.5) return;

            const nextPoints = moveConnectorSegment(dragState.points, segmentIndex, delta);
            dragState.points = nextPoints;
            event.target.position({ x: 0, y: 0 });
            updateShape(connector.id, { points: pointListToNumbers(nextPoints) } as Partial<BoardShape>);
          }}
          onDragEnd={(event) => {
            event.cancelBubble = true;
            event.target.position({ x: 0, y: 0 });
            segmentDragRef.current = null;
            const container = event.target.getStage()?.container();
            if (container) container.style.cursor = '';
          }}
        />
      );
    };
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

    return (
      <>
        {connector.routing === 'elbow'
          ? connectorPointList.slice(0, -1).map((point, index) => {
              const nextPoint = connectorPointList[index + 1];
              if (!nextPoint || index === 0 || index >= connectorPointList.length - 2) return null;
              if (Math.hypot(nextPoint.x - point.x, nextPoint.y - point.y) < 16) return null;
              return renderSegmentHandle(point, nextPoint, index);
            })
          : null}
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

  const renderShape = (shape: BoardShape) => {
    const common = {
      id: shape.id,
      ref: (node: Konva.Node | null) => {
        shapeRefs.current[shape.id] = node;
      },
      draggable: activeTool === 'select',
      onClick: () => onSelect(shape.id),
      onTap: () => onSelect(shape.id),
      onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) => {
        if ('x' in shape && 'y' in shape) {
          updateShape(shape.id, { x: event.target.x(), y: event.target.y() } as Partial<BoardShape>);
        }
      },
    };

    if (shape.type === 'pen') {
      return <Line key={shape.id} {...common} points={shape.points} stroke={shape.stroke} strokeWidth={shape.strokeWidth} tension={0.45} lineCap="round" lineJoin="round" />;
    }

    if (shape.type === 'connector') {
      const connectorPoints = getConnectorPoints(shape);
      const visualProps = {
        ...common,
        points: connectorPoints,
        stroke: shape.stroke,
        fill: shape.stroke,
        strokeWidth: shape.strokeWidth,
        dash: shape.lineStyle === 'dashed' ? [12, 8] : undefined,
        lineCap: 'round' as const,
        lineJoin: 'round' as const,
      };

      return (
        <Group key={shape.id}>
          <Line
            id={`${shape.id}-hit`}
            points={connectorPoints}
            stroke="rgba(0,0,0,0.01)"
            strokeWidth={Math.max(18, shape.strokeWidth + 14)}
            lineCap="round"
            lineJoin="round"
            onClick={() => onSelect(shape.id)}
            onTap={() => onSelect(shape.id)}
          />
          {shape.arrowHead === 'none' ? <Line {...visualProps} /> : <Arrow {...visualProps} pointerLength={12} pointerWidth={12} />}
        </Group>
      );
    }

    if (shape.type === 'rectangle') {
      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y} onDblClick={() => openTextEditor(shape)} onDblTap={() => openTextEditor(shape)}>
          <Rect width={shape.width} height={shape.height} fill={shape.fill} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={shape.opacity} cornerRadius={12} />
          {shape.text ? <MarkdownText text={shape.text} x={16} y={16} width={Math.abs(shape.width) - 32} height={Math.abs(shape.height) - 32} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
        </Group>
      );
    }

    if (shape.type === 'ellipse') {
      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y} onDblClick={() => openTextEditor(shape)} onDblTap={() => openTextEditor(shape)}>
          <Ellipse x={shape.width / 2} y={shape.height / 2} radiusX={Math.abs(shape.width / 2)} radiusY={Math.abs(shape.height / 2)} fill={shape.fill} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={shape.opacity} />
          {shape.text ? <MarkdownText text={shape.text} x={22} y={16} width={Math.abs(shape.width) - 44} height={Math.abs(shape.height) - 32} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
        </Group>
      );
    }

    if (shape.type === 'sticky') {
      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y} onDblClick={() => openTextEditor(shape)} onDblTap={() => openTextEditor(shape)}>
          <Rect width={shape.width} height={shape.height} fill={shape.fill} shadowColor="#94a3b8" shadowBlur={16} shadowOpacity={0.18} cornerRadius={8} />
          <MarkdownText text={shape.text} x={18} y={18} width={shape.width - 36} height={shape.height - 36} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} />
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
      return (
        <Group
          key={shape.id}
          {...common}
          x={shape.x}
          y={shape.y}
          onDblClick={() => openTextEditor(shape)}
          onDblTap={() => openTextEditor(shape)}
        >
          <MarkdownText text={shape.text} x={0} y={0} width={420} height={160} baseFontSize={shape.fontSize} fill={shape.textColor ?? shape.fill} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} />
        </Group>
      );
    }

    return null;
  };

  return (
    <main
      className={spacePressed ? 'canvas-shell panning' : 'canvas-shell'}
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
      {textEditor ? (
        <textarea
          className="canvas-text-editor"
          value={textEditor.value}
          autoFocus
          style={{
            left: textEditor.x,
            top: textEditor.y,
            width: textEditor.width,
            height: textEditor.height,
            color: textEditor.color,
            fontFamily: textEditor.fontFamily,
            fontSize: `${Math.max(14, textEditor.fontSize * scale)}px`,
          }}
          onChange={(event) => setTextEditor({ ...textEditor, value: event.target.value })}
          onBlur={commitTextEditor}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setTextEditor(null);
            }
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              commitTextEditor();
            }
          }}
        />
      ) : null}
    </main>
  );
}
