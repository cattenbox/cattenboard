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
  MessageSquarePlus,
  Minus,
  LockOpen,
  MousePointer2,
  PenLine,
  Square,
  StickyNote,
  Type,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/button';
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
};

const tools: Array<{ id: Tool; icon: ComponentType<{ size?: number }> }> = [
  { id: 'select', icon: MousePointer2 },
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
}: ToolbarProps) {
  const visibleTools = readOnly ? tools.filter((tool) => tool.id === 'hand') : tools;

  return (
    <aside className="fixed left-4 top-[104px] z-50 flex max-h-[calc(100vh-170px)] w-[52px] flex-col gap-1.5 overflow-y-auto overflow-x-hidden rounded-xl p-1.5 [scrollbar-width:none] max-[1050px]:top-[88px] glass-panel" aria-label={t.drawingTools} data-readonly={readOnly ? 'true' : 'false'}>
      {visibleTools.map((tool) => {
        const Icon = tool.icon;
        const label = t.tools[tool.id];
        const isActive = readOnly ? tool.id === 'hand' : activeTool === tool.id;

        return (
          <div key={tool.id} className="relative size-9">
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
                draggable={tool.id !== 'select' && tool.id !== 'hand' && tool.id !== 'eraser'}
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
          <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }} className="size-9">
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

          <div className="my-1 h-px bg-slate-200 dark:bg-slate-800" />

          <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }} className="size-9">
            <Button className="size-full rounded-lg text-slate-700 dark:text-slate-350 hover:bg-transparent hover:text-[color:var(--theme)]" variant="ghost" size="icon" type="button" title={t.insertImage} aria-label={t.insertImage} onClick={onImageInsert}>
              <ImagePlus size={18} />
            </Button>
          </motion.div>
          <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }} className="size-9">
            <Button className="size-full rounded-lg text-slate-700 dark:text-slate-355 hover:bg-transparent hover:text-[color:var(--theme)]" variant="ghost" size="icon" type="button" title={t.insertArticle} aria-label={t.insertArticle} onClick={onArticleInsert}>
              <FileText size={18} />
            </Button>
          </motion.div>
        </>
      ) : null}

      {canComment && onTogglePlacingComment ? (
        <>
          <div className="my-1 h-px bg-slate-200 dark:bg-slate-800" />
          <motion.div whileHover={{ scale: 1.08 }} whileTap={{ scale: 0.94 }} className="size-9">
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
