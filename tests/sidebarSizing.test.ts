import { describe, expect, test } from 'bun:test';
import {
  COLLAPSED_SIDEBAR_WIDTH,
  DEFAULT_SIDEBAR_STATE,
  EXPANDED_SIDEBAR_WIDTH,
  getSidebarWidth,
  getToggledSidebarState,
  readSidebarState,
  shouldShowSidebarLabels,
} from '../src/features/home/sidebarSizing';

describe('home sidebar sizing', () => {
  test('displays library names by default', () => {
    expect(DEFAULT_SIDEBAR_STATE).toBe('expanded');
    expect(getSidebarWidth(DEFAULT_SIDEBAR_STATE)).toBe(EXPANDED_SIDEBAR_WIDTH);
  });

  test('uses fixed widths for the two supported states', () => {
    expect(getSidebarWidth('collapsed')).toBe(COLLAPSED_SIDEBAR_WIDTH);
    expect(getSidebarWidth('expanded')).toBe(EXPANDED_SIDEBAR_WIDTH);
  });

  test('shows labels only in the expanded state', () => {
    expect(shouldShowSidebarLabels('collapsed')).toBe(false);
    expect(shouldShowSidebarLabels('expanded')).toBe(true);
  });

  test('toggles between collapsed and expanded', () => {
    expect(getToggledSidebarState('collapsed')).toBe('expanded');
    expect(getToggledSidebarState('expanded')).toBe('collapsed');
  });

  test('ignores stale numeric width storage values', () => {
    expect(readSidebarState('expanded')).toBe('expanded');
    expect(readSidebarState('collapsed')).toBe('collapsed');
    expect(readSidebarState('168')).toBe('expanded');
    expect(readSidebarState(null)).toBe('expanded');
  });
});
