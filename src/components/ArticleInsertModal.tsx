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
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800/80 pb-3 mb-1">
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          {availableArticles.length === 0 ? t.noAvailableArticles : `${availableArticles.length} ${t.articles}`}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 border-slate-200/60 dark:border-slate-800/80"
          disabled={loading}
          onClick={() => void loadArticles({ notifyResult: true })}
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
          {t.refresh}
        </Button>
      </div>
      {status ? <p className={statusTextClassName}>{status}</p> : null}
      <div className="grid gap-3 max-h-[380px] overflow-y-auto pr-1">
        {availableArticles.length === 0 && !loading ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">{articles.length === 0 ? t.noArticles : t.noAvailableArticles}</div> : null}
        {availableArticles.map((article) => (
          <Button
            key={article.articleId}
            type="button"
            variant="ghost"
            className="w-full h-auto justify-start gap-3.5 p-3.5 text-left rounded-xl border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900/90 shadow-sm hover:bg-slate-50 dark:hover:bg-slate-850 hover:border-slate-300 dark:hover:border-slate-700 transition-all duration-200 whitespace-normal"
            onClick={() => {
              onInsert(article);
              onClose();
            }}
          >
            <FileText size={18} className="shrink-0 text-cyan-600 dark:text-cyan-400" />
            <div className="flex flex-col flex-1 min-w-0 overflow-hidden whitespace-normal">
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 line-clamp-1 leading-snug w-full">
                {article.title}
              </span>
              <span className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mt-1 leading-relaxed w-full">
                {article.excerpt || t.emptyArticle}
              </span>
            </div>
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
