import { Check, Palette } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { applyThemeColor, getInitialThemeColor, themeColors } from '@/lib/themeColor';
import type { Messages } from '../i18n';
import type { ThemeColor } from '../types';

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
    <div>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="icon" title={t.themeColor} aria-label={t.themeColor}>
            <Palette size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-auto min-w-0 rounded-xl p-2" align="end" aria-label={t.themeColor}>
          <div className="grid grid-cols-3 gap-2" aria-label={t.themeColor}>
            {themeColors.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitemradio"
                aria-checked={theme === item.id}
                className="grid size-8 cursor-pointer place-items-center rounded-lg border border-white/80 bg-[var(--swatch-color)] text-white shadow-sm transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 aria-checked:ring-2 aria-checked:ring-[color:var(--theme)] aria-checked:ring-offset-2 [&_svg]:drop-shadow"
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
