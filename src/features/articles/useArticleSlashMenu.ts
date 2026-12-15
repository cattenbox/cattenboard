import {
  CheckSquare,
  ChevronRight,
  Code2,
  Columns2,
  FolderOpen,
  Network,
  PanelsTopLeft,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  List as ListIcon,
  ListOrdered,
  MessageSquare,
  Minus,
  Pilcrow,
  Quote,
  Sparkles,
  Table2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import {
  type SlashCommand,
  type SlashMenuState,
  closedSlashMenu,
  slashMenuMaxHeight,
  slashMenuWidth,
} from './articleEditorConfig';
import { filterSlashCommands, nextSlashIndex, slashMenuKeyAction } from './slashCommands';
import type { ArticleLibraryProps } from './types';

export function useArticleSlashMenu(
  editor: Editor | null,
  t: ArticleLibraryProps['t'],
  { setAiPromptOpen, setImageInsertOpen, setBoardPickerOpen, setResource }: {
    setResource: (kind: 'slides' | 'mindmap') => void;
    setAiPromptOpen: (open: boolean) => void;
    setImageInsertOpen: (open: boolean) => void;
    setBoardPickerOpen: (open: boolean) => void;
  },
) {
  const [slashMenu, setSlashMenu] = useState<SlashMenuState>(closedSlashMenu);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  // The ref keeps the key handler independent of when TipTap refreshes its options.
  const slashKeyHandlerRef = useRef<(event: KeyboardEvent) => boolean>(() => false);
  const slashMenuRef = useRef<HTMLDivElement>(null);

  const updateSlashMenu = (currentEditor = editor) => {
    if (!currentEditor || !currentEditor.isFocused) {
      setSlashMenu(closedSlashMenu);
      return;
    }

    const { from, empty } = currentEditor.state.selection;
    if (!empty) {
      setSlashMenu(closedSlashMenu);
      return;
    }

    const $from = currentEditor.state.selection.$from;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
    const match = textBefore.match(/(?:^|\s)\/([^\s/]*)$/);
    if (!match) {
      setSlashMenu(closedSlashMenu);
      return;
    }

    const query = match[1].toLowerCase();
    const slashFrom = from - query.length - 1;
    const coords = currentEditor.view.coordsAtPos(from);
    const margin = 12;
    const nextX = Math.min(Math.max(coords.left, margin), window.innerWidth - slashMenuWidth - margin);
    const opensUp = coords.bottom + margin + slashMenuMaxHeight > window.innerHeight;
    const nextY = opensUp ? Math.max(margin, coords.top - slashMenuMaxHeight - 8) : Math.min(coords.bottom + 8, window.innerHeight - margin);

    setSlashMenu({
      open: true,
      from: slashFrom,
      query,
      x: nextX,
      y: nextY,
    });
  };

  const openSlashMenuFromToolbar = () => {
    if (!editor) return;
    if (slashMenu.open) {
      setSlashMenu(closedSlashMenu);
      return;
    }
    const { from } = editor.state.selection;
    let nextX = 12;
    let nextY = 80;
    try {
      const coords = editor.view.coordsAtPos(from);
      const margin = 12;
      nextX = Math.min(Math.max(coords.left, margin), window.innerWidth - slashMenuWidth - margin);
      const opensUp = coords.bottom + margin + slashMenuMaxHeight > window.innerHeight;
      nextY = opensUp
        ? Math.max(margin, coords.top - slashMenuMaxHeight - 8)
        : Math.min(coords.bottom + 8, window.innerHeight - margin);
    } catch {
      // Fallback to default coordinates
    }
    setSlashMenu({
      open: true,
      from,
      query: '',
      x: nextX,
      y: nextY,
    });
  };

  const runSlashCommand = (command: SlashCommand) => {
    if (!editor || !slashMenu.open) return;

    const to = editor.state.selection.from;
    let chain = editor.chain().focus();
    if (slashMenu.from < to) {
      chain = chain.deleteRange({ from: slashMenu.from, to });
    }

    if (command === 'ai') {
      chain.run();
      setSlashMenu(closedSlashMenu);
      setAiPromptOpen(true);
      return;
    }
    if (command === 'paragraph') {
      chain = chain.setParagraph();
    }
    if (command === 'heading1') {
      chain = chain.setHeading({ level: 1 });
    }
    if (command === 'heading2') {
      chain = chain.setHeading({ level: 2 });
    }
    if (command === 'heading3') {
      chain = chain.setHeading({ level: 3 });
    }
    if (command === 'bullet') {
      chain = chain.toggleBulletList();
    }
    if (command === 'ordered') {
      chain = chain.toggleOrderedList();
    }
    if (command === 'task') {
      chain = chain.insertContent({
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph' }],
          },
        ],
      });
    }
    if (command === 'toggle') {
      chain = chain.insertContent({
        type: 'toggleBlock',
        attrs: { summary: '', open: true },
        content: [{ type: 'paragraph' }],
      });
    }
    if (command === 'columns') {
      chain = chain.insertContent({
        type: 'columns',
        content: [
          { type: 'column', content: [{ type: 'paragraph' }] },
          { type: 'column', content: [{ type: 'paragraph' }] },
        ],
      });
    }
    if (command === 'quote') {
      chain = chain.toggleBlockquote();
    }
    if (command === 'code') {
      chain = chain.setCodeBlock();
    }
    if (command === 'divider') {
      chain = chain.setHorizontalRule();
    }
    if (command === 'callout') {
      chain = chain.insertContent({
        type: 'callout',
        attrs: { emoji: '💡', tone: 'info' },
        content: [
          {
            type: 'text',
            text: t.calloutPlaceholder,
          },
        ],
      });
    }
    if (command === 'image') {
      chain.run();
      setSlashMenu(closedSlashMenu);
      setImageInsertOpen(true);
      return;
    }
    if (command === 'table') {
      chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true });
    }
    if (command === 'mindmap' || command === 'slides') {
      chain.run();
      setSlashMenu(closedSlashMenu);
      setResource(command);
      return;
    }
    if (command === 'board') {
      chain.run();
      setSlashMenu(closedSlashMenu);
      setBoardPickerOpen(true);
      return;
    }

    chain.run();
    setSlashMenu(closedSlashMenu);
  };

  const slashCommands: Array<{ id: SlashCommand; label: string; description: string; icon: typeof Heading2 }> = [
    { id: 'ai', label: t.commandAiWrite, description: t.commandAiWriteDescription, icon: Sparkles },
    { id: 'paragraph', label: t.commandParagraph, description: t.commandParagraphDescription, icon: Pilcrow },
    { id: 'heading1', label: t.commandHeading1, description: t.commandHeading1Description, icon: Heading1 },
    { id: 'heading2', label: t.commandHeading2, description: t.commandHeading2Description, icon: Heading2 },
    { id: 'heading3', label: t.commandHeading3, description: t.commandHeading3Description, icon: Heading3 },
    { id: 'bullet', label: t.commandBulletedList, description: t.commandBulletedListDescription, icon: ListIcon },
    { id: 'ordered', label: t.commandNumberedList, description: t.commandNumberedListDescription, icon: ListOrdered },
    { id: 'task', label: t.commandTaskList, description: t.commandTaskListDescription, icon: CheckSquare },
    { id: 'toggle', label: t.commandToggleBlock, description: t.commandToggleBlockDescription, icon: ChevronRight },
    { id: 'columns', label: t.commandColumns, description: t.commandColumnsDescription, icon: Columns2 },
    { id: 'quote', label: t.commandQuote, description: t.commandQuoteDescription, icon: Quote },
    { id: 'code', label: t.commandCode, description: t.commandCodeDescription, icon: Code2 },
    { id: 'divider', label: t.commandDivider, description: t.commandDividerDescription, icon: Minus },
    { id: 'callout', label: t.commandCallout, description: t.commandCalloutDescription, icon: MessageSquare },
    { id: 'image', label: t.commandImage, description: t.commandImageDescription, icon: ImagePlus },
    { id: 'table', label: t.commandTable, description: t.commandTableDescription, icon: Table2 },
    { id: 'mindmap', label: t.openMap, description: t.commandMapDescription, icon: Network },
    { id: 'slides', label: t.arrangeSlides, description: t.commandSlidesDescription, icon: PanelsTopLeft },
    { id: 'board', label: t.commandBoard, description: t.commandBoardDescription, icon: FolderOpen },
  ];

  const visibleSlashCommands = filterSlashCommands(slashCommands, slashMenu.query);
  const activeSlashIndex = Math.min(slashActiveIndex, Math.max(visibleSlashCommands.length - 1, 0));

  slashKeyHandlerRef.current = (event) => {
    if (!slashMenu.open) return false;
    const action = slashMenuKeyAction(event);
    if (!action) return false;
    if (action === 'run') {
      const command = visibleSlashCommands[activeSlashIndex];
      // With no match, let Enter insert a normal line break.
      if (!command) return false;
      event.preventDefault();
      runSlashCommand(command.id);
      return true;
    }
    event.preventDefault();
    setSlashActiveIndex(nextSlashIndex(activeSlashIndex, action === 'next' ? 1 : -1, visibleSlashCommands.length));
    return true;
  };

  useEffect(() => {
    setSlashActiveIndex(0);
  }, [slashMenu.open, slashMenu.query]);

  useEffect(() => {
    slashMenuRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeSlashIndex, slashMenu.open]);

  return {
    slashMenu, setSlashMenu, slashMenuRef, slashKeyHandlerRef, setSlashActiveIndex,
    visibleSlashCommands, activeSlashIndex, openSlashMenuFromToolbar, runSlashCommand, updateSlashMenu,
  };
}
