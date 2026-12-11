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
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '@/i18n';
import { useDismiss } from '../useDismiss';
import { shouldUseTouchArticleWriting } from './ArticleTouchKeyboardBar';

type ActiveBlockInfo = {
  index: number;
  pos: number;
  nodeSize: number;
  top: number;
};

export type ArticleBlockHandleProps = {
  editor: Editor;
  surfaceWrapperRef: RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  touchModeOverride?: boolean;
  onAiRewriteBlock?: (blockIndex: number) => void;
  t: Messages;
};

export function resolveTopLevelBlockAtIndex(
  editor: Editor,
  index: number,
): { pos: number; nodeSize: number } | null {
  const doc = editor.state.doc;
  if (index < 0 || index >= doc.childCount) return null;
  let pos = 0;
  for (let i = 0; i < index; i += 1) {
    pos += doc.child(i).nodeSize;
  }
  return { pos, nodeSize: doc.child(index).nodeSize };
}

export function resolveFocusedTopLevelBlockIndex(editor: Editor): number {
  const doc = editor.state.doc;
  if (doc.childCount === 0) return -1;
  const from = editor.state.selection?.from ?? 0;
  let pos = 0;
  for (let i = 0; i < doc.childCount; i += 1) {
    const size = doc.child(i).nodeSize;
    if (from >= pos && from <= pos + size) {
      return i;
    }
    pos += size;
  }
  return 0;
}

export function ArticleBlockHandle({
  editor,
  surfaceWrapperRef,
  disabled = false,
  touchModeOverride,
  onAiRewriteBlock,
  t,
}: ArticleBlockHandleProps) {
  const viewport = useWorkspaceViewport();
  const isTouchMode =
    touchModeOverride !== undefined ? touchModeOverride : shouldUseTouchArticleWriting(viewport);

  const [hovered, setHovered] = useState<ActiveBlockInfo | null>(() => {
    if (!isTouchMode || disabled) return null;
    const idx = resolveFocusedTopLevelBlockIndex(editor);
    if (idx < 0) return null;
    const range = resolveTopLevelBlockAtIndex(editor, idx);
    if (!range) return null;
    return { index: idx, pos: range.pos, nodeSize: range.nodeSize, top: 0 };
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const handleRef = useRef<HTMLDivElement>(null);
  useDismiss(!isTouchMode && menuOpen, () => setMenuOpen(false), handleRef);

  const syncTouchBlockAnchor = useCallback(
    (explicitIndex?: number) => {
      if (disabled) {
        setHovered(null);
        return;
      }
      const idx =
        explicitIndex !== undefined ? explicitIndex : resolveFocusedTopLevelBlockIndex(editor);
      if (idx < 0) {
        setHovered(null);
        return;
      }
      const range = resolveTopLevelBlockAtIndex(editor, idx);
      if (!range) {
        setHovered(null);
        return;
      }
      let top = 0;
      const wrapper = surfaceWrapperRef.current;
      const editorDom = editor.view?.dom;
      if (wrapper && editorDom) {
        const children = Array.from(editorDom.children) as HTMLElement[];
        const targetEl = children[idx];
        if (targetEl) {
          const wrapperRect = wrapper.getBoundingClientRect();
          const elRect = targetEl.getBoundingClientRect();
          const verticalOffset =
            targetEl.tagName === 'H1' ? 4 : targetEl.tagName === 'H2' ? 2 : 0;
          top = Math.max(0, elRect.top - wrapperRect.top + verticalOffset);
        }
      }
      setHovered({
        index: idx,
        pos: range.pos,
        nodeSize: range.nodeSize,
        top,
      });
    },
    [disabled, editor, surfaceWrapperRef],
  );

  // Touch mode: track active/tapped top-level block via selection & taps (zero hover tracking)
  useEffect(() => {
    if (!isTouchMode || disabled) return undefined;
    syncTouchBlockAnchor();

    const onEditorUpdate = () => syncTouchBlockAnchor();
    editor.on?.('selectionUpdate', onEditorUpdate);
    editor.on?.('focus', onEditorUpdate);
    editor.on?.('transaction', onEditorUpdate);

    const wrapper = surfaceWrapperRef.current;
    const onPointerDown = (event: PointerEvent) => {
      if (handleRef.current?.contains(event.target as Node)) return;
      const editorDom = editor.view?.dom;
      if (!editorDom) return;
      const children = Array.from(editorDom.children) as HTMLElement[];
      for (let i = 0; i < children.length; i += 1) {
        const rect = children[i].getBoundingClientRect();
        if (event.clientY >= rect.top - 6 && event.clientY <= rect.bottom + 6) {
          syncTouchBlockAnchor(i);
          return;
        }
      }
    };
    wrapper?.addEventListener('pointerdown', onPointerDown, { passive: true });
    return () => {
      editor.off?.('selectionUpdate', onEditorUpdate);
      editor.off?.('focus', onEditorUpdate);
      editor.off?.('transaction', onEditorUpdate);
      wrapper?.removeEventListener('pointerdown', onPointerDown);
    };
  }, [disabled, editor, isTouchMode, surfaceWrapperRef, syncTouchBlockAnchor]);

  // Desktop precision mode: hover-tracking
  useEffect(() => {
    if (isTouchMode) return undefined;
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
  }, [disabled, editor, isTouchMode, menuOpen, surfaceWrapperRef]);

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

  const turnInto = (
    kind: 'paragraph' | 'h1' | 'h2' | 'h3' | 'bullet' | 'ordered' | 'task' | 'quote' | 'code' | 'callout',
  ) => {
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
    if (!isTouchMode) {
      setHovered(null);
    }
  };

  // Touch / Compact Mode: persistent ⋮⋮ grip anchor (44x44px hit box) + Block Action Bottom Sheet (z-120)
  if (isTouchMode) {
    const touchQuickTurns = [
      { id: 'paragraph' as const, label: t.commandParagraph, Icon: Pilcrow },
      { id: 'h1' as const, label: 'H1', Icon: Heading1 },
      { id: 'h2' as const, label: 'H2', Icon: Heading2 },
      { id: 'task' as const, label: t.commandTaskList, Icon: CheckSquare },
      { id: 'quote' as const, label: t.commandQuote, Icon: Quote },
      { id: 'code' as const, label: t.commandCode, Icon: Code2 },
    ];

    return (
      <>
        <div
          ref={handleRef}
          data-slot="article-touch-block-anchor"
          style={{ top: `${Math.max(0, hovered.top)}px` }}
          className="absolute -left-2 z-[20] flex items-center select-none"
        >
          <button
            type="button"
            data-slot="article-block-grip-button"
            title={t.blockActions}
            aria-label={t.blockActions}
            aria-expanded={menuOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setMenuOpen(true)}
            className="flex size-11 cursor-pointer items-center justify-center rounded-[10px] text-[color:var(--muted-soft)] transition-transform active:scale-95 hover:bg-[color:var(--surface-hover)]"
          >
            <GripVertical size={18} className="h-5 w-4" />
          </button>
        </div>

        <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
          <SheetContent
            side="bottom"
            data-slot="article-block-action-sheet"
            className="z-[120] max-h-[75dvh] overflow-y-auto rounded-t-[22px] border-t border-[color:var(--line-strong)] bg-[color:var(--surface)] px-4 pb-[max(16px,var(--safe-bottom))] pt-3"
            overlayClassName="z-[120]"
          >
            <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-slate-300 dark:bg-slate-700" />
            <SheetHeader className="p-0 pb-3 text-left">
              <SheetTitle className="text-sm font-extrabold text-[color:var(--ink)]">
                {t.blockActions}
              </SheetTitle>
            </SheetHeader>

            {/* Top 2-row quick-turn chips (each >= 44x44px hit box) */}
            <div className="mb-3 grid grid-cols-3 gap-2">
              {touchQuickTurns.map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  data-slot={`block-turn-${id}`}
                  onClick={() => turnInto(id)}
                  className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-2.5 text-xs font-bold text-[color:var(--ink)] transition-transform active:scale-95 hover:border-[color:var(--theme)] hover:text-[color:var(--theme)]"
                >
                  <Icon size={15} />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>

            {/* Vertical action list (48px row height each) */}
            <div className="flex flex-col divide-y divide-[color:var(--line)] rounded-[14px] border border-[color:var(--line)] bg-[color:var(--surface)]">
              {onAiRewriteBlock ? (
                <button
                  type="button"
                  data-slot="block-action-ai-rewrite"
                  onClick={() => {
                    setMenuOpen(false);
                    onAiRewriteBlock(hovered.index);
                  }}
                  className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 text-left text-sm font-bold text-[color:var(--theme)] transition-colors active:bg-[color:var(--theme-soft)]"
                >
                  <Sparkles size={17} />
                  <span>{t.articleAiRewriteBlock}</span>
                </button>
              ) : null}

              <button
                type="button"
                data-slot="block-action-move-up"
                disabled={hovered.index <= 0}
                onClick={() => moveBlock(-1)}
                className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 text-left text-sm font-semibold text-[color:var(--ink)] disabled:opacity-35"
              >
                <ArrowUp size={17} className="text-[color:var(--muted-soft)]" />
                <span>{t.blockMoveUp}</span>
              </button>

              <button
                type="button"
                data-slot="block-action-move-down"
                disabled={hovered.index >= editor.state.doc.childCount - 1}
                onClick={() => moveBlock(1)}
                className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 text-left text-sm font-semibold text-[color:var(--ink)] disabled:opacity-35"
              >
                <ArrowDown size={17} className="text-[color:var(--muted-soft)]" />
                <span>{t.blockMoveDown}</span>
              </button>

              <button
                type="button"
                data-slot="block-action-duplicate"
                onClick={duplicateBlock}
                className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 text-left text-sm font-semibold text-[color:var(--ink)]"
              >
                <Copy size={17} className="text-[color:var(--muted-soft)]" />
                <span>{t.blockDuplicate}</span>
              </button>

              <button
                type="button"
                data-slot="block-action-delete"
                onClick={deleteBlock}
                className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 text-left text-sm font-bold text-[#e11d48]"
              >
                <Trash2 size={17} />
                <span>{t.blockDelete}</span>
              </button>
            </div>
          </SheetContent>
        </Sheet>
      </>
    );
  }

  // Desktop Precision Mode (unchanged hover ergonomics, strict z-index ladder)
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
      className="absolute -left-3 z-[20] flex items-center gap-0.5 select-none max-[680px]:hidden"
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
          className="absolute left-0 top-7 z-[120] w-56 rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-800 dark:bg-slate-900"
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
