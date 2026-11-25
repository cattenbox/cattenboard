import { describe, expect, test } from 'bun:test';
import { extractSubBoardTargets, wouldCreateBoardCycle } from '../src/features/board/boardCircularRefs';

describe('boardCircularRefs', () => {
  test('blocks self-embedding and direct/indirect ancestor cycles while allowing valid DAGs', () => {
    const graph = new Map<string, readonly string[]>([
      ['board-a', ['board-b', 'board-c']],
      ['board-b', ['board-d']],
      ['board-c', ['board-d']],
      ['board-d', []],
      // Unrelated pre-existing cycle should not cause infinite loops
      ['legacy-x', ['legacy-y']],
      ['legacy-y', ['legacy-x']],
    ]);

    // Self reference
    expect(wouldCreateBoardCycle('board-a', 'board-a', graph)).toBe(true);

    // Direct parent embedded into child (B -> A when A -> B)
    expect(wouldCreateBoardCycle('board-b', 'board-a', graph)).toBe(true);

    // Transitive ancestor embedded into grandchild (D -> A when A -> B -> D)
    expect(wouldCreateBoardCycle('board-d', 'board-a', graph)).toBe(true);

    // Valid sibling / diamond DAG (B -> C creates A -> B -> C -> D and A -> C -> D, acyclic!)
    expect(wouldCreateBoardCycle('board-b', 'board-c', graph)).toBe(false);

    // Terminates cleanly even when target subgraph has its own unrelated cycle
    expect(wouldCreateBoardCycle('board-a', 'legacy-x', graph)).toBe(false);
  });

  test('extractSubBoardTargets deduplicates boardRef target IDs', () => {
    expect(
      extractSubBoardTargets([
        {
          id: 'ref-1',
          type: 'boardRef',
          x: 0,
          y: 0,
          width: 240,
          height: 140,
          targetBoardId: 'child-1',
          title: 'Child 1',
        },
        {
          id: 'ref-2',
          type: 'boardRef',
          x: 300,
          y: 0,
          width: 240,
          height: 140,
          targetBoardId: 'child-1',
          title: 'Child 1 duplicate',
        },
      ]),
    ).toEqual(['child-1']);
  });
});
