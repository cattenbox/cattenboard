import type { ArticleSummary, BoardSummary } from '@/types';
import type { Scope } from './types';

export type Lists = { articles: ArticleSummary; boards: BoardSummary };
type ListScope = Scope & { apiEndpoint: string; excludeReferenceTo?: string };
type ListFetch = (url: string, init: RequestInit) => Promise<Response>;

function canInsert(item: ArticleSummary | BoardSummary, targetId: string) {
  return 'articleId' in item
    ? item.boardId !== targetId && !item.embeddedBoardIds?.includes(targetId)
    : !item.referencedArticleIds?.includes(targetId);
}

export async function fetchProjectPage<K extends keyof Lists>(
  kind: K,
  scope: ListScope,
  cursor: string | null,
  token: string | null,
  signal: AbortSignal,
  request: ListFetch = fetch,
) {
  const { apiEndpoint, workspaceId, projectId, excludeReferenceTo } = scope;
  const url = apiEndpoint.replace(/\/$/, '') + '/' + kind;
  const params = new URLSearchParams({ workspaceId, projectId, limit: '40', includeReferences: String(Boolean(excludeReferenceTo)) });
  const seen = new Set<string>();

  // A picker page may consist entirely of circular references. Keep going
  // until there is something to show or the project is exhausted.
  for (;;) {
    if (cursor) {
      if (seen.has(cursor)) throw new Error('Repeated list cursor');
      seen.add(cursor);
      params.set('cursor', cursor);
    }
    const response = await request(url + '?' + params, {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      signal,
    });
    if (!response.ok) throw new Error('Failed to load ' + kind);
    const data = await response.json() as Record<K, Lists[K][]> & { nextCursor?: string | null };
    const rows = data[kind] ?? [];
    const items = excludeReferenceTo ? rows.filter(item => canInsert(item, excludeReferenceTo)) : rows;
    cursor = data.nextCursor ?? null;
    if (!cursor || items.length || !excludeReferenceTo) return { items, nextCursor: cursor };
  }
}
