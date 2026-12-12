import { ArrowLeft, Check, FileDiff, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';
import type { ArticleDraftDiffEntry } from '@/types/drafts';
import {
  computeMarkdownDiffBlocks,
  type MarkdownDiffLine,
} from '@/features/collaboration/draftDiffEngine';

export type MarkdownDiffHunk = {
  id: string;
  index: number;
  lines: MarkdownDiffLine[];
  addedCount: number;
  removedCount: number;
};

export function groupMarkdownDiffHunks(lines: readonly MarkdownDiffLine[]): MarkdownDiffHunk[] {
  const hunks: MarkdownDiffHunk[] = [];
  let current: MarkdownDiffLine[] = [];

  const flush = () => {
    if (current.length === 0) return;
    let addedCount = 0;
    let removedCount = 0;
    for (const line of current) {
      if (line.kind === 'added') addedCount += 1;
      if (line.kind === 'removed') removedCount += 1;
    }
    hunks.push({
      id: `hunk-${hunks.length}`,
      index: hunks.length,
      lines: current,
      addedCount,
      removedCount,
    });
    current = [];
  };

  for (const line of lines) {
    if (line.kind === 'added' || line.kind === 'removed') {
      current.push(line);
    } else {
      flush();
    }
  }
  flush();
  return hunks;
}

export type ArticleDiffViewProps = {
  entry: ArticleDraftDiffEntry;
  accepted: boolean;
  canToggle?: boolean;
  fullscreen?: boolean;
  t: Messages;
  onToggleAccepted?: () => void;
  onAcceptAll?: () => void;
  onBackToList?: () => void;
  onClose?: () => void;
  className?: string;
};

export function ArticleDiffView({
  entry,
  accepted,
  canToggle = true,
  fullscreen = false,
  t,
  onToggleAccepted,
  onAcceptAll,
  onBackToList,
  onClose,
  className,
}: ArticleDiffViewProps) {
  const diff = useMemo(
    () => computeMarkdownDiffBlocks(entry.baseMarkdown ?? '', entry.draftMarkdown ?? ''),
    [entry.baseMarkdown, entry.draftMarkdown],
  );
  const hunks = useMemo(() => groupMarkdownDiffHunks(diff.lines), [diff.lines]);
  const [hunkDecisions, setHunkDecisions] = useState<Record<string, 'accepted' | 'rejected'>>({});

  const titleChanged =
    typeof entry.baseTitle === 'string' &&
    entry.baseTitle.trim().length > 0 &&
    entry.baseTitle.trim() !== entry.title.trim();

  const handleHunkDecision = (hunkId: string, decision: 'accepted' | 'rejected') => {
    setHunkDecisions((prev) => {
      const next = { ...prev, [hunkId]: decision };
      if (onToggleAccepted) {
        const anyAccepted = hunks.some((h) => (next[h.id] ?? (accepted ? 'accepted' : 'rejected')) === 'accepted');
        if (anyAccepted !== accepted) {
          onToggleAccepted();
        }
      }
      return next;
    });
  };

  const handleAcceptAll = () => {
    const next: Record<string, 'accepted' | 'rejected'> = {};
    for (const h of hunks) {
      next[h.id] = 'accepted';
    }
    setHunkDecisions(next);
    if (onAcceptAll) {
      onAcceptAll();
    } else if (!accepted && onToggleAccepted) {
      onToggleAccepted();
    }
  };

  // ── <1024px Fullscreen ArticleDiffView (z-130) ──
  if (fullscreen) {
    const changeCount = Math.max(hunks.length, titleChanged ? 1 : 0);

    return (
      <section
        aria-label={t.articleDiffTitle}
        data-slot="article-diff-fullscreen"
        data-article-id={entry.articleId}
        className={cn(
          'fixed inset-0 z-[130] flex flex-col overflow-hidden bg-[color:var(--surface)] text-[color:var(--ink)]',
          className,
        )}
      >
        {/* Fixed Top Bar (52px + safe-top) */}
        <header
          data-slot="article-diff-fullscreen-header"
          style={{
            paddingTop: 'var(--safe-top, 0px)',
            minHeight: 'calc(52px + var(--safe-top, 0px))',
          }}
          className="flex shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-[color:var(--line)] bg-[color:var(--glass-bg)] px-2 backdrop-blur-md"
        >
          <button
            type="button"
            data-slot="article-diff-back-button"
            onClick={onBackToList ?? onClose}
            className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center gap-1 rounded-[10px] px-2 text-xs font-bold text-[color:var(--ink)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)]"
          >
            <ArrowLeft size={16} />
            <span className="truncate">{t.draftBackToList}</span>
          </button>

          <h2 className="m-0 min-w-0 flex-1 truncate text-center text-sm font-extrabold text-[color:var(--ink)]">
            {t.articleDiffHeaderCount(changeCount)}
          </h2>

          <button
            type="button"
            data-slot="article-diff-accept-all-button"
            disabled={!canToggle}
            onClick={handleAcceptAll}
            className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[color:var(--theme)] px-3.5 text-xs font-bold text-white transition-transform active:scale-95 disabled:opacity-40"
          >
            {t.articleDiffAcceptAll}
          </button>
        </header>

        {/* Scrollable Paragraph / Hunk Diff Body */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 pb-[max(24px,var(--safe-bottom))]">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-3 py-2">
            <span className="truncate text-xs font-extrabold text-[color:var(--ink)]">
              {entry.title || t.untitledArticle}
            </span>
            <span className="shrink-0 text-[11px] font-bold text-[color:var(--muted-soft)]">
              {t.articleDiffStats(diff.stats.added, diff.stats.removed)}
            </span>
          </div>

          {titleChanged ? (
            <div
              data-slot="article-title-diff"
              className="grid gap-1.5 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-subtle)] p-3 text-xs"
            >
              <span className="text-[10px] font-bold uppercase tracking-wider text-[color:var(--muted-soft)]">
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

          {hunks.length === 0 ? (
            <div className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-subtle)] p-6 text-center text-sm font-semibold text-[color:var(--muted-soft)]">
              {t.articleDiffNoChanges}
            </div>
          ) : (
            hunks.map((hunk) => {
              const decision = hunkDecisions[hunk.id] ?? (accepted ? 'accepted' : 'rejected');
              return (
                <div
                  key={hunk.id}
                  data-slot="article-diff-hunk"
                  data-hunk-id={hunk.id}
                  data-hunk-decision={decision}
                  className={cn(
                    'overflow-hidden rounded-[14px] border border-[color:var(--line-strong)] bg-[color:var(--surface)] shadow-xs',
                    decision === 'rejected' && 'opacity-65',
                  )}
                >
                  <div className="divide-y divide-[color:var(--line)] font-mono text-xs leading-relaxed">
                    {hunk.lines.map((line, lineIdx) => {
                      const isAdded = line.kind === 'added';
                      const isRemoved = line.kind === 'removed';
                      return (
                        <div
                          key={`${hunk.id}-${lineIdx}`}
                          data-slot="article-diff-line"
                          data-diff-line-kind={line.kind}
                          className={cn(
                            'grid grid-cols-[1.5rem_1fr] items-start px-3 py-1.5',
                            isAdded &&
                              'border-l-2 border-emerald-500 bg-emerald-500/12 text-emerald-950 dark:bg-emerald-500/15 dark:text-emerald-100',
                            isRemoved &&
                              'border-l-2 border-rose-500 bg-rose-500/12 text-rose-950 dark:bg-rose-500/15 dark:text-rose-100',
                          )}
                        >
                          <span
                            className={cn(
                              'select-none font-black',
                              isAdded && 'text-emerald-600 dark:text-emerald-400',
                              isRemoved && 'text-rose-600 dark:text-rose-400',
                            )}
                          >
                            {isAdded ? '+' : '-'}
                          </span>
                          <span
                            className={cn(
                              'min-w-0 whitespace-pre-wrap break-words',
                              isRemoved && 'line-through decoration-rose-500/55',
                            )}
                          >
                            {line.text || '\u00A0'}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Independent per-hunk bottom action bar (>=44px hit height) */}
                  <div className="flex items-center justify-end gap-2 border-t border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-2.5 py-1.5">
                    <button
                      type="button"
                      data-slot="article-diff-accept-hunk"
                      disabled={!canToggle}
                      aria-pressed={decision === 'accepted'}
                      onClick={() => handleHunkDecision(hunk.id, 'accepted')}
                      className={cn(
                        'flex min-h-11 min-w-11 flex-1 cursor-pointer items-center justify-center gap-1 rounded-[10px] px-3 text-xs font-bold transition-transform active:scale-95 disabled:opacity-40',
                        decision === 'accepted'
                          ? 'bg-[color:var(--diff-added)] text-white'
                          : 'border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--ink)]',
                      )}
                    >
                      <Check size={14} />
                      <span>
                        {decision === 'accepted' ? t.articleDiffHunkAccepted : t.articleDiffAcceptHunk}
                      </span>
                    </button>

                    <button
                      type="button"
                      data-slot="article-diff-reject-hunk"
                      disabled={!canToggle}
                      aria-pressed={decision === 'rejected'}
                      onClick={() => handleHunkDecision(hunk.id, 'rejected')}
                      className={cn(
                        'flex min-h-11 min-w-11 flex-1 cursor-pointer items-center justify-center gap-1 rounded-[10px] px-3 text-xs font-bold transition-transform active:scale-95 disabled:opacity-40',
                        decision === 'rejected'
                          ? 'bg-[color:var(--diff-removed)] text-white'
                          : 'border border-[color:var(--line)] bg-[color:var(--surface)] text-[color:var(--diff-removed)]',
                      )}
                    >
                      <X size={14} />
                      <span>
                        {decision === 'rejected' ? t.articleDiffHunkRejected : t.articleDiffRejectHunk}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    );
  }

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
