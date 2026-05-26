import { useAuth } from '@clerk/clerk-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FilePlus2, FolderOpen, RefreshCw, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import { ArticlePreviewPlaceholder } from '@/features/home/components/CardPreviews';
import { showToast } from '@/lib/notifications';
import {
  cardActionsClassName,
  cardAsTileClassName,
  cardClassName,
  cardContentClassName,
  cardMetaClassName,
  cardStrongClassName,
  cardsGridClassName,
  emptyGridClassName,
  listGridClassName,
  sectionActionsClassName,
  sectionFillClassName,
  sectionHeaderClassName,
  sectionTitleClassName,
  statusTextClassName,
} from '@/features/home/components/homeStyles';
import type { HomeViewMode } from '@/features/home/types';
import type { ArticleSummary } from '@/types';
import { createArticleId } from '../articleContent';
import type { ArticleLibraryProps } from '../types';
import { ArticleCardSkeleton } from './ArticleSkeletons';

export function ArticleList({
  apiEndpoint,
  t,
  onOpenArticle,
  viewMode = 'cards',
  viewToggle,
  workspaceId = 'default',
  projectId = 'default',
}: Pick<ArticleLibraryProps, 'apiEndpoint' | 't' | 'onOpenArticle'> & { viewMode?: HomeViewMode; viewToggle?: ReactNode; workspaceId?: string; projectId?: string }) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [status, setStatus] = useState('');
  const getArticleToken = () => (workspaceId && workspaceId !== 'default' ? getToken({ organizationId: workspaceId, skipCache: true }) : getToken());

  const articlesQuery = useQuery({
    queryKey: ['articles', endpoint, workspaceId, projectId],
    enabled: Boolean(endpoint),
    queryFn: async () => {
      if (!endpoint) return [];
      const token = await getArticleToken();
      const query = `workspaceId=${encodeURIComponent(workspaceId)}&projectId=${encodeURIComponent(projectId)}`;
      const response = await fetch(`${endpoint}/articles?${query}`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to load articles');
      const data = (await response.json()) as { articles?: ArticleSummary[] };
      return data.articles ?? [];
    },
  });

  const articles = articlesQuery.data ?? [];
  const loading = articlesQuery.isPending || articlesQuery.isFetching;

  useEffect(() => {
    if (articlesQuery.isError) showToast(t.articleLoadFailed, 'error');
  }, [articlesQuery.isError, t.articleLoadFailed]);

  const loadArticles = () => {
    if (!endpoint) {
      setStatus(t.noDatabase);
      showToast(t.noDatabase, 'error');
      return;
    }
    setStatus('');
    void articlesQuery.refetch().then((result) => {
      if (result.isError) {
        setStatus(t.articleLoadFailed);
        showToast(t.articleLoadFailed, 'error');
        return;
      }

      setStatus(t.loaded);
      showToast(t.loaded, 'success');
    });
  };

  const deleteArticleMutation = useMutation({
    mutationFn: async (articleId: string) => {
      if (!endpoint) throw new Error('Missing endpoint');
      const token = await getArticleToken();
      const response = await fetch(`${endpoint}/articles/${encodeURIComponent(articleId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to delete article');
    },
    onSuccess: () => {
      setStatus(t.deleted);
      showToast(t.deleted, 'success');
      void queryClient.invalidateQueries({ queryKey: ['articles'] });
    },
    onError: () => {
      setStatus(t.articleDeleteFailed);
      showToast(t.articleDeleteFailed, 'error');
    },
  });

  const deleteArticle = (articleId: string) => {
    deleteArticleMutation.mutate(articleId);
  };

  const showSkeleton = articlesQuery.isPending;
  const isBusy = loading || deleteArticleMutation.isPending;
  const showEmptyState = articles.length === 0 && !loading && !articlesQuery.isError;
  const listClassName = [viewMode === 'cards' ? cardsGridClassName : listGridClassName, showEmptyState ? emptyGridClassName : ''].filter(Boolean).join(' ');

  return (
    <section className={sectionFillClassName}>
      <div className={sectionHeaderClassName}>
        <h2 className={sectionTitleClassName}>{t.articles}</h2>
        <div className={sectionActionsClassName}>
          {viewToggle}
          <Button type="button" onClick={() => onOpenArticle(createArticleId())}>
            <FilePlus2 size={16} />
            {t.newArticle}
          </Button>
          <Button type="button" variant="outline" disabled={isBusy} onClick={loadArticles}>
            <RefreshCw size={16} />
            {t.refresh}
          </Button>
        </div>
      </div>
      {status ? <p className={statusTextClassName}>{status}</p> : null}
      <div className={listClassName}>
        {articlesQuery.isError ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">{t.articleLoadFailed}</div> : null}
        {showSkeleton ? <ArticleCardSkeleton viewMode={viewMode} /> : null}
        {showEmptyState ? <EmptyListState message={t.noArticles} /> : null}
        {articles.map((article) => (
          <article
            key={article.articleId}
            className={viewMode === 'cards' ? cardAsTileClassName : cardClassName}
            role="button"
            tabIndex={0}
            onClick={() => onOpenArticle(article.articleId)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpenArticle(article.articleId);
              }
            }}
          >
            {viewMode === 'cards' ? (
              <>
                <ArticlePreviewPlaceholder />
                <div className={cardContentClassName}>
                  <strong className={cardStrongClassName}>{article.title}</strong>
                  <span className={`${cardMetaClassName} line-clamp-3`}>{article.excerpt || t.emptyArticle}</span>
                </div>
                <div className={cardActionsClassName}>
                  <Button
                    type="button"
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenArticle(article.articleId);
                    }}
                  >
                    <FolderOpen size={16} />
                    {t.openArticle}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    title={t.deleteArticle}
                    aria-label={t.deleteArticle}
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      deleteArticle(article.articleId);
                    }}
                  >
                    <Trash2 size={16} />
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className={cardContentClassName}>
                  <strong className={cardStrongClassName}>{article.title}</strong>
                  <span className={cardMetaClassName}>{article.excerpt || t.emptyArticle}</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title={t.deleteArticle}
                  aria-label={t.deleteArticle}
                  disabled={isBusy}
                  onClick={(event) => {
                    event.stopPropagation();
                    deleteArticle(article.articleId);
                  }}
                >
                  <Trash2 size={16} />
                </Button>
              </>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
