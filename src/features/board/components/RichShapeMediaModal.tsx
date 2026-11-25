import { StickyNote, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import type { BoardShape } from '@/types';

export type ActiveRichMediaShape =
  | Extract<BoardShape, { type: 'video' }>
  | Extract<BoardShape, { type: 'pdfPage' }>
  | null;

type RichShapeMediaModalProps = {
  item: ActiveRichMediaShape;
  t: Messages;
  onClose: () => void;
  onExtractPdfSticky?: (pdfShape: Extract<BoardShape, { type: 'pdfPage' }>, selectedExcerpt: string) => void;
};

function toEmbedVideoUrl(src: string): string | null {
  try {
    const u = new URL(src);
    if (u.hostname.includes('youtube.com') && u.searchParams.get('v')) {
      return `https://www.youtube.com/embed/${encodeURIComponent(u.searchParams.get('v')!)}`;
    }
    if (u.hostname === 'youtu.be' && u.pathname.length > 1) {
      return `https://www.youtube.com/embed/${encodeURIComponent(u.pathname.slice(1))}`;
    }
    if (u.hostname.includes('loom.com') && u.pathname.startsWith('/share/')) {
      return `https://www.loom.com/embed/${encodeURIComponent(u.pathname.slice('/share/'.length))}`;
    }
  } catch {
    // Data URL or relative path
  }
  return null;
}

export function RichShapeMediaModal({ item, t, onClose, onExtractPdfSticky }: RichShapeMediaModalProps) {
  if (!item) return null;

  const embedUrl = item.type === 'video' ? toEmbedVideoUrl(item.src) : null;

  return (
    <Dialog.Root open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[130] bg-slate-950/45 backdrop-blur-xs" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[140] flex max-h-[85vh] w-[min(720px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-hidden rounded-2xl p-5 glass-strong">
          <div className="flex items-center justify-between gap-3">
            <Dialog.Title className="truncate text-base font-black text-slate-900 dark:text-slate-100">
              {item.type === 'video' ? item.name : `${item.fileName} · p.${item.pageNumber}/${item.totalPages}`}
            </Dialog.Title>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t.close} onClick={onClose}>
              <X size={16} />
            </Button>
          </div>

          {item.type === 'video' ? (
            embedUrl ? (
              <iframe
                title={item.name}
                src={embedUrl}
                className="aspect-video w-full rounded-xl border border-slate-200 dark:border-slate-800"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : (
              <video controls autoPlay src={item.src} className="max-h-[65vh] w-full rounded-xl bg-black" />
            )
          ) : (
            <div className="flex flex-col gap-3 overflow-hidden">
              <div className="max-h-[52vh] overflow-y-auto whitespace-pre-wrap rounded-xl border border-amber-200/80 bg-amber-50/50 p-4 text-sm leading-relaxed text-slate-800 dark:border-amber-900/50 dark:bg-slate-900 dark:text-slate-200">
                {item.excerptText || '(No extractable text stream on this PDF page)'}
              </div>
              {onExtractPdfSticky ? (
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => {
                      const selection = window.getSelection()?.toString().trim();
                      onExtractPdfSticky(item, selection || item.excerptText);
                      onClose();
                    }}
                  >
                    <StickyNote size={14} />
                    {t.extractPdfSticky}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
