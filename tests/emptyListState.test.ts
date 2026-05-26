import { describe, expect, test } from 'bun:test';
import { EmptyListState } from '../src/components/EmptyListState';

describe('empty list state illustration', () => {
  test('uses a compact square frame for the illustration', () => {
    const element = EmptyListState({ message: 'Nothing here yet.' }) as any;
    const [illustrationFrame] = element.props.children;

    expect(illustrationFrame.type).toBe('div');
    expect(illustrationFrame.props.className).toContain('aspect-square');
    expect(illustrationFrame.props.className).toContain('place-items-center');

    const svg = illustrationFrame.props.children;
    expect(svg.type).toBe('svg');
    expect(svg.props.className).toContain('h-full');
    expect(svg.props.className).toContain('w-full');
    expect(svg.props.viewBox).toBe('50 0 160 180');
    expect(svg.props.preserveAspectRatio).toBe('xMidYMid meet');
  });
});
