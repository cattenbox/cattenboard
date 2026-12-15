import { ArrowUpRight, ChevronRight, FileText, Network, PanelsTopLeft, Plus, Presentation } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { createArticleId } from '@/features/articles/articleContent';
import { ResourcePreview, resourceDescription } from '@/features/resources/ResourcePreview';
import { recentFirst, recentVisits, rememberVisit } from '@/features/resources/recent';
import { useResources } from '@/features/resources/storage';
import type { BoardHomeProps, HomeSection, Scope } from '../types';
import { useProjectList } from '../useProjectList';
import './resource-library.css';

type Props = Pick<BoardHomeProps, 'apiEndpoint' | 't' | 'onNewBoard' | 'onOpenArticle' | 'language'> & {
  section: 'recent' | 'mindmaps' | 'slides';
  scope: Scope;
  onOpen: (id: string) => void;
  select: (section: HomeSection) => void;
};

export function ResourceLibrary({
  section,
  scope,
  t,
  language,
  apiEndpoint,
  onNewBoard,
  onOpenArticle,
  onOpen,
  select,
}: Props) {
  const [filter, setFilter] = useState('');
  const { catalog, scope: key, local } = useResources();
  const recent = section === 'recent';
  const options = { apiEndpoint, ...scope, enabled: recent && !local };
  const boards = useProjectList('boards', options);
  const articles = useProjectList('articles', options);
  const navigate = useNavigate();
  const visits = recentVisits(key);
  const documents = recentFirst(
    [
      ...boards.items.map((item) => ({
        id: item.boardId,
        title: item.name,
        kind: 'board' as const,
        updatedAt: item.updatedAt,
      })),
      ...articles.items.map((item) => ({
        id: item.articleId,
        title: item.title,
        kind: 'article' as const,
        updatedAt: item.updatedAt,
      })),
    ].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    visits,
  ).slice(0, 8);
  const map = section === 'mindmaps';
  const all = catalog.data?.items ?? [];
  const items = recent
    ? recentFirst(all, visits).slice(0, 2)
    : all.filter((v) => v.kind === (map ? 'mindmap' : 'slides'));
  const matching = items.filter((v) => v.title.toLowerCase().includes(filter.trim().toLowerCase()));
  const date = (value?: string) =>
    value && !isNaN(Date.parse(value))
      ? new Date(value).toLocaleDateString(language, { month: 'short', day: 'numeric', year: 'numeric' })
      : '';
  const canCreate = catalog.data?.editable;
  const createLabel = map ? t.newMindMap : t.newSlideDeck;
  return (
    <section className="library">
      {recent && (
        <div className="library-shortcuts">
          <h2>{t.resourceGroup}</h2>
          <button onClick={() => select('mindmaps')}>
            <Network />
            {t.openMap}
            <ChevronRight />
          </button>
          <button onClick={() => select('slides')}>
            <Presentation />
            {t.arrangeSlides}
            <ChevronRight />
          </button>
        </div>
      )}
      <header>
        <h1>
          {recent ? t.recentItems : map ? t.openMap : t.arrangeSlides}{' '}
          {!recent && <small>{items.length}</small>}
        </h1>
        {recent ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button>
                <Plus />
                {t.newBoard}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {!local && (
                <>
                  <DropdownMenuItem onSelect={() => onNewBoard(scope)}>
                    <PanelsTopLeft />
                    {t.newCanvas}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onOpenArticle(createArticleId())}>
                    <FileText />
                    {t.newArticle}
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuItem disabled={!canCreate} onSelect={() => onOpen('new-mindmap')}>
                <Network />
                {t.newMindMap}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canCreate} onSelect={() => onOpen('new-slides')}>
                <Presentation />
                {t.newSlideDeck}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          canCreate && (
            <Button onClick={() => onOpen(map ? 'new-mindmap' : 'new-slides')}>
              <Plus />
              {createLabel}
            </Button>
          )
        )}
      </header>
      {!recent && (
        <div className="library-filter">
          <h2>{t.recentlyEdited}</h2>
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label={t.resourceFilter}
            placeholder={t.resourceFilter}
          />
        </div>
      )}
      {catalog.isError && (
        <button role="alert" onClick={() => void catalog.refetch()}>
          {t.loadFailed} · {t.resourceRetry}
        </button>
      )}
      {catalog.isPending && <p role="status">{t.loading}</p>}
      <div className={recent ? 'library-cards library-recent' : 'library-cards'}>
        {matching.map((item) => (
          <button key={item.id} onClick={() => onOpen(item.id)}>
            <ResourcePreview item={item} />
            <span className="library-meta">
              {item.kind === 'mindmap' ? <Network /> : <Presentation />}
              <span>
                <strong>{item.title}</strong>
                <small>
                  {resourceDescription(item, t)} {date(item.updatedAt)}
                </small>
              </span>
              <ArrowUpRight />
            </span>
          </button>
        ))}
        {catalog.isSuccess &&
          !matching.length &&
          (filter.trim() ? (
            <p>{t.searchNoResults}</p>
          ) : canCreate ? (
            (recent ? (['mindmap', 'slides'] as const) : [map ? 'mindmap' : 'slides']).map((kind) => (
              <button key={kind} className="library-blank" onClick={() => onOpen('new-' + kind)}>
                {kind === 'mindmap' ? <Network /> : <Presentation />}
                {kind === 'mindmap' ? t.newMindMap : t.newSlideDeck}
                <Plus />
              </button>
            ))
          ) : (
            <p>{t.noResources}</p>
          ))}
      </div>
      {recent && !local && (
        <section className="library-docs">
          <h2>{t.recentDocuments}</h2>
          {documents.map((doc) => (
            <button
              key={doc.kind + doc.id}
              onClick={() => {
                rememberVisit(key, doc);
                if (doc.kind === 'board')
                  void navigate({ to: '/boards/$boardId', params: { boardId: doc.id } });
                else onOpenArticle(doc.id);
              }}
            >
              {doc.kind === 'board' ? <PanelsTopLeft /> : <FileText />}
              <strong>{doc.title}</strong>
              <small>{doc.kind === 'board' ? t.searchBoard : t.searchArticle}</small>
              <small>{date(doc.updatedAt)}</small>
              <ChevronRight />
            </button>
          ))}
          {[boards.query, articles.query].some((query) => query.isError) ? (
            <button
              onClick={() => {
                void boards.query.refetch();
                void articles.query.refetch();
              }}
            >
              {t.loadFailed} · {t.resourceRetry}
            </button>
          ) : (
            !documents.length && (
              <p>{boards.query.isPending || articles.query.isPending ? t.loading : t.noDocuments}</p>
            )
          )}
        </section>
      )}
    </section>
  );
}
