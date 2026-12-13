import { randomUUID } from 'node:crypto';
import { articleContentToHtml, textToArticleContent } from '../../lib/articleContent';
import { makeExcerpt, normalizeArticleId, normalizeBoardId, normalizeProjectId } from '../../lib/validation';
import type { McpArticleStored } from './backend';
import { buildMcpDraftRlsCtx, resolveMcpWritePolicy, checkMcpWorkspaceWrite, checkMcpBoardAction } from './access';
import { type McpToolContext, type McpToolArgs, type McpTool, toolSuccess, toolError } from './tool';

export const articleTools = [
  {
    name: 'list_articles',
    description: 'List long-form articles in the active workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID filter.' },
      },
    },
    execute: listArticles,
  },
  {
    name: 'read_article',
    description: 'Read the full content and HTML of a saved article.',
    inputSchema: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: 'Article ID to read.' },
      },
      required: ['articleId'],
    },
    execute: readArticle,
  },
  {
    name: 'upsert_article',
    description: 'Create or update an article from Markdown content.',
    inputSchema: {
      type: 'object',
      properties: {
        articleId: { type: 'string', description: 'Optional article ID to update; generated when omitted.' },
        title: { type: 'string', description: 'Article title.' },
        markdown: { type: 'string', description: 'Markdown body content.' },
        boardId: { type: 'string', description: 'Optional linked board ID.' },
        projectId: { type: 'string', description: 'Optional project ID.' },
      },
      required: ['title', 'markdown'],
    },
    execute: upsertArticle,
  },
] as const satisfies readonly McpTool[];

function extractArticleBaseMarkdown(article: McpArticleStored | null): string {
  if (!article) return '';
  if (typeof article.html === 'string' && article.html.trim()) {
    return article.html
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '# $1\n\n')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '## $1\n\n')
      .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '### $1\n\n')
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
      .replace(/<\/p>/gi, '\n\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .trim();
  }
  return article.excerpt || '';
}

async function listArticles({ backend, scope }: McpToolContext, args: McpToolArgs) {
  const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId : undefined;
  const list = await backend.listArticles(scope, projectId);
  return toolSuccess({
    articles: list.map((a) => ({
      ...a,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    })),
  });
}

async function readArticle({ backend, scope, rbac }: McpToolContext, args: McpToolArgs) {
  const rawArticleId = typeof args.articleId === 'string' ? args.articleId.trim() : '';
  if (!rawArticleId) return toolError('articleId is required');
  const article = await backend.getArticle(scope, normalizeArticleId(rawArticleId));
  if (!article) return toolError(`Article "${rawArticleId}" not found`);

  if (article.boardId) {
    const rbacCheck = await checkMcpBoardAction(scope, article.boardId, 'view', rbac);
    if (rbacCheck.error) return toolError(rbacCheck.error);
  }

  return toolSuccess({
    articleId: article.articleId,
    title: article.title,
    excerpt: article.excerpt,
    content: article.content,
    html: article.html,
    boardId: article.boardId,
    workspaceId: article.workspaceId,
    projectId: article.projectId,
    createdAt: article.createdAt.toISOString(),
    updatedAt: article.updatedAt.toISOString(),
  });
}

async function upsertArticle({ backend, scope, rbac }: McpToolContext, args: McpToolArgs) {
  const title = typeof args.title === 'string' ? args.title.trim().slice(0, 180) : '';
  if (!title) return toolError('title is required');
  if (typeof args.markdown !== 'string') return toolError('markdown must be a string');

  const markdown = args.markdown;
  const articleId =
    typeof args.articleId === 'string' && args.articleId.trim()
      ? normalizeArticleId(args.articleId.trim())
      : normalizeArticleId(`article-${randomUUID()}`);
  const projectId = normalizeProjectId(typeof args.projectId === 'string' ? args.projectId : undefined);
  const requestedBoardId =
    typeof args.boardId === 'string' && args.boardId.trim()
      ? normalizeBoardId(args.boardId.trim())
      : null;
  const requestedOwnerId =
    typeof args.boardOwnerId === 'string' && args.boardOwnerId.trim()
      ? args.boardOwnerId.trim()
      : undefined;

  const existingArticle = await backend.getArticle(scope, articleId);
  const effectiveBoardId = requestedBoardId ?? existingArticle?.boardId ?? null;

  const content = textToArticleContent(markdown);
  const html = articleContentToHtml(markdown);
  const excerpt = makeExcerpt(markdown);

  if (effectiveBoardId) {
    const rbacCheck = await checkMcpBoardAction(scope, effectiveBoardId, 'edit', rbac, {
      allowDraftToken: true,
      boardOwnerId: requestedOwnerId,
      requireExistingBoard: true,
    });
    if (rbacCheck.error) return toolError(rbacCheck.error);

    const targetOwnerId = rbacCheck.access?.boardOwnerId ?? scope.dataOwnerId;
    const policy = resolveMcpWritePolicy(scope, rbac, targetOwnerId, effectiveBoardId, args.forceDraft === true);

    if (policy.routeToDraft) {
      const linkedBoard = await backend.getBoard(scope, effectiveBoardId);
      if (!linkedBoard) {
        return toolError(`Board "${effectiveBoardId}" not found`);
      }
      let baseSnapshot = linkedBoard.snapshot;
      let baseRevision = linkedBoard.revision;
      if (rbac.roomManager.hasActiveRoom(targetOwnerId, effectiveBoardId)) {
        const live = await rbac.roomManager.getAuthoritativeBoardSnapshot(
          targetOwnerId,
          effectiveBoardId,
        );
        if (live) {
          baseSnapshot = live.snapshot;
          baseRevision = live.revision;
        }
      }

      const baseMarkdown = extractArticleBaseMarkdown(existingArticle);
      const maxActiveDrafts = await rbac.getMaxActiveDrafts(targetOwnerId, rbacCheck.access);
      const rlsCtx = buildMcpDraftRlsCtx(scope, targetOwnerId, rbacCheck.access);
      const actorName = scope.apiTokenName || scope.actorName || 'MCP Agent';
      const savedDraft = await rbac.draftService.upsertAgentDraft({
        boardOwnerId: targetOwnerId,
        boardId: effectiveBoardId,
        baseRevision,
        baseSnapshot,
        draftSnapshot: baseSnapshot,
        articleDiffs: [
          {
            articleId,
            title,
            ...(existingArticle ? { baseTitle: existingArticle.title } : {}),
            baseMarkdown,
            draftMarkdown: markdown,
            ...(existingArticle ? { baseContentJson: existingArticle.content } : {}),
            draftContentJson: content,
          },
        ],
        title: `${actorName}: ${existingArticle ? 'update' : 'create'} article "${title}"`.slice(0, 140),
        summary: excerpt || `Proposed article update for "${title}"`,
        status: 'ready_for_review',
        actorType: 'mcp_agent',
        actorUserId: scope.actorUserId,
        actorName,
        maxActiveDrafts,
        rlsCtx,
      });

      if (!savedDraft.ok) {
        return toolError(
          `draft_limit_reached: Free workspace allows at most ${savedDraft.maxActiveDrafts} active draft per board`,
        );
      }

      rbac.roomManager.broadcastDraftEvent(targetOwnerId, effectiveBoardId, {
        action: 'ready_for_review',
        draft: savedDraft.summary,
        activeDraftCount: savedDraft.activeDraftCount,
      });

      const draftId = savedDraft.summary.draftId;
      return toolSuccess({
        ok: true,
        articleId,
        title,
        excerpt,
        boardId: effectiveBoardId,
        routedToDraft: true,
        reason: policy.reason,
        draftId,
        reviewUrl: `/boards/${encodeURIComponent(effectiveBoardId)}?draft=${encodeURIComponent(draftId)}`,
        draft: savedDraft.summary,
      });
    }
  } else {
    const rbacErr = await checkMcpWorkspaceWrite(scope, rbac);
    if (rbacErr) return toolError(rbacErr);
  }

  const saved = await backend.upsertArticle(scope, {
    articleId,
    projectId,
    title,
    excerpt,
    content,
    html,
    boardId: effectiveBoardId,
  });

  return toolSuccess({ ok: true, ...saved });
}
