import {
  AlertTriangle,
  Check,
  Crosshair,
  FileDiff,
  GitMerge,
  MessageSquareWarning,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';
import type {
  ArticleDraftDiffEntry,
  BoardDraftDetail,
  BoardDraftSummary,
  DraftConflictResolution,
  DraftThreeWayDiffResult,
  ShapeDiffItem,
} from '@/types/drafts';
import { extractShapeLabel } from '@/features/collaboration/draftDiffEngine';
import { DraftActorBadge, DraftReviewBanner } from './DraftReviewBanner';

export type DraftReviewDrawerProps = {
  open: boolean;
  mode?: 'draft' | 'version';
  /** Active drafts available on this board (for switching between drafts). */
  drafts?: readonly BoardDraftSummary[];
  activeDraft?: BoardDraftDetail | null;
  /** Used in `version` diff preview mode. */
  versionPreviewMeta?: {
    versionId: string;
    label: string;
    revision: number;
    createdAt?: string;
  } | null;
  /** Live 3-way (or 2-way version) diff result. */
  diffResult: DraftThreeWayDiffResult;
  /** Checked shape IDs included in partial merge. */
  selectedShapeIds: ReadonlySet<string>;
  /** Checked article IDs included in merge. */
  selectedArticleIds?: ReadonlySet<string>;
  /** Per-shape conflict resolutions (`keep_main` | `accept_draft`). */
  conflictResolutions: Readonly<Record<string, DraftConflictResolution>>;
  focusedShapeId?: string | null;
  /** True when user is Owner/Editor and not in readonly_overflow. */
  canReview: boolean;
  busy?: boolean;
  t: Messages;
  onSelectDraft?: (draftId: string) => void;
  onToggleShapeIncluded: (shapeId: string) => void;
  onToggleAllShapes: (selectAll: boolean) => void;
  onToggleArticleIncluded?: (articleId: string) => void;
  onResolveConflict: (shapeId: string, resolution: DraftConflictResolution) => void;
  onFocusShape: (item: ShapeDiffItem) => void;
  onOpenArticleDiff?: (entry: ArticleDraftDiffEntry) => void;
  onMerge: () => void | Promise<void>;
  onRequestChanges?: (reviewNote: string) => void | Promise<void>;
  onDiscard?: () => void | Promise<void>;
  onRestoreVersion?: () => void | Promise<void>;
  onExit: () => void;
};

export function countUnresolvedSelectedConflicts(
  items: readonly ShapeDiffItem[],
  selectedShapeIds: ReadonlySet<string>,
  conflictResolutions: Readonly<Record<string, DraftConflictResolution>>,
): number {
  let count = 0;
  for (const item of items) {
    if (item.kind !== 'conflict') continue;
    if (!selectedShapeIds.has(item.shapeId)) continue;
    const resolution = conflictResolutions[item.shapeId];
    if (resolution !== 'keep_main' && resolution !== 'accept_draft') {
      count += 1;
    }
  }
  return count;
}

export function DraftReviewDrawer({
  open,
  mode = 'draft',
  drafts = [],
  activeDraft = null,
  versionPreviewMeta = null,
  diffResult,
  selectedShapeIds,
  selectedArticleIds = new Set<string>(),
  conflictResolutions,
  focusedShapeId = null,
  canReview,
  busy = false,
  t,
  onSelectDraft,
  onToggleShapeIncluded,
  onToggleAllShapes,
  onToggleArticleIncluded,
  onResolveConflict,
  onFocusShape,
  onOpenArticleDiff,
  onMerge,
  onRequestChanges,
  onDiscard,
  onRestoreVersion,
  onExit,
}: DraftReviewDrawerProps) {
  const [requestChangesOpen, setRequestChangesOpen] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  const reviewNoteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setRequestChangesOpen(false);
    setReviewNote('');
  }, [activeDraft?.draftId, open]);

  useEffect(() => {
    if (requestChangesOpen) {
      reviewNoteRef.current?.focus();
    }
  }, [requestChangesOpen]);

  // Keyboard accessibility: Escape closes review note first, then exits review mode
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (requestChangesOpen) {
        setRequestChangesOpen(false);
      } else {
        onExit();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onExit, open, requestChangesOpen]);

  const articleDiffs = useMemo(
    () => (mode === 'draft' && Array.isArray(activeDraft?.articleDiffs) ? activeDraft.articleDiffs : []),
    [activeDraft?.articleDiffs, mode],
  );

  const unresolvedConflicts = useMemo(
    () => countUnresolvedSelectedConflicts(diffResult.items, selectedShapeIds, conflictResolutions),
    [conflictResolutions, diffResult.items, selectedShapeIds],
  );

  const selectedShapeCount = useMemo(
    () => diffResult.items.filter((item) => selectedShapeIds.has(item.shapeId)).length,
    [diffResult.items, selectedShapeIds],
  );

  const selectedArticleCount = useMemo(
    () => articleDiffs.filter((entry) => selectedArticleIds.has(entry.articleId)).length,
    [articleDiffs, selectedArticleIds],
  );

  const allShapesSelected =
    diffResult.items.length > 0 && selectedShapeCount === diffResult.items.length;

  const totalSelectedCount = selectedShapeCount + selectedArticleCount;
  const mergeDisabled =
    !canReview || busy || totalSelectedCount === 0 || unresolvedConflicts > 0;

  if (!open) return null;

  const bannerTitle =
    mode === 'version'
      ? versionPreviewMeta?.label ||
        (versionPreviewMeta ? `Rev #${versionPreviewMeta.revision}` : t.versionDiffPreviewTitle)
      : activeDraft?.title || t.draftReviewModeTitle;

  const bannerSubtitle =
    mode === 'version'
      ? t.versionDiffPreviewSubtitle
      : activeDraft?.summary || undefined;

  return (
    <>
      <DraftReviewBanner
        mode={mode}
        title={bannerTitle}
        subtitle={bannerSubtitle}
        actorType={activeDraft?.actorType ?? 'ai_builtin'}
        actorName={activeDraft?.actorName}
        summary={diffResult.summary}
        articleCount={articleDiffs.length}
        layoutReport={activeDraft?.layoutReport}
        t={t}
        onExit={onExit}
      />

      {/* Left floating glassmorphic checklist panel */}
      <aside
        aria-label={mode === 'version' ? t.versionDiffPreviewTitle : t.draftReviewModeTitle}
        data-slot="draft-review-drawer"
        className="pointer-events-auto fixed bottom-20 left-4 top-[132px] z-[110] flex w-[min(352px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl glass-strong border border-[color:var(--line-strong)] shadow-[0_8px_32px_rgba(15,23,42,0.08)]"
      >
        {/* Optional multi-draft switcher when > 1 active drafts exist */}
        {mode === 'draft' && drafts.length > 1 && onSelectDraft ? (
          <div className="border-b border-[color:var(--line)] px-3 py-2">
            <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t.draftListTitle} ({drafts.length})
            </label>
            <select
              aria-label={t.draftListTitle}
              value={activeDraft?.draftId ?? ''}
              onChange={(event) => onSelectDraft(event.target.value)}
              className="h-8 w-full truncate rounded-lg border border-[color:var(--line-strong)] bg-white/85 px-2 text-xs font-bold text-slate-800 outline-none dark:bg-slate-900/85 dark:text-slate-100"
            >
              {drafts.map((draft) => (
                <option key={draft.draftId} value={draft.draftId}>
                  {draft.title || draft.draftId} ({draft.actorName || draft.actorType})
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {/* Checklist header */}
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--line)] px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
              {t.draftSelectedCount(selectedShapeCount, diffResult.items.length)}
            </span>
          </div>
          {mode === 'draft' && diffResult.items.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-6 px-2 text-[11px] font-bold text-[color:var(--theme)]"
              onClick={() => onToggleAllShapes(!allShapesSelected)}
            >
              {allShapesSelected ? t.draftDeselectAll : t.draftSelectAll}
            </Button>
          ) : null}
        </div>

        {/* Read-only notice for Viewer / Commenter / readonly_overflow */}
        {mode === 'draft' && !canReview ? (
          <div className="border-b border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
            {t.draftReadOnlyNotice}
          </div>
        ) : null}

        {/* Review checklist body */}
        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {diffResult.items.length === 0 && articleDiffs.length === 0 ? (
            <div className="rounded-xl border border-[color:var(--line)] bg-white/60 p-4 text-center text-xs font-semibold text-slate-500 dark:bg-slate-900/50 dark:text-slate-400">
              {t.draftDiffNoChanges}
            </div>
          ) : null}

          {diffResult.items.map((item) => {
            const included = selectedShapeIds.has(item.shapeId);
            const resolution = conflictResolutions[item.shapeId];
            const isFocused = focusedShapeId === item.shapeId;
            const label = extractShapeLabel(item.draftShape ?? item.mainShape ?? item.baseShape);

            const kindPillClass =
              item.kind === 'added'
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : item.kind === 'deleted'
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : item.kind === 'conflict'
                    ? 'bg-rose-500/20 text-rose-800 dark:text-rose-200'
                    : 'bg-amber-500/15 text-amber-800 dark:text-amber-300';

            const kindLabel =
              item.kind === 'added'
                ? t.draftDiffKindAdded
                : item.kind === 'deleted'
                  ? t.draftDiffKindDeleted
                  : item.kind === 'conflict'
                    ? t.draftDiffKindConflict
                    : t.draftDiffKindModified;

            return (
              <div
                key={item.shapeId}
                data-slot="draft-checklist-item"
                data-shape-id={item.shapeId}
                data-diff-kind={item.kind}
                className={cn(
                  'grid gap-2 rounded-xl border p-2.5 transition-colors',
                  isFocused
                    ? 'border-[color:var(--theme)] bg-[rgba(var(--theme-rgb),0.08)]'
                    : item.kind === 'conflict' && included && !resolution
                      ? 'border-rose-500/45 bg-rose-500/[0.06]'
                      : 'border-[color:var(--line)] bg-white/80 hover:bg-white dark:bg-slate-900/75 dark:hover:bg-slate-900',
                  !included && 'opacity-55',
                )}
              >
                <div className="flex items-start gap-2">
                  {mode === 'draft' ? (
                    <input
                      type="checkbox"
                      aria-label={label}
                      checked={included}
                      disabled={!canReview || busy}
                      onChange={() => onToggleShapeIncluded(item.shapeId)}
                      className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[color:var(--theme)]"
                    />
                  ) : null}

                  <button
                    type="button"
                    className="grid min-w-0 flex-1 cursor-pointer gap-0.5 text-left"
                    onClick={() => onFocusShape(item)}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                        {label}
                      </span>
                      <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-extrabold', kindPillClass)}>
                        {kindLabel}
                      </span>
                    </div>
                    <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {!included
                        ? t.draftDiffExcludedHint
                        : item.kind === 'conflict' && item.conflictingFields.length > 0
                          ? item.conflictingFields.join(', ')
                          : item.changedFields.slice(0, 4).join(', ') || item.shapeId}
                    </span>
                  </button>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    title={t.draftFocusShape}
                    aria-label={t.draftFocusShape}
                    onClick={() => onFocusShape(item)}
                  >
                    <Crosshair size={12} />
                  </Button>
                </div>

                {/* Inline 2-way conflict resolution controls */}
                {mode === 'draft' && item.kind === 'conflict' && included ? (
                  <div
                    data-slot="conflict-resolution-controls"
                    className="grid gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/[0.06] p-2"
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                      <span className="inline-flex items-center gap-1">
                        <AlertTriangle size={11} />
                        {resolution === 'keep_main'
                          ? t.draftConflictResolvedMain
                          : resolution === 'accept_draft'
                            ? t.draftConflictResolvedDraft
                            : t.draftDiffKindConflict}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Button
                        type="button"
                        size="xs"
                        variant={resolution === 'keep_main' ? 'default' : 'outline'}
                        disabled={!canReview || busy}
                        aria-pressed={resolution === 'keep_main'}
                        onClick={() => onResolveConflict(item.shapeId, 'keep_main')}
                        className="h-7 text-[11px] font-bold"
                      >
                        {resolution === 'keep_main' ? <Check size={11} /> : null}
                        {t.draftConflictKeepMain}
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant={resolution === 'accept_draft' ? 'default' : 'outline'}
                        disabled={!canReview || busy}
                        aria-pressed={resolution === 'accept_draft'}
                        onClick={() => onResolveConflict(item.shapeId, 'accept_draft')}
                        className="h-7 text-[11px] font-bold"
                      >
                        {resolution === 'accept_draft' ? <Check size={11} /> : null}
                        {t.draftConflictAcceptDraft}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}

          {/* Article diffs section (AC-14) */}
          {articleDiffs.length > 0 ? (
            <div className="space-y-1.5 pt-2">
              <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t.draftStatArticles(articleDiffs.length)}
              </div>
              {articleDiffs.map((entry) => {
                const accepted = selectedArticleIds.has(entry.articleId);
                return (
                  <div
                    key={entry.articleId}
                    data-slot="draft-article-diff-item"
                    className={cn(
                      'flex items-center justify-between gap-2 rounded-xl border border-[color:var(--line)] bg-white/85 p-2.5 dark:bg-slate-900/80',
                      !accepted && 'opacity-55',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      {onToggleArticleIncluded ? (
                        <input
                          type="checkbox"
                          aria-label={entry.title}
                          checked={accepted}
                          disabled={!canReview || busy}
                          onChange={() => onToggleArticleIncluded(entry.articleId)}
                          className="size-4 shrink-0 cursor-pointer accent-[color:var(--theme)]"
                        />
                      ) : null}
                      <FileDiff size={14} className="shrink-0 text-[color:var(--theme)]" />
                      <span className="truncate text-xs font-bold text-slate-900 dark:text-slate-100">
                        {entry.title || t.untitledArticle}
                      </span>
                    </div>
                    {onOpenArticleDiff ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => onOpenArticleDiff(entry)}
                      >
                        {t.draftOpenArticleDiff}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* Previous review note if draft was in changes_requested */}
          {mode === 'draft' && activeDraft?.reviewNote ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-900 dark:text-amber-200">
              <div className="mb-1 flex items-center gap-1 font-bold">
                <MessageSquareWarning size={12} />
                {t.draftStatusChangesRequested}
              </div>
              <p className="m-0 whitespace-pre-wrap text-[11px]">{activeDraft.reviewNote}</p>
            </div>
          ) : null}
        </div>

        {/* Inline Request Changes note composer */}
        {mode === 'draft' && requestChangesOpen ? (
          <div
            data-slot="draft-request-changes-form"
            className="grid gap-2 border-t border-[color:var(--line)] bg-white/90 p-3 dark:bg-slate-950/85"
          >
            <Textarea
              ref={reviewNoteRef}
              rows={2}
              value={reviewNote}
              disabled={busy}
              placeholder={t.draftRequestChangesPlaceholder}
              onChange={(event) => setReviewNote(event.target.value)}
              className="text-xs"
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={busy}
                onClick={() => setRequestChangesOpen(false)}
              >
                {t.cancel}
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={busy}
                onClick={() => void onRequestChanges?.(reviewNote.trim())}
              >
                {t.draftRequestChangesSubmit}
              </Button>
            </div>
          </div>
        ) : null}
      </aside>

      {/* Bottom floating review action bar */}
      <div
        data-slot="draft-review-action-bar"
        className="pointer-events-auto fixed bottom-4 left-1/2 z-[110] flex max-w-[calc(100vw-32px)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl glass-strong border border-[color:var(--line-strong)] px-3.5 py-2.5 shadow-[0_8px_32px_rgba(15,23,42,0.10)]"
      >
        {mode === 'version' ? (
          <>
            {canReview && onRestoreVersion ? (
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => void onRestoreVersion()}
              >
                <RotateCcw size={14} />
                {t.restoreVersion}
              </Button>
            ) : null}
            <Button type="button" variant="outline" size="sm" onClick={onExit}>
              <X size={14} />
              {t.draftReviewModeExit}
            </Button>
          </>
        ) : (
          <>
            {unresolvedConflicts > 0 ? (
              <span
                data-slot="unresolved-conflicts-notice"
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-500/12 px-2.5 py-1 text-xs font-bold text-rose-700 dark:text-rose-300"
              >
                <AlertTriangle size={13} />
                {t.draftConflictUnresolvedNotice(unresolvedConflicts)}
              </span>
            ) : null}

            {canReview ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  data-slot="draft-merge-button"
                  disabled={mergeDisabled}
                  onClick={() => void onMerge()}
                >
                  <GitMerge size={14} />
                  {busy
                    ? t.draftMerging
                    : allShapesSelected && selectedArticleCount === articleDiffs.length
                      ? t.draftMergeAll
                      : t.draftMergeSelected}
                </Button>

                {onRequestChanges ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-slot="draft-request-changes-button"
                    disabled={busy}
                    onClick={() => setRequestChangesOpen((prev) => !prev)}
                  >
                    <MessageSquareWarning size={14} />
                    {t.draftRequestChanges}
                  </Button>
                ) : null}

                {onDiscard ? (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    data-slot="draft-discard-button"
                    disabled={busy}
                    onClick={() => void onDiscard()}
                  >
                    <Trash2 size={14} />
                    {t.draftDiscard}
                  </Button>
                ) : null}
              </>
            ) : (
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {t.draftReadOnlyNotice}
              </span>
            )}
          </>
        )}
      </div>
    </>
  );
}

export { DraftActorBadge };
