import {
  ArrowDownToLine,
  ArrowUpToLine,
  Copy,
  CopyPlus,
  CornerDownRight,
  FileText,
  Frame,
  GripHorizontal,
  Lock,
  LockOpen,
  Minus,
  MoreHorizontal,
  Palette,
  ArrowUpRight,
  Unlink,
  Scissors,
  Sparkles,
  Spline,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { colors } from '@/boardData';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '@/i18n';
import type { BoardShape, BoardStyle, Point } from '@/types';
import type { BoardCommand } from '../canvasShortcuts';
import { getBoardShapeRect } from '../boardVisibility';
import { selectionStyle } from '../shapeStyle';
import { isBoxShape, isTextBearingShape } from '../shapeKinds';

export type SelectionBarBoundsInput = {
  selectionRect: { minX: number; minY: number; maxX: number; maxY: number };
  scale: number;
  position: Point;
  viewportWidth: number;
  viewportHeight: number;
  barWidth?: number;
  barHeight?: number;
  leftInset?: number;
  rightInset?: number;
  topInset?: number;
  bottomInset?: number;
  gap?: number;
};

export type SelectionBarPlacement = {
  left: number;
  top: number;
  flippedBelow: boolean;
};

const EDGE_MARGIN_PX = 12;

/**
 * Computes dynamically clamped screen coordinates for the floating SelectionFloatingBar.
 * Places the bar 12px above the selected bounding box, flips 12px below when near the topbar,
 * and clamps horizontally between real left/right insets with >=12px safe-area margin.
 */
export function computeSelectionBarPosition({
  selectionRect,
  scale,
  position,
  viewportWidth,
  viewportHeight,
  barWidth = 340,
  barHeight = 48,
  leftInset = 0,
  rightInset = 0,
  topInset = 68,
  bottomInset = 88,
  gap = 12,
}: SelectionBarBoundsInput): SelectionBarPlacement {
  const screenCenterX = ((selectionRect.minX + selectionRect.maxX) / 2) * scale + position.x;
  const screenTopY = selectionRect.minY * scale + position.y;
  const screenBottomY = selectionRect.maxY * scale + position.y;

  const usableLeft = leftInset + EDGE_MARGIN_PX;
  const usableRight = Math.max(usableLeft + 120, viewportWidth - rightInset - EDGE_MARGIN_PX);
  const usableWidth = usableRight - usableLeft;
  const effectiveHalfWidth = Math.min(barWidth / 2, usableWidth / 2);

  const minCenterX = usableLeft + effectiveHalfWidth;
  const maxCenterX = Math.max(minCenterX, usableRight - effectiveHalfWidth);
  const left = Math.round(Math.min(Math.max(minCenterX, screenCenterX), maxCenterX));

  const minTopY = topInset + EDGE_MARGIN_PX;
  const maxTopY = Math.max(minTopY, viewportHeight - bottomInset - barHeight);

  const preferredAboveY = screenTopY - barHeight - gap;
  let flippedBelow = false;
  let rawTop = preferredAboveY;
  if (preferredAboveY < minTopY) {
    flippedBelow = true;
    rawTop = screenBottomY + gap;
  }
  const top = Math.round(Math.min(Math.max(minTopY, rawTop), maxTopY));

  return { left, top, flippedBelow };
}

export type SelectionFloatingBarProps = {
  selectedShapes: BoardShape[];
  defaultStyle: BoardStyle;
  scale: number;
  position: Point;
  t: Messages;
  leftInset?: number;
  rightInset?: number;
  topInset?: number;
  bottomInset?: number;
  hidden?: boolean;
  onStyleChange: (patch: Partial<BoardStyle>) => void;
  onCommand: (command: BoardCommand) => void;
  onDeselect?: () => void;
  onOpenOriginal?: () => void;
  onAiCluster?: () => void;
  onAiSynthesizeArticle?: () => void;
  onSendSelectionToArticle?: () => void;
  onExtractPdfSticky?: (pdfShape: Extract<BoardShape, { type: 'pdfPage' }>) => void;
  onConvertBookmarkToArticle?: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => void;
  onOpenMoreStyles?: () => void;
  onOpenAiSheet?: () => void;
};

const QUICK_SWATCHES = colors.slice(0, 6);

export function SelectionFloatingBar({
  selectedShapes,
  defaultStyle,
  scale,
  position,
  t,
  leftInset = 0,
  rightInset = 0,
  topInset = 68,
  bottomInset = 88,
  hidden = false,
  onStyleChange,
  onCommand,
  onDeselect,
  onOpenOriginal,
  onAiCluster,
  onAiSynthesizeArticle,
  onSendSelectionToArticle,
  onExtractPdfSticky,
  onConvertBookmarkToArticle,
  onOpenMoreStyles,
  onOpenAiSheet,
}: SelectionFloatingBarProps) {
  const viewport = useWorkspaceViewport();

  if (hidden || selectedShapes.length === 0) return null;

  const hasResource = selectedShapes.some(s => s.type === 'resource');
  const studioAction = onOpenOriginal && hasResource ? (
    <>
      <Button type="button" size="sm" className="shrink-0 gap-1.5 px-2 text-xs" title={t.openOriginal} aria-label={t.openOriginal} onClick={onOpenOriginal}>
        <ArrowUpRight size={16}/>{!viewport.isPhone && t.openOriginal}
      </Button>
      {!viewport.isTouch && <Button type="button" variant="ghost" size="icon-sm" title={t.unlinkResource} aria-label={t.unlinkResource} onClick={()=>onCommand('delete')}>
        <Unlink size={16}/>
      </Button>}
    </>
  ) : null;
  const allLocked = selectedShapes.every((shape) => Boolean(shape.locked));

  // Locked shape selection bar (Spec §3.4): centered 48px glass capsule with >=44px unlock button
  if (allLocked) {
    return (
      <div
        role="toolbar"
        aria-label={t.lockedShapeNotice}
        data-slot="locked-shape-unlock-bar"
        className="glass-panel fixed left-1/2 z-[50] flex h-12 -translate-x-1/2 items-center gap-3 rounded-full border border-[color:var(--line-strong)] px-3.5 animate-in fade-in-0 slide-in-from-bottom-2 duration-150"
        style={{ bottom: 'max(12px, var(--safe-bottom))' }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[color:var(--ink)]">
          <Lock size={14} className="shrink-0 text-[color:var(--muted-soft)]" />
          <span className="whitespace-nowrap">{t.lockedShapeNotice}</span>
        </span>
        <Button
          type="button"
          variant="outline"
          data-slot="locked-shape-unlock-button"
          className="min-h-11 rounded-full border-[rgba(var(--theme-rgb),0.35)] bg-[color:var(--theme-soft)] px-3.5 text-xs font-extrabold text-[color:var(--theme)] hover:bg-[rgba(var(--theme-rgb),0.14)]"
          onClick={() => onCommand('unlock')}
        >
          <LockOpen size={14} />
          <span>{t.lockedShapeUnlockAction}</span>
        </Button>
      </div>
    );
  }

  // Phone bottom-docked selection bar (Spec §3.4): replaces Companion Dock cleanly, zero keyboard dependency
  if (viewport.isPhone) {
    const actionBtnBase =
      'flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-[10px] px-1 text-[10px] font-bold transition-transform active:scale-95';
    const actionBtn = `${actionBtnBase} text-[color:var(--ink)]`;

    return (
      <div
        role="toolbar"
        aria-label={t.arrange}
        data-slot="phone-selection-bar"
        className="glass-panel fixed left-3 right-3 z-[50] flex h-14 items-center gap-1 rounded-[18px] px-1.5 animate-in fade-in-0 slide-in-from-bottom-2 duration-150"
        style={{ bottom: 'max(8px, var(--safe-bottom))' }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          data-slot="phone-selection-deselect"
          aria-label={t.selectionDeselectAction}
          title={t.selectionDeselectAction}
          onClick={() => onDeselect?.()}
          className="flex size-11 shrink-0 items-center justify-center rounded-[12px] text-[color:var(--muted-soft)] transition-transform active:scale-95 hover:text-[color:var(--ink)]"
        >
          <X size={18} />
        </button>

        <div className="h-6 w-px shrink-0 bg-[color:var(--line)]" />

        <div className="flex min-w-0 flex-1 items-center justify-between gap-0.5 overflow-x-auto">
          {studioAction}
          {hasResource && onSendSelectionToArticle && (
            <button type="button" className={actionBtn} onClick={onSendSelectionToArticle}>
              <FileText size={17} />
              <span className="leading-none">{t.sendSelectionToArticle}</span>
            </button>
          )}
          <button
            type="button"
            data-slot="phone-selection-style"
            onClick={() => onOpenMoreStyles?.()}
            className={actionBtn}
          >
            <Palette size={17} />
            <span className="leading-none">{t.style}</span>
          </button>

          <button
            type="button"
            data-slot="phone-selection-duplicate"
            onClick={() => onCommand('duplicate')}
            className={actionBtn}
          >
            <CopyPlus size={17} />
            <span className="leading-none">{t.selectionDuplicateAction}</span>
          </button>

          <button
            type="button"
            data-slot="phone-selection-copy"
            onClick={() => onCommand('copy')}
            className={actionBtn}
          >
            <Copy size={17} />
            <span className="leading-none">{t.selectionCopyAction}</span>
          </button>

          <button
            type="button"
            data-slot="phone-selection-ai"
            onClick={() => {
              if (onOpenAiSheet) onOpenAiSheet();
              else if (onAiSynthesizeArticle) onAiSynthesizeArticle();
            }}
            className={`${actionBtnBase} text-[color:var(--theme)]`}
          >
            <Sparkles size={17} />
            <span className="leading-none">AI</span>
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-slot="phone-selection-more"
                aria-label={t.selectionMoreAction}
                className={actionBtn}
              >
                <MoreHorizontal size={17} />
                <span className="leading-none">{t.selectionMoreAction}</span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" sideOffset={10} className="min-w-44 p-1.5">
              <DropdownMenuItem className="min-h-11 gap-2 px-3 text-sm font-semibold" onSelect={() => onCommand('cut')}>
                <Scissors size={16} />
                {t.commandLabels.cut}
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11 gap-2 px-3 text-sm font-semibold" onSelect={() => onCommand('bringToFront')}>
                <ArrowUpToLine size={16} />
                {t.commandLabels.bringToFront}
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11 gap-2 px-3 text-sm font-semibold" onSelect={() => onCommand('sendToBack')}>
                <ArrowDownToLine size={16} />
                {t.commandLabels.sendToBack}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="min-h-11 gap-2 px-3 text-sm font-semibold" onSelect={() => onCommand('lock')}>
                <Lock size={16} />
                {t.commandLabels.lock}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            data-slot="phone-selection-delete"
            onClick={() => onCommand('delete')}
            className={`${actionBtnBase} text-[#e11d48] hover:bg-rose-500/10 active:bg-rose-500/15 dark:text-rose-400`}
          >
            {onOpenOriginal?<Unlink size={17}/>:<Trash2 size={17} />}
            <span className="leading-none">{onOpenOriginal?t.unlinkResource:t.selectionDeleteAction}</span>
          </button>
        </div>
      </div>
    );
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of selectedShapes) {
    const rect = getBoardShapeRect(shape);
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
    maxY = Math.max(maxY, rect.y + rect.height);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : viewport.width;
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : viewport.height;

  const placement = computeSelectionBarPosition({
    selectionRect: { minX, minY, maxX, maxY },
    scale,
    position,
    viewportWidth,
    viewportHeight,
    barWidth: viewport.isTouch ? 420 : 360,
    barHeight: viewport.isTouch ? 52 : 44,
    leftInset,
    rightInset,
    topInset,
    bottomInset,
    gap: 12,
  });

  const { style } = selectionStyle(selectedShapes, defaultStyle);
  const hasFillable = selectedShapes.some((s) => isBoxShape(s) || s.type === 'sticky' || s.type === 'frame');
  const hasText = selectedShapes.some(isTextBearingShape);
  const hasConnector = selectedShapes.some((s) => s.type === 'connector');
  const hasNonFrame = selectedShapes.some((s) => s.type !== 'frame' && !s.locked);
  const textStickyCount = selectedShapes.filter((s) => isTextBearingShape(s) || s.type === 'bookmark' || s.type === 'pdfPage').length;
  const singlePdf = selectedShapes.length === 1 && selectedShapes[0].type === 'pdfPage' ? selectedShapes[0] : undefined;
  const singleBookmark = selectedShapes.length === 1 && selectedShapes[0].type === 'bookmark' ? selectedShapes[0] : undefined;
  const btnHitClass = viewport.isTouch ? 'min-h-11 min-w-11' : '';

  return (
    <div
      role="toolbar"
      aria-label={t.arrange}
      data-slot="selection-floating-bar"
      data-flipped-below={placement.flippedBelow ? 'true' : 'false'}
      style={{ left: `${placement.left}px`, top: `${placement.top}px` }}
      className="fixed z-[50] flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-xl p-1.5 glass-panel animate-in fade-in-0 zoom-in-95 duration-150"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {studioAction}
      {hasFillable ? (
        <div className="flex items-center gap-1 px-1">
          {QUICK_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={`${t.arrange}: ${t.fill} ${swatch}`}
              className={`flex shrink-0 items-center justify-center rounded-full ${
                viewport.isTouch ? 'size-9' : 'size-6'
              }`}
              onClick={() => onStyleChange({ fill: swatch })}
            >
              <span
                style={{ backgroundColor: swatch }}
                className={`block size-5 rounded-full border border-slate-300/80 transition-transform hover:scale-110 ${
                  style.fill === swatch ? 'ring-2 ring-[color:var(--theme)] ring-offset-1' : ''
                }`}
              />
            </button>
          ))}
        </div>
      ) : null}

      {hasText ? (
        <div className="flex items-center gap-0.5 border-l border-[color:var(--line)] pl-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={btnHitClass}
            title={`${t.fontSize} -`}
            onClick={() => onStyleChange({ fontSize: Math.max(12, (style.fontSize || 18) - 2) })}
          >
            A-
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className={btnHitClass}
            title={`${t.fontSize} +`}
            onClick={() => onStyleChange({ fontSize: Math.min(72, (style.fontSize || 18) + 2) })}
          >
            A+
          </Button>
        </div>
      ) : null}

      {hasConnector ? (
        <div className="flex items-center gap-0.5 border-l border-[color:var(--line)] pl-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title={`${t.connectorRoutingLabel}: ${t.routingStraight}`}
            aria-label={`${t.connectorRoutingLabel}: ${t.routingStraight}`}
            className={`${btnHitClass} ${style.connectorRouting === 'straight' ? 'text-[color:var(--theme)]' : ''}`}
            onClick={() => onStyleChange({ connectorRouting: 'straight' })}
          >
            <Minus size={14} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title={`${t.connectorRoutingLabel}: ${t.routingCurve}`}
            aria-label={`${t.connectorRoutingLabel}: ${t.routingCurve}`}
            className={`${btnHitClass} ${style.connectorRouting === 'curve' ? 'text-[color:var(--theme)]' : ''}`}
            onClick={() => onStyleChange({ connectorRouting: 'curve' })}
          >
            <Spline size={14} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title={`${t.connectorRoutingLabel}: ${t.routingElbow}`}
            aria-label={`${t.connectorRoutingLabel}: ${t.routingElbow}`}
            className={`${btnHitClass} ${style.connectorRouting === 'elbow' ? 'text-[color:var(--theme)]' : ''}`}
            onClick={() => onStyleChange({ connectorRouting: 'elbow' })}
          >
            <CornerDownRight size={14} />
          </Button>
        </div>
      ) : null}

      {hasNonFrame ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={`rounded-lg ${btnHitClass}`}
          title={`${t.commandLabels.frameSelection} (Shift+F)`}
          aria-label={t.commandLabels.frameSelection}
          onClick={() => onCommand('frameSelection')}
        >
          <Frame size={15} />
        </Button>
      ) : null}

      {onSendSelectionToArticle && (hasResource || textStickyCount > 0) ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={`gap-1 px-2 text-xs font-semibold ${viewport.isTouch ? 'h-11' : 'h-7'}`}
          title={t.sendSelectionToArticle}
          onClick={onSendSelectionToArticle}
        >
          <FileText size={13} />
          <span className="max-[640px]:hidden">{t.sendSelectionToArticle}</span>
        </Button>
      ) : null}

      {singlePdf && onExtractPdfSticky ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={`gap-1 px-2 text-xs font-semibold text-amber-700 ${viewport.isTouch ? 'h-11' : 'h-7'}`}
          onClick={() => onExtractPdfSticky(singlePdf)}
        >
          <StickyNote size={13} />
          <span>{t.extractPdfSticky}</span>
        </Button>
      ) : null}

      {singleBookmark && onConvertBookmarkToArticle ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={`gap-1 px-2 text-xs font-semibold text-[color:var(--theme)] ${viewport.isTouch ? 'h-11' : 'h-7'}`}
          onClick={() => onConvertBookmarkToArticle(singleBookmark)}
        >
          <FileText size={13} />
          <span>{t.bookmarkConvertArticle}</span>
        </Button>
      ) : null}

      {(onAiCluster || onAiSynthesizeArticle) && textStickyCount > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={`gap-1 px-2 text-xs font-bold text-[color:var(--theme)] ${viewport.isTouch ? 'h-11' : 'h-7'}`}
            >
              <Sparkles size={13} />
              <span>AI</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center">
            {onAiCluster ? (
              <DropdownMenuItem disabled={textStickyCount < 2} onSelect={() => onAiCluster()}>
                <GripHorizontal size={14} />
                {t.aiClusterStickies}
              </DropdownMenuItem>
            ) : null}
            {onAiSynthesizeArticle ? (
              <DropdownMenuItem onSelect={() => onAiSynthesizeArticle()}>
                <FileText size={14} />
                {t.aiSynthesizeArticle}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}

      {viewport.isTouch ? (
        <div className="flex items-center gap-0.5 border-l border-[color:var(--line)] pl-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-11 rounded-lg"
            title={t.commandLabels.duplicate}
            aria-label={t.commandLabels.duplicate}
            onClick={() => onCommand('duplicate')}
          >
            <CopyPlus size={16} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-11 rounded-lg text-[#e11d48] hover:bg-rose-500/10 hover:text-[#e11d48] active:bg-rose-500/15 dark:text-rose-400 dark:hover:text-rose-400"
            title={onOpenOriginal?t.unlinkResource:t.commandLabels.delete}
            aria-label={onOpenOriginal?t.unlinkResource:t.commandLabels.delete}
            onClick={() => onCommand('delete')}
          >
            {onOpenOriginal?<Unlink size={16}/>:<Trash2 size={16} />}
          </Button>
        </div>
      ) : null}

      {onOpenMoreStyles && !viewport.isDesktop ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={`rounded-lg ${btnHitClass}`}
          title={t.moreStyles}
          aria-label={t.moreStyles}
          onClick={onOpenMoreStyles}
        >
          <MoreHorizontal size={16} />
        </Button>
      ) : null}
    </div>
  );
}
