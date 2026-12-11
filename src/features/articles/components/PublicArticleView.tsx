import { useEffect, useMemo, useRef, useState } from 'react';
import { extractArticleHeadings } from '@/features/articles/articleHeadings';
import { countArticleWords, estimateReadingMinutes } from '@/features/articles/articleStats';
import { TracingBeam } from '@/components/ui/tracing-beam';
import { sanitizeArticleHtml } from '@/lib/sanitizeHtml';
import type { Messages } from '@/i18n';
import type { ArticleDocument } from '@/types';

export const publicArticleUsesTracingBeam = true;
export const publicArticlePageClassName = 'h-screen overflow-y-auto bg-[#f7f8fa] px-5 py-10 text-slate-950';

export const publicArticleSurfaceClassName = [
  'public-article-surface text-base leading-7 text-slate-800',
  '[&_h1]:mb-3 [&_h1]:mt-6 [&_h1]:text-3xl [&_h1]:font-black [&_h1]:text-slate-950',
  '[&_h2]:mb-3 [&_h2]:mt-6 [&_h2]:text-2xl [&_h2]:font-black [&_h2]:text-slate-950',
  '[&_h3]:mb-3 [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-black [&_h3]:text-slate-950',
  '[&_p]:my-3 [&_a]:text-slate-950 [&_a]:underline [&_a]:decoration-slate-300 [&_a]:underline-offset-4',
  '[&_img]:my-5 [&_img]:block [&_img]:max-h-[520px] [&_img]:max-w-full [&_img]:rounded-lg [&_img]:shadow-lg',
  '[&_table]:my-5 [&_table]:w-full [&_table]:table-fixed [&_table]:overflow-hidden [&_table]:rounded-lg [&_table]:border [&_table]:border-slate-300',
  '[&_td]:relative [&_td]:min-w-[72px] [&_td]:border [&_td]:border-slate-300 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
  '[&_th]:relative [&_th]:min-w-[72px] [&_th]:border [&_th]:border-slate-300 [&_th]:bg-slate-50 [&_th]:px-3 [&_th]:py-2 [&_th]:align-top [&_th]:font-bold [&_th]:text-slate-950',
  '[&_blockquote]:my-4 [&_blockquote]:border-l-4 [&_blockquote]:border-slate-300 [&_blockquote]:pl-4 [&_blockquote]:text-slate-600',
  '[&_pre]:my-4 [&_pre]:overflow-auto [&_pre]:rounded-xl [&_pre]:bg-slate-950 [&_pre]:p-4 [&_pre]:text-sm [&_pre]:text-slate-50',
  '[&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-sm [&_code]:text-slate-900 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-slate-50',
  '[&_.article-callout]:my-4 [&_.article-callout]:flex [&_.article-callout]:items-start [&_.article-callout]:gap-3 [&_.article-callout]:rounded-xl [&_.article-callout]:border [&_.article-callout]:border-[rgba(var(--theme-rgb),0.2)] [&_.article-callout]:bg-[rgba(var(--theme-rgb),0.06)] [&_.article-callout]:p-4',
  '[&_.article-callout[data-tone=warning]]:border-amber-500/30 [&_.article-callout[data-tone=warning]]:bg-amber-500/10',
  '[&_.article-callout[data-tone=success]]:border-emerald-500/30 [&_.article-callout[data-tone=success]]:bg-emerald-500/10',
  '[&_.article-callout[data-tone=danger]]:border-rose-500/30 [&_.article-callout[data-tone=danger]]:bg-rose-500/10',
  '[&_.article-callout[data-tone=purple]]:border-violet-500/30 [&_.article-callout[data-tone=purple]]:bg-violet-500/10',
  '[&_.article-callout[data-tone=neutral]]:border-slate-400/30 [&_.article-callout[data-tone=neutral]]:bg-slate-500/10',
  '[&_.article-callout-icon]:grid [&_.article-callout-icon]:size-7 [&_.article-callout-icon]:shrink-0 [&_.article-callout-icon]:place-items-center [&_.article-callout-icon]:rounded-lg [&_.article-callout-icon]:bg-white/80 [&_.article-callout-icon]:text-base [&_.article-callout-icon]:font-bold',
  '[&_ul:not([data-task-list])]:my-3 [&_ul:not([data-task-list])]:list-disc [&_ul:not([data-task-list])]:pl-6',
  '[&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6',
  '[&_li>p]:my-1',
  '[&_.article-task-list]:my-3 [&_.article-task-list]:grid [&_.article-task-list]:gap-1 [&_.article-task-list]:pl-0 [&_.article-task-list]:list-none',
  '[&_.article-task-item]:flex [&_.article-task-item]:items-start [&_.article-task-item]:gap-2.5',
  '[&_.article-task-checkbox]:mt-[5px] [&_.article-task-checkbox]:grid [&_.article-task-checkbox]:size-[18px] [&_.article-task-checkbox]:shrink-0 [&_.article-task-checkbox]:place-items-center [&_.article-task-checkbox]:rounded-[5px] [&_.article-task-checkbox]:border [&_.article-task-checkbox]:border-slate-300 [&_.article-task-checkbox]:bg-white [&_.article-task-checkbox]:text-[11px] [&_.article-task-checkbox]:font-bold',
  '[&_.article-task-item[data-checked=true]_.article-task-checkbox]:border-[color:var(--theme)] [&_.article-task-item[data-checked=true]_.article-task-checkbox]:bg-[color:var(--theme)] [&_.article-task-item[data-checked=true]_.article-task-checkbox]:text-white',
  '[&_.article-task-item[data-checked=true]_.article-task-body]:text-slate-400 [&_.article-task-item[data-checked=true]_.article-task-body]:line-through [&_.article-task-body_p]:!my-0',
  '[&_.article-toggle]:my-4 [&_.article-toggle]:rounded-xl [&_.article-toggle]:border [&_.article-toggle]:border-slate-200 [&_.article-toggle]:bg-slate-50/70 [&_.article-toggle]:p-3',
  '[&_.article-toggle-summary]:cursor-pointer [&_.article-toggle-summary]:text-sm [&_.article-toggle-summary]:font-bold [&_.article-toggle-summary]:text-slate-900',
  '[&_.article-toggle-body]:mt-2 [&_.article-toggle-body]:border-l-2 [&_.article-toggle-body]:border-slate-200 [&_.article-toggle-body]:pl-4',
  '[&_.article-columns]:my-5 [&_.article-columns]:grid [&_.article-columns]:grid-cols-2 [&_.article-columns]:gap-4 max-[680px]:[&_.article-columns]:!grid-cols-1',
  '[&_.article-columns[data-col-count="2"]]:grid-cols-2 [&_.article-columns[data-col-count="3"]]:grid-cols-3 [&_.article-columns[data-col-count="4"]]:grid-cols-4 max-[680px]:[&_.article-columns[data-col-count="2"]]:!grid-cols-1 max-[680px]:[&_.article-columns[data-col-count="3"]]:!grid-cols-1 max-[680px]:[&_.article-columns[data-col-count="4"]]:!grid-cols-1',
  '[&_.article-column]:min-w-0 [&_.article-column]:rounded-xl [&_.article-column]:border [&_.article-column]:border-slate-200/80 [&_.article-column]:bg-slate-50/40 [&_.article-column]:p-3',
  '[&_.article-board-embed]:my-4 [&_.article-board-embed]:grid [&_.article-board-embed]:grid-cols-[120px_minmax(0,1fr)] [&_.article-board-embed]:gap-4 [&_.article-board-embed]:rounded-lg [&_.article-board-embed]:border [&_.article-board-embed]:border-slate-200 [&_.article-board-embed]:bg-white [&_.article-board-embed]:p-3 [&_.article-board-embed]:shadow-sm',
  '[&_.article-board-embed-preview]:h-20 [&_.article-board-embed-preview]:rounded-lg [&_.article-board-embed-preview]:bg-slate-100 [&_.article-board-embed-content]:grid [&_.article-board-embed-content]:content-center [&_.article-board-embed-content]:gap-1',
].join(' ');

type PublicArticleViewProps = {
  apiEndpoint?: string;
  shareId?: string;
  t: Messages;
};

export function PublicArticleView({ apiEndpoint, shareId, t }: PublicArticleViewProps) {
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const scrollContainerRef = useRef<HTMLElement>(null);
  const [article, setArticle] = useState<ArticleDocument | null>(null);
  const [loading, setLoading] = useState(Boolean(shareId));
  const [error, setError] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);
  const headings = useMemo(() => (article ? extractArticleHeadings(article.content) : []), [article]);
  const readingMinutes = useMemo(() => {
    if (!article) return 1;
    const plain = article.html.replace(/<[^>]+>/g, ' ');
    return estimateReadingMinutes(countArticleWords(plain));
  }, [article]);

  const scrollToHeading = (index: number) => {
    bodyRef.current?.querySelectorAll('h1, h2, h3')[index]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  useEffect(() => {
    if (!endpoint || !shareId) {
      setLoading(false);
      setError(t.publicArticleNotFound);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    fetch(`${endpoint}/public-articles/${encodeURIComponent(shareId)}`)
      .then(async (response) => {
        if (response.status === 404) throw new Error(t.publicArticleNotFound);
        if (!response.ok) throw new Error(t.publicArticleLoadFailed);

        const data = (await response.json()) as { article?: ArticleDocument };
        if (!data.article) throw new Error(t.publicArticleNotFound);
        return data.article;
      })
      .then((nextArticle) => {
        if (!cancelled) setArticle(nextArticle);
      })
      .catch((nextError: Error) => {
        if (!cancelled) setError(nextError.message || t.publicArticleLoadFailed);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [endpoint, shareId, t.publicArticleLoadFailed, t.publicArticleNotFound]);

  return (
    <main ref={scrollContainerRef} className={publicArticlePageClassName}>
      <article className="mx-auto w-[min(860px,100%)] overflow-x-hidden rounded-lg border border-slate-200 bg-white p-6 shadow-sm md:p-10">
        <div className="mb-8 flex items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <span className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Cattenbox</span>
          <div className="flex items-center gap-3 text-xs font-semibold text-slate-500">
            {article ? <span>{t.readingMinutes(readingMinutes)}</span> : null}
            {article?.publishedAt ? <time>{new Date(article.publishedAt).toLocaleDateString()}</time> : null}
          </div>
        </div>

        {loading ? <div className="h-32 animate-pulse rounded-lg bg-slate-100" /> : null}
        {!loading && error ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm font-semibold text-slate-600">{error}</div> : null}
        {!loading && article ? (
          <>
            <h1 className="mb-6 text-3xl font-black leading-tight text-slate-950 md:text-5xl">{article.title}</h1>
            {headings.length >= 2 ? (
              <nav aria-label={t.tableOfContents} className="mb-8 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <p className="mb-2 text-xs font-black uppercase tracking-[0.16em] text-slate-500">{t.tableOfContents}</p>
                <ol className="grid gap-1">
                  {headings.map((heading) => (
                    <li key={heading.index} className={heading.level === 2 ? 'pl-4' : heading.level === 3 ? 'pl-8' : ''}>
                      <button
                        type="button"
                        className="cursor-pointer text-left text-sm text-slate-700 underline-offset-4 hover:text-slate-950 hover:underline"
                        onClick={() => scrollToHeading(heading.index)}
                      >
                        {heading.text}
                      </button>
                    </li>
                  ))}
                </ol>
              </nav>
            ) : null}
            <TracingBeam className="max-w-none pl-0 md:pl-10" containerRef={scrollContainerRef}>
              <div ref={bodyRef} className={publicArticleSurfaceClassName} dangerouslySetInnerHTML={{ __html: sanitizeArticleHtml(article.html) }} />
            </TracingBeam>
          </>
        ) : null}
      </article>
    </main>
  );
}
