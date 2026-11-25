import { Check, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';

export const articleRewritePreviewWidth = 360;
export const articleRewritePreviewMaxHeight = 320;

type ArticleRewritePreviewProps = {
  original: string;
  suggestion: string;
  x: number;
  y: number;
  t: Messages;
  onAccept: () => void;
  onDiscard: () => void;
};

export function ArticleRewritePreview({ original, suggestion, x, y, t, onAccept, onDiscard }: ArticleRewritePreviewProps) {
  return (
    <div
      role="dialog"
      aria-label={t.rewritePreviewTitle}
      className="fixed z-[140] grid gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-xl"
      style={{ left: x, top: y, width: articleRewritePreviewWidth, maxHeight: articleRewritePreviewMaxHeight }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onDiscard();
        }
      }}
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
        <Sparkles size={14} />
        {t.rewritePreviewTitle}
      </div>
      <p className="max-h-20 overflow-auto whitespace-pre-wrap text-sm text-slate-400 line-through">{original}</p>
      <p className="max-h-40 overflow-auto whitespace-pre-wrap text-sm leading-6 text-slate-900">{suggestion}</p>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDiscard}>
          {t.discardRewrite}
        </Button>
        <Button type="button" size="sm" autoFocus onClick={onAccept}>
          <Check size={14} />
          {t.acceptRewrite}
        </Button>
      </div>
    </div>
  );
}
