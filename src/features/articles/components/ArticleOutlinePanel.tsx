import { Clock, ListTree, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '@/i18n';
import type { ArticleHeading } from '../articleHeadings';
import { estimateReadingMinutes } from '../articleStats';

export type ArticleOutlinePanelProps = {
  headings: readonly ArticleHeading[];
  wordCount: number;
  open: boolean;
  drawerOpen?: boolean;
  onToggleOpen: () => void;
  onDrawerOpenChange?: (open: boolean) => void;
  onSelectHeading: (index: number) => void;
  t: Messages;
};

export function ArticleOutlineDrawer({
  headings,
  wordCount,
  open,
  onClose,
  onSelectHeading,
  t,
}: {
  headings: readonly ArticleHeading[];
  wordCount: number;
  open: boolean;
  onClose: () => void;
  onSelectHeading: (index: number) => void;
  t: Messages;
}) {
  const viewport = useWorkspaceViewport();
  if (!open) return null;

  const readingMins = estimateReadingMinutes(wordCount);
  const topOffset = viewport.isPhone
    ? 'calc(var(--topbar-h-phone, 52px) + var(--safe-top, 0px))'
    : viewport.isPadPortrait
      ? 'calc(var(--topbar-h-pad-portrait, 56px) + var(--safe-top, 0px))'
      : 'calc(var(--topbar-h-pad-landscape, 52px) + var(--safe-top, 0px))';

  return (
    <>
      <div
        aria-hidden="true"
        data-slot="article-outline-drawer-backdrop"
        style={{ top: topOffset }}
        onClick={onClose}
        className="fixed inset-x-0 bottom-0 z-[110] bg-slate-950/20 backdrop-blur-[1px]"
      />
      <aside
        role="dialog"
        aria-label={t.tableOfContents}
        data-slot="article-outline-drawer"
        style={{ top: topOffset }}
        className="fixed bottom-0 right-0 z-[110] flex w-[260px] max-w-[82vw] flex-col gap-3 border-l border-[color:var(--line-strong)] bg-[color:var(--glass-bg)] p-3.5 pb-[max(16px,var(--safe-bottom))] shadow-[0_8px_32px_rgba(15,23,42,0.12)] backdrop-blur-md"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--line)] pb-2">
          <div className="flex items-center gap-1.5">
            <ListTree size={15} className="text-[color:var(--theme)]" />
            <span className="text-xs font-extrabold uppercase tracking-[0.12em] text-[color:var(--ink)]">
              {t.tableOfContents}
            </span>
          </div>
          <button
            type="button"
            aria-label={t.close}
            title={t.close}
            onClick={onClose}
            className="flex size-11 -mr-2 items-center justify-center rounded-[10px] text-[color:var(--muted-soft)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--ink)]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--muted-soft)]">
          <Clock size={12} className="shrink-0 opacity-75" />
          <span>{t.readingMinutes(readingMins)}</span>
          <span>·</span>
          <span>{t.wordCount(wordCount)}</span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {headings.length === 0 ? (
            <p className="py-2 text-xs leading-5 text-[color:var(--muted-soft)]">{t.noHeadingsYet}</p>
          ) : (
            <ol className="grid gap-1">
              {headings.map((heading) => (
                <li
                  key={heading.index}
                  className={heading.level === 2 ? 'pl-3' : heading.level === 3 ? 'pl-6' : ''}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectHeading(heading.index);
                      if (viewport.isCompactWorkspace) onClose();
                    }}
                    className={`flex min-h-11 w-full cursor-pointer items-center truncate rounded-[10px] px-2.5 text-left text-xs transition-colors hover:bg-[color:var(--theme-soft)] hover:text-[color:var(--theme)] ${
                      heading.level === 1
                        ? 'font-bold text-[color:var(--ink)]'
                        : 'font-medium text-[color:var(--muted-soft)]'
                    }`}
                    title={heading.text}
                  >
                    <span className="truncate">{heading.text}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </div>
      </aside>
    </>
  );
}

export function ArticleOutlinePanel({
  headings,
  wordCount,
  open,
  drawerOpen = false,
  onToggleOpen,
  onDrawerOpenChange,
  onSelectHeading,
  t,
}: ArticleOutlinePanelProps) {
  const readingMins = estimateReadingMinutes(wordCount);

  return (
    <>
      {!open ? (
        <aside className="sticky top-6 z-[20] hidden xl:block" aria-label={t.tableOfContents}>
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
      ) : (
        <aside
          aria-label={t.tableOfContents}
          className="sticky top-6 z-[20] hidden max-h-[calc(100vh-96px)] w-52 flex-col gap-2.5 overflow-y-auto rounded-xl glass-subtle p-3 xl:flex"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-200/70 pb-2 dark:border-slate-800">
            <span className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-500">
              {t.tableOfContents}
            </span>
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
                      heading.level === 1
                        ? 'font-bold text-slate-800 dark:text-slate-200'
                        : 'font-medium text-slate-600 dark:text-slate-400'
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
      )}

      <ArticleOutlineDrawer
        headings={headings}
        wordCount={wordCount}
        open={drawerOpen}
        onClose={() => onDrawerOpenChange?.(false)}
        onSelectHeading={onSelectHeading}
        t={t}
      />
    </>
  );
}
