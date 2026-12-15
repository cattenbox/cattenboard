import type { ResourceKind, ResourceSummary } from '../../../shared/resources';
import type { WorkspaceSearchResult } from '@/types';
import type { Messages } from '@/i18n';

type Visit = { id: string; kind: ResourceKind | 'board' | 'article' };
const key = (scope: string) => 'cattenbox.visits.v1.' + scope;
export function recentVisits(scope: string): Visit[] {
  try {
    const entries = JSON.parse(localStorage.getItem(key(scope)) || '[]');
    return Array.isArray(entries) ? entries.filter((v) => typeof v?.id === 'string') : [];
  } catch {
    return [];
  }
}
export function rememberVisit(scope: string, { id, kind }: Visit) {
  try {
    const others = recentVisits(scope).filter((v) => v.id !== id || v.kind !== kind);
    localStorage.setItem(key(scope), JSON.stringify([{ id, kind }, ...others.slice(0, 49)]));
  } catch {
    /* Storage may be disabled. The catalog still sorts by modification time. */
  }
}
export function recentFirst<T extends Visit>(items: T[], visits: Visit[]) {
  const rank = (item: T) => {
    const i = visits.findIndex((v) => v.kind === item.kind && v.id === item.id);
    return i < 0 ? visits.length : i;
  };
  return [...items].sort((a, b) => rank(a) - rank(b));
}

export function resourceResults(items: ResourceSummary[], query: string, t: Messages): WorkspaceSearchResult[] {
  const term = query.trim().toLowerCase();
  return term
    ? items
        .filter((item) => item.title.toLowerCase().includes(term))
        .slice(0, 12)
        .map(({ id, title, kind }) => ({
          id,
          title,
          kind,
          description: kind === 'mindmap' ? t.openMap : t.arrangeSlides,
        }))
    : [];
}
