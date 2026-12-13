import { AlertTriangle, Check, Minus, Plus, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';
import type { DraftConflictResolution, ShapeDiffItem } from '@/types/drafts';
import {
  extractShapeLabel,
  formatDiffFieldValue,
  getShapeRecordWorldBounds,
} from '@/features/collaboration/draftDiffEngine';
import {
  hexToRgba,
  worldToScreen,
  type ScreenViewport,
  type WorldRect,
} from './collaborationHelpers';

export type CanvasDiffOverlayProps = {
  mode?: 'draft' | 'version';
  items: readonly ShapeDiffItem[];
  /** Shape IDs currently checked for inclusion in merge. Unchecked items dim/hide their proposed change. */
  selectedIds: ReadonlySet<string>;
  /** Per-shape conflict resolutions chosen by the reviewer. */
  conflictResolutions?: Readonly<Record<string, DraftConflictResolution>>;
  /** Currently focused shape ID (from clicking a checklist item or shape badge). */
  focusedShapeId?: string | null;
  viewport: ScreenViewport;
  canReview?: boolean;
  t: Messages;
  onSelectItem?: (shapeId: string) => void;
  onKeepItem?: (shapeId: string) => void;
  onRejectItem?: (shapeId: string) => void;
  className?: string;
};

type ProjectedRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type ProjectedDiffOverlayItem = {
  item: ShapeDiffItem;
  included: boolean;
  resolution?: DraftConflictResolution;
  primaryRect: ProjectedRect;
  ghostRect: ProjectedRect | null;
  label: string;
  accentHex: string;
};

const DIFF_COLORS = {
  added: '#10b981',
  modified: '#f59e0b',
  deleted: '#ef4444',
  conflict: '#e11d48',
} as const;

const IMPORTANT_POPOVER_FIELDS = [
  'text',
  'title',
  'label',
  'x',
  'y',
  'width',
  'height',
  'fill',
  'stroke',
  'opacity',
  'rotation',
  'fontSize',
] as const;

export const DIFF_POPOVER_WIDTH = 320;
const DIFF_POPOVER_EST_HEIGHT = 240;

export function computeClampedDiffPopoverPosition(params: {
  anchorX: number;
  anchorY: number;
  popoverWidth?: number;
  popoverHeight?: number;
  viewportWidth: number;
  viewportHeight: number;
  safeMargin?: number;
  topInset?: number;
  bottomInset?: number;
}): { left: number; top: number; placedAbove: boolean } {
  const width = params.popoverWidth ?? DIFF_POPOVER_WIDTH;
  const height = params.popoverHeight ?? DIFF_POPOVER_EST_HEIGHT;
  const margin = params.safeMargin ?? 12;
  const topInset = params.topInset ?? 64;
  const bottomInset = params.bottomInset ?? 88;
  const gap = 12;

  const maxLeft = Math.max(margin, params.viewportWidth - width - margin);
  const preferredLeft = params.anchorX - width + 24;
  const left = Math.round(Math.min(maxLeft, Math.max(margin, preferredLeft)));

  const spaceBelow = params.viewportHeight - bottomInset - (params.anchorY + gap);
  const spaceAbove = params.anchorY - gap - topInset;
  const placedAbove = spaceBelow < height && spaceAbove >= spaceBelow;

  const rawTop = placedAbove ? params.anchorY - height - gap : params.anchorY + gap;
  const maxTop = Math.max(topInset, params.viewportHeight - height - bottomInset);
  const top = Math.round(Math.min(maxTop, Math.max(topInset, rawTop)));

  return { left, top, placedAbove };
}

function projectWorldRect(rect: WorldRect, viewport: ScreenViewport): ProjectedRect {
  const topLeft = worldToScreen({ x: rect.x, y: rect.y }, viewport);
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: Math.max(18, rect.width * viewport.scale),
    height: Math.max(18, rect.height * viewport.scale),
  };
}

function rectsMovedOrResized(a: WorldRect | null, b: WorldRect | null): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) > 1 ||
    Math.abs(a.y - b.y) > 1 ||
    Math.abs(a.width - b.width) > 1 ||
    Math.abs(a.height - b.height) > 1
  );
}

function collectDisplayFields(item: ShapeDiffItem): string[] {
  if (item.changedFields.length === 0) return [];
  return [
    ...item.changedFields.filter((f) =>
      (IMPORTANT_POPOVER_FIELDS as readonly string[]).includes(f),
    ),
    ...item.changedFields.filter(
      (f) => !(IMPORTANT_POPOVER_FIELDS as readonly string[]).includes(f),
    ),
  ].slice(0, 5);
}

export function CanvasDiffOverlay({
  mode = 'draft',
  items,
  selectedIds,
  conflictResolutions = {},
  focusedShapeId = null,
  viewport,
  canReview = true,
  t,
  onSelectItem,
  onKeepItem,
  onRejectItem,
  className,
}: CanvasDiffOverlayProps) {
  const workspaceViewport = useWorkspaceViewport();
  const canSelectItems = mode === 'draft' && canReview;
  const [pinnedShapeId, setPinnedShapeId] = useState<string | null>(null);
  const [dismissedFocusedId, setDismissedFocusedId] = useState<string | null>(null);
  const overlayLayerRef = useRef<HTMLDivElement | null>(null);

  const projectedItems = useMemo<ProjectedDiffOverlayItem[]>(() => {
    const out: ProjectedDiffOverlayItem[] = [];

    for (const item of items) {
      const included = mode === 'version' || selectedIds.has(item.shapeId);
      const resolution = conflictResolutions[item.shapeId];

      const originalShape = item.mainShape ?? item.baseShape;
      const proposedShape = item.draftShape;
      const originalBounds = getShapeRecordWorldBounds(originalShape);
      const proposedBounds = getShapeRecordWorldBounds(proposedShape);

      let targetBounds: WorldRect | null = null;
      let ghostBounds: WorldRect | null = null;

      if (item.kind === 'added') {
        targetBounds = proposedBounds;
      } else if (item.kind === 'deleted') {
        targetBounds = originalBounds;
      } else if (item.kind === 'conflict' && resolution === 'keep_main') {
        targetBounds = originalBounds ?? proposedBounds;
      } else {
        targetBounds = proposedBounds ?? originalBounds;
        if (rectsMovedOrResized(originalBounds, proposedBounds)) {
          ghostBounds = originalBounds;
        }
      }

      if (!targetBounds) continue;

      const label = extractShapeLabel(proposedShape ?? originalShape);
      const accentHex =
        item.kind === 'conflict' && resolution === 'accept_draft'
          ? DIFF_COLORS.modified
          : DIFF_COLORS[item.kind];

      out.push({
        item,
        included,
        resolution,
        primaryRect: projectWorldRect(targetBounds, viewport),
        ghostRect: ghostBounds ? projectWorldRect(ghostBounds, viewport) : null,
        label,
        accentHex,
      });
    }

    return out;
  }, [conflictResolutions, items, mode, selectedIds, viewport]);

  if (projectedItems.length === 0) {
    return null;
  }

  // Determine which item has an active comparison card (Phone) or clamped popover (Pad/Desktop)
  const activeComparisonProjected = (() => {
    if (pinnedShapeId) {
      return projectedItems.find((entry) => entry.item.shapeId === pinnedShapeId) ?? null;
    }
    if (focusedShapeId && focusedShapeId !== dismissedFocusedId) {
      const match = projectedItems.find((entry) => entry.item.shapeId === focusedShapeId);
      if (
        match &&
        match.included &&
        (workspaceViewport.isPhone ||
          match.item.kind === 'modified' ||
          match.item.kind === 'conflict')
      ) {
        return match;
      }
    }
    return null;
  })();

  const closeComparison = () => {
    setPinnedShapeId(null);
    if (focusedShapeId) {
      setDismissedFocusedId(focusedShapeId);
    }
  };

  const renderFieldDiffBody = (entry: ProjectedDiffOverlayItem) => {
    const { item, label } = entry;
    const displayFields = collectDisplayFields(item);
    const beforeSource = item.mainShape ?? item.baseShape;

    if (item.kind === 'added') {
      return (
        <div className="rounded-lg border border-emerald-500/25 bg-[color:var(--diff-added-soft)] px-2.5 py-2 text-xs font-semibold text-emerald-900 dark:text-emerald-100">
          + {label}
        </div>
      );
    }

    if (item.kind === 'deleted') {
      return (
        <div className="rounded-lg border border-rose-500/25 bg-[color:var(--diff-removed-soft)] px-2.5 py-2 text-xs font-semibold text-rose-800 line-through dark:text-rose-200">
          - {label}
        </div>
      );
    }

    if (displayFields.length === 0) {
      return (
        <p className="m-0 text-xs text-[color:var(--muted-soft)]">{label}</p>
      );
    }

    return (
      <div className="grid gap-1.5">
        {displayFields.map((field) => {
          const isConflicting = item.conflictingFields.includes(field);
          const beforeVal = beforeSource ? beforeSource[field] : undefined;
          const afterVal = item.draftShape ? item.draftShape[field] : undefined;
          return (
            <div
              key={field}
              className={cn(
                'grid gap-0.5 rounded-lg px-2 py-1.5 text-[11px]',
                isConflicting
                  ? 'border border-rose-500/30 bg-rose-500/10'
                  : 'bg-slate-900/[0.04] dark:bg-white/[0.05]',
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  {field}
                </span>
                {isConflicting ? (
                  <span className="text-[10px] font-bold text-rose-600 dark:text-rose-300">
                    {t.draftDiffKindConflict}
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 leading-snug">
                <span className="rounded bg-rose-500/10 px-1 text-rose-700 line-through dark:text-rose-300">
                  {formatDiffFieldValue(beforeVal)}
                </span>
                <span className="text-slate-400">→</span>
                <span className="rounded bg-emerald-500/12 px-1 font-semibold text-emerald-800 dark:text-emerald-200">
                  {formatDiffFieldValue(afterVal)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <>
      {/* Layer 1 (z-10): Pass-through Diff bounding boxes & ghost outlines (pointer-events: none) */}
      <div
        ref={overlayLayerRef}
        data-slot="canvas-diff-overlay"
        role="group"
        aria-label={mode === 'version' ? t.versionDiffPreviewTitle : t.draftReviewModeTitle}
        className={cn(
          'pointer-events-none absolute inset-0 z-[10] overflow-hidden select-none',
          className,
        )}
      >
        {projectedItems.map(({ item, included, primaryRect, ghostRect, label, accentHex }) => {
          const isFocused = focusedShapeId === item.shapeId;

          return (
            <div
              key={item.shapeId}
              data-diff-item-id={item.shapeId}
              data-diff-kind={item.kind}
              className="pointer-events-none"
            >
              {/* Original position ghost outline for moved/resized modified shapes */}
              {included && ghostRect ? (
                <div
                  data-slot="diff-ghost-outline"
                  style={{
                    transform: `translate3d(${Math.round(ghostRect.x)}px, ${Math.round(ghostRect.y)}px, 0)`,
                    width: `${Math.round(ghostRect.width)}px`,
                    height: `${Math.round(ghostRect.height)}px`,
                    borderColor: hexToRgba(accentHex, 0.65),
                    backgroundColor: hexToRgba(accentHex, 0.05),
                  }}
                  className="pointer-events-none absolute left-0 top-0 rounded-lg border-2 border-dashed"
                />
              ) : null}

              {/* Primary diff highlight box — strictly pointer-events: none for 100% gesture pass-through */}
              <div
                data-slot="diff-highlight-box"
                data-diff-kind={item.kind}
                data-included={included ? 'true' : 'false'}
                data-focused={isFocused ? 'true' : 'false'}
                style={{
                  transform: `translate3d(${Math.round(primaryRect.x)}px, ${Math.round(primaryRect.y)}px, 0)`,
                  width: `${Math.round(primaryRect.width)}px`,
                  height: `${Math.round(primaryRect.height)}px`,
                  borderColor: accentHex,
                  backgroundColor: included
                    ? hexToRgba(
                        accentHex,
                        item.kind === 'added' ? 0.14 : item.kind === 'deleted' ? 0.12 : 0.1,
                      )
                    : 'transparent',
                  opacity: included ? 1 : 0.22,
                  boxShadow: isFocused
                    ? `0 0 0 3px ${hexToRgba(accentHex, 0.35)}`
                    : undefined,
                }}
                className={cn(
                  'pointer-events-none absolute left-0 top-0 rounded-lg border-2 transition-[opacity,box-shadow] duration-150 motion-reduce:transition-none',
                  (item.kind === 'deleted' || !included) && 'border-dashed',
                )}
              >
                {included && item.kind === 'added' ? (
                  <div className="pointer-events-none flex h-full w-full items-center justify-center overflow-hidden p-2 text-center">
                    <span className="line-clamp-3 rounded-md bg-white/85 px-2 py-1 text-xs font-bold text-emerald-900 shadow-xs backdrop-blur-xs dark:bg-slate-900/85 dark:text-emerald-200">
                      {label}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {/* Layer 2 (z-20): Interactive 44x44px Status Badges (+ / ~ / - / !) */}
      <div
        data-slot="canvas-diff-badges-layer"
        className="pointer-events-none absolute inset-0 z-[20] overflow-hidden select-none"
      >
        {projectedItems.map(({ item, resolution, primaryRect, label, accentHex }) => {
          const badgeX = Math.round(primaryRect.x + primaryRect.width);
          const badgeY = Math.round(primaryRect.y);

          return (
            <button
              key={item.shapeId}
              type="button"
              data-slot="diff-status-badge"
              data-shape-id={item.shapeId}
              data-diff-kind={item.kind}
              aria-label={`${
                item.kind === 'added'
                  ? t.draftDiffKindAdded
                  : item.kind === 'deleted'
                    ? t.draftDiffKindDeleted
                    : item.kind === 'conflict'
                      ? t.draftDiffKindConflict
                      : t.draftDiffKindModified
              }: ${label}`}
              style={{
                transform: `translate3d(${badgeX - 22}px, ${badgeY - 22}px, 0)`,
              }}
              className="pointer-events-auto absolute left-0 top-0 flex size-11 cursor-pointer items-center justify-center rounded-full transition-transform active:scale-95"
              onClick={(event) => {
                event.stopPropagation();
                setDismissedFocusedId(null);
                onSelectItem?.(item.shapeId);
                setPinnedShapeId((curr) => (curr === item.shapeId ? null : item.shapeId));
              }}
            >
              <span
                style={{ backgroundColor: accentHex }}
                className={cn(
                  'inline-flex h-6 items-center justify-center rounded-full text-[12px] font-black leading-none text-white shadow-sm ring-2 ring-white dark:ring-slate-950',
                  item.kind === 'conflict' ? 'min-w-6 gap-0.5 px-1.5 text-[10px]' : 'size-6',
                )}
              >
                {item.kind === 'added' ? (
                  <Plus size={13} strokeWidth={3} aria-hidden="true" />
                ) : item.kind === 'deleted' ? (
                  <Minus size={13} strokeWidth={3} aria-hidden="true" />
                ) : item.kind === 'conflict' ? (
                  <>
                    <AlertTriangle size={10} strokeWidth={2.5} aria-hidden="true" />
                    <span>
                      {resolution === 'keep_main'
                        ? t.draftDiffMain
                        : resolution === 'accept_draft'
                          ? t.draftDiffProposed
                          : '!'}
                    </span>
                  </>
                ) : (
                  <span aria-hidden="true" className="text-[14px] font-black leading-none">
                    ~
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      {/* Layer 3: Phone Bottom Comparison Card (z-110, max-h: 40dvh) OR Pad/Desktop 4-way Clamped 320px Popover (z-120) */}
      {activeComparisonProjected ? (
        workspaceViewport.isPhone ? (
          <div
            role="dialog"
            aria-label={activeComparisonProjected.label}
            data-slot="canvas-diff-comparison-card"
            data-shape-id={activeComparisonProjected.item.shapeId}
            onClick={(event) => event.stopPropagation()}
            className="pointer-events-auto fixed inset-x-3 bottom-[calc(var(--sheet-peek-h,68px)+var(--safe-bottom,0px)+8px)] z-[110] flex max-h-[40dvh] flex-col overflow-hidden rounded-[18px] glass-strong border border-[color:var(--line-strong)] shadow-[0_12px_36px_rgba(15,23,42,0.14)]"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color:var(--line)] px-3.5 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm font-extrabold text-[color:var(--ink)]">
                  {activeComparisonProjected.label}
                </span>
                <span
                  style={{
                    backgroundColor: hexToRgba(activeComparisonProjected.accentHex, 0.14),
                    color: activeComparisonProjected.accentHex,
                  }}
                  className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold"
                >
                  {activeComparisonProjected.item.kind === 'added'
                    ? t.draftDiffKindAdded
                    : activeComparisonProjected.item.kind === 'deleted'
                      ? t.draftDiffKindDeleted
                      : activeComparisonProjected.item.kind === 'conflict'
                        ? t.draftDiffKindConflict
                        : t.draftDiffKindModified}
                </span>
              </div>
              <button
                type="button"
                aria-label={t.close}
                onClick={closeComparison}
                className="flex size-11 -mr-2 items-center justify-center rounded-[10px] text-[color:var(--muted-soft)] hover:text-[color:var(--ink)]"
              >
                <X size={16} />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-2.5">
              {renderFieldDiffBody(activeComparisonProjected)}
            </div>

            <div className="flex shrink-0 items-center gap-2 border-t border-[color:var(--line)] bg-[color:var(--surface)] px-3 py-2">
              {canSelectItems && onKeepItem ? (
                <button
                  type="button"
                  data-slot="diff-card-keep-button"
                  onClick={() => {
                    onKeepItem(activeComparisonProjected.item.shapeId);
                    closeComparison();
                  }}
                  className="flex min-h-11 min-w-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] bg-[color:var(--theme)] px-3 text-xs font-bold text-white transition-transform active:scale-95"
                >
                  <Check size={14} />
                  <span>{t.draftKeepItem}</span>
                </button>
              ) : null}

              {canSelectItems && onRejectItem ? (
                <button
                  type="button"
                  data-slot="diff-card-reject-button"
                  onClick={() => {
                    onRejectItem(activeComparisonProjected.item.shapeId);
                    closeComparison();
                  }}
                  className="flex min-h-11 min-w-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-rose-500/30 bg-rose-500/10 px-3 text-xs font-bold text-rose-700 transition-transform active:scale-95 dark:text-rose-300"
                >
                  <X size={14} />
                  <span>{t.draftRejectItem}</span>
                </button>
              ) : null}

              <button
                type="button"
                data-slot="diff-card-close-button"
                onClick={closeComparison}
                className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] border border-[color:var(--line)] px-3 text-xs font-bold text-[color:var(--muted-soft)] transition-transform active:scale-95"
              >
                {t.close}
              </button>
            </div>
          </div>
        ) : (
          (() => {
            const layerRect = overlayLayerRef.current?.getBoundingClientRect();
            const offsetX = layerRect?.left ?? 0;
            const offsetY = layerRect?.top ?? 0;
            const pos = computeClampedDiffPopoverPosition({
              anchorX:
                offsetX +
                activeComparisonProjected.primaryRect.x +
                activeComparisonProjected.primaryRect.width,
              anchorY: offsetY + activeComparisonProjected.primaryRect.y,
              popoverWidth: DIFF_POPOVER_WIDTH,
              popoverHeight: DIFF_POPOVER_EST_HEIGHT,
              viewportWidth: workspaceViewport.width || 1280,
              viewportHeight: workspaceViewport.height || 800,
            });
            return (
              <div
                data-slot="diff-comparison-popover"
                data-clamped="true"
                data-placed-above={pos.placedAbove ? 'true' : 'false'}
                role="dialog"
                aria-label={activeComparisonProjected.label}
                onClick={(event) => event.stopPropagation()}
                style={{
                  left: `${pos.left}px`,
                  top: `${pos.top}px`,
                  width: `${DIFF_POPOVER_WIDTH}px`,
                }}
                className="pointer-events-auto fixed z-[120] max-h-[min(360px,calc(100dvh-140px))] overflow-y-auto rounded-xl glass-strong border border-[color:var(--line-strong)] p-3 text-left shadow-[0_8px_28px_rgba(15,23,42,0.12)]"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-extrabold text-slate-900 dark:text-slate-100">
                    {activeComparisonProjected.label}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <span
                      style={{
                        backgroundColor: hexToRgba(activeComparisonProjected.accentHex, 0.14),
                        color: activeComparisonProjected.accentHex,
                      }}
                      className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                    >
                      {activeComparisonProjected.item.kind === 'added'
                        ? t.draftDiffKindAdded
                        : activeComparisonProjected.item.kind === 'deleted'
                          ? t.draftDiffKindDeleted
                          : activeComparisonProjected.item.kind === 'conflict'
                            ? t.draftDiffKindConflict
                            : t.draftDiffKindModified}
                    </span>
                    <button
                      type="button"
                      aria-label={t.close}
                      onClick={closeComparison}
                      className={cn(
                        'inline-flex cursor-pointer items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white',
                        workspaceViewport.isTouch ? 'size-11 -mr-2' : 'size-6',
                      )}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>

                {renderFieldDiffBody(activeComparisonProjected)}

                {canSelectItems && (onKeepItem || onRejectItem) ? (
                  <div className="mt-2.5 flex items-center gap-1.5 border-t border-[color:var(--line)] pt-2">
                    {onKeepItem ? (
                      <button
                        type="button"
                        data-slot="diff-card-keep-button"
                        onClick={() => {
                          onKeepItem(activeComparisonProjected.item.shapeId);
                          closeComparison();
                        }}
                        className={cn(
                          'flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-[color:var(--theme)] px-2.5 text-xs font-bold text-white',
                          workspaceViewport.isTouch ? 'min-h-11' : 'h-8',
                        )}
                      >
                        <Check size={13} />
                        <span>{t.draftKeepItem}</span>
                      </button>
                    ) : null}
                    {onRejectItem ? (
                      <button
                        type="button"
                        data-slot="diff-card-reject-button"
                        onClick={() => {
                          onRejectItem(activeComparisonProjected.item.shapeId);
                          closeComparison();
                        }}
                        className={cn(
                          'flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-bold text-rose-700 dark:text-rose-300',
                          workspaceViewport.isTouch ? 'min-h-11' : 'h-8',
                        )}
                      >
                        <X size={13} />
                        <span>{t.draftRejectItem}</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })()
        )
      ) : null}
    </>
  );
}
