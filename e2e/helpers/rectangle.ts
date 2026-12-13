import type { BoardShape } from '../../src/types';

type Rectangle = BoardShape & { type: 'rectangle' };

export function makeRectShape(
  id: string,
  overrides: Partial<Omit<Rectangle, 'id' | 'type'>> = {},
): Rectangle {
  return {
    id,
    type: 'rectangle',
    x: 40,
    y: 40,
    width: 180,
    height: 100,
    fill: '#e0f2fe',
    stroke: '#0284c7',
    strokeWidth: 2,
    opacity: 1,
    text: id,
    textColor: '#0f172a',
    fontFamily: 'Inter',
    fontSize: 16,
    ...overrides,
  };
}
