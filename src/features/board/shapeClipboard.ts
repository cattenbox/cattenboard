import { resolveConnectorStoredPoints } from './canvasGeometry';
import { expandIdsWithFrameChildren } from './frames';
import type { BoardShape } from '@/types';

/**
 * Copies of `shapes`, shifted by `offset`, with fresh ids.
 *
 * Connectors keep a binding only when the shape they were attached to is part
 * of the same copy; otherwise the end is left free where it was drawn, so a
 * pasted arrow never stays attached to the original. Grouped shapes come out
 * in new groups of their own, so a copy is never grouped with its original.
 */
export function cloneShapes(
  shapes: BoardShape[],
  offset: { x: number; y: number },
  createId: (prefix: string) => string,
  sourceShapes: BoardShape[] = shapes,
): BoardShape[] {
  const idMap = new Map(shapes.map((shape) => [shape.id, createId(shape.type)]));
  const groupIdMap = new Map<string, string>();
  const copyGroupId = (groupId: string) => {
    let copy = groupIdMap.get(groupId);
    if (!copy) {
      copy = createId('group');
      groupIdMap.set(groupId, copy);
    }
    return copy;
  };

  return shapes.map((source) => {
    const remappedFrameId = source.frameId ? idMap.get(source.frameId) : undefined;
    const baseShape: BoardShape = source.groupId ? { ...source, groupId: copyGroupId(source.groupId) } : { ...source };
    // Clipboard copies are independent. Preserve structure only inside the copied set.
    delete baseShape.sourceId;
    delete baseShape.pageRank;
    if (!remappedFrameId) delete baseShape.pageSlot;
    if (source.topicRoot && idMap.has(source.topicRoot)) {
      baseShape.topicRoot = idMap.get(source.topicRoot);
      baseShape.topicParent = source.topicParent && idMap.get(source.topicParent);
    } else {
      delete baseShape.topicRoot;
      delete baseShape.topicParent;
      delete baseShape.topicIndex;
    }
    if (remappedFrameId) {
      baseShape.frameId = remappedFrameId;
    } else if ('frameId' in baseShape) {
      delete baseShape.frameId;
    }
    const shape = baseShape;
    const id = idMap.get(shape.id)!;

    if (shape.type === 'pen') {
      return { ...shape, id, points: shiftPoints(shape.points, offset) };
    }

    if (shape.type === 'connector') {
      const startBindingId = shape.startBindingId ? idMap.get(shape.startBindingId) : undefined;
      const endBindingId = shape.endBindingId ? idMap.get(shape.endBindingId) : undefined;
      return {
        ...shape,
        id,
        points: shiftPoints(resolveConnectorStoredPoints(shape, sourceShapes), offset),
        startBindingId,
        startBindingPoint: startBindingId ? shape.startBindingPoint : undefined,
        startAnchor: startBindingId ? shape.startAnchor : undefined,
        endBindingId,
        endBindingPoint: endBindingId ? shape.endBindingPoint : undefined,
        endAnchor: endBindingId ? shape.endAnchor : undefined,
      };
    }

    return { ...shape, id, x: shape.x + offset.x, y: shape.y + offset.y };
  });
}

function shiftPoints(points: number[], offset: { x: number; y: number }) {
  return points.map((value, index) => value + (index % 2 === 0 ? offset.x : offset.y));
}

/**
 * The shapes a copy of `selectedIds` should contain: the selection itself plus
 * any connector whose two ends are both attached to selected shapes.
 */
export function collectShapesForCopy(shapes: BoardShape[], selectedIds: string[]): BoardShape[] {
  const expanded = expandIdsWithFrameChildren(shapes, selectedIds);
  const selected = new Set(expanded);
  return shapes.filter(
    (shape) =>
      selected.has(shape.id) ||
      (shape.type === 'connector' &&
        Boolean(shape.startBindingId && shape.endBindingId) &&
        selected.has(shape.startBindingId!) &&
        selected.has(shape.endBindingId!)),
  );
}

/**
 * `shapes` with a copy of the selection (see `collectShapesForCopy`) placed
 * directly beneath each original, at the same position. Used when a drag
 * duplicates: the originals move away and the copies stay behind.
 */
export function insertCopiesBehind(
  shapes: BoardShape[],
  selectedIds: string[],
  createId: (prefix: string) => string,
): BoardShape[] {
  const sources = collectShapesForCopy(shapes, selectedIds);
  if (sources.length === 0) return shapes;
  const copies = cloneShapes(sources, { x: 0, y: 0 }, createId, shapes);
  const copyBySourceId = new Map(sources.map((source, index) => [source.id, copies[index]]));
  return shapes.flatMap((shape) => {
    const copy = copyBySourceId.get(shape.id);
    return copy ? [copy, shape] : [shape];
  });
}
