import { useEffect, useMemo, useRef, useState } from 'react';
import { extractArticleHeadings } from '@/features/articles/articleHeadings';
import { countArticleWords, estimateReadingMinutes } from '@/features/articles/articleStats';
import { TracingBeam } from '@/components/ui/tracing-beam';
import { PublicArticleBody } from './PublicArticleBody';
import type { Messages } from '@/i18n';
import type { ArticleDocument } from '@/types';

export const publicArticleUsesTracingBeam = true;
export const publicArticlePageClassName = 'h-screen overflow-y-auto bg-[#f7f8fa] px-5 py-10 text-slate-950';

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
              <PublicArticleBody ref={bodyRef} html={article.html} />
            </TracingBeam>
          </>
        ) : null}
      </article>
    </main>
  );
}
