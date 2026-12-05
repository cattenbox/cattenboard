import type { AiJobPublicSummary } from '../../../shared/aiJobs';

export const AI_EXECUTION_MODE_HEADER = 'X-AI-Execution-Mode';
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const DEFAULT_TRIGGER_API_URL = 'https://api.trigger.dev';

export type AiJobApiScopeOptions = {
  apiEndpoint?: string;
  getToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  boardOwnerId?: string;
  shareToken?: string;
  /**
   * Caller's own active Clerk Organization ID (e.g. `org_...`).
   * `X-Workspace-Id` is ONLY sent when caller is acting inside their own org
   * (never polluted with a foreign `boardOwnerId`!).
   */
  callerOrgId?: string | null;
};

export type ListAiJobsOptions = AiJobApiScopeOptions & {
  status?: 'active' | 'all';
};

export type ListAiJobsResponse = {
  jobs: AiJobPublicSummary[];
};

export type GetAiJobResponse = {
  job: AiJobPublicSummary;
};

export type CancelAiJobResponse = {
  ok: boolean;
  job: AiJobPublicSummary;
};

export type AsyncAcceptedAiJobPayload = {
  accepted: true;
  deduplicated?: boolean;
  job: AiJobPublicSummary;
};

export type ParsedAiActionResponse<TSync> =
  | {
      kind: 'async';
      accepted: true;
      deduplicated: boolean;
      job: AiJobPublicSummary;
    }
  | {
      kind: 'sync';
      data: TSync;
    };

export type SelectionToDiagramRequestPayload = {
  text: string;
  language?: string;
  diagramType?: 'flowchart' | 'sequence' | 'mindmap';
  workspaceId?: string;
  projectId?: string;
  boardId?: string;
  boardOwnerId?: string;
  shareToken?: string;
  preferDraft?: boolean;
};

export class AiJobApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly payload?: Record<string, unknown>;

  constructor(
    message: string,
    options: {
      status: number;
      code?: string;
      payload?: Record<string, unknown>;
    },
  ) {
    super(message);
    this.name = 'AiJobApiError';
    this.status = options.status;
    this.code = options.code;
    this.payload = options.payload;
  }
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function resolveApiBase(apiEndpoint?: string): string {
  const trimmed = apiEndpoint?.trim().replace(/\/+$/, '');
  return trimmed || '/api';
}

function appendQueryParams(path: string, params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value && value.trim()) {
      search.set(key, value.trim());
    }
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/**
 * Builds cross-org safe headers for AI Job REST & async Channel 2 requests:
 * - Attaches `X-AI-Execution-Mode: async` and `Idempotency-Key` when `asyncMode` is enabled.
 * - Always attaches `X-Share-Token` when present.
 * - NEVER places a foreign `boardOwnerId` into `X-Workspace-Id`.
 * - Only sends `X-Workspace-Id` when caller is acting inside their own Clerk Organization.
 */
export function buildAiJobRequestHeaders(options: {
  callerOrgId?: string | null;
  boardOwnerId?: string;
  shareToken?: string;
  bearerToken?: string | null;
  withJson?: boolean;
  asyncMode?: boolean;
  idempotencyKey?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {};
  if (options.withJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.bearerToken && options.bearerToken.trim()) {
    headers.Authorization = `Bearer ${options.bearerToken.trim()}`;
  }
  if (options.shareToken && options.shareToken.trim()) {
    headers['X-Share-Token'] = options.shareToken.trim();
  }
  const ownOrg = options.callerOrgId?.trim();
  const targetOwner = options.boardOwnerId?.trim();
  const isOwnOrgContext =
    Boolean(ownOrg && ownOrg !== 'default') && (!targetOwner || targetOwner === ownOrg);
  if (isOwnOrgContext && ownOrg) {
    headers['X-Workspace-Id'] = ownOrg;
  }
  if (options.asyncMode) {
    headers[AI_EXECUTION_MODE_HEADER] = 'async';
    headers[IDEMPOTENCY_KEY_HEADER] =
      options.idempotencyKey?.trim() || createIdempotencyKey();
  }
  return headers;
}

/**
 * Convenience builder for async Channel 2 AI action requests (`POST /boards/generate-content`,
 * `/boards/ai-cluster`, `/boards/ai-synthesize-article`, `/articles/ai-selection-to-diagram`,
 * `/articles/generate-document`, `/assets/generate-image`).
 */
export function buildAsyncAiHeaders(options: {
  callerOrgId?: string | null;
  boardOwnerId?: string;
  shareToken?: string;
  bearerToken?: string | null;
  idempotencyKey?: string;
}): Record<string, string> {
  return buildAiJobRequestHeaders({
    ...options,
    withJson: true,
    asyncMode: true,
  });
}

/**
 * Builds the request body for `POST /articles/ai-selection-to-diagram` (Audit Finding A7),
 * forwarding `boardId`, `boardOwnerId`, `shareToken`, and `preferDraft` alongside `text`,
 * `diagramType`, and `language`.
 */
export function buildSelectionToDiagramPayload(input: {
  text: string;
  language?: string;
  diagramType?: 'flowchart' | 'sequence' | 'mindmap';
  workspaceId?: string;
  projectId?: string;
  boardId?: string | null;
  boardOwnerId?: string | null;
  shareToken?: string | null;
  preferDraft?: boolean;
}): SelectionToDiagramRequestPayload {
  const payload: SelectionToDiagramRequestPayload = {
    text: input.text,
  };
  if (input.language) payload.language = input.language;
  if (input.diagramType) payload.diagramType = input.diagramType;
  if (input.workspaceId) payload.workspaceId = input.workspaceId;
  if (input.projectId) payload.projectId = input.projectId;
  if (input.boardId && input.boardId.trim()) payload.boardId = input.boardId.trim();
  if (input.boardOwnerId && input.boardOwnerId.trim()) {
    payload.boardOwnerId = input.boardOwnerId.trim();
  }
  if (input.shareToken && input.shareToken.trim()) {
    payload.shareToken = input.shareToken.trim();
  }
  if (typeof input.preferDraft === 'boolean') {
    payload.preferDraft = input.preferDraft;
  }
  return payload;
}

function isAiJobPublicSummaryLike(value: unknown): value is AiJobPublicSummary {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.jobId === 'string' &&
    candidate.jobId.length > 0 &&
    typeof candidate.taskType === 'string' &&
    typeof candidate.status === 'string'
  );
}

export function isAsyncAcceptedAiJobPayload(
  status: number,
  payload: unknown,
): payload is AsyncAcceptedAiJobPayload {
  if (!payload || typeof payload !== 'object') return false;
  const candidate = payload as Record<string, unknown>;
  if (!isAiJobPublicSummaryLike(candidate.job)) return false;
  return status === 202 || candidate.accepted === true;
}

/**
 * Parses a Channel 2 AI action HTTP response, transparently supporting BOTH:
 * - `202 Accepted` `{ accepted: true, deduplicated?, job }` (Durable Worker async mode)
 * - `200 OK` synchronous JSON (backward-compatible legacy / mock test handlers)
 */
export async function parseAiActionResponse<TSync>(
  response: Response,
): Promise<ParsedAiActionResponse<TSync>> {
  const payload = (await response.json()) as unknown;
  if (isAsyncAcceptedAiJobPayload(response.status, payload)) {
    return {
      kind: 'async',
      accepted: true,
      deduplicated: Boolean(payload.deduplicated),
      job: payload.job,
    };
  }
  return {
    kind: 'sync',
    data: payload as TSync,
  };
}

async function parseAiJobErrorResponse(response: Response): Promise<AiJobApiError> {
  let payload: Record<string, unknown> | undefined;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = undefined;
  }
  const code =
    typeof payload?.code === 'string'
      ? payload.code
      : typeof payload?.error === 'string'
        ? payload.error
        : undefined;
  const message =
    (typeof payload?.error === 'string' && payload.error.trim()) ||
    `AI Job API request failed (${response.status})`;
  return new AiJobApiError(message, {
    status: response.status,
    code,
    payload,
  });
}

async function requestAiJobJson<T>(
  options: AiJobApiScopeOptions,
  path: string,
  init: {
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    authMode?: 'required' | 'optional';
  } = {},
): Promise<T> {
  const base = resolveApiBase(options.apiEndpoint);
  const fetchFn = options.fetchImpl ?? fetch;
  let bearerToken: string | null = null;

  if (options.getToken) {
    bearerToken = await options.getToken();
    if ((!bearerToken || !bearerToken.trim()) && init.authMode === 'required' && !options.shareToken) {
      throw new AiJobApiError('Authentication token required', {
        status: 401,
        code: 'login_required',
      });
    }
  }

  const headers = buildAiJobRequestHeaders({
    callerOrgId: options.callerOrgId,
    boardOwnerId: options.boardOwnerId,
    shareToken: options.shareToken,
    bearerToken,
    withJson: init.body !== undefined,
  });

  const response = await fetchFn(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

  if (!response.ok) {
    throw await parseAiJobErrorResponse(response);
  }

  return (await response.json()) as T;
}

export async function listBoardActiveAiJobs(
  boardId: string,
  options: ListAiJobsOptions = {},
): Promise<ListAiJobsResponse> {
  const path = appendQueryParams(`/boards/${encodeURIComponent(boardId)}/ai-jobs`, {
    status: options.status ?? 'active',
    owner: options.boardOwnerId,
  });
  return requestAiJobJson<ListAiJobsResponse>(options, path, {
    method: 'GET',
    authMode: 'optional',
  });
}

export async function listOwnerActiveAiJobs(
  options: ListAiJobsOptions = {},
): Promise<ListAiJobsResponse> {
  const path = appendQueryParams('/ai-jobs', {
    status: options.status ?? 'active',
  });
  return requestAiJobJson<ListAiJobsResponse>(options, path, {
    method: 'GET',
    authMode: 'required',
  });
}

export async function getAiJob(
  jobId: string,
  options: AiJobApiScopeOptions = {},
): Promise<GetAiJobResponse> {
  const path = appendQueryParams(`/ai-jobs/${encodeURIComponent(jobId)}`, {
    owner: options.boardOwnerId,
  });
  return requestAiJobJson<GetAiJobResponse>(options, path, {
    method: 'GET',
    authMode: 'optional',
  });
}

export async function cancelAiJob(
  jobId: string,
  options: AiJobApiScopeOptions = {},
): Promise<CancelAiJobResponse> {
  const path = appendQueryParams(`/ai-jobs/${encodeURIComponent(jobId)}/cancel`, {
    owner: options.boardOwnerId,
  });
  return requestAiJobJson<CancelAiJobResponse>(options, path, {
    method: 'POST',
    authMode: 'required',
  });
}
