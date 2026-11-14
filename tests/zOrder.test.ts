import { describe, expect, test } from 'bun:test';
import { reorderShapes } from '../src/features/board/zOrder';
import type { BoardShape } from '../src/types';

const shape = (id: string): BoardShape => ({ id, type: 'pen', points: [0, 0, 1, 1], stroke: '#000', strokeWidth: 1 });
const board = ['a', 'b', 'c', 'd', 'e'].map(shape);
const order = (shapes: BoardShape[]) => shapes.map((item) => item.id).join('');
const ids = (...list: string[]) => new Set(list);

describe('reorderShapes', () => {
  test('front and back keep the selection\'s internal order', () => {
    expect(order(reorderShapes(board, ids('b', 'd'), 'front'))).toBe('acebd');
    expect(order(reorderShapes(board, ids('b', 'd'), 'back'))).toBe('bdace');
  });

  test('forward and backward move one step', () => {
    expect(order(reorderShapes(board, ids('b'), 'forward'))).toBe('acbde');
    expect(order(reorderShapes(board, ids('b'), 'backward'))).toBe('bacde');
  });

  test('adjacent selected shapes move together without swapping', () => {
    expect(order(reorderShapes(board, ids('b', 'c'), 'forward'))).toBe('adbce');
    expect(order(reorderShapes(board, ids('c', 'd'), 'backward'))).toBe('acdbe');
  });

  test('already at the edge: the same array comes back', () => {
    expect(reorderShapes(board, ids('e'), 'forward')).toBe(board);
    expect(reorderShapes(board, ids('d', 'e'), 'front')).toBe(board);
    expect(reorderShapes(board, ids('a'), 'backward')).toBe(board);
    expect(reorderShapes(board, ids(), 'front')).toBe(board);
  });
});
