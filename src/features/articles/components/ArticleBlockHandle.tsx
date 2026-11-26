import type { Editor } from '@tiptap/core';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Code2,
  Copy,
  GripVertical,
  Heading1,
  Heading2,
  Heading3,
  List as ListIcon,
  ListOrdered,
  MessageSquare,
  Pilcrow,
  Plus,
  Quote,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Messages } from '@/i18n';
import { useDismiss } from '../useDismiss';

type HoveredBlockInfo = {
  index: number;
  pos: number;
  nodeSize: number;
  top: number;
};

type ArticleBlockHandleProps = {
  editor: Editor;
  surfaceWrapperRef: RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  t: Messages;
};

export function resolveTopLevelBlockAtIndex(editor: Editor, index: number): { pos: number; nodeSize: number } | null {
  const doc = editor.state.doc;
  if (index < 0 || index >= doc.childCount) return null;
  let pos = 0;
  for (let i = 0; i < index; i += 1) {
    pos += doc.child(i).nodeSize;
  }
  return { pos, nodeSize: doc.child(index).nodeSize };
}

export function ArticleBlockHandle({ editor, surfaceWrapperRef, disabled = false, t }: ArticleBlockHandleProps) {
  const [hovered, setHovered] = useState<HoveredBlockInfo | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const handleRef = useRef<HTMLDivElement>(null);
  useDismiss(menuOpen, () => setMenuOpen(false), handleRef);

  useEffect(() => {
    const wrapper = surfaceWrapperRef.current;
    if (!wrapper || disabled) return undefined;

    const onMouseMove = (event: MouseEvent) => {
      if (menuOpen) return;
      if (handleRef.current?.contains(event.target as Node)) return;

      const editorDom = editor.view.dom;
      const wrapperRect = wrapper.getBoundingClientRect();
      const children = Array.from(editorDom.children) as HTMLElement[];
      if (children.length === 0) {
        setHovered(null);
        return;
      }

      const clientY = event.clientY;
      let matchedIndex = -1;
      let matchedEl: HTMLElement | null = null;

      for (let i = 0; i < children.length; i += 1) {
        const rect = children[i].getBoundingClientRect();
        if (clientY >= rect.top - 4 && clientY <= rect.bottom + 4) {
          matchedIndex = i;
          matchedEl = children[i];
          break;
        }
      }

      if (matchedIndex < 0 || !matchedEl) {
        return;
      }

      const resolved = resolveTopLevelBlockAtIndex(editor, matchedIndex);
      if (!resolved) return;
      const elRect = matchedEl.getBoundingClientRect();
      const verticalOffset = matchedEl.tagName === 'H1' ? 6 : matchedEl.tagName === 'H2' ? 4 : 2;
      setHovered({
        index: matchedIndex,
        pos: resolved.pos,
        nodeSize: resolved.nodeSize,
        top: elRect.top - wrapperRect.top + verticalOffset,
      });
    };

    const onMouseLeave = (event: MouseEvent) => {
      if (menuOpen) return;
      const nextTarget = event.relatedTarget as Node | null;
      if (nextTarget && handleRef.current?.contains(nextTarget)) return;
      setHovered(null);
    };

    wrapper.addEventListener('mousemove', onMouseMove);
    wrapper.addEventListener('mouseleave', onMouseLeave);
    return () => {
      wrapper.removeEventListener('mousemove', onMouseMove);
      wrapper.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [disabled, editor, menuOpen, surfaceWrapperRef]);

  if (!hovered || disabled) return null;

  const refreshBlockRange = () => resolveTopLevelBlockAtIndex(editor, hovered.index);

  const handleInsertBelow = () => {
    const range = refreshBlockRange();
    if (!range) return;
    const insertPos = range.pos + range.nodeSize;
    editor
      .chain()
      .focus()
      .insertContentAt(insertPos, { type: 'paragraph', content: [{ type: 'text', text: '/' }] })
      .setTextSelection(insertPos + 2)
      .run();
    setMenuOpen(false);
  };

  const turnInto = (kind: 'paragraph' | 'h1' | 'h2' | 'h3' | 'bullet' | 'ordered' | 'task' | 'quote' | 'code' | 'callout') => {
    const range = refreshBlockRange();
    if (!range) return;
    const node = editor.state.doc.child(hovered.index);
    const plainText = node.textContent;
    const from = range.pos;
    const to = range.pos + range.nodeSize;

    const textContent = plainText ? [{ type: 'text', text: plainText }] : undefined;
    let replacement: Record<string, unknown> = { type: 'paragraph', content: textContent };

    if (kind === 'h1') replacement = { type: 'heading', attrs: { level: 1 }, content: textContent };
    else if (kind === 'h2') replacement = { type: 'heading', attrs: { level: 2 }, content: textContent };
    else if (kind === 'h3') replacement = { type: 'heading', attrs: { level: 3 }, content: textContent };
    else if (kind === 'bullet') {
      replacement = {
        type: 'bulletList',
        content: [{ type: 'listItem', content: [{ type: 'paragraph', content: textContent }] }],
      };
    } else if (kind === 'ordered') {
      replacement = {
        type: 'orderedList',
        content: [{ type: 'listItem', content: [{ type: 'paragraph', content: textContent }] }],
      };
    } else if (kind === 'task') {
      replacement = {
        type: 'taskList',
        content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: textContent }] }],
      };
    } else if (kind === 'quote') {
      replacement = {
        type: 'blockquote',
        content: [{ type: 'paragraph', content: textContent }],
      };
    } else if (kind === 'code') {
      replacement = { type: 'codeBlock', content: textContent };
    } else if (kind === 'callout') {
      replacement = {
        type: 'callout',
        attrs: { emoji: '💡', tone: 'info' },
        content: textContent ?? [{ type: 'text', text: t.calloutPlaceholder }],
      };
    }

    editor.chain().focus().deleteRange({ from, to }).insertContentAt(from, replacement).run();
    setMenuOpen(false);
  };

  const moveBlock = (direction: -1 | 1) => {
    const doc = editor.state.doc;
    const targetIndex = hovered.index + direction;
    if (targetIndex < 0 || targetIndex >= doc.childCount) return;

    const firstIndex = Math.min(hovered.index, targetIndex);
    const secondIndex = Math.max(hovered.index, targetIndex);
    const firstRange = resolveTopLevelBlockAtIndex(editor, firstIndex);
    if (!firstRange) return;

    const firstJson = doc.child(firstIndex).toJSON();
    const secondJson = doc.child(secondIndex).toJSON();
    const totalEnd = firstRange.pos + doc.child(firstIndex).nodeSize + doc.child(secondIndex).nodeSize;

    editor
      .chain()
      .focus()
      .deleteRange({ from: firstRange.pos, to: totalEnd })
      .insertContentAt(firstRange.pos, [secondJson, firstJson])
      .run();

    setHovered((prev) => (prev ? { ...prev, index: targetIndex } : null));
    setMenuOpen(false);
  };

  const duplicateBlock = () => {
    const range = refreshBlockRange();
    if (!range) return;
    const json = editor.state.doc.child(hovered.index).toJSON();
    editor
      .chain()
      .focus()
      .insertContentAt(range.pos + range.nodeSize, json)
      .run();
    setMenuOpen(false);
  };

  const deleteBlock = () => {
    const range = refreshBlockRange();
    if (!range) return;
    const doc = editor.state.doc;
    if (doc.childCount <= 1) {
      editor.chain().focus().clearContent().run();
    } else {
      editor.chain().focus().deleteRange({ from: range.pos, to: range.pos + range.nodeSize }).run();
    }
    setMenuOpen(false);
    setHovered(null);
  };

  const turnIntoItems = [
    { id: 'paragraph' as const, label: t.commandParagraph, Icon: Pilcrow },
    { id: 'h1' as const, label: 'H1', Icon: Heading1 },
    { id: 'h2' as const, label: 'H2', Icon: Heading2 },
    { id: 'h3' as const, label: 'H3', Icon: Heading3 },
    { id: 'bullet' as const, label: t.commandBulletedList, Icon: ListIcon },
    { id: 'ordered' as const, label: t.commandNumberedList, Icon: ListOrdered },
    { id: 'task' as const, label: t.commandTaskList, Icon: CheckSquare },
    { id: 'quote' as const, label: t.commandQuote, Icon: Quote },
    { id: 'code' as const, label: t.commandCode, Icon: Code2 },
    { id: 'callout' as const, label: t.commandCallout, Icon: MessageSquare },
  ];

  return (
    <div
      ref={handleRef}
      style={{ top: `${Math.max(0, hovered.top)}px` }}
      className="absolute -left-3 z-30 flex items-center gap-0.5 select-none max-[680px]:hidden"
    >
      <button
        type="button"
        title={t.blockInsertBelow}
        aria-label={t.blockInsertBelow}
        onClick={handleInsertBelow}
        className="grid size-6 cursor-pointer place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
      >
        <Plus size={14} />
      </button>
      <button
        type="button"
        title={t.blockActions}
        aria-label={t.blockActions}
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((open) => !open)}
        className="grid size-6 cursor-pointer place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
      >
        <GripVertical size={14} />
      </button>

      {menuOpen ? (
        <div
          role="menu"
          aria-label={t.blockActions}
          className="absolute left-0 top-7 z-50 w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="px-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">{t.blockTurnInto}</div>
          <div className="mb-2 grid grid-cols-5 gap-1 border-b border-slate-100 pb-2 dark:border-slate-800">
            {turnIntoItems.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                title={label}
                aria-label={label}
                onClick={() => turnInto(id)}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-[color:var(--theme)] dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Icon size={15} />
              </button>
            ))}
          </div>

          <div className="grid gap-0.5 text-xs font-medium">
            <button
              type="button"
              disabled={hovered.index <= 0}
              onClick={() => moveBlock(-1)}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ArrowUp size={13} />
              <span>{t.blockMoveUp}</span>
            </button>
            <button
              type="button"
              disabled={hovered.index >= editor.state.doc.childCount - 1}
              onClick={() => moveBlock(1)}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ArrowDown size={13} />
              <span>{t.blockMoveDown}</span>
            </button>
            <button
              type="button"
              onClick={duplicateBlock}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Copy size={13} />
              <span>{t.blockDuplicate}</span>
            </button>
            <button
              type="button"
              onClick={deleteBlock}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              <Trash2 size={13} />
              <span>{t.blockDelete}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
