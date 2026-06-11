import { describe, expect, test } from 'bun:test';
import {
  railButtonClassName,
  railButtonExpandedClassName,
  railNavClassName,
  railNavExpandedClassName,
  sidebarClassName,
} from '../src/features/home/components/homeStyles';

describe('sidebar rail icon styles', () => {
  test('keeps collapsed buttons as fixed icon buttons', () => {
    expect(railButtonClassName).toContain('grid');
    expect(railButtonClassName).toContain('size-10');
    expect(railButtonClassName).toContain('place-items-center');
    expect(railButtonClassName).toContain('[&>span]:sr-only');
    expect(railButtonClassName).toContain('transition-colors');
  });

  test('shows text only in the expanded rail style', () => {
    expect(railButtonExpandedClassName).toContain('justify-start');
    expect(railButtonExpandedClassName).toContain('[&>span]:truncate');
    expect(railButtonExpandedClassName).toContain('transition-colors');
    expect(railButtonExpandedClassName).not.toContain('[&>span]:max-w-0');
  });

  test('prevents collapsed rail content from re-expanding the sidebar', () => {
    expect(sidebarClassName).toContain('min-w-[var(--sidebar-width,64px)]');
    expect(sidebarClassName).toContain('max-w-[var(--sidebar-width,64px)]');
    expect(sidebarClassName).toContain('overflow-x-hidden');
  });

  test('uses the previous rail spacing for collapsed and expanded states', () => {
    expect(railNavClassName).toContain('place-items-center');
    expect(railNavClassName).toContain('gap-4');
    expect(railNavExpandedClassName).toContain('gap-3');
  });
});
