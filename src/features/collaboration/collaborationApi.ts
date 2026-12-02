import type {
  BoardMemberStatus,
  BoardRole,
  ShareLinkRole,
} from '@/types/collaboration';

export type BillingTier = 'free' | 'premium';

export type CollaborationEntitlements = {
  tier: BillingTier;
  isPremium: boolean;
  /** `null` represents unlimited concurrent editors (Premium). Free tier is capped at 3. */
  maxConcurrentEditors: number | null;
  /** `null` represents unlimited active AI drafts (Premium). Free tier is capped at 1. */
  maxActiveDrafts: number | null;
  /** Maximum visible & restorable board version checkpoints: 10 (Free) vs 50 (Premium). */
  maxVisibleVersions: number;
  /** Whether owners can invite external collaborators by email. */
  canInviteExternalCollaborators: boolean;
  /** Whether owners can create commenter/editor share links or set expiration on share links. */
  canCreatePrivilegedShareLinks: boolean;
};

export type CollaboratorMember = {
  memberId: string;
  boardOwnerId: string;
  boardId: string;
  memberUserId: string | null;
  invitedEmail: string | null;
  role: BoardRole;
  status: BoardMemberStatus;
  invitedBy: string;
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TieredShareLink = {
  linkId: string;
  boardOwnerId: string;
  boardId: string;
  shareToken: string;
  role: ShareLinkRole;
  enabled: boolean;
  requireAuth: boolean;
  includeArticles: boolean;
  expiresAt: string | null;
  revokedAt: string | null;
  createdBy: string;
  createdAt: string;
  sharePath: string | null;
};

export type ShareLinksByLevel = Record<ShareLinkRole, TieredShareLink | null>;

export type ShareLinkExpiryPreset = 'never' | '7d' | '30d';

export type BoardCollaboratorsResponse = {
  boardId: string;
  boardOwnerId: string;
  role: BoardRole;
  entitlements: CollaborationEntitlements;
  collaborators: CollaboratorMember[];
  shareLinks: ShareLinksByLevel;
  shareLinksList: TieredShareLink[];
};

export type SharedWithMeBoard = {
  boardId: string;
  boardOwnerId: string;
  name: string;
  role: BoardRole;
  status: BoardMemberStatus;
  memberId: string;
  invitedAt: string;
  acceptedAt: string | null;
  updatedAt: string;
};

export type ListSharedWithMeResponse = {
  boards: SharedWithMeBoard[];
};

export type InviteCollaboratorInput = {
  email?: string;
  role: BoardRole;
  memberUserId?: string;
  workspaceMember?: boolean;
  workspaceId?: string;
  boardOwnerId?: string;
  shareToken?: string;
};

export type InviteCollaboratorResponse = {
  collaborator: CollaboratorMember;
};

export type UpdateCollaboratorRoleInput = {
  role: BoardRole;
  workspaceId?: string;
  boardOwnerId?: string;
  shareToken?: string;
};

export type UpdateCollaboratorRoleResponse = {
  collaborator: CollaboratorMember;
};

export type RemoveCollaboratorResponse = {
  ok: true;
  memberId: string;
};

export type UpdateShareLinkInput = {
  role: ShareLinkRole;
  enabled: boolean;
  expiresAt?: string | null;
  includeArticles?: boolean;
  requireAuth?: boolean;
  workspaceId?: string;
  boardOwnerId?: string;
  shareToken?: string;
};

export type FlushBoardResponse = {
  ok: boolean;
  flushed?: boolean;
  revision?: number;
};

export type UpdateShareLinkResponse = {
  shareLink: TieredShareLink | null;
  role?: ShareLinkRole;
  enabled?: boolean;
};

export type ResetShareLinkResponse = {
  shareLink: TieredShareLink;
  previousLinkId: string | null;
};

export type ResolveShareLinkResponse = {
  ok: true;
  boardId: string;
  boardOwnerId: string;
  boardName: string;
  role: ShareLinkRole;
  linkId: string;
  requiresAuth: boolean;
  includeArticles: boolean;
  expiresAt: string | null;
  authenticated: boolean;
  canAccess: boolean;
  redirectPath: string;
};

export type BoardAccessVia =
  | 'owner_workspace'
  | 'explicit_member'
  | 'share_link'
  | 'public_share';

export type RequestWsTicketInput = {
  boardOwnerId?: string;
  shareToken?: string;
  publicShareId?: string;
  displayName?: string;
  avatarUrl?: string;
  workspaceId?: string;
};

export type RequestWsTicketResponse = {
  ticket: string;
  ticketId: string;
  wsPath: string;
  boardId: string;
  boardOwnerId: string;
  role: BoardRole;
  via: BoardAccessVia;
  shareLinkId: string | null;
  isAuthenticated: boolean;
  entitlements: CollaborationEntitlements;
  issuedAt: number;
  expiresAt: number;
};

export type CollaborationErrorCode =
  | 'upgrade_required'
  | 'forbidden'
  | 'invalid_role'
  | 'invalid_email'
  | 'last_owner_required'
  | 'invalid_expiry'
  | 'share_link_invalid'
  | 'share_link_revoked'
  | 'share_link_expired'
  | 'board_not_found'
  | 'login_required'
  | (string & {});

export type CollaborationErrorPayload = {
  error?: string;
  code?: CollaborationErrorCode;
  feature?: string;
  entitlements?: CollaborationEntitlements;
  requiredRole?: BoardRole;
  requiresAuth?: boolean;
  role?: ShareLinkRole;
  boardId?: string;
  boardOwnerId?: string;
};

export class CollaborationApiError extends Error {
  readonly status: number;
  readonly code?: CollaborationErrorCode;
  readonly feature?: string;
  readonly entitlements?: CollaborationEntitlements;
  readonly requiredRole?: BoardRole;
  readonly payload?: CollaborationErrorPayload;

  constructor(
    message: string,
    options: {
      status: number;
      code?: CollaborationErrorCode;
      feature?: string;
      entitlements?: CollaborationEntitlements;
      requiredRole?: BoardRole;
      payload?: CollaborationErrorPayload;
    },
  ) {
    super(message);
    this.name = 'CollaborationApiError';
    this.status = options.status;
    this.code = options.code;
    this.feature = options.feature;
    this.entitlements = options.entitlements;
    this.requiredRole = options.requiredRole;
    this.payload = options.payload;
  }
}

export function isUpgradeRequiredError(error: unknown): error is CollaborationApiError {
  return (
    error instanceof CollaborationApiError &&
    (error.code === 'upgrade_required' || error.status === 402)
  );
}

export type CollaborationApiClientOptions = {
  apiEndpoint?: string;
  getToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
};

export type BoardScopeParams = {
  workspaceId?: string;
  boardOwnerId?: string;
  shareToken?: string;
};

function buildScopeHeaders(scope: { shareToken?: string }): Record<string, string> {
  const headers: Record<string, string> = {};
  if (scope.shareToken && scope.shareToken.trim()) {
    headers['X-Share-Token'] = scope.shareToken.trim();
  }
  return headers;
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

async function parseErrorResponse(response: Response): Promise<CollaborationApiError> {
  let payload: CollaborationErrorPayload | undefined;
  try {
    payload = (await response.json()) as CollaborationErrorPayload;
  } catch {
    payload = undefined;
  }

  const message =
    (typeof payload?.error === 'string' && payload.error.trim()) ||
    `Collaboration API request failed (${response.status})`;

  return new CollaborationApiError(message, {
    status: response.status,
    code: payload?.code,
    feature: payload?.feature,
    entitlements: payload?.entitlements,
    requiredRole: payload?.requiredRole,
    payload,
  });
}

async function requestJson<T>(
  options: CollaborationApiClientOptions,
  path: string,
  init: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: Record<string, unknown>;
    authMode?: 'required' | 'optional';
    headers?: Record<string, string>;
  } = {},
): Promise<T> {
  const base = resolveApiBase(options.apiEndpoint);
  const fetchFn = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    ...(init.headers ?? {}),
  };

  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (options.getToken) {
    const token = await options.getToken();
    if (token && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    } else if (init.authMode === 'required') {
      throw new CollaborationApiError('Authentication token required', {
        status: 401,
        code: 'login_required',
      });
    }
  }

  const response = await fetchFn(`${base}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return (await response.json()) as T;
}

export function buildShareLinkExpiryIso(
  preset: ShareLinkExpiryPreset,
  now: Date = new Date(),
): string | null {
  if (preset === 'never') return null;
  const days = preset === '7d' ? 7 : 30;
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

export function detectShareLinkExpiryPreset(
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): ShareLinkExpiryPreset {
  if (!expiresAt) return 'never';
  const target = new Date(expiresAt).getTime();
  if (Number.isNaN(target)) return 'never';
  const remainingDays = (target - now.getTime()) / (24 * 60 * 60 * 1000);
  if (remainingDays <= 14) return '7d';
  return '30d';
}

export async function listSharedWithMeBoards(
  options: CollaborationApiClientOptions,
  workspaceId?: string,
): Promise<ListSharedWithMeResponse> {
  const path = appendQueryParams('/boards/shared-with-me', { workspaceId });
  return requestJson<ListSharedWithMeResponse>(options, path, {
    method: 'GET',
    authMode: 'required',
  });
}

export async function fetchBoardCollaborators(
  options: CollaborationApiClientOptions,
  boardId: string,
  scope: BoardScopeParams = {},
): Promise<BoardCollaboratorsResponse> {
  const path = appendQueryParams(`/boards/${encodeURIComponent(boardId)}/collaborators`, {
    workspaceId: scope.workspaceId,
    boardOwnerId: scope.boardOwnerId,
  });
  return requestJson<BoardCollaboratorsResponse>(options, path, {
    method: 'GET',
    authMode: 'required',
    headers: buildScopeHeaders(scope),
  });
}

export async function inviteBoardCollaborator(
  options: CollaborationApiClientOptions,
  boardId: string,
  input: InviteCollaboratorInput,
): Promise<InviteCollaboratorResponse> {
  return requestJson<InviteCollaboratorResponse>(
    options,
    `/boards/${encodeURIComponent(boardId)}/collaborators`,
    {
      method: 'POST',
      authMode: 'required',
      headers: buildScopeHeaders(input),
      body: {
        ...(input.email !== undefined ? { email: input.email } : {}),
        role: input.role,
        ...(input.memberUserId !== undefined ? { memberUserId: input.memberUserId } : {}),
        ...(input.workspaceMember !== undefined ? { workspaceMember: input.workspaceMember } : {}),
        ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
        ...(input.boardOwnerId !== undefined ? { boardOwnerId: input.boardOwnerId } : {}),
      },
    },
  );
}

export async function updateBoardCollaboratorRole(
  options: CollaborationApiClientOptions,
  boardId: string,
  memberId: string,
  input: UpdateCollaboratorRoleInput,
): Promise<UpdateCollaboratorRoleResponse> {
  return requestJson<UpdateCollaboratorRoleResponse>(
    options,
    `/boards/${encodeURIComponent(boardId)}/collaborators/${encodeURIComponent(memberId)}`,
    {
      method: 'PATCH',
      authMode: 'required',
      headers: buildScopeHeaders(input),
      body: {
        role: input.role,
        ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
        ...(input.boardOwnerId !== undefined ? { boardOwnerId: input.boardOwnerId } : {}),
      },
    },
  );
}

export async function removeBoardCollaborator(
  options: CollaborationApiClientOptions,
  boardId: string,
  memberId: string,
  scope: BoardScopeParams = {},
): Promise<RemoveCollaboratorResponse> {
  const path = appendQueryParams(
    `/boards/${encodeURIComponent(boardId)}/collaborators/${encodeURIComponent(memberId)}`,
    {
      workspaceId: scope.workspaceId,
      boardOwnerId: scope.boardOwnerId,
    },
  );
  return requestJson<RemoveCollaboratorResponse>(options, path, {
    method: 'DELETE',
    authMode: 'required',
    headers: buildScopeHeaders(scope),
  });
}

export async function updateBoardShareLink(
  options: CollaborationApiClientOptions,
  boardId: string,
  input: UpdateShareLinkInput,
): Promise<UpdateShareLinkResponse> {
  return requestJson<UpdateShareLinkResponse>(
    options,
    `/boards/${encodeURIComponent(boardId)}/share-links`,
    {
      method: 'PUT',
      authMode: 'required',
      headers: buildScopeHeaders(input),
      body: {
        role: input.role,
        enabled: input.enabled,
        ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
        ...(input.includeArticles !== undefined ? { includeArticles: input.includeArticles } : {}),
        ...(input.requireAuth !== undefined ? { requireAuth: input.requireAuth } : {}),
        ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
        ...(input.boardOwnerId !== undefined ? { boardOwnerId: input.boardOwnerId } : {}),
      },
    },
  );
}

export async function resetBoardShareLink(
  options: CollaborationApiClientOptions,
  boardId: string,
  level: ShareLinkRole,
  scope: BoardScopeParams = {},
): Promise<ResetShareLinkResponse> {
  return requestJson<ResetShareLinkResponse>(
    options,
    `/boards/${encodeURIComponent(boardId)}/share-links/${encodeURIComponent(level)}/reset`,
    {
      method: 'POST',
      authMode: 'required',
      headers: buildScopeHeaders(scope),
      body: {
        ...(scope.workspaceId !== undefined ? { workspaceId: scope.workspaceId } : {}),
        ...(scope.boardOwnerId !== undefined ? { boardOwnerId: scope.boardOwnerId } : {}),
      },
    },
  );
}

export async function flushBoard(
  options: CollaborationApiClientOptions,
  boardId: string,
  scope: BoardScopeParams = {},
): Promise<FlushBoardResponse> {
  return requestJson<FlushBoardResponse>(
    options,
    `/boards/${encodeURIComponent(boardId)}/flush`,
    {
      method: 'POST',
      authMode: 'optional',
      headers: buildScopeHeaders(scope),
      body: {
        ...(scope.workspaceId !== undefined ? { workspaceId: scope.workspaceId } : {}),
        ...(scope.boardOwnerId !== undefined ? { boardOwnerId: scope.boardOwnerId } : {}),
        ...(scope.shareToken !== undefined ? { shareToken: scope.shareToken } : {}),
      },
    },
  );
}

export async function resolveShareLink(
  options: CollaborationApiClientOptions,
  token: string,
): Promise<ResolveShareLinkResponse> {
  return requestJson<ResolveShareLinkResponse>(
    options,
    `/share-links/${encodeURIComponent(token)}/resolve`,
    {
      method: 'GET',
      authMode: 'optional',
    },
  );
}

export async function redeemShareLink(
  options: CollaborationApiClientOptions,
  token: string,
): Promise<ResolveShareLinkResponse> {
  return requestJson<ResolveShareLinkResponse>(
    options,
    `/share-links/${encodeURIComponent(token)}/redeem`,
    {
      method: 'POST',
      authMode: 'optional',
    },
  );
}

export async function requestBoardWsTicket(
  options: CollaborationApiClientOptions,
  boardId: string,
  input: RequestWsTicketInput = {},
): Promise<RequestWsTicketResponse> {
  return requestJson<RequestWsTicketResponse>(
    options,
    `/boards/${encodeURIComponent(boardId)}/ws-ticket`,
    {
      method: 'POST',
      authMode: 'optional',
      headers: buildScopeHeaders(input),
      body: {
        ...(input.boardOwnerId !== undefined ? { boardOwnerId: input.boardOwnerId } : {}),
        ...(input.shareToken !== undefined ? { shareToken: input.shareToken } : {}),
        ...(input.publicShareId !== undefined ? { publicShareId: input.publicShareId } : {}),
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.avatarUrl !== undefined ? { avatarUrl: input.avatarUrl } : {}),
        ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
      },
    },
  );
}

export type CollaborationApiClient = {
  listSharedWithMeBoards: (workspaceId?: string) => Promise<ListSharedWithMeResponse>;
  fetchCollaborators: (
    boardId: string,
    scope?: BoardScopeParams,
  ) => Promise<BoardCollaboratorsResponse>;
  inviteCollaborator: (
    boardId: string,
    input: InviteCollaboratorInput,
  ) => Promise<InviteCollaboratorResponse>;
  updateCollaboratorRole: (
    boardId: string,
    memberId: string,
    input: UpdateCollaboratorRoleInput,
  ) => Promise<UpdateCollaboratorRoleResponse>;
  removeCollaborator: (
    boardId: string,
    memberId: string,
    scope?: BoardScopeParams,
  ) => Promise<RemoveCollaboratorResponse>;
  updateShareLink: (
    boardId: string,
    input: UpdateShareLinkInput,
  ) => Promise<UpdateShareLinkResponse>;
  resetShareLink: (
    boardId: string,
    level: ShareLinkRole,
    scope?: BoardScopeParams,
  ) => Promise<ResetShareLinkResponse>;
  flushBoard: (
    boardId: string,
    scope?: BoardScopeParams,
  ) => Promise<FlushBoardResponse>;
  resolveShareLink: (token: string) => Promise<ResolveShareLinkResponse>;
  redeemShareLink: (token: string) => Promise<ResolveShareLinkResponse>;
  requestWsTicket: (
    boardId: string,
    input?: RequestWsTicketInput,
  ) => Promise<RequestWsTicketResponse>;
};

export function createCollaborationApiClient(
  options: CollaborationApiClientOptions = {},
): CollaborationApiClient {
  return {
    listSharedWithMeBoards: (workspaceId) => listSharedWithMeBoards(options, workspaceId),
    fetchCollaborators: (boardId, scope) => fetchBoardCollaborators(options, boardId, scope),
    inviteCollaborator: (boardId, input) => inviteBoardCollaborator(options, boardId, input),
    updateCollaboratorRole: (boardId, memberId, input) =>
      updateBoardCollaboratorRole(options, boardId, memberId, input),
    removeCollaborator: (boardId, memberId, scope) =>
      removeBoardCollaborator(options, boardId, memberId, scope),
    updateShareLink: (boardId, input) => updateBoardShareLink(options, boardId, input),
    resetShareLink: (boardId, level, scope) => resetBoardShareLink(options, boardId, level, scope),
    flushBoard: (boardId, scope) => flushBoard(options, boardId, scope),
    resolveShareLink: (token) => resolveShareLink(options, token),
    redeemShareLink: (token) => redeemShareLink(options, token),
    requestWsTicket: (boardId, input) => requestBoardWsTicket(options, boardId, input),
  };
}
