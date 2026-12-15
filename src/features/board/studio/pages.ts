import type { BoardShape } from '@/types';
import { getBoardShapeRect } from '../boardVisibility';
import { createId, getConnectorPointsForShapes } from '../canvasGeometry';
import { enforceFrameStackingOrder, getOrderedFrames, type FrameShape } from '../frames';
import { rectsIntersect } from '../selectionGeometry';
import { cloneShapes } from '../shapeClipboard';
import { isTextBearingShape, type TextBearingShape } from '../shapeKinds';

export const fills = ['#fff0b5', '#d4edff', '#d2f2dc', '#f2e3ff'];
export const edges = ['#d6a343', '#61a1e8', '#50ad86', '#aa8dda'];

export function freeSpot(shapes: BoardShape[]) {
  if (!shapes.length) return { x: 0, y: 0 };
  let x = -Infinity,
    y = Infinity;
  for (const s of shapes) {
    const r = getBoardShapeRect(s);
    x = Math.max(x, r.x + r.width);
    y = Math.min(y, r.y);
  }
  return { x: x + 130, y };
}

export function deck(shapes: BoardShape[]) {
  const frames = getOrderedFrames(shapes);
  if (!frames.some((f) => f.pageRank !== undefined)) return frames;
  return frames
    .filter((f) => (f.pageRank ?? 0) > 0)
    .sort((a, b) => a.pageRank! - b.pageRank! || (a.id < b.id ? -1 : 1));
}

// Do not change frame.order, z-order, or any coordinates.
export function orderPages(shapes: BoardShape[], ids: string[]) {
  const ranks = new Map(ids.map((id, i) => [id, i + 1]));
  return shapes.map((s) => {
    if (s.type !== 'frame') return s;
    const pageRank = ranks.get(s.id) ?? 0;
    return pageRank === s.pageRank ? s : { ...s, pageRank };
  });
}

export function pageFields(shapes: BoardShape[], id: string) {
  return shapes
    .filter(isTextBearingShape)
    .filter((s) => s.frameId === id && s.pageSlot !== undefined)
    .sort((a, b) => a.pageSlot! - b.pageSlot!);
}

export function detach(shapes: BoardShape[], id: string) {
  return shapes.map((s) =>
    s.frameId === id && s.pageSlot !== undefined && s.sourceId ? { ...s, sourceId: undefined } : s,
  );
}

export type Line = { text: string; sourceId?: string };
export function updatePage(shapes: BoardShape[], frame: FrameShape, lines: Line[]) {
  if (!lines.length || lines.length > 4) return shapes;
  const fields = pageFields(shapes, frame.id);
  const pos = { x: Math.min(frame.x, frame.x + frame.width), y: Math.min(frame.y, frame.y + frame.height) };
  const w = Math.abs(frame.width),
    h = Math.abs(frame.height);
  const result = shapes
    .filter((s) => !(s.frameId === frame.id && s.pageSlot !== undefined && s.pageSlot >= lines.length))
    .map((s) => (s.id === frame.id ? { ...frame, title: lines[0].text } : s));
  lines.forEach(({ text, sourceId }, i) => {
    const old = fields.find((s) => s.pageSlot === i);
    if (old) {
      result[result.indexOf(old)] = { ...old, text, sourceId };
    } else {
      const size = i ? 26 : 48;
      result.push({
        id: createId('field'),
        type: 'rectangle',
        frameId: frame.id,
        pageSlot: i,
        sourceId,
        x: pos.x + w * 0.075,
        y: pos.y + h * (i ? 0.34 + (i - 1) * 0.183 : 0.075),
        width: w * 0.85,
        height: h * (i ? 0.155 : 0.22),
        text,
        textAlign: 'left',
        verticalAlign: 'middle',
        fontSize: size,
        textColor: '#193356',
        fill: i ? '#ffffffdc' : 'transparent',
        stroke: 'transparent',
        strokeWidth: 0,
        opacity: 1,
      });
    }
  });
  return result;
}

export function addPage(shapes: BoardShape[], lines: Line[], index: number, colour = 1) {
  const frame: FrameShape = {
    id: createId('frame'),
    type: 'frame',
    ...freeSpot(shapes),
    width: 960,
    height: 540,
    title: lines[0].text,
    fill: fills[colour % fills.length],
    stroke: '#94a3b8',
    opacity: 1,
  };
  const ids = deck(shapes).map((s) => s.id);
  ids.splice(index, 0, frame.id);
  return {
    id: frame.id,
    shapes: orderPages(
      updatePage(
        [...shapes.filter((s) => s.type === 'frame'), frame, ...shapes.filter((s) => s.type !== 'frame')],
        frame,
        lines,
      ),
      ids,
    ),
  };
}

// Only contents intersecting the presentation viewport are drawn. Unbound
// legacy strokes and connectors are included, other frames' children are not.
export function frameContent(shapes: BoardShape[], frame: FrameShape) {
  const rect = getBoardShapeRect(frame);
  const map = new Map(shapes.map((s) => [s.id, s]));
  return shapes.filter((s) => {
    if (s.type === 'frame' || (s.frameId && s.frameId !== frame.id)) return false;
    const points = s.type === 'connector' ? getConnectorPointsForShapes(s, map) : undefined;
    return rectsIntersect(rect, getBoardShapeRect(s, points));
  });
}

export function copyPage(shapes: BoardShape[], frame: FrameShape) {
  const pos = freeSpot(shapes);
  const copies = cloneShapes(
    [frame, ...frameContent(shapes, frame)],
    { x: pos.x - frame.x, y: pos.y - frame.y },
    createId,
    shapes,
  );
  const id = copies[0].id;
  const ids = deck(shapes).map((f) => f.id);
  ids.splice(ids.indexOf(frame.id) + 1, 0, id);
  return { id, shapes: orderPages(enforceFrameStackingOrder([...shapes, ...copies]), ids) };
}

export function branchLines(nodes: TextBearingShape[]): Line[] {
  return nodes.map((n) => ({ sourceId: n.id, text: n.text ?? '' }));
}
