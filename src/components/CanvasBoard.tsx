import { useEffect, useMemo, useRef, useState } from 'react';
import { Arrow, Ellipse, Group, Image as KonvaImage, Layer, Line, Rect, Stage, Text, Transformer } from 'react-konva';
import type Konva from 'konva';
import type { Messages } from '../i18n';
import type { BoardShape, BoardStyle, Point, Tool } from '../types';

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
}: {
  text: string;
  x: number;
  y: number;
  width: number;
  baseFontSize: number;
  fill: string;
}) {
  let cursorY = 0;

  return (
    <Group x={x} y={y}>
      {parseMarkdown(text, baseFontSize, fill).map((block, index) => {
        const blockY = cursorY;
        const blockHeight = estimateBlockHeight(block, width);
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
              fontFamily={block.code ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : 'Inter, ui-sans-serif, system-ui'}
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
  const [stageSize, setStageSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));

  useEffect(() => {
    const handleResize = () => setStageSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const node = selectedId ? shapeRefs.current[selectedId] : undefined;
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

      if (isEditingText || !selectedId || (event.key !== 'Delete' && event.key !== 'Backspace')) return;

      event.preventDefault();
      onShapesChange(shapes.filter((shape) => shape.id !== selectedId));
      onSelect(undefined);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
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

  const addShape = (point: Point) => {
    const common = {
      fill: style.fill,
      stroke: style.stroke,
      strokeWidth: style.strokeWidth,
      opacity: style.opacity,
    };

    if (activeTool === 'pen') {
      const id = createId('pen');
      onShapesChange([...shapes, { id, type: 'pen', points: [point.x, point.y], stroke: style.stroke, strokeWidth: style.strokeWidth }]);
      setDraftId(id);
      return;
    }

    if (activeTool === 'connector') {
      const id = createId('connector');
      onShapesChange([...shapes, { id, type: 'connector', points: [point.x, point.y, point.x + 1, point.y + 1], stroke: style.stroke, strokeWidth: style.strokeWidth }]);
      setDraftId(id);
      return;
    }

    if (activeTool === 'rectangle' || activeTool === 'ellipse') {
      const id = createId(activeTool);
      onShapesChange([...shapes, { id, type: activeTool, x: point.x, y: point.y, width: 1, height: 1, ...common }]);
      setDraftId(id);
      onSelect(id);
      return;
    }

    if (activeTool === 'sticky') {
      const id = createId('sticky');
      onShapesChange([...shapes, { id, type: 'sticky', x: point.x - 80, y: point.y - 48, width: 178, height: 120, fill: '#fde68a', text: t.newIdea }]);
      onSelect(id);
      return;
    }

    if (activeTool === 'text') {
      const id = createId('text');
      onShapesChange([...shapes, { id, type: 'text', x: point.x, y: point.y, text: t.newText, fill: style.stroke, fontSize: style.fontSize }]);
      onSelect(id);
    }
  };

  const updateShape = (id: string, patch: Partial<BoardShape>) => {
    onShapesChange(shapes.map((shape) => (shape.id === id ? ({ ...shape, ...patch } as BoardShape) : shape)));
  };

  const handlePointerDown = (event: Konva.KonvaEventObject<PointerEvent>) => {
    const stage = stageRef.current;
    if (!stage) return;

    const clickedCanvas = event.target === stage;
    if (activeTool === 'select' && clickedCanvas) {
      onSelect(undefined);
      return;
    }

    if (activeTool === 'hand') {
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
      updateShape(draftId, { points: [draft.points[0], draft.points[1], point.x, point.y] } as Partial<BoardShape>);
    }

    if (draft.type === 'rectangle' || draft.type === 'ellipse') {
      updateShape(draftId, { width: point.x - draft.x, height: point.y - draft.y } as Partial<BoardShape>);
    }
  };

  const handlePointerUp = () => {
    stageRef.current?.draggable(activeTool === 'hand');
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
      return <Arrow key={shape.id} {...common} points={shape.points} pointerLength={12} pointerWidth={12} stroke={shape.stroke} fill={shape.stroke} strokeWidth={shape.strokeWidth} lineCap="round" />;
    }

    if (shape.type === 'rectangle') {
      return <Rect key={shape.id} {...common} x={shape.x} y={shape.y} width={shape.width} height={shape.height} fill={shape.fill} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={shape.opacity} cornerRadius={12} />;
    }

    if (shape.type === 'ellipse') {
      return <Ellipse key={shape.id} {...common} x={shape.x + shape.width / 2} y={shape.y + shape.height / 2} radiusX={Math.abs(shape.width / 2)} radiusY={Math.abs(shape.height / 2)} fill={shape.fill} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={shape.opacity} />;
    }

    if (shape.type === 'sticky') {
      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y}>
          <Rect width={shape.width} height={shape.height} fill={shape.fill} shadowColor="#94a3b8" shadowBlur={16} shadowOpacity={0.18} cornerRadius={8} />
          <MarkdownText text={shape.text} x={18} y={18} width={shape.width - 36} baseFontSize={18} fill="#334155" />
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
      return (
        <Group key={shape.id} {...common} x={shape.x} y={shape.y} onDblClick={() => onArticleOpen?.(shape.articleId)} onDblTap={() => onArticleOpen?.(shape.articleId)}>
          <Rect width={shape.width} height={shape.height} fill="#ffffff" stroke="#c4b5fd" strokeWidth={2} cornerRadius={10} shadowColor="#94a3b8" shadowBlur={14} shadowOpacity={0.16} />
          <Rect x={14} y={14} width={34} height={34} fill="#f5f3ff" stroke="#ddd6fe" strokeWidth={1} cornerRadius={8} />
          <Text x={24} y={20} text="T" fontSize={20} fontStyle="bold" fill="#7c3aed" fontFamily="Inter, ui-sans-serif, system-ui" />
          <Text x={58} y={14} width={shape.width - 76} text={shape.title} fontSize={16} fontStyle="bold" fill="#171717" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis />
          <Text x={58} y={39} width={shape.width - 76} height={42} text={shape.excerpt || t.emptyArticle} fontSize={12} fill="#6b7280" fontFamily="Inter, ui-sans-serif, system-ui" wrap="word" ellipsis />
          <Text x={14} y={shape.height - 26} text={t.doubleClickOpenArticle} fontSize={11} fill="#7c3aed" fontFamily="Inter, ui-sans-serif, system-ui" />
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
        >
          <MarkdownText text={shape.text} x={0} y={0} width={420} baseFontSize={shape.fontSize} fill={shape.fill} />
        </Group>
      );
    }

    return null;
  };

  return (
    <main className="canvas-shell">
      <Stage
        ref={stageRef}
        width={stageSize.width}
        height={stageSize.height}
        scaleX={scale}
        scaleY={scale}
        x={position.x}
        y={position.y}
        draggable={activeTool === 'hand'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onWheel={handleWheel}
        onDragEnd={handleDragEnd}
      >
        <Layer listening={false}>{gridLines}</Layer>
        <Layer>
          {shapes.map(renderShape)}
          <Transformer ref={transformerRef} rotateEnabled={false} borderStroke="#0891b2" anchorFill="#ffffff" anchorStroke="#0891b2" anchorSize={9} />
        </Layer>
      </Stage>
    </main>
  );
}
