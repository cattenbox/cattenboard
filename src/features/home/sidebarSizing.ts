export type SidebarState = 'collapsed' | 'expanded';

export const COLLAPSED_SIDEBAR_WIDTH = 64;
export const EXPANDED_SIDEBAR_WIDTH = 168;
export const DEFAULT_SIDEBAR_STATE: SidebarState = 'expanded';
export const SIDEBAR_STATE_STORAGE_KEY = 'cattenbox-sidebar-state';

export function readSidebarState(value: string | null | undefined): SidebarState {
  return value === 'collapsed' ? 'collapsed' : DEFAULT_SIDEBAR_STATE;
}

export function getSidebarWidth(state: SidebarState) {
  return state === 'expanded' ? EXPANDED_SIDEBAR_WIDTH : COLLAPSED_SIDEBAR_WIDTH;
}

export function shouldShowSidebarLabels(state: SidebarState) {
  return state === 'expanded';
}

export function getToggledSidebarState(state: SidebarState): SidebarState {
  return state === 'expanded' ? 'collapsed' : 'expanded';
}
