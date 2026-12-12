import type { ThemeColor } from '../types';

export const themeColors: Array<{ id: ThemeColor; color: string }> = [
  { id: 'purple', color: '#7c3aed' },
  { id: 'cyan', color: '#0891b2' },
  { id: 'emerald', color: '#059669' },
  { id: 'rose', color: '#e11d48' },
  { id: 'amber', color: '#d97706' },
  { id: 'slate', color: '#334155' },
];

const themeStorageKey = 'cattenbox-theme-color';

function isThemeColor(value: string | null): value is ThemeColor {
  return Boolean(value && themeColors.some((theme) => theme.id === value));
}

export function applyThemeColor(theme: ThemeColor) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(themeStorageKey, theme);
}

export function getInitialThemeColor(): ThemeColor {
  const savedTheme = localStorage.getItem(themeStorageKey);
  return isThemeColor(savedTheme) ? savedTheme : 'purple';
}
