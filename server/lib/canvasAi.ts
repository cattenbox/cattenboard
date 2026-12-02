import * as Sentry from '@sentry/bun';
import type { Context } from 'hono';
import { canEditBoard } from '../../shared/collaboration';
import { isSafeAiInput } from '../aiSafety';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import { moderatePrompt } from '../creem';
import { logger } from '../logger';
import { enforceAiUsageLimit, fetchOpenRouter } from './aiUsage';
import { articleContentToHtml, textToArticleContent } from './articleContent';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from './auth';
import { normalizeGeneratedDiagramContent } from './diagram';
import { extractJsonObject, readMessageContent } from './openRouter';
import { makeExcerpt, normalizeBoardId } from './validation';

export const CLUSTER_COLOR_PALETTE = [
  '#fef08a',
  '#bfdbfe',
  '#bbf7d0',
  '#fbcfe8',
  '#ddd6fe',
  '#fed7aa',
];

export type ClusterInputItem = {
  id: string;
  text: string;
  type?: string;
};

export type ClusterGroup = {
  title: string;
  color: string;
  itemIds: string[];
};

export type ClusterResult = {
  clusters: ClusterGroup[];
  summary: string;
  actionItems: string[];
};

export type SynthesisNodeInput = {
  id: string;
  title: string;
  type?: string;
};

export type SynthesisEdgeInput = {
  from: string;
  to: string;
  label?: string;
};

export type SynthesizedArticleResult = {
  title: string;
  excerpt: string;
  markdown: string;
  content: ReturnType<typeof textToArticleContent>;
  html: string;
};

export type CanvasAiDeps = {
  authenticate?: typeof getAuthScope;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
  moderate?: typeof moderatePrompt;
  enforceUsage?: typeof enforceAiUsageLimit;
  callOpenRouter?: typeof fetchOpenRouter;
  getApiKey?: () => string | undefined;
};

export async function enforceAiBoardPermission(
  context: Context,
  scope: AuthScope,
  body: Record<string, unknown>,
  resolveAccess: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult> = defaultBoardAccessService.resolveBoardAccess,
) {
  const rawBoardId = typeof body.boardId === 'string' ? body.boardId.trim() : '';
  if (rawBoardId) {
    const requestedOwnerId =
      typeof body.boardOwnerId === 'string' && body.boardOwnerId.trim()
        ? body.boardOwnerId.trim()
        : typeof body.ownerId === 'string' && body.ownerId.trim()
          ? body.ownerId.trim()
          : (
              context.req.query('owner') ??
              context.req.query('boardOwnerId') ??
              context.req.header('x-board-owner-id') ??
              ''
            ).trim() || undefined;
    const shareToken =
      typeof body.shareToken === 'string' && body.shareToken.trim()
        ? body.shareToken.trim()
        : (context.req.query('share') ?? context.req.query('shareToken') ?? context.req.header('x-share-token') ?? '').trim() || undefined;

    const access = await resolveAccess({
      boardId: normalizeBoardId(rawBoardId),
      actor: scope,
      requestedOwnerId,
      shareToken,
    });
    if (!access.ok) {
      return context.json({ error: access.error, code: access.code }, access.status);
    }
    if (!canPerformBoardAction(access.role, 'ai')) {
      return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
    }
    return null;
  }

  if (!canEditBoard(resolveScopeDefaultBoardRole(scope))) {
    return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
  }
  return null;
}

const MINDMAP_SCHEMA_SPEC =
  '{"name":"short title","type":"mindmap","root":{"id":"root","title":"central topic","description":"optional short summary","children":[{"id":"branch-1","title":"branch title","description":"optional detail","children":[{"id":"leaf-1","title":"sub-point"}]}]}}';

const SEQUENCE_SCHEMA_SPEC =
  '{"name":"short title","type":"sequence","participants":[{"id":"stable-id","name":"participant name","description":"optional short role","kind":"client|gateway|service|database|cache|queue|external"}],"messages":[{"from":"participant id","to":"participant id","label":"short message/action","type":"request|response|async"}]}';

const FLOWCHART_SCHEMA_SPEC =
  '{"name":"short diagram title","type":"flowchart","nodes":[{"id":"stable-id","title":"short node label","description":"short text inside the box","kind":"client|gateway|service|database|cache|queue|external|risk","group":"optional layer/group"}],"edges":[{"from":"source node id","to":"target node id","label":"short flow label"}]}';

export function buildBoardGenerationSystemPrompt(agentInstruction: string, language: string): string {
  return `${agentInstruction} Use ${language}. Return only valid JSON, no markdown fences, no commentary. Generate a visual diagram only, not article cards or long documents. Choose the correct diagram type from the user's request. If the user asks for 思维导图, mind map, mindmap, or 脑图, return this exact mindmap schema: ${MINDMAP_SCHEMA_SPEC}. For mindmaps create 3 to 6 main branches under root and 1 to 4 concise sub-items per branch. If the user asks for 时序图, sequence diagram, sequence, interaction flow, login timeline, or API call order, return this exact sequence schema: ${SEQUENCE_SCHEMA_SPEC}. For sequence diagrams create 3 to 7 participants and 6 to 16 ordered messages; messages must be in chronological top-to-bottom order. Otherwise return this flowchart schema: ${FLOWCHART_SCHEMA_SPEC}. For flowcharts create 5 to 10 visual nodes and 5 to 14 meaningful edges. Keep all text concise so it fits inside shapes.`;
}

export function buildSelectionToDiagramSystemPrompt(
  diagramType: 'flowchart' | 'sequence' | 'mindmap' | undefined,
  language: string,
): string {
  if (diagramType === 'mindmap') {
    return `You convert selected article prose into a clear hierarchical mindmap. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: ${MINDMAP_SCHEMA_SPEC}. Create 3 to 6 main branches under root and 1 to 4 concise sub-items per branch.`;
  }
  if (diagramType === 'sequence') {
    return `You convert selected article prose into a chronological sequence diagram. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: ${SEQUENCE_SCHEMA_SPEC}. Create 2 to 7 participants and 4 to 16 ordered messages.`;
  }
  if (diagramType === 'flowchart') {
    return `You convert selected article prose into a visual flowchart. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: ${FLOWCHART_SCHEMA_SPEC}. Create 4 to 10 visual nodes and meaningful directed edges.`;
  }
  return `You convert selected article prose into the best matching visual diagram (flowchart, sequence, or mindmap). Use ${language}. Return only valid JSON, no markdown fences, no commentary. For mindmaps use ${MINDMAP_SCHEMA_SPEC}. For chronological actor interactions use ${SEQUENCE_SCHEMA_SPEC}. Otherwise use ${FLOWCHART_SCHEMA_SPEC}. Keep all labels concise.`;
}

export function parseClusterItems(raw: unknown): ClusterInputItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const items: ClusterInputItem[] = [];

  for (const entry of raw.slice(0, 100)) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { id?: unknown; text?: unknown; type?: unknown };
    const id = typeof candidate.id === 'string' ? candidate.id.trim().slice(0, 120) : '';
    const text = typeof candidate.text === 'string' ? candidate.text.trim().slice(0, 1000) : '';
    if (!id || !text || seen.has(id)) continue;
    seen.add(id);
    items.push({
      id,
      text,
      ...(typeof candidate.type === 'string' && candidate.type.trim()
        ? { type: candidate.type.trim().slice(0, 40) }
        : {}),
    });
  }

  return items;
}

export function normalizeClusterResponse(raw: unknown, validItems: ClusterInputItem[]): ClusterResult | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const payload = raw as { clusters?: unknown; summary?: unknown; actionItems?: unknown };
  const validIds = new Set(validItems.map((item) => item.id));
  const assignedIds = new Set<string>();

  const rawClusters = Array.isArray(payload.clusters) ? payload.clusters : [];
  const clusters: ClusterGroup[] = [];

  for (let i = 0; i < rawClusters.length && clusters.length < 12; i += 1) {
    const item = rawClusters[i];
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { title?: unknown; color?: unknown; itemIds?: unknown };
    const title = typeof candidate.title === 'string' ? candidate.title.trim().slice(0, 80) : '';
    if (!title) continue;

    const itemIds = (Array.isArray(candidate.itemIds) ? candidate.itemIds : [])
      .filter((id): id is string => typeof id === 'string')
      .map((id) => id.trim())
      .filter((id) => validIds.has(id) && !assignedIds.has(id));

    if (itemIds.length === 0) continue;
    for (const id of itemIds) assignedIds.add(id);

    const color =
      typeof candidate.color === 'string' && /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]+$/.test(candidate.color.trim())
        ? candidate.color.trim()
        : CLUSTER_COLOR_PALETTE[clusters.length % CLUSTER_COLOR_PALETTE.length];

    clusters.push({ title, color, itemIds });
  }

  const unassigned = validItems.map((i) => i.id).filter((id) => !assignedIds.has(id));
  if (clusters.length === 0 && validItems.length > 0) {
    clusters.push({
      title: 'General',
      color: CLUSTER_COLOR_PALETTE[0],
      itemIds: validItems.map((i) => i.id),
    });
  } else if (unassigned.length > 0 && clusters.length < 12) {
    clusters.push({
      title: 'Other',
      color: CLUSTER_COLOR_PALETTE[clusters.length % CLUSTER_COLOR_PALETTE.length],
      itemIds: unassigned,
    });
  }

  const summary =
    typeof payload.summary === 'string' && payload.summary.trim()
      ? payload.summary.trim().slice(0, 1200)
      : `Grouped ${validItems.length} items into ${clusters.length} theme${clusters.length === 1 ? '' : 's'}.`;

  const actionItems = (Array.isArray(payload.actionItems) ? payload.actionItems : [])
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim().slice(0, 240))
    .filter(Boolean)
    .slice(0, 12);

  return { clusters, summary, actionItems };
}

export function parseSynthesisNodesAndEdges(body: {
  nodes?: unknown;
  edges?: unknown;
}): { nodes: SynthesisNodeInput[]; edges: SynthesisEdgeInput[] } {
  const rawNodes = Array.isArray(body.nodes) ? body.nodes : [];
  const seenNodeIds = new Set<string>();
  const nodes: SynthesisNodeInput[] = [];

  for (const entry of rawNodes.slice(0, 120)) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { id?: unknown; title?: unknown; text?: unknown; type?: unknown };
    const id = typeof candidate.id === 'string' ? candidate.id.trim().slice(0, 120) : '';
    const title =
      typeof candidate.title === 'string' && candidate.title.trim()
        ? candidate.title.trim().slice(0, 600)
        : typeof candidate.text === 'string' && candidate.text.trim()
          ? candidate.text.trim().slice(0, 600)
          : '';
    if (!id || !title || seenNodeIds.has(id)) continue;
    seenNodeIds.add(id);
    nodes.push({
      id,
      title,
      ...(typeof candidate.type === 'string' && candidate.type.trim()
        ? { type: candidate.type.trim().slice(0, 40) }
        : {}),
    });
  }

  const rawEdges = Array.isArray(body.edges) ? body.edges : [];
  const edges: SynthesisEdgeInput[] = [];
  for (const entry of rawEdges.slice(0, 200)) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as { from?: unknown; to?: unknown; label?: unknown };
    const from = typeof candidate.from === 'string' ? candidate.from.trim() : '';
    const to = typeof candidate.to === 'string' ? candidate.to.trim() : '';
    if (!from || !to) continue;
    edges.push({
      from,
      to,
      ...(typeof candidate.label === 'string' && candidate.label.trim()
        ? { label: candidate.label.trim().slice(0, 120) }
        : {}),
    });
  }

  return { nodes, edges };
}

export function normalizeSynthesizedArticle(
  raw: unknown,
  fallbackTitle = 'Board Synthesis',
): SynthesizedArticleResult | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const candidate = raw as { title?: unknown; markdown?: unknown; content?: unknown; excerpt?: unknown };

  const markdown =
    typeof candidate.markdown === 'string' && candidate.markdown.trim()
      ? candidate.markdown.trim()
      : typeof candidate.content === 'string' && candidate.content.trim()
        ? candidate.content.trim()
        : '';

  if (!markdown) return undefined;

  const title =
    typeof candidate.title === 'string' && candidate.title.trim()
      ? candidate.title.trim().slice(0, 120)
      : fallbackTitle.trim().slice(0, 120) || 'Board Synthesis';

  const excerpt =
    typeof candidate.excerpt === 'string' && candidate.excerpt.trim()
      ? candidate.excerpt.trim().slice(0, 240)
      : makeExcerpt(markdown);

  return {
    title,
    excerpt,
    markdown,
    content: textToArticleContent(markdown),
    html: articleContentToHtml(markdown),
  };
}

function buildOpenRouterHeaders(apiKey: string) {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
    'HTTP-Referer': process.env.OPENROUTER_SITE_URL || 'http://localhost:5173',
    'X-Title': process.env.OPENROUTER_APP_NAME || 'Infinite Whiteboard',
  };
}

export function createAiClusterHandler(deps: CanvasAiDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const moderate = deps.moderate ?? moderatePrompt;
  const enforceUsage = deps.enforceUsage ?? enforceAiUsageLimit;
  const callOpenRouter = deps.callOpenRouter ?? fetchOpenRouter;
  const getApiKey = deps.getApiKey ?? (() => process.env.OPENROUTER_API_KEY);

  return async (context: Context) => {
    try {
      const apiKey = getApiKey();
      if (!apiKey) {
        return context.json({ error: 'OpenRouter API key is not configured' }, 400);
      }

      const body = (await context.req.json().catch(() => ({}))) as {
        items?: unknown;
        language?: unknown;
        workspaceId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const permissionError = await enforceAiBoardPermission(context, auth.scope, body, resolveAccess);
      if (permissionError) return permissionError;

      const items = parseClusterItems(body.items);
      if (items.length === 0) {
        return context.json({ error: 'At least one item with text is required' }, 400);
      }

      const combinedText = items.map((item) => item.text).join('\n');
      if (!isSafeAiInput(combinedText)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      if ((await moderate(combinedText)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      const usageLimitResponse = await enforceUsage(context, auth.scope.dataOwnerId);
      if (usageLimitResponse) return usageLimitResponse;

      const language =
        body.language === 'en'
          ? 'English'
          : body.language === 'zh'
            ? 'Chinese'
            : 'the same language as the canvas items';

      const response = await callOpenRouter(context, {
        method: 'POST',
        headers: buildOpenRouterHeaders(apiKey),
        body: JSON.stringify({
          model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
          messages: [
            {
              role: 'system',
              content: `You organize whiteboard sticky notes and cards into thematic clusters. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: {"clusters":[{"title":"short theme name","color":"#fef08a|#bfdbfe|#bbf7d0|#fbcfe8|#ddd6fe|#fed7aa","itemIds":["item-id"]}],"summary":"2-3 sentence synthesis","actionItems":["concrete follow-up action"]}. Every input item id should appear in at most one cluster.`,
            },
            {
              role: 'user',
              content: JSON.stringify({ items }),
            },
          ],
          response_format: { type: 'json_object' },
          stream: false,
        }),
      });

      if (!response.ok) {
        const message = await response.text();
        logger.error(message);
        return context.json({ error: 'Canvas clustering failed' }, 502);
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const rawJson = JSON.parse(extractJsonObject(readMessageContent(data.choices?.[0]?.message?.content)));
      const normalized = normalizeClusterResponse(rawJson, items);

      if (!normalized) {
        return context.json({ error: 'Canvas clustering returned invalid content' }, 502);
      }

      return context.json(normalized);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to cluster canvas items' }, 500);
    }
  };
}

export function createAiSynthesizeArticleHandler(deps: CanvasAiDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const moderate = deps.moderate ?? moderatePrompt;
  const enforceUsage = deps.enforceUsage ?? enforceAiUsageLimit;
  const callOpenRouter = deps.callOpenRouter ?? fetchOpenRouter;
  const getApiKey = deps.getApiKey ?? (() => process.env.OPENROUTER_API_KEY);

  return async (context: Context) => {
    try {
      const apiKey = getApiKey();
      if (!apiKey) {
        return context.json({ error: 'OpenRouter API key is not configured' }, 400);
      }

      const body = (await context.req.json().catch(() => ({}))) as {
        boardName?: unknown;
        nodes?: unknown;
        edges?: unknown;
        instruction?: unknown;
        language?: unknown;
        workspaceId?: unknown;
        projectId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const permissionError = await enforceAiBoardPermission(context, auth.scope, body, resolveAccess);
      if (permissionError) return permissionError;

      const { nodes, edges } = parseSynthesisNodesAndEdges(body);
      if (nodes.length === 0) {
        return context.json({ error: 'At least one node is required' }, 400);
      }

      const boardName = typeof body.boardName === 'string' ? body.boardName.trim().slice(0, 120) : '';
      const instruction = typeof body.instruction === 'string' ? body.instruction.trim().slice(0, 1000) : '';

      const combinedText = [
        boardName,
        instruction,
        ...nodes.map((n) => n.title),
        ...edges.map((e) => e.label ?? ''),
      ]
        .filter(Boolean)
        .join('\n');

      if (!isSafeAiInput(combinedText)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      if ((await moderate(combinedText)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      const usageLimitResponse = await enforceUsage(context, auth.scope.dataOwnerId);
      if (usageLimitResponse) return usageLimitResponse;

      const language =
        body.language === 'en'
          ? 'English'
          : body.language === 'zh'
            ? 'Chinese'
            : 'the same language as the board nodes';

      const response = await callOpenRouter(context, {
        method: 'POST',
        headers: buildOpenRouterHeaders(apiKey),
        body: JSON.stringify({
          model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
          messages: [
            {
              role: 'system',
              content: `You synthesize structured whiteboard nodes and connections into a well-organized long-form Markdown article (PRD, design doc, or structured notes). Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: {"title":"clear document title","excerpt":"one sentence summary","markdown":"structured Markdown document using ## headings, bullet lists, and tables when helpful"}.`,
            },
            {
              role: 'user',
              content: JSON.stringify({
                boardName: boardName || undefined,
                instruction: instruction || undefined,
                nodes,
                edges,
              }),
            },
          ],
          response_format: { type: 'json_object' },
          stream: false,
        }),
      });

      if (!response.ok) {
        const message = await response.text();
        logger.error(message);
        return context.json({ error: 'Article synthesis failed' }, 502);
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const rawJson = JSON.parse(extractJsonObject(readMessageContent(data.choices?.[0]?.message?.content)));
      const synthesized = normalizeSynthesizedArticle(rawJson, boardName || 'Board Synthesis');

      if (!synthesized) {
        return context.json({ error: 'Article synthesis returned invalid content' }, 502);
      }

      return context.json(synthesized);
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to synthesize article from board' }, 500);
    }
  };
}

export function createAiSelectionToDiagramHandler(deps: CanvasAiDeps = {}) {
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess = deps.resolveAccess ?? defaultBoardAccessService.resolveBoardAccess;
  const moderate = deps.moderate ?? moderatePrompt;
  const enforceUsage = deps.enforceUsage ?? enforceAiUsageLimit;
  const callOpenRouter = deps.callOpenRouter ?? fetchOpenRouter;
  const getApiKey = deps.getApiKey ?? (() => process.env.OPENROUTER_API_KEY);

  return async (context: Context) => {
    try {
      const apiKey = getApiKey();
      if (!apiKey) {
        return context.json({ error: 'OpenRouter API key is not configured' }, 400);
      }

      const body = (await context.req.json().catch(() => ({}))) as {
        text?: unknown;
        diagramType?: unknown;
        language?: unknown;
        workspaceId?: unknown;
        boardId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };

      const auth = await authenticate(
        context.req.header('authorization'),
        typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const permissionError = await enforceAiBoardPermission(context, auth.scope, body, resolveAccess);
      if (permissionError) return permissionError;

      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) {
        return context.json({ error: 'Selected text is required' }, 400);
      }

      let diagramType: 'flowchart' | 'sequence' | 'mindmap' | undefined;
      if (body.diagramType !== undefined && body.diagramType !== null) {
        if (
          body.diagramType !== 'flowchart' &&
          body.diagramType !== 'sequence' &&
          body.diagramType !== 'mindmap'
        ) {
          return context.json({ error: 'diagramType must be flowchart, sequence, or mindmap' }, 400);
        }
        diagramType = body.diagramType;
      }

      if (!isSafeAiInput(text)) {
        return context.json({ error: 'security_threat' }, 400);
      }

      if ((await moderate(text)) !== 'allow') {
        return context.json({ error: 'prompt_rejected' }, 400);
      }

      const usageLimitResponse = await enforceUsage(context, auth.scope.dataOwnerId);
      if (usageLimitResponse) return usageLimitResponse;

      const language =
        body.language === 'en'
          ? 'English'
          : body.language === 'zh'
            ? 'Chinese'
            : 'the same language as the selected text';

      const response = await callOpenRouter(context, {
        method: 'POST',
        headers: buildOpenRouterHeaders(apiKey),
        body: JSON.stringify({
          model: process.env.OPENROUTER_TEXT_MODEL || 'google/gemini-2.5-flash',
          messages: [
            {
              role: 'system',
              content: buildSelectionToDiagramSystemPrompt(diagramType, language),
            },
            {
              role: 'user',
              content: text.slice(0, 8000),
            },
          ],
          response_format: { type: 'json_object' },
          stream: false,
        }),
      });

      if (!response.ok) {
        const message = await response.text();
        logger.error(message);
        return context.json({ error: 'Diagram generation failed' }, 502);
      }

      const data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
      const rawJson = JSON.parse(extractJsonObject(readMessageContent(data.choices?.[0]?.message?.content)));
      const generatedBoard = normalizeGeneratedDiagramContent(rawJson);

      if (!generatedBoard) {
        return context.json({ error: 'Diagram generation returned invalid content' }, 502);
      }

      return context.json({
        board: {
          name: generatedBoard.name,
          diagram: {
            type: generatedBoard.type,
            nodes: generatedBoard.nodes,
            edges: generatedBoard.edges,
            participants: generatedBoard.participants,
            messages: generatedBoard.messages,
            root: generatedBoard.root,
          },
        },
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to generate diagram from selection' }, 500);
    }
  };
}
