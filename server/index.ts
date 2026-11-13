import 'dotenv/config';
import * as Sentry from '@sentry/bun';

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    tracesSampleRate: 0.1,
  });
}

import { randomUUID } from 'node:crypto';
import { AuthUpstreamError, verifyClerkToken } from './clerkAuth';
import { and, desc, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { serveStatic } from 'hono/bun';
import { cors } from 'hono/cors';
import { db } from './db/client';
import { agents, articles, assets, boards, projects, userBilling } from './db/schema';
import { createBillingService, hasPremiumPlan, serializeBillingStatus } from './billing';
import { createOpenRouterTextStream } from './openRouterStream';
import { buildPublicArticlePath, createPublicShareId } from './publicArticles';
import {
  applyShareReset,
  applyShareToggle,
  canReadSharedArticle,
  isBoardShareId,
  isBoardShared,
  serializeBoardShare,
  type BoardShareState,
} from './publicBoards';
import { filterSearchCandidates, normalizeSearchQuery, type SearchCandidate } from './search';
import { isSafeAiInput } from './aiSafety';
import { renderPublicArticleHtml } from './seo';
import { readFileSync, existsSync } from 'node:fs';
import { isStorageEnabled, storageKeyForAsset, publicUrl, uploadAsset, deleteAsset } from './storage';
import { getCreem, isCreemEnabled, getCreemProducts, getCreemApiBase, moderatePrompt } from './creem';
import { logger } from './logger';
import { rateLimit } from './rateLimit';
import { requestBodyLimit } from './bodyLimits';
import { createAiUsageRefund } from './aiUsageRefund';
import { createBoardSaver, parseBaseRevision } from './boardSave';
import { securityHeaders } from './securityHeaders';

const app = new Hono();
const port = Number(process.env.SERVER_PORT ?? 8787);

app.onError((error, context) => {
  if (error instanceof AuthUpstreamError) {
    return context.json({ error: 'Authentication service unavailable' }, 503);
  }
  logger.error({ err: error, path: context.req.path }, 'Unhandled request error');
  return context.json({ error: 'Internal server error' }, 500);
});
const billingService = createBillingService(db);
const saveBoardSnapshot = createBoardSaver(db);
const aiUsageRefund = createAiUsageRefund(billingService.refundAiUsage, (error) => {
  logger.error({ err: error }, 'Failed to refund AI usage');
  Sentry.captureException(error);
});

type BoardSnapshot = {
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

type AssetKind = 'image' | 'video';

type AssetInput = {
  assetId?: string;
  kind: AssetKind;
  name: string;
  mimeType: string;
  dataUrl: string;
  prompt?: string;
};

type ArticleInput = {
  articleId?: string;
  title: string;
  excerpt?: string;
  content: unknown;
  html?: string;
  boardId?: string;
  workspaceId?: string;
  projectId?: string;
};

type AgentInput = {
  agentId?: string;
  name: string;
  description?: string;
  prompt: string;
  workspaceId?: string;
  projectId?: string;
};

type AuthScope = {
  actorUserId: string;
  dataOwnerId: string;
  workspaceId: string;
  orgId?: string;
  orgSlug?: string;
  claims: Record<string, unknown>;
};

type AuthResult =
  | {
      ok: true;
      scope: AuthScope;
    }
  | {
      ok: false;
      status: 401 | 403 | 503;
      error: string;
    };

type GeneratedDiagramNode = {
  id: string;
  title: string;
  description: string;
  kind?: string;
  group?: string;
};

type GeneratedDiagramEdge = {
  from: string;
  to: string;
  label?: string;
};

type GeneratedSequenceParticipant = {
  id: string;
  name: string;
  description?: string;
  kind?: string;
};

type GeneratedSequenceMessage = {
  from: string;
  to: string;
  label: string;
  type?: string;
};

type GeneratedDiagramContent = {
  name: string;
  type?: 'flowchart' | 'sequence';
  nodes: GeneratedDiagramNode[];
  edges: GeneratedDiagramEdge[];
  participants?: GeneratedSequenceParticipant[];
  messages?: GeneratedSequenceMessage[];
};

type AgentLayout = 'travel' | 'architecture' | 'generic';

type GenerationAgentDefinition = {
  agentId: string;
  name: string;
  description: string;
  prompt: string;
  boardPrompt?: string;
  articlePrompt?: string;
  layout: AgentLayout;
  builtin?: boolean;
};

type ArticleContentNode = {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: ArticleContentNode[];
};

function isBoardSnapshot(value: unknown): value is BoardSnapshot {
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

function normalizeBoardId(boardId: string) {
  return boardId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'default';
}

function normalizeAssetId(assetId: string) {
  return assetId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `asset-${Date.now()}`;
}

function normalizeArticleId(articleId: string) {
  return articleId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `article-${Date.now()}`;
}

function normalizeAgentId(agentId: string) {
  return agentId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `agent-${Date.now()}`;
}

function normalizeWorkspaceId(workspaceId?: string | null) {
  return (workspaceId || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'default';
}

function normalizeProjectId(projectId?: string | null) {
  return (projectId || 'default').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'default';
}

async function ensureDefaultProject(userId: string, workspaceId: string) {
  const now = new Date();
  await db
    .insert(projects)
    .values({ userId, workspaceId, projectId: 'default', name: 'General', updatedAt: now })
    .onConflictDoNothing();
}

function isAssetInput(value: unknown): value is AssetInput {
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

function isArticleInput(value: unknown): value is ArticleInput {
  if (!value || typeof value !== 'object') return false;

  const article = value as Partial<ArticleInput>;
  return typeof article.title === 'string' && article.title.trim().length > 0 && article.content !== undefined;
}

function isAgentInput(value: unknown): value is AgentInput {
  if (!value || typeof value !== 'object') return false;

  const agent = value as Partial<AgentInput>;
  return typeof agent.name === 'string' && agent.name.trim().length > 0 && typeof agent.prompt === 'string' && agent.prompt.trim().length > 0;
}


function extractReferencedArticleIds(snapshot: unknown) {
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

function extractEmbeddedBoardIds(content: unknown): string[] {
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

function getOpenRouterModalities() {
  const configured = process.env.OPENROUTER_IMAGE_MODALITIES?.split(',')
    .map((modality) => modality.trim())
    .filter(Boolean);

  return configured?.length ? configured : ['image'];
}

function readMessageContent(content: unknown) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';

  return content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const item = part as { text?: unknown; content?: unknown };
      return typeof item.text === 'string' ? item.text : typeof item.content === 'string' ? item.content : '';
    })
    .join('\n')
    .trim();
}

function readStreamingDelta(payload: unknown) {
  if (!payload || typeof payload !== 'object') return '';

  const choice = (payload as { choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown } }> }).choices?.[0];
  return readMessageContent(choice?.delta?.content ?? choice?.message?.content);
}

function extractJsonObject(text: string) {
  const cleaned = text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  return start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
}

function makeExcerpt(text: string) {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
}

function readRequestedAgentId(body: { agentId?: unknown; agent?: unknown }) {
  const candidate = typeof body.agentId === 'string' ? body.agentId : typeof body.agent === 'string' ? body.agent : '';
  return candidate.trim() ? normalizeAgentId(candidate) : undefined;
}

async function resolveGenerationAgent(userId: string, agentId: string | undefined, workspaceId: string, projectId: string): Promise<GenerationAgentDefinition> {
  const defaultAgent: GenerationAgentDefinition = {
    agentId: 'default',
    name: 'AI Assistant',
    description: 'Generic AI assistant',
    prompt: 'You are a helpful assistant that designs and structures content.',
    layout: 'generic',
  };

  if (!agentId) return defaultAgent;

  const [agent] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.userId, userId), eq(agents.agentId, agentId), eq(agents.workspaceId, workspaceId), eq(agents.projectId, projectId)))
    .limit(1);

  if (!agent) return defaultAgent;

  return {
    agentId: agent.agentId,
    name: agent.name,
    description: agent.description,
    prompt: agent.prompt,
    layout: 'generic',
  };
}

function getGenerationInstruction(agent: GenerationAgentDefinition, target: 'article' | 'board') {
  if (target === 'board') return agent.boardPrompt || agent.prompt;
  return agent.articlePrompt || agent.prompt;
}

function applyInlineMark(nodes: ArticleContentNode[], mark: NonNullable<ArticleContentNode['marks']>[number]) {
  return nodes.map((node) => {
    if (node.type !== 'text') return node;
    return {
      ...node,
      marks: [...(node.marks ?? []), mark],
    };
  });
}

function parseInlineMarkdown(value: string): ArticleContentNode[] {
  const nodes: ArticleContentNode[] = [];
  let index = 0;

  const pushText = (text: string, marks?: ArticleContentNode['marks']) => {
    if (!text) return;
    nodes.push(marks?.length ? { type: 'text', text, marks } : { type: 'text', text });
  };

  const findNext = (source: string) => {
    const patterns = [
      { type: 'link', regex: /\[([^\]]+)\]\((https?:\/\/[^)\s]+|mailto:[^)\s]+|#[^)\s]+|\/[^)\s]+)\)/ },
      { type: 'code', regex: /`([^`]+)`/ },
      { type: 'bold', regex: /\*\*([^*]+)\*\*/ },
      { type: 'bold', regex: /__([^_]+)__/ },
      { type: 'italic', regex: /(?<!\*)\*([^*\s][^*]*?)\*(?!\*)/ },
      { type: 'italic', regex: /(?<!_)_([^_\s][^_]*?)_(?!_)/ },
    ] as const;

    return patterns
      .map((pattern) => {
        const match = pattern.regex.exec(source);
        return match ? { ...pattern, match, at: match.index } : null;
      })
      .filter((match): match is NonNullable<typeof match> => Boolean(match))
      .sort((a, b) => a.at - b.at || b.match[0].length - a.match[0].length)[0];
  };

  while (index < value.length) {
    const next = findNext(value.slice(index));
    if (!next) {
      pushText(value.slice(index));
      break;
    }

    pushText(value.slice(index, index + next.at));
    const content = next.match[1];

    if (next.type === 'link') {
      nodes.push(
        ...applyInlineMark(parseInlineMarkdown(content), {
          type: 'link',
          attrs: { href: next.match[2] },
        }),
      );
    } else if (next.type === 'code') {
      pushText(content, [{ type: 'code' }]);
    } else {
      nodes.push(...applyInlineMark(parseInlineMarkdown(content), { type: next.type }));
    }

    index += next.at + next.match[0].length;
  }

  return nodes;
}

type MarkdownTable = {
  headers: string[];
  rows: string[][];
};

function splitMarkdownTableRow(line: string) {
  const trimmed = line.trim();
  const source = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed;
  const row = source.endsWith('|') ? source.slice(0, -1) : source;
  const cells: string[] = [];
  let cell = '';
  let escaped = false;

  for (const char of row) {
    if (escaped) {
      cell += char;
      escaped = false;
      continue;
    }

    if (char === '\\') {
      escaped = true;
      continue;
    }

    if (char === '|') {
      cells.push(cell.trim());
      cell = '';
      continue;
    }

    cell += char;
  }

  if (escaped) cell += '\\';
  cells.push(cell.trim());
  return cells;
}

function isMarkdownTableSeparator(line: string) {
  const cells = splitMarkdownTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function normalizeMarkdownTableRow(cells: string[], width: number) {
  return Array.from({ length: width }, (_, index) => cells[index] ?? '');
}

function readMarkdownTable(lines: string[], start: number): { table: MarkdownTable; endIndex: number } | undefined {
  const headerCells = splitMarkdownTableRow(lines[start] ?? '');
  const separator = lines[start + 1] ?? '';

  if (headerCells.length < 2 || !isMarkdownTableSeparator(separator)) return undefined;

  const separatorCells = splitMarkdownTableRow(separator);
  const width = Math.max(headerCells.length, separatorCells.length);
  const rows: string[][] = [];
  let index = start + 2;

  while (index < lines.length) {
    const trimmed = lines[index].trim();
    if (!trimmed || !trimmed.includes('|') || isMarkdownTableSeparator(trimmed)) break;

    const cells = splitMarkdownTableRow(trimmed);
    if (cells.length < 2) break;

    rows.push(normalizeMarkdownTableRow(cells, width));
    index += 1;
  }

  return {
    table: {
      headers: normalizeMarkdownTableRow(headerCells, width),
      rows,
    },
    endIndex: index - 1,
  };
}

function articleTableNode(table: MarkdownTable): ArticleContentNode {
  const tableCellNode = (type: 'tableCell' | 'tableHeader', value: string): ArticleContentNode => {
    const content = parseInlineMarkdown(value);
    return {
      type,
      content: [
        content.length
          ? {
              type: 'paragraph',
              content,
            }
          : {
              type: 'paragraph',
            },
      ],
    };
  };

  return {
    type: 'table',
    content: [
      {
        type: 'tableRow',
        content: table.headers.map((cell) => tableCellNode('tableHeader', cell)),
      },
      ...table.rows.map((row) => ({
        type: 'tableRow',
        content: row.map((cell) => tableCellNode('tableCell', cell)),
      })),
    ],
  };
}

function textToArticleContent(text: string) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const content: ArticleContentNode[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;

    const table = readMarkdownTable(lines, index);
    if (table) {
      content.push(articleTableNode(table.table));
      index = table.endIndex;
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      content.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        content: parseInlineMarkdown(heading[2]),
      });
      continue;
    }

    const bullet = line.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      content.push({
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: parseInlineMarkdown(bullet[1]) }],
          },
        ],
      });
      continue;
    }

    content.push({
      type: 'paragraph',
      content: parseInlineMarkdown(line.replace(/^>\s*/, '')),
    });
  }

  return {
    type: 'doc',
    content: content.length ? content : [{ type: 'paragraph' }],
  };
}

function articleContentToHtml(text: string) {
  const escapeHtml = (value: string) =>
    value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');

  const renderInline = (value: string) =>
    parseInlineMarkdown(value)
      .map((node) => {
        let html = escapeHtml(node.text ?? '');
        for (const mark of node.marks ?? []) {
          if (mark.type === 'bold') html = `<strong>${html}</strong>`;
          if (mark.type === 'italic') html = `<em>${html}</em>`;
          if (mark.type === 'code') html = `<code>${html}</code>`;
          if (mark.type === 'link' && typeof mark.attrs?.href === 'string') {
            html = `<a href="${escapeHtml(mark.attrs.href)}">${html}</a>`;
          }
        }
        return html;
      })
      .join('');

  const renderTable = (table: MarkdownTable) => {
    const header = `<tr>${table.headers.map((cell) => `<th>${renderInline(cell)}</th>`).join('')}</tr>`;
    const body = table.rows.map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`).join('');
    return `<table><thead>${header}</thead><tbody>${body}</tbody></table>`;
  };

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const html: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line) continue;

    const table = readMarkdownTable(lines, index);
    if (table) {
      html.push(renderTable(table.table));
      index = table.endIndex;
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      html.push(`<h${heading[1].length}>${renderInline(heading[2])}</h${heading[1].length}>`);
      continue;
    }

    html.push(`<p>${renderInline(line.replace(/^[-*]\s+/, '').replace(/^>\s*/, ''))}</p>`);
  }

  return html.join('');
}

function normalizeGeneratedDiagramContent(value: unknown): GeneratedDiagramContent | undefined {
  if (!value || typeof value !== 'object') return undefined;

  const diagram = value as { name?: unknown; type?: unknown; nodes?: unknown; edges?: unknown; participants?: unknown; messages?: unknown };
  if (typeof diagram.name !== 'string') return undefined;
  const requestedType = typeof diagram.type === 'string' ? diagram.type.toLowerCase().trim() : '';
  const shouldParseSequence = requestedType === 'sequence' || Array.isArray(diagram.participants) || Array.isArray(diagram.messages);

  if (shouldParseSequence) {
    const rawParticipants = (Array.isArray(diagram.participants) ? diagram.participants : [])
      .map((item, index): GeneratedSequenceParticipant | undefined => {
        if (!item || typeof item !== 'object') return undefined;
        const participant = item as { id?: unknown; name?: unknown; title?: unknown; description?: unknown; kind?: unknown };
        const name =
          typeof participant.name === 'string' && participant.name.trim()
            ? participant.name.trim()
            : typeof participant.title === 'string'
              ? participant.title.trim()
              : '';
        if (!name) return undefined;
        const fallbackId = `participant-${index + 1}`;
        return {
          id: normalizeArticleId(typeof participant.id === 'string' && participant.id.trim() ? participant.id : fallbackId),
          name: name.slice(0, 80),
          description: typeof participant.description === 'string' ? participant.description.trim().slice(0, 120) : undefined,
          kind: typeof participant.kind === 'string' ? participant.kind.trim().slice(0, 40) : undefined,
        };
      })
      .filter((item): item is GeneratedSequenceParticipant => Boolean(item))
      .slice(0, 8);

    const seenParticipantIds = new Set<string>();
    const participants = rawParticipants.map((participant, index) => {
      let id = participant.id;
      if (seenParticipantIds.has(id)) id = `${id}-${index + 1}`;
      seenParticipantIds.add(id);
      return { ...participant, id };
    });

    const participantIds = new Set(participants.map((participant) => participant.id));
    const messages = (Array.isArray(diagram.messages) ? diagram.messages : [])
      .map((item): GeneratedSequenceMessage | undefined => {
        if (!item || typeof item !== 'object') return undefined;
        const message = item as { from?: unknown; to?: unknown; label?: unknown; title?: unknown; type?: unknown };
        const from = typeof message.from === 'string' ? normalizeArticleId(message.from) : '';
        const to = typeof message.to === 'string' ? normalizeArticleId(message.to) : '';
        const label =
          typeof message.label === 'string' && message.label.trim()
            ? message.label.trim()
            : typeof message.title === 'string'
              ? message.title.trim()
              : '';
        if (!participantIds.has(from) || !participantIds.has(to) || !label) return undefined;
        return {
          from,
          to,
          label: label.slice(0, 90),
          type: typeof message.type === 'string' ? message.type.trim().slice(0, 30) : undefined,
        };
      })
      .filter((item): item is GeneratedSequenceMessage => Boolean(item))
      .slice(0, 24);

    if (participants.length >= 2 && messages.length) {
      return {
        name: diagram.name.trim().slice(0, 120) || 'Generated sequence diagram',
        type: 'sequence',
        nodes: [],
        edges: [],
        participants,
        messages,
      };
    }

    if (requestedType === 'sequence') return undefined;
  }

  if (!Array.isArray(diagram.nodes)) return undefined;

  const rawNodes = diagram.nodes
    .map((item, index): GeneratedDiagramNode | undefined => {
      if (!item || typeof item !== 'object') return undefined;
      const node = item as { id?: unknown; title?: unknown; description?: unknown; kind?: unknown; group?: unknown };
      const title = typeof node.title === 'string' ? node.title.trim() : '';
      if (!title) return undefined;
      const fallbackId = `node-${index + 1}`;
      return {
        id: normalizeArticleId(typeof node.id === 'string' && node.id.trim() ? node.id : fallbackId),
        title: title.slice(0, 80),
        description: typeof node.description === 'string' ? node.description.trim().slice(0, 160) : '',
        kind: typeof node.kind === 'string' ? node.kind.trim().slice(0, 40) : undefined,
        group: typeof node.group === 'string' ? node.group.trim().slice(0, 60) : undefined,
      };
    })
    .filter((item): item is GeneratedDiagramNode => Boolean(item))
    .slice(0, 12);

  const seenNodeIds = new Set<string>();
  const nodes = rawNodes.map((node, index) => {
    let id = node.id;
    if (seenNodeIds.has(id)) id = `${id}-${index + 1}`;
    seenNodeIds.add(id);
    return { ...node, id };
  });

  if (!nodes.length) return undefined;

  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = (Array.isArray(diagram.edges) ? diagram.edges : [])
    .map((item): GeneratedDiagramEdge | undefined => {
      if (!item || typeof item !== 'object') return undefined;
      const edge = item as { from?: unknown; to?: unknown; label?: unknown };
      const from = typeof edge.from === 'string' ? normalizeArticleId(edge.from) : '';
      const to = typeof edge.to === 'string' ? normalizeArticleId(edge.to) : '';
      if (!nodeIds.has(from) || !nodeIds.has(to) || from === to) return undefined;
      return {
        from,
        to,
        label: typeof edge.label === 'string' ? edge.label.trim().slice(0, 60) : undefined,
      };
    })
    .filter((item): item is GeneratedDiagramEdge => Boolean(item))
    .slice(0, 18);

  return {
    name: diagram.name.trim().slice(0, 120) || 'Generated diagram',
    type: 'flowchart',
    nodes,
    edges,
  };
}

function readActiveOrgClaim(payload: Record<string, unknown>) {
  const v1OrgId = typeof payload.org_id === 'string' ? payload.org_id : undefined;
  const v1OrgSlug = typeof payload.org_slug === 'string' ? payload.org_slug : undefined;
  const v2Org = payload.o && typeof payload.o === 'object' ? (payload.o as Record<string, unknown>) : undefined;
  const v2OrgId = typeof v2Org?.id === 'string' ? v2Org.id : undefined;
  const v2OrgSlug = typeof v2Org?.slg === 'string' ? v2Org.slg : undefined;

  return {
    orgId: v1OrgId || v2OrgId,
    orgSlug: v1OrgSlug || v2OrgSlug,
  };
}

async function getAuthScope(authorization?: string, requestedWorkspaceId?: string | null): Promise<AuthResult> {
  const token = authorization?.replace(/^Bearer\s+/i, '');

  if (!token) {
    return { ok: false, status: 401, error: 'Unauthorized' };
  }

  try {
    const claims = await verifyClerkToken(token);
    const actorUserId = typeof claims.sub === 'string' ? claims.sub : '';
    const { orgId, orgSlug } = readActiveOrgClaim(claims);

    if (!actorUserId) {
      return { ok: false, status: 401, error: 'Unauthorized' };
    }

    if (orgId) {
      const workspaceId = normalizeWorkspaceId(orgId);
      const requested = requestedWorkspaceId ? normalizeWorkspaceId(requestedWorkspaceId) : workspaceId;

      if (requested !== workspaceId) {
        return { ok: false, status: 403, error: 'Workspace must match the active Clerk organization' };
      }

      return {
        ok: true,
        scope: {
          actorUserId,
          dataOwnerId: orgId,
          workspaceId,
          orgId,
          orgSlug,
          claims,
        },
      };
    }

    const requested = requestedWorkspaceId ? normalizeWorkspaceId(requestedWorkspaceId) : 'default';
    if (requested !== 'default') {
      return { ok: false, status: 403, error: 'Select a Clerk organization workspace' };
    }

    return {
      ok: true,
      scope: {
        actorUserId,
        dataOwnerId: actorUserId,
        workspaceId: 'default',
        claims,
      },
    };
  } catch (error) {
    if (error instanceof AuthUpstreamError) {
      logger.error({ err: error }, 'Clerk token verification failed upstream');
      return { ok: false, status: 503, error: 'Authentication service unavailable' };
    }
    return { ok: false, status: 401, error: 'Unauthorized' };
  }
}

// Callers below treat "no user" as 401. An unreachable Clerk is not a bad
// token, so it throws instead and surfaces through the error handler as 503.
function assertAuthReachable(auth: AuthResult) {
  if (!auth.ok && auth.status === 503) {
    throw new AuthUpstreamError(auth.error);
  }
}

async function getUserId(authorization?: string) {
  const auth = await getAuthScope(authorization);
  assertAuthReachable(auth);
  return auth.ok ? auth.scope.dataOwnerId : undefined;
}

async function getUserAuth(authorization?: string): Promise<{ userId: string; claims: Record<string, unknown> } | undefined> {
  const auth = await getAuthScope(authorization);
  assertAuthReachable(auth);
  if (!auth.ok) return undefined;
  return { userId: auth.scope.dataOwnerId, claims: auth.scope.claims };
}

async function enforceAiUsageLimit(context: Context, userId: string) {
  const auth = await getAuthScope(context.req.header('authorization'));
  const claims = auth.ok ? auth.scope.claims : {};
  const isPremium = hasPremiumPlan(claims);
  const usage = await billingService.checkAndIncrementAiUsage(userId, isPremium);
  if (usage.charged) aiUsageRefund.markCharged(context, userId);
  if (usage.allowed) return undefined;

  return context.json({ error: 'usage_limit_exceeded' }, 403);
}

// Calls the model provider and flags the request as refundable when the
// provider itself fails, so the user is not charged for a generation that
// never happened.
async function fetchOpenRouter(context: Context, init: RequestInit) {
  try {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', init);
    if (!response.ok) aiUsageRefund.markUpstreamFailed(context);
    return response;
  } catch (error) {
    aiUsageRefund.markUpstreamFailed(context);
    throw error;
  }
}

app.use('*', securityHeaders);

// Block automated scanner probes before they hit CORS, rate-limit, or auth.
// These paths never exist in our app; early-returning avoids Sentry noise.
const SCANNER_PATH_RE = /\.(php|asp|aspx|jsp|cgi|env|git|bak|sql|ini|log|yml|yaml|toml|config|conf|old|orig|save|swp|dist|DS_Store)$/i;
const SCANNER_PREFIX_RE = /^\/(wp-|xmlrpc|phpmyadmin|admin\.php|setup\.php|install\.php|schedule\.php|verify$|actuator|api-docs|swagger|solr|manager|console|jmx-console|invoker|status$|server-status|server-info|cgi-bin|\.env|\.git)/i;
app.use('*', async (c, next) => {
  const path = c.req.path;
  if (SCANNER_PATH_RE.test(path) || SCANNER_PREFIX_RE.test(path)) {
    return c.text('', 404);
  }
  await next();
});

const allowedOrigins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
  : ['http://localhost:5173', 'http://127.0.0.1:5173'];

app.use(
  '*',
  cors({
    origin: allowedOrigins,
    credentials: true,
    allowHeaders: ['Content-Type', 'Authorization', 'baggage', 'sentry-trace'],
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  }),
);

// General rate limit: 200 requests per minute
app.use('*', rateLimit({ windowMs: 60_000, max: 200 }));

// Reject oversized bodies before any handler buffers them.
app.use('*', requestBodyLimit);

const AI_ENDPOINTS = [
  '/boards/generate-content',
  '/articles/generate-document',
  '/articles/generate-content',
  '/assets/generate-image',
  '/agents/optimize-prompt',
  '/articles/optimize-selection',
  '/assets/optimize-prompt',
];

for (const path of AI_ENDPOINTS) {
  // Stricter limit on AI generation endpoints: 20 per minute
  app.use(path, rateLimit({ windowMs: 60_000, max: 20 }));
  // Give the generation back when the request fails after being charged.
  app.use(path, aiUsageRefund.refundOnFailure);
}
app.use('/public-boards/*', rateLimit({ windowMs: 60_000, max: 60 }));
app.use('/public/boards/*', rateLimit({ windowMs: 60_000, max: 60 }));

app.use('*', async (c, next) => {
  const start = Date.now();
  await next();
  const duration = Date.now() - start;
  logger.info({
    method: c.req.method,
    path: c.req.path,
    status: c.res.status,
    duration,
  }, `${c.req.method} ${c.req.path} ${c.res.status} ${duration}ms`);
});

app.get('/health', (context) => context.json({ ok: true }));

app.get('/billing/status', async (context) => {
  try {
    const userAuth = await getUserAuth(context.req.header('authorization'));
    if (!userAuth) return context.json({ error: 'Unauthorized' }, 401);

    const isPremium = hasPremiumPlan(userAuth.claims);
    const status = await billingService.getOrCreateStatus(userAuth.userId, isPremium);
    return context.json({ status: serializeBillingStatus(status) });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load billing status' }, 500);
  }
});

// ── Creem Checkout ──

app.post('/billing/create-checkout-session', async (context) => {
  try {
    const creem = getCreem();
    if (!creem) return context.json({ error: 'Creem not configured' }, 503);

    const userAuth = await getUserAuth(context.req.header('authorization'));
    if (!userAuth) return context.json({ error: 'Unauthorized' }, 401);

    const body = (await context.req.json()) as { plan?: string };
    const plan = body.plan;
    if (plan !== 'premium' && plan !== 'credits') {
      return context.json({ error: 'Invalid plan' }, 400);
    }

    const products = getCreemProducts();
    const productId = plan === 'premium' ? products.premium : products.credits;
    if (!productId) return context.json({ error: 'Product not configured' }, 503);

    const origin = context.req.header('origin') || 'http://localhost:5173';

    const checkout = await creem.checkouts.create({
      productId,
      successUrl: `${origin}/app?checkout=success&plan=${plan}`,
      metadata: { userId: userAuth.userId, plan },
    });

    return context.json({ url: checkout.checkoutUrl });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to create checkout session' }, 500);
  }
});

// Apply plan after successful checkout redirect.
// Creem redirects to success_url with ?checkout_id=...&product_id=...
app.post('/billing/verify-checkout', async (context) => {
  try {
    const creem = getCreem();
    if (!creem) return context.json({ error: 'Creem not configured' }, 503);

    const userAuth = await getUserAuth(context.req.header('authorization'));
    if (!userAuth) return context.json({ error: 'Unauthorized' }, 401);

    const body = (await context.req.json()) as { checkoutId?: unknown };
    const checkoutId = typeof body.checkoutId === 'string' ? body.checkoutId.trim() : '';
    // Strict format: the id goes into a Creem API path and is the dedupe key.
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(checkoutId)) {
      return context.json({ error: 'Invalid checkout id' }, 400);
    }

    // Nothing the client says about the purchase is trusted: the plan, the
    // buyer and the payment status all come from Creem.
    let checkout: Awaited<ReturnType<typeof creem.checkouts.get>>;
    try {
      checkout = await creem.checkouts.get({ checkoutId });
    } catch (error) {
      logger.warn({ err: error, userId: userAuth.userId }, 'Creem verify: checkout lookup failed');
      return context.json({ error: 'Checkout not found' }, 404);
    }

    const plan = checkout.metadata?.plan;
    if (checkout.metadata?.userId !== userAuth.userId || (plan !== 'premium' && plan !== 'credits')) {
      logger.warn({ userId: userAuth.userId, checkoutId }, 'Creem verify: checkout does not belong to this user');
      return context.json({ error: 'Checkout not found' }, 404);
    }
    // Dedupe on the id Creem reports, and refuse lookups that resolved to a
    // differently spelled id, so one purchase cannot be claimed under variants.
    if (checkout.id !== checkoutId) {
      logger.warn({ userId: userAuth.userId, checkoutId }, 'Creem verify: checkout id mismatch');
      return context.json({ error: 'Checkout not found' }, 404);
    }
    if (checkout.status !== 'completed') {
      return context.json({ error: 'Checkout not completed', status: checkout.status }, 409);
    }

    await billingService.getOrCreateStatus(userAuth.userId);
    const customerId = typeof checkout.customer === 'string' ? checkout.customer : checkout.customer?.id;
    const subscriptionId = typeof checkout.subscription === 'string' ? checkout.subscription : checkout.subscription?.id;

    if (plan === 'premium') {
      // A completed checkout stays "completed" forever, so on its own it could
      // be replayed after the subscription was cancelled and revoked by the
      // webhook. Premium is granted only while Creem says the subscription
      // behind this checkout is still running.
      if (!subscriptionId) {
        return context.json({ error: 'Checkout has no subscription' }, 409);
      }
      const subscription = await creem.subscriptions.get({ subscriptionId });
      if (!['active', 'trialing', 'scheduled_cancel'].includes(subscription.status)) {
        logger.info({ userId: userAuth.userId, subscriptionId, status: subscription.status }, 'Creem verify: subscription not active');
        return context.json({ error: 'Subscription not active', status: subscription.status }, 409);
      }

      const granted = await billingService.grantPremiumOnce(userAuth.userId, checkoutId, { customerId, subscriptionId });
      logger.info({ userId: userAuth.userId, plan, customerId, subscriptionId, granted }, 'Creem verify: premium checkout processed');
    } else {
      const granted = await billingService.grantCreditsOnce(userAuth.userId, checkoutId);
      if (customerId) {
        await db
          .update(userBilling)
          .set({ creemCustomerId: customerId, updatedAt: new Date() })
          .where(eq(userBilling.userId, userAuth.userId));
      }
      logger.info({ userId: userAuth.userId, plan, granted }, 'Creem verify: credits checkout processed');
    }

    const status = await billingService.getOrCreateStatus(userAuth.userId);
    return context.json({ ok: true, plan, status: serializeBillingStatus(status) });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to verify checkout' }, 500);
  }
});

// Creem webhook — handles subscription lifecycle (grant/revoke access)
// and one-time payment completion as backup fulfillment.
app.post('/billing/webhook', async (context) => {
  try {
    const creem = getCreem();
    if (!creem) return context.json({ error: 'Creem not configured' }, 503);

    const signature = context.req.header('creem-signature');
    if (!signature) return context.json({ error: 'Missing signature' }, 400);

    const rawBody = await context.req.text();

    // Verify HMAC signature
    const webhookSecret = process.env.CREEM_WEBHOOK_SECRET;
    if (!webhookSecret) return context.json({ error: 'Webhook secret not configured' }, 503);
    const crypto = await import('node:crypto');
    const expectedSignature = crypto.createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
    if (signature !== expectedSignature) {
      return context.json({ error: 'Invalid signature' }, 400);
    }

    const event = JSON.parse(rawBody) as {
      eventType?: string;
      type?: string;
      object?: {
        id?: string;
        metadata?: Record<string, string>;
        customer?: { id?: string; email?: string };
        product?: { name?: string };
        subscription?: { id?: string };
      };
      data?: { metadata?: Record<string, string> };
    };
    const eventType = event.eventType || event.type || '';
    const metadata = event.object?.metadata || event.data?.metadata;
    const userId = metadata?.userId;

    if (!userId) {
      logger.warn({ eventType }, 'Creem webhook: missing userId in metadata');
      return context.json({ received: true });
    }

    const now = new Date();
    await billingService.getOrCreateStatus(userId);

    // Grant access: subscription active, trialing, paid, or checkout completed
    if (['subscription.active', 'subscription.trialing', 'subscription.paid', 'checkout.completed'].includes(eventType)) {
      const plan = metadata?.plan;

      if (plan === 'premium') {
        await db
          .update(userBilling)
          .set({ isPremium: true, updatedAt: now })
          .where(eq(userBilling.userId, userId));
        logger.info({ userId, eventType }, 'Creem webhook: premium granted');
        // Mark the checkout as applied so replaying it through verify-checkout
        // after a refund or cancellation cannot switch premium back on.
        if (eventType === 'checkout.completed' && event.object?.id) {
          await billingService.recordCheckoutSeen(userId, event.object.id, 'premium');
        }
      } else if (plan === 'credits') {
        // Keyed by checkout id so the post-redirect verification and webhook
        // retries cannot grant the same purchase twice.
        const checkoutId = eventType === 'checkout.completed' ? event.object?.id : undefined;
        if (checkoutId) {
          const granted = await billingService.grantCreditsOnce(userId, checkoutId);
          logger.info({ userId, eventType, granted }, 'Creem webhook: credits checkout processed');
        } else {
          logger.warn({ userId, eventType }, 'Creem webhook: credits event without a checkout id, ignored');
        }
      }

      // Persist Creem customer and subscription IDs for subscription management
      const creemCustomerId = event.object?.customer?.id;
      const subscriptionId = event.object?.subscription?.id || (eventType.startsWith('subscription.') ? event.object?.id : undefined);

      const creemUpdates: Record<string, unknown> = { updatedAt: now };
      if (creemCustomerId) creemUpdates.creemCustomerId = creemCustomerId;
      if (subscriptionId) creemUpdates.creemSubscriptionId = subscriptionId;

      if (creemCustomerId || subscriptionId) {
        await db
          .update(userBilling)
          .set(creemUpdates)
          .where(eq(userBilling.userId, userId));
        logger.info({ userId, creemCustomerId, subscriptionId }, 'Creem webhook: persisted Creem IDs');
      }
    }

    // Revoke access: subscription paused, expired, canceled, or refunded
    if (['subscription.paused', 'subscription.expired', 'subscription.canceled', 'refund.created'].includes(eventType)) {
      await db
        .update(userBilling)
        .set({ isPremium: false, updatedAt: now })
        .where(eq(userBilling.userId, userId));
      logger.info({ userId, eventType }, 'Creem webhook: premium revoked');
    }

    return context.json({ received: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Webhook handler failed' }, 500);
  }
});

app.post('/billing/customer-portal', async (context) => {
  try {
    const userAuth = await getUserAuth(context.req.header('authorization'));
    if (!userAuth) return context.json({ error: 'Unauthorized' }, 401);

    const [billing] = await db
      .select({ creemCustomerId: userBilling.creemCustomerId })
      .from(userBilling)
      .where(eq(userBilling.userId, userAuth.userId))
      .limit(1);

    if (!billing?.creemCustomerId) {
      return context.json({ error: 'No Creem customer found' }, 404);
    }

    const response = await fetch(`${getCreemApiBase()}/v1/customers/billing`, {
      method: 'POST',
      headers: {
        'x-api-key': process.env.CREEM_API_KEY!,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ customer_id: billing.creemCustomerId }),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      logger.error({ status: response.status, body: errorBody }, 'Creem customer portal request failed');
      return context.json({ error: 'Failed to generate portal link' }, 502);
    }

    const data = (await response.json()) as { customer_portal_link?: string };
    return context.json({ url: data.customer_portal_link });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to get customer portal' }, 500);
  }
});

app.post('/billing/cancel-subscription', async (context) => {
  try {
    const userAuth = await getUserAuth(context.req.header('authorization'));
    if (!userAuth) return context.json({ error: 'Unauthorized' }, 401);

    const [billing] = await db
      .select({ creemSubscriptionId: userBilling.creemSubscriptionId })
      .from(userBilling)
      .where(eq(userBilling.userId, userAuth.userId))
      .limit(1);

    if (!billing?.creemSubscriptionId) {
      return context.json({ error: 'No active subscription found' }, 404);
    }

    const response = await fetch(
      `${getCreemApiBase()}/v1/subscriptions/${billing.creemSubscriptionId}/cancel`,
      {
        method: 'POST',
        headers: {
          'x-api-key': process.env.CREEM_API_KEY!,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ mode: 'scheduled' }),
      },
    );

    if (!response.ok) {
      logger.error({ status: response.status }, 'Creem cancel subscription failed');
      return context.json({ error: 'Failed to cancel subscription' }, 502);
    }

    logger.info({ userId: userAuth.userId }, 'Subscription cancel scheduled');
    return context.json({ ok: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to cancel subscription' }, 500);
  }
});

app.post('/billing/pause-subscription', async (context) => {
  try {
    const userAuth = await getUserAuth(context.req.header('authorization'));
    if (!userAuth) return context.json({ error: 'Unauthorized' }, 401);

    const [billing] = await db
      .select({ creemSubscriptionId: userBilling.creemSubscriptionId })
      .from(userBilling)
      .where(eq(userBilling.userId, userAuth.userId))
      .limit(1);

    if (!billing?.creemSubscriptionId) {
      return context.json({ error: 'No active subscription found' }, 404);
    }

    const response = await fetch(
      `${getCreemApiBase()}/v1/subscriptions/${billing.creemSubscriptionId}/pause`,
      {
        method: 'POST',
        headers: {
          'x-api-key': process.env.CREEM_API_KEY!,
          'Content-Type': 'application/json',
        },
      },
    );

    if (!response.ok) {
      logger.error({ status: response.status }, 'Creem pause subscription failed');
      return context.json({ error: 'Failed to pause subscription' }, 502);
    }

    logger.info({ userId: userAuth.userId }, 'Subscription paused');
    return context.json({ ok: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to pause subscription' }, 500);
  }
});

app.get('/workspaces', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const now = new Date().toISOString();
    return context.json({
      workspaces: [
        {
          workspaceId: auth.scope.workspaceId,
          name: auth.scope.orgSlug || 'Workspace',
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to list workspaces' }, 500);
  }
});

app.post('/workspaces', async (context) => {
  return context.json({ error: 'Workspaces are managed by Clerk organizations' }, 410);
});

app.get('/projects', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    await ensureDefaultProject(userId, workspaceId);
    const savedProjects = await db
      .select()
      .from(projects)
      .where(and(eq(projects.userId, userId), eq(projects.workspaceId, workspaceId)))
      .orderBy(desc(projects.updatedAt));
    return context.json({ projects: savedProjects });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to list projects' }, 500);
  }
});

app.post('/projects', async (context) => {
  try {
    const body = (await context.req.json()) as { name?: unknown; workspaceId?: unknown };
    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : 'Project';
    const projectId = normalizeProjectId(`project-${randomUUID()}`);
    const now = new Date();
    await ensureDefaultProject(userId, workspaceId);
    await db.insert(projects).values({ userId, workspaceId, projectId, name, updatedAt: now });
    return context.json({ project: { userId, workspaceId, projectId, name, createdAt: now, updatedAt: now } });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to create project' }, 500);
  }
});

app.get('/search', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const query = normalizeSearchQuery(context.req.query('q') ?? '');
    if (!query) return context.json({ results: [] });

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(context.req.query('projectId'));
    await ensureDefaultProject(userId, workspaceId);

    const [savedBoards, savedArticles, savedAgents, savedImageAssets] = await Promise.all([
      db
        .select({
          boardId: boards.boardId,
          workspaceId: boards.workspaceId,
          projectId: boards.projectId,
          name: boards.name,
          snapshot: boards.snapshot,
          updatedAt: boards.updatedAt,
        })
        .from(boards)
        .where(and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.projectId, projectId))),
      db
        .select({
          articleId: articles.articleId,
          workspaceId: articles.workspaceId,
          projectId: articles.projectId,
          title: articles.title,
          excerpt: articles.excerpt,
          html: articles.html,
          updatedAt: articles.updatedAt,
        })
        .from(articles)
        .where(and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId), eq(articles.projectId, projectId))),
      db
        .select({
          agentId: agents.agentId,
          workspaceId: agents.workspaceId,
          projectId: agents.projectId,
          name: agents.name,
          description: agents.description,
          prompt: agents.prompt,
          updatedAt: agents.updatedAt,
        })
        .from(agents)
        .where(and(eq(agents.userId, userId), eq(agents.workspaceId, workspaceId), eq(agents.projectId, projectId))),
      db
        .select({
          assetId: assets.assetId,
          name: assets.name,
          mimeType: assets.mimeType,
          dataUrl: assets.dataUrl,
          prompt: assets.prompt,
          updatedAt: assets.updatedAt,
        })
        .from(assets)
        .where(and(eq(assets.userId, userId), eq(assets.kind, 'image'))),
    ]);

    const candidates: SearchCandidate[] = [
      ...savedBoards.map((board): SearchCandidate => ({
        kind: 'board',
        id: board.boardId,
        title: board.name,
        description: 'Board',
        fields: [JSON.stringify(board.snapshot).slice(0, 8000)],
        updatedAt: board.updatedAt,
        meta: {
          boardId: board.boardId,
          workspaceId: board.workspaceId,
          projectId: board.projectId,
        },
      })),
      ...savedArticles.map((article): SearchCandidate => ({
        kind: 'article',
        id: article.articleId,
        title: article.title,
        description: article.excerpt,
        fields: [article.html],
        updatedAt: article.updatedAt,
        meta: {
          articleId: article.articleId,
          workspaceId: article.workspaceId,
          projectId: article.projectId,
        },
      })),
      ...savedImageAssets.map((asset): SearchCandidate => ({
        kind: 'image',
        id: asset.assetId,
        title: asset.name,
        description: asset.prompt || asset.mimeType,
        fields: [asset.mimeType],
        updatedAt: asset.updatedAt,
        meta: {
          assetId: asset.assetId,
          mimeType: asset.mimeType,
          dataUrl: asset.dataUrl,
        },
      })),
      ...savedAgents.map((agent): SearchCandidate => ({
        kind: 'agent',
        id: agent.agentId,
        title: agent.name,
        description: agent.description,
        fields: [agent.prompt],
        updatedAt: agent.updatedAt,
        meta: {
          agentId: agent.agentId,
          workspaceId: agent.workspaceId,
          projectId: agent.projectId,
        },
      })),
    ];

    return context.json({ results: filterSearchCandidates(candidates, query, 12) });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to search workspace' }, 500);
  }
});

app.get('/agents', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(context.req.query('projectId'));
    await ensureDefaultProject(userId, workspaceId);
    const savedAgents = await db
      .select({
        agentId: agents.agentId,
        workspaceId: agents.workspaceId,
        projectId: agents.projectId,
        name: agents.name,
        description: agents.description,
        createdAt: agents.createdAt,
        updatedAt: agents.updatedAt,
      })
      .from(agents)
      .where(and(eq(agents.userId, userId), eq(agents.workspaceId, workspaceId), eq(agents.projectId, projectId)))
      .orderBy(desc(agents.updatedAt));

    return context.json({
      agents: savedAgents.map((agent) => ({
        ...agent,
        layout: 'generic',
        builtin: false,
      })),
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to list agents' }, 500);
  }
});

app.post('/agents/optimize-prompt', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) return context.json({ error: 'Unauthorized' }, 401);

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { name?: unknown; prompt?: unknown; language?: unknown; stream?: unknown };
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 6000) : '';
    const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the input';
    const shouldStream = body.stream === true;

    if (!name && !prompt) {
      return context.json({ error: 'Agent prompt or name is required' }, 400);
    }

    if (!isSafeAiInput(name) || !isSafeAiInput(prompt)) {
      return context.json({ error: 'security_threat' }, 400);
    }

    if ((await moderatePrompt(prompt || name)) !== 'allow') {
      return context.json({ error: 'prompt_rejected' }, 400);
    }

    const usageLimitResponse = await enforceAiUsageLimit(context, userId);
    if (usageLimitResponse) return usageLimitResponse;

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
        messages: [
          {
            role: 'system',
            content: shouldStream
              ? `You design reusable AI agents for a project workspace. Improve the draft into a complete system prompt that defines role, expertise, process, output format, constraints, refusal/clarification behavior, and quality bar. Use ${language}. Return only the finished system prompt as plain text. Do not return JSON, markdown fences, labels, or commentary.`
              : `You design reusable AI agents for a project workspace. Improve the draft into a strong system prompt that defines role, expertise, process, output format, constraints, refusal/clarification behavior, and quality bar. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Schema: {"name":"short agent name","prompt":"complete system prompt"}.`,
          },
          {
            role: 'user',
            content: `Current name: ${name || '(none)'}\n\nCurrent prompt:\n${prompt || '(draft one from the name)'}`,
          },
        ],
        ...(shouldStream ? {} : { response_format: { type: 'json_object' } }),
        stream: shouldStream,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Agent prompt optimization failed' }, 502);
    }

    if (shouldStream) {
      if (!response.body) {
        return context.json({ error: 'Agent prompt optimization returned no stream' }, 502);
      }

      return new Response(createOpenRouterTextStream(response.body), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const optimized = JSON.parse(extractJsonObject(readMessageContent(data.choices?.[0]?.message?.content))) as { name?: unknown; prompt?: unknown };
    const optimizedPrompt = typeof optimized.prompt === 'string' && optimized.prompt.trim() ? optimized.prompt.trim() : prompt;
    const optimizedName = typeof optimized.name === 'string' && optimized.name.trim() ? optimized.name.trim().slice(0, 120) : name || 'Custom agent';

    if (!optimizedPrompt) {
      return context.json({ error: 'Agent prompt optimization returned no prompt' }, 502);
    }

    return context.json({
      agent: {
        name: optimizedName,
        prompt: optimizedPrompt,
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to optimize agent prompt' }, 500);
  }
});

app.get('/agents/:agentId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) return context.json({ error: 'Unauthorized' }, 401);

    const agentId = normalizeAgentId(context.req.param('agentId'));
    const [agent] = await db
      .select()
      .from(agents)
      .where(and(eq(agents.userId, userId), eq(agents.agentId, agentId)))
      .limit(1);

    if (!agent) return context.json({ error: 'No saved agent' }, 404);

    return context.json({ agent: { ...agent, layout: 'generic', builtin: false } });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load agent' }, 500);
  }
});

app.put('/agents/:agentId', async (context) => {
  try {
    const body = (await context.req.json()) as { agent?: unknown };
    if (!isAgentInput(body.agent)) {
      return context.json({ error: 'Invalid agent' }, 400);
    }

    const auth = await getAuthScope(context.req.header('authorization'), body.agent.workspaceId);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const now = new Date();
    const userId = auth.scope.dataOwnerId;
    const agentId = normalizeAgentId(context.req.param('agentId'));
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(body.agent.projectId);
    const name = body.agent.name.trim().slice(0, 120);
    const prompt = body.agent.prompt.trim();
    const description = body.agent.description?.trim().slice(0, 240) || makeExcerpt(prompt);

    await db
      .insert(agents)
      .values({
        userId,
        workspaceId,
        projectId,
        agentId,
        name,
        description,
        prompt,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [agents.userId, agents.agentId],
        set: {
          workspaceId,
          projectId,
          name,
          description,
          prompt,
          updatedAt: now,
        },
      });

    return context.json({ ok: true, agentId });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to save agent' }, 500);
  }
});

app.delete('/agents/:agentId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) return context.json({ error: 'Unauthorized' }, 401);

    const agentId = normalizeAgentId(context.req.param('agentId'));
    await db.delete(agents).where(and(eq(agents.userId, userId), eq(agents.agentId, agentId)));

    return context.json({ ok: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to delete agent' }, 500);
  }
});

app.get('/boards', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(context.req.query('projectId'));
    await ensureDefaultProject(userId, workspaceId);
    const savedBoards = await db
      .select({
        boardId: boards.boardId,
        workspaceId: boards.workspaceId,
        projectId: boards.projectId,
        name: boards.name,
        snapshot: boards.snapshot,
        createdAt: boards.createdAt,
        updatedAt: boards.updatedAt,
      })
      .from(boards)
      .where(and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.projectId, projectId)));

    return context.json({
      boards: savedBoards.map((board) => ({
        boardId: board.boardId,
        workspaceId: board.workspaceId,
        projectId: board.projectId,
        name: board.name,
        referencedArticleIds: extractReferencedArticleIds(board.snapshot),
        createdAt: board.createdAt,
        updatedAt: board.updatedAt,
      })),
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to list boards' }, 500);
  }
});

app.get('/boards/:boardId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const boardId = normalizeBoardId(context.req.param('boardId'));
    const [board] = await db
      .select()
      .from(boards)
      .where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)))
      .limit(1);

    if (!board) {
      return context.json({ error: 'No saved board' }, 404);
    }

    return context.json({
      snapshot: { ...(board.snapshot as object), workspaceId: board.workspaceId, projectId: board.projectId },
      revision: board.revision,
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load board' }, 500);
  }
});

app.put('/boards/:boardId', async (context) => {
  try {
    const body = (await context.req.json()) as { snapshot?: unknown; workspaceId?: unknown; projectId?: unknown; baseRevision?: unknown };
    const snapshot = body.snapshot;
    const boardId = normalizeBoardId(context.req.param('boardId'));

    if (!isBoardSnapshot(snapshot)) {
      return context.json({ error: 'Invalid board snapshot' }, 400);
    }

    const base = parseBaseRevision(body.baseRevision);
    if (!base.ok) {
      return context.json({ error: 'Invalid base revision' }, 400);
    }

    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : snapshot.workspaceId);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : snapshot.projectId);

    const result = await saveBoardSnapshot({
      userId,
      workspaceId,
      projectId,
      boardId,
      name: snapshot.name,
      snapshot: { ...snapshot, boardId, workspaceId, projectId },
      baseRevision: base.baseRevision,
    });

    if (!result.ok) {
      return context.json(
        { error: 'board_conflict', revision: result.revision, updatedAt: result.updatedAt.toISOString() },
        409,
      );
    }

    return context.json({ ok: true, revision: result.revision });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to save board' }, 500);
  }
});

app.delete('/boards/:boardId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const boardId = normalizeBoardId(context.req.param('boardId'));
    await db.delete(boards).where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)));

    return context.json({ ok: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to delete board' }, 500);
  }
});

async function loadBoardShareState(userId: string, workspaceId: string, boardId: string): Promise<BoardShareState | null> {
  const [board] = await db
    .select({
      publicShareId: boards.publicShareId,
      sharedAt: boards.sharedAt,
      shareIncludesArticles: boards.shareIncludesArticles,
    })
    .from(boards)
    .where(and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.boardId, boardId)))
    .limit(1);
  return board ?? null;
}

async function saveBoardShareState(userId: string, boardId: string, state: BoardShareState) {
  await db
    .update(boards)
    .set({
      publicShareId: state.publicShareId,
      sharedAt: state.sharedAt,
      shareIncludesArticles: state.shareIncludesArticles,
    })
    .where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)));
}

app.get('/boards/:boardId/share', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const boardId = normalizeBoardId(context.req.param('boardId'));
    const state = await loadBoardShareState(auth.scope.dataOwnerId, auth.scope.workspaceId, boardId);
    if (!state) return context.json({ error: 'No saved board' }, 404);

    return context.json(serializeBoardShare(state));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load board share' }, 500);
  }
});

app.put('/boards/:boardId/share', async (context) => {
  try {
    const body = (await context.req.json().catch(() => ({}))) as { enabled?: unknown; includeArticles?: unknown; workspaceId?: unknown };
    if (typeof body.enabled !== 'boolean') {
      return context.json({ error: 'enabled must be a boolean' }, 400);
    }
    if (body.includeArticles !== undefined && typeof body.includeArticles !== 'boolean') {
      return context.json({ error: 'includeArticles must be a boolean' }, 400);
    }

    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const boardId = normalizeBoardId(context.req.param('boardId'));
    const current = await loadBoardShareState(userId, auth.scope.workspaceId, boardId);
    if (!current) return context.json({ error: 'No saved board' }, 404);

    const next = applyShareToggle(current, { enabled: body.enabled, includeArticles: body.includeArticles }, new Date());
    await saveBoardShareState(userId, boardId, next);

    return context.json(serializeBoardShare(next));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to update board share' }, 500);
  }
});

app.post('/boards/:boardId/share/reset', async (context) => {
  try {
    const body = (await context.req.json().catch(() => ({}))) as { workspaceId?: unknown };
    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const boardId = normalizeBoardId(context.req.param('boardId'));
    const current = await loadBoardShareState(userId, auth.scope.workspaceId, boardId);
    if (!current) return context.json({ error: 'No saved board' }, 404);

    const next = applyShareReset(current);
    await saveBoardShareState(userId, boardId, next);

    return context.json(serializeBoardShare(next));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to reset board share' }, 500);
  }
});

app.post('/boards/generate-content', async (context) => {
  try {
    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { prompt?: unknown; language?: unknown; agent?: unknown; agentId?: unknown; workspaceId?: unknown; projectId?: unknown };
    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : undefined);
    const agentId = readRequestedAgentId(body);
    const generationAgent = await resolveGenerationAgent(userId, agentId, workspaceId, projectId);
    const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the user request';

    if (!prompt) {
      return context.json({ error: 'Prompt is required' }, 400);
    }

    if (!isSafeAiInput(prompt)) {
      return context.json({ error: 'security_threat' }, 400);
    }

    if ((await moderatePrompt(prompt)) !== 'allow') {
      return context.json({ error: 'prompt_rejected' }, 400);
    }

    const usageLimitResponse = await enforceAiUsageLimit(context, userId);
    if (usageLimitResponse) return usageLimitResponse;

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
        messages: [
          {
            role: 'system',
            content: `${getGenerationInstruction(generationAgent, 'board')} Use ${language}. Return only valid JSON, no markdown fences, no commentary. Generate a visual diagram only, not article cards or long documents. Choose the correct diagram type from the user's request. If the user asks for 时序图, sequence diagram, sequence, interaction flow, login timeline, or API call order, return this exact sequence schema: {"name":"short title","type":"sequence","participants":[{"id":"stable-id","name":"participant name","description":"optional short role","kind":"client|gateway|service|database|cache|queue|external"}],"messages":[{"from":"participant id","to":"participant id","label":"short message/action","type":"request|response|async"}]}. For sequence diagrams create 3 to 7 participants and 6 to 16 ordered messages; messages must be in chronological top-to-bottom order. Otherwise return this flowchart schema: {"name":"short diagram title","type":"flowchart","nodes":[{"id":"stable-id","title":"short node label","description":"short text inside the box","kind":"client|gateway|service|database|cache|queue|external|risk","group":"optional layer/group"}],"edges":[{"from":"source node id","to":"target node id","label":"short flow label"}]}. For flowcharts create 5 to 10 visual nodes and 5 to 14 meaningful edges. Keep all text concise so it fits inside shapes.`,
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        response_format: { type: 'json_object' },
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Board generation failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = readMessageContent(data.choices?.[0]?.message?.content);
    const generatedBoard = normalizeGeneratedDiagramContent(JSON.parse(extractJsonObject(content)));

    if (!generatedBoard) {
      return context.json({ error: 'Board generation returned invalid content' }, 502);
    }

    return context.json({
      board: {
        name: generatedBoard.name,
        agent: generationAgent.agentId,
        agentId: generationAgent.agentId,
        agentName: generationAgent.name,
        agentLayout: generationAgent.layout,
        diagram: {
          type: generatedBoard.type,
          nodes: generatedBoard.nodes,
          edges: generatedBoard.edges,
          participants: generatedBoard.participants,
          messages: generatedBoard.messages,
        },
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to generate board content' }, 500);
  }
});

app.get('/articles', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(context.req.query('projectId'));
    await ensureDefaultProject(userId, workspaceId);
    const savedArticles = await db
      .select({
        articleId: articles.articleId,
        workspaceId: articles.workspaceId,
        projectId: articles.projectId,
        title: articles.title,
        excerpt: articles.excerpt,
        boardId: articles.boardId,
        publicShareId: articles.publicShareId,
        publishedAt: articles.publishedAt,
        content: articles.content,
        createdAt: articles.createdAt,
        updatedAt: articles.updatedAt,
      })
      .from(articles)
      .where(and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId), eq(articles.projectId, projectId)))
      .orderBy(desc(articles.updatedAt));

    return context.json({
      articles: savedArticles.map((article) => ({
        articleId: article.articleId,
        workspaceId: article.workspaceId,
        projectId: article.projectId,
        title: article.title,
        excerpt: article.excerpt,
        boardId: article.boardId,
        publicShareId: article.publicShareId,
        publishedAt: article.publishedAt,
        embeddedBoardIds: Array.from(new Set([...(article.boardId ? [article.boardId] : []), ...extractEmbeddedBoardIds(article.content)])),
        createdAt: article.createdAt,
        updatedAt: article.updatedAt,
      })),
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to list articles' }, 500);
  }
});

app.get('/public-articles/:shareId', async (context) => {
  try {
    const shareId = context.req.param('shareId').trim();
    if (!/^article_[a-f0-9]{32}$/.test(shareId)) {
      return context.json({ error: 'No public article' }, 404);
    }

    const [article] = await db
      .select({
        articleId: articles.articleId,
        title: articles.title,
        excerpt: articles.excerpt,
        content: articles.content,
        html: articles.html,
        publicShareId: articles.publicShareId,
        publishedAt: articles.publishedAt,
        createdAt: articles.createdAt,
        updatedAt: articles.updatedAt,
      })
      .from(articles)
      .where(eq(articles.publicShareId, shareId))
      .limit(1);

    if (!article || !article.publishedAt) {
      return context.json({ error: 'No public article' }, 404);
    }

    return context.json({ article });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load public article' }, 500);
  }
});

const publicNotFound = (context: Context) => context.json({ error: 'Not found' }, 404);

async function loadSharedBoard(shareId: string) {
  if (!isBoardShareId(shareId)) return null;
  const [board] = await db
    .select({
      userId: boards.userId,
      name: boards.name,
      snapshot: boards.snapshot,
      updatedAt: boards.updatedAt,
      publicShareId: boards.publicShareId,
      sharedAt: boards.sharedAt,
      shareIncludesArticles: boards.shareIncludesArticles,
    })
    .from(boards)
    .where(eq(boards.publicShareId, shareId))
    .limit(1);
  return board && isBoardShared(board) ? board : null;
}

app.get('/public-boards/:shareId', async (context) => {
  try {
    const board = await loadSharedBoard(context.req.param('shareId').trim());
    if (!board) return publicNotFound(context);

    return context.json({
      board: {
        name: board.name,
        snapshot: board.snapshot,
        updatedAt: board.updatedAt.toISOString(),
        shareIncludesArticles: board.shareIncludesArticles,
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load public board' }, 500);
  }
});

app.get('/public-boards/:shareId/articles/:articleId', async (context) => {
  try {
    const board = await loadSharedBoard(context.req.param('shareId').trim());
    const articleId = normalizeArticleId(context.req.param('articleId'));
    if (!board || !canReadSharedArticle(board, articleId)) return publicNotFound(context);

    const [article] = await db
      .select({ title: articles.title, html: articles.html, updatedAt: articles.updatedAt })
      .from(articles)
      .where(and(eq(articles.userId, board.userId), eq(articles.articleId, articleId)))
      .limit(1);
    if (!article) return publicNotFound(context);

    return context.json({ article: { title: article.title, html: article.html, updatedAt: article.updatedAt.toISOString() } });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load public article' }, 500);
  }
});

app.get('/articles/:articleId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const articleId = normalizeArticleId(context.req.param('articleId'));
    const [article] = await db
      .select()
      .from(articles)
      .where(and(eq(articles.userId, userId), eq(articles.articleId, articleId)))
      .limit(1);

    if (!article) {
      return context.json({ error: 'No saved article' }, 404);
    }

    return context.json({ article });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load article' }, 500);
  }
});

app.put('/articles/:articleId', async (context) => {
  try {
    const body = (await context.req.json()) as { article?: unknown };
    if (!isArticleInput(body.article)) {
      return context.json({ error: 'Invalid article' }, 400);
    }

    const auth = await getAuthScope(context.req.header('authorization'), body.article.workspaceId);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const now = new Date();
    const userId = auth.scope.dataOwnerId;
    const articleId = normalizeArticleId(context.req.param('articleId'));
    const title = body.article.title.trim();
    const excerpt = body.article.excerpt?.trim().slice(0, 240) || '';
    const boardId = body.article.boardId ? normalizeBoardId(body.article.boardId) : null;
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(body.article.projectId);

    await db
      .insert(articles)
      .values({
        userId,
        workspaceId,
        projectId,
        articleId,
        title,
        excerpt,
        content: body.article.content,
        html: body.article.html || '',
        boardId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [articles.userId, articles.articleId],
        set: {
          title,
          workspaceId,
          projectId,
          excerpt,
          content: body.article.content,
          html: body.article.html || '',
          boardId,
          updatedAt: now,
        },
      });

    return context.json({ ok: true, articleId });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to save article' }, 500);
  }
});

app.post('/articles/:articleId/share', async (context) => {
  try {
    const body = (await context.req.json().catch(() => ({}))) as { workspaceId?: unknown };
    const requestedWorkspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : undefined;
    const auth = await getAuthScope(context.req.header('authorization'), requestedWorkspaceId);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const workspaceId = auth.scope.workspaceId;
    const articleId = normalizeArticleId(context.req.param('articleId'));
    const [article] = await db
      .select({
        publicShareId: articles.publicShareId,
        publishedAt: articles.publishedAt,
      })
      .from(articles)
      .where(and(eq(articles.userId, userId), eq(articles.workspaceId, workspaceId), eq(articles.articleId, articleId)))
      .limit(1);

    if (!article) {
      return context.json({ error: 'No saved article' }, 404);
    }

    const now = new Date();
    const publicShareId = article.publicShareId || createPublicShareId();
    await db
      .update(articles)
      .set({
        publicShareId,
        publishedAt: article.publishedAt || now,
        updatedAt: now,
      })
      .where(and(eq(articles.userId, userId), eq(articles.articleId, articleId)));

    return context.json({
      ok: true,
      publicShareId,
      publicPath: buildPublicArticlePath(publicShareId),
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to share article' }, 500);
  }
});

app.delete('/articles/:articleId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const articleId = normalizeArticleId(context.req.param('articleId'));
    await db.delete(articles).where(and(eq(articles.userId, userId), eq(articles.articleId, articleId)));

    return context.json({ ok: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to delete article' }, 500);
  }
});

app.post('/articles/optimize-selection', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { text?: unknown; language?: unknown };
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the input';

    if (!text) {
      return context.json({ error: 'Selected text is required' }, 400);
    }

    if (!isSafeAiInput(text)) {
      return context.json({ error: 'security_threat' }, 400);
    }

    const usageLimitResponse = await enforceAiUsageLimit(context, userId);
    if (usageLimitResponse) return usageLimitResponse;

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
        messages: [
          {
            role: 'system',
            content: `You improve selected prose inside a long-form article. Rewrite for clarity, structure, flow, and precision. Preserve the original meaning, facts, formatting intent, and language. Use ${language}. Return only the improved replacement text, no markdown fences, no explanation.`,
          },
          {
            role: 'user',
            content: text,
          },
        ],
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Text optimization failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const optimizedText = readMessageContent(data.choices?.[0]?.message?.content);

    if (!optimizedText) {
      return context.json({ error: 'Text optimization returned no content' }, 502);
    }

    return context.json({ text: optimizedText });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to optimize selected text' }, 500);
  }
});

app.post('/articles/generate-document', async (context) => {
  try {
    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { prompt?: unknown; language?: unknown; agent?: unknown; agentId?: unknown; workspaceId?: unknown; projectId?: unknown };
    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const workspaceId = auth.scope.workspaceId;
    const projectId = normalizeProjectId(typeof body.projectId === 'string' ? body.projectId : undefined);
    const agentId = readRequestedAgentId(body);
    const generationAgent = await resolveGenerationAgent(userId, agentId, workspaceId, projectId);
    const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the user request';

    if (!prompt) {
      return context.json({ error: 'Prompt is required' }, 400);
    }

    if (!isSafeAiInput(prompt)) {
      return context.json({ error: 'security_threat' }, 400);
    }

    if ((await moderatePrompt(prompt)) !== 'allow') {
      return context.json({ error: 'prompt_rejected' }, 400);
    }

    const usageLimitResponse = await enforceAiUsageLimit(context, userId);
    if (usageLimitResponse) return usageLimitResponse;

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
        messages: [
          {
            role: 'system',
            content: `${getGenerationInstruction(generationAgent, 'article')} Use ${language}. Return only valid JSON, no markdown fences, no commentary. Schema: {"title":"short title","excerpt":"one sentence summary","content":"Markdown article content"}.`,
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        response_format: { type: 'json_object' },
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Article generation failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const generated = JSON.parse(extractJsonObject(readMessageContent(data.choices?.[0]?.message?.content))) as { title?: unknown; excerpt?: unknown; content?: unknown };
    const title = typeof generated.title === 'string' && generated.title.trim() ? generated.title.trim().slice(0, 120) : 'Generated article';
    const content = typeof generated.content === 'string' && generated.content.trim() ? generated.content.trim() : prompt;
    const excerpt = typeof generated.excerpt === 'string' && generated.excerpt.trim() ? generated.excerpt.trim().slice(0, 180) : makeExcerpt(content);
    const articleId = normalizeArticleId(`generated-${randomUUID()}`);
    const now = new Date();

    await db.insert(articles).values({
      userId,
      workspaceId,
      projectId,
      articleId,
      title,
      excerpt,
      content: textToArticleContent(content),
      html: articleContentToHtml(content),
      boardId: null,
      updatedAt: now,
    });

    return context.json({
      article: {
        articleId,
        title,
        excerpt,
        createdAt: now,
        updatedAt: now,
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to generate article' }, 500);
  }
});

app.post('/articles/generate-content', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { instruction?: unknown; context?: unknown; language?: unknown };
    const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';
    const articleContext = typeof body.context === 'string' ? body.context.trim().slice(0, 3000) : '';
    const language = body.language === 'en' ? 'English' : body.language === 'zh' ? 'Chinese' : 'the same language as the surrounding article';

    if (!instruction) {
      return context.json({ error: 'Instruction is required' }, 400);
    }

    if (!isSafeAiInput(instruction) || !isSafeAiInput(articleContext)) {
      return context.json({ error: 'security_threat' }, 400);
    }

    const usageLimitResponse = await enforceAiUsageLimit(context, userId);
    if (usageLimitResponse) return usageLimitResponse;

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
        messages: [
          {
            role: 'system',
            content: `You write content inside a modern long-form document editor. Follow the user's instruction and use ${language}. Return raw Markdown only. Do not return JSON. Do not use keys such as "text", "title", or "content". Do not wrap the response in quotes. Do not add explanations. Use Markdown structure when helpful: #/##/### headings, bullet or numbered lists, blockquotes, Markdown tables, code fences, and horizontal rules. Do not wrap the whole response in a markdown fence unless the requested content itself is code.`,
          },
          {
            role: 'user',
            content: articleContext ? `Article context:\n${articleContext}\n\nInstruction:\n${instruction}` : instruction,
          },
        ],
        stream: true,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Content generation failed' }, 502);
    }

    if (!response.body) {
      return context.json({ error: 'Content generation returned no stream' }, 502);
    }

    return new Response(createOpenRouterTextStream(response.body), {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to generate article content' }, 500);
  }
});

app.get('/assets', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const savedAssets = await db
      .select({
        assetId: assets.assetId,
        kind: assets.kind,
        name: assets.name,
        mimeType: assets.mimeType,
        dataUrl: assets.dataUrl,
        storageKey: assets.storageKey,
        prompt: assets.prompt,
        createdAt: assets.createdAt,
        updatedAt: assets.updatedAt,
      })
      .from(assets)
      .where(eq(assets.userId, userId))
      .orderBy(desc(assets.updatedAt));

    return context.json({
      assets: savedAssets.map((asset) => ({
        ...asset,
        url: asset.storageKey ? publicUrl(asset.storageKey) : asset.dataUrl,
      })),
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to list assets' }, 500);
  }
});

app.post('/assets', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const body = (await context.req.json()) as { asset?: unknown };
    if (!isAssetInput(body.asset)) {
      return context.json({ error: 'Invalid asset' }, 400);
    }

    const now = new Date();
    const assetId = normalizeAssetId(body.asset.assetId || `asset-${randomUUID()}`);

    let storageKey: string | null = null;
    let dataUrlToStore = body.asset.dataUrl;

    if (isStorageEnabled()) {
      storageKey = storageKeyForAsset(userId, assetId, body.asset.mimeType);
      const base64Data = body.asset.dataUrl.replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      await uploadAsset(storageKey, buffer, body.asset.mimeType);
      dataUrlToStore = '';
    }

    await db
      .insert(assets)
      .values({
        userId,
        assetId,
        kind: body.asset.kind,
        name: body.asset.name.trim(),
        mimeType: body.asset.mimeType,
        dataUrl: dataUrlToStore,
        storageKey,
        prompt: body.asset.prompt?.trim() || null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [assets.userId, assets.assetId],
        set: {
          kind: body.asset.kind,
          name: body.asset.name.trim(),
          mimeType: body.asset.mimeType,
          dataUrl: dataUrlToStore,
          storageKey,
          prompt: body.asset.prompt?.trim() || null,
          updatedAt: now,
        },
      });

    return context.json({
      ok: true,
      assetId,
      asset: {
        assetId,
        kind: body.asset.kind,
        name: body.asset.name.trim(),
        mimeType: body.asset.mimeType,
        dataUrl: dataUrlToStore,
        url: storageKey ? publicUrl(storageKey) : body.asset.dataUrl,
        prompt: body.asset.prompt?.trim() || null,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to save asset' }, 500);
  }
});

app.delete('/assets/:assetId', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    const assetId = normalizeAssetId(context.req.param('assetId'));

    const [existing] = await db
      .select({ storageKey: assets.storageKey })
      .from(assets)
      .where(and(eq(assets.userId, userId), eq(assets.assetId, assetId)))
      .limit(1);

    await db.delete(assets).where(and(eq(assets.userId, userId), eq(assets.assetId, assetId)));

    if (isStorageEnabled() && existing?.storageKey) {
      await deleteAsset(existing.storageKey).catch((e) => logger.error(e));
    }

    return context.json({ ok: true });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to delete asset' }, 500);
  }
});

app.post('/assets/optimize-prompt', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { prompt?: unknown };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

    if (!prompt) {
      return context.json({ error: 'Prompt is required' }, 400);
    }

    if (!isSafeAiInput(prompt)) {
      return context.json({ error: 'security_threat' }, 400);
    }

    if ((await moderatePrompt(prompt)) !== 'allow') {
      return context.json({ error: 'prompt_rejected' }, 400);
    }

    const usageLimitResponse = await enforceAiUsageLimit(context, userId);
    if (usageLimitResponse) return usageLimitResponse;

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
        messages: [
          {
            role: 'system',
            content:
              'Rewrite the user prompt into a concise, vivid image generation prompt. Preserve the original intent. Return only the improved prompt, no markdown, no explanation.',
          },
          {
            role: 'user',
            content: prompt,
          },
        ],
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Prompt optimization failed' }, 502);
    }

    const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const optimizedPrompt = readMessageContent(data.choices?.[0]?.message?.content);

    if (!optimizedPrompt) {
      return context.json({ error: 'Prompt optimization returned no prompt' }, 502);
    }

    return context.json({ prompt: optimizedPrompt });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to optimize prompt' }, 500);
  }
});

app.post('/assets/generate-image', async (context) => {
  try {
    const userId = await getUserId(context.req.header('authorization'));
    if (!userId) {
      return context.json({ error: 'Unauthorized' }, 401);
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return context.json({ error: 'OpenRouter API key is not configured' }, 400);
    }

    const body = (await context.req.json()) as { prompt?: unknown; size?: unknown };
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    const aspectRatio = body.size === '1024x1536' ? '2:3' : body.size === '1536x1024' ? '3:2' : '1:1';

    if (!prompt) {
      return context.json({ error: 'Prompt is required' }, 400);
    }

    if (!isSafeAiInput(prompt)) {
      return context.json({ error: 'security_threat' }, 400);
    }

    if ((await moderatePrompt(prompt)) !== 'allow') {
      return context.json({ error: 'prompt_rejected' }, 400);
    }

    const usageLimitResponse = await enforceAiUsageLimit(context, userId);
    if (usageLimitResponse) return usageLimitResponse;

    const response = await fetchOpenRouter(context, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
        'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_IMAGE_MODEL || 'google/gemini-2.5-flash-image',
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
        modalities: getOpenRouterModalities(),
        image_config: {
          aspect_ratio: aspectRatio,
        },
        stream: false,
      }),
    });

    if (!response.ok) {
      const message = await response.text();
      logger.error(message);
      return context.json({ error: 'Image generation failed' }, 502);
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          images?: Array<{
            image_url?: {
              url?: string;
            };
            imageUrl?: {
              url?: string;
            };
          }>;
        };
      }>;
    };
    const dataUrl = data.choices?.[0]?.message?.images?.[0]?.image_url?.url || data.choices?.[0]?.message?.images?.[0]?.imageUrl?.url;

    if (!dataUrl?.startsWith('data:image/')) {
      return context.json({ error: 'Image generation returned no image' }, 502);
    }

    const now = new Date();
    const assetId = normalizeAssetId(`generated-${randomUUID()}`);
    const name = prompt.slice(0, 60) || 'Generated image';
    const mimeType = dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/png';

    let storageKey: string | null = null;
    let dataUrlToStore = dataUrl;

    if (isStorageEnabled()) {
      storageKey = storageKeyForAsset(userId, assetId, mimeType);
      const base64Data = dataUrl.replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      await uploadAsset(storageKey, buffer, mimeType);
      dataUrlToStore = '';
    }

    await db.insert(assets).values({
      userId,
      assetId,
      kind: 'image',
      name,
      mimeType,
      dataUrl: dataUrlToStore,
      storageKey,
      prompt,
      updatedAt: now,
    });

    return context.json({
      asset: {
        assetId,
        kind: 'image',
        name,
        mimeType,
        dataUrl: storageKey ? '' : dataUrl,
        url: storageKey ? publicUrl(storageKey) : dataUrl,
        prompt,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to generate image' }, 500);
  }
});

// Article meta endpoint for Cloudflare Pages OG injection
app.get('/public/articles/:shareId/meta', async (context) => {
  try {
    const shareId = context.req.param('shareId');
    const article = await db.query.articles.findFirst({
      where: eq(articles.publicShareId, decodeURIComponent(shareId)),
      columns: { title: true, excerpt: true },
    });
    if (article) {
      return context.json({ title: article.title, excerpt: article.excerpt });
    }
  } catch {
    // fall through
  }
  return context.json({ error: 'Not found' }, 404);
});

// Board meta endpoint for Cloudflare Pages OG injection
app.get('/public/boards/:shareId/meta', async (context) => {
  try {
    const board = await loadSharedBoard(decodeURIComponent(context.req.param('shareId')));
    if (board) return context.json({ title: board.name });
  } catch {
    // fall through
  }
  return context.json({ error: 'Not found' }, 404);
});

// Serve frontend only when dist/ exists (skipped in API-only deploys)
if (existsSync('./dist/index.html')) {
  app.use('/assets/*', serveStatic({ root: './dist' }));
  app.use('/favicon.ico', serveStatic({ root: './dist' }));

  const indexHtml = readFileSync('./dist/index.html', 'utf-8');

  // Dynamic OG tags for public articles (for social media crawlers)
  app.get('/public/articles/:shareId', async (context) => {
    try {
      const shareId = context.req.param('shareId');
      const article = await db.query.articles.findFirst({
        where: eq(articles.publicShareId, decodeURIComponent(shareId)),
        columns: { title: true, excerpt: true, publicShareId: true },
      });
      if (article) {
        return context.html(renderPublicArticleHtml(indexHtml, article));
      }
    } catch {
      // Fall through to default SPA
    }
    return context.html(indexHtml);
  });

  // Static pages
  app.get('/terms.html', serveStatic({ path: './dist/terms.html' }));
  app.get('/privacy.html', serveStatic({ path: './dist/privacy.html' }));
  app.get('/aup.html', serveStatic({ path: './dist/aup.html' }));

  // SPA catch-all
  app.get('*', (context) => context.html(indexHtml));
}

Bun.serve({
  fetch: app.fetch,
  hostname: '0.0.0.0',
  port,
});

logger.info(`Whiteboard API listening on http://localhost:${port}`);
