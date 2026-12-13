// Shared constants and TypeScript contracts for Trigger.dev Durable AI Jobs.
// Pure TypeScript with zero Node/DOM dependencies so frontend (`src/`), backend (`server/`),
// and Trigger.dev workers (`trigger/`) can all import from this module safely.

import type { BoardLayoutCheckReport } from './boardLayout';

export const AI_JOB_TASK_TYPES = [
  'board-ai-generate',
  'board-ai-cluster',
  'board-ai-synthesize-article',
  'article-selection-to-diagram',
  'article-generate-document',
  'asset-generate-image',
] as const;

export type AiJobTaskType = (typeof AI_JOB_TASK_TYPES)[number];

export function isAiJobTaskType(value: unknown): value is AiJobTaskType {
  return typeof value === 'string' && (AI_JOB_TASK_TYPES as readonly string[]).includes(value);
}

export const AI_JOB_STATUSES = [
  'queued',
  'running',
  'waiting_review',
  'completed',
  'failed',
  'refunded',
  'canceled',
] as const;

export type AiJobStatus = (typeof AI_JOB_STATUSES)[number];

export function isAiJobStatus(value: unknown): value is AiJobStatus {
  return typeof value === 'string' && (AI_JOB_STATUSES as readonly string[]).includes(value);
}

export const ACTIVE_AI_JOB_STATUSES: readonly AiJobStatus[] = [
  'queued',
  'running',
  'waiting_review',
];

export const TERMINAL_AI_JOB_STATUSES: readonly AiJobStatus[] = [
  'completed',
  'failed',
  'refunded',
  'canceled',
];

export function isActiveAiJobStatus(status: AiJobStatus): boolean {
  return ACTIVE_AI_JOB_STATUSES.includes(status);
}

export function isTerminalAiJobStatus(status: AiJobStatus): boolean {
  return TERMINAL_AI_JOB_STATUSES.includes(status);
}

/** A new review round may start at step one. Within a round, progress only advances. */
export function isStaleAiJobUpdate(
  current: { status: AiJobStatus; revisionCount: number; currentStep: number },
  status: AiJobStatus,
  round: number,
  step: number,
): boolean {
  if (isTerminalAiJobStatus(current.status)) return true;
  if (round !== current.revisionCount) return round < current.revisionCount;
  if (status === current.status) return step < current.currentStep;
  if (status === 'queued') return true;
  return current.status === 'waiting_review' && status === 'running';
}

export const AI_JOB_EXECUTION_MODES = ['trigger', 'local_async'] as const;
export type AiJobExecutionMode = (typeof AI_JOB_EXECUTION_MODES)[number];

export const AI_JOB_QUEUE_NAMES = ['ai-premium', 'ai-free', 'ai-image', 'local'] as const;
export type AiJobQueueName = (typeof AI_JOB_QUEUE_NAMES)[number];
export type TriggerAiQueueName = 'ai-premium' | 'ai-free' | 'ai-image';

export const AI_JOB_COMMITTED_MODES = [
  'draft',
  'direct',
  'new_board',
  'article',
  'asset',
] as const;
export type AiJobCommittedMode = (typeof AI_JOB_COMMITTED_MODES)[number];

export function isAiJobCommittedMode(value: unknown): value is AiJobCommittedMode {
  return (
    typeof value === 'string' &&
    (AI_JOB_COMMITTED_MODES as readonly string[]).includes(value)
  );
}

/** Maximum number of free human-rejected revision loops per Draft job (0 extra credit cost). */
export const DEFAULT_MAX_DRAFT_REVISIONS = 2;

/** Maximum concurrent active AI jobs allowed for Free-tier owners. */
export const FREE_MAX_CONCURRENT_AI_JOBS = 2;

export const AI_JOB_STEP_CODES = [
  'queued',
  'loading_context',
  'generating_llm',
  'building_shapes',
  'checking_layout',
  'fixing_layout',
  'uploading_asset',
  'committing',
  'waiting_review',
  'revising',
  'completed',
  'failed',
  'canceled',
] as const;

export type AiJobStepCode = (typeof AI_JOB_STEP_CODES)[number];

export type AiJobMetadataProgress = {
  jobId: string;
  taskType: AiJobTaskType;
  status: AiJobStatus;
  step: number;
  totalSteps: number;
  stepCode: AiJobStepCode;
  stepMessage?: string;
  revisionRound: number;
  maxRevisions: number;
  layoutIssueCount?: number;
  draftId?: string;
  committedMode?: AiJobCommittedMode;
  updatedAt: string;
};

export type AiJobPublicSummary = {
  jobId: string;
  taskType: AiJobTaskType;
  status: AiJobStatus;
  mode: AiJobExecutionMode;
  runId: string | null;
  publicAccessToken: string | null;
  triggerApiUrl?: string;
  boardId: string | null;
  boardOwnerId: string | null;
  draftId: string | null;
  currentStep: number;
  totalSteps: number;
  stepLabel: string;
  revisionCount: number;
  maxRevisions: number;
  inputSummary: string;
  resultRef: Record<string, unknown> | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DraftWaitpointDecision =
  | { action: 'revise'; reviewNote: string; actorUserId: string }
  | { action: 'merged'; actorUserId: string }
  | { action: 'discarded'; actorUserId: string };

// ── Typed payloads for each of the 6 Durable AI Task types ──

export type AiJobCommonTarget = {
  jobId: string;
  ownerId: string;
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId?: string | null;
  boardOwnerId?: string | null;
  shareToken?: string | null;
  preferDraft?: boolean;
  language?: string;
  maxRevisions?: number;
};

export type BoardAiGenerateJobPayload = AiJobCommonTarget & {
  prompt: string;
  agentId?: string | null;
};

export type BoardAiClusterItem = {
  id: string;
  type: string;
  text: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

export type BoardAiClusterJobPayload = AiJobCommonTarget & {
  items: BoardAiClusterItem[];
};

export type BoardAiSynthesisNode = {
  id: string;
  type: string;
  title: string;
  text?: string;
};

export type BoardAiSynthesisEdge = {
  from: string;
  to: string;
  label?: string;
};

export type BoardAiSynthesizeArticleJobPayload = AiJobCommonTarget & {
  boardName?: string;
  instruction?: string;
  nodes: BoardAiSynthesisNode[];
  edges: BoardAiSynthesisEdge[];
};

export type ArticleSelectionToDiagramJobPayload = AiJobCommonTarget & {
  text: string;
  diagramType?: 'flowchart' | 'sequence' | 'mindmap';
};

export type ArticleGenerateDocumentJobPayload = AiJobCommonTarget & {
  prompt: string;
  agentId?: string | null;
};

export type AssetGenerateImageJobPayload = AiJobCommonTarget & {
  prompt: string;
  size?: '1024x1024' | '1024x1536' | '1536x1024' | string;
};

export type AiJobPayloadByType = {
  'board-ai-generate': BoardAiGenerateJobPayload;
  'board-ai-cluster': BoardAiClusterJobPayload;
  'board-ai-synthesize-article': BoardAiSynthesizeArticleJobPayload;
  'article-selection-to-diagram': ArticleSelectionToDiagramJobPayload;
  'article-generate-document': ArticleGenerateDocumentJobPayload;
  'asset-generate-image': AssetGenerateImageJobPayload;
};

export type AnyAiJobPayload = AiJobPayloadByType[AiJobTaskType];

// ── Internal Worker <-> API Signed Callback Contracts ──

export type InternalPresignedAssetUpload = {
  uploadUrl: string;
  publicUrl: string;
  key: string;
  contentType: string;
  expiresAt: string;
};

export type InternalJobContextResponse = {
  jobId: string;
  taskType: AiJobTaskType;
  status: AiJobStatus;
  ownerId: string;
  userId: string;
  boardOwnerId: string | null;
  boardId: string | null;
  workspaceId: string;
  projectId: string;
  queueName?: string;
  isPremium?: boolean;
  revisionCount: number;
  maxRevisions: number;
  draftId: string | null;
  preferDraft?: boolean;
  activeHumanPeers?: number;
  boardName?: string | null;
  baseShapes?: Record<string, unknown>[];
  agentPrompt?: string | null;
  stepArtifacts?: Record<string, unknown> | null;
  presignedAssetUpload?: InternalPresignedAssetUpload | null;
};

export type InternalJobCommitRequest = {
  commitKey: string;
  round: number;
  kind: AiJobTaskType;
  payload: Record<string, unknown>;
  title?: string;
  summary?: string;
  layoutReport?: BoardLayoutCheckReport | null;
  waitpointTokenId?: string | null;
  draftId?: string | null;
  preferDraft?: boolean;
  stepArtifacts?: Record<string, unknown> | null;
  reviewOutcome?: 'merged' | 'discarded' | 'waitpoint_expired' | null;
};

export type InternalJobCommitResponse = {
  ok: boolean;
  deduplicated?: boolean;
  committedMode: AiJobCommittedMode;
  status: AiJobStatus;
  draftId?: string | null;
  activeDraftCount?: number;
  resultRef?: Record<string, unknown> | null;
};

export type InternalJobFailRequest = {
  errorCode: string;
  errorMessage?: string;
  targetStatus?: 'refunded' | 'canceled' | 'failed';
  stepCode?: AiJobStepCode;
};

export type InternalJobFailResponse = {
  ok: boolean;
  refunded: boolean;
  status: AiJobStatus | null;
};
