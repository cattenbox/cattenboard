import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useAppAuth } from '@/lib/appAuth';
import { getWorkspaceToken } from './homeUtils';
import { fetchProjectPage, type Lists } from './projectLists';
import type { Scope } from './types';

type Options = Scope & {
  apiEndpoint?: string;
  enabled?: boolean;
  excludeReferenceTo?: string;
};

export function useProjectList<K extends keyof Lists>(kind: K, options: Options) {
  const { getToken, userId, orgId } = useAppAuth();
  const { apiEndpoint, workspaceId, projectId, enabled = true, excludeReferenceTo } = options;
  const query = useInfiniteQuery({
    queryKey: [kind, 'pages', apiEndpoint, userId, orgId, workspaceId, projectId, excludeReferenceTo],
    enabled: Boolean(apiEndpoint && enabled),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      if (!apiEndpoint) throw new Error('Missing API endpoint');
      const token = await getWorkspaceToken(getToken, workspaceId);
      return fetchProjectPage(kind, { apiEndpoint, workspaceId, projectId, excludeReferenceTo }, pageParam, token, signal);
    },
    getNextPageParam: page => page.nextCursor,
    // A newly opened picker must check references again after an edit.
    ...(excludeReferenceTo && { staleTime: 0, gcTime: 0 }),
  });

  const items = useMemo(() => {
    const rows = new Map<string, Lists[K]>();
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) {
        rows.set('articleId' in item ? item.articleId : item.boardId, item);
      }
    }
    return [...rows.values()];
  }, [query.data]);

  return { items, query };
}
