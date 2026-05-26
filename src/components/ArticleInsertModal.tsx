import { SignedIn, SignedOut, SignInButton, SignUpButton, useAuth } from '@clerk/clerk-react';
import { FileText, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { showToast, type ToastKind } from '@/lib/notifications';
import {
  cardShellClassName,
  modalBackdropClassName,
  modalHeaderClassName,
  modalPanelClassName,
  modalSubtitleClassName,
  modalTitleClassName,
  statusTextClassName,
} from '@/features/home/components/homeStyles';
import type { Messages } from '../i18n';
import type { ArticleSummary } from '../types';

type ArticleInsertModalProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  currentBoardId?: string;
  t: Messages;
  onClose: () => void;
  onInsert: (article: ArticleSummary) => void;
};

function AuthRequired({ showAuthActions = true, t }: { showAuthActions?: boolean; t: Messages }) {
  return (
    <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <p>{t.authSetupRequired}</p>
      {showAuthActions ? (
        <div className="flex items-center justify-start gap-2">
          <SignInButton mode="modal">
            <Button type="button">
              {t.signIn}
            </Button>
          </SignInButton>
          <SignUpButton mode="modal">
            <Button type="button" variant="outline">
              {t.signUp}
            </Button>
          </SignUpButton>
        </div>
      ) : null}
    </div>
  );
}

function ArticlePicker({ currentBoardId, apiEndpoint, t, onClose, onInsert }: Omit<ArticleInsertModalProps, 'authEnabled'>) {
  const { getToken } = useAuth();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);

  const setRequestStatus = (message: string, kind?: ToastKind) => {
    setStatus(message);
    if (kind) showToast(message, kind);
  };

  const loadArticles = async ({ notifyResult = false }: { notifyResult?: boolean } = {}) => {
    if (!endpoint) {
      setRequestStatus(t.noDatabase, 'error');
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
      if (notifyResult) showToast(t.loaded, 'success');
    } catch {
      setRequestStatus(t.articleLoadFailed, 'error');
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
      <div className="flex items-center gap-2">
        <span>{availableArticles.length === 0 ? t.noAvailableArticles : `${availableArticles.length} ${t.articles}`}</span>
        <Button type="button" variant="outline" disabled={loading} onClick={() => void loadArticles({ notifyResult: true })}>
          <RefreshCw size={16} />
          {t.refresh}
        </Button>
      </div>
      {status ? <p className={statusTextClassName}>{status}</p> : null}
      <div className="grid gap-3">
        {availableArticles.length === 0 && !loading ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">{articles.length === 0 ? t.noArticles : t.noAvailableArticles}</div> : null}
        {availableArticles.map((article) => (
          <Button
            key={article.articleId}
            type="button"
            variant="ghost"
            className={`${cardShellClassName} justify-start gap-3 p-3 text-left`}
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
          </Button>
        ))}
      </div>
    </>
  );
}

export function ArticleInsertModal({ authEnabled, currentBoardId, apiEndpoint, t, onClose, onInsert }: ArticleInsertModalProps) {
  return (
    <div className={modalBackdropClassName} role="presentation" onMouseDown={onClose}>
      <section className={modalPanelClassName} role="dialog" aria-modal="true" aria-labelledby="article-insert-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className={modalHeaderClassName}>
          <div>
            <h2 className={modalTitleClassName} id="article-insert-title">{t.insertArticle}</h2>
            <p className={modalSubtitleClassName}>{t.insertArticleSubtitle}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" title={t.close} aria-label={t.close} onClick={onClose}>
            <X size={16} />
          </Button>
        </div>

        {authEnabled ? (
          <>
            <SignedOut>
              <AuthRequired t={t} />
            </SignedOut>
            <SignedIn>
              <ArticlePicker currentBoardId={currentBoardId} apiEndpoint={apiEndpoint} t={t} onClose={onClose} onInsert={onInsert} />
            </SignedIn>
          </>
        ) : (
          <AuthRequired showAuthActions={false} t={t} />
        )}
      </section>
    </div>
  );
}
