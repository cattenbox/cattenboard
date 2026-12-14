import type { Editor } from '@tiptap/core';
import { ChevronDown, ChevronUp, Replace, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Messages } from '@/i18n';
import { findTextMatchesInDoc, replaceMatchesInTransaction } from '../articleSearch';

type ArticleFindReplaceBarProps = {
  editor: Editor;
  docVersion: number;
  readOnly?: boolean;
  onClose: () => void;
  t: Messages;
};

export function ArticleFindReplaceBar({
  editor,
  docVersion,
  readOnly = false,
  onClose,
  t,
}: ArticleFindReplaceBarProps) {
  const canReplace = !readOnly && editor.isEditable;
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const matches = useMemo(
    () => findTextMatchesInDoc(editor.state.doc, query),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docVersion, editor, query],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const clampedIndex = matches.length > 0 ? Math.min(activeIndex, matches.length - 1) : 0;

  const focusMatch = (index: number) => {
    const match = matches[index];
    if (!match) return;
    editor.chain().focus().setTextSelection({ from: match.from, to: match.to }).scrollIntoView().run();
  };

  const stepMatch = (delta: 1 | -1) => {
    if (matches.length === 0) return;
    const next = (((clampedIndex + delta) % matches.length) + matches.length) % matches.length;
    setActiveIndex(next);
    focusMatch(next);
  };

  const handleReplaceCurrent = () => {
    if (!canReplace) return;
    const match = matches[clampedIndex];
    if (!match) return;
    const tr = replaceMatchesInTransaction(editor.state.tr, [match], replacement);
    editor.view.dispatch(tr);
  };

  const handleReplaceAll = () => {
    if (!canReplace) return;
    if (matches.length === 0) return;
    const tr = replaceMatchesInTransaction(editor.state.tr, matches, replacement);
    editor.view.dispatch(tr);
  };

  return (
    <div
      role="region"
      aria-label={t.articleFindReplace}
      className="mb-4 grid gap-2 rounded-xl border border-slate-200/90 bg-slate-50/90 p-3 shadow-xs dark:border-slate-800 dark:bg-slate-900/90"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Search size={14} className="shrink-0 text-slate-400" />
        <Input
          autoFocus
          value={query}
          placeholder={t.articleFindPlaceholder}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              stepMatch(event.shiftKey ? -1 : 1);
            } else if (event.key === 'Escape') {
              event.preventDefault();
              onClose();
            }
          }}
          className="h-8 min-w-[140px] flex-1 bg-white text-xs max-[680px]:h-11 max-[680px]:text-base dark:bg-slate-950"
        />
        <span className="min-w-12 text-center font-mono text-xs text-slate-500">
          {query ? (matches.length > 0 ? `${clampedIndex + 1} / ${matches.length}` : t.articleNoMatches) : '0 / 0'}
        </span>
        <Button type="button" variant="outline" size="icon-xs" className="max-[680px]:size-11" disabled={matches.length === 0} onClick={() => stepMatch(-1)}>
          <ChevronUp size={13} />
        </Button>
        <Button type="button" variant="outline" size="icon-xs" className="max-[680px]:size-11" disabled={matches.length === 0} onClick={() => stepMatch(1)}>
          <ChevronDown size={13} />
        </Button>
        <Button type="button" variant="ghost" size="icon-xs" className="max-[680px]:size-11" aria-label={t.close} onClick={onClose}>
          <X size={14} />
        </Button>
      </div>

      {canReplace ? (
        <div className="flex flex-wrap items-center gap-2" data-slot="article-replace-controls">
          <Replace size={14} className="shrink-0 text-slate-400" />
          <Input
            value={replacement}
            placeholder={t.articleReplacePlaceholder}
            onChange={(event) => setReplacement(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                handleReplaceCurrent();
              } else if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
              }
            }}
            className="h-8 min-w-[140px] flex-1 bg-white text-xs max-[680px]:h-11 max-[680px]:text-base dark:bg-slate-950"
          />
          <Button type="button" variant="outline" size="xs" className="max-[680px]:min-h-11 max-[680px]:px-3" disabled={matches.length === 0} onClick={handleReplaceCurrent}>
            {t.articleReplaceOne}
          </Button>
          <Button type="button" size="xs" className="max-[680px]:min-h-11 max-[680px]:px-3" disabled={matches.length === 0} onClick={handleReplaceAll}>
            {t.articleReplaceAll}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
