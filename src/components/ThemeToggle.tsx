import { Check, Palette } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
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
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="icon-button theme-toggle-button" title={t.themeColor} aria-label={t.themeColor}>
            <Palette size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="theme-popover" align="end" aria-label={t.themeColor}>
          <div className="theme-swatch-grid" aria-label={t.themeColor}>
            {themeColors.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitemradio"
                aria-checked={theme === item.id}
                className="theme-swatch-item cursor-pointer"
                style={{ '--swatch-color': item.color } as CSSProperties}
                title={`${t.themeColor}: ${item.id}`}
                aria-label={`${t.themeColor}: ${item.id}`}
                onClick={() => {
                  setTheme(item.id);
                  setOpen(false);
                }}
              >
                {theme === item.id ? <Check size={14} strokeWidth={2.4} /> : null}
              </button>
            ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
