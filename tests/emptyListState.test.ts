import { describe, expect, test } from 'bun:test';
import { EmptyListState } from '../src/components/EmptyListState';

describe('empty list state illustration', () => {
  test('uses a compact square frame for the illustration', () => {
    const element = EmptyListState({ message: 'Nothing here yet.' }) as any;
    const illustrationFrame = element.props.children[1];

    expect(illustrationFrame.type).toBe('div');
    expect(illustrationFrame.props.className).toContain('aspect-square');
    expect(illustrationFrame.props.className).toContain('place-items-center');

    const svg = illustrationFrame.props.children;
    expect(svg.type).toBe('svg');
    expect(svg.props.className).toContain('h-full');
    expect(svg.props.className).toContain('w-full');
    expect(svg.props.viewBox).toBe('40 10 150 165');
    expect(svg.props.preserveAspectRatio).toBe('xMidYMid meet');
  });
});
