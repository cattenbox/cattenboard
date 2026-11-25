import { Clock, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import type { ArticleHeading } from '../articleHeadings';
import { estimateReadingMinutes } from '../articleStats';

type ArticleOutlinePanelProps = {
  headings: readonly ArticleHeading[];
  wordCount: number;
  open: boolean;
  onToggleOpen: () => void;
  onSelectHeading: (index: number) => void;
  t: Messages;
};

export function ArticleOutlinePanel({
  headings,
  wordCount,
  open,
  onToggleOpen,
  onSelectHeading,
  t,
}: ArticleOutlinePanelProps) {
  const readingMins = estimateReadingMinutes(wordCount);

  if (!open) {
    return (
      <aside className="sticky top-6 z-20 hidden xl:block" aria-label={t.tableOfContents}>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          title={t.toggleOutline}
          aria-label={t.toggleOutline}
          onClick={onToggleOpen}
          className="glass-subtle"
        >
          <PanelLeftOpen size={15} />
        </Button>
      </aside>
    );
  }

  return (
    <aside
      aria-label={t.tableOfContents}
      className="sticky top-6 z-20 hidden max-h-[calc(100vh-96px)] w-52 flex-col gap-2.5 overflow-y-auto rounded-xl glass-subtle p-3 xl:flex"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-2 dark:border-slate-800">
        <span className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-500">{t.tableOfContents}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title={t.toggleOutline}
          aria-label={t.toggleOutline}
          onClick={onToggleOpen}
        >
          <PanelLeftClose size={14} />
        </Button>
      </div>

      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        <Clock size={12} className="shrink-0 opacity-75" />
        <span>{t.readingMinutes(readingMins)}</span>
        <span>·</span>
        <span>{t.wordCount(wordCount)}</span>
      </div>

      {headings.length === 0 ? (
        <p className="py-2 text-xs leading-5 text-slate-400">{t.noHeadingsYet}</p>
      ) : (
        <ol className="grid gap-0.5">
          {headings.map((heading) => (
            <li
              key={heading.index}
              className={heading.level === 2 ? 'pl-3' : heading.level === 3 ? 'pl-6' : ''}
            >
              <button
                type="button"
                onClick={() => onSelectHeading(heading.index)}
                className={`w-full cursor-pointer truncate rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-slate-200/60 hover:text-slate-950 dark:hover:bg-slate-800 dark:hover:text-slate-100 ${
                  heading.level === 1 ? 'font-bold text-slate-800 dark:text-slate-200' : 'font-medium text-slate-600 dark:text-slate-400'
                }`}
                title={heading.text}
              >
                {heading.text}
              </button>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
