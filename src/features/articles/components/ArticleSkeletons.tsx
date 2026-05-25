import type { HomeViewMode } from '@/features/home/types';

export function ArticleCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  return (
    <>
      {Array.from({ length: viewMode === 'cards' ? 3 : 4 }).map((_, index) => (
        <article key={index} className="article-card skeleton-card" aria-hidden="true">
          {viewMode === 'cards' ? <div className="skeleton-media" /> : null}
          <div className="article-card-content">
            <span className="skeleton-line title" />
            <span className="skeleton-line" />
          </div>
          <div className={viewMode === 'cards' ? 'card-actions' : undefined}>
            <span className="skeleton-button" />
            <span className="skeleton-icon" />
          </div>
        </article>
      ))}
    </>
  );
}

export function ArticleEditorSkeleton() {
  return (
    <div className="article-document-skeleton" aria-hidden="true">
      <span className="article-skeleton-title" />
      <div className="article-skeleton-block">
        <span className="article-skeleton-line wide" />
        <span className="article-skeleton-line" />
        <span className="article-skeleton-line short" />
      </div>
      <div className="article-skeleton-block compact">
        <span className="article-skeleton-line medium" />
        <span className="article-skeleton-line wide" />
        <span className="article-skeleton-line" />
      </div>
      <div className="article-skeleton-block">
        <span className="article-skeleton-line short" />
        <span className="article-skeleton-line wide" />
      </div>
    </div>
  );
}
