import { LayoutGrid, List } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import type { HomeViewMode } from '../types';

type ViewModeToggleProps = {
  mode: HomeViewMode;
  t: Messages;
  onChange: (mode: HomeViewMode) => void;
};

export function ViewModeToggle({ mode, t, onChange }: ViewModeToggleProps) {
  return (
    <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1" aria-label={t.viewMode}>
      <Button type="button" variant="ghost" size="icon-sm" className={mode === 'cards' ? 'active' : ''} title={t.cardView} aria-label={t.cardView} onClick={() => onChange('cards')}>
        <LayoutGrid size={15} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" className={mode === 'list' ? 'active' : ''} title={t.listView} aria-label={t.listView} onClick={() => onChange('list')}>
        <List size={15} />
      </Button>
    </div>
  );
}
