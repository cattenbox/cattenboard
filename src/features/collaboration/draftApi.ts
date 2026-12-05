import type { AiJobPublicSummary } from '../../../shared/aiJobs';
import type { BoardSnapshot, BoardVersionSummary } from '@/types';
import type {
  ArticleDraftDiffEntry,
  BoardDraftDetail,
  BoardDraftSummary,
  DraftActorType,
  DraftChangeSummary,
  DraftConflictResolution,
  DraftStatus,
  DraftThreeWayDiffResult,
} from '@/types/drafts';

export type DraftApiScopeOptions = {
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

export type ListBoardDraftsOptions = DraftApiScopeOptions & {
  status?: 'active' | 'all' | DraftStatus;
};

export type ListBoardDraftsResponse = {
  drafts: BoardDraftSummary[];
  activeDraftCount: number;
  maxActiveDrafts: number | null;
};

export type GetBoardDraftResponse = {
  draft: BoardDraftDetail;
};

export type CreateBoardDraftPayload = {
  title?: string;
  summary?: string;
  status?: DraftStatus;
  actorType?: DraftActorType;
  actorName?: string;
  baseRevision?: number;
  baseSnapshot?: { shapes: unknown[]; title?: string };
  draftSnapshot: { shapes: unknown[]; title?: string };
  articleDiffs?: ArticleDraftDiffEntry[] | null;
  layoutReport?: unknown | null;
};

export type CreateBoardDraftResponse = {
  draft: BoardDraftDetail;
  activeDraftCount?: number;
  maxActiveDrafts?: number | null;
};

export type UpdateBoardDraftPayload = {
  title?: string;
  summary?: string;
  status?: DraftStatus;
  draftSnapshot?: { shapes: unknown[]; title?: string };
  articleDiffs?: ArticleDraftDiffEntry[] | null;
  layoutReport?: unknown | null;
};

export type UpdateBoardDraftResponse = {
  draft: BoardDraftDetail;
};

export type MergeBoardDraftPayload = {
  acceptedShapeIds?: string[];
  excludedShapeIds?: string[];
  conflictResolutions?: Record<string, DraftConflictResolution>;
  acceptedArticleIds?: string[];
};

export type MergeBoardDraftResponse = {
  ok?: boolean;
  draft: BoardDraftSummary;
  revision?: number;
  versionId?: string;
  mergedVersionId?: string | null;
  version?: BoardVersionSummary | null;
  appliedSummary?: DraftChangeSummary;
  snapshot?: BoardSnapshot;
  activeDraftCount?: number;
};

export type RejectBoardDraftPayload = {
  reviewNote?: string;
  discard?: boolean;
};

export type RejectBoardDraftResponse = {
  ok?: boolean;
  draft: BoardDraftSummary;
  activeDraftCount?: number;
  resumedJob?: AiJobPublicSummary | null;
  autoRevisionExhausted?: boolean;
};

export type DeleteBoardDraftResponse = {
  ok: true;
  draftId: string;
  draft?: BoardDraftSummary;
  activeDraftCount?: number;
};

export type DraftApiErrorCode =
  | 'draft_limit_reached'
  | 'unresolved_draft_conflicts'
  | 'forbidden'
  | 'login_required'
  | 'not_found'
  | 'invalid_draft_status'
  | (string & {});

export type DraftApiErrorPayload = {
  error?: string;
  code?: DraftApiErrorCode;
  diffPlan?: DraftThreeWayDiffResult;
  activeDraftCount?: number;
  maxActiveDrafts?: number | null;
  unresolvedConflictIds?: string[];
};

export class DraftApiError extends Error {
  readonly status: number;
  readonly code?: DraftApiErrorCode;
  readonly diffPlan?: DraftThreeWayDiffResult;
  readonly activeDraftCount?: number;
  readonly maxActiveDrafts?: number | null;
  readonly payload?: DraftApiErrorPayload;

  constructor(
    message: string,
    options: {
      status: number;
      code?: DraftApiErrorCode;
      diffPlan?: DraftThreeWayDiffResult;
      activeDraftCount?: number;
      maxActiveDrafts?: number | null;
      payload?: DraftApiErrorPayload;
    },
  ) {
    super(message);
    this.name = 'DraftApiError';
    this.status = options.status;
    this.code = options.code;
    this.diffPlan = options.diffPlan;
    this.activeDraftCount = options.activeDraftCount;
    this.maxActiveDrafts = options.maxActiveDrafts;
    this.payload = options.payload;
  }
}

export function isDraftLimitReachedError(error: unknown): error is DraftApiError {
  return (
    error instanceof DraftApiError &&
    (error.code === 'draft_limit_reached' ||
      error.payload?.error === 'draft_limit_reached' ||
      error.status === 402)
  );
}

export function isUnresolvedConflictsError(error: unknown): error is DraftApiError {
  return (
    error instanceof DraftApiError &&
    (error.code === 'unresolved_draft_conflicts' ||
      error.payload?.error === 'unresolved_draft_conflicts' ||
      (error.status === 409 && Boolean(error.diffPlan)))
  );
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
 * Builds cross-org safe headers for Draft REST requests:
 * - Always attaches `X-Share-Token` when present.
 * - NEVER places a foreign `boardOwnerId` into `X-Workspace-Id`.
 * - Only sends `X-Workspace-Id` when caller is acting inside their own Clerk Organization.
 */
export function buildDraftRequestHeaders(options: {
  callerOrgId?: string | null;
  boardOwnerId?: string;
  shareToken?: string;
  bearerToken?: string | null;
  withJson?: boolean;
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
  return headers;
}

async function parseDraftErrorResponse(response: Response): Promise<DraftApiError> {
  let payload: DraftApiErrorPayload | undefined;
  try {
    payload = (await response.json()) as DraftApiErrorPayload;
  } catch {
    payload = undefined;
  }

  const code =
    payload?.code ??
    (payload?.error === 'draft_limit_reached'
      ? 'draft_limit_reached'
      : payload?.error === 'unresolved_draft_conflicts'
        ? 'unresolved_draft_conflicts'
        : undefined);

  const message =
    (typeof payload?.error === 'string' && payload.error.trim()) ||
    `Draft API request failed (${response.status})`;

  return new DraftApiError(message, {
    status: response.status,
    code,
    diffPlan: payload?.diffPlan,
    activeDraftCount: payload?.activeDraftCount,
    maxActiveDrafts: payload?.maxActiveDrafts,
    payload,
  });
}

async function requestDraftJson<T>(
  options: DraftApiScopeOptions,
  path: string,
  init: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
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
      throw new DraftApiError('Authentication token required', {
        status: 401,
        code: 'login_required',
      });
    }
  }

  const headers = buildDraftRequestHeaders({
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
    throw await parseDraftErrorResponse(response);
  }

  return (await response.json()) as T;
}

export async function listBoardDrafts(
  boardId: string,
  options: ListBoardDraftsOptions = {},
): Promise<ListBoardDraftsResponse> {
  const path = appendQueryParams(`/boards/${encodeURIComponent(boardId)}/drafts`, {
    status: options.status ?? 'active',
    owner: options.boardOwnerId,
  });
  return requestDraftJson<ListBoardDraftsResponse>(options, path, {
    method: 'GET',
    authMode: 'optional',
  });
}

export async function getBoardDraft(
  boardId: string,
  draftId: string,
  options: DraftApiScopeOptions = {},
): Promise<GetBoardDraftResponse> {
  const path = appendQueryParams(
    `/boards/${encodeURIComponent(boardId)}/drafts/${encodeURIComponent(draftId)}`,
    {
      owner: options.boardOwnerId,
    },
  );
  return requestDraftJson<GetBoardDraftResponse>(options, path, {
    method: 'GET',
    authMode: 'optional',
  });
}

export async function createBoardDraft(
  boardId: string,
  payload: CreateBoardDraftPayload,
  options: DraftApiScopeOptions = {},
): Promise<CreateBoardDraftResponse> {
  const path = appendQueryParams(`/boards/${encodeURIComponent(boardId)}/drafts`, {
    owner: options.boardOwnerId,
  });
  return requestDraftJson<CreateBoardDraftResponse>(options, path, {
    method: 'POST',
    authMode: 'required',
    body: {
      ...payload,
      ...(options.boardOwnerId ? { boardOwnerId: options.boardOwnerId } : {}),
    },
  });
}

export async function updateBoardDraft(
  boardId: string,
  draftId: string,
  payload: UpdateBoardDraftPayload,
  options: DraftApiScopeOptions = {},
): Promise<UpdateBoardDraftResponse> {
  const path = appendQueryParams(
    `/boards/${encodeURIComponent(boardId)}/drafts/${encodeURIComponent(draftId)}`,
    {
      owner: options.boardOwnerId,
    },
  );
  return requestDraftJson<UpdateBoardDraftResponse>(options, path, {
    method: 'PATCH',
    authMode: 'required',
    body: {
      ...payload,
      ...(options.boardOwnerId ? { boardOwnerId: options.boardOwnerId } : {}),
    },
  });
}

export async function mergeBoardDraft(
  boardId: string,
  draftId: string,
  payload: MergeBoardDraftPayload = {},
  options: DraftApiScopeOptions = {},
): Promise<MergeBoardDraftResponse> {
  const path = appendQueryParams(
    `/boards/${encodeURIComponent(boardId)}/drafts/${encodeURIComponent(draftId)}/merge`,
    {
      owner: options.boardOwnerId,
    },
  );
  return requestDraftJson<MergeBoardDraftResponse>(options, path, {
    method: 'POST',
    authMode: 'required',
    body: {
      ...(options.boardOwnerId ? { boardOwnerId: options.boardOwnerId } : {}),
      ...(payload.acceptedShapeIds !== undefined ? { acceptedShapeIds: payload.acceptedShapeIds } : {}),
      ...(payload.excludedShapeIds !== undefined ? { excludedShapeIds: payload.excludedShapeIds } : {}),
      ...(payload.conflictResolutions !== undefined
        ? { conflictResolutions: payload.conflictResolutions }
        : {}),
      ...(payload.acceptedArticleIds !== undefined
        ? { acceptedArticleIds: payload.acceptedArticleIds }
        : {}),
    },
  });
}

export async function rejectBoardDraft(
  boardId: string,
  draftId: string,
  payload: RejectBoardDraftPayload,
  options: DraftApiScopeOptions = {},
): Promise<RejectBoardDraftResponse> {
  const path = appendQueryParams(
    `/boards/${encodeURIComponent(boardId)}/drafts/${encodeURIComponent(draftId)}/reject`,
    {
      owner: options.boardOwnerId,
    },
  );
  return requestDraftJson<RejectBoardDraftResponse>(options, path, {
    method: 'POST',
    authMode: 'required',
    body: {
      ...(options.boardOwnerId ? { boardOwnerId: options.boardOwnerId } : {}),
      ...(payload.reviewNote !== undefined ? { reviewNote: payload.reviewNote } : {}),
      discard: Boolean(payload.discard),
    },
  });
}

export async function deleteBoardDraft(
  boardId: string,
  draftId: string,
  options: DraftApiScopeOptions = {},
): Promise<DeleteBoardDraftResponse> {
  const path = appendQueryParams(
    `/boards/${encodeURIComponent(boardId)}/drafts/${encodeURIComponent(draftId)}`,
    {
      owner: options.boardOwnerId,
    },
  );
  return requestDraftJson<DeleteBoardDraftResponse>(options, path, {
    method: 'DELETE',
    authMode: 'required',
  });
}

export function createDraftApiClient(baseOptions: DraftApiScopeOptions = {}) {
  return {
    listBoardDrafts: (boardId: string, opts: ListBoardDraftsOptions = {}) =>
      listBoardDrafts(boardId, { ...baseOptions, ...opts }),
    getBoardDraft: (boardId: string, draftId: string, opts: DraftApiScopeOptions = {}) =>
      getBoardDraft(boardId, draftId, { ...baseOptions, ...opts }),
    createBoardDraft: (
      boardId: string,
      payload: CreateBoardDraftPayload,
      opts: DraftApiScopeOptions = {},
    ) => createBoardDraft(boardId, payload, { ...baseOptions, ...opts }),
    updateBoardDraft: (
      boardId: string,
      draftId: string,
      payload: UpdateBoardDraftPayload,
      opts: DraftApiScopeOptions = {},
    ) => updateBoardDraft(boardId, draftId, payload, { ...baseOptions, ...opts }),
    mergeBoardDraft: (
      boardId: string,
      draftId: string,
      payload: MergeBoardDraftPayload = {},
      opts: DraftApiScopeOptions = {},
    ) => mergeBoardDraft(boardId, draftId, payload, { ...baseOptions, ...opts }),
    rejectBoardDraft: (
      boardId: string,
      draftId: string,
      payload: RejectBoardDraftPayload,
      opts: DraftApiScopeOptions = {},
    ) => rejectBoardDraft(boardId, draftId, payload, { ...baseOptions, ...opts }),
    deleteBoardDraft: (boardId: string, draftId: string, opts: DraftApiScopeOptions = {}) =>
      deleteBoardDraft(boardId, draftId, { ...baseOptions, ...opts }),
  };
}
