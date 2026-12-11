import { Check, CornerDownLeft, RefreshCw, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import { computeKeyboardAvoidingCardStyle } from './ArticleTouchKeyboardBar';

export const articleRewritePreviewWidth = 360;
export const articleRewritePreviewMaxHeight = 320;

export type ArticleRewritePreviewProps = {
  original: string;
  suggestion: string;
  x: number;
  y: number;
  t: Messages;
  keyboardAvoiding?: boolean;
  regenerating?: boolean;
  onAccept: () => void;
  onInsertBelow?: () => void;
  onRegenerate?: () => void;
  onDiscard: () => void;
};

export function ArticleRewritePreview({
  original,
  suggestion,
  x,
  y,
  t,
  keyboardAvoiding = false,
  regenerating = false,
  onAccept,
  onInsertBelow,
  onRegenerate,
  onDiscard,
}: ArticleRewritePreviewProps) {
  const cardStyle = computeKeyboardAvoidingCardStyle(keyboardAvoiding, {
    x,
    y,
    width: articleRewritePreviewWidth,
    maxHeight: articleRewritePreviewMaxHeight,
  });

  if (keyboardAvoiding) {
    return (
      <div
        role="dialog"
        aria-label={t.rewritePreviewTitle}
        data-slot="article-rewrite-preview"
        data-keyboard-avoiding="true"
        className="fixed z-[120] flex flex-col overflow-hidden rounded-[14px] glass-strong border border-[color:var(--line-strong)] shadow-[0_8px_28px_rgba(15,23,42,0.12)]"
        style={cardStyle}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onDiscard();
          }
        }}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color:var(--line)] px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-sm font-extrabold text-[color:var(--ink)]">
            <Sparkles size={14} className="text-[color:var(--theme)]" />
            <span>{t.rewritePreviewTitle}</span>
          </div>
          <button
            type="button"
            aria-label={t.cancel}
            onClick={onDiscard}
            className="flex size-11 -mr-2 items-center justify-center rounded-[10px] text-[color:var(--muted-soft)] hover:text-[color:var(--ink)]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3.5 py-2.5">
          <p className="m-0 rounded-[10px] bg-[color:var(--diff-removed-soft)] px-2.5 py-1.5 text-sm text-[color:var(--diff-removed)] line-through whitespace-pre-wrap">
            {original}
          </p>
          <p className="m-0 rounded-[10px] bg-[color:var(--diff-added-soft)] px-2.5 py-2 text-sm leading-6 text-[color:var(--ink)] whitespace-pre-wrap">
            {suggestion}
          </p>
        </div>

        <div
          data-slot="article-rewrite-actions"
          className="flex h-12 shrink-0 flex-nowrap items-center justify-between gap-1.5 border-t border-[color:var(--line)] bg-[color:var(--surface)] px-2"
        >
          <button
            type="button"
            data-slot="rewrite-replace-button"
            disabled={regenerating}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onAccept}
            className="flex min-h-11 min-w-11 flex-1 cursor-pointer items-center justify-center gap-1 rounded-[10px] bg-[color:var(--theme)] px-2.5 text-xs font-bold text-white transition-transform active:scale-95 disabled:opacity-40"
          >
            <Check size={14} />
            <span className="truncate">{t.articleRewriteReplace}</span>
          </button>

          {onInsertBelow ? (
            <button
              type="button"
              data-slot="rewrite-insert-below-button"
              disabled={regenerating}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onInsertBelow}
              className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-2.5 text-xs font-bold text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-40"
            >
              <CornerDownLeft size={13} />
              <span className="truncate">{t.articleRewriteInsertBelow}</span>
            </button>
          ) : null}

          {onRegenerate ? (
            <button
              type="button"
              data-slot="rewrite-regenerate-button"
              disabled={regenerating}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onRegenerate}
              className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-1 rounded-[10px] border border-[color:var(--line)] bg-[color:var(--surface-subtle)] px-2.5 text-xs font-bold text-[color:var(--ink)] transition-transform active:scale-95 disabled:opacity-40"
            >
              <RefreshCw size={13} className={regenerating ? 'animate-spin' : ''} />
              <span className="truncate">{t.articleRewriteRegenerate}</span>
            </button>
          ) : null}

          <button
            type="button"
            data-slot="rewrite-cancel-button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onDiscard}
            className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-[10px] px-2 text-xs font-bold text-[color:var(--muted-soft)] transition-transform active:scale-95 hover:text-[color:var(--ink)]"
          >
            {t.cancel}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-label={t.rewritePreviewTitle}
      data-slot="article-rewrite-preview"
      data-keyboard-avoiding="false"
      className="fixed z-[120] grid gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900"
      style={cardStyle}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onDiscard();
        }
      }}
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <Sparkles size={14} className="text-[color:var(--theme)]" />
        {t.rewritePreviewTitle}
      </div>
      <p className="max-h-20 overflow-auto whitespace-pre-wrap text-sm text-slate-400 line-through">{original}</p>
      <p className="max-h-40 overflow-auto whitespace-pre-wrap text-sm leading-6 text-slate-900 dark:text-slate-100">{suggestion}</p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDiscard}>
          {t.discardRewrite}
        </Button>
        {onInsertBelow ? (
          <Button type="button" variant="outline" size="sm" disabled={regenerating} onClick={onInsertBelow}>
            {t.articleRewriteInsertBelow}
          </Button>
        ) : null}
        {onRegenerate ? (
          <Button type="button" variant="ghost" size="sm" disabled={regenerating} onClick={onRegenerate}>
            <RefreshCw size={13} className={regenerating ? 'animate-spin' : ''} />
            {t.articleRewriteRegenerate}
          </Button>
        ) : null}
        <Button type="button" size="sm" autoFocus disabled={regenerating} onClick={onAccept}>
          <Check size={14} />
          {t.acceptRewrite}
        </Button>
      </div>
    </div>
  );
}
