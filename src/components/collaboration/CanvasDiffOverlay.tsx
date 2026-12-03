import { AlertTriangle, Minus, Plus, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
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
  items: readonly ShapeDiffItem[];
  /** Shape IDs currently checked for inclusion in merge. Unchecked items dim/hide their proposed change. */
  selectedIds: ReadonlySet<string>;
  /** Per-shape conflict resolutions chosen by the reviewer. */
  conflictResolutions?: Readonly<Record<string, DraftConflictResolution>>;
  /** Currently focused shape ID (from clicking a checklist item or shape badge). */
  focusedShapeId?: string | null;
  viewport: ScreenViewport;
  t: Messages;
  onSelectItem?: (shapeId: string) => void;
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

export function CanvasDiffOverlay({
  items,
  selectedIds,
  conflictResolutions = {},
  focusedShapeId = null,
  viewport,
  t,
  onSelectItem,
  className,
}: CanvasDiffOverlayProps) {
  const [hoveredShapeId, setHoveredShapeId] = useState<string | null>(null);
  const [pinnedPopoverShapeId, setPinnedPopoverShapeId] = useState<string | null>(null);

  const projectedItems = useMemo<ProjectedDiffOverlayItem[]>(() => {
    const out: ProjectedDiffOverlayItem[] = [];

    for (const item of items) {
      const included = selectedIds.has(item.shapeId);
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
  }, [conflictResolutions, items, selectedIds, viewport]);

  if (projectedItems.length === 0) {
    return null;
  }

  return (
    <div
      data-slot="canvas-diff-overlay"
      aria-label={t.draftReviewModeTitle}
      className={cn(
        'pointer-events-none fixed inset-0 z-[50] overflow-hidden select-none',
        className,
      )}
    >
      {projectedItems.map(({ item, included, resolution, primaryRect, ghostRect, label, accentHex }) => {
        const isFocused = focusedShapeId === item.shapeId;
        const showComparisonPopover =
          included &&
          (item.kind === 'modified' || item.kind === 'conflict') &&
          (hoveredShapeId === item.shapeId || pinnedPopoverShapeId === item.shapeId || isFocused);

        const displayFields =
          item.changedFields.length > 0
            ? [
                ...item.changedFields.filter((f) =>
                  (IMPORTANT_POPOVER_FIELDS as readonly string[]).includes(f),
                ),
                ...item.changedFields.filter(
                  (f) => !(IMPORTANT_POPOVER_FIELDS as readonly string[]).includes(f),
                ),
              ].slice(0, 5)
            : [];

        const beforeSource = item.mainShape ?? item.baseShape;

        return (
          <div key={item.shapeId} data-diff-item-id={item.shapeId} data-diff-kind={item.kind}>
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

            {/* Primary diff highlight box */}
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
                  ? hexToRgba(accentHex, item.kind === 'added' ? 0.14 : item.kind === 'deleted' ? 0.12 : 0.1)
                  : 'transparent',
                opacity: included ? 1 : 0.22,
                boxShadow: isFocused
                  ? `0 0 0 3px ${hexToRgba(accentHex, 0.35)}`
                  : undefined,
              }}
              className={cn(
                'pointer-events-auto absolute left-0 top-0 rounded-lg border-2 transition-[opacity,box-shadow] duration-150 motion-reduce:transition-none',
                (item.kind === 'deleted' || !included) && 'border-dashed',
              )}
              onMouseEnter={() => setHoveredShapeId(item.shapeId)}
              onMouseLeave={() =>
                setHoveredShapeId((curr) => (curr === item.shapeId ? null : curr))
              }
              onClick={(event) => {
                event.stopPropagation();
                onSelectItem?.(item.shapeId);
                if (item.kind === 'modified' || item.kind === 'conflict') {
                  setPinnedPopoverShapeId((curr) => (curr === item.shapeId ? null : item.shapeId));
                }
              }}
            >
              {/* Preview content label for Added / Deleted shapes so reviewer sees proposed/removed content */}
              {included && item.kind === 'added' ? (
                <div className="flex h-full w-full items-center justify-center overflow-hidden p-2 text-center">
                  <span className="line-clamp-3 rounded-md bg-white/85 px-2 py-1 text-xs font-bold text-emerald-900 shadow-xs backdrop-blur-xs dark:bg-slate-900/85 dark:text-emerald-200">
                    {label}
                  </span>
                </div>
              ) : null}

              {included && item.kind === 'deleted' ? (
                <div className="flex h-full w-full items-center justify-center overflow-hidden p-2 text-center">
                  <span className="line-clamp-2 rounded-md bg-white/85 px-2 py-0.5 text-xs font-bold text-rose-800 line-through backdrop-blur-xs dark:bg-slate-900/85 dark:text-rose-200">
                    {label}
                  </span>
                </div>
              ) : null}

              {/* Top-right semantic pill badge (+ / ~ / - / !) */}
              <button
                type="button"
                aria-label={`${
                  item.kind === 'added'
                    ? t.draftDiffKindAdded
                    : item.kind === 'deleted'
                      ? t.draftDiffKindDeleted
                      : item.kind === 'conflict'
                        ? t.draftDiffKindConflict
                        : t.draftDiffKindModified
                }: ${label}`}
                style={{ backgroundColor: accentHex }}
                className="absolute -right-2 -top-3 inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-[10px] font-black leading-none text-white shadow-sm ring-2 ring-white dark:ring-slate-950"
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectItem?.(item.shapeId);
                  setPinnedPopoverShapeId((curr) => (curr === item.shapeId ? null : item.shapeId));
                }}
              >
                {item.kind === 'added' ? (
                  <>
                    <Plus size={10} strokeWidth={3} />
                    <span>+</span>
                  </>
                ) : item.kind === 'deleted' ? (
                  <>
                    <Minus size={10} strokeWidth={3} />
                    <span>-</span>
                  </>
                ) : item.kind === 'conflict' ? (
                  <>
                    <AlertTriangle size={10} strokeWidth={2.5} />
                    <span>
                      {resolution === 'keep_main'
                        ? t.draftDiffMain
                        : resolution === 'accept_draft'
                          ? t.draftDiffProposed
                          : '!'}
                    </span>
                  </>
                ) : (
                  <>
                    <RefreshCw size={9} strokeWidth={2.75} />
                    <span>~</span>
                  </>
                )}
              </button>

              {/* Micro-comparison popover for Modified / Conflict shapes */}
              {showComparisonPopover && displayFields.length > 0 ? (
                <div
                  data-slot="diff-comparison-popover"
                  role="dialog"
                  aria-label={label}
                  onClick={(event) => event.stopPropagation()}
                  className="pointer-events-auto absolute left-0 top-[calc(100%+8px)] z-[60] w-[260px] rounded-xl glass-strong border border-[color:var(--line-strong)] p-2.5 text-left shadow-[0_8px_24px_rgba(15,23,42,0.12)]"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-extrabold text-slate-900 dark:text-slate-100">
                      {label}
                    </span>
                    <span
                      style={{
                        backgroundColor: hexToRgba(accentHex, 0.14),
                        color: accentHex,
                      }}
                      className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                    >
                      {item.kind === 'conflict' ? t.draftDiffKindConflict : t.draftDiffKindModified}
                    </span>
                  </div>
                  <div className="grid gap-1.5">
                    {displayFields.map((field) => {
                      const isConflicting = item.conflictingFields.includes(field);
                      const beforeVal = beforeSource ? beforeSource[field] : undefined;
                      const afterVal = item.draftShape ? item.draftShape[field] : undefined;
                      return (
                        <div
                          key={field}
                          className={cn(
                            'grid gap-0.5 rounded-lg px-2 py-1 text-[11px]',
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
                </div>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
