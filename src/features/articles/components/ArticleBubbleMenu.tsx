import type { Dispatch, SetStateAction } from 'react';
import type { Editor } from '@tiptap/core';
import { BubbleMenu } from '@tiptap/react/menus';
import { Bold, ImagePlus, Italic, Link as LinkIcon, List as ListIcon, ListOrdered, Minus, Palette, Quote, Sparkles, Table2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Messages } from '@/i18n';
import { fontFamilies, highlightColors, textColors } from '../articleEditorConfig';

type ArticleBubbleMenuProps = {
  activeHighlightColor: string;
  activeTextColor: string;
  colorMenuOpen: 'text' | 'highlight' | null;
  editor: Editor;
  t: Messages;
  toolbarDisabled: boolean;
  onOptimizeSelection: () => void;
  onSetSelectedLink: () => void;
  setColorMenuOpen: Dispatch<SetStateAction<'text' | 'highlight' | null>>;
  setImageInsertOpen: (open: boolean) => void;
};

export function ArticleBubbleMenu({
  activeHighlightColor,
  activeTextColor,
  colorMenuOpen,
  editor,
  t,
  toolbarDisabled,
  onOptimizeSelection,
  onSetSelectedLink,
  setColorMenuOpen,
  setImageInsertOpen,
}: ArticleBubbleMenuProps) {
  return (
    <BubbleMenu editor={editor} options={{ placement: 'top', offset: 8 }} className="fixed z-[130] flex items-center gap-1.5 rounded-xl border border-slate-200/60 dark:border-slate-800/80 bg-white/90 dark:bg-slate-900/90 p-1.5 shadow-[0_8px_32px_0_rgba(15,23,42,0.08)] dark:shadow-[0_8px_32px_0_rgba(0,0,0,0.3)] backdrop-blur-md">
      <Select
        value={editor.isActive('heading', { level: 1 }) ? 'h1' : editor.isActive('heading', { level: 2 }) ? 'h2' : editor.isActive('heading', { level: 3 }) ? 'h3' : 'paragraph'}
        disabled={toolbarDisabled}
        onValueChange={(value) => {
          if (value === 'h1') editor.chain().focus().toggleHeading({ level: 1 }).run();
          if (value === 'h2') editor.chain().focus().toggleHeading({ level: 2 }).run();
          if (value === 'h3') editor.chain().focus().toggleHeading({ level: 3 }).run();
          if (value === 'paragraph') editor.chain().focus().setParagraph().run();
        }}
      >
        <SelectTrigger size="sm" className="min-w-20" aria-label={t.commandHeading}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="paragraph">P</SelectItem>
          <SelectItem value="h1">H1</SelectItem>
          <SelectItem value="h2">H2</SelectItem>
          <SelectItem value="h3">H3</SelectItem>
        </SelectContent>
      </Select>
      <Select value={(editor.getAttributes('textStyle').fontFamily as string | undefined) ?? fontFamilies[0].value} disabled={toolbarDisabled} onValueChange={(value) => editor.chain().focus().setFontFamily(value).run()}>
        <SelectTrigger size="sm" className="min-w-28" title={t.fontFamily} aria-label={t.fontFamily}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {fontFamilies.map((font) => (
            <SelectItem key={font.value} value={font.value}>
              {font.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
      <Button type="button" variant="ghost" size="icon-sm" title="Bold" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title="Italic" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic size={14} />
      </Button>
      <span className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
      <Button type="button" variant="ghost" size="icon-sm" title="Bullet list" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <ListIcon size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title="Numbered list" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title="Quote" disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
        <Quote size={14} />
      </Button>
      <span className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
      <Button type="button" variant="ghost" size="icon-sm" title={t.setLink} disabled={toolbarDisabled} onClick={onSetSelectedLink}>
        <LinkIcon size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.removeLink} disabled={toolbarDisabled || !editor.isActive('link')} onClick={() => editor.chain().focus().unsetLink().run()}>
        <Minus size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.commandImage} disabled={toolbarDisabled} onClick={() => setImageInsertOpen(true)}>
        <ImagePlus size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.commandTable} disabled={toolbarDisabled} onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
        <Table2 size={14} />
      </Button>
      <span className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
      <div className="relative">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={colorMenuOpen === 'text' ? 'active' : ''}
          title={t.textColor}
          disabled={toolbarDisabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setColorMenuOpen((current) => (current === 'text' ? null : 'text'))}
        >
          <Palette size={14} />
          <span className="absolute bottom-0 right-0 size-2 rounded-full border border-white" style={{ background: activeTextColor }} />
        </Button>
        {colorMenuOpen === 'text' ? (
          <div className="absolute right-0 top-9.5 z-[140] grid grid-cols-6 gap-1 rounded-xl border border-slate-200/60 dark:border-slate-800/80 bg-white/95 dark:bg-slate-900/95 p-2 shadow-[0_8px_24px_rgba(15,23,42,0.12)] backdrop-blur-md animate-in fade-in-0 slide-in-from-top-1 duration-150" role="menu" aria-label={t.textColor}>
            {textColors.map((color) => (
              <Button
                key={color}
                type="button"
                variant="ghost"
                size="icon-sm"
                className={color === activeTextColor ? 'size-6 rounded-md outline outline-2 outline-offset-2 outline-[color:var(--theme)]' : 'size-6 rounded-md'}
                style={{ background: color }}
                disabled={toolbarDisabled}
                aria-label={`${t.textColor} ${color}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  editor.chain().focus().setColor(color).run();
                  setColorMenuOpen(null);
                }}
              />
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="col-span-6"
              disabled={toolbarDisabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                editor.chain().focus().unsetColor().run();
                setColorMenuOpen(null);
              }}
            >
              {t.clearColor}
            </Button>
          </div>
        ) : null}
      </div>
      <div className="relative">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={colorMenuOpen === 'highlight' ? 'active' : ''}
          title={t.highlightColor}
          disabled={toolbarDisabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setColorMenuOpen((current) => (current === 'highlight' ? null : 'highlight'))}
        >
          <span>A</span>
          <span className="absolute bottom-0 right-0 size-2 rounded-full border border-white" style={{ background: activeHighlightColor }} />
        </Button>
        {colorMenuOpen === 'highlight' ? (
          <div className="absolute right-0 top-9.5 z-[140] grid grid-cols-6 gap-1 rounded-xl border border-slate-200/60 dark:border-slate-800/80 bg-white/95 dark:bg-slate-900/95 p-2 shadow-[0_8px_24px_rgba(15,23,42,0.12)] backdrop-blur-md animate-in fade-in-0 slide-in-from-top-1 duration-150" role="menu" aria-label={t.highlightColor}>
            {highlightColors.map((color) => (
              <Button
                key={color}
                type="button"
                variant="ghost"
                size="icon-sm"
                className={color === activeHighlightColor ? 'size-6 rounded-md outline outline-2 outline-offset-2 outline-[color:var(--theme)]' : 'size-6 rounded-md'}
                style={{ background: color }}
                disabled={toolbarDisabled}
                aria-label={`${t.highlightColor} ${color}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  editor.chain().focus().toggleHighlight({ color }).run();
                  setColorMenuOpen(null);
                }}
              />
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="col-span-6"
              disabled={toolbarDisabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                editor.chain().focus().unsetHighlight().run();
                setColorMenuOpen(null);
              }}
            >
              {t.clearColor}
            </Button>
          </div>
        ) : null}
      </div>
      <Button type="button" disabled={toolbarDisabled} onClick={onOptimizeSelection}>
        <Sparkles size={14} />
      </Button>
    </BubbleMenu>
  );
}
