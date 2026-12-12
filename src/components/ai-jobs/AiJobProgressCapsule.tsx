import { useState, type CSSProperties } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSearch,
  Loader2,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Undo2,
  X,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';

export type CapsuleTaskType =
  | 'board-ai-generate'
  | 'board-ai-cluster'
  | 'board-ai-synthesize-article'
  | 'article-selection-to-diagram'
  | 'article-generate-document'
  | 'asset-generate-image';

export type CapsuleJobStatus =
  | 'queued'
  | 'running'
  | 'waiting_review'
  | 'completed'
  | 'failed'
  | 'refunded'
  | 'canceled';

export type CapsuleJobItem = {
  jobId: string;
  taskType: CapsuleTaskType;
  status: CapsuleJobStatus;
  currentStep: number;
  totalSteps: number;
  stepCode?: string;
  stepLabel?: string;
  streamPreviewText?: string;
  revisionCount?: number;
  maxRevisions?: number;
  draftId?: string | null;
  boardId?: string | null;
  boardOwnerId?: string | null;
  committedMode?: 'draft' | 'direct' | 'new_board' | 'article' | 'asset' | null;
  errorMessage?: string | null;
  actorName?: string | null;
  canCancel?: boolean;
};

export type AiJobProgressCapsuleProps = {
  jobs: CapsuleJobItem[];
  t: Messages;
  selectedJobId?: string | null;
  onSelectJob?: (jobId: string) => void;
  minimized?: boolean;
  defaultMinimized?: boolean;
  onMinimizedChange?: (minimized: boolean) => void;
  rightOffsetPx?: number;
  splitPaneOpen?: boolean;
  /** On >=1024px, anchor with `position: absolute; right: 16px; bottom: 16px` inside the canvas stage container. */
  containerAnchored?: boolean;
  /** On <1024px, height clearance of the active bottom bar/sheet so the 44px bar sits cleanly 8px above it. */
  compactBottomClearancePx?: number;
  /** On <1024px, hide compact bar when a Half/Full sheet or KeyboardAccessory covers the bottom region. */
  hiddenOnCompact?: boolean;
  /** Controlled/default state for the <1024px 60dvh Detail Bottom Sheet. */
  defaultDetailSheetOpen?: boolean;
  onCancelJob?: (jobId: string) => void | Promise<void>;
  onFollowUpInstruction?: (job: CapsuleJobItem, instruction: string) => void | Promise<void>;
  onReviewDraft?: (job: CapsuleJobItem) => void;
  onOpenResult?: (job: CapsuleJobItem) => void;
  onUndoDirectResult?: (job: CapsuleJobItem) => void;
  onRetryJob?: (job: CapsuleJobItem) => void;
  onDismissJob?: (jobId: string) => void;
  cancelingJobIds?: ReadonlySet<string> | readonly string[];
  className?: string;
};

export function computeCompactAiBarBottom(compactBottomClearancePx: number): string {
  const safeClearance = Math.max(0, Math.round(compactBottomClearancePx));
  return `calc(${safeClearance}px + var(--safe-bottom, 0px) + var(--ai-bar-offset, 8px))`;
}

export function resolveCapsuleTaskTitle(taskType: CapsuleTaskType, t: Messages): string {
  switch (taskType) {
    case 'board-ai-generate':
      return t.aiJobTaskBoardGenerate;
    case 'board-ai-cluster':
      return t.aiJobTaskBoardCluster;
    case 'board-ai-synthesize-article':
      return t.aiJobTaskBoardSynthesizeArticle;
    case 'article-selection-to-diagram':
      return t.aiJobTaskSelectionToDiagram;
    case 'article-generate-document':
      return t.aiJobTaskGenerateDocument;
    case 'asset-generate-image':
      return t.aiJobTaskGenerateImage;
  }
}

export function resolveCapsuleStepLabel(job: CapsuleJobItem, t: Messages): string {
  const explicitLabel = job.stepLabel?.trim();
  if (explicitLabel) {
    return explicitLabel;
  }

  switch (job.stepCode) {
    case 'queued':
      return t.aiJobStepQueued;
    case 'loading_context':
      return t.aiJobStepLoadingContext;
    case 'generating_llm':
      return t.aiJobStepGeneratingLlm;
    case 'building_shapes':
      return t.aiJobStepBuildingShapes;
    case 'checking_layout':
      return t.aiJobStepCheckingLayout;
    case 'fixing_layout':
      return t.aiJobStepFixingLayout;
    case 'uploading_asset':
      return t.aiJobStepUploadingAsset;
    case 'committing':
      return t.aiJobStepCommitting;
    case 'waiting_review':
      return t.aiJobStepWaitingReview;
    case 'revising':
      return t.aiJobStepRevising;
    case 'completed':
      return t.aiJobStepCompleted;
    case 'failed':
      return t.aiJobStepFailed;
    case 'canceled':
      return t.aiJobStepCanceled;
    default:
      break;
  }

  switch (job.status) {
    case 'queued':
      return t.aiJobStepQueued;
    case 'running':
      return t.aiJobStepGeneratingLlm;
    case 'waiting_review':
      return t.aiJobStepWaitingReview;
    case 'completed':
      return t.aiJobStepCompleted;
    case 'refunded':
      return t.aiJobRefundedNotice;
    case 'failed':
      return t.aiJobStepFailed;
    case 'canceled':
      return t.aiJobStepCanceled;
  }
}

export function computeCapsuleProgressPercent(job: CapsuleJobItem): number {
  if (job.status === 'completed' || job.status === 'waiting_review') {
    return 100;
  }
  if (job.status === 'queued') {
    return 8;
  }
  const safeTotal = job.totalSteps > 0 ? job.totalSteps : 0;
  const safeCurrent = Math.max(0, job.currentStep);
  if (job.status === 'running') {
    if (safeTotal <= 0) return 50;
    const raw = Math.round((safeCurrent / safeTotal) * 100);
    return Math.max(12, Math.min(95, raw));
  }
  if (safeTotal <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((safeCurrent / safeTotal) * 100)));
}

function isJobActive(status: CapsuleJobStatus): boolean {
  return status === 'queued' || status === 'running';
}

function isJobCanceling(
  jobId: string,
  cancelingJobIds?: ReadonlySet<string> | readonly string[],
): boolean {
  if (!cancelingJobIds) return false;
  if (cancelingJobIds instanceof Set) return cancelingJobIds.has(jobId);
  return (cancelingJobIds as readonly string[]).includes(jobId);
}

function resolveStatusDotClass(status: CapsuleJobStatus): string {
  switch (status) {
    case 'queued':
    case 'running':
      return 'bg-[color:var(--theme)]';
    case 'waiting_review':
    case 'completed':
      return 'bg-emerald-600 dark:bg-emerald-400';
    case 'failed':
    case 'refunded':
      return 'bg-rose-600 dark:bg-rose-400';
    case 'canceled':
      return 'bg-slate-400 dark:bg-slate-500';
  }
}

function resolveStatusBadgeClass(status: CapsuleJobStatus): string {
  switch (status) {
    case 'queued':
    case 'running':
      return 'bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]';
    case 'waiting_review':
    case 'completed':
      return 'bg-emerald-500/12 text-emerald-800 dark:bg-emerald-500/18 dark:text-emerald-200';
    case 'failed':
    case 'refunded':
      return 'bg-rose-500/12 text-rose-800 dark:bg-rose-500/18 dark:text-rose-200';
    case 'canceled':
      return 'bg-slate-500/12 text-slate-700 dark:bg-slate-400/15 dark:text-slate-300';
  }
}

function resolveStatusBarClass(status: CapsuleJobStatus): string {
  switch (status) {
    case 'queued':
    case 'running':
      return 'bg-[color:var(--theme)]';
    case 'waiting_review':
    case 'completed':
      return 'bg-emerald-600 dark:bg-emerald-400';
    case 'failed':
    case 'refunded':
      return 'bg-rose-500 dark:bg-rose-400';
    case 'canceled':
      return 'bg-slate-400 dark:bg-slate-500';
  }
}

function resolveAnchorStyle(
  rightOffsetPx?: number,
  splitPaneOpen?: boolean,
  containerAnchored?: boolean,
): CSSProperties | undefined {
  if (containerAnchored) {
    return undefined;
  }
  if (typeof rightOffsetPx === 'number' && Number.isFinite(rightOffsetPx) && rightOffsetPx >= 0) {
    return { right: `${Math.round(rightOffsetPx)}px` };
  }
  if (splitPaneOpen) {
    return { right: 'calc(var(--split-pane-w, 480px) + 16px)' };
  }
  return undefined;
}

function pickInitialJob(jobs: CapsuleJobItem[]): CapsuleJobItem {
  return (
    jobs.find((job) => job.status === 'running') ??
    jobs.find((job) => job.status === 'waiting_review') ??
    jobs.find((job) => job.status === 'queued') ??
    jobs[0]
  );
}

export function AiJobProgressCapsule({
  jobs,
  t,
  selectedJobId,
  onSelectJob,
  minimized,
  defaultMinimized = false,
  onMinimizedChange,
  rightOffsetPx,
  splitPaneOpen = false,
  containerAnchored = false,
  compactBottomClearancePx = 64,
  hiddenOnCompact = false,
  defaultDetailSheetOpen = false,
  onCancelJob,
  onFollowUpInstruction,
  onReviewDraft,
  onOpenResult,
  onUndoDirectResult,
  onRetryJob,
  onDismissJob,
  cancelingJobIds,
  className,
}: AiJobProgressCapsuleProps) {
  const viewport = useWorkspaceViewport();
  const [internalMinimized, setInternalMinimized] = useState(defaultMinimized);
  const [internalSelectedJobId, setInternalSelectedJobId] = useState<string | null>(null);
  const [streamExpanded, setStreamExpanded] = useState(true);
  const [detailSheetOpen, setDetailSheetOpen] = useState(defaultDetailSheetOpen);
  const [followUpText, setFollowUpText] = useState('');
  const [sendingFollowUp, setSendingFollowUp] = useState(false);

  if (jobs.length === 0) {
    return null;
  }

  const isMinimized = minimized !== undefined ? minimized : internalMinimized;
  const setMinimized = (next: boolean) => {
    if (minimized === undefined) {
      setInternalMinimized(next);
    }
    onMinimizedChange?.(next);
  };

  const activeJob =
    (selectedJobId ? jobs.find((job) => job.jobId === selectedJobId) : undefined) ??
    (internalSelectedJobId ? jobs.find((job) => job.jobId === internalSelectedJobId) : undefined) ??
    pickInitialJob(jobs);

  const handleSelectJob = (jobId: string) => {
    if (selectedJobId === undefined) {
      setInternalSelectedJobId(jobId);
    }
    onSelectJob?.(jobId);
  };

  const anchorStyle = resolveAnchorStyle(rightOffsetPx, splitPaneOpen, containerAnchored);
  const taskTitle = resolveCapsuleTaskTitle(activeJob.taskType, t);
  const stepLabel = resolveCapsuleStepLabel(activeJob, t);
  const progressPercent = computeCapsuleProgressPercent(activeJob);
  const active = isJobActive(activeJob.status);
  const showStepCounter = activeJob.totalSteps > 0;
  const clampedStep = showStepCounter
    ? Math.max(0, Math.min(activeJob.currentStep, activeJob.totalSteps))
    : 0;
  const stepBadgeText = showStepCounter ? `${clampedStep}/${activeJob.totalSteps}` : null;
  const revisionCount = activeJob.revisionCount ?? 0;
  const hasStreamPreview = Boolean(activeJob.streamPreviewText?.trim());
  const canceling = isJobCanceling(activeJob.jobId, cancelingJobIds);
  const canDismiss = !active && Boolean(onDismissJob);

  const handleFollowUpSubmit = async () => {
    const trimmed = followUpText.trim();
    if (!trimmed || !onFollowUpInstruction || sendingFollowUp) return;
    setSendingFollowUp(true);
    try {
      await onFollowUpInstruction(activeJob, trimmed);
      setFollowUpText('');
    } finally {
      setSendingFollowUp(false);
    }
  };

  // ── <1024px (Phone & Pad Portrait): Full-Width 44px Compact Glass Bar + 60dvh Detail Bottom Sheet ──
  if (viewport.isCompactWorkspace) {
    if (hiddenOnCompact && !detailSheetOpen) {
      return null;
    }

    const compactStepSummary = showStepCounter
      ? `${stepLabel} · ${t.aiJobStepCounter(clampedStep, activeJob.totalSteps)}`
      : stepLabel;

    return (
      <>
        {!hiddenOnCompact ? (
          <div
            role="status"
            aria-live="polite"
            aria-label={t.aiJobCapsuleAriaLabel}
            data-testid="ai-job-progress-capsule"
            data-slot="ai-job-progress-capsule"
            data-compact-bar="true"
            data-status={activeJob.status}
            style={{
              bottom: computeCompactAiBarBottom(compactBottomClearancePx),
            }}
            onClick={() => setDetailSheetOpen(true)}
            className={cn(
              'glass-strong pointer-events-auto fixed inset-x-3 z-[60] flex h-11 cursor-pointer items-center justify-between gap-2 rounded-[12px] border border-[color:var(--line-strong)] pl-3 pr-0.5 text-[color:var(--ink)] shadow-[0_8px_28px_rgba(15,23,42,0.08)] transition-[transform,opacity] duration-200 motion-reduce:transition-none',
              className,
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="relative inline-flex size-2 shrink-0 items-center justify-center">
                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute inline-flex size-3 animate-ping rounded-full bg-[color:var(--theme)] opacity-50 motion-reduce:hidden"
                  />
                ) : null}
                <span
                  aria-hidden="true"
                  className={cn(
                    'relative inline-flex size-2 rounded-full',
                    resolveStatusDotClass(activeJob.status),
                    active && 'animate-pulse motion-reduce:animate-none',
                  )}
                />
              </span>

              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight text-[color:var(--ink)]">
                {compactStepSummary}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <span
                data-testid="ai-job-compact-percent"
                className="text-xs font-bold tabular-nums text-[color:var(--muted-soft)]"
              >
                {progressPercent}%
              </span>

              <button
                type="button"
                data-testid="ai-job-compact-view-button"
                aria-label={t.aiJobViewDetail}
                onClick={(event) => {
                  event.stopPropagation();
                  setDetailSheetOpen(true);
                }}
                className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] px-2.5 text-xs font-bold text-[color:var(--theme)] transition-transform active:scale-95"
              >
                {t.aiJobViewDetail}
              </button>
            </div>
          </div>
        ) : null}

        {/* 60dvh AI Job Detail Bottom Sheet (z-110) */}
        <Sheet open={detailSheetOpen} onOpenChange={setDetailSheetOpen}>
          <SheetContent
            side="bottom"
            data-slot="ai-job-detail-sheet"
            className="z-[110] flex h-[60dvh] flex-col overflow-hidden rounded-t-[22px] border-t border-[color:var(--line-strong)] bg-[color:var(--surface)] px-4 pb-[max(16px,var(--safe-bottom))] pt-3"
            overlayClassName="z-[110]"
          >
            <div className="mx-auto mb-2 h-1 w-9 shrink-0 rounded-full bg-slate-300 dark:bg-slate-700" />
            <SheetHeader className="shrink-0 p-0 pb-3 text-left">
              <div className="flex items-center justify-between gap-2">
                <SheetTitle className="truncate text-[15px] font-extrabold text-[color:var(--ink)]">
                  {taskTitle}
                </SheetTitle>
                {stepBadgeText ? (
                  <span
                    data-testid="ai-job-step-badge"
                    className="shrink-0 rounded-full bg-[color:var(--theme-soft)] px-2.5 py-0.5 text-xs font-bold tabular-nums text-[color:var(--theme)]"
                  >
                    {stepBadgeText} · {progressPercent}%
                  </span>
                ) : null}
              </div>
            </SheetHeader>

            {/* Multi-job switcher tabs */}
            {jobs.length > 1 ? (
              <div className="no-scrollbar mb-3 flex shrink-0 items-center gap-1.5 overflow-x-auto pb-1">
                {jobs.map((job) => {
                  const selected = job.jobId === activeJob.jobId;
                  return (
                    <button
                      key={job.jobId}
                      type="button"
                      data-testid={`ai-job-tab-${job.jobId}`}
                      aria-pressed={selected}
                      onClick={() => handleSelectJob(job.jobId)}
                      className={cn(
                        'flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors',
                        selected
                          ? 'border-[rgba(var(--theme-rgb),0.32)] bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
                          : 'border-[color:var(--line)] bg-[color:var(--surface-subtle)] text-[color:var(--muted-soft)]',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn('size-2 shrink-0 rounded-full', resolveStatusDotClass(job.status))}
                      />
                      <span className="max-w-[140px] truncate">{resolveCapsuleTaskTitle(job.taskType, t)}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {/* Scrollable progress, step logs & status notices */}
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
              <div className="space-y-1.5">
                <div
                  role="progressbar"
                  aria-valuenow={progressPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={stepLabel}
                  className="h-2 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/12"
                >
                  <div
                    style={{ transform: `scaleX(${progressPercent / 100})` }}
                    className={cn(
                      'h-full w-full origin-left rounded-full transition-transform duration-300 motion-reduce:transition-none',
                      resolveStatusBarClass(activeJob.status),
                    )}
                  />
                </div>
                <p className="m-0 text-sm font-semibold text-[color:var(--ink)]">{stepLabel}</p>
              </div>

              {activeJob.status === 'refunded' ? (
                <div className="space-y-1.5 rounded-xl border border-teal-600/20 bg-teal-500/10 p-3">
                  <span
                    data-testid="ai-job-refunded-pill"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-teal-800 dark:text-teal-200"
                  >
                    <ShieldCheck size={14} />
                    {t.aiJobRefundedBadge}
                  </span>
                  {activeJob.errorMessage?.trim() ? (
                    <p className="m-0 text-xs text-rose-700 dark:text-rose-300">{activeJob.errorMessage.trim()}</p>
                  ) : null}
                </div>
              ) : null}

              {activeJob.status === 'failed' ? (
                <p className="m-0 rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {activeJob.errorMessage?.trim() || t.aiJobFailedNotice}
                </p>
              ) : null}

              {hasStreamPreview ? (
                <div
                  data-testid="ai-job-stream-preview"
                  className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-subtle)] p-3 text-xs leading-relaxed whitespace-pre-wrap break-words text-[color:var(--ink)]"
                >
                  {activeJob.streamPreviewText}
                </div>
              ) : null}
            </div>

            {/* Follow-up instruction input (>=16px font-size to prevent iOS auto-zoom) */}
            <div className="mt-3 flex shrink-0 flex-col gap-2 border-t border-[color:var(--line)] pt-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  data-slot="ai-job-followup-input"
                  value={followUpText}
                  onChange={(event) => setFollowUpText(event.target.value)}
                  placeholder={t.aiJobFollowUpPlaceholder}
                  disabled={!onFollowUpInstruction || sendingFollowUp}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void handleFollowUpSubmit();
                    }
                  }}
                  className="h-11 min-w-0 flex-1 rounded-[10px] border border-[color:var(--line-strong)] bg-[color:var(--surface)] px-3 text-base text-[color:var(--ink)] outline-none focus:border-[color:var(--theme)] disabled:opacity-55"
                />
                <button
                  type="button"
                  data-slot="ai-job-followup-submit"
                  aria-label={t.aiJobFollowUpSubmit}
                  disabled={!onFollowUpInstruction || !followUpText.trim() || sendingFollowUp}
                  onClick={() => void handleFollowUpSubmit()}
                  className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-[color:var(--theme)] text-white transition-transform active:scale-95 disabled:opacity-40"
                >
                  <Send size={16} />
                </button>
              </div>

              {/* Primary / secondary action buttons (>=44px hit height) */}
              <div className="flex items-center gap-2">
                {active && activeJob.canCancel !== false && onCancelJob ? (
                  <Button
                    type="button"
                    variant="outline"
                    data-testid="ai-job-cancel-button"
                    disabled={canceling}
                    onClick={() => void onCancelJob(activeJob.jobId)}
                    className="min-h-11 flex-1 rounded-[10px] text-rose-600 hover:text-rose-700"
                  >
                    {canceling ? (
                      <>
                        <Loader2 size={14} className="animate-spin motion-reduce:animate-none" />
                        {t.aiJobCanceling}
                      </>
                    ) : (
                      t.aiJobCancel
                    )}
                  </Button>
                ) : null}

                {activeJob.status === 'waiting_review' ? (
                  <Button
                    type="button"
                    variant="default"
                    data-testid="ai-job-review-draft-button"
                    onClick={() => {
                      setDetailSheetOpen(false);
                      onReviewDraft?.(activeJob);
                    }}
                    className="min-h-11 flex-1 rounded-[10px]"
                  >
                    <FileSearch size={15} />
                    {t.aiJobReviewDraft}
                  </Button>
                ) : null}

                {activeJob.status === 'completed' ? (
                  <>
                    {activeJob.committedMode === 'direct' && onUndoDirectResult ? (
                      <Button
                        type="button"
                        variant="secondary"
                        data-testid="ai-job-undo-button"
                        onClick={() => {
                          setDetailSheetOpen(false);
                          onUndoDirectResult(activeJob);
                        }}
                        className="min-h-11 rounded-[10px]"
                      >
                        <Undo2 size={15} />
                        {t.aiJobUndoDirect}
                      </Button>
                    ) : null}
                    {onOpenResult ? (
                      <Button
                        type="button"
                        variant="default"
                        data-testid="ai-job-open-result-button"
                        onClick={() => {
                          setDetailSheetOpen(false);
                          onOpenResult(activeJob);
                        }}
                        className="min-h-11 flex-1 rounded-[10px]"
                      >
                        <ExternalLink size={15} />
                        {t.aiJobViewResult}
                      </Button>
                    ) : null}
                  </>
                ) : null}

                {(activeJob.status === 'refunded' ||
                  activeJob.status === 'failed' ||
                  activeJob.status === 'canceled') &&
                onRetryJob ? (
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="ai-job-retry-button"
                    onClick={() => {
                      setDetailSheetOpen(false);
                      onRetryJob(activeJob);
                    }}
                    className="min-h-11 flex-1 rounded-[10px]"
                  >
                    <RotateCcw size={15} />
                    {t.aiJobRetry}
                  </Button>
                ) : null}

                {canDismiss ? (
                  <Button
                    type="button"
                    variant="ghost"
                    data-testid="ai-job-dismiss-button"
                    aria-label={t.aiJobDismiss}
                    onClick={() => {
                      setDetailSheetOpen(false);
                      onDismissJob?.(activeJob.jobId);
                    }}
                    className="min-h-11 min-w-11 rounded-[10px]"
                  >
                    <X size={16} />
                  </Button>
                ) : null}
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  // ── >=1024px (Pad Landscape & Desktop): Canvas-Container Relative or Fixed Floating Capsule ──
  const positionClass = containerAnchored
    ? 'absolute bottom-4 right-4 z-[60]'
    : 'fixed bottom-4 right-4 z-[60]';

  const statusIcon = (() => {
    if (active) {
      return (
        <span className="relative inline-flex size-2.5 items-center justify-center">
          <span
            aria-hidden="true"
            className="absolute inline-flex size-full animate-ping rounded-full bg-[color:var(--theme)] opacity-55 motion-reduce:hidden"
          />
          <span
            aria-hidden="true"
            className="relative inline-flex size-2 rounded-full bg-[color:var(--theme)] animate-pulse motion-reduce:animate-none"
          />
        </span>
      );
    }
    if (activeJob.status === 'waiting_review') {
      return <FileSearch size={14} className="shrink-0" />;
    }
    if (activeJob.status === 'completed') {
      return <CheckCircle2 size={14} className="shrink-0" />;
    }
    if (activeJob.status === 'canceled') {
      return <XCircle size={14} className="shrink-0" />;
    }
    return <AlertCircle size={14} className="shrink-0" />;
  })();

  if (isMinimized) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-label={t.aiJobCapsuleAriaLabel}
        data-testid="ai-job-progress-capsule"
        data-slot="ai-job-progress-capsule"
        data-container-anchored={containerAnchored ? 'true' : 'false'}
        data-status={activeJob.status}
        data-minimized="true"
        style={anchorStyle}
        className={cn(
          'glass-strong pointer-events-auto flex max-w-[min(320px,calc(100%-32px))] items-center gap-2 rounded-full border border-[color:var(--line-strong)] py-1.5 pl-2.5 pr-2 text-slate-900 shadow-[0_8px_32px_rgba(15,23,42,0.08)] transition-[transform,opacity] duration-200 dark:text-slate-100 motion-reduce:transition-none',
          positionClass,
          className,
        )}
      >
        <span
          className={cn(
            'inline-flex size-6 shrink-0 items-center justify-center rounded-full',
            resolveStatusBadgeClass(activeJob.status),
          )}
        >
          {statusIcon}
        </span>

        <span className="min-w-0 truncate text-xs font-extrabold">{taskTitle}</span>

        {stepBadgeText ? (
          <span
            data-testid="ai-job-step-badge"
            className="shrink-0 rounded-full bg-[rgba(var(--theme-rgb),0.10)] px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-[color:var(--theme)]"
          >
            {stepBadgeText}
          </span>
        ) : null}

        {jobs.length > 1 ? (
          <span
            data-testid="ai-job-multi-badge"
            className="shrink-0 rounded-full border border-[color:var(--line)] bg-slate-500/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 dark:border-white/15 dark:text-slate-200"
          >
            {t.aiJobQueueCount(jobs.length)}
          </span>
        ) : null}

        <button
          type="button"
          data-testid="ai-job-capsule-toggle"
          aria-expanded="false"
          aria-label={t.aiJobExpand}
          onClick={() => setMinimized(false)}
          className={cn(
            'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-[rgba(var(--theme-rgb),0.08)] hover:text-slate-950 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] dark:text-slate-300 dark:hover:text-white',
            viewport.isTouch ? 'size-11' : 'size-6',
          )}
        >
          <ChevronUp size={14} />
        </button>
      </div>
    );
  }

  return (
    <section
      role="status"
      aria-live="polite"
      aria-label={t.aiJobCapsuleAriaLabel}
      data-testid="ai-job-progress-capsule"
      data-slot="ai-job-progress-capsule"
      data-container-anchored={containerAnchored ? 'true' : 'false'}
      data-status={activeJob.status}
      data-minimized="false"
      style={anchorStyle}
      className={cn(
        'glass-strong pointer-events-auto flex w-[min(340px,calc(100%-32px))] flex-col gap-2.5 rounded-2xl border border-[color:var(--line-strong)] p-3.5 text-slate-900 shadow-[0_8px_32px_rgba(15,23,42,0.08)] transition-[transform,opacity] duration-200 dark:text-slate-100 motion-reduce:transition-none',
        positionClass,
        className,
      )}
    >
      {/* Multi-job switcher strip when >= 2 jobs exist */}
      {jobs.length > 1 ? (
        <div
          data-slot="ai-job-switcher"
          className="flex items-center justify-between gap-2 border-b border-[color:var(--line)] pb-2 dark:border-white/10"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            {jobs.map((job) => {
              const selected = job.jobId === activeJob.jobId;
              return (
                <button
                  key={job.jobId}
                  type="button"
                  data-testid={`ai-job-tab-${job.jobId}`}
                  aria-pressed={selected}
                  onClick={() => handleSelectJob(job.jobId)}
                  className={cn(
                    'inline-flex max-w-[140px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-bold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)]',
                    selected
                      ? 'border-[rgba(var(--theme-rgb),0.32)] bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]'
                      : 'border-[color:var(--line)] bg-transparent text-slate-600 hover:bg-[rgba(var(--theme-rgb),0.06)] hover:text-slate-900 dark:border-white/12 dark:text-slate-300 dark:hover:text-white',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 shrink-0 rounded-full', resolveStatusDotClass(job.status))}
                  />
                  <span className="truncate">{resolveCapsuleTaskTitle(job.taskType, t)}</span>
                </button>
              );
            })}
          </div>
          <span
            data-testid="ai-job-multi-badge"
            className="shrink-0 rounded-full bg-slate-500/10 px-2 py-0.5 text-[10px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300"
          >
            {t.aiJobQueueCount(jobs.length)}
          </span>
        </div>
      ) : null}

      {/* Header row */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <span
            className={cn(
              'mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg',
              resolveStatusBadgeClass(activeJob.status),
            )}
          >
            {statusIcon}
          </span>

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate text-sm font-extrabold leading-tight text-slate-950 dark:text-slate-50">
                {taskTitle}
              </span>
              {revisionCount > 0 ? (
                <span
                  data-testid="ai-job-revision-badge"
                  className="inline-flex shrink-0 items-center rounded-full border border-[rgba(var(--theme-rgb),0.24)] bg-[rgba(var(--theme-rgb),0.10)] px-1.5 py-0.5 text-[10px] font-bold leading-none text-[color:var(--theme)]"
                >
                  {t.aiJobRevisionBadge(revisionCount, activeJob.maxRevisions)}
                </span>
              ) : null}
            </div>

            {activeJob.actorName?.trim() ? (
              <span className="truncate text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                {t.aiJobActorPrefix(activeJob.actorName.trim())}
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {stepBadgeText ? (
            <span
              data-testid="ai-job-step-badge"
              className="rounded-full bg-[rgba(var(--theme-rgb),0.10)] px-2 py-0.5 text-[11px] font-bold tabular-nums text-[color:var(--theme)]"
            >
              {stepBadgeText}
            </span>
          ) : null}

          <button
            type="button"
            data-testid="ai-job-capsule-toggle"
            aria-expanded="true"
            aria-label={t.aiJobMinimize}
            onClick={() => setMinimized(true)}
            className={cn(
              'inline-flex cursor-pointer items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-[rgba(var(--theme-rgb),0.08)] hover:text-slate-950 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] dark:text-slate-300 dark:hover:text-white',
              viewport.isTouch ? 'size-11' : 'size-6',
            )}
          >
            <ChevronDown size={14} />
          </button>

          {canDismiss ? (
            <button
              type="button"
              data-testid="ai-job-dismiss-button"
              aria-label={t.aiJobDismiss}
              onClick={() => onDismissJob?.(activeJob.jobId)}
              className={cn(
                'inline-flex cursor-pointer items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-[rgba(var(--theme-rgb),0.08)] hover:text-slate-950 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] dark:text-slate-300 dark:hover:text-white',
                viewport.isTouch ? 'size-11' : 'size-6',
              )}
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
      </div>

      {/* Progress bar & localized step label */}
      <div className="flex flex-col gap-1.5">
        <div
          role="progressbar"
          aria-valuenow={progressPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={stepLabel}
          className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/12"
        >
          <div
            style={{ transform: `scaleX(${progressPercent / 100})` }}
            className={cn(
              'h-full w-full origin-left rounded-full transition-transform duration-300 motion-reduce:transition-none',
              resolveStatusBarClass(activeJob.status),
            )}
          />
        </div>

        <p className="m-0 text-xs font-semibold leading-snug text-slate-700 dark:text-slate-200">
          {stepLabel}
        </p>
      </div>

      {/* Refunded / Failed / Canceled details */}
      {activeJob.status === 'refunded' ? (
        <div className="flex flex-col gap-1.5">
          <span
            data-testid="ai-job-refunded-pill"
            className="inline-flex w-fit items-center gap-1.5 rounded-full border border-teal-600/25 bg-teal-500/10 px-2.5 py-0.5 text-[11px] font-bold text-teal-800 dark:border-teal-400/30 dark:bg-teal-500/15 dark:text-teal-200"
          >
            <ShieldCheck size={12} className="shrink-0" />
            {t.aiJobRefundedBadge}
          </span>
          {activeJob.errorMessage?.trim() ? (
            <p className="m-0 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
              {activeJob.errorMessage.trim()}
            </p>
          ) : null}
        </div>
      ) : null}

      {activeJob.status === 'failed' ? (
        <p className="m-0 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
          {activeJob.errorMessage?.trim() || t.aiJobFailedNotice}
        </p>
      ) : null}

      {activeJob.status === 'canceled' && activeJob.errorMessage?.trim() ? (
        <p className="m-0 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
          {activeJob.errorMessage.trim()}
        </p>
      ) : null}

      {/* Collapsible live stream preview */}
      {hasStreamPreview ? (
        <div className="flex flex-col gap-1">
          <button
            type="button"
            data-testid="ai-job-stream-toggle"
            aria-expanded={streamExpanded}
            onClick={() => setStreamExpanded((prev) => !prev)}
            className="inline-flex w-fit cursor-pointer items-center gap-1 text-[11px] font-bold text-slate-600 transition-colors hover:text-slate-950 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-[rgba(var(--theme-rgb),0.24)] dark:text-slate-300 dark:hover:text-white"
          >
            <Sparkles size={11} className="text-[color:var(--theme)]" />
            <span>{streamExpanded ? t.aiJobHideLiveOutput : t.aiJobShowLiveOutput}</span>
          </button>

          {streamExpanded ? (
            <div
              data-testid="ai-job-stream-preview"
              className="max-h-24 overflow-y-auto rounded-lg border border-[color:var(--line)] bg-slate-950/[0.03] px-2.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words text-slate-700 dark:border-white/12 dark:bg-white/[0.04] dark:text-slate-200"
            >
              {activeJob.streamPreviewText}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Action footer */}
      {active && activeJob.canCancel !== false && onCancelJob ? (
        <div className="flex items-center justify-end pt-0.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-testid="ai-job-cancel-button"
            disabled={canceling}
            onClick={() => void onCancelJob(activeJob.jobId)}
            className="text-slate-600 hover:text-rose-700 dark:text-slate-300 dark:hover:text-rose-300"
          >
            {canceling ? (
              <>
                <Loader2 size={12} className="animate-spin motion-reduce:animate-none" />
                {t.aiJobCanceling}
              </>
            ) : (
              t.aiJobCancel
            )}
          </Button>
        </div>
      ) : null}

      {activeJob.status === 'waiting_review' ? (
        <div className="flex items-center justify-end gap-2 pt-0.5">
          <Button
            type="button"
            variant="default"
            size="sm"
            data-testid="ai-job-review-draft-button"
            onClick={() => onReviewDraft?.(activeJob)}
            className="flex-1"
          >
            <FileSearch size={13} />
            {t.aiJobReviewDraft}
          </Button>
        </div>
      ) : null}

      {activeJob.status === 'completed' ? (
        <div className="flex items-center justify-end gap-2 pt-0.5">
          {activeJob.committedMode === 'direct' && onUndoDirectResult ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              data-testid="ai-job-undo-button"
              onClick={() => onUndoDirectResult(activeJob)}
              className="dark:text-slate-100"
            >
              <Undo2 size={13} />
              {t.aiJobUndoDirect}
            </Button>
          ) : null}
          {onOpenResult ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              data-testid="ai-job-open-result-button"
              onClick={() => onOpenResult(activeJob)}
              className="flex-1"
            >
              <ExternalLink size={13} />
              {t.aiJobViewResult}
            </Button>
          ) : null}
        </div>
      ) : null}

      {(activeJob.status === 'refunded' ||
        activeJob.status === 'failed' ||
        activeJob.status === 'canceled') &&
      onRetryJob ? (
        <div className="flex items-center justify-end gap-2 pt-0.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="ai-job-retry-button"
            onClick={() => onRetryJob(activeJob)}
            className="flex-1 dark:text-slate-100"
          >
            <RotateCcw size={13} />
            {t.aiJobRetry}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
