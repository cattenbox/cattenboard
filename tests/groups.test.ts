import { describe, expect, test } from 'bun:test';
import { expandIdsToGroups, groupShapes, hasGroupedShape, isWholeGroup, ungroupShapes } from '../src/features/board/groups';
import { cloneShapes } from '../src/features/board/shapeClipboard';
import type { BoardShape } from '../src/types';

const shape = (id: string, extra: Partial<BoardShape> = {}): BoardShape => ({ id, type: 'pen', points: [0, 0, 1, 1], stroke: '#000', strokeWidth: 1, ...extra } as BoardShape);
const ids = (...list: string[]) => new Set(list);

describe('groups', () => {
  const board = [shape('a', { groupId: 'g1' }), shape('b', { groupId: 'g1' }), shape('c'), shape('d', { groupId: 'g2' }), shape('e', { groupId: 'g2', locked: true })];

  test('selecting one member selects its whole group', () => {
    expect(expandIdsToGroups(board, ['a'])).toEqual(['a', 'b']);
    expect(expandIdsToGroups(board, ['c'])).toEqual(['c']);
    expect(expandIdsToGroups(board, ['c', 'b'])).toEqual(['c', 'b', 'a']);
  });

  test('locked members are not pulled in', () => {
    expect(expandIdsToGroups(board, ['d'])).toEqual(['d']);
  });

  test('group and ungroup', () => {
    const grouped = groupShapes(board, ids('b', 'c'), 'g3');
    expect(grouped.map((item) => item.groupId)).toEqual(['g1', 'g3', 'g3', 'g2', 'g2']);
    expect(groupShapes(board, ids('c'), 'g3')).toBe(board);

    const ungrouped = ungroupShapes(board, ids('a'));
    expect(ungrouped.map((item) => item.groupId)).toEqual([undefined, undefined, undefined, 'g2', 'g2']);
    expect('groupId' in ungrouped[0]).toBe(false);
    expect(ungroupShapes(board, ids('c'))).toBe(board);
  });

  test('selection predicates', () => {
    expect(isWholeGroup(board, ids('a', 'b'))).toBe(true);
    expect(isWholeGroup(board, ids('a', 'b', 'c'))).toBe(false);
    expect(isWholeGroup(board, ids('a'))).toBe(false);
    expect(hasGroupedShape(board, ids('c'))).toBe(false);
    expect(hasGroupedShape(board, ids('c', 'd'))).toBe(true);
  });

  test('copies of grouped shapes form a new group of their own', () => {
    let n = 0;
    const copies = cloneShapes([board[0], board[1], board[2]], { x: 0, y: 0 }, (prefix) => `${prefix}-${++n}`);
    expect(copies[0].groupId).toBeDefined();
    expect(copies[0].groupId).not.toBe('g1');
    expect(copies[1].groupId).toBe(copies[0].groupId);
    expect(copies[2].groupId).toBeUndefined();
  });
});
