import {
  AlertTriangle,
  Check,
  ChevronRight,
  Crosshair,
  FileDiff,
  GitMerge,
  MessageSquareWarning,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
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

export type DraftDrawerSnap = 'peek' | 'half' | 'full';
export type DraftFilterKind = 'all' | 'canvas' | 'article';

export const DRAFT_SNAP_VELOCITY_THRESHOLD = 500;
export const DRAFT_SNAP_PEEK_HALF_RATIO = 0.22;
export const DRAFT_SNAP_HALF_FULL_RATIO = 0.68;

export function resolveNextDraftSnap(params: {
  currentSnap: DraftDrawerSnap;
  currentHeightPx: number;
  viewportHeightPx: number;
  velocityPxPerSec: number;
}): DraftDrawerSnap {
  const { currentSnap, currentHeightPx, viewportHeightPx, velocityPxPerSec } = params;

  if (velocityPxPerSec > DRAFT_SNAP_VELOCITY_THRESHOLD) {
    if (currentSnap === 'peek') return 'half';
    return 'full';
  }
  if (velocityPxPerSec < -DRAFT_SNAP_VELOCITY_THRESHOLD) {
    if (currentSnap === 'full') return 'half';
    return 'peek';
  }

  const ratio = currentHeightPx / Math.max(1, viewportHeightPx);
  if (ratio < DRAFT_SNAP_PEEK_HALF_RATIO) return 'peek';
  if (ratio < DRAFT_SNAP_HALF_FULL_RATIO) return 'half';
  return 'full';
}

export function resolveDraftSnapHeightPx(snap: DraftDrawerSnap, viewportHeightPx: number): number {
  if (snap === 'peek') return 68;
  if (snap === 'half') return Math.round(viewportHeightPx * 0.45);
  return Math.round(viewportHeightPx * 0.9);
}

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
  /** Optional controlled snap state for <1024px bottom sheet. */
  snap?: DraftDrawerSnap;
  defaultSnap?: DraftDrawerSnap;
  onSnapChange?: (snap: DraftDrawerSnap) => void;
  /** When true on pad-landscape (1024–1279px), auto-collapses left drawer into 44px vertical rail. */
  splitPaneOpen?: boolean;
  defaultCollapsedRail?: boolean;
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

type DiffCategoryKey =
  | 'text'
  | 'style'
  | 'typography'
  | 'size'
  | 'position'
  | 'lock'
  | 'properties';

const DIFF_CATEGORY_ORDER: readonly DiffCategoryKey[] = [
  'text',
  'style',
  'typography',
  'size',
  'position',
  'lock',
  'properties',
];

const DIFF_FIELD_TO_CATEGORY: Readonly<Record<string, DiffCategoryKey>> = {
  text: 'text',
  title: 'text',
  label: 'text',
  content: 'text',
  excerpt: 'text',
  fill: 'style',
  stroke: 'style',
  strokeWidth: 'style',
  strokeStyle: 'style',
  fillStyle: 'style',
  color: 'style',
  textColor: 'style',
  opacity: 'style',
  cornerRadius: 'style',
  dash: 'style',
  shadow: 'style',
  fontFamily: 'typography',
  fontSize: 'typography',
  fontWeight: 'typography',
  fontStyle: 'typography',
  align: 'typography',
  textAlign: 'typography',
  lineHeight: 'typography',
  width: 'size',
  height: 'size',
  radius: 'size',
  scaleX: 'size',
  scaleY: 'size',
  x: 'position',
  y: 'position',
  rotation: 'position',
  points: 'position',
  fromId: 'position',
  toId: 'position',
  startBindingId: 'position',
  endBindingId: 'position',
  startBindingPoint: 'position',
  endBindingPoint: 'position',
  startAnchor: 'position',
  endAnchor: 'position',
  connectorRouting: 'position',
  arrowStart: 'position',
  arrowEnd: 'position',
  locked: 'lock',
};

export function formatDiffItemSubtitle(
  item: Pick<ShapeDiffItem, 'kind' | 'changedFields' | 'conflictingFields'>,
  included: boolean,
  t: Messages,
): string {
  if (!included) return t.draftDiffExcludedHint;
  if (item.kind === 'deleted') return t.draftDiffSubtitleRemoved;
  if (item.kind === 'added') return t.draftDiffSubtitleAdded;

  const rawFields =
    item.kind === 'conflict' && item.conflictingFields.length > 0
      ? item.conflictingFields
      : item.changedFields;

  if (item.kind === 'conflict' && rawFields.length === 1 && rawFields[0] === 'deleted') {
    return t.draftDiffSubtitleRemoved;
  }

  const matched = new Set<DiffCategoryKey>();
  for (const field of rawFields) {
    if (!field || field === 'deleted' || field === 'added') continue;
    matched.add(DIFF_FIELD_TO_CATEGORY[field] ?? 'properties');
  }

  if (matched.size > 1 && matched.has('properties')) {
    matched.delete('properties');
  }

  const orderedKeys = DIFF_CATEGORY_ORDER.filter((key) => matched.has(key)).slice(0, 3);
  const categoryLabels: Record<DiffCategoryKey, string> = {
    text: t.draftDiffCategoryText,
    style: t.draftDiffCategoryStyle,
    typography: t.draftDiffCategoryTypography,
    size: t.draftDiffCategorySize,
    position: t.draftDiffCategoryPosition,
    lock: t.draftDiffCategoryLock,
    properties: t.draftDiffCategoryProperties,
  };
  const labels = (orderedKeys.length > 0 ? orderedKeys : (['properties'] as const)).map(
    (key) => categoryLabels[key],
  );

  let joined: string;
  if (labels.length === 1) {
    joined = labels[0];
  } else {
    const lastSep = labels.some((item) => item.includes(t.draftDiffListLastSeparator.trim()))
      ? t.draftDiffListSeparator
      : t.draftDiffListLastSeparator;
    joined = `${labels.slice(0, -1).join(t.draftDiffListSeparator)}${lastSep}${labels[labels.length - 1]}`;
  }

  const suffix =
    item.kind === 'conflict'
      ? t.draftDiffSubtitleConflictSuffix
      : t.draftDiffSubtitleChangedSuffix;
  const needsSpace = /^[A-Za-z0-9]/.test(suffix);
  return `${joined}${needsSpace ? ' ' : ''}${suffix}`;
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
  snap: controlledSnap,
  defaultSnap = 'peek',
  onSnapChange,
  splitPaneOpen = false,
  defaultCollapsedRail = false,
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
  const viewport = useWorkspaceViewport();
  const [internalSnap, setInternalSnap] = useState<DraftDrawerSnap>(defaultSnap);
  const [dragHeightPx, setDragHeightPx] = useState<number | null>(null);
  const [filterKind, setFilterKind] = useState<DraftFilterKind>('all');
  const [collapsedRail, setCollapsedRail] = useState<boolean>(
    defaultCollapsedRail || (viewport.isPadLandscape && splitPaneOpen),
  );
  const [requestChangesOpen, setRequestChangesOpen] = useState(false);
  const [reviewNote, setReviewNote] = useState('');
  const reviewNoteRef = useRef<HTMLTextAreaElement>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    startHeight: number;
    currentHeight: number;
    lastY: number;
    lastTime: number;
    velocityPxPerSec: number;
    moved: boolean;
  } | null>(null);

  const activeSnap = controlledSnap ?? internalSnap;
  const updateSnap = useCallback(
    (next: DraftDrawerSnap) => {
      if (controlledSnap === undefined) {
        setInternalSnap(next);
      }
      onSnapChange?.(next);
    },
    [controlledSnap, onSnapChange],
  );

  // Reset snap to Peek whenever entering review mode on <1024px
  useEffect(() => {
    if (open && viewport.isCompactWorkspace && controlledSnap === undefined) {
      setInternalSnap(defaultSnap);
      onSnapChange?.(defaultSnap);
    }
  }, [activeDraft?.draftId, controlledSnap, defaultSnap, onSnapChange, open, viewport.isCompactWorkspace]);

  // Pad Landscape smart mutual exclusion: auto-collapse left drawer to 44px narrow rail when right split pane opens
  useEffect(() => {
    if (viewport.isPadLandscape && splitPaneOpen) {
      setCollapsedRail(true);
    }
  }, [splitPaneOpen, viewport.isPadLandscape]);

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

  // ── <1024px (Phone & Pad Portrait): 3-Snap Gesture Bottom Sheet (Peek / Half / Full) ──
  if (viewport.isCompactWorkspace) {
    const vh = viewport.visualViewportHeight || viewport.height || 844;

    const handleDragPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest('button, input, select, textarea, label')) {
        return;
      }
      const startHeight = resolveDraftSnapHeightPx(activeSnap, vh);
      dragStateRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startHeight,
        currentHeight: startHeight,
        lastY: event.clientY,
        lastTime: performance.now(),
        velocityPxPerSec: 0,
        moved: false,
      };
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // Synthetic or detached pointerId on WebKit
      }
    };

    const handleDragPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
      const state = dragStateRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      const now = performance.now();
      const dtSec = Math.max(0.001, (now - state.lastTime) / 1000);
      const dyStep = state.lastY - event.clientY; // positive when dragging UP
      state.velocityPxPerSec = dyStep / dtSec;
      state.lastY = event.clientY;
      state.lastTime = now;

      const totalDeltaUp = state.startY - event.clientY;
      if (Math.abs(totalDeltaUp) > 6) {
        state.moved = true;
      }
      const minH = 68;
      const maxH = Math.round(vh * 0.9);
      const nextH = Math.max(minH, Math.min(maxH, state.startHeight + totalDeltaUp));
      state.currentHeight = nextH;
      setDragHeightPx(nextH);
    };

    const handleDragPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
      const state = dragStateRef.current;
      if (!state || state.pointerId !== event.pointerId) return;
      dragStateRef.current = null;
      try {
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      } catch {
        // Pointer was not captured
      }

      if (!state.moved) {
        setDragHeightPx(null);
        // Tap blank header toggles peek <-> half
        updateSnap(activeSnap === 'peek' ? 'half' : 'peek');
        return;
      }

      const finalHeight = state.currentHeight;
      setDragHeightPx(null);
      const nextSnap = resolveNextDraftSnap({
        currentSnap: activeSnap,
        currentHeightPx: finalHeight,
        viewportHeightPx: vh,
        velocityPxPerSec: state.velocityPxPerSec,
      });
      updateSnap(nextSnap);
    };

    const sheetHeightStyle =
      dragHeightPx !== null
        ? `${Math.round(dragHeightPx)}px`
        : activeSnap === 'peek'
          ? 'calc(var(--sheet-peek-h, 68px) + var(--safe-bottom, 0px))'
          : activeSnap === 'half'
            ? '45dvh'
            : '90dvh';

    const showCanvasItems = filterKind === 'all' || filterKind === 'canvas';
    const showArticleItems = filterKind === 'all' || filterKind === 'article';

    return (
      <section
        aria-label={mode === 'version' ? t.versionDiffPreviewTitle : t.draftReviewModeTitle}
        data-slot="draft-review-bottom-sheet"
        data-snap={activeSnap}
        style={{
          height: sheetHeightStyle,
          paddingBottom: 'var(--safe-bottom, 0px)',
        }}
        className={cn(
          'pointer-events-auto fixed inset-x-0 bottom-0 z-[110] flex flex-col overflow-hidden rounded-t-[22px] glass-strong border-t border-[color:var(--line-strong)] bg-[color:var(--surface)] shadow-[0_-8px_32px_rgba(15,23,42,0.10)]',
          dragHeightPx === null &&
            'transition-[height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
        )}
      >
        {/* Drag Handle & Single-Row Summary Header (68px) */}
        <div
          data-slot="draft-sheet-header"
          onPointerDown={handleDragPointerDown}
          onPointerMove={handleDragPointerMove}
          onPointerUp={handleDragPointerEnd}
          onPointerCancel={handleDragPointerEnd}
          className="flex shrink-0 cursor-grab touch-none flex-col px-3 pb-1.5 pt-2 active:cursor-grabbing"
        >
          {/* Centered 36x4px drag pill */}
          <div className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-slate-300 dark:bg-slate-600" />

          <div className="flex min-h-11 items-center justify-between gap-2">
            {/* Left: 3 Semantic Count Pills (+N / ~N / -N) */}
            <div className="flex min-w-0 items-center gap-1.5">
              <span
                data-slot="draft-count-added"
                className="inline-flex h-6 items-center rounded-full bg-[color:var(--diff-added-soft)] px-2 text-xs font-extrabold tabular-nums text-[color:var(--diff-added)]"
              >
                +{diffResult.summary.added}
              </span>
              <span
                data-slot="draft-count-modified"
                className="inline-flex h-6 items-center rounded-full bg-[color:var(--diff-modified-soft)] px-2 text-xs font-extrabold tabular-nums text-[color:var(--diff-modified)]"
              >
                ~{diffResult.summary.modified}
              </span>
              <span
                data-slot="draft-count-deleted"
                className="inline-flex h-6 items-center rounded-full bg-[color:var(--diff-removed-soft)] px-2 text-xs font-extrabold tabular-nums text-[color:var(--diff-removed)]"
              >
                -{diffResult.summary.deleted}
              </span>
              {diffResult.summary.conflicts > 0 ? (
                <span
                  data-slot="unresolved-conflicts-notice"
                  className="inline-flex h-6 items-center gap-0.5 rounded-full bg-[color:var(--diff-removed-soft)] px-2 text-xs font-extrabold text-[color:var(--diff-removed)]"
                >
                  <AlertTriangle size={11} />
                  {diffResult.summary.conflicts}
                </span>
              ) : null}
            </div>

            {/* Right: Primary Merge All & Secondary Discard (each >= 44x44px hit box) */}
            <div className="flex shrink-0 items-center gap-1">
              {mode === 'version' ? (
                <>
                  <button
                    type="button"
                    onClick={onExit}
                    className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[10px] px-2.5 text-xs font-bold text-[color:var(--muted-soft)]"
                  >
                    {t.draftReviewModeExit}
                  </button>
                  {canReview && onRestoreVersion ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onRestoreVersion()}
                      className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center px-0.5"
                    >
                      <span className="inline-flex h-9 items-center gap-1 rounded-full bg-[color:var(--theme)] px-3.5 text-xs font-bold text-white">
                        <RotateCcw size={13} />
                        {t.restoreVersion}
                      </span>
                    </button>
                  ) : null}
                </>
              ) : canReview ? (
                <>
                  {onDiscard ? (
                    <button
                      type="button"
                      data-slot="draft-discard-button"
                      disabled={busy}
                      onClick={() => void onDiscard()}
                      className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-[10px] px-2 text-xs font-bold text-[color:var(--muted-soft)] transition-transform active:scale-95 hover:text-[color:var(--diff-removed)] disabled:opacity-40"
                    >
                      <span className="inline-flex h-9 items-center rounded-full border border-[color:var(--line-strong)] px-3">
                        {t.draftDiscard}
                      </span>
                    </button>
                  ) : null}

                  <button
                    type="button"
                    data-slot="draft-merge-button"
                    disabled={mergeDisabled}
                    onClick={() => void onMerge()}
                    className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center transition-transform active:scale-95 disabled:opacity-40"
                  >
                    <span className="inline-flex h-9 items-center gap-1 rounded-full bg-[color:var(--theme)] px-3.5 text-xs font-bold text-white shadow-[0_6px_16px_rgba(var(--theme-rgb),0.22)]">
                      <GitMerge size={13} />
                      <span>
                        {busy
                          ? t.draftMerging
                          : allShapesSelected && selectedArticleCount === articleDiffs.length
                            ? t.draftMergeAll
                            : t.draftMergeSelected}
                      </span>
                    </span>
                  </button>
                </>
              ) : (
                <span className="text-[11px] font-semibold text-[color:var(--muted-soft)]">
                  {t.draftReadOnlyNotice}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Expanded Body (Half & Full snaps) */}
        {activeSnap !== 'peek' ? (
          <div className="flex min-h-0 flex-1 flex-col border-t border-[color:var(--line)]">
            {/* Full snap: Filter pills (All / Canvas / Article) + AI Rationale */}
            {activeSnap === 'full' ? (
              <div className="shrink-0 space-y-2 border-b border-[color:var(--line)] px-3 py-2">
                <div
                  role="tablist"
                  aria-label={t.draftReviewModeTitle}
                  data-slot="draft-filter-pills"
                  className="flex items-center gap-1.5"
                >
                  {(
                    [
                      { id: 'all' as const, label: `${t.draftFilterAll} (${diffResult.items.length + articleDiffs.length})` },
                      { id: 'canvas' as const, label: `${t.draftFilterCanvas} (${diffResult.items.length})` },
                      { id: 'article' as const, label: `${t.draftFilterArticle} (${articleDiffs.length})` },
                    ]
                  ).map((tab) => {
                    const active = filterKind === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        data-slot={`draft-filter-${tab.id}`}
                        onClick={() => setFilterKind(tab.id)}
                        className={cn(
                          'flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full px-3 text-xs font-bold transition-colors',
                          active
                            ? 'bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
                            : 'bg-[color:var(--surface-subtle)] text-[color:var(--muted-soft)]',
                        )}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {activeDraft?.summary ? (
                  <div
                    data-slot="draft-ai-rationale"
                    className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-subtle)] p-2.5 text-xs text-[color:var(--ink)]"
                  >
                    <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[color:var(--muted-soft)]">
                      {t.draftRationaleTitle}
                    </div>
                    <p className="m-0 leading-relaxed">{activeDraft.summary}</p>
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* Scrollable Change Items List (56px row height, 44x44px checkbox hit target) */}
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2.5">
              {diffResult.items.length === 0 && articleDiffs.length === 0 ? (
                <div className="rounded-xl border border-[color:var(--line)] bg-[color:var(--surface-subtle)] p-4 text-center text-xs font-semibold text-[color:var(--muted-soft)]">
                  {t.draftDiffNoChanges}
                </div>
              ) : null}

              {showCanvasItems
                ? diffResult.items.map((item) => {
                    const included = mode === 'version' || selectedShapeIds.has(item.shapeId);
                    const resolution = conflictResolutions[item.shapeId];
                    const isFocused = focusedShapeId === item.shapeId;
                    const label = extractShapeLabel(item.draftShape ?? item.mainShape ?? item.baseShape);

                    const kindPillClass =
                      item.kind === 'added'
                        ? 'bg-[color:var(--diff-added-soft)] text-[color:var(--diff-added)]'
                        : item.kind === 'deleted' || item.kind === 'conflict'
                          ? 'bg-[color:var(--diff-removed-soft)] text-[color:var(--diff-removed)]'
                          : 'bg-[color:var(--diff-modified-soft)] text-[color:var(--diff-modified)]';

                    const kindLabel =
                      item.kind === 'added'
                        ? `+ ${t.draftDiffKindAdded}`
                        : item.kind === 'deleted'
                          ? `- ${t.draftDiffKindDeleted}`
                          : item.kind === 'conflict'
                            ? `! ${t.draftDiffKindConflict}`
                            : `~ ${t.draftDiffKindModified}`;

                    return (
                      <div
                        key={item.shapeId}
                        data-slot="draft-checklist-item"
                        data-shape-id={item.shapeId}
                        data-diff-kind={item.kind}
                        className={cn(
                          'rounded-xl border transition-colors',
                          isFocused
                            ? 'border-[color:var(--theme)] bg-[color:var(--theme-soft)]'
                            : 'border-[color:var(--line)] bg-[color:var(--surface)]',
                          !included && 'opacity-55',
                        )}
                      >
                        <div className="flex min-h-[56px] items-center gap-1 pr-2">
                          {mode === 'draft' ? (
                            <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                              <input
                                type="checkbox"
                                aria-label={label}
                                checked={included}
                                disabled={!canReview || busy}
                                onChange={() => onToggleShapeIncluded(item.shapeId)}
                                className="size-5 cursor-pointer accent-[color:var(--theme)]"
                              />
                            </label>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => onFocusShape(item)}
                            className="flex min-h-[56px] min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 overflow-hidden py-2 text-left"
                          >
                            <div className="grid min-w-0 flex-1 gap-0.5 overflow-hidden">
                              <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
                                <span className={cn('shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-extrabold', kindPillClass)}>
                                  {kindLabel}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-xs font-bold text-[color:var(--ink)]">
                                  {label}
                                </span>
                              </div>
                              <span
                                data-slot="draft-item-subtitle"
                                className="min-w-0 truncate text-[11px] text-[color:var(--muted-soft)]"
                              >
                                {formatDiffItemSubtitle(item, included, t)}
                              </span>
                            </div>
                            <ChevronRight size={16} className="shrink-0 text-[color:var(--muted-soft)]" />
                          </button>
                        </div>

                        {mode === 'draft' && item.kind === 'conflict' && included ? (
                          <div
                            data-slot="conflict-resolution-controls"
                            className="grid grid-cols-2 gap-2 border-t border-rose-500/20 bg-rose-500/[0.05] px-3 py-2"
                          >
                            <Button
                              type="button"
                              size="sm"
                              variant={resolution === 'keep_main' ? 'default' : 'outline'}
                              disabled={!canReview || busy}
                              aria-pressed={resolution === 'keep_main'}
                              onClick={() => onResolveConflict(item.shapeId, 'keep_main')}
                              className="min-h-11 text-xs font-bold"
                            >
                              {resolution === 'keep_main' ? <Check size={13} /> : null}
                              {t.draftConflictKeepMain}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant={resolution === 'accept_draft' ? 'default' : 'outline'}
                              disabled={!canReview || busy}
                              aria-pressed={resolution === 'accept_draft'}
                              onClick={() => onResolveConflict(item.shapeId, 'accept_draft')}
                              className="min-h-11 text-xs font-bold"
                            >
                              {resolution === 'accept_draft' ? <Check size={13} /> : null}
                              {t.draftConflictAcceptDraft}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                : null}

              {showArticleItems
                ? articleDiffs.map((entry) => {
                    const accepted = mode === 'version' || selectedArticleIds.has(entry.articleId);
                    return (
                      <div
                        key={entry.articleId}
                        data-slot="draft-article-diff-item"
                        className={cn(
                          'flex min-h-[56px] items-center gap-1 rounded-xl border border-[color:var(--line)] bg-[color:var(--surface)] pr-2',
                          !accepted && 'opacity-55',
                        )}
                      >
                        {mode === 'draft' && onToggleArticleIncluded ? (
                          <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                            <input
                              type="checkbox"
                              aria-label={entry.title}
                              checked={accepted}
                              disabled={!canReview || busy}
                              onChange={() => onToggleArticleIncluded(entry.articleId)}
                              className="size-5 cursor-pointer accent-[color:var(--theme)]"
                            />
                          </label>
                        ) : null}

                        <button
                          type="button"
                          data-slot="draft-article-open-button"
                          onClick={() => {
                            updateSnap('peek');
                            onOpenArticleDiff?.(entry);
                          }}
                          className="flex min-h-[56px] min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 py-2 text-left"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[color:var(--theme-soft)] px-2 py-0.5 text-[10px] font-extrabold text-[color:var(--theme)]">
                              <FileDiff size={11} />
                              {t.draftFilterArticle}
                            </span>
                            <span className="truncate text-xs font-bold text-[color:var(--ink)]">
                              {entry.title || t.untitledArticle}
                            </span>
                          </div>
                          <ChevronRight size={16} className="shrink-0 text-[color:var(--muted-soft)]" />
                        </button>
                      </div>
                    );
                  })
                : null}
            </div>
          </div>
        ) : null}
      </section>
    );
  }

  // ── Pad Landscape (1024–1279px): 44px Vertical Narrow Rail when collapsed (auto-collapsed on splitPaneOpen) ──
  if (viewport.isPadLandscape && collapsedRail) {
    return (
      <>
        <DraftReviewBanner
          inFlow
          className="fixed left-0 right-0 top-[calc(var(--topbar-h-pad-landscape,52px)+var(--safe-top,0px))]"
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

        <aside
          aria-label={t.draftExpandDrawer}
          data-slot="draft-review-narrow-rail"
          className="pointer-events-auto fixed left-[76px] top-1/2 z-[50] flex w-11 -translate-y-1/2 flex-col items-center gap-1.5 rounded-2xl glass-strong border border-[color:var(--line-strong)] py-2 shadow-[0_8px_28px_rgba(15,23,42,0.10)]"
        >
          <button
            type="button"
            data-slot="draft-drawer-expand-button"
            title={t.draftExpandDrawer}
            aria-label={t.draftExpandDrawer}
            onClick={() => setCollapsedRail(false)}
            className="flex size-11 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--theme)] transition-transform active:scale-95 hover:bg-[color:var(--theme-soft)]"
          >
            <PanelLeftOpen size={18} />
          </button>

          <span className="inline-flex min-w-8 items-center justify-center rounded-full bg-[color:var(--diff-added-soft)] px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums text-[color:var(--diff-added)]">
            +{diffResult.summary.added}
          </span>
          <span className="inline-flex min-w-8 items-center justify-center rounded-full bg-[color:var(--diff-modified-soft)] px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums text-[color:var(--diff-modified)]">
            ~{diffResult.summary.modified}
          </span>
          <span className="inline-flex min-w-8 items-center justify-center rounded-full bg-[color:var(--diff-removed-soft)] px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums text-[color:var(--diff-removed)]">
            -{diffResult.summary.deleted}
          </span>
        </aside>
      </>
    );
  }

  // ── >=1024px (Pad Landscape expanded 320px & Desktop 352px) ──
  const drawerWidthClass = viewport.isPadLandscape
    ? 'w-[320px] left-[76px] top-[100px]'
    : 'w-[min(352px,calc(100vw-32px))] left-4 top-[132px]';

  return (
    <>
      <DraftReviewBanner
        inFlow={viewport.isPadLandscape}
        className={
          viewport.isPadLandscape
            ? 'fixed left-0 right-0 top-[calc(var(--topbar-h-pad-landscape,52px)+var(--safe-top,0px))]'
            : undefined
        }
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
        className={cn(
          'pointer-events-auto fixed bottom-20 z-[110] flex flex-col overflow-hidden rounded-2xl glass-strong border border-[color:var(--line-strong)] shadow-[0_8px_32px_rgba(15,23,42,0.08)]',
          drawerWidthClass,
        )}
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
              {mode === 'version' ? t.versionDiffPreviewTitle : t.draftSelectedCount(selectedShapeCount, diffResult.items.length)}
            </span>
          </div>
          <div className="flex items-center gap-1">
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
            {viewport.isPadLandscape ? (
              <button
                type="button"
                data-slot="draft-drawer-collapse-button"
                title={t.draftCollapseDrawer}
                aria-label={t.draftCollapseDrawer}
                onClick={() => setCollapsedRail(true)}
                className="flex size-11 -mr-2 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--muted-soft)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--ink)]"
              >
                <PanelLeftClose size={16} />
              </button>
            ) : null}
          </div>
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
            const included = mode === 'version' || selectedShapeIds.has(item.shapeId);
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
                    <span
                      data-slot="draft-item-subtitle"
                      className="truncate text-[11px] text-slate-500 dark:text-slate-400"
                    >
                      {formatDiffItemSubtitle(item, included, t)}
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
                const accepted = mode === 'version' || selectedArticleIds.has(entry.articleId);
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
                      {mode === 'draft' && onToggleArticleIncluded ? (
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
              className={viewport.isTouch ? 'text-base' : 'text-xs'}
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
