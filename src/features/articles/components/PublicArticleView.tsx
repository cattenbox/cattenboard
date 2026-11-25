import { useEffect, useMemo, useRef, useState } from 'react';
import { extractArticleHeadings } from '@/features/articles/articleHeadings';
import { TracingBeam } from '@/components/ui/tracing-beam';
import { sanitizeArticleHtml } from '@/lib/sanitizeHtml';
import type { Messages } from '@/i18n';
import type { ArticleDocument } from '@/types';

export const publicArticleUsesTracingBeam = true;
export const publicArticlePageClassName = 'h-screen overflow-y-auto bg-[#f7f8fa] px-5 py-10 text-slate-950';

export const publicArticleSurfaceClassName = [
  'text-base leading-7 text-slate-800',
  '[&_h1]:mb-3 [&_h1]:mt-6 [&_h1]:text-3xl [&_h1]:font-black [&_h1]:text-slate-950',
  '[&_h2]:mb-3 [&_h2]:mt-6 [&_h2]:text-2xl [&_h2]:font-black [&_h2]:text-slate-950',
  '[&_h3]:mb-3 [&_h3]:mt-6 [&_h3]:text-xl [&_h3]:font-black [&_h3]:text-slate-950',
  '[&_p]:my-3 [&_a]:text-slate-950 [&_a]:underline [&_a]:decoration-slate-300 [&_a]:underline-offset-4',
  '[&_img]:my-5 [&_img]:block [&_img]:max-h-[520px] [&_img]:max-w-full [&_img]:rounded-lg [&_img]:shadow-lg',
  '[&_table]:my-5 [&_table]:w-full [&_table]:table-fixed [&_table]:overflow-hidden [&_table]:rounded-lg [&_table]:border [&_table]:border-slate-300',
  '[&_td]:relative [&_td]:min-w-[72px] [&_td]:border [&_td]:border-slate-300 [&_td]:px-3 [&_td]:py-2 [&_td]:align-top',
  '[&_th]:relative [&_th]:min-w-[72px] [&_th]:border [&_th]:border-slate-300 [&_th]:bg-slate-50 [&_th]:px-3 [&_th]:py-2 [&_th]:align-top [&_th]:font-bold [&_th]:text-slate-950',
  '[&_blockquote]:my-4 [&_blockquote]:border-l-4 [&_blockquote]:border-slate-300 [&_blockquote]:pl-4 [&_blockquote]:text-slate-600',
  '[&_pre]:my-4 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-slate-950 [&_pre]:p-4 [&_pre]:text-sm [&_pre]:text-slate-50',
  '[&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-sm [&_code]:text-slate-900 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-slate-50',
  '[&_.article-callout]:my-4 [&_.article-callout]:flex [&_.article-callout]:gap-3 [&_.article-callout]:rounded-lg [&_.article-callout]:border [&_.article-callout]:border-[rgba(var(--theme-rgb),0.16)] [&_.article-callout]:bg-[rgba(var(--theme-rgb),0.06)] [&_.article-callout]:p-4',
  '[&_.article-callout-icon]:grid [&_.article-callout-icon]:size-6 [&_.article-callout-icon]:shrink-0 [&_.article-callout-icon]:place-items-center [&_.article-callout-icon]:rounded-full [&_.article-callout-icon]:bg-[color:var(--theme)] [&_.article-callout-icon]:text-sm [&_.article-callout-icon]:font-bold [&_.article-callout-icon]:text-white',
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
      <article className="mx-auto w-[min(860px,100%)] rounded-lg border border-slate-200 bg-white p-6 shadow-sm md:p-10">
        <div className="mb-8 flex items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <span className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">Cattenbox</span>
          {article?.publishedAt ? <time className="text-xs font-semibold text-slate-500">{new Date(article.publishedAt).toLocaleDateString()}</time> : null}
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
