import { ConnectorLabel } from './ConnectorLabel';
import { getConnectorLabelCenter } from '../connectorLabel';
import { memo } from 'react';
import { Arrow, Ellipse, Group, Image as KonvaImage, Line, Rect, Text } from 'react-konva';
import type Konva from 'konva';
import { ARTICLE_REFERENCE_EXCERPT_FONT_SIZE, ARTICLE_REFERENCE_ICON_SIZE, ARTICLE_REFERENCE_PADDING, ARTICLE_REFERENCE_TITLE_FONT_SIZE, ARTICLE_REFERENCE_TITLE_LINE_HEIGHT, ARTICLE_REFERENCE_TITLE_X, getArticleReferenceLayout } from '@/articleLayout';
import type { BoardShape } from '@/types';
import type { ConnectorShape } from '../canvasGeometry';
import type { EditableShape } from '../types';
import { dashForLineStyle, isBoxShape } from '../shapeKinds';
import { MarkdownText } from './MarkdownText';

export type ShapeNodeCallbacks = {
  onConnectorClick: (id: string, additive?: boolean, primary?: boolean) => void;
  registerNode: (id: string, node: Konva.Node | null) => void;
  /** `additive` is true for Shift/Cmd/Ctrl clicks, which add to or remove from the selection. */
  onSelectShape: (id: string, additive?: boolean) => void;
  /** The shape the pointer is over, or undefined when it leaves one. */
  onHoverShape: (id: string | undefined) => void;
  onShapeDragStart: (shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => void;
  onShapeDragMove: (shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => void;
  onShapeDragEnd: (shape: BoardShape, event: Konva.KonvaEventObject<DragEvent>) => void;
  onShapeTransformEnd: (shape: BoardShape, event: Konva.KonvaEventObject<Event>) => void;
  onConnectorTranslateEnd: (shape: ConnectorShape, event: Konva.KonvaEventObject<DragEvent>) => void;
  onOpenTextEditor: (shape: EditableShape) => void;
  onOpenArticle: (articleId: string) => void;
};

type ShapeNodeProps = {
  shape: BoardShape;
  draggable: boolean;
  showText: boolean;
  image?: HTMLImageElement;
  connectorPoints?: number[];
  emptyArticleText: string;
  openArticleText: string;
  /** Marked by the eraser: drawn faded until the stroke ends. */
  erasing?: boolean;
  callbacks: ShapeNodeCallbacks;
};

type PointerLikeEvent = Konva.KonvaEventObject<MouseEvent | TouchEvent>;

function isAdditiveClick(event: PointerLikeEvent) {
  const native = event.evt as Partial<MouseEvent> | undefined;
  return Boolean(native?.shiftKey || native?.metaKey || native?.ctrlKey);
}

/** Left button (or a tap); the middle button pans and the right one is for menus. */
function isPrimaryClick(event: PointerLikeEvent) {
  const button = (event.evt as Partial<MouseEvent> | undefined)?.button;
  return button === undefined || button === 0;
}

export const ShapeNode = memo(function ShapeNode({ shape, draggable, showText, image, connectorPoints, emptyArticleText, openArticleText, erasing, callbacks }: ShapeNodeProps) {
  const fade = erasing ? 0.25 : 1;
  const common = {
    id: shape.id,
    ref: (node: Konva.Node | null) => {
      callbacks.registerNode(shape.id, node);
    },
    draggable,
    onClick: (event: PointerLikeEvent) => {
      if (isPrimaryClick(event)) callbacks.onSelectShape(shape.id, isAdditiveClick(event));
    },
    onTap: (event: PointerLikeEvent) => callbacks.onSelectShape(shape.id, isAdditiveClick(event)),
    onMouseEnter: () => callbacks.onHoverShape(shape.id),
    onMouseLeave: () => callbacks.onHoverShape(undefined),
    onDragStart: (event: Konva.KonvaEventObject<DragEvent>) => callbacks.onShapeDragStart(shape, event),
    onDragMove: (event: Konva.KonvaEventObject<DragEvent>) => callbacks.onShapeDragMove(shape, event),
    onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) => callbacks.onShapeDragEnd(shape, event),
    onTransformEnd: (event: Konva.KonvaEventObject<Event>) => callbacks.onShapeTransformEnd(shape, event),
  };

  if (shape.type === 'pen') {
    return <Line {...common} points={shape.points} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={(shape.opacity ?? 1) * fade} tension={0.45} lineCap="round" lineJoin="round" perfectDrawEnabled={false} />;
  }

  if (shape.type === 'connector') {
    const points = connectorPoints ?? shape.points;
    const connectorDragHandlers = {
      draggable,
      onDragStart: (event: Konva.KonvaEventObject<DragEvent>) => {
        event.cancelBubble = true;
        callbacks.onSelectShape(shape.id);
      },
      onDragMove: (event: Konva.KonvaEventObject<DragEvent>) => {
        event.cancelBubble = true;
      },
      onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) => callbacks.onConnectorTranslateEnd(shape, event),
    };
    const isCurve = shape.routing === 'curve';
    const visualProps = {
      ...common,
      draggable: false,
      onClick: undefined,
      onTap: undefined,
      onDragStart: undefined,
      onDragMove: undefined,
      onDragEnd: undefined,
      points,
      stroke: shape.stroke,
      fill: shape.stroke,
      strokeWidth: shape.strokeWidth,
      dash: dashForLineStyle(shape.lineStyle, shape.strokeWidth),
      lineCap: 'round' as const,
      lineJoin: 'round' as const,
      bezier: isCurve,
      perfectDrawEnabled: false,
    };
    const labelCenter = shape.label ? getConnectorLabelCenter(points, shape.routing) : null;

    return (
      <Group {...connectorDragHandlers} opacity={(shape.opacity ?? 1) * fade}
        onMouseEnter={() => callbacks.onHoverShape(shape.id)}
        onMouseLeave={() => callbacks.onHoverShape(undefined)}
        onClick={(event) => callbacks.onConnectorClick(shape.id, isAdditiveClick(event), isPrimaryClick(event))}
        onTap={(event) => callbacks.onConnectorClick(shape.id, isAdditiveClick(event))}
      >
        <Line
          id={`${shape.id}-hit`}
          points={points}
          stroke="rgba(0,0,0,0.01)"
          strokeWidth={Math.max(18, shape.strokeWidth + 14)}
          lineCap="round"
          lineJoin="round"
          bezier={isCurve}
          perfectDrawEnabled={false}
        />
        {shape.arrowHead === 'none' ? (
          <Line {...visualProps} />
        ) : (
          <Arrow {...visualProps} pointerAtBeginning={shape.arrowHead === 'both'} pointerAtEnding={shape.arrowHead === 'end' || shape.arrowHead === 'both'} pointerLength={15} pointerWidth={15} />
        )}
        {shape.label && showText && labelCenter ? (
          <ConnectorLabel
            connectorId={shape.id}
            text={shape.label}
            center={labelCenter}
            fontSize={shape.fontSize}
            textColor={shape.textColor}
            fontFamily={shape.fontFamily}
            onHover={callbacks.onHoverShape}
          />
        ) : null}
      </Group>
    );
  }

  if (isBoxShape(shape)) {
    const width = shape.width;
    const height = shape.height;
    const outline = {
      fill: shape.fill,
      stroke: shape.stroke,
      strokeWidth: shape.strokeWidth,
      opacity: shape.opacity,
      dash: dashForLineStyle(shape.strokeStyle, shape.strokeWidth),
      lineCap: shape.strokeStyle === 'dotted' ? ('round' as const) : undefined,
      perfectDrawEnabled: false,
    };
    // Where text sits inside each outline.
    const textBox =
      shape.type === 'rectangle'
        ? { x: 16, y: 16, width: Math.abs(width) - 32, height: Math.abs(height) - 32 }
        : shape.type === 'ellipse'
          ? { x: 22, y: 16, width: Math.abs(width) - 44, height: Math.abs(height) - 32 }
          : { x: Math.abs(width) / 4, y: Math.abs(height) / 4, width: Math.abs(width) / 2, height: Math.abs(height) / 2 };

    return (
      <Group {...common} x={shape.x} y={shape.y} rotation={shape.rotation ?? 0} opacity={fade} onDblClick={() => callbacks.onOpenTextEditor(shape)} onDblTap={() => callbacks.onOpenTextEditor(shape)}>
        {shape.type === 'rectangle' ? (
          <Rect width={width} height={height} cornerRadius={shape.sharpCorners ? 0 : 12} {...outline} />
        ) : shape.type === 'ellipse' ? (
          <Ellipse x={width / 2} y={height / 2} radiusX={Math.abs(width / 2)} radiusY={Math.abs(height / 2)} {...outline} />
        ) : (
          <Line points={[width / 2, 0, width, height / 2, width / 2, height, 0, height / 2]} closed lineJoin="round" {...outline} />
        )}
        {shape.text && showText ? <MarkdownText text={shape.text} {...textBox} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
      </Group>
    );
  }

  if (shape.type === 'sticky') {
    return (
      <Group {...common} x={shape.x} y={shape.y} rotation={shape.rotation ?? 0} opacity={(shape.opacity ?? 1) * fade} onDblClick={() => callbacks.onOpenTextEditor(shape)} onDblTap={() => callbacks.onOpenTextEditor(shape)}>
        <Rect width={shape.width} height={shape.height} fill={shape.fill} shadowColor="#94a3b8" shadowBlur={16} shadowOpacity={0.18} cornerRadius={8} perfectDrawEnabled={false} shadowForStrokeEnabled={false} />
        {showText ? <MarkdownText text={shape.text} x={18} y={18} width={shape.width - 36} height={shape.height - 36} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
      </Group>
    );
  }

  if (shape.type === 'image') {
    return (
      <KonvaImage
        {...common}
        x={shape.x}
        y={shape.y}
        rotation={shape.rotation ?? 0}
        width={shape.width}
        height={shape.height}
        image={image}
        opacity={shape.opacity * fade}
        cornerRadius={8}
        perfectDrawEnabled={false}
      />
    );
  }

  if (shape.type === 'article') {
    const articleLayout = getArticleReferenceLayout({ title: shape.title, width: shape.width, height: shape.height });
    const articleWidth = articleLayout.width;
    const articleHeight = articleLayout.height;

    return (
      <Group {...common} x={shape.x} y={shape.y} rotation={shape.rotation ?? 0} opacity={fade} onDblClick={() => callbacks.onOpenArticle(shape.articleId)} onDblTap={() => callbacks.onOpenArticle(shape.articleId)}>
        <Rect width={articleWidth} height={articleHeight} fill="#ffffff" stroke="#c4b5fd" strokeWidth={2} cornerRadius={10} shadowColor="#94a3b8" shadowBlur={14} shadowOpacity={0.16} perfectDrawEnabled={false} shadowForStrokeEnabled={false} />
        <Rect x={ARTICLE_REFERENCE_PADDING} y={ARTICLE_REFERENCE_PADDING} width={ARTICLE_REFERENCE_ICON_SIZE} height={ARTICLE_REFERENCE_ICON_SIZE} fill="#f5f3ff" stroke="#ddd6fe" strokeWidth={1} cornerRadius={8} perfectDrawEnabled={false} />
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
            text={shape.excerpt || emptyArticleText}
            fontSize={ARTICLE_REFERENCE_EXCERPT_FONT_SIZE}
            lineHeight={1.18}
            fill="#6b7280"
            fontFamily="Inter, ui-sans-serif, system-ui"
            wrap="word"
            ellipsis
          />
        ) : null}
        <Text x={ARTICLE_REFERENCE_PADDING} y={articleLayout.footerY} text={openArticleText} fontSize={11} fill="#7c3aed" fontFamily="Inter, ui-sans-serif, system-ui" />
      </Group>
    );
  }

  if (shape.type === 'text') {
    return (
      <Group
        {...common}
        x={shape.x}
        y={shape.y}
        rotation={shape.rotation ?? 0}
        opacity={(shape.opacity ?? 1) * fade}
        onDblClick={() => callbacks.onOpenTextEditor(shape)}
        onDblTap={() => callbacks.onOpenTextEditor(shape)}
      >
        {showText ? <MarkdownText text={shape.text} x={0} y={0} width={420} height={160} baseFontSize={shape.fontSize} fill={shape.textColor ?? shape.fill} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
      </Group>
    );
  }

  return null;
});
