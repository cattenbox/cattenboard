import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  GitPullRequest,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';
import type { DraftActorType } from '@/types/drafts';
import { parseLayoutReportBadge } from '@/features/collaboration/draftDiffEngine';

export type DraftReviewBannerProps = {
  title: string;
  actorType?: DraftActorType;
  actorName?: string;
  summary: {
    added: number;
    modified: number;
    deleted: number;
    conflicts: number;
  };
  articleCount?: number;
  layoutReport?: unknown | null;
  mode?: 'draft' | 'version';
  subtitle?: string;
  t: Messages;
  onExit: () => void;
  /** Render compact full-width in-flow bar for Slot 2 (<1024px) instead of fixed overlay. */
  inFlow?: boolean;
  className?: string;
};

export function DraftActorBadge({
  actorType,
  actorName,
  t,
}: {
  actorType: DraftActorType;
  actorName?: string;
  t: Messages;
}) {
  const label =
    actorType === 'mcp_agent'
      ? t.draftActorMcpAgent
      : actorType === 'ai_builtin'
        ? t.draftActorAi
        : t.draftActorHuman;

  const badgeStyle =
    actorType === 'mcp_agent'
      ? 'border-cyan-600/25 bg-cyan-500/10 text-cyan-800 dark:border-cyan-400/30 dark:bg-cyan-500/15 dark:text-cyan-200'
      : actorType === 'ai_builtin'
        ? 'border-purple-600/25 bg-purple-500/10 text-purple-800 dark:border-purple-400/30 dark:bg-purple-500/15 dark:text-purple-200'
        : 'border-[color:var(--line)] bg-slate-500/10 text-slate-700 dark:border-white/15 dark:bg-white/10 dark:text-slate-200';

  return (
    <span
      data-slot="draft-actor-badge"
      data-actor-type={actorType}
      className={cn(
        'inline-flex max-w-[200px] items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold leading-none',
        badgeStyle,
      )}
    >
      {actorType === 'mcp_agent' ? (
        <Bot size={12} className="shrink-0" />
      ) : actorType === 'ai_builtin' ? (
        <Sparkles size={12} className="shrink-0" />
      ) : (
        <User size={12} className="shrink-0" />
      )}
      <span className="truncate">
        {actorName?.trim() ? `${label} · ${actorName.trim()}` : label}
      </span>
    </span>
  );
}

export function DraftReviewBanner({
  title,
  actorType = 'ai_builtin',
  actorName,
  summary,
  articleCount = 0,
  layoutReport,
  mode = 'draft',
  subtitle,
  t,
  onExit,
  inFlow = false,
  className,
}: DraftReviewBannerProps) {
  const layoutBadge = parseLayoutReportBadge(layoutReport);

  if (inFlow) {
    return (
      <div
        role="region"
        aria-label={mode === 'version' ? t.versionDiffPreviewTitle : t.draftReviewModeTitle}
        data-slot="draft-review-banner"
        data-in-flow="true"
        className={cn(
          'relative z-[50] flex min-h-9 w-full shrink-0 items-center justify-between gap-2 border-b border-[color:var(--line)] bg-[color:var(--theme-soft)] px-3 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100',
          className,
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <GitPullRequest size={13} className="shrink-0 text-[color:var(--theme)]" />
          <span className="truncate font-bold text-[color:var(--theme)]">
            {title || (mode === 'version' ? t.versionDiffPreviewTitle : t.draftReviewModeTitle)}
          </span>
          <span className="shrink-0 text-[11px] font-bold text-slate-600 dark:text-slate-300">
            · +{summary.added}/~{summary.modified}/-{summary.deleted}
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="h-7 shrink-0 rounded-full border-[rgba(var(--theme-rgb),0.3)] bg-white/80 px-2.5 text-[11px] font-bold text-[color:var(--theme)] dark:bg-slate-900/80"
          onClick={onExit}
        >
          {t.draftReviewModeExit}
        </Button>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label={mode === 'version' ? t.versionDiffPreviewTitle : t.draftReviewModeTitle}
      data-slot="draft-review-banner"
      className={cn(
        'pointer-events-auto fixed left-1/2 top-[72px] z-[50] flex max-w-[calc(100vw-32px)] -translate-x-1/2 flex-wrap items-center gap-2.5 rounded-xl glass-strong border border-[color:var(--line-strong)] px-3.5 py-2 shadow-[0_8px_32px_rgba(15,23,42,0.08)]',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]">
          <GitPullRequest size={14} />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-xs font-extrabold text-slate-950 dark:text-slate-50">
            {title || (mode === 'version' ? t.versionDiffPreviewTitle : t.draftReviewModeTitle)}
          </span>
          {subtitle ? (
            <span className="truncate text-[10px] font-semibold text-slate-500 dark:text-slate-400">
              {subtitle}
            </span>
          ) : null}
        </div>
      </div>

      {mode === 'draft' ? (
        <DraftActorBadge actorType={actorType} actorName={actorName} t={t} />
      ) : null}

      <div className="h-4 w-px bg-[color:var(--line-strong)]" />

      {/* 3-color change stat pills */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
        <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-emerald-700 dark:text-emerald-300">
          {t.draftStatAdded(summary.added)}
        </span>
        <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-amber-800 dark:text-amber-300">
          {t.draftStatModified(summary.modified)}
        </span>
        <span className="rounded-full bg-rose-500/12 px-2 py-0.5 text-rose-700 dark:text-rose-300">
          {t.draftStatDeleted(summary.deleted)}
        </span>
        {summary.conflicts > 0 ? (
          <span
            data-slot="draft-conflict-count-pill"
            className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/15 px-2 py-0.5 text-rose-800 dark:text-rose-200"
          >
            <AlertTriangle size={11} />
            {t.draftStatConflicts(summary.conflicts)}
          </span>
        ) : null}
        {articleCount > 0 ? (
          <span className="rounded-full bg-slate-500/10 px-2 py-0.5 text-slate-700 dark:text-slate-300">
            {t.draftStatArticles(articleCount)}
          </span>
        ) : null}
      </div>

      {layoutBadge ? (
        <span
          data-slot="draft-layout-badge"
          className={cn(
            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold',
            layoutBadge.passed
              ? 'border-emerald-600/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-600/30 bg-amber-500/12 text-amber-800 dark:text-amber-300',
          )}
        >
          {layoutBadge.passed ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
          {layoutBadge.passed
            ? t.draftLayoutCheckPassed
            : t.draftLayoutCheckIssues(layoutBadge.issueCount)}
        </span>
      ) : null}

      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="ml-1 h-7 rounded-lg px-2 text-xs font-bold text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"
        onClick={onExit}
      >
        <X size={13} />
        {t.draftReviewModeExit}
      </Button>
    </div>
  );
}
