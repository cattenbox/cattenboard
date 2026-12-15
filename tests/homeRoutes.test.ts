import { describe, expect, test } from 'bun:test';
import { homeSectionPath, parseHomeSection } from '../src/features/home/homeRoutes';

describe('home section routes', () => {
  test('parses supported list sections from the query string', () => {
    expect(parseHomeSection('boards')).toBe('boards');
    expect(parseHomeSection('articles')).toBe('articles');
    expect(parseHomeSection('agents')).toBe('agents');
  });

  test('opens recent items for missing or unsupported sections', () => {
    expect(parseHomeSection(null)).toBe('recent');
    expect(parseHomeSection('assets')).toBe('recent');
  });

  test('builds stable paths for returning to lists', () => {
    expect(homeSectionPath('boards')).toBe('/app?section=boards');
    expect(homeSectionPath('articles')).toBe('/app?section=articles');
    expect(homeSectionPath('agents')).toBe('/app?section=agents');
    expect(homeSectionPath('recent')).toBe('/app');
    for (const section of ['generate', 'mindmaps', 'slides'] as const) {
      expect(homeSectionPath(section)).toBe('/app?section=' + section);
      expect(parseHomeSection(section)).toBe(section);
    }
  });
});
