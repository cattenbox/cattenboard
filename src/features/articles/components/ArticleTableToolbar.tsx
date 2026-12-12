import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Rows3, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';

type ArticleTableToolbarProps = {
  editor: Editor;
  disabled?: boolean;
  t: Messages;
};

export function ArticleTableToolbar({ editor, disabled = false, t }: ArticleTableToolbarProps) {
  const inTable = useEditorState({
    editor,
    selector: ({ editor: current }) => current.isActive('table'),
  });

  if (!inTable || disabled) return null;

  return (
    <div
      role="toolbar"
      aria-label={t.commandTable}
      className="sticky top-2 z-[20] mb-3 flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1.5 shadow-sm backdrop-blur-xs dark:border-slate-800 dark:bg-slate-900/95"
    >
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={t.tableAddRowBefore}
        onClick={() => editor.chain().focus().addRowBefore().run()}
      >
        <ArrowUp size={12} />
        <span>{t.tableAddRowBefore}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={t.tableAddRowAfter}
        onClick={() => editor.chain().focus().addRowAfter().run()}
      >
        <ArrowDown size={12} />
        <span>{t.tableAddRowAfter}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={t.tableDeleteRow}
        onClick={() => editor.chain().focus().deleteRow().run()}
      >
        <span>{t.tableDeleteRow}</span>
      </Button>

      <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />

      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={t.tableAddColBefore}
        onClick={() => editor.chain().focus().addColumnBefore().run()}
      >
        <ArrowLeft size={12} />
        <span>{t.tableAddColBefore}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={t.tableAddColAfter}
        onClick={() => editor.chain().focus().addColumnAfter().run()}
      >
        <ArrowRight size={12} />
        <span>{t.tableAddColAfter}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={t.tableDeleteCol}
        onClick={() => editor.chain().focus().deleteColumn().run()}
      >
        <span>{t.tableDeleteCol}</span>
      </Button>

      <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />

      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={t.tableToggleHeader}
        onClick={() => editor.chain().focus().toggleHeaderRow().run()}
      >
        <Rows3 size={12} />
        <span>{t.tableToggleHeader}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="text-rose-600 hover:text-rose-700"
        title={t.tableDelete}
        onClick={() => editor.chain().focus().deleteTable().run()}
      >
        <Trash2 size={12} />
        <span>{t.tableDelete}</span>
      </Button>
    </div>
  );
}
