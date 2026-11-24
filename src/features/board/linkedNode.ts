import type { BoardShape, BoardStyle, ConnectorSide, Point } from '@/types';
import type { Rect } from './selectionGeometry';
import { getCardinalPointForSide, getShapeBounds, hasBounds } from './canvasGeometry';

export const LINKED_NODE_GAP = 100;
const PLACEMENT_ATTEMPTS = 20;
const REVEAL_MARGIN_SCREEN_PX = 80;

export type LinkedNodeSource = Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' | 'sticky' }>;
export type LinkedNodeDirection = 'up' | 'down' | 'left' | 'right';

export type LinkedNodeOptions = {
  gap?: number;
  createId: (prefix: string) => string;
};

export type LinkedNodeResult = {
  node: LinkedNodeSource;
  connector: Extract<BoardShape, { type: 'connector' }>;
  shapes: BoardShape[];
  selectionIds: string[];
};

const OPPOSITE: Record<LinkedNodeDirection, ConnectorSide> = { right: 'left', left: 'right', up: 'bottom', down: 'top' };

export function getLinkedNodeSourceSide(source: LinkedNodeSource, direction: LinkedNodeDirection): ConnectorSide {
  const target = direction === 'right' ? { x: 1, y: 0 } : direction === 'left' ? { x: -1, y: 0 } : direction === 'down' ? { x: 0, y: 1 } : { x: 0, y: -1 };
  let best: { side: ConnectorSide; dot: number } | undefined;
  const bounds = getShapeBounds(source);
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const point = getCardinalPointForSide(source, side);
    const vector = { x: point.x - bounds.centerX, y: point.y - bounds.centerY };
    const length = Math.hypot(vector.x, vector.y) || 1;
    const dot = (vector.x * target.x + vector.y * target.y) / length;
    if (!best || dot > best.dot) best = { side, dot };
  }
  return best?.side ?? (direction === 'up' ? 'top' : direction === 'down' ? 'bottom' : direction);
}

function blankCopy(source: LinkedNodeSource, x: number, y: number, width: number, height: number, id: string): LinkedNodeSource {
  const { id: _id, text: _text, groupId: _groupId, locked: _locked, rotation: _rotation, ...style } = source;
  return { ...style, id, type: source.type, x, y, width, height, ...(source.type === 'sticky' ? { text: '' } : {}) } as LinkedNodeSource;
}

function candidateRect(candidate: LinkedNodeSource): Rect {
  return { x: candidate.x, y: candidate.y, width: candidate.width, height: candidate.height };
}

export function createLinkedNode(shapes: BoardShape[], sourceId: string, direction: LinkedNodeDirection, style: BoardStyle, options: LinkedNodeOptions): LinkedNodeResult | null {
  const source = shapes.find((shape): shape is LinkedNodeSource => shape.id === sourceId && (shape.type === 'rectangle' || shape.type === 'ellipse' || shape.type === 'diamond' || shape.type === 'sticky'));
  if (!source || source.locked) return null;

  const bounds = getShapeBounds(source);
  const width = Math.abs(source.width);
  const height = Math.abs(source.height);
  const gap = options.gap ?? LINKED_NODE_GAP;
  const horizontal = direction === 'left' || direction === 'right';
  const forward = direction === 'right' || direction === 'down';
  const center = {
    x: horizontal ? (forward ? bounds.right + gap + width / 2 : bounds.left - gap - width / 2) : bounds.centerX,
    y: horizontal ? bounds.centerY : forward ? bounds.bottom + gap + height / 2 : bounds.top - gap - height / 2,
  };
  const others = shapes.filter(hasBounds).map(getShapeBounds);
  const stagger = horizontal ? height + 24 : width + 24;
  const offsets = [0];
  for (let step = 1; step <= PLACEMENT_ATTEMPTS; step += 1) offsets.push(step, -step);

  let node: LinkedNodeSource | undefined;
  for (const step of offsets) {
    const candidate = blankCopy(source, center.x - width / 2 + (horizontal ? 0 : step * stagger), center.y - height / 2 + (horizontal ? step * stagger : 0), width, height, options.createId(source.type));
    const rect = candidateRect(candidate);
    const overlaps = others.some((other) => rect.x < other.right && rect.x + rect.width > other.left && rect.y < other.bottom && rect.y + rect.height > other.top);
    node = candidate;
    if (!overlaps) break;
  }
  if (!node) return null;

  const sourceSide = getLinkedNodeSourceSide(source, direction);
  const endSide = OPPOSITE[direction];
  const start = getCardinalPointForSide(source, sourceSide);
  const end = getCardinalPointForSide(node, endSide);
  const connector: LinkedNodeResult['connector'] = {
    id: options.createId('connector'),
    type: 'connector',
    points: [start.x, start.y, end.x, end.y],
    stroke: style.stroke,
    strokeWidth: style.strokeWidth,
    routing: style.connectorRouting,
    lineStyle: style.lineStyle,
    arrowHead: style.connectorArrowHead === 'both' ? 'both' : 'end',
    startBindingId: source.id,
    endBindingId: node.id,
    startBindingPoint: sourceSide,
    endBindingPoint: endSide,
  };
  return { node, connector, shapes: [...shapes, node, connector], selectionIds: [node.id] };
}

export function getViewportToReveal(rect: Rect, viewport: { scale: number; position: Point }, stageSize: { width: number; height: number }): Point | null {
  const margin = Math.min(REVEAL_MARGIN_SCREEN_PX, stageSize.width / 4, stageSize.height / 4);
  const screen = { x: rect.x * viewport.scale + viewport.position.x, y: rect.y * viewport.scale + viewport.position.y, width: rect.width * viewport.scale, height: rect.height * viewport.scale };
  const tooWide = screen.width + margin * 2 > stageSize.width;
  const tooTall = screen.height + margin * 2 > stageSize.height;
  const dx = screen.x < margin ? margin - screen.x : tooWide ? stageSize.width / 2 - (screen.x + screen.width / 2) : screen.x + screen.width > stageSize.width - margin ? stageSize.width - margin - screen.x - screen.width : 0;
  const dy = screen.y < margin ? margin - screen.y : tooTall ? stageSize.height / 2 - (screen.y + screen.height / 2) : screen.y + screen.height > stageSize.height - margin ? stageSize.height - margin - screen.y - screen.height : 0;
  return dx === 0 && dy === 0 ? null : { x: viewport.position.x + dx, y: viewport.position.y + dy };
}
