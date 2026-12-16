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
import { estimateMarkdownTextHeight } from '../textSizing';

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
  onOpenResource?: (ref: import('../../../../shared/resources').ResourceReference) => void;
  onOpenArticle: (articleId: string) => void;
  onRenameFrame?: (frame: Extract<BoardShape, { type: 'frame' }>) => void;
  onOpenBookmark?: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => void;
  onOpenVideo?: (video: Extract<BoardShape, { type: 'video' }>) => void;
  onOpenSubBoard?: (boardRef: Extract<BoardShape, { type: 'boardRef' }>) => void;
  onOpenPdfPage?: (pdfPage: Extract<BoardShape, { type: 'pdfPage' }>) => void;
};

type ShapeNodeProps = {
  shape: BoardShape;
  draggable: boolean;
  showText: boolean;
  image?: HTMLImageElement;
  connectorPoints?: number[];
  resourceSummary?: import('../../../../shared/resources').ResourceSummary;
  resourceLabel?: string;
  emptyArticleText: string;
  openArticleText: string;
  /** Marked by the eraser: drawn faded until the stroke ends. */
  erasing?: boolean;
  /** Dimmed in Draft / Version Diff review mode (unchanged background shape → 0.45 opacity). */
  dimmed?: boolean;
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

export const ShapeNode = memo(function ShapeNode({ shape, draggable, showText, image, connectorPoints, resourceSummary, resourceLabel, emptyArticleText, openArticleText, erasing, dimmed, callbacks }: ShapeNodeProps) {
  const fade = erasing ? 0.25 : dimmed ? 0.45 : 1;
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
    // Keep linked content inside its box when the source text grows. The
    // board, thumbnail and player all use this same layout.
    if (shape.type === 'rectangle' && (shape.pageSlot !== undefined || shape.topicRoot)) {
      const bullet = (shape.pageSlot ?? 0) > 0;
      const inset = bullet ? 76 : 14;
      const innerWidth = Math.max(1, Math.abs(width) - inset - 14);
      const innerHeight = Math.max(1, Math.abs(height) - 12);
      const text = shape.text ?? '';
      let size = shape.fontSize ?? 16;
      while (size > 10 && estimateMarkdownTextHeight(text, innerWidth, size) > innerHeight) {
        size = Math.max(10, Math.floor(size * 0.85));
      }
      return (
        <Group {...common} x={shape.x} y={shape.y} rotation={shape.rotation ?? 0} opacity={fade}
          onDblClick={() => callbacks.onOpenTextEditor(shape)} onDblTap={() => callbacks.onOpenTextEditor(shape)}>
          <Rect width={width} height={height} cornerRadius={shape.sharpCorners ? 0 : 12} {...outline} opacity={shape.opacity} />
          {showText && (
            <Group clipX={0} clipY={0} clipWidth={Math.abs(width)} clipHeight={Math.abs(height)}>
              {bullet && <Text text={String(shape.pageSlot).padStart(2, '0')} x={16} width={44}
                height={Math.abs(height)} align="center" verticalAlign="middle" fontStyle="bold" fontSize={20} fill="#476591" />}
              <MarkdownText text={text} x={inset} y={6} width={innerWidth} height={innerHeight}
                baseFontSize={size} fill={shape.textColor ?? '#193356'} fontFamily={shape.fontFamily}
                align={shape.textAlign} verticalAlign={shape.verticalAlign} />
            </Group>
          )}
        </Group>
      );
    }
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

  if (shape.type === 'resource') {
    const { width, height, resourceKind, resourceId, title } = shape;
    const map = resourceKind === 'mindmap';
    const accent = map ? '#087764' : '#b44c1e';
    const summary = resourceSummary?.kind===resourceKind?resourceSummary:undefined;
    const topics = summary?.outline ?? [];
    const branches = topics.filter(n=>n.parent===topics[0]?.id).slice(0,3);
    const preview = !!(height >= 128 && width >= 220 && summary && (map?topics.length:summary.preview?.length));
    const open = () => callbacks.onOpenResource?.({ resourceKind, resourceId, title });
    return (
      <Group {...common} x={shape.x} y={shape.y} rotation={shape.rotation ?? 0} opacity={fade} onDblClick={open} onDblTap={open}>
        <Rect width={width} height={height} fill={map ? '#effcf6' : '#fff5eb'} stroke={accent} strokeWidth={1.5} cornerRadius={14}/>
        <Group clipWidth={width} clipHeight={height}>
          <Text x={18} y={18} text={resourceLabel ?? (map ? 'Mind map' : 'Slides')} fontSize={14} fontStyle="bold" fill={accent}/>
          <Text x={width - 36} y={16} text="↗" fontSize={19} fill={accent}/>
          <Text x={18} y={43} width={Math.max(1, width - 36)} height={preview ? 26 : Math.max(1, height - 55)} text={summary?.title ?? title} fontSize={preview ? 17 : 21} fontStyle="bold" fill="#14213b" lineHeight={1.3} wrap={preview?'none':'char'} ellipsis/>
          {preview && map ? (
            <Group y={72} listening={false}>
              {branches.map((n,i)=>{
                const y=(height-78)*(i+.5)/branches.length;
                return <Group key={n.id}>
                  <Line points={[width*.42,(height-78)/2,width*.56,y]} stroke={accent}/>
                  <Text x={width*.58} y={y-7} width={width*.4-8} text={n.label} fontSize={13} fill={accent} wrap="none" ellipsis/>
                </Group>
              })}
              <Rect x={14} y={(height-78)/2-14} width={width*.42-14} height={28} fill="#193353" cornerRadius={6}/>
              <Text x={19} y={(height-78)/2-7} width={width*.42-23} fontSize={13} fill="white" text={topics[0].label} wrap="none" align="center" ellipsis/>
            </Group>
          ) : preview && summary?.preview ? (
            <Group y={70} listening={false}>
              <Rect x={14} width={width-28} height={height-80} fill={summary.theme==='ink'?'#193353':summary.theme==='ocean'?'#dcf6f5':'#fff1db'} cornerRadius={6}/>
              <Text x={27} y={12} width={width-54} height={height-98} text={summary.preview.join('\n')} fontSize={14} lineHeight={1.45} fill={summary.theme==='ink'?'#fff':'#193353'} ellipsis/>
            </Group>
          ):null}
        </Group>
      </Group>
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

  if (shape.type === 'frame') {
    const w = Math.abs(shape.width);
    const h = Math.abs(shape.height);
    const offsetX = shape.width < 0 ? shape.width : 0;
    const offsetY = shape.height < 0 ? shape.height : 0;
    const titleText = shape.title?.trim() || 'Frame';
    const pillWidth = Math.min(Math.max(96, titleText.length * 9 + 28), Math.max(120, w));

    return (
      <Group
        {...common}
        x={shape.x + offsetX}
        y={shape.y + offsetY}
        rotation={shape.rotation ?? 0}
        opacity={(shape.opacity ?? 0.92) * fade}
        onDblClick={() => callbacks.onRenameFrame?.(shape)}
        onDblTap={() => callbacks.onRenameFrame?.(shape)}
      >
        <Rect
          width={w}
          height={h}
          fill={shape.fill || '#f8fafc'}
          stroke={shape.stroke || '#cbd5e1'}
          strokeWidth={1.5}
          cornerRadius={14}
          dash={[8, 5]}
          perfectDrawEnabled={false}
        />
        <Rect
          x={0}
          y={-28}
          width={pillWidth}
          height={24}
          fill={shape.stroke || '#cbd5e1'}
          cornerRadius={7}
          opacity={0.22}
          perfectDrawEnabled={false}
        />
        {showText ? (
          <Text
            x={10}
            y={-22}
            width={pillWidth - 16}
            height={18}
            text={titleText}
            fontSize={12}
            fontStyle="bold"
            fill="#334155"
            fontFamily="Inter, ui-sans-serif, system-ui"
            ellipsis
            wrap="none"
          />
        ) : null}
      </Group>
    );
  }

  if (shape.type === 'bookmark') {
    const w = Math.max(240, Math.abs(shape.width));
    const h = Math.max(116, Math.abs(shape.height));
    let hostname = shape.siteName || '';
    if (!hostname) {
      try {
        hostname = new URL(shape.url).hostname.replace(/^www\./, '');
      } catch {
        hostname = shape.url;
      }
    }
    return (
      <Group
        {...common}
        x={shape.x}
        y={shape.y}
        rotation={shape.rotation ?? 0}
        opacity={fade}
        onDblClick={() => callbacks.onOpenBookmark?.(shape)}
        onDblTap={() => callbacks.onOpenBookmark?.(shape)}
      >
        <Rect width={w} height={h} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1.5} cornerRadius={12} shadowColor="#94a3b8" shadowBlur={14} shadowOpacity={0.14} perfectDrawEnabled={false} shadowForStrokeEnabled={false} />
        <Rect x={14} y={14} width={28} height={28} fill="#eff6ff" stroke="#bfdbfe" strokeWidth={1} cornerRadius={7} perfectDrawEnabled={false} />
        <Text x={21} y={20} text="↗" fontSize={15} fontStyle="bold" fill="#2563eb" fontFamily="Inter, ui-sans-serif, system-ui" />
        <Text x={50} y={15} width={w - 64} height={16} text={hostname} fontSize={11} fontStyle="bold" fill="#2563eb" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis wrap="none" />
        <Text x={50} y={32} width={w - 64} height={36} text={shape.loading ? `${shape.url} …` : shape.title || shape.url} fontSize={14} fontStyle="bold" fill="#0f172a" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis wrap="word" />
        <Text x={14} y={74} width={w - 28} height={h - 86} text={shape.description || shape.url} fontSize={12} fill="#64748b" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis wrap="word" />
      </Group>
    );
  }

  if (shape.type === 'video') {
    const w = Math.max(240, Math.abs(shape.width));
    const h = Math.max(150, Math.abs(shape.height));
    return (
      <Group
        {...common}
        x={shape.x}
        y={shape.y}
        rotation={shape.rotation ?? 0}
        opacity={(shape.opacity ?? 1) * fade}
        onDblClick={() => callbacks.onOpenVideo?.(shape)}
        onDblTap={() => callbacks.onOpenVideo?.(shape)}
      >
        <Rect width={w} height={h} fill="#0f172a" stroke="#334155" strokeWidth={1.5} cornerRadius={12} shadowColor="#0f172a" shadowBlur={16} shadowOpacity={0.2} perfectDrawEnabled={false} shadowForStrokeEnabled={false} />
        <Ellipse x={w / 2} y={h / 2 - 8} radiusX={24} radiusY={24} fill="rgba(255,255,255,0.18)" stroke="rgba(255,255,255,0.45)" strokeWidth={1.5} perfectDrawEnabled={false} />
        <Line points={[w / 2 - 6, h / 2 - 18, w / 2 + 12, h / 2 - 8, w / 2 - 6, h / 2 + 2]} closed fill="#ffffff" perfectDrawEnabled={false} />
        <Text x={14} y={h - 30} width={w - 28} height={20} text={`▶ ${shape.name || 'Video'}`} fontSize={12} fontStyle="bold" fill="#f8fafc" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis wrap="none" />
      </Group>
    );
  }

  if (shape.type === 'boardRef') {
    const w = Math.max(240, Math.abs(shape.width));
    const h = Math.max(118, Math.abs(shape.height));
    return (
      <Group
        {...common}
        x={shape.x}
        y={shape.y}
        rotation={shape.rotation ?? 0}
        opacity={fade}
        onDblClick={() => callbacks.onOpenSubBoard?.(shape)}
        onDblTap={() => callbacks.onOpenSubBoard?.(shape)}
      >
        <Rect width={w} height={h} fill="#ffffff" stroke="#6ee7b7" strokeWidth={2} cornerRadius={12} shadowColor="#94a3b8" shadowBlur={14} shadowOpacity={0.15} perfectDrawEnabled={false} shadowForStrokeEnabled={false} />
        <Rect x={14} y={14} width={32} height={32} fill="#ecfdf5" stroke="#a7f3d0" strokeWidth={1} cornerRadius={8} perfectDrawEnabled={false} />
        <Text x={22} y={21} text="⊞" fontSize={18} fontStyle="bold" fill="#059669" fontFamily="Inter, ui-sans-serif, system-ui" />
        <Text x={56} y={16} width={w - 70} height={36} text={shape.title || 'Untitled board'} fontSize={15} fontStyle="bold" fill="#0f172a" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis wrap="word" />
        <Text x={14} y={58} width={w - 28} height={h - 82} text={shape.excerpt || `${shape.shapeCount ?? 0} items`} fontSize={12} fill="#64748b" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis wrap="word" />
        <Text x={14} y={h - 22} text={openArticleText} fontSize={11} fill="#059669" fontFamily="Inter, ui-sans-serif, system-ui" />
      </Group>
    );
  }

  if (shape.type === 'pdfPage') {
    const w = Math.max(250, Math.abs(shape.width));
    const h = Math.max(180, Math.abs(shape.height));
    return (
      <Group
        {...common}
        x={shape.x}
        y={shape.y}
        rotation={shape.rotation ?? 0}
        opacity={fade}
        onDblClick={() => callbacks.onOpenPdfPage?.(shape)}
        onDblTap={() => callbacks.onOpenPdfPage?.(shape)}
      >
        <Rect width={w} height={h} fill="#fffbeb" stroke="#fcd34d" strokeWidth={1.5} cornerRadius={10} shadowColor="#94a3b8" shadowBlur={12} shadowOpacity={0.15} perfectDrawEnabled={false} shadowForStrokeEnabled={false} />
        <Rect x={0} y={0} width={w} height={34} fill="#fef3c7" cornerRadius={[10, 10, 0, 0]} perfectDrawEnabled={false} />
        <Text x={12} y={10} width={w - 84} height={16} text={`PDF · ${shape.fileName}`} fontSize={11} fontStyle="bold" fill="#92400e" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis wrap="none" />
        <Text x={w - 68} y={10} width={56} height={16} align="right" text={`p.${shape.pageNumber}/${shape.totalPages}`} fontSize={11} fontStyle="bold" fill="#b45309" fontFamily="Inter, ui-sans-serif, system-ui" />
        <Text x={14} y={44} width={w - 28} height={h - 56} text={shape.excerptText || '(Visual PDF page)'} fontSize={12} lineHeight={1.35} fill="#334155" fontFamily="Inter, ui-sans-serif, system-ui" ellipsis wrap="word" />
      </Group>
    );
  }

  return null;
});
