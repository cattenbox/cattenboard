import {
  ArrowRight,
  Circle,
  Diamond,
  Eraser,
  FileText,
  Frame,
  Hand,
  ImagePlus,
  Lock,
  LockOpen,
  MessageSquarePlus,
  Minus,
  MousePointer2,
  PenLine,
  Redo2,
  Sparkles,
  Square,
  SquareDashedMousePointer,
  StickyNote,
  Type,
  Undo2,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '../i18n';
import type { Tool } from '../types';
import { TOOL_LOCK_SHORTCUT, TOOL_SHORTCUTS } from '@/features/board/canvasShortcuts';

type ToolbarProps = {
  activeTool: Tool;
  t: Messages;
  onToolChange: (tool: Tool) => void;
  toolLocked: boolean;
  onToolLockChange: (locked: boolean) => void;
  onImageInsert: () => void;
  onArticleInsert: () => void;
  readOnly?: boolean;
  canComment?: boolean;
  placingComment?: boolean;
  onTogglePlacingComment?: () => void;
  onAIGenerateBoard?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
};

const tools: Array<{ id: Tool; icon: ComponentType<{ size?: number }> }> = [
  { id: 'select', icon: MousePointer2 },
  { id: 'marquee', icon: SquareDashedMousePointer },
  { id: 'hand', icon: Hand },
  { id: 'frame', icon: Frame },
  { id: 'pen', icon: PenLine },
  { id: 'rectangle', icon: Square },
  { id: 'ellipse', icon: Circle },
  { id: 'diamond', icon: Diamond },
  { id: 'sticky', icon: StickyNote },
  { id: 'text', icon: Type },
  { id: 'connector', icon: ArrowRight },
  { id: 'line', icon: Minus },
  { id: 'eraser', icon: Eraser },
];

const PAD_SHAPE_TOOLS: Array<{ id: Tool; icon: ComponentType<{ size?: number }> }> = [
  { id: 'rectangle', icon: Square },
  { id: 'ellipse', icon: Circle },
  { id: 'diamond', icon: Diamond },
  { id: 'frame', icon: Frame },
];

export function Toolbar({
  activeTool,
  t,
  onToolChange,
  toolLocked,
  onToolLockChange,
  onImageInsert,
  onArticleInsert,
  readOnly = false,
  canComment = false,
  placingComment = false,
  onTogglePlacingComment,
  onAIGenerateBoard,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: ToolbarProps) {
  const viewport = useWorkspaceViewport();

  // Phone (<640px) uses PhoneCompanionDock in Slot 4 instead of Toolbar
  if (viewport.isPhone) {
    return null;
  }

  // ── Pad Portrait (640–1023px): Centered Bottom Floating Glass Creation Bar ──
  if (viewport.isPadPortrait) {
    const btnSize = viewport.isTouch ? 'size-11' : 'size-8';
    const isShapeActive =
      activeTool === 'rectangle' ||
      activeTool === 'ellipse' ||
      activeTool === 'diamond' ||
      activeTool === 'frame';

    const renderPadToolButton = (
      id: Tool,
      Icon: ComponentType<{ size?: number }>,
    ) => {
      const label = t.tools[id];
      const isActive = !placingComment && (readOnly ? id === 'hand' : activeTool === id);
      return (
        <button
          key={id}
          type="button"
          data-slot={`pad-tool-${id}`}
          title={label}
          aria-label={label}
          aria-pressed={isActive}
          onClick={() => onToolChange(id)}
          className={`flex shrink-0 items-center justify-center rounded-[10px] transition-transform active:scale-95 ${btnSize} ${
            isActive
              ? 'border border-[rgba(var(--theme-rgb),0.25)] bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
              : 'text-[color:var(--ink)] hover:text-[color:var(--theme)]'
          }`}
        >
          <Icon size={18} />
        </button>
      );
    };

    return (
      <aside
        aria-label={t.drawingTools}
        data-slot="pad-portrait-toolbar"
        data-readonly={readOnly ? 'true' : 'false'}
        className="glass-panel fixed left-1/2 z-[50] flex h-[54px] max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-[16px] px-1.5 [scrollbar-width:none]"
        style={{ bottom: 'max(12px, var(--safe-bottom))' }}
      >
        {readOnly ? (
          renderPadToolButton('hand', Hand)
        ) : (
          <>
            {renderPadToolButton('select', MousePointer2)}
            {renderPadToolButton('marquee', SquareDashedMousePointer)}
            {renderPadToolButton('pen', PenLine)}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-slot="pad-tool-shapes"
                  title={t.padShapesGroup}
                  aria-label={t.padShapesGroup}
                  aria-pressed={isShapeActive}
                  className={`flex shrink-0 items-center justify-center rounded-[10px] transition-transform active:scale-95 ${btnSize} ${
                    isShapeActive
                      ? 'border border-[rgba(var(--theme-rgb),0.25)] bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
                      : 'text-[color:var(--ink)] hover:text-[color:var(--theme)]'
                  }`}
                >
                  <Square size={18} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" side="top" sideOffset={10} className="min-w-40 p-1.5">
                {PAD_SHAPE_TOOLS.map(({ id, icon: ShapeIcon }) => (
                  <DropdownMenuItem
                    key={id}
                    className="min-h-11 gap-2 px-3 text-sm font-semibold"
                    onSelect={() => onToolChange(id)}
                  >
                    <ShapeIcon size={16} />
                    <span>{t.tools[id]}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            {renderPadToolButton('connector', ArrowRight)}
            {renderPadToolButton('sticky', StickyNote)}
            {renderPadToolButton('text', Type)}

            <button
              type="button"
              title={t.insertImage}
              aria-label={t.insertImage}
              onClick={onImageInsert}
              className={`flex shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 hover:text-[color:var(--theme)] ${btnSize}`}
            >
              <ImagePlus size={18} />
            </button>
          </>
        )}

        {canComment && onTogglePlacingComment ? (
          <button
            type="button"
            data-slot="toolbar-comment-pin-button"
            title={t.placeCommentPin}
            aria-label={t.placeCommentPin}
            aria-pressed={placingComment}
            onClick={onTogglePlacingComment}
            className={`flex shrink-0 items-center justify-center rounded-[10px] transition-transform active:scale-95 ${btnSize} ${
              placingComment
                ? 'border border-[rgba(var(--theme-rgb),0.25)] bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
                : 'text-[color:var(--ink)] hover:text-[color:var(--theme)]'
            }`}
          >
            <MessageSquarePlus size={18} />
          </button>
        ) : null}

        {!readOnly && onAIGenerateBoard ? (
          <button
            type="button"
            title={t.aiGenerateBoard}
            aria-label={t.aiGenerateBoard}
            onClick={onAIGenerateBoard}
            className={`flex shrink-0 items-center justify-center rounded-[10px] text-[color:var(--theme)] transition-transform active:scale-95 hover:bg-[color:var(--theme-soft)] ${btnSize}`}
          >
            <Sparkles size={18} />
          </button>
        ) : null}

        {!readOnly && (onUndo || onRedo) ? (
          <>
            <div className="mx-0.5 h-6 w-px shrink-0 bg-[color:var(--line)]" />
            {onUndo ? (
              <button
                type="button"
                title={t.undo}
                aria-label={t.undo}
                disabled={!canUndo}
                onClick={onUndo}
                className={`flex shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-35 ${btnSize}`}
              >
                <Undo2 size={17} />
              </button>
            ) : null}
            {onRedo ? (
              <button
                type="button"
                title={t.redo}
                aria-label={t.redo}
                disabled={!canRedo}
                onClick={onRedo}
                className={`flex shrink-0 items-center justify-center rounded-[10px] text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-35 ${btnSize}`}
              >
                <Redo2 size={17} />
              </button>
            ) : null}
          </>
        ) : null}
      </aside>
    );
  }

  // ── Pad Landscape (1024–1279px) & Desktop (>=1280px): Left Vertical Glass Strip ──
  const visibleTools = readOnly ? tools.filter((tool) => tool.id === 'hand') : tools;
  const isPadLandscape = viewport.isPadLandscape;
  const itemBoxClass = isPadLandscape && viewport.isTouch ? 'size-11' : 'size-9';
  const asideClass = isPadLandscape
    ? 'fixed left-3 top-[calc(50%+24px)] -translate-y-1/2 z-[50] flex max-h-[calc(100dvh-196px)] w-[56px] flex-col items-center gap-1 overflow-y-auto overflow-x-hidden rounded-[14px] p-1.5 [scrollbar-width:none] glass-panel'
    : 'fixed left-4 top-[104px] z-[50] flex max-h-[calc(100vh-170px)] w-[52px] flex-col gap-1.5 overflow-y-auto overflow-x-hidden rounded-xl p-1.5 [scrollbar-width:none] glass-panel';

  return (
    <aside
      className={asideClass}
      aria-label={t.drawingTools}
      data-slot={isPadLandscape ? 'pad-landscape-toolbar' : 'desktop-toolbar'}
      data-readonly={readOnly ? 'true' : 'false'}
    >
      {visibleTools.map((tool) => {
        const Icon = tool.icon;
        const label = t.tools[tool.id];
        const isActive = readOnly ? tool.id === 'hand' : activeTool === tool.id;

        return (
          <div key={tool.id} className={`relative shrink-0 ${itemBoxClass}`}>
            {isActive && (
              <motion.div
                layoutId="activeToolBg"
                className="absolute inset-0 rounded-lg bg-[rgba(var(--theme-rgb),0.10)] border border-[rgba(var(--theme-rgb),0.2)] dark:bg-[rgba(var(--theme-rgb),0.18)]"
                transition={{ type: 'spring', stiffness: 450, damping: 30 }}
              />
            )}
            <motion.div
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.94 }}
              className="size-full"
            >
              <Button
                variant="ghost"
                size="icon"
                className={`size-full rounded-lg text-slate-700 dark:text-slate-350 hover:bg-transparent hover:text-[color:var(--theme)] ${isActive ? 'text-[color:var(--theme)] dark:text-[color:var(--theme)] bg-transparent hover:bg-transparent hover:text-[color:var(--theme-dark)]' : ''}`}
                type="button"
                draggable={tool.id !== 'select' && tool.id !== 'marquee' && tool.id !== 'hand' && tool.id !== 'eraser'}
                title={`${label} (${TOOL_SHORTCUTS[tool.id]})`}
                aria-label={label}
                aria-keyshortcuts={TOOL_SHORTCUTS[tool.id]}
                onClick={() => onToolChange(tool.id)}
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'copy';
                  event.dataTransfer.setData('application/x-whiteboard-tool', tool.id);
                }}
              >
                <Icon size={18} />
              </Button>
            </motion.div>
          </div>
        );
      })}

      {!readOnly ? (
        <>
          <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }} className={`shrink-0 ${itemBoxClass}`}>
            <Button
              className={`size-full rounded-lg hover:bg-transparent hover:text-[color:var(--theme)] ${toolLocked ? 'text-[color:var(--theme)]' : 'text-slate-400 dark:text-slate-500'}`}
              variant="ghost"
              size="icon"
              type="button"
              title={`${t.toolLock} (${TOOL_LOCK_SHORTCUT})`}
              aria-label={t.toolLock}
              aria-pressed={toolLocked}
              aria-keyshortcuts={TOOL_LOCK_SHORTCUT}
              onClick={() => onToolLockChange(!toolLocked)}
            >
              {toolLocked ? <Lock size={16} /> : <LockOpen size={16} />}
            </Button>
          </motion.div>

          <div className="my-1 h-px w-full shrink-0 bg-slate-200 dark:bg-slate-800" />

          <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }} className={`shrink-0 ${itemBoxClass}`}>
            <Button className="size-full rounded-lg text-slate-700 dark:text-slate-350 hover:bg-transparent hover:text-[color:var(--theme)]" variant="ghost" size="icon" type="button" title={t.insertImage} aria-label={t.insertImage} onClick={onImageInsert}>
              <ImagePlus size={18} />
            </Button>
          </motion.div>
          <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }} className={`shrink-0 ${itemBoxClass}`}>
            <Button className="size-full rounded-lg text-slate-700 dark:text-slate-355 hover:bg-transparent hover:text-[color:var(--theme)]" variant="ghost" size="icon" type="button" title={t.insertArticle} aria-label={t.insertArticle} onClick={onArticleInsert}>
              <FileText size={18} />
            </Button>
          </motion.div>
        </>
      ) : null}

      {canComment && onTogglePlacingComment ? (
        <>
          <div className="my-1 h-px w-full shrink-0 bg-slate-200 dark:bg-slate-800" />
          <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }} className={`shrink-0 ${itemBoxClass}`}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-slot="toolbar-comment-pin-button"
              title={t.placeCommentPin}
              aria-label={t.placeCommentPin}
              aria-pressed={placingComment}
              onClick={onTogglePlacingComment}
              className={`size-full rounded-lg hover:bg-transparent hover:text-[color:var(--theme)] ${
                placingComment
                  ? 'border border-[rgba(var(--theme-rgb),0.25)] bg-[rgba(var(--theme-rgb),0.12)] text-[color:var(--theme)]'
                  : 'text-slate-700 dark:text-slate-300'
              }`}
            >
              <MessageSquarePlus size={18} />
            </Button>
          </motion.div>
        </>
      ) : null}
    </aside>
  );
}
