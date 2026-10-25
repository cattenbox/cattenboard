import { describe, expect, test } from 'bun:test';
import { publicBoardPageClassName } from '../src/features/board/components/PublicBoardView';

describe('public board view layout', () => {
  test('fills the viewport without page scroll, since the canvas pans itself', () => {
    expect(publicBoardPageClassName).toContain('h-screen');
    expect(publicBoardPageClassName).toContain('overflow-hidden');
  });
});
