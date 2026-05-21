import { SignedIn, SignedOut, SignInButton, SignUpButton, useAuth } from '@clerk/clerk-react';
import { FileText, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Messages } from '../i18n';
import type { ArticleSummary } from '../types';

type ArticleInsertModalProps = {
  authEnabled: boolean;
  databaseEndpoint?: string;
  currentBoardId?: string;
  t: Messages;
  onClose: () => void;
  onInsert: (article: ArticleSummary) => void;
};

function AuthRequired({ showAuthActions = true, t }: { showAuthActions?: boolean; t: Messages }) {
  return (
    <div className="auth-required-panel">
      <p>{t.authSetupRequired}</p>
      {showAuthActions ? (
        <div className="board-home-actions left">
          <SignInButton mode="modal">
            <button type="button" className="primary-button">
              {t.signIn}
            </button>
          </SignInButton>
          <SignUpButton mode="modal">
            <button type="button" className="ghost-button">
              {t.signUp}
            </button>
          </SignUpButton>
        </div>
      ) : null}
    </div>
  );
}

function ArticlePicker({ currentBoardId, databaseEndpoint, t, onClose, onInsert }: Omit<ArticleInsertModalProps, 'authEnabled'>) {
  const { getToken } = useAuth();
  const endpoint = databaseEndpoint?.replace(/\/$/, '');
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  const loadArticles = async () => {
    if (!endpoint) {
      setStatus(t.noDatabase);
      return;
    }

    setLoading(true);
    setStatus(t.loading);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/articles`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to load articles');

      const data = (await response.json()) as { articles?: ArticleSummary[] };
      setArticles(data.articles ?? []);
      setStatus('');
    } catch {
      setStatus(t.articleLoadFailed);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadArticles();
  }, []);

  const availableArticles = articles.filter((article) => !currentBoardId || (article.boardId !== currentBoardId && !article.embeddedBoardIds?.includes(currentBoardId)));

  return (
    <>
      <div className="asset-modal-toolbar">
        <span>{availableArticles.length === 0 ? t.noAvailableArticles : `${availableArticles.length} ${t.articles}`}</span>
        <button type="button" className="ghost-button" disabled={loading} onClick={loadArticles}>
          <RefreshCw size={16} />
          {t.refresh}
        </button>
      </div>
      {status ? <p className="board-home-status">{status}</p> : null}
      <div className="article-picker-list">
        {availableArticles.length === 0 && !loading ? <div className="empty-state">{articles.length === 0 ? t.noArticles : t.noAvailableArticles}</div> : null}
        {availableArticles.map((article) => (
          <button
            key={article.articleId}
            type="button"
            className="article-picker-card"
            onClick={() => {
              onInsert(article);
              onClose();
            }}
          >
            <FileText size={18} />
            <span>
              <strong>{article.title}</strong>
              <small>{article.excerpt || t.emptyArticle}</small>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

export function ArticleInsertModal({ authEnabled, currentBoardId, databaseEndpoint, t, onClose, onInsert }: ArticleInsertModalProps) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="asset-modal article-insert-modal" role="dialog" aria-modal="true" aria-labelledby="article-insert-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="asset-modal-header">
          <div>
            <h2 id="article-insert-title">{t.insertArticle}</h2>
            <p>{t.insertArticleSubtitle}</p>
          </div>
          <button type="button" className="icon-button" title={t.close} aria-label={t.close} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {authEnabled ? (
          <>
            <SignedOut>
              <AuthRequired t={t} />
            </SignedOut>
            <SignedIn>
              <ArticlePicker currentBoardId={currentBoardId} databaseEndpoint={databaseEndpoint} t={t} onClose={onClose} onInsert={onInsert} />
            </SignedIn>
          </>
        ) : (
          <AuthRequired showAuthActions={false} t={t} />
        )}
      </section>
    </div>
  );
}
