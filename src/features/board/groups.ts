import type { BoardShape } from '@/types';

/**
 * `ids` plus every other member of any group one of them belongs to, in
 * board order after the originals. Locked shapes are never pulled in.
 */
export function expandIdsToGroups(shapes: BoardShape[], ids: string[]): string[] {
  if (ids.length === 0) return ids;
  const selected = new Set(ids);
  const groupIds = new Set<string>();
  for (const shape of shapes) {
    if (selected.has(shape.id) && shape.groupId) groupIds.add(shape.groupId);
  }
  if (groupIds.size === 0) return ids;

  const extra = shapes
    .filter((shape) => !selected.has(shape.id) && !shape.locked && shape.groupId !== undefined && groupIds.has(shape.groupId))
    .map((shape) => shape.id);
  return extra.length === 0 ? ids : [...ids, ...extra];
}

/** Puts the shapes in `ids` into one new group (replacing any group they were in). */
export function groupShapes(shapes: BoardShape[], ids: ReadonlySet<string>, groupId: string): BoardShape[] {
  if (ids.size < 2) return shapes;
  return shapes.map((shape) => (ids.has(shape.id) ? { ...shape, groupId } : shape));
}

/** Dissolves every group that has a member in `ids`. */
export function ungroupShapes(shapes: BoardShape[], ids: ReadonlySet<string>): BoardShape[] {
  const groupIds = new Set<string>();
  for (const shape of shapes) {
    if (ids.has(shape.id) && shape.groupId) groupIds.add(shape.groupId);
  }
  if (groupIds.size === 0) return shapes;
  return shapes.map((shape) => {
    if (!shape.groupId || !groupIds.has(shape.groupId)) return shape;
    const { groupId: _groupId, ...rest } = shape;
    return rest as BoardShape;
  });
}

/** True when the selection is exactly the members of one group. */
export function isWholeGroup(shapes: BoardShape[], ids: ReadonlySet<string>): boolean {
  const members = shapes.filter((shape) => ids.has(shape.id));
  const groupId = members[0]?.groupId;
  return members.length > 1 && groupId !== undefined && members.every((shape) => shape.groupId === groupId);
}

/** True when any shape in `ids` belongs to a group. */
export function hasGroupedShape(shapes: BoardShape[], ids: ReadonlySet<string>): boolean {
  return shapes.some((shape) => ids.has(shape.id) && shape.groupId !== undefined);
}
