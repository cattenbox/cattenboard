import type { BoardShape } from '@/types';

/**
 * Pure cycle detector preventing a board from embedding itself or any ancestor board
 * that directly or transitively embeds `currentBoardId`.
 *
 * `boardGraph` maps each `boardId` to the list of `targetBoardId`s embedded inside it.
 */
export function wouldCreateBoardCycle(
  currentBoardId: string,
  targetBoardId: string,
  boardGraph: ReadonlyMap<string, readonly string[]>,
): boolean {
  const from = currentBoardId.trim();
  const to = targetBoardId.trim();
  if (!from || !to) return false;
  if (from === to) return true;

  const visited = new Set<string>([to]);
  const queue: string[] = [to];

  while (queue.length > 0) {
    const node = queue.shift()!;
    const children = boardGraph.get(node) ?? [];
    for (const child of children) {
      if (child === from) {
        return true;
      }
      if (!visited.has(child)) {
        visited.add(child);
        queue.push(child);
      }
    }
  }

  return false;
}

/**
 * Extracts embedded sub-board IDs (`boardRef` shapes) from a list of board shapes.
 */
export function extractSubBoardTargets(shapes: readonly BoardShape[]): string[] {
  const targets = new Set<string>();
  for (const shape of shapes) {
    if (shape.type === 'boardRef' && shape.targetBoardId.trim()) {
      targets.add(shape.targetBoardId.trim());
    }
  }
  return Array.from(targets);
}
