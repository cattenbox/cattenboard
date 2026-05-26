export const MIN_SIDEBAR_WIDTH = 64;
export const MAX_SIDEBAR_WIDTH = 220;
export const DEFAULT_SIDEBAR_WIDTH = MIN_SIDEBAR_WIDTH;
export const SIDEBAR_LABEL_WIDTH = 112;
export const EXPANDED_SIDEBAR_WIDTH = 168;
export const SIDEBAR_WIDTH_STORAGE_KEY = 'cattenbox-sidebar-width';

export function clampSidebarWidth(width: number) {
  if (!Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH;
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, Math.round(width)));
}

export function shouldShowSidebarLabels(width: number) {
  return width >= SIDEBAR_LABEL_WIDTH;
}

export function getToggledSidebarWidth(width: number, lastExpandedWidth = EXPANDED_SIDEBAR_WIDTH) {
  if (shouldShowSidebarLabels(width)) return MIN_SIDEBAR_WIDTH;

  const targetWidth = shouldShowSidebarLabels(lastExpandedWidth)
    ? lastExpandedWidth
    : EXPANDED_SIDEBAR_WIDTH;

  return clampSidebarWidth(targetWidth);
}
