import type { HomeSection } from './types';

const homeSections = new Set<HomeSection>(['generate', 'boards', 'articles', 'agents']);

export function parseHomeSection(value: string | null | undefined): HomeSection {
  return value && homeSections.has(value as HomeSection) ? (value as HomeSection) : 'generate';
}

export function homeSectionPath(section: HomeSection) {
  return section === 'generate' ? '/app' : `/app?section=${section}`;
}
