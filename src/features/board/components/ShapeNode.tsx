import { memo } from 'react';
import { Arrow, Ellipse, Group, Image as KonvaImage, Line, Rect, Text } from 'react-konva';
import type Konva from 'konva';
import { ARTICLE_REFERENCE_EXCERPT_FONT_SIZE, ARTICLE_REFERENCE_ICON_SIZE, ARTICLE_REFERENCE_PADDING, ARTICLE_REFERENCE_TITLE_FONT_SIZE, ARTICLE_REFERENCE_TITLE_LINE_HEIGHT, ARTICLE_REFERENCE_TITLE_X, getArticleReferenceLayout } from '@/articleLayout';
import type { BoardShape } from '@/types';
import type { ConnectorShape } from '../canvasGeometry';
import type { EditableShape } from '../types';
import { MarkdownText } from './MarkdownText';

export type ShapeNodeCallbacks = {
  registerNode: (id: string, node: Konva.Node | null) => void;
  onSelectShape: (id: string) => void;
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
  isSelected?: boolean;
  /** Inverse zoom compensation (≤1) so connector hit areas keep a usable on-screen width when zoomed out. */
  hitScale?: number;
  image?: HTMLImageElement;
  connectorPoints?: number[];
  emptyArticleText: string;
  openArticleText: string;
  callbacks: ShapeNodeCallbacks;
};

function setStageCursor(event: Konva.KonvaEventObject<MouseEvent>, cursor: string) {
  const container = event.target.getStage()?.container();
  if (container) container.style.cursor = cursor;
}

export const ShapeNode = memo(function ShapeNode({ shape, draggable, showText, isSelected, hitScale, image, connectorPoints, emptyArticleText, openArticleText, callbacks }: ShapeNodeProps) {
  const common = {
    id: shape.id,
    ref: (node: Konva.Node | null) => {
      callbacks.registerNode(shape.id, node);
    },
    draggable,
    onClick: () => callbacks.onSelectShape(shape.id),
    onTap: () => callbacks.onSelectShape(shape.id),
    onDragMove: (event: Konva.KonvaEventObject<DragEvent>) => callbacks.onShapeDragMove(shape, event),
    onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) => callbacks.onShapeDragEnd(shape, event),
    onTransformEnd: (event: Konva.KonvaEventObject<Event>) => callbacks.onShapeTransformEnd(shape, event),
  };

  if (shape.type === 'pen') {
    return <Line {...common} points={shape.points} stroke={shape.stroke} strokeWidth={shape.strokeWidth} tension={0.45} lineCap="round" lineJoin="round" perfectDrawEnabled={false} />;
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
      points,
      stroke: shape.stroke,
      fill: shape.stroke,
      strokeWidth: shape.strokeWidth,
      dash: shape.lineStyle === 'dashed' ? [12, 8] : undefined,
      lineCap: 'round' as const,
      lineJoin: 'round' as const,
      bezier: isCurve,
      perfectDrawEnabled: false,
    };

    return (
      <Group {...connectorDragHandlers}>
        {isSelected ? (
          <Line
            points={points}
            stroke="#0891b2"
            strokeWidth={shape.strokeWidth + 6}
            opacity={0.22}
            lineCap="round"
            lineJoin="round"
            bezier={isCurve}
            perfectDrawEnabled={false}
            listening={false}
          />
        ) : null}
        <Line
          id={`${shape.id}-hit`}
          points={points}
          stroke="rgba(0,0,0,0.01)"
          strokeWidth={Math.max(18, shape.strokeWidth + 14) / (hitScale ?? 1)}
          lineCap="round"
          lineJoin="round"
          bezier={isCurve}
          perfectDrawEnabled={false}
          onClick={() => callbacks.onSelectShape(shape.id)}
          onTap={() => callbacks.onSelectShape(shape.id)}
          onMouseEnter={(event) => setStageCursor(event, 'pointer')}
          onMouseLeave={(event) => setStageCursor(event, '')}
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
    return (
      <Group {...common} x={shape.x} y={shape.y} onDblClick={() => callbacks.onOpenTextEditor(shape)} onDblTap={() => callbacks.onOpenTextEditor(shape)}>
        <Rect width={shape.width} height={shape.height} fill={shape.fill} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={shape.opacity} cornerRadius={12} perfectDrawEnabled={false} />
        {shape.text && showText ? <MarkdownText text={shape.text} x={16} y={16} width={Math.abs(shape.width) - 32} height={Math.abs(shape.height) - 32} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
      </Group>
    );
  }

  if (shape.type === 'ellipse') {
    return (
      <Group {...common} x={shape.x} y={shape.y} onDblClick={() => callbacks.onOpenTextEditor(shape)} onDblTap={() => callbacks.onOpenTextEditor(shape)}>
        <Ellipse x={shape.width / 2} y={shape.height / 2} radiusX={Math.abs(shape.width / 2)} radiusY={Math.abs(shape.height / 2)} fill={shape.fill} stroke={shape.stroke} strokeWidth={shape.strokeWidth} opacity={shape.opacity} perfectDrawEnabled={false} />
        {shape.text && showText ? <MarkdownText text={shape.text} x={22} y={16} width={Math.abs(shape.width) - 44} height={Math.abs(shape.height) - 32} baseFontSize={shape.fontSize ?? 18} fill={shape.textColor ?? '#334155'} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
      </Group>
    );
  }

  if (shape.type === 'sticky') {
    return (
      <Group {...common} x={shape.x} y={shape.y} onDblClick={() => callbacks.onOpenTextEditor(shape)} onDblTap={() => callbacks.onOpenTextEditor(shape)}>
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
        width={shape.width}
        height={shape.height}
        image={image}
        opacity={shape.opacity}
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
      <Group {...common} x={shape.x} y={shape.y} onDblClick={() => callbacks.onOpenArticle(shape.articleId)} onDblTap={() => callbacks.onOpenArticle(shape.articleId)}>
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
        onDblClick={() => callbacks.onOpenTextEditor(shape)}
        onDblTap={() => callbacks.onOpenTextEditor(shape)}
      >
        {showText ? <MarkdownText text={shape.text} x={0} y={0} width={420} height={160} baseFontSize={shape.fontSize} fill={shape.textColor ?? shape.fill} fontFamily={shape.fontFamily} align={shape.textAlign} verticalAlign={shape.verticalAlign} /> : null}
      </Group>
    );
  }

  return null;
});
