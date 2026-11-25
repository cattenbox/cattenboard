import type { JSONContent } from '@tiptap/core';
import { ExternalLink, FilePlus2, GripVertical, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ArticleEditor } from '@/features/articles/components/ArticleEditor';
import { createArticleId } from '@/features/articles/articleContent';
import type { Messages } from '@/i18n';
import type { ToastKind } from '@/lib/notifications';
import type { Language } from '@/types';

export type ReferencedArticleOption = {
  articleId: string;
  title: string;
};

export type BoardArticleSplitPaneProps = {
  articleId: string;
  referencedArticles: readonly ReferencedArticleOption[];
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;
  width: number;
  onWidthChange: (width: number) => void;
  initialDraft?: { title: string; content: JSONContent } | null;
  pendingAppendBlocks?: { id: string; blocks: JSONContent[] } | null;
  onConsumedAppendBlocks?: (id: string) => void;
  onSelectArticle: (articleId: string) => void;
  onOpenFullPage: (articleId: string) => void;
  onClose: () => void;
  onNotify: (message: string, kind?: ToastKind) => void;
  onOpenBoard: (boardId: string) => void;
  onUsageLimitExceeded: () => void;
  onSendSelectionToCanvas: (blocks: JSONContent[], plainText: string) => void;
  onConvertSelectionToDiagram: (plainText: string) => void;
  onArticleMetaChange: (meta: { articleId: string; title: string; excerpt: string }) => void;
};

const MIN_WIDTH = 380;
const MAX_WIDTH = 680;

export function BoardArticleSplitPane({
  articleId,
  referencedArticles,
  authEnabled,
  apiEndpoint,
  language,
  t,
  width,
  onWidthChange,
  initialDraft,
  pendingAppendBlocks,
  onConsumedAppendBlocks,
  onSelectArticle,
  onOpenFullPage,
  onClose,
  onNotify,
  onOpenBoard,
  onUsageLimitExceeded,
  onSendSelectionToCanvas,
  onConvertSelectionToDiagram,
  onArticleMetaChange,
}: BoardArticleSplitPaneProps) {
  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    if (!dragging) return undefined;
    const onMove = (e: PointerEvent) => {
      if (!dragStartRef.current) return;
      const delta = dragStartRef.current.startX - e.clientX;
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, dragStartRef.current.startWidth + delta));
      onWidthChange(next);
    };
    const onUp = () => {
      setDragging(false);
      dragStartRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragging, onWidthChange]);

  const options = referencedArticles.some((item) => item.articleId === articleId)
    ? referencedArticles
    : [{ articleId, title: initialDraft?.title || t.untitledArticle }, ...referencedArticles];

  return (
    <aside
      aria-label={t.splitArticlePane}
      style={{ width: `${width}px` }}
      className="fixed bottom-4 right-4 top-[72px] z-[55] flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl glass-panel"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        onPointerDown={(e) => {
          e.preventDefault();
          dragStartRef.current = { startX: e.clientX, startWidth: width };
          setDragging(true);
        }}
        className="absolute inset-y-0 left-0 z-10 flex w-2.5 cursor-col-resize items-center justify-center opacity-0 transition-opacity hover:opacity-100"
      >
        <GripVertical size={12} className="text-slate-400" />
      </div>

      <header className="flex items-center justify-between gap-2 border-b border-slate-200/70 px-3.5 py-2.5 dark:border-slate-800">
        <select
          aria-label={t.articles}
          value={articleId}
          onChange={(e) => onSelectArticle(e.target.value)}
          className="h-8 min-w-0 flex-1 truncate rounded-lg border border-slate-200/80 bg-white/80 px-2 text-xs font-bold text-slate-800 outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
        >
          {options.map((opt) => (
            <option key={opt.articleId} value={opt.articleId}>
              {opt.title || t.untitledArticle}
            </option>
          ))}
        </select>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t.newArticle}
            aria-label={t.newArticle}
            onClick={() => onSelectArticle(createArticleId())}
          >
            <FilePlus2 size={15} />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={t.openInFullPage}
            aria-label={t.openInFullPage}
            onClick={() => onOpenFullPage(articleId)}
          >
            <ExternalLink size={15} />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" title={t.close} aria-label={t.close} onClick={onClose}>
            <X size={15} />
          </Button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-3">
        <ArticleEditor
          key={articleId}
          compactMode
          articleId={articleId}
          authEnabled={authEnabled}
          apiEndpoint={apiEndpoint}
          language={language}
          onNotify={onNotify}
          t={t}
          onOpenBoard={onOpenBoard}
          onUsageLimitExceeded={onUsageLimitExceeded}
          initialDraft={initialDraft}
          pendingAppendBlocks={pendingAppendBlocks}
          onConsumedAppendBlocks={onConsumedAppendBlocks}
          onSendSelectionToCanvas={onSendSelectionToCanvas}
          onConvertSelectionToDiagram={onConvertSelectionToDiagram}
          onArticleMetaChange={onArticleMetaChange}
        />
      </div>
    </aside>
  );
}
