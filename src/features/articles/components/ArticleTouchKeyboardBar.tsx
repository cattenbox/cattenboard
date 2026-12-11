import type { CSSProperties } from 'react';
import { useEffect, useState } from 'react';
import type { Editor } from '@tiptap/core';
import {
  Bold,
  CheckSquare,
  ChevronDown,
  Code,
  Code2,
  ImagePlus,
  Italic,
  Link as LinkIcon,
  List as ListIcon,
  ListOrdered,
  Plus,
  Quote,
  Redo2,
  Sparkles,
  Strikethrough,
  Undo2,
} from 'lucide-react';
import type { WorkspaceViewportState } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '@/i18n';
import { cn } from '@/lib/utils';

export function shouldUseTouchArticleWriting(
  viewport: Pick<WorkspaceViewportState, 'inputMode' | 'tier'>,
): boolean {
  return viewport.inputMode === 'touch' || viewport.tier === 'phone' || viewport.tier === 'pad-portrait';
}

export function computeKeyboardAvoidingCardStyle(
  keyboardAvoiding: boolean,
  fallback: { x: number; y: number; width: number; maxHeight: number },
): CSSProperties {
  if (keyboardAvoiding) {
    return {
      left: '12px',
      right: '12px',
      bottom: 'calc(var(--keyboard-inset, 0px) + var(--kb-accessory-h, 44px) + 8px)',
      maxHeight: 'min(280px, calc(var(--visual-viewport-h, 100dvh) - 130px))',
    };
  }
  return {
    left: fallback.x,
    top: fallback.y,
    width: fallback.width,
    maxHeight: fallback.maxHeight,
  };
}

export type ArticleTouchKeyboardBarProps = {
  editor: Editor;
  visible: boolean;
  disabled?: boolean;
  t: Messages;
  onOpenSlashMenu: () => void;
  onAiRewrite: () => void;
  onOpenImageInsert: () => void;
  onOpenLinkPopover: () => void;
  onDismissKeyboard: () => void;
};

type FormatSnapshot = {
  h1: boolean;
  h2: boolean;
  h3: boolean;
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  bulletList: boolean;
  orderedList: boolean;
  taskList: boolean;
  blockquote: boolean;
  codeBlock: boolean;
  link: boolean;
  canUndo: boolean;
  canRedo: boolean;
};

function readTouchFormatSnapshot(editor: Editor): FormatSnapshot {
  const safeIsActive = (name: string, attrs?: Record<string, unknown>) => {
    try {
      return Boolean(editor.isActive?.(name, attrs));
    } catch {
      return false;
    }
  };
  const safeCan = (fn: () => boolean) => {
    try {
      return Boolean(fn());
    } catch {
      return false;
    }
  };
  return {
    h1: safeIsActive('heading', { level: 1 }),
    h2: safeIsActive('heading', { level: 2 }),
    h3: safeIsActive('heading', { level: 3 }),
    bold: safeIsActive('bold'),
    italic: safeIsActive('italic'),
    strike: safeIsActive('strike'),
    code: safeIsActive('code'),
    bulletList: safeIsActive('bulletList'),
    orderedList: safeIsActive('orderedList'),
    taskList: safeIsActive('taskList'),
    blockquote: safeIsActive('blockquote'),
    codeBlock: safeIsActive('codeBlock'),
    link: safeIsActive('link'),
    canUndo: safeCan(() => Boolean(editor.can?.().undo?.())),
    canRedo: safeCan(() => Boolean(editor.can?.().redo?.())),
  };
}

const preventBlur = (event: React.MouseEvent | React.PointerEvent) => {
  event.preventDefault();
};

export function ArticleTouchKeyboardBar({
  editor,
  visible,
  disabled = false,
  t,
  onOpenSlashMenu,
  onAiRewrite,
  onOpenImageInsert,
  onOpenLinkPopover,
  onDismissKeyboard,
}: ArticleTouchKeyboardBarProps) {
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!editor || typeof editor.on !== 'function') return undefined;
    const bump = () => setTick((v) => v + 1);
    editor.on('selectionUpdate', bump);
    editor.on('transaction', bump);
    return () => {
      editor.off?.('selectionUpdate', bump);
      editor.off?.('transaction', bump);
    };
  }, [editor]);

  if (!visible) return null;

  const fmt = readTouchFormatSnapshot(editor);

  const toggleTaskList = () => {
    if (fmt.taskList) {
      editor.chain().focus().liftListItem('taskItem').run();
      return;
    }
    const { from, to } = editor.state.selection;
    const selectedText = editor.state.doc.textBetween(from, to, ' ').trim();
    editor
      .chain()
      .focus()
      .deleteSelection()
      .insertContent({
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: selectedText ? [{ type: 'text', text: selectedText }] : undefined }],
          },
        ],
      })
      .run();
  };

  const formatButtons: Array<{
    id: string;
    label: string;
    active: boolean;
    content: React.ReactNode;
    onAction: () => void;
  }> = [
    {
      id: 'h1',
      label: t.commandHeading1,
      active: fmt.h1,
      content: <span className="text-xs font-extrabold">H1</span>,
      onAction: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      id: 'h2',
      label: t.commandHeading2,
      active: fmt.h2,
      content: <span className="text-xs font-extrabold">H2</span>,
      onAction: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    },
    {
      id: 'h3',
      label: t.commandHeading3,
      active: fmt.h3,
      content: <span className="text-xs font-extrabold">H3</span>,
      onAction: () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
    },
    {
      id: 'bold',
      label: t.formatBold,
      active: fmt.bold,
      content: <Bold size={16} strokeWidth={2.5} />,
      onAction: () => editor.chain().focus().toggleBold().run(),
    },
    {
      id: 'italic',
      label: t.formatItalic,
      active: fmt.italic,
      content: <Italic size={16} />,
      onAction: () => editor.chain().focus().toggleItalic().run(),
    },
    {
      id: 'strike',
      label: t.formatStrike,
      active: fmt.strike,
      content: <Strikethrough size={16} />,
      onAction: () => editor.chain().focus().toggleStrike().run(),
    },
    {
      id: 'code',
      label: t.formatInlineCode,
      active: fmt.code,
      content: <Code size={16} />,
      onAction: () => editor.chain().focus().toggleCode().run(),
    },
    {
      id: 'bullet',
      label: t.commandBulletedList,
      active: fmt.bulletList,
      content: <ListIcon size={16} />,
      onAction: () => editor.chain().focus().toggleBulletList().run(),
    },
    {
      id: 'ordered',
      label: t.commandNumberedList,
      active: fmt.orderedList,
      content: <ListOrdered size={16} />,
      onAction: () => editor.chain().focus().toggleOrderedList().run(),
    },
    {
      id: 'task',
      label: t.commandTaskList,
      active: fmt.taskList,
      content: <CheckSquare size={16} />,
      onAction: toggleTaskList,
    },
    {
      id: 'quote',
      label: t.commandQuote,
      active: fmt.blockquote,
      content: <Quote size={16} />,
      onAction: () => editor.chain().focus().toggleBlockquote().run(),
    },
    {
      id: 'codeBlock',
      label: t.commandCode,
      active: fmt.codeBlock,
      content: <Code2 size={16} />,
      onAction: () => editor.chain().focus().toggleCodeBlock().run(),
    },
    {
      id: 'image',
      label: t.commandImage,
      active: false,
      content: <ImagePlus size={16} />,
      onAction: onOpenImageInsert,
    },
    {
      id: 'link',
      label: t.setLink,
      active: fmt.link,
      content: <LinkIcon size={16} />,
      onAction: onOpenLinkPopover,
    },
  ];

  return (
    <div
      role="toolbar"
      aria-label={t.articleActions}
      data-slot="article-touch-keyboard-bar"
      style={{
        bottom: 'max(var(--keyboard-inset, 0px), var(--safe-bottom, 0px))',
        height: 'var(--kb-accessory-h, 44px)',
        backdropFilter: 'blur(var(--glass-blur, 12px))',
      }}
      className="fixed inset-x-0 z-[120] flex flex-nowrap items-center border-t border-[color:var(--line)] bg-[color:var(--glass-bg)] text-[color:var(--ink)] select-none"
    >
      {/* Zone 1: Left Fixed (+ Insert & AI Rewrite) */}
      <div
        data-slot="kb-bar-left"
        className="flex h-full shrink-0 items-center border-r border-[color:var(--line)] pr-1.5"
      >
        <button
          type="button"
          data-slot="kb-bar-insert-button"
          title={t.articleInsertBlock}
          aria-label={t.articleInsertBlock}
          disabled={disabled}
          onMouseDown={preventBlur}
          onClick={onOpenSlashMenu}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-40"
        >
          <span className="grid size-9 place-items-center rounded-[10px] hover:bg-[color:var(--surface-hover)]">
            <Plus size={18} strokeWidth={2.25} />
          </span>
        </button>

        <button
          type="button"
          data-slot="kb-bar-ai-rewrite-button"
          title={t.articleAiRewrite}
          aria-label={t.articleAiRewrite}
          disabled={disabled}
          onMouseDown={preventBlur}
          onClick={onAiRewrite}
          className="flex min-h-11 min-w-[68px] shrink-0 cursor-pointer items-center justify-center px-0.5 transition-transform active:scale-95 disabled:opacity-40"
        >
          <span className="inline-flex h-[30px] items-center gap-1 rounded-full bg-[color:var(--theme-soft)] px-2.5 text-[12px] font-bold text-[color:var(--theme)]">
            <Sparkles size={12} className="shrink-0" />
            <span className="whitespace-nowrap">{t.articleAiRewrite}</span>
          </span>
        </button>
      </div>

      {/* Zone 2: Center Horizontal Scroll Format Strip with 16px Fade Masks */}
      <div data-slot="kb-bar-center" className="relative h-full min-w-0 flex-1 overflow-hidden">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 z-[10] w-4 bg-gradient-to-r from-[color:var(--glass-bg)] to-transparent"
        />
        <div className="no-scrollbar flex h-full items-center overflow-x-auto px-2">
          {formatButtons.map((item) => (
            <button
              key={item.id}
              type="button"
              data-slot={`kb-format-${item.id}`}
              title={item.label}
              aria-label={item.label}
              aria-pressed={item.active}
              disabled={disabled}
              onMouseDown={preventBlur}
              onClick={item.onAction}
              className="flex h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center transition-transform active:scale-95 disabled:opacity-40"
            >
              <span
                className={cn(
                  'grid h-9 min-w-[38px] place-items-center rounded-[10px] px-1.5 transition-colors',
                  item.active
                    ? 'bg-[color:var(--theme-soft)] text-[color:var(--theme)]'
                    : 'text-[color:var(--ink)] hover:bg-[color:var(--surface-hover)]',
                )}
              >
                {item.content}
              </span>
            </button>
          ))}
        </div>
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-[10] w-4 bg-gradient-to-l from-[color:var(--glass-bg)] to-transparent"
        />
      </div>

      {/* Zone 3: Right Fixed (Undo, Redo, Dismiss Keyboard — 3 x 44px = 132px) */}
      <div
        data-slot="kb-bar-right"
        className="flex h-full w-[132px] shrink-0 items-center border-l border-[color:var(--line)]"
      >
        <button
          type="button"
          data-slot="kb-bar-undo-button"
          title={t.undo}
          aria-label={t.undo}
          disabled={disabled || !fmt.canUndo}
          onMouseDown={preventBlur}
          onClick={() => editor.chain().focus().undo().run()}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-35"
        >
          <Undo2 size={16} />
        </button>

        <button
          type="button"
          data-slot="kb-bar-redo-button"
          title={t.redo}
          aria-label={t.redo}
          disabled={disabled || !fmt.canRedo}
          onMouseDown={preventBlur}
          onClick={() => editor.chain().focus().redo().run()}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-35"
        >
          <Redo2 size={16} />
        </button>

        <button
          type="button"
          data-slot="kb-bar-dismiss-button"
          title={t.articleDismissKeyboard}
          aria-label={t.articleDismissKeyboard}
          onMouseDown={preventBlur}
          onClick={onDismissKeyboard}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center text-[color:var(--muted-soft)] transition-transform active:scale-95 hover:text-[color:var(--ink)]"
        >
          <ChevronDown size={18} />
        </button>
      </div>
    </div>
  );
}
