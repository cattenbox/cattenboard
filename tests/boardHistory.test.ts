import { describe, expect, test } from 'bun:test';
import { createBoardHistoryController } from '../src/features/board/useBoardHistory';
import type { BoardShape } from '../src/types';

function shapes(id: string): BoardShape[] {
  return [
    {
      id,
      type: 'text',
      x: 0,
      y: 0,
      text: id,
      fill: '#000000',
      fontSize: 16,
    },
  ];
}

describe('board history controller', () => {
  test('preview changes shapes without adding history', () => {
    const controller = createBoardHistoryController([]);
    const preview = shapes('preview');

    const next = controller.preview(preview);

    expect(next.shapes).toBe(preview);
    expect(next.history).toEqual([[]]);
    expect(next.historyIndex).toBe(0);
  });

  test('commit after undo truncates the redo branch', () => {
    const controller = createBoardHistoryController([]);
    const first = shapes('first');
    const second = shapes('second');
    const replacement = shapes('replacement');
    controller.commit(first);
    controller.commit(second);
    controller.undo();

    const next = controller.commit(replacement);

    expect(next).toEqual({
      shapes: replacement,
      history: [[], first, replacement],
      historyIndex: 2,
    });
    expect(controller.redo()).toBeNull();
  });

  test('commit caps history at 80 entries and keeps the index at the newest entry', () => {
    const controller = createBoardHistoryController([]);

    for (let index = 1; index <= 80; index += 1) {
      controller.commit(shapes(`shape-${index}`));
    }

    const next = controller.getState();
    expect(next.history).toHaveLength(80);
    expect(next.historyIndex).toBe(79);
    expect(next.history[0]?.[0]?.id).toBe('shape-1');
    expect(next.history[79]?.[0]?.id).toBe('shape-80');
    expect(next.shapes[0]?.id).toBe('shape-80');
  });

  test('undo and redo restore snapshots and stop at history boundaries', () => {
    const controller = createBoardHistoryController([]);
    const first = shapes('first');
    const second = shapes('second');
    controller.commit(first);
    controller.commit(second);

    expect(controller.undo()).toEqual({ shapes: first, history: [[], first, second], historyIndex: 1 });
    expect(controller.undo()).toEqual({ shapes: [], history: [[], first, second], historyIndex: 0 });
    expect(controller.undo()).toBeNull();
    expect(controller.redo()).toEqual({ shapes: first, history: [[], first, second], historyIndex: 1 });
    expect(controller.redo()).toEqual({ shapes: second, history: [[], first, second], historyIndex: 2 });
    expect(controller.redo()).toBeNull();
  });

  test('sequential commits before a render each build on the previous commit', () => {
    const controller = createBoardHistoryController([]);
    const first = shapes('first');
    const second = shapes('second');
    const third = shapes('third');

    controller.commit(first);
    controller.commit(second);
    const next = controller.commit(third);

    expect(next).toEqual({
      shapes: third,
      history: [[], first, second, third],
      historyIndex: 3,
    });
    expect(controller.undo()?.shapes).toBe(second);
  });

  test('reset restores one history entry at index zero', () => {
    const controller = createBoardHistoryController([]);
    controller.commit(shapes('old'));
    const restored = shapes('restored');

    const next = controller.reset(restored);

    expect(next).toEqual({ shapes: restored, history: [restored], historyIndex: 0 });
    expect(controller.undo()).toBeNull();
    expect(controller.redo()).toBeNull();
  });

  test('replaceCurrent updates only the active snapshot and preserves redo entries', () => {
    const controller = createBoardHistoryController([]);
    const first = shapes('first');
    const second = shapes('second');
    const translated = shapes('translated');
    controller.commit(first);
    controller.commit(second);
    controller.undo();

    const next = controller.replaceCurrent(translated);

    expect(next).toEqual({ shapes: translated, history: [[], translated, second], historyIndex: 1 });
    expect(controller.redo()?.shapes).toBe(second);
  });

  test('rewriteAll changes every entry, not just the current undo checkpoint', () => {
    const controller = createBoardHistoryController([]);
    controller.commit(shapes('first'));
    controller.commit(shapes('second'));
    controller.undo();

    const next = controller.rewriteAll((current) => current.map((shape) => ({ ...shape, text: shape.text.toUpperCase() })));

    expect(next.historyIndex).toBe(1);
    expect(next.shapes).toBe(next.history[1]);
    expect(next.history.map((entry) => entry[0]?.text)).toEqual([undefined, 'FIRST', 'SECOND']);
    expect(next.shapes[0]?.id).toBe('first');
    expect(controller.undo()?.shapes).toEqual([]);
    expect(controller.redo()?.shapes).toEqual(shapes('first').map((shape) => ({ ...shape, text: 'FIRST' })));
    expect(controller.redo()?.shapes).toEqual(shapes('second').map((shape) => ({ ...shape, text: 'SECOND' })));
  });

  test('rewriteAll preserves the index and does not add an undo step', () => {
    const controller = createBoardHistoryController([]);
    controller.commit(shapes('first'));
    controller.commit(shapes('second'));
    controller.undo();

    controller.rewriteAll((current) => current.map((shape) => ({ ...shape, text: 'rewritten' })));

    expect(controller.getState().historyIndex).toBe(1);
    expect(controller.undo()?.shapes).toEqual([]);
    expect(controller.redo()?.shapes[0]?.text).toBe('rewritten');
  });

  test('rewriteAll keeps state identity when the transform changes nothing', () => {
    const controller = createBoardHistoryController([]);
    controller.commit(shapes('first'));
    const before = controller.getState();
    const historyBefore = before.history;

    const next = controller.rewriteAll((current) => current);

    expect(next).toBe(before);
    expect(next.history).toBe(historyBefore);
    expect(controller.getState()).toBe(before);
  });
});
