import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_SIDEBAR_WIDTH,
  EXPANDED_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  SIDEBAR_LABEL_WIDTH,
  clampSidebarWidth,
  getToggledSidebarWidth,
  shouldShowSidebarLabels,
} from '../src/features/home/sidebarSizing';

describe('home sidebar sizing', () => {
  test('keeps the default rail width at the compact size', () => {
    expect(DEFAULT_SIDEBAR_WIDTH).toBe(MIN_SIDEBAR_WIDTH);
  });

  test('clamps dragged sidebar widths to the supported range', () => {
    expect(clampSidebarWidth(MIN_SIDEBAR_WIDTH - 40)).toBe(MIN_SIDEBAR_WIDTH);
    expect(clampSidebarWidth(128)).toBe(128);
    expect(clampSidebarWidth(MAX_SIDEBAR_WIDTH + 40)).toBe(MAX_SIDEBAR_WIDTH);
  });

  test('shows labels only after there is enough horizontal room', () => {
    expect(shouldShowSidebarLabels(96)).toBe(false);
    expect(shouldShowSidebarLabels(112)).toBe(true);
    expect(EXPANDED_SIDEBAR_WIDTH).toBeGreaterThanOrEqual(SIDEBAR_LABEL_WIDTH);
  });

  test('toggles between compact and the last usable expanded width', () => {
    expect(getToggledSidebarWidth(64, 188)).toBe(188);
    expect(getToggledSidebarWidth(188, 188)).toBe(MIN_SIDEBAR_WIDTH);
    expect(getToggledSidebarWidth(64, 96)).toBe(EXPANDED_SIDEBAR_WIDTH);
  });
});
