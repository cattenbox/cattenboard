import { db } from '../db/client';
import { projects } from '../db/schema';

export type BoardSnapshot = {
  version: 1;
  boardId?: string;
  workspaceId?: string;
  projectId?: string;
  name: string;
  savedAt: string;
  language: 'en' | 'zh';
  shapes: unknown[];
  viewport: {
    scale: number;
    position: {
      x: number;
      y: number;
    };
  };
};

export type AssetKind = 'image' | 'video';

export type AssetInput = {
  assetId?: string;
  kind: AssetKind;
  name: string;
  mimeType: string;
  dataUrl: string;
  prompt?: string;
};

export type ArticleInput = {
  articleId?: string;
  title: string;
  excerpt?: string;
  content: unknown;
  html?: string;
  boardId?: string;
  workspaceId?: string;
  projectId?: string;
};

export type AgentInput = {
  agentId?: string;
  name: string;
  description?: string;
  prompt: string;
  workspaceId?: string;
  projectId?: string;
};

export function isBoardSnapshot(value: unknown): value is BoardSnapshot {
  if (!value || typeof value !== 'object') return false;

  const snapshot = value as Partial<BoardSnapshot>;
  return (
    snapshot.version === 1 &&
    typeof snapshot.name === 'string' &&
    Array.isArray(snapshot.shapes) &&
    typeof snapshot.viewport?.scale === 'number' &&
    typeof snapshot.viewport.position?.x === 'number' &&
    typeof snapshot.viewport.position?.y === 'number'
  );
}

export function normalizeBoardId(boardId: string) {
  return boardId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'default';
}

export function normalizeAssetId(assetId: string) {
  return assetId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `asset-${Date.now()}`;
}

export function normalizeArticleId(articleId: string) {
  return articleId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `article-${Date.now()}`;
}

export function normalizeAgentId(agentId: string) {
  return agentId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `agent-${Date.now()}`;
}

export function normalizeWorkspaceId(workspaceId?: string | null) {
  return (workspaceId || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'default';
}

export function normalizeProjectId(projectId?: string | null) {
  return (projectId || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'default';
}

export async function ensureDefaultProject(userId: string, workspaceId: string) {
  const now = new Date();
  await db
    .insert(projects)
    .values({ userId, workspaceId, projectId: 'default', name: 'General', updatedAt: now })
    .onConflictDoNothing();
}

export function isAssetInput(value: unknown): value is AssetInput {
  if (!value || typeof value !== 'object') return false;

  const asset = value as Partial<AssetInput>;
  const expectedPrefix = asset.kind === 'image' ? 'data:image/' : asset.kind === 'video' ? 'data:video/' : undefined;

  return (
    (asset.kind === 'image' || asset.kind === 'video') &&
    typeof asset.name === 'string' &&
    asset.name.trim().length > 0 &&
    typeof asset.mimeType === 'string' &&
    typeof asset.dataUrl === 'string' &&
    Boolean(expectedPrefix && asset.dataUrl.startsWith(expectedPrefix))
  );
}

export function isArticleInput(value: unknown): value is ArticleInput {
  if (!value || typeof value !== 'object') return false;

  const article = value as Partial<ArticleInput>;
  return typeof article.title === 'string' && article.title.trim().length > 0 && article.content !== undefined;
}

export function isAgentInput(value: unknown): value is AgentInput {
  if (!value || typeof value !== 'object') return false;

  const agent = value as Partial<AgentInput>;
  return typeof agent.name === 'string' && agent.name.trim().length > 0 && typeof agent.prompt === 'string' && agent.prompt.trim().length > 0;
}

export function extractReferencedArticleIds(snapshot: unknown) {
  if (!snapshot || typeof snapshot !== 'object') return [];

  const shapes = (snapshot as { shapes?: unknown }).shapes;
  if (!Array.isArray(shapes)) return [];

  return Array.from(
    new Set(
      shapes
        .map((shape) => {
          if (!shape || typeof shape !== 'object') return undefined;
          const candidate = shape as { type?: unknown; articleId?: unknown };
          return candidate.type === 'article' && typeof candidate.articleId === 'string' ? candidate.articleId : undefined;
        })
        .filter((articleId): articleId is string => Boolean(articleId)),
    ),
  );
}

export function extractEmbeddedBoardIds(content: unknown): string[] {
  const boardIds = new Set<string>();

  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;

    const item = node as { type?: unknown; attrs?: { boardId?: unknown }; content?: unknown };
    if (item.type === 'boardEmbed' && typeof item.attrs?.boardId === 'string') {
      boardIds.add(item.attrs.boardId);
    }

    if (Array.isArray(item.content)) {
      item.content.forEach(visit);
    }
  };

  visit(content);
  return Array.from(boardIds);
}

export function makeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
}
