import { ARTICLE_REFERENCE_MIN_HEIGHT, ARTICLE_REFERENCE_WIDTH, getArticleReferenceLayout } from '@/articleLayout';
import type { AgentLayout, ArticleSummary, BoardShape, BoardSnapshot } from '@/types';

type GetToken = (options?: { organizationId?: string; skipCache?: boolean }) => Promise<string | null>;

export function getWorkspaceToken(getToken: GetToken, workspaceId: string) {
  return workspaceId && workspaceId !== 'default' ? getToken({ organizationId: workspaceId, skipCache: true }) : getToken();
}

export function isBoardSnapshot(value: unknown): value is BoardSnapshot {
  if (!value || typeof value !== 'object') return false;

  const snapshot = value as Partial<BoardSnapshot>;
  return snapshot.version === 1 && Array.isArray(snapshot.shapes) && Boolean(snapshot.viewport?.position);
}

export function createBoardId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `board-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createAgentId() {
  if ('randomUUID' in crypto) return crypto.randomUUID();
  return `agent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function buildGeneratedBoardShapes(articles: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>, name: string, layout: AgentLayout): BoardShape[] {
  const cardWidth = ARTICLE_REFERENCE_WIDTH;
  const cardHeights = articles.map((article) => getArticleReferenceLayout({ title: article.title, width: cardWidth }).height);
  const cardHeight = Math.max(ARTICLE_REFERENCE_MIN_HEIGHT, ...cardHeights);
  const gapX = layout === 'travel' ? 92 : 72;
  const gapY = layout === 'travel' ? 78 : 68;
  const columns = layout === 'travel' ? Math.min(4, Math.max(1, articles.length)) : Math.min(3, Math.max(1, articles.length));
  const rows = Math.ceil(articles.length / columns);
  const totalWidth = columns * cardWidth + (columns - 1) * gapX;
  const startX = -totalWidth / 2;
  const startY = rows > 1 ? -rows * (cardHeight + gapY) / 2 : -cardHeight / 2;
  const articleShapes = articles.map((article, index): Extract<BoardShape, { type: 'article' }> => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      id: `article-${article.articleId}`,
      type: 'article',
      x: startX + column * (cardWidth + gapX),
      y: startY + row * (cardHeight + gapY) + (layout === 'travel' && row % 2 === 1 ? 26 : 0),
      width: cardWidth,
      height: cardHeights[index] ?? cardHeight,
      articleId: article.articleId,
      title: article.title,
      excerpt: article.excerpt,
    };
  });
  const connectors = articleShapes.slice(0, -1).map((shape, index): BoardShape => {
    const next = articleShapes[index + 1];
    return {
      id: `connector-home-generated-${index}`,
      type: 'connector',
      points: [shape.x + shape.width, shape.y + shape.height / 2, next.x, next.y + next.height / 2],
      stroke: layout === 'travel' ? '#0891b2' : layout === 'architecture' ? '#7c3aed' : '#0f766e',
      strokeWidth: 3,
      routing: layout === 'travel' ? 'elbow' : 'straight',
      lineStyle: 'solid',
    };
  });

  return [
    {
      id: `generated-title-${Date.now()}`,
      type: 'text',
      x: startX,
      y: startY - 90,
      text: name,
      fill: '#0f172a',
      textColor: '#0f172a',
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 34,
    },
    ...connectors,
    ...articleShapes,
  ];
}
