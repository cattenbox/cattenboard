import { randomUUID } from 'node:crypto';
import { AbortTaskRunError, metadata, wait } from '@trigger.dev/sdk';
import { resolveAssetType } from '../../server/assetTypes';
import { articleContentToHtml, textToArticleContent } from '../../server/lib/articleContent';
import {
  normalizeGeneratedDiagramContent,
  type GeneratedDiagramContent,
} from '../../server/lib/diagram';
import { buildDiagramShapesForBoard } from '../../server/lib/mermaidBoard';
import { extractJsonObject } from '../../server/lib/neonAiGateway';
import {
  DEFAULT_MAX_DRAFT_REVISIONS,
  isAiJobCommittedMode,
  isTerminalAiJobStatus,
  type AiJobCommittedMode,
  type AiJobMetadataProgress,
  type AiJobStepCode,
  type AiJobTaskType,
  type ArticleGenerateDocumentJobPayload,
  type ArticleSelectionToDiagramJobPayload,
  type AssetGenerateImageJobPayload,
  type BoardAiClusterJobPayload,
  type BoardAiGenerateJobPayload,
  type BoardAiSynthesizeArticleJobPayload,
  type DraftWaitpointDecision,
  type InternalJobCommitRequest,
  type InternalJobCommitResponse,
  type InternalJobContextResponse,
  type InternalJobFailRequest,
  type InternalJobFailResponse,
} from '../../shared/aiJobs';
import type { BoardLayoutCheckReport } from '../../shared/boardLayout';
import type { ArticleDraftDiffEntry } from '../../shared/collaboration';
import { aiImageQueue, llmFreeQueue, llmPremiumQueue } from '../queues';
import { aiTextStream, updateRunProgress } from '../streams';
import {
  llmCompleteSubtask,
  llmGenerateImageSubtask,
  type LlmResponseValidationMode,
} from '../tasks/llmSubtasks';
import { commitJobResult, fetchJobContext, reportJobFailure } from './internalApi';
import { autoFixBoardLayout } from './layoutAutoFix';
import {
  normalizeImageUrlToDataUrl,
  AiGatewayRetryableError,
  type AiGatewayChatResult,
  type AiGatewayImageResult,
  type AiGatewayMessage,
} from './aiGatewayClient';

export const DEFAULT_AGENT_INSTRUCTION =
  'You are a helpful assistant that designs and structures content.';

export const CLUSTER_COLOR_PALETTE = [
  '#fef08a',
  '#bfdbfe',
  '#bbf7d0',
  '#fbcfe8',
  '#ddd6fe',
  '#fed7aa',
] as const;

const MINDMAP_SCHEMA_SPEC =
  '{"name":"short title","type":"mindmap","root":{"id":"root","title":"central topic","description":"optional short summary","children":[{"id":"branch-1","title":"branch title","description":"optional detail","children":[{"id":"leaf-1","title":"sub-point"}]}]}}';

const SEQUENCE_SCHEMA_SPEC =
  '{"name":"short title","type":"sequence","participants":[{"id":"stable-id","name":"participant name","description":"optional short role","kind":"client|gateway|service|database|cache|queue|external"}],"messages":[{"from":"participant id","to":"participant id","label":"short message/action","type":"request|response|async"}]}';

const FLOWCHART_SCHEMA_SPEC =
  '{"name":"short diagram title","type":"flowchart","nodes":[{"id":"stable-id","title":"short node label","description":"short text inside the box","kind":"client|gateway|service|database|cache|queue|external|risk","group":"optional layer/group"}],"edges":[{"from":"source node id","to":"target node id","label":"short flow label"}]}';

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

export type WaitpointDecisionResult =
  | { ok: true; output: DraftWaitpointDecision }
  | { ok: false; timedOut?: boolean; canceled?: boolean; error?: Error };

export type WaitpointHandle = {
  tokenId: string;
  waitForDecision: () => Promise<WaitpointDecisionResult>;
  completeIfUnused?: () => Promise<void>;
};

export type WorkflowLlmChatParams = {
  jobId: string;
  round: number;
  idempotencyKey: string;
  messages: AiGatewayMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: { type: 'json_object' } | Record<string, unknown>;
  responseValidation?: LlmResponseValidationMode;
  timeoutMs?: number;
  streamPreview?: boolean;
  isPremium?: boolean;
};

export type WorkflowLlmImageParams = {
  jobId: string;
  idempotencyKey: string;
  prompt: string;
  size?: string;
  model?: string;
  timeoutMs?: number;
  isPremium?: boolean;
};

export type DirectDeltaShapePatch = {
  id: string;
  x: number;
  y: number;
  frameId: string | null;
};

export type CanvasDirectDelta = {
  addedShapes: Record<string, unknown>[];
  updatedShapePatches: DirectDeltaShapePatch[];
};

export type WorkflowRuntime = {
  fetchJobContext: (jobId: string) => Promise<InternalJobContextResponse>;
  commitJobResult: (
    jobId: string,
    body: InternalJobCommitRequest,
  ) => Promise<InternalJobCommitResponse>;
  reportJobFailure?: (
    jobId: string,
    body: InternalJobFailRequest,
  ) => Promise<InternalJobFailResponse>;
  callLlmComplete: (params: WorkflowLlmChatParams) => Promise<AiGatewayChatResult>;
  callLlmGenerateImage: (params: WorkflowLlmImageParams) => Promise<AiGatewayImageResult>;
  updateProgress?: (
    progress: AiJobMetadataProgress,
    options?: { flush?: boolean },
  ) => Promise<void>;
  appendPreviewText?: (text: string) => Promise<void>;
  createWaitpointToken: (options: {
    idempotencyKey: string;
    timeout?: string;
    tags?: string[];
  }) => Promise<WaitpointHandle>;
  uploadPresignedAsset?: (params: {
    uploadUrl: string;
    contentType: string;
    body: Uint8Array;
  }) => Promise<void>;
  fetchRemoteImage?: typeof fetch;
  isPremium?: boolean;
  isCanceled?: () => boolean;
  now?: () => Date;
};

export type WorkflowExecutionResult = {
  jobId: string;
  taskType: AiJobTaskType;
  status: 'completed' | 'canceled';
  committedMode: AiJobCommittedMode;
  draftId?: string | null;
  roundsExecuted: number;
  reviewOutcome?: 'merged' | 'discarded' | 'waitpoint_expired' | 'revision_limit_reached' | null;
  layoutIssueCount?: number;
  resultRef?: Record<string, unknown> | null;
};

// ── Shared Pure Normalization & Prompt Builders (aligned verbatim with server routes) ──

export function resolveLanguageLabel(language: string | undefined, fallback: string): string {
  if (language === 'en') return 'English';
  if (language === 'zh') return 'Chinese';
  return fallback;
}

export function makeExcerpt(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 180);
}

export function normalizeSafeId(raw: string, fallbackPrefix: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || `${fallbackPrefix}-${Date.now()}`;
}

export function buildBoardGenerationSystemPrompt(
  agentInstruction: string,
  language: string,
): string {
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

export function buildClusterSystemPrompt(language: string): string {
  return `You organize whiteboard sticky notes and cards into thematic clusters. Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: {"clusters":[{"title":"short theme name","color":"#fef08a|#bfdbfe|#bbf7d0|#fbcfe8|#ddd6fe|#fed7aa","itemIds":["item-id"]}],"summary":"2-3 sentence synthesis","actionItems":["concrete follow-up action"]}. Every input item id should appear in at most one cluster.`;
}

export function buildSynthesizeArticleSystemPrompt(language: string): string {
  return `You synthesize structured whiteboard nodes and connections into a well-organized long-form Markdown article (PRD, design doc, or structured notes). Use ${language}. Return only valid JSON, no markdown fences, no commentary. Exact schema: {"title":"clear document title","excerpt":"one sentence summary","markdown":"structured Markdown document using ## headings, bullet lists, and tables when helpful"}.`;
}

export function buildGenerateDocumentSystemPrompt(
  agentInstruction: string,
  language: string,
): string {
  return `${agentInstruction} Use ${language}. Return only valid JSON, no markdown fences, no commentary. Schema: {"title":"short title","excerpt":"one sentence summary","content":"Markdown article content"}.`;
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

export function normalizeClusterResponse(
  raw: unknown,
  validItems: ClusterInputItem[],
): ClusterResult | undefined {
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
      typeof candidate.color === 'string' &&
      /^#[0-9a-fA-F]{3,8}$|^[a-zA-Z]+$/.test(candidate.color.trim())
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
  const candidate = raw as {
    title?: unknown;
    markdown?: unknown;
    content?: unknown;
    excerpt?: unknown;
  };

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

// ── Pure Shape Placement & Draft Builders ──

function computeShapesBoundingBox(shapes: readonly Record<string, unknown>[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of shapes) {
    const x = typeof shape.x === 'number' && Number.isFinite(shape.x) ? shape.x : null;
    const y = typeof shape.y === 'number' && Number.isFinite(shape.y) ? shape.y : null;
    if (x !== null && y !== null) {
      const w = typeof shape.width === 'number' && Number.isFinite(shape.width) ? shape.width : 160;
      const h =
        typeof shape.height === 'number' && Number.isFinite(shape.height) ? shape.height : 80;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    } else if (Array.isArray(shape.points)) {
      const pts = shape.points as unknown[];
      for (let i = 0; i + 1 < pts.length; i += 2) {
        const px = pts[i];
        const py = pts[i + 1];
        if (typeof px === 'number' && typeof py === 'number') {
          minX = Math.min(minX, px);
          minY = Math.min(minY, py);
          maxX = Math.max(maxX, px);
          maxY = Math.max(maxY, py);
        }
      }
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

function offsetShapesForPlacement(
  shapes: readonly Record<string, unknown>[],
  dx: number,
  dy: number,
  existingIds: Set<string>,
): Record<string, unknown>[] {
  const idMap = new Map<string, string>();
  for (const shape of shapes) {
    const origId =
      typeof shape.id === 'string' && shape.id ? shape.id : `ai-${randomUUID().slice(0, 8)}`;
    let nextId = origId;
    while (existingIds.has(nextId)) {
      nextId = `${origId}-${randomUUID().slice(0, 6)}`;
    }
    existingIds.add(nextId);
    idMap.set(origId, nextId);
  }

  return shapes.map((shape) => {
    const origId = typeof shape.id === 'string' ? shape.id : '';
    const next: Record<string, unknown> = {
      ...shape,
      id: idMap.get(origId) ?? `ai-${randomUUID().slice(0, 8)}`,
    };
    if (typeof next.x === 'number') next.x = next.x + dx;
    if (typeof next.y === 'number') next.y = next.y + dy;
    if (Array.isArray(next.points)) {
      next.points = (next.points as number[]).map((v, idx) => (idx % 2 === 0 ? v + dx : v + dy));
    }
    if (typeof next.startBindingId === 'string' && idMap.has(next.startBindingId)) {
      next.startBindingId = idMap.get(next.startBindingId);
    }
    if (typeof next.endBindingId === 'string' && idMap.has(next.endBindingId)) {
      next.endBindingId = idMap.get(next.endBindingId);
    }
    if (typeof next.frameId === 'string' && idMap.has(next.frameId)) {
      next.frameId = idMap.get(next.frameId);
    }
    return next;
  });
}

export function placeShapesAlongsideBase(
  baseShapes: readonly Record<string, unknown>[],
  generatedShapes: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  if (baseShapes.length === 0) {
    return generatedShapes.map((shape) => ({ ...shape }));
  }
  const existingBox = computeShapesBoundingBox(baseShapes);
  const generatedBox = computeShapesBoundingBox(generatedShapes);
  let dx = 0;
  let dy = 0;
  if (existingBox && generatedBox) {
    dx = existingBox.maxX + 120 - generatedBox.minX;
    dy = existingBox.minY - generatedBox.minY;
  }
  const existingIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  const placed = offsetShapesForPlacement(generatedShapes, dx, dy, existingIds);
  return [...baseShapes, ...placed];
}

export function buildClusterDraftShapes(
  baseShapes: readonly Record<string, unknown>[],
  clusterResult: ClusterResult,
  sourceItems: readonly ClusterInputItem[] = [],
): Record<string, unknown>[] {
  const existingIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  const shapeById = new Map<string, Record<string, unknown>>();
  for (const s of baseShapes) {
    if (typeof s.id === 'string' && s.id) {
      shapeById.set(s.id, { ...s });
    }
  }
  const itemById = new Map(sourceItems.map((item) => [item.id, item]));

  const existingBox = computeShapesBoundingBox(baseShapes);
  const originX = existingBox ? existingBox.minX : 0;
  const originY = existingBox ? existingBox.maxY + 120 : 0;
  const FRAME_PADDING = 28;
  const FRAME_HEADER_H = 44;
  const CARD_GAP = 20;
  const FRAME_GAP = 48;

  const newFrames: Record<string, unknown>[] = [];
  let cursorX = originX;

  clusterResult.clusters.forEach((group, groupIdx) => {
    const members: Record<string, unknown>[] = [];
    for (const id of group.itemIds) {
      const existing = shapeById.get(id);
      if (existing) {
        members.push(existing);
      } else {
        const fallbackItem = itemById.get(id);
        if (fallbackItem) {
          const synthetic: Record<string, unknown> = {
            id: fallbackItem.id,
            type: fallbackItem.type === 'rectangle' ? 'rectangle' : 'sticky',
            x: cursorX,
            y: originY,
            width: 200,
            height: 140,
            text: fallbackItem.text,
            fill: group.color,
          };
          shapeById.set(id, synthetic);
          members.push(synthetic);
        }
      }
    }
    if (members.length === 0) return;

    let frameId = `ai-cluster-frame-${groupIdx + 1}`;
    while (existingIds.has(frameId)) {
      frameId = `ai-cluster-frame-${groupIdx + 1}-${randomUUID().slice(0, 6)}`;
    }
    existingIds.add(frameId);

    const cols = Math.min(2, members.length);
    const cellW = 220;
    const cellH = 160;
    const rows = Math.ceil(members.length / cols);
    const frameW = FRAME_PADDING * 2 + cols * cellW + (cols - 1) * CARD_GAP;
    const frameH =
      FRAME_HEADER_H + FRAME_PADDING + rows * cellH + (rows - 1) * CARD_GAP + FRAME_PADDING;

    newFrames.push({
      id: frameId,
      type: 'frame',
      x: cursorX,
      y: originY,
      width: frameW,
      height: frameH,
      title: group.title,
      fill: group.color,
      stroke: '#94a3b8',
      opacity: 0.35,
    });

    members.forEach((member, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      shapeById.set(member.id as string, {
        ...member,
        x: cursorX + FRAME_PADDING + col * (cellW + CARD_GAP),
        y: originY + FRAME_HEADER_H + row * (cellH + CARD_GAP),
        frameId,
      });
    });

    cursorX += frameW + FRAME_GAP;
  });

  return [...newFrames, ...Array.from(shapeById.values())];
}

export function buildSynthesizedArticleDraftShapes(
  baseShapes: readonly Record<string, unknown>[],
  synthesized: SynthesizedArticleResult,
  stableArticleId?: string,
): {
  articleId: string;
  draftShapes: Record<string, unknown>[];
  articleDiffs: ArticleDraftDiffEntry[];
} {
  const articleId =
    stableArticleId || normalizeSafeId(`article-${randomUUID().slice(0, 8)}`, 'article');
  const existingIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  let cardId = `article-card-${articleId}`;
  while (existingIds.has(cardId)) {
    cardId = `article-card-${randomUUID().slice(0, 8)}`;
  }

  const existingBox = computeShapesBoundingBox(baseShapes);
  const cardX = existingBox ? existingBox.maxX + 80 : 0;
  const cardY = existingBox ? existingBox.minY : 0;

  const articleCard: Record<string, unknown> = {
    id: cardId,
    type: 'article',
    x: cardX,
    y: cardY,
    width: 300,
    height: 170,
    articleId,
    title: synthesized.title,
    excerpt: synthesized.excerpt,
  };

  return {
    articleId,
    draftShapes: [...baseShapes, articleCard],
    articleDiffs: [
      {
        articleId,
        title: synthesized.title,
        baseMarkdown: '',
        draftMarkdown: synthesized.markdown,
        draftContentJson: synthesized.content,
      },
    ],
  };
}

// ── Progress, Preview & Error Helpers ──

async function emitProgress(
  runtime: WorkflowRuntime,
  params: {
    jobId: string;
    taskType: AiJobTaskType;
    status: AiJobMetadataProgress['status'];
    step: number;
    totalSteps: number;
    stepCode: AiJobStepCode;
    stepMessage?: string;
    revisionRound: number;
    maxRevisions: number;
    layoutIssueCount?: number;
    draftId?: string;
    committedMode?: AiJobCommittedMode;
    flush?: boolean;
  },
): Promise<void> {
  if (!runtime.updateProgress) return;
  const now = runtime.now ? runtime.now() : new Date();
  await runtime.updateProgress(
    {
      jobId: params.jobId,
      taskType: params.taskType,
      status: params.status,
      step: params.step,
      totalSteps: params.totalSteps,
      stepCode: params.stepCode,
      ...(params.stepMessage ? { stepMessage: params.stepMessage } : {}),
      revisionRound: params.revisionRound,
      maxRevisions: params.maxRevisions,
      ...(params.layoutIssueCount !== undefined
        ? { layoutIssueCount: params.layoutIssueCount }
        : {}),
      ...(params.draftId ? { draftId: params.draftId } : {}),
      ...(params.committedMode ? { committedMode: params.committedMode } : {}),
      updatedAt: now.toISOString(),
    },
    { flush: params.flush ?? true },
  );
}

async function emitPreview(runtime: WorkflowRuntime, text: string): Promise<void> {
  if (!runtime.appendPreviewText || !text) return;
  try {
    await runtime.appendPreviewText(text);
  } catch {
    // Preview streaming is best-effort
  }
}

function parseJsonFromLlm(content: string, contextLabel: string): unknown {
  const extracted = extractJsonObject(content);
  try {
    return JSON.parse(extracted);
  } catch (err) {
    throw new Error(
      `${contextLabel} returned invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

function resolveMaxRevisions(
  payloadMax: number | undefined,
  contextMax: number | undefined,
): number {
  const candidate = payloadMax ?? contextMax ?? DEFAULT_MAX_DRAFT_REVISIONS;
  if (!Number.isFinite(candidate) || candidate < 0) return DEFAULT_MAX_DRAFT_REVISIONS;
  return Math.min(5, Math.floor(candidate));
}

function summarizeLlmArtifact(content: string): string {
  return content.length > 32_000 ? content.slice(0, 32_000) : content;
}

type ExtendedJobContext = InternalJobContextResponse & {
  job?: {
    resultRef?: Record<string, unknown> | null;
    revisionCount?: number;
    draftId?: string | null;
    stepArtifacts?: Record<string, unknown> | null;
    queueName?: string | null;
    isPremium?: boolean;
  };
  draftSnapshot?: Record<string, unknown> | null;
  isPremium?: boolean;
  queueName?: string | null;
};

export function resolveTriggerRunIsPremium(
  payload: unknown,
  ctx?: { queue?: { name?: string }; run?: { priority?: number } },
): boolean {
  if (payload && typeof payload === 'object') {
    const candidate = (payload as { isPremium?: unknown }).isPremium;
    if (typeof candidate === 'boolean') return candidate;
  }
  if (ctx?.queue?.name === 'ai-premium') return true;
  if (typeof ctx?.run?.priority === 'number' && ctx.run.priority > 0) return true;
  return false;
}

function resolveJobIsPremium(
  payload: unknown,
  context: InternalJobContextResponse,
  runtime: WorkflowRuntime,
): boolean {
  if (payload && typeof payload === 'object') {
    const fromPayload = (payload as { isPremium?: unknown }).isPremium;
    if (typeof fromPayload === 'boolean') return fromPayload;
  }
  const ext = context as ExtendedJobContext;
  if (typeof ext.isPremium === 'boolean') return ext.isPremium;
  if (typeof ext.job?.isPremium === 'boolean') return ext.job.isPremium;
  if (typeof context.stepArtifacts?.isPremium === 'boolean') {
    return context.stepArtifacts.isPremium;
  }
  if (typeof ext.queueName === 'string') return ext.queueName === 'ai-premium';
  if (typeof ext.job?.queueName === 'string') return ext.job.queueName === 'ai-premium';
  if (typeof runtime.isPremium === 'boolean') return runtime.isPremium;
  return false;
}

function throwIfCanceled(runtime: WorkflowRuntime) {
  if (runtime.isCanceled?.()) throw new AbortTaskRunError('AI job canceled');
}

function reviewWaitpoint(runtime: WorkflowRuntime, jobId: string, round: number) {
  return runtime.createWaitpointToken({
    idempotencyKey: `review:${jobId}:r${round}`,
    timeout: '7d',
    tags: [`job:${jobId}`, `round:${round}`],
  });
}

// A retry may start after the previous attempt committed but lost the HTTP response.
async function startWorkflow(
  runtime: WorkflowRuntime,
  jobId: string,
  taskType: AiJobTaskType,
  totalSteps: number,
  requestedMaxRevisions?: number,
): Promise<{ context: InternalJobContextResponse; result?: WorkflowExecutionResult }> {
  throwIfCanceled(runtime);
  const context: ExtendedJobContext = await runtime.fetchJobContext(jobId);
  const maxRevisions = resolveMaxRevisions(requestedMaxRevisions, context.maxRevisions);
  if (isTerminalAiJobStatus(context.status)) {
    const resultRef = context.job?.resultRef;
    const committedMode = resultRef?.committedMode;
    if (context.status !== 'completed' || !isAiJobCommittedMode(committedMode)) {
      throw new AbortTaskRunError(`AI job already ended with status ${context.status}`);
    }
    const outcome = resultRef?.reviewOutcome;
    return {
      context,
      result: {
        jobId, taskType, committedMode, status: 'completed',
        draftId: context.draftId, roundsExecuted: context.revisionCount + 1, resultRef,
        ...(outcome === 'merged' || outcome === 'discarded' || outcome === 'waitpoint_expired'
          ? { reviewOutcome: outcome } : {}),
      },
    };
  }
  throwIfCanceled(runtime);
  if (context.status === 'waiting_review') {
    // The draft is durable. Rejoin the original waitpoint before doing any further model work.
    const round = context.revisionCount;
    const decision = await handleCommittedRoundAndWaitpoint({
      runtime, jobId, taskType, round, maxRevisions, totalSteps,
      waitpoint: await reviewWaitpoint(runtime, jobId, round),
      commitRes: {
        ok: true, status: 'waiting_review', committedMode: 'draft',
        draftId: context.draftId, resultRef: context.job?.resultRef,
      },
    });
    if (!decision.continueLoop) return { context, result: decision.result };
    throwIfCanceled(runtime);
    const revisionCount = round + 1;
    const stepArtifacts = {
      ...(context.job?.stepArtifacts ?? context.stepArtifacts),
      [`reviewNote_r${revisionCount}`]: decision.reviewNote,
    };
    const revised: ExtendedJobContext = {
      ...context, status: 'running', revisionCount, stepArtifacts,
      job: { ...context.job, revisionCount, stepArtifacts },
    };
    return { context: revised };
  }
  await emitProgress(runtime, {
    jobId, taskType, status: 'running', step: 1, totalSteps, stepCode: 'loading_context',
    revisionRound: context.revisionCount, maxRevisions,
  });
  return { context };
}

function resolveResumeState(
  context: InternalJobContextResponse,
  maxRevisions: number,
): {
  currentDraftId: string | null;
  startRound: number;
  persistedStepArtifacts: Record<string, unknown> | null;
  restoredReviewNote: string | null;
} {
  const ext = context as ExtendedJobContext;
  const currentDraftId = ext.job?.draftId ?? context.draftId ?? null;
  const rawRevisionCount = ext.job?.revisionCount ?? context.revisionCount ?? 0;
  const startRound =
    currentDraftId && Number.isFinite(rawRevisionCount) && rawRevisionCount > 0
      ? Math.min(maxRevisions, Math.max(0, Math.floor(rawRevisionCount)))
      : 0;
  const persistedStepArtifacts = ext.job?.stepArtifacts ?? context.stepArtifacts ?? null;

  let restoredReviewNote: string | null = null;
  if (startRound > 0 && persistedStepArtifacts && typeof persistedStepArtifacts === 'object') {
    const perRoundNote = persistedStepArtifacts[`reviewNote_r${startRound}`];
    const lastNote = persistedStepArtifacts.lastReviewNote;
    if (typeof perRoundNote === 'string' && perRoundNote.trim()) {
      restoredReviewNote = perRoundNote.trim();
    } else if (typeof lastNote === 'string' && lastNote.trim()) {
      restoredReviewNote = lastNote.trim();
    }
  }

  return { currentDraftId, startRound, persistedStepArtifacts, restoredReviewNote };
}

function buildAddedShapesDirectDelta(
  baseShapes: readonly Record<string, unknown>[],
  finalShapes: readonly Record<string, unknown>[],
): CanvasDirectDelta {
  const baseIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  const addedShapes = finalShapes.filter(
    (shape) => !(typeof shape.id === 'string' && baseIds.has(shape.id)),
  );
  return {
    addedShapes,
    updatedShapePatches: [],
  };
}

function buildClusterDirectDelta(
  baseShapes: readonly Record<string, unknown>[],
  finalShapes: readonly Record<string, unknown>[],
  clusterResult: ClusterResult,
): CanvasDirectDelta {
  const baseIds = new Set(
    baseShapes.map((s) => (typeof s.id === 'string' ? s.id : '')).filter(Boolean),
  );
  const clusteredExistingIds = new Set<string>();
  for (const group of clusterResult.clusters) {
    for (const id of group.itemIds) {
      if (baseIds.has(id)) {
        clusteredExistingIds.add(id);
      }
    }
  }

  const addedShapes: Record<string, unknown>[] = [];
  const updatedShapePatches: DirectDeltaShapePatch[] = [];

  for (const shape of finalShapes) {
    const id = typeof shape.id === 'string' ? shape.id : '';
    if (!id || !baseIds.has(id)) {
      addedShapes.push(shape);
      continue;
    }
    if (
      clusteredExistingIds.has(id) &&
      typeof shape.x === 'number' &&
      Number.isFinite(shape.x) &&
      typeof shape.y === 'number' &&
      Number.isFinite(shape.y)
    ) {
      updatedShapePatches.push({
        id,
        x: shape.x,
        y: shape.y,
        frameId: typeof shape.frameId === 'string' ? shape.frameId : null,
      });
    }
  }

  return { addedShapes, updatedShapePatches };
}

export function classifyTaskError(error: unknown): {
  errorCode: string;
  errorMessage: string;
} {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : JSON.stringify(error) || 'Unknown task error';
  const errorMessage = rawMessage.slice(0, 500);

  if (error instanceof AiGatewayRetryableError) {
    return {
      errorCode: error.status === 429 ? 'ai_gateway_rate_limited' : 'ai_gateway_upstream_error',
      errorMessage,
    };
  }
  if (error instanceof AbortTaskRunError) {
    return {
      errorCode: 'non_retryable_error',
      errorMessage,
    };
  }
  return {
    errorCode: 'task_execution_failed',
    errorMessage,
  };
}

export async function handleTriggerTaskFailure(
  jobId: string,
  error: unknown,
  reportFailure: (
    jobId: string,
    body: InternalJobFailRequest,
  ) => Promise<InternalJobFailResponse> = reportJobFailure,
): Promise<void> {
  if (!jobId) return;
  const { errorCode, errorMessage } = classifyTaskError(error);
  try {
    await reportFailure(jobId, {
      errorCode,
      errorMessage,
      targetStatus: 'refunded',
      stepCode: 'failed',
    });
  } catch {
    // Best-effort refund callback; server self-healing polling also handles missed callbacks.
  }
}

// ── Shared Draft Waitpoint Loop Helper (`AC-DW-05`) ──

type DraftRoundLoopOutcome =
  | { continueLoop: true; reviewNote: string; draftId: string | null }
  | { continueLoop: false; result: WorkflowExecutionResult };

async function handleCommittedRoundAndWaitpoint(params: {
  runtime: WorkflowRuntime;
  jobId: string;
  taskType: AiJobTaskType;
  round: number;
  maxRevisions: number;
  totalSteps: number;
  commitRes: InternalJobCommitResponse;
  waitpoint: WaitpointHandle | null;
  layoutIssueCount?: number;
}): Promise<DraftRoundLoopOutcome> {
  const {
    runtime,
    jobId,
    taskType,
    round,
    maxRevisions,
    totalSteps,
    commitRes,
    waitpoint,
    layoutIssueCount,
  } = params;

  const draftId = commitRes.draftId ?? null;

  if (commitRes.committedMode !== 'draft' || !waitpoint || commitRes.status === 'completed') {
    if (waitpoint?.completeIfUnused) {
      await waitpoint.completeIfUnused().catch(() => {});
    }
    await emitProgress(runtime, {
      jobId,
      taskType,
      status: 'completed',
      step: totalSteps,
      totalSteps,
      stepCode: 'completed',
      revisionRound: round,
      maxRevisions,
      layoutIssueCount,
      draftId: draftId ?? undefined,
      committedMode: commitRes.committedMode,
    });
    return {
      continueLoop: false,
      result: {
        jobId,
        taskType,
        status: 'completed',
        committedMode: commitRes.committedMode,
        draftId,
        roundsExecuted: round + 1,
        layoutIssueCount,
        resultRef: commitRes.resultRef ?? null,
      },
    };
  }

  // Entered Draft review mode: park at $0 Waitpoint until human merges, discards, revises, or 7d expires.
  await emitProgress(runtime, {
    jobId,
    taskType,
    status: 'waiting_review',
    step: totalSteps,
    totalSteps,
    stepCode: 'waiting_review',
    revisionRound: round,
    maxRevisions,
    layoutIssueCount,
    draftId: draftId ?? undefined,
    committedMode: 'draft',
  });

  const decisionResult = await waitpoint.waitForDecision();

  if (!decisionResult.ok) {
    if (decisionResult.canceled || runtime.isCanceled?.()) {
      await emitProgress(runtime, {
        jobId,
        taskType,
        status: 'canceled',
        step: totalSteps,
        totalSteps,
        stepCode: 'canceled',
        revisionRound: round,
        maxRevisions,
        draftId: draftId ?? undefined,
        committedMode: 'draft',
      });
      return {
        continueLoop: false,
        result: {
          jobId,
          taskType,
          status: 'canceled',
          committedMode: 'draft',
          draftId,
          roundsExecuted: round + 1,
          layoutIssueCount,
          resultRef: commitRes.resultRef ?? null,
        },
      };
    }

    // 7-day waitpoint timeout: notify API to mark job completed with reviewOutcome = 'waitpoint_expired'
    try {
      await runtime.commitJobResult(jobId, {
        commitKey: `outcome:${jobId}:r${round}:expired`,
        round,
        kind: taskType,
        payload: {},
        draftId,
        reviewOutcome: 'waitpoint_expired',
      });
    } catch {
      // Non-fatal if server already finalized this job
    }

    await emitProgress(runtime, {
      jobId,
      taskType,
      status: 'completed',
      step: totalSteps,
      totalSteps,
      stepCode: 'completed',
      revisionRound: round,
      maxRevisions,
      draftId: draftId ?? undefined,
      committedMode: 'draft',
    });

    return {
      continueLoop: false,
      result: {
        jobId,
        taskType,
        status: 'completed',
        committedMode: 'draft',
        draftId,
        roundsExecuted: round + 1,
        reviewOutcome: 'waitpoint_expired',
        layoutIssueCount,
        resultRef: commitRes.resultRef ?? null,
      },
    };
  }

  const decision = decisionResult.output;
  if (decision.action === 'revise') {
    if (round < maxRevisions) {
      await emitProgress(runtime, {
        jobId,
        taskType,
        status: 'running',
        step: 1,
        totalSteps,
        stepCode: 'revising',
        stepMessage: decision.reviewNote.slice(0, 140),
        revisionRound: round + 1,
        maxRevisions,
        draftId: draftId ?? undefined,
        committedMode: 'draft',
      });
      return {
        continueLoop: true,
        reviewNote: decision.reviewNote,
        draftId,
      };
    }

    await emitProgress(runtime, {
      jobId,
      taskType,
      status: 'completed',
      step: totalSteps,
      totalSteps,
      stepCode: 'completed',
      revisionRound: round,
      maxRevisions,
      draftId: draftId ?? undefined,
      committedMode: 'draft',
    });
    return {
      continueLoop: false,
      result: {
        jobId,
        taskType,
        status: 'completed',
        committedMode: 'draft',
        draftId,
        roundsExecuted: round + 1,
        reviewOutcome: 'revision_limit_reached',
        layoutIssueCount,
        resultRef: commitRes.resultRef ?? null,
      },
    };
  }

  // 'merged' or 'discarded'
  await emitProgress(runtime, {
    jobId,
    taskType,
    status: 'completed',
    step: totalSteps,
    totalSteps,
    stepCode: 'completed',
    revisionRound: round,
    maxRevisions,
    draftId: draftId ?? undefined,
    committedMode: 'draft',
  });

  return {
    continueLoop: false,
    result: {
      jobId,
      taskType,
      status: 'completed',
      committedMode: 'draft',
      draftId,
      roundsExecuted: round + 1,
      reviewOutcome: decision.action,
      layoutIssueCount,
      resultRef: commitRes.resultRef ?? null,
    },
  };
}

// ── 1. board-ai-generate ──

export async function executeBoardAiGenerateWorkflow(
  payload: BoardAiGenerateJobPayload,
  runtime: WorkflowRuntime,
): Promise<WorkflowExecutionResult> {
  const prompt = payload.prompt?.trim() ?? '';
  if (!prompt) {
    throw new AbortTaskRunError('Prompt is required');
  }

  const totalSteps = 3;

  const { context, result } = await startWorkflow(
    runtime, payload.jobId, 'board-ai-generate', totalSteps, payload.maxRevisions,
  );
  if (result) return result;
  const maxRevisions = resolveMaxRevisions(payload.maxRevisions, context.maxRevisions);
  const isPremium = resolveJobIsPremium(payload, context, runtime);
  const baseShapes = Array.isArray(context.baseShapes) ? context.baseShapes : [];
  const hasTargetBoard = Boolean((payload.boardId ?? context.boardId)?.trim());
  const agentInstruction = context.agentPrompt?.trim() || DEFAULT_AGENT_INSTRUCTION;
  const language = resolveLanguageLabel(
    payload.language,
    'the same language as the user request',
  );
  const systemPrompt = buildBoardGenerationSystemPrompt(agentInstruction, language);

  const resume = resolveResumeState(context, maxRevisions);
  let currentDraftId: string | null = resume.currentDraftId;
  let previousDiagram: GeneratedDiagramContent | null = null;
  let previousLayoutReport: BoardLayoutCheckReport | null = null;
  let reviewNote: string | null = resume.restoredReviewNote;

  if (resume.startRound > 0 && resume.persistedStepArtifacts) {
    const prevRaw = resume.persistedStepArtifacts[`llmOutput_r${resume.startRound - 1}`];
    if (typeof prevRaw === 'string' && prevRaw.trim()) {
      try {
        previousDiagram =
          normalizeGeneratedDiagramContent(parseJsonFromLlm(prevRaw, 'Previous board')) ?? null;
      } catch {
        // Ignore unparseable previous artifact on resume
      }
    }
  }

  for (let round = resume.startRound; round <= maxRevisions; round += 1) {
    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'board-ai-generate',
      status: 'running',
      step: 2,
      totalSteps,
      stepCode: 'generating_llm',
      revisionRound: round,
      maxRevisions,
      draftId: currentDraftId ?? undefined,
    });

    const userContent =
      round === 0 || !reviewNote
        ? prompt
        : JSON.stringify({
            originalRequest: prompt,
            previousDiagram,
            previousLayoutIssues: previousLayoutReport?.issueCount ?? 0,
            reviewerFeedback: reviewNote,
            instruction:
              'Revise the previous diagram to incorporate the reviewer feedback while preserving valid JSON matching the exact schema.',
          });

    const llmResult = await runtime.callLlmComplete({
      jobId: payload.jobId,
      round,
      idempotencyKey: `llm:${payload.jobId}:r${round}`,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      responseFormat: { type: 'json_object' },
      responseValidation: 'diagram_json',
      streamPreview: true,
      isPremium,
    });

    const parsed = parseJsonFromLlm(llmResult.content, 'Board generation');
    const generatedBoard = normalizeGeneratedDiagramContent(parsed);
    if (!generatedBoard) {
      throw new Error('Board generation returned invalid diagram content');
    }

    await emitPreview(
      runtime,
      round === 0
        ? `Generated ${generatedBoard.type ?? 'flowchart'} "${generatedBoard.name}"\n`
        : `Revised ${generatedBoard.type ?? 'flowchart'} "${generatedBoard.name}" (round ${round})\n`,
    );

    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'board-ai-generate',
      status: 'running',
      step: 3,
      totalSteps,
      stepCode: 'checking_layout',
      revisionRound: round,
      maxRevisions,
      draftId: currentDraftId ?? undefined,
    });

    const rawDiagramShapes = buildDiagramShapesForBoard(generatedBoard);
    const diagramAutoFix = autoFixBoardLayout(rawDiagramShapes);
    const mergedShapes = hasTargetBoard
      ? placeShapesAlongsideBase(baseShapes, diagramAutoFix.shapes)
      : diagramAutoFix.shapes;
    const finalAutoFix = hasTargetBoard
      ? autoFixBoardLayout(mergedShapes)
      : diagramAutoFix;

    previousDiagram = generatedBoard;
    previousLayoutReport = finalAutoFix.finalReport;

    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'board-ai-generate',
      status: 'running',
      step: 3,
      totalSteps,
      stepCode: 'committing',
      revisionRound: round,
      maxRevisions,
      layoutIssueCount: finalAutoFix.finalReport.issueCount,
      draftId: currentDraftId ?? undefined,
    });

    throwIfCanceled(runtime);
    const waitpoint = hasTargetBoard ? await reviewWaitpoint(runtime, payload.jobId, round) : null;

    const boardPayload = {
      name: generatedBoard.name,
      agent: payload.agentId || 'default',
      agentId: payload.agentId || 'default',
      diagram: {
        type: generatedBoard.type,
        nodes: generatedBoard.nodes,
        edges: generatedBoard.edges,
        participants: generatedBoard.participants,
        messages: generatedBoard.messages,
        root: generatedBoard.root,
      },
    };

    const directDelta = hasTargetBoard
      ? buildAddedShapesDirectDelta(baseShapes, finalAutoFix.shapes)
      : undefined;

    throwIfCanceled(runtime);
    const commitRes = await runtime.commitJobResult(payload.jobId, {
      commitKey: `commit:${payload.jobId}:r${round}`,
      round,
      kind: 'board-ai-generate',
      title: generatedBoard.name || 'AI Diagram Proposal',
      summary:
        round === 0
          ? `Generated ${generatedBoard.type ?? 'flowchart'} diagram from prompt`
          : `Revised ${generatedBoard.type ?? 'flowchart'} diagram (round ${round})`,
      payload: {
        board: boardPayload,
        shapes: finalAutoFix.shapes,
        generatedShapes: diagramAutoFix.shapes,
        ...(hasTargetBoard
          ? {
              draftSnapshot: { version: 1, shapes: finalAutoFix.shapes },
              directDelta,
            }
          : {}),
      },
      layoutReport: finalAutoFix.finalReport,
      waitpointTokenId: waitpoint?.tokenId ?? null,
      draftId: currentDraftId,
      preferDraft: payload.preferDraft ?? context.preferDraft,
      stepArtifacts: {
        [`llmOutput_r${round}`]: summarizeLlmArtifact(llmResult.content),
        [`layoutIssueCount_r${round}`]: finalAutoFix.finalReport.issueCount,
        [`layoutFixedCount_r${round}`]:
          diagramAutoFix.fixedCount + (hasTargetBoard ? finalAutoFix.fixedCount : 0),
      },
    });

    const loopOutcome = await handleCommittedRoundAndWaitpoint({
      runtime,
      jobId: payload.jobId,
      taskType: 'board-ai-generate',
      round,
      maxRevisions,
      totalSteps,
      commitRes,
      waitpoint,
      layoutIssueCount: finalAutoFix.finalReport.issueCount,
    });

    if (!loopOutcome.continueLoop) {
      return loopOutcome.result;
    }

    currentDraftId = loopOutcome.draftId;
    reviewNote = loopOutcome.reviewNote;
  }

  return {
    jobId: payload.jobId,
    taskType: 'board-ai-generate',
    status: 'completed',
    committedMode: 'draft',
    draftId: currentDraftId,
    roundsExecuted: maxRevisions + 1,
    reviewOutcome: 'revision_limit_reached',
  };
}

// ── 2. board-ai-cluster ──

export async function executeBoardAiClusterWorkflow(
  payload: BoardAiClusterJobPayload,
  runtime: WorkflowRuntime,
): Promise<WorkflowExecutionResult> {
  const items = parseClusterItems(payload.items);
  if (items.length === 0) {
    throw new AbortTaskRunError('At least one item with text is required');
  }

  const totalSteps = 3;

  const { context, result } = await startWorkflow(
    runtime, payload.jobId, 'board-ai-cluster', totalSteps, payload.maxRevisions,
  );
  if (result) return result;
  const maxRevisions = resolveMaxRevisions(payload.maxRevisions, context.maxRevisions);
  const isPremium = resolveJobIsPremium(payload, context, runtime);
  const baseShapes = Array.isArray(context.baseShapes) ? context.baseShapes : [];
  const hasTargetBoard = Boolean((payload.boardId ?? context.boardId)?.trim());
  const language = resolveLanguageLabel(
    payload.language,
    'the same language as the canvas items',
  );
  const systemPrompt = buildClusterSystemPrompt(language);

  const resume = resolveResumeState(context, maxRevisions);
  let currentDraftId: string | null = resume.currentDraftId;
  let previousCluster: ClusterResult | null = null;
  let reviewNote: string | null = resume.restoredReviewNote;

  if (resume.startRound > 0 && resume.persistedStepArtifacts) {
    const prevRaw = resume.persistedStepArtifacts[`llmOutput_r${resume.startRound - 1}`];
    if (typeof prevRaw === 'string' && prevRaw.trim()) {
      try {
        previousCluster =
          normalizeClusterResponse(parseJsonFromLlm(prevRaw, 'Previous cluster'), items) ?? null;
      } catch {
        // Ignore unparseable previous artifact on resume
      }
    }
  }

  for (let round = resume.startRound; round <= maxRevisions; round += 1) {
    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'board-ai-cluster',
      status: 'running',
      step: 2,
      totalSteps,
      stepCode: 'generating_llm',
      revisionRound: round,
      maxRevisions,
      draftId: currentDraftId ?? undefined,
    });

    const userContent =
      round === 0 || !reviewNote
        ? JSON.stringify({ items })
        : JSON.stringify({
            items,
            previousResult: previousCluster,
            reviewerFeedback: reviewNote,
            instruction:
              'Revise the thematic clusters based on the reviewer feedback while keeping every valid item ID in at most one cluster.',
          });

    const llmResult = await runtime.callLlmComplete({
      jobId: payload.jobId,
      round,
      idempotencyKey: `llm:${payload.jobId}:r${round}`,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      responseFormat: { type: 'json_object' },
      responseValidation: 'cluster_json',
      isPremium,
    });

    const parsed = parseJsonFromLlm(llmResult.content, 'Canvas clustering');
    const normalized = normalizeClusterResponse(parsed, items);
    if (!normalized) {
      throw new Error('Canvas clustering returned invalid content');
    }

    previousCluster = normalized;
    await emitPreview(runtime, `${normalized.summary}\n`);

    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'board-ai-cluster',
      status: 'running',
      step: 3,
      totalSteps,
      stepCode: 'checking_layout',
      revisionRound: round,
      maxRevisions,
      draftId: currentDraftId ?? undefined,
    });

    const rawClusterShapes = buildClusterDraftShapes(baseShapes, normalized, items);
    const layoutResult = autoFixBoardLayout(rawClusterShapes);

    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'board-ai-cluster',
      status: 'running',
      step: 3,
      totalSteps,
      stepCode: 'committing',
      revisionRound: round,
      maxRevisions,
      layoutIssueCount: layoutResult.finalReport.issueCount,
      draftId: currentDraftId ?? undefined,
    });

    throwIfCanceled(runtime);
    const waitpoint = hasTargetBoard ? await reviewWaitpoint(runtime, payload.jobId, round) : null;

    const directDelta = hasTargetBoard
      ? buildClusterDirectDelta(baseShapes, layoutResult.shapes, normalized)
      : undefined;

    throwIfCanceled(runtime);
    const commitRes = await runtime.commitJobResult(payload.jobId, {
      commitKey: `commit:${payload.jobId}:r${round}`,
      round,
      kind: 'board-ai-cluster',
      title: 'AI Cluster Proposal',
      summary: normalized.summary,
      payload: {
        clusters: normalized.clusters,
        summary: normalized.summary,
        actionItems: normalized.actionItems,
        shapes: layoutResult.shapes,
        ...(hasTargetBoard
          ? {
              draftSnapshot: { version: 1, shapes: layoutResult.shapes },
              directDelta,
            }
          : {}),
      },
      layoutReport: layoutResult.finalReport,
      waitpointTokenId: waitpoint?.tokenId ?? null,
      draftId: currentDraftId,
      preferDraft: payload.preferDraft ?? context.preferDraft,
      stepArtifacts: {
        [`llmOutput_r${round}`]: summarizeLlmArtifact(llmResult.content),
        [`layoutIssueCount_r${round}`]: layoutResult.finalReport.issueCount,
      },
    });

    const loopOutcome = await handleCommittedRoundAndWaitpoint({
      runtime,
      jobId: payload.jobId,
      taskType: 'board-ai-cluster',
      round,
      maxRevisions,
      totalSteps,
      commitRes,
      waitpoint,
      layoutIssueCount: layoutResult.finalReport.issueCount,
    });

    if (!loopOutcome.continueLoop) {
      return loopOutcome.result;
    }

    currentDraftId = loopOutcome.draftId;
    reviewNote = loopOutcome.reviewNote;
  }

  return {
    jobId: payload.jobId,
    taskType: 'board-ai-cluster',
    status: 'completed',
    committedMode: 'draft',
    draftId: currentDraftId,
    roundsExecuted: maxRevisions + 1,
    reviewOutcome: 'revision_limit_reached',
  };
}

// ── 3. board-ai-synthesize-article ──

export async function executeBoardAiSynthesizeArticleWorkflow(
  payload: BoardAiSynthesizeArticleJobPayload,
  runtime: WorkflowRuntime,
): Promise<WorkflowExecutionResult> {
  const { nodes, edges } = parseSynthesisNodesAndEdges(payload);
  if (nodes.length === 0) {
    throw new AbortTaskRunError('At least one node is required');
  }

  const totalSteps = 3;

  const { context, result } = await startWorkflow(
    runtime, payload.jobId, 'board-ai-synthesize-article', totalSteps, payload.maxRevisions,
  );
  if (result) return result;
  const maxRevisions = resolveMaxRevisions(payload.maxRevisions, context.maxRevisions);
  const isPremium = resolveJobIsPremium(payload, context, runtime);
  const baseShapes = Array.isArray(context.baseShapes) ? context.baseShapes : [];
  const hasTargetBoard = Boolean((payload.boardId ?? context.boardId)?.trim());
  const boardName = (payload.boardName ?? context.boardName ?? '').trim().slice(0, 120);
  const instruction = (payload.instruction ?? '').trim().slice(0, 1000);
  const language = resolveLanguageLabel(
    payload.language,
    'the same language as the board nodes',
  );
  const systemPrompt = buildSynthesizeArticleSystemPrompt(language);

  const resume = resolveResumeState(context, maxRevisions);
  let currentDraftId: string | null = resume.currentDraftId;
  const persistedArticleId =
    (typeof resume.persistedStepArtifacts?.stableArticleId === 'string' &&
      resume.persistedStepArtifacts.stableArticleId.trim()) ||
    (typeof resume.persistedStepArtifacts?.articleId === 'string' &&
      resume.persistedStepArtifacts.articleId.trim()) ||
    '';
  let stableArticleId: string =
    persistedArticleId ||
    normalizeSafeId(`ai-synth-${payload.jobId.replace(/[^a-zA-Z0-9_-]/g, '')}`, 'ai-synth');
  let previousArticle: { title: string; excerpt: string; markdown: string } | null = null;
  let reviewNote: string | null = resume.restoredReviewNote;

  if (resume.startRound > 0 && resume.persistedStepArtifacts) {
    const prevRaw = resume.persistedStepArtifacts[`llmOutput_r${resume.startRound - 1}`];
    if (typeof prevRaw === 'string' && prevRaw.trim()) {
      try {
        const prevNorm = normalizeSynthesizedArticle(
          parseJsonFromLlm(prevRaw, 'Previous article synthesis'),
          boardName || 'Board Synthesis',
        );
        if (prevNorm) {
          previousArticle = {
            title: prevNorm.title,
            excerpt: prevNorm.excerpt,
            markdown: prevNorm.markdown,
          };
        }
      } catch {
        // Ignore unparseable previous artifact on resume
      }
    }
  }

  for (let round = resume.startRound; round <= maxRevisions; round += 1) {
    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'board-ai-synthesize-article',
      status: 'running',
      step: 2,
      totalSteps,
      stepCode: 'generating_llm',
      revisionRound: round,
      maxRevisions,
      draftId: currentDraftId ?? undefined,
    });

    const userContent =
      round === 0 || !reviewNote
        ? JSON.stringify({
            boardName: boardName || undefined,
            instruction: instruction || undefined,
            nodes,
            edges,
          })
        : JSON.stringify({
            boardName: boardName || undefined,
            instruction: instruction || undefined,
            nodes,
            edges,
            previousArticle,
            reviewerFeedback: reviewNote,
            instructionOverride:
              'Revise the synthesized Markdown article based on the reviewer feedback and return the full updated JSON.',
          });

    const llmResult = await runtime.callLlmComplete({
      jobId: payload.jobId,
      round,
      idempotencyKey: `llm:${payload.jobId}:r${round}`,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      responseFormat: { type: 'json_object' },
      responseValidation: 'article_json',
      streamPreview: true,
      isPremium,
    });

    const parsed = parseJsonFromLlm(llmResult.content, 'Article synthesis');
    const synthesized = normalizeSynthesizedArticle(parsed, boardName || 'Board Synthesis');
    if (!synthesized) {
      throw new Error('Article synthesis returned invalid content');
    }

    previousArticle = {
      title: synthesized.title,
      excerpt: synthesized.excerpt,
      markdown: synthesized.markdown,
    };

    await emitPreview(runtime, `# ${synthesized.title}\n\n${synthesized.excerpt}\n`);

    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'board-ai-synthesize-article',
      status: 'running',
      step: 3,
      totalSteps,
      stepCode: 'committing',
      revisionRound: round,
      maxRevisions,
      draftId: currentDraftId ?? undefined,
    });

    const built = buildSynthesizedArticleDraftShapes(baseShapes, synthesized, stableArticleId);
    stableArticleId = built.articleId;
    const layoutResult = autoFixBoardLayout(built.draftShapes);

    throwIfCanceled(runtime);
    const waitpoint = hasTargetBoard ? await reviewWaitpoint(runtime, payload.jobId, round) : null;

    const directDelta = hasTargetBoard
      ? buildAddedShapesDirectDelta(baseShapes, layoutResult.shapes)
      : undefined;

    throwIfCanceled(runtime);
    const commitRes = await runtime.commitJobResult(payload.jobId, {
      commitKey: `commit:${payload.jobId}:r${round}`,
      round,
      kind: 'board-ai-synthesize-article',
      title: `AI Article: ${synthesized.title}`.slice(0, 140),
      summary: synthesized.excerpt,
      payload: {
        ...synthesized,
        articleId: built.articleId,
        shapes: layoutResult.shapes,
        articleDiffs: built.articleDiffs,
        ...(hasTargetBoard
          ? {
              draftSnapshot: { version: 1, shapes: layoutResult.shapes },
              directDelta,
            }
          : {}),
      },
      layoutReport: layoutResult.finalReport,
      waitpointTokenId: waitpoint?.tokenId ?? null,
      draftId: currentDraftId,
      preferDraft: payload.preferDraft ?? context.preferDraft,
      stepArtifacts: {
        [`llmOutput_r${round}`]: summarizeLlmArtifact(llmResult.content),
        articleId: built.articleId,
        stableArticleId: built.articleId,
      },
    });

    const loopOutcome = await handleCommittedRoundAndWaitpoint({
      runtime,
      jobId: payload.jobId,
      taskType: 'board-ai-synthesize-article',
      round,
      maxRevisions,
      totalSteps,
      commitRes,
      waitpoint,
      layoutIssueCount: layoutResult.finalReport.issueCount,
    });

    if (!loopOutcome.continueLoop) {
      return loopOutcome.result;
    }

    currentDraftId = loopOutcome.draftId;
    reviewNote = loopOutcome.reviewNote;
  }

  return {
    jobId: payload.jobId,
    taskType: 'board-ai-synthesize-article',
    status: 'completed',
    committedMode: 'draft',
    draftId: currentDraftId,
    roundsExecuted: maxRevisions + 1,
    reviewOutcome: 'revision_limit_reached',
  };
}

// ── 4. article-selection-to-diagram ──

export async function executeArticleSelectionToDiagramWorkflow(
  payload: ArticleSelectionToDiagramJobPayload,
  runtime: WorkflowRuntime,
): Promise<WorkflowExecutionResult> {
  const text = payload.text?.trim() ?? '';
  if (!text) {
    throw new AbortTaskRunError('Selected text is required');
  }

  const totalSteps = 3;

  const { context, result } = await startWorkflow(
    runtime, payload.jobId, 'article-selection-to-diagram', totalSteps, payload.maxRevisions,
  );
  if (result) return result;
  const maxRevisions = resolveMaxRevisions(payload.maxRevisions, context.maxRevisions);
  const isPremium = resolveJobIsPremium(payload, context, runtime);
  const baseShapes = Array.isArray(context.baseShapes) ? context.baseShapes : [];
  const hasTargetBoard = Boolean((payload.boardId ?? context.boardId)?.trim());
  const language = resolveLanguageLabel(
    payload.language,
    'the same language as the selected text',
  );
  const systemPrompt = buildSelectionToDiagramSystemPrompt(payload.diagramType, language);

  const resume = resolveResumeState(context, maxRevisions);
  let currentDraftId: string | null = resume.currentDraftId;
  let previousDiagram: GeneratedDiagramContent | null = null;
  let reviewNote: string | null = resume.restoredReviewNote;

  if (resume.startRound > 0 && resume.persistedStepArtifacts) {
    const prevRaw = resume.persistedStepArtifacts[`llmOutput_r${resume.startRound - 1}`];
    if (typeof prevRaw === 'string' && prevRaw.trim()) {
      try {
        previousDiagram =
          normalizeGeneratedDiagramContent(parseJsonFromLlm(prevRaw, 'Previous diagram')) ?? null;
      } catch {
        // Ignore unparseable previous artifact on resume
      }
    }
  }

  for (let round = resume.startRound; round <= maxRevisions; round += 1) {
    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'article-selection-to-diagram',
      status: 'running',
      step: 2,
      totalSteps,
      stepCode: 'generating_llm',
      revisionRound: round,
      maxRevisions,
      draftId: currentDraftId ?? undefined,
    });

    const userContent =
      round === 0 || !reviewNote
        ? text.slice(0, 8000)
        : JSON.stringify({
            selectedText: text.slice(0, 6000),
            previousDiagram,
            reviewerFeedback: reviewNote,
            instruction:
              'Revise the diagram generated from the selected text to satisfy the reviewer feedback while preserving valid JSON matching the exact schema.',
          });

    const llmResult = await runtime.callLlmComplete({
      jobId: payload.jobId,
      round,
      idempotencyKey: `llm:${payload.jobId}:r${round}`,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      responseFormat: { type: 'json_object' },
      responseValidation: 'diagram_json',
      streamPreview: true,
      isPremium,
    });

    const parsed = parseJsonFromLlm(llmResult.content, 'Selection diagram generation');
    const generatedBoard = normalizeGeneratedDiagramContent(parsed);
    if (!generatedBoard) {
      throw new Error('Diagram generation returned invalid content');
    }

    previousDiagram = generatedBoard;
    await emitPreview(
      runtime,
      `Generated ${generatedBoard.type ?? 'flowchart'} "${generatedBoard.name}"\n`,
    );

    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'article-selection-to-diagram',
      status: 'running',
      step: 3,
      totalSteps,
      stepCode: 'checking_layout',
      revisionRound: round,
      maxRevisions,
      draftId: currentDraftId ?? undefined,
    });

    const rawDiagramShapes = buildDiagramShapesForBoard(generatedBoard);
    const diagramAutoFix = autoFixBoardLayout(rawDiagramShapes);
    const mergedShapes = hasTargetBoard
      ? placeShapesAlongsideBase(baseShapes, diagramAutoFix.shapes)
      : diagramAutoFix.shapes;
    const finalAutoFix = hasTargetBoard ? autoFixBoardLayout(mergedShapes) : diagramAutoFix;

    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'article-selection-to-diagram',
      status: 'running',
      step: 3,
      totalSteps,
      stepCode: 'committing',
      revisionRound: round,
      maxRevisions,
      layoutIssueCount: finalAutoFix.finalReport.issueCount,
      draftId: currentDraftId ?? undefined,
    });

    throwIfCanceled(runtime);
    const waitpoint = hasTargetBoard ? await reviewWaitpoint(runtime, payload.jobId, round) : null;

    const directDelta = hasTargetBoard
      ? buildAddedShapesDirectDelta(baseShapes, finalAutoFix.shapes)
      : undefined;

    throwIfCanceled(runtime);
    const commitRes = await runtime.commitJobResult(payload.jobId, {
      commitKey: `commit:${payload.jobId}:r${round}`,
      round,
      kind: 'article-selection-to-diagram',
      title: generatedBoard.name || 'AI Diagram Proposal',
      summary: `Generated ${generatedBoard.type ?? 'flowchart'} diagram from article selection`,
      payload: {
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
        shapes: finalAutoFix.shapes,
        generatedShapes: diagramAutoFix.shapes,
        ...(hasTargetBoard
          ? {
              draftSnapshot: { version: 1, shapes: finalAutoFix.shapes },
              directDelta,
            }
          : {}),
      },
      layoutReport: finalAutoFix.finalReport,
      waitpointTokenId: waitpoint?.tokenId ?? null,
      draftId: currentDraftId,
      preferDraft: payload.preferDraft ?? context.preferDraft,
      stepArtifacts: {
        [`llmOutput_r${round}`]: summarizeLlmArtifact(llmResult.content),
        [`layoutIssueCount_r${round}`]: finalAutoFix.finalReport.issueCount,
      },
    });

    const loopOutcome = await handleCommittedRoundAndWaitpoint({
      runtime,
      jobId: payload.jobId,
      taskType: 'article-selection-to-diagram',
      round,
      maxRevisions,
      totalSteps,
      commitRes,
      waitpoint,
      layoutIssueCount: finalAutoFix.finalReport.issueCount,
    });

    if (!loopOutcome.continueLoop) {
      return loopOutcome.result;
    }

    currentDraftId = loopOutcome.draftId;
    reviewNote = loopOutcome.reviewNote;
  }

  return {
    jobId: payload.jobId,
    taskType: 'article-selection-to-diagram',
    status: 'completed',
    committedMode: 'draft',
    draftId: currentDraftId,
    roundsExecuted: maxRevisions + 1,
    reviewOutcome: 'revision_limit_reached',
  };
}

// ── 5. article-generate-document ──

export async function executeArticleGenerateDocumentWorkflow(
  payload: ArticleGenerateDocumentJobPayload,
  runtime: WorkflowRuntime,
): Promise<WorkflowExecutionResult> {
  const prompt = payload.prompt?.trim() ?? '';
  if (!prompt) {
    throw new AbortTaskRunError('Prompt is required');
  }

  const totalSteps = 3;

  const { context, result } = await startWorkflow(
    runtime, payload.jobId, 'article-generate-document', totalSteps, 0,
  );
  if (result) return result;
  const isPremium = resolveJobIsPremium(payload, context, runtime);
  const agentInstruction = context.agentPrompt?.trim() || DEFAULT_AGENT_INSTRUCTION;
  const language = resolveLanguageLabel(
    payload.language,
    'the same language as the user request',
  );
  const systemPrompt = buildGenerateDocumentSystemPrompt(agentInstruction, language);

  await emitProgress(runtime, {
    jobId: payload.jobId,
    taskType: 'article-generate-document',
    status: 'running',
    step: 2,
    totalSteps,
    stepCode: 'generating_llm',
    revisionRound: 0,
    maxRevisions: 0,
  });

  const llmResult = await runtime.callLlmComplete({
    jobId: payload.jobId,
    round: 0,
    idempotencyKey: `llm:${payload.jobId}:r0`,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt },
    ],
    responseFormat: { type: 'json_object' },
    responseValidation: 'article_json',
    streamPreview: true,
    isPremium,
  });

  const generated = parseJsonFromLlm(llmResult.content, 'Article generation') as {
    title?: unknown;
    excerpt?: unknown;
    content?: unknown;
    markdown?: unknown;
  };

  const title =
    typeof generated.title === 'string' && generated.title.trim()
      ? generated.title.trim().slice(0, 120)
      : 'Generated article';
  const markdown =
    typeof generated.content === 'string' && generated.content.trim()
      ? generated.content.trim()
      : typeof generated.markdown === 'string' && generated.markdown.trim()
        ? generated.markdown.trim()
        : '';
  if (!markdown) {
    throw new Error('Article generation returned empty article content');
  }
  const excerpt =
    typeof generated.excerpt === 'string' && generated.excerpt.trim()
      ? generated.excerpt.trim().slice(0, 180)
      : makeExcerpt(markdown);

  const content = textToArticleContent(markdown);
  const html = articleContentToHtml(markdown);

  await emitPreview(runtime, `# ${title}\n\n${excerpt}\n`);

  await emitProgress(runtime, {
    jobId: payload.jobId,
    taskType: 'article-generate-document',
    status: 'running',
    step: 3,
    totalSteps,
    stepCode: 'committing',
    revisionRound: 0,
    maxRevisions: 0,
  });

  throwIfCanceled(runtime);
  const commitRes = await runtime.commitJobResult(payload.jobId, {
    commitKey: `commit:${payload.jobId}:r0`,
    round: 0,
    kind: 'article-generate-document',
    title,
    summary: excerpt,
    payload: {
      article: {
        title,
        excerpt,
        markdown,
        content,
        html,
        workspaceId: payload.workspaceId || context.workspaceId,
        projectId: payload.projectId || context.projectId,
        agentId: payload.agentId ?? null,
      },
    },
    waitpointTokenId: null,
    stepArtifacts: {
      llmOutput_r0: summarizeLlmArtifact(llmResult.content),
    },
  });

  await emitProgress(runtime, {
    jobId: payload.jobId,
    taskType: 'article-generate-document',
    status: 'completed',
    step: totalSteps,
    totalSteps,
    stepCode: 'completed',
    revisionRound: 0,
    maxRevisions: 0,
    committedMode: commitRes.committedMode,
  });

  return {
    jobId: payload.jobId,
    taskType: 'article-generate-document',
    status: 'completed',
    committedMode: commitRes.committedMode,
    roundsExecuted: 1,
    resultRef: commitRes.resultRef ?? null,
  };
}

// ── 6. asset-generate-image ──

async function defaultUploadPresignedAsset(params: {
  uploadUrl: string;
  contentType: string;
  body: Uint8Array;
}): Promise<void> {
  const payloadBytes = new Uint8Array(params.body.byteLength);
  payloadBytes.set(params.body);
  const response = await fetch(params.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': params.contentType },
    body: payloadBytes,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const snippet = await response.text().catch(() => '');
    throw new Error(
      `Presigned S3 upload failed (${response.status}): ${snippet.slice(0, 200)}`,
    );
  }
}

export async function executeAssetGenerateImageWorkflow(
  payload: AssetGenerateImageJobPayload,
  runtime: WorkflowRuntime,
): Promise<WorkflowExecutionResult> {
  const prompt = payload.prompt?.trim() ?? '';
  if (!prompt) {
    throw new AbortTaskRunError('Prompt is required');
  }

  const totalSteps = 3;

  const { context, result } = await startWorkflow(
    runtime, payload.jobId, 'asset-generate-image', totalSteps, 0,
  );
  if (result) return result;
  const isPremium = resolveJobIsPremium(payload, context, runtime);

  await emitProgress(runtime, {
    jobId: payload.jobId,
    taskType: 'asset-generate-image',
    status: 'running',
    step: 2,
    totalSteps,
    stepCode: 'generating_llm',
    revisionRound: 0,
    maxRevisions: 0,
  });

  const imageResult = await runtime.callLlmGenerateImage({
    jobId: payload.jobId,
    idempotencyKey: `img:${payload.jobId}`,
    prompt,
    size: payload.size,
    isPremium,
  });

  const normalizedImage = await normalizeImageUrlToDataUrl(imageResult.imageUrl, {
    fetchImpl: runtime.fetchRemoteImage,
  });
  const rawImageUrl = normalizedImage.dataUrl;
  const assetType = resolveAssetType(rawImageUrl, { kind: 'image' });
  if (!assetType) {
    throw new Error('Image generation returned unsupported or invalid data URL');
  }
  const mimeType = assetType.mimeType;
  const isDataUrl = true;

  const name = prompt.slice(0, 60) || 'Generated image';
  let storageKey: string | null = null;
  let dataUrlToCommit = rawImageUrl;
  let resolvedPublicUrl = rawImageUrl;

  if (context.presignedAssetUpload && isDataUrl) {
    await emitProgress(runtime, {
      jobId: payload.jobId,
      taskType: 'asset-generate-image',
      status: 'running',
      step: 3,
      totalSteps,
      stepCode: 'uploading_asset',
      revisionRound: 0,
      maxRevisions: 0,
    });

    const base64Data = rawImageUrl.replace(/^data:[^;]+;base64,/, '');
    const bytes = new Uint8Array(Buffer.from(base64Data, 'base64'));
    const uploader = runtime.uploadPresignedAsset ?? defaultUploadPresignedAsset;
    await uploader({
      uploadUrl: context.presignedAssetUpload.uploadUrl,
      contentType: context.presignedAssetUpload.contentType || mimeType,
      body: bytes,
    });

    storageKey = context.presignedAssetUpload.key;
    resolvedPublicUrl = context.presignedAssetUpload.publicUrl;
    dataUrlToCommit = '';
  }

  await emitProgress(runtime, {
    jobId: payload.jobId,
    taskType: 'asset-generate-image',
    status: 'running',
    step: 3,
    totalSteps,
    stepCode: 'committing',
    revisionRound: 0,
    maxRevisions: 0,
  });

  throwIfCanceled(runtime);
  const commitRes = await runtime.commitJobResult(payload.jobId, {
    commitKey: `commit:${payload.jobId}:r0`,
    round: 0,
    kind: 'asset-generate-image',
    title: name,
    summary: prompt.slice(0, 120),
    payload: {
      asset: {
        kind: 'image',
        name,
        mimeType,
        dataUrl: dataUrlToCommit,
        storageKey,
        url: resolvedPublicUrl,
        prompt,
        model: imageResult.model,
      },
    },
    waitpointTokenId: null,
  });

  await emitProgress(runtime, {
    jobId: payload.jobId,
    taskType: 'asset-generate-image',
    status: 'completed',
    step: totalSteps,
    totalSteps,
    stepCode: 'completed',
    revisionRound: 0,
    maxRevisions: 0,
    committedMode: commitRes.committedMode,
  });

  return {
    jobId: payload.jobId,
    taskType: 'asset-generate-image',
    status: 'completed',
    committedMode: commitRes.committedMode,
    roundsExecuted: 1,
    resultRef: commitRes.resultRef ?? null,
  };
}

// ── Trigger.dev Cloud Runtime Adapter ──

function formatSubtaskError(error: unknown, fallback: string): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  if (typeof error === 'string' && error.trim()) return error.trim();
  return fallback;
}

export type TriggerWorkflowRuntimeOptions = {
  isPremium?: boolean;
  llmComplete?: Pick<typeof llmCompleteSubtask, 'triggerAndWait'>;
  llmGenerateImage?: Pick<typeof llmGenerateImageSubtask, 'triggerAndWait'>;
  fetchRemoteImage?: typeof fetch;
};

export function createTriggerWorkflowRuntime(
  options: TriggerWorkflowRuntimeOptions = {},
): WorkflowRuntime {
  const llmComplete = options.llmComplete ?? llmCompleteSubtask;
  const llmGenerateImage = options.llmGenerateImage ?? llmGenerateImageSubtask;

  return {
    fetchJobContext,
    commitJobResult,
    reportJobFailure,
    updateProgress: updateRunProgress,
    isPremium: options.isPremium,
    fetchRemoteImage: options.fetchRemoteImage,
    appendPreviewText: async (text: string) => {
      if (!text || !metadata.current()) return;
      await aiTextStream.append(text);
    },
    callLlmComplete: async (params) => {
      const isPremium = Boolean(params.isPremium ?? options.isPremium);
      const result = await llmComplete.triggerAndWait(
        {
          jobId: params.jobId,
          round: params.round,
          messages: params.messages,
          model: params.model,
          temperature: params.temperature,
          maxTokens: params.maxTokens,
          responseFormat: params.responseFormat,
          ...(params.responseValidation ? { responseValidation: params.responseValidation } : {}),
          timeoutMs: params.timeoutMs,
          streamToParent: params.streamPreview,
          isPremium,
        },
        {
          idempotencyKey: params.idempotencyKey,
          queue: isPremium ? llmPremiumQueue.name : llmFreeQueue.name,
          priority: isPremium ? 300 : 0,
        },
      );

      if (!result.ok) {
        // Subtask already exhausted its own retry budget (or aborted on 4xx).
        throw new AbortTaskRunError(
          formatSubtaskError(result.error, `LLM subtask failed for ${params.idempotencyKey}`),
        );
      }

      return result.output;
    },
    callLlmGenerateImage: async (params) => {
      const isPremium = Boolean(params.isPremium ?? options.isPremium);
      const result = await llmGenerateImage.triggerAndWait(
        {
          jobId: params.jobId,
          prompt: params.prompt,
          size: params.size,
          model: params.model,
          timeoutMs: params.timeoutMs,
          isPremium,
        },
        {
          idempotencyKey: params.idempotencyKey,
          queue: aiImageQueue.name,
          priority: isPremium ? 300 : 0,
        },
      );

      if (!result.ok) {
        throw new AbortTaskRunError(
          formatSubtaskError(result.error, `Image subtask failed for ${params.idempotencyKey}`),
        );
      }

      return result.output;
    },
    createWaitpointToken: async (options) => {
      const token = await wait.createToken({
        timeout: options.timeout ?? '7d',
        idempotencyKey: options.idempotencyKey,
        tags: options.tags,
      });

      return {
        tokenId: token.id,
        waitForDecision: async () => {
          const result = await wait.forToken<DraftWaitpointDecision>(token);
          if (result.ok) {
            return { ok: true, output: result.output };
          }
          return {
            ok: false,
            timedOut: true,
            error: result.error,
          };
        },
        completeIfUnused: async () => {
          await wait.completeToken(token, {
            action: 'merged',
            actorUserId: 'system',
          } satisfies DraftWaitpointDecision);
        },
      };
    },
    uploadPresignedAsset: defaultUploadPresignedAsset,
  };
}
