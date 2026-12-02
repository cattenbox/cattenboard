import { FileDiff, X } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';
import type { ArticleDraftDiffEntry } from '@/types/drafts';
import { computeMarkdownDiffBlocks } from '@/features/collaboration/draftDiffEngine';

export type ArticleDiffViewProps = {
  entry: ArticleDraftDiffEntry;
  accepted: boolean;
  canToggle?: boolean;
  t: Messages;
  onToggleAccepted?: () => void;
  onClose?: () => void;
  className?: string;
};

export function ArticleDiffView({
  entry,
  accepted,
  canToggle = true,
  t,
  onToggleAccepted,
  onClose,
  className,
}: ArticleDiffViewProps) {
  const diff = useMemo(
    () => computeMarkdownDiffBlocks(entry.baseMarkdown ?? '', entry.draftMarkdown ?? ''),
    [entry.baseMarkdown, entry.draftMarkdown],
  );

  const titleChanged =
    typeof entry.baseTitle === 'string' &&
    entry.baseTitle.trim().length > 0 &&
    entry.baseTitle.trim() !== entry.title.trim();

  return (
    <section
      aria-label={t.articleDiffTitle}
      data-slot="article-diff-view"
      data-article-id={entry.articleId}
      className={cn('flex h-full flex-col gap-3', className)}
    >
      {/* Header & per-article include/exclude toggle */}
      <div className="grid gap-2 rounded-xl border border-[color:var(--line-strong)] bg-white/85 p-3 dark:bg-slate-900/80">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]">
              <FileDiff size={14} />
            </span>
            <div className="grid min-w-0">
              <h3 className="m-0 truncate text-sm font-extrabold text-slate-950 dark:text-slate-50">
                {entry.title || t.untitledArticle}
              </h3>
              <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                {t.articleDiffStats(diff.stats.added, diff.stats.removed)}
              </span>
            </div>
          </div>

          {onClose ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t.close}
              title={t.close}
              onClick={onClose}
            >
              <X size={14} />
            </Button>
          ) : null}
        </div>

        {/* Title change diff block when baseTitle differs */}
        {titleChanged ? (
          <div
            data-slot="article-title-diff"
            className="grid gap-1 rounded-lg border border-[color:var(--line)] bg-slate-900/[0.03] p-2 text-xs dark:bg-white/[0.04]"
          >
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t.articleDiffTitleChanged}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded bg-rose-500/12 px-1.5 py-0.5 font-semibold text-rose-700 line-through dark:text-rose-300">
                {entry.baseTitle}
              </span>
              <span className="text-slate-400">→</span>
              <span className="rounded bg-emerald-500/12 px-1.5 py-0.5 font-bold text-emerald-800 dark:text-emerald-200">
                {entry.title}
              </span>
            </div>
          </div>
        ) : null}

        {onToggleAccepted ? (
          <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              checked={accepted}
              disabled={!canToggle}
              onChange={onToggleAccepted}
              className="size-4 cursor-pointer accent-[color:var(--theme)]"
            />
            <span>{t.articleDiffIncludeInMerge}</span>
          </label>
        ) : null}
      </div>

      {/* GitHub-style rich block/line diff list */}
      <div className="flex-1 overflow-auto rounded-xl border border-[color:var(--line-strong)] bg-white/90 font-mono text-xs leading-relaxed dark:bg-slate-950/80">
        {diff.lines.length === 0 ? (
          <div className="p-4 text-center font-sans text-xs font-semibold text-slate-500 dark:text-slate-400">
            {t.articleDiffNoChanges}
          </div>
        ) : (
          <div className="divide-y divide-[color:var(--line)]">
            {diff.lines.map((line, idx) => {
              const isAdded = line.kind === 'added';
              const isRemoved = line.kind === 'removed';
              return (
                <div
                  key={`${idx}:${line.kind}`}
                  data-slot="article-diff-line"
                  data-diff-line-kind={line.kind}
                  className={cn(
                    'grid grid-cols-[2.25rem_2.25rem_1.25rem_1fr] items-start px-2 py-0.5',
                    isAdded &&
                      'border-l-2 border-emerald-500 bg-emerald-500/12 text-emerald-950 dark:bg-emerald-500/15 dark:text-emerald-100',
                    isRemoved &&
                      'border-l-2 border-rose-500 bg-rose-500/12 text-rose-950 dark:bg-rose-500/15 dark:text-rose-100',
                    !isAdded && !isRemoved && 'text-slate-600 dark:text-slate-300',
                  )}
                >
                  <span className="select-none pr-1.5 text-right text-[10px] opacity-55">
                    {line.baseLineNumber ?? ''}
                  </span>
                  <span className="select-none pr-1.5 text-right text-[10px] opacity-55">
                    {line.draftLineNumber ?? ''}
                  </span>
                  <span
                    className={cn(
                      'select-none text-center font-black',
                      isAdded && 'text-emerald-600 dark:text-emerald-400',
                      isRemoved && 'text-rose-600 dark:text-rose-400',
                    )}
                  >
                    {isAdded ? '+' : isRemoved ? '-' : ' '}
                  </span>
                  <span className={cn('min-w-0 whitespace-pre-wrap break-words', isRemoved && 'line-through decoration-rose-500/55')}>
                    {line.text || '\u00A0'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
