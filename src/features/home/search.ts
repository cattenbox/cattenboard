export type WorkspaceSearchUrlOptions = {
  workspaceId: string;
  projectId: string;
  query: string;
};

export const HOME_SEARCH_ICON_BUBBLE_SIZE = 40;

export const homeSearchGooeyGeometry = {
  collapsedWidth: 190,
  expandedWidth: 360,
  expandedOffset: 48,
  rootClassName: 'w-[min(460px,100%)] justify-center',
};

export function buildWorkspaceSearchUrl(endpoint: string | undefined, options: WorkspaceSearchUrlOptions) {
  const trimmedQuery = options.query.trim();
  if (!endpoint || !trimmedQuery) return undefined;

  const url = new URL('/search', endpoint.replace(/\/$/, ''));
  url.searchParams.set('workspaceId', options.workspaceId);
  url.searchParams.set('projectId', options.projectId);
  url.searchParams.set('q', trimmedQuery);
  return url.toString();
}
