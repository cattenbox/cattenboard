import type { BoardHomeProps, HomeViewMode } from '../types';

export function BoardCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  return (
    <>
      {Array.from({ length: viewMode === 'cards' ? 3 : 4 }).map((_, index) => (
        <article key={index} className="board-card skeleton-card" aria-hidden="true">
          {viewMode === 'cards' ? <div className="skeleton-media" /> : null}
          <div>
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

export function AgentCardSkeleton({ viewMode }: { viewMode: HomeViewMode }) {
  return (
    <>
      {Array.from({ length: viewMode === 'cards' ? 3 : 4 }).map((_, index) => (
        <article key={index} className="article-card skeleton-card" aria-hidden="true">
          {viewMode === 'cards' ? <div className="agent-card-preview skeleton-media" /> : null}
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

export function HomeLoadingShell({ t }: Pick<BoardHomeProps, 't'>) {
  return (
    <div className="home-app-shell home-loading-shell" role="status" aria-live="polite" aria-busy="true">
      <aside className="home-sidebar" aria-hidden="true">
        <div className="home-rail-brand">
          <div className="mark" />
        </div>
        <div className="home-rail-nav">
          <div className="home-loading-rail-item active" />
          <div className="home-loading-rail-item" />
          <div className="home-loading-rail-item" />
          <div className="home-loading-rail-item" />
        </div>
        <div className="home-rail-spacer" />
        <div className="home-loading-rail-item" />
      </aside>

      <div className="home-main">
        <header className="board-home-header rounded-none border-0 bg-transparent shadow-none backdrop-blur-none">
          <div className="home-loading-heading">
            <div className="home-loading-line short" />
            <div className="home-loading-line title" />
          </div>
          <div className="home-loading-actions">
            <div className="home-loading-dot" />
            <div className="home-loading-dot" />
            <div className="home-loading-avatar" />
          </div>
        </header>
        <div className="home-content">
          <div className="home-generation-page">
            <section className="board-home-section min-h-[248px] home-loading-composer">
              <div className="home-loading-composer-title">
                <div className="home-loading-dot warm" />
                <div>
                  <div className="home-loading-line heading" />
                  <div className="home-loading-line copy" />
                </div>
              </div>
              <div className="home-loading-textarea" />
              <div className="home-loading-controls">
                <div className="home-loading-pill" />
                <div className="home-loading-pill wide" />
                <div className="home-loading-button" />
              </div>
            </section>
            <section className="quick-actions-section" aria-hidden="true">
              <div className="home-loading-line section" />
              <div className="quick-action-grid">
                {Array.from({ length: 6 }).map((_, index) => (
                  <div key={index} className="quick-action-card home-loading-card">
                    <div className="quick-action-art" />
                    <div className="quick-action-copy">
                      <div className="home-loading-line card-title" />
                      <div className="home-loading-line card-copy" />
                      <div className="home-loading-pill small" />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
        <span className="home-loading-status">{t.loading}</span>
      </div>
    </div>
  );
}
