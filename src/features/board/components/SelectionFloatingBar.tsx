import { CornerDownRight, FileText, Frame, GripHorizontal, Minus, MoreHorizontal, Sparkles, Spline, StickyNote } from 'lucide-react';
import { colors } from '@/boardData';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { Messages } from '@/i18n';
import type { BoardShape, BoardStyle, Point } from '@/types';
import type { BoardCommand } from '../canvasShortcuts';
import { getBoardShapeRect } from '../boardVisibility';
import { selectionStyle } from '../shapeStyle';
import { isBoxShape, isTextBearingShape } from '../shapeKinds';

export type SelectionFloatingBarProps = {
  selectedShapes: BoardShape[];
  defaultStyle: BoardStyle;
  scale: number;
  position: Point;
  t: Messages;
  rightInset?: number;
  hidden?: boolean;
  onStyleChange: (patch: Partial<BoardStyle>) => void;
  onCommand: (command: BoardCommand) => void;
  onAiCluster?: () => void;
  onAiSynthesizeArticle?: () => void;
  onSendSelectionToArticle?: () => void;
  onExtractPdfSticky?: (pdfShape: Extract<BoardShape, { type: 'pdfPage' }>) => void;
  onConvertBookmarkToArticle?: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => void;
  onOpenMoreStyles?: () => void;
};

const QUICK_SWATCHES = colors.slice(0, 6);

export function SelectionFloatingBar({
  selectedShapes,
  defaultStyle,
  scale,
  position,
  t,
  rightInset = 0,
  hidden = false,
  onStyleChange,
  onCommand,
  onAiCluster,
  onAiSynthesizeArticle,
  onSendSelectionToArticle,
  onExtractPdfSticky,
  onConvertBookmarkToArticle,
  onOpenMoreStyles,
}: SelectionFloatingBarProps) {
  if (hidden || selectedShapes.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  for (const shape of selectedShapes) {
    const rect = getBoardShapeRect(shape);
    minX = Math.min(minX, rect.x);
    minY = Math.min(minY, rect.y);
    maxX = Math.max(maxX, rect.x + rect.width);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const availableWidth = Math.max(320, window.innerWidth - rightInset);
  const screenCenterX = ((minX + maxX) / 2) * scale + position.x;
  const screenTopY = minY * scale + position.y;
  const clampedX = Math.min(Math.max(180, screenCenterX), availableWidth - 180);
  const clampedY = Math.min(Math.max(76, screenTopY - 52), window.innerHeight - 96);

  const { style } = selectionStyle(selectedShapes, defaultStyle);
  const hasFillable = selectedShapes.some((s) => isBoxShape(s) || s.type === 'sticky' || s.type === 'frame');
  const hasText = selectedShapes.some(isTextBearingShape);
  const hasConnector = selectedShapes.some((s) => s.type === 'connector');
  const hasNonFrame = selectedShapes.some((s) => s.type !== 'frame' && !s.locked);
  const textStickyCount = selectedShapes.filter((s) => isTextBearingShape(s) || s.type === 'bookmark' || s.type === 'pdfPage').length;
  const singlePdf = selectedShapes.length === 1 && selectedShapes[0].type === 'pdfPage' ? selectedShapes[0] : undefined;
  const singleBookmark = selectedShapes.length === 1 && selectedShapes[0].type === 'bookmark' ? selectedShapes[0] : undefined;

  return (
    <div
      role="toolbar"
      aria-label={t.arrange}
      style={{ left: `${Math.round(clampedX)}px`, top: `${Math.round(clampedY)}px` }}
      className="fixed z-50 flex -translate-x-1/2 items-center gap-1 rounded-xl p-1.5 glass-panel animate-in fade-in-0 zoom-in-95 duration-150"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {hasFillable ? (
        <div className="flex items-center gap-1 px-1">
          {QUICK_SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={`${t.arrange}: ${t.fill} ${swatch}`}
              style={{ backgroundColor: swatch }}
              className={`size-5 rounded-full border border-slate-300/80 transition-transform hover:scale-110 ${
                style.fill === swatch ? 'ring-2 ring-[color:var(--theme)] ring-offset-1' : ''
              }`}
              onClick={() => onStyleChange({ fill: swatch })}
            />
          ))}
        </div>
      ) : null}

      {hasText ? (
        <div className="flex items-center gap-0.5 border-l border-slate-200/70 pl-1 dark:border-slate-800">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title={`${t.fontSize} -`}
            onClick={() => onStyleChange({ fontSize: Math.max(12, (style.fontSize || 18) - 2) })}
          >
            A-
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title={`${t.fontSize} +`}
            onClick={() => onStyleChange({ fontSize: Math.min(72, (style.fontSize || 18) + 2) })}
          >
            A+
          </Button>
        </div>
      ) : null}

      {hasConnector ? (
        <div className="flex items-center gap-0.5 border-l border-slate-200/70 pl-1 dark:border-slate-800">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            title={`${t.connectorRoutingLabel}: ${t.routingStraight}`}
            aria-label={`${t.connectorRoutingLabel}: ${t.routingStraight}`}
            className={style.connectorRouting === 'straight' ? 'text-[color:var(--theme)]' : ''}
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
            className={style.connectorRouting === 'curve' ? 'text-[color:var(--theme)]' : ''}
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
            className={style.connectorRouting === 'elbow' ? 'text-[color:var(--theme)]' : ''}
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
          className="rounded-lg"
          title={`${t.commandLabels.frameSelection} (Shift+F)`}
          aria-label={t.commandLabels.frameSelection}
          onClick={() => onCommand('frameSelection')}
        >
          <Frame size={15} />
        </Button>
      ) : null}

      {onSendSelectionToArticle && textStickyCount > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-xs font-semibold"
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
          className="h-7 gap-1 px-2 text-xs font-semibold text-amber-700"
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
          className="h-7 gap-1 px-2 text-xs font-semibold text-[color:var(--theme)]"
          onClick={() => onConvertBookmarkToArticle(singleBookmark)}
        >
          <FileText size={13} />
          <span>{t.bookmarkConvertArticle}</span>
        </Button>
      ) : null}

      {(onAiCluster || onAiSynthesizeArticle) && textStickyCount > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs font-bold text-[color:var(--theme)]">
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

      {onOpenMoreStyles ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="rounded-lg min-[1051px]:hidden"
          title={t.moreStyles}
          aria-label={t.moreStyles}
          onClick={onOpenMoreStyles}
        >
          <MoreHorizontal size={15} />
        </Button>
      ) : null}
    </div>
  );
}
