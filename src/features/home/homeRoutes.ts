import type { HomeSection } from './types';

const homeSections = new Set<HomeSection>(['recent', 'mindmaps', 'slides', 'generate', 'boards', 'articles', 'agents']);

export function parseHomeSection(value: string | null | undefined): HomeSection {
  return value && homeSections.has(value as HomeSection) ? (value as HomeSection) : 'recent';
}

export function homeSectionPath(section: HomeSection) {
  return section === 'recent' ? '/app' : `/app?section=${section}`;
}
