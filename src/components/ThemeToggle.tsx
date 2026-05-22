import { Palette } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useEffect, useState } from 'react';
import type { Messages } from '../i18n';
import type { ThemeColor } from '../types';

const themeColors: Array<{ id: ThemeColor; color: string }> = [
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

type ThemeToggleProps = {
  t: Messages;
};

export function ThemeToggle({ t }: ThemeToggleProps) {
  const [theme, setTheme] = useState<ThemeColor>(() => getInitialThemeColor());
  const [open, setOpen] = useState(false);

  useEffect(() => {
    applyThemeColor(theme);
  }, [theme]);

  return (
    <div className="theme-toggle">
      <button
        type="button"
        className="icon-button theme-toggle-button"
        title={t.themeColor}
        aria-label={t.themeColor}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Palette size={16} />
      </button>
      {open ? (
        <div className="theme-popover" role="menu" aria-label={t.themeColor}>
          {themeColors.map((item) => (
            <button
              key={item.id}
              type="button"
              className={item.id === theme ? 'active' : ''}
              style={{ '--swatch-color': item.color } as CSSProperties}
              title={`${t.themeColor}: ${item.id}`}
              aria-label={`${t.themeColor}: ${item.id}`}
              onClick={() => {
                setTheme(item.id);
                setOpen(false);
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
