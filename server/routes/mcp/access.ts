import { canEditBoard, type BoardRole, type DraftActorType } from '../../../shared/collaboration';
import { canPerformBoardAction, type BoardAccessService, type ResolveBoardAccessResult } from '../../boardAccess';
import type { BoardDraftRecord, BoardDraftService } from '../../boardDrafts';
import { buildRlsContextFromAuth, type DbRlsContext } from '../../db/rls';
import { resolveScopeDefaultBoardRole, type AuthScope } from '../../lib/auth';
import { evaluateMcpWriteDraftPolicy } from '../../lib/draftPolicy';
import { extractShapesFromSnapshot } from '../../lib/draftMerge';
import type { CollaborationRoomManager } from '../../collaboration/roomManager';
import { normalizeBoardId } from '../../lib/validation';
import type { McpWorkspaceBackend } from './backend';

export type McpRbacContext = {
  accessService?: BoardAccessService;
  findWorkspaceDefaultMemberRole?: (ownerId: string, workspaceId: string) => Promise<BoardRole>;
  draftService: BoardDraftService;
  roomManager: CollaborationRoomManager;
  getMaxActiveDrafts: (boardOwnerId: string, access?: Extract<ResolveBoardAccessResult, { ok: true }>) => Promise<number | null>;
};

export function resolveMcpWritePolicy(
  scope: AuthScope,
  rbac: McpRbacContext,
  ownerId: string,
  boardId: string,
  forceDraft: boolean,
) {
  return evaluateMcpWriteDraftPolicy({
    isNewBoardCreation: false,
    activeHumanPeers: rbac.roomManager.getActiveHumanPeerCount(ownerId, boardId),
    allowDirectWrite: scope.authType !== 'api_token' || scope.apiTokenAllowDirectWrite === true,
    forceDraft,
  });
}

export function buildMcpDraftRlsCtx(
  scope: AuthScope,
  boardOwnerId: string,
  access?: Extract<ResolveBoardAccessResult, { ok: true }>,
): DbRlsContext {
  if (scope.authType === 'api_token') {
    if (boardOwnerId !== scope.dataOwnerId) {
      throw new Error('Forbidden: API token cannot access another workspace');
    }
    return {
      ownerId: scope.dataOwnerId,
      actorUserId: scope.actorUserId,
      systemBypass: true,
    };
  }
  return buildRlsContextFromAuth(scope, {
    ownerId: boardOwnerId,
    orgRole: access?.role,
  });
}

export function resolveMcpDraftActor(scope: AuthScope): {
  actorType: DraftActorType;
  actorUserId: string;
  actorName: string;
} {
  if (scope.authType === 'api_token') {
    return {
      actorType: 'mcp_agent',
      actorUserId: scope.actorUserId,
      actorName: scope.apiTokenName || scope.actorName || 'MCP Agent',
    };
  }
  return {
    actorType: 'human',
    actorUserId: scope.actorUserId,
    actorName: scope.actorName || 'Member',
  };
}

async function resolveMcpFallbackRole(
  scope: AuthScope,
  rbac: McpRbacContext,
): Promise<BoardRole> {
  const defaultRole =
    scope.orgId && rbac.findWorkspaceDefaultMemberRole
      ? await rbac.findWorkspaceDefaultMemberRole(scope.dataOwnerId, scope.workspaceId)
      : ('editor' as BoardRole);
  return resolveScopeDefaultBoardRole(scope, defaultRole);
}

export async function checkMcpWorkspaceWrite(
  scope: AuthScope,
  rbac: McpRbacContext,
  options: { allowDraftToken?: boolean } = {},
): Promise<string | null> {
  if (!options.allowDraftToken && scope.authType === 'api_token' && scope.apiTokenAllowDirectWrite === false) {
    return 'Forbidden: direct write is disabled for this API token';
  }
  const effectiveRole = await resolveMcpFallbackRole(scope, rbac);
  if (!canEditBoard(effectiveRole)) {
    return 'Forbidden: write permission required';
  }
  return null;
}

export async function checkMcpBoardAction(
  scope: AuthScope,
  boardId: string,
  action: 'view' | 'edit',
  rbac: McpRbacContext,
  options: {
    allowDraftToken?: boolean;
    boardOwnerId?: string;
    requireExistingBoard?: boolean;
  } = {},
): Promise<{ error: string | null; access?: Extract<ResolveBoardAccessResult, { ok: true }> }> {
  if (action === 'edit' && !options.allowDraftToken) {
    if (scope.authType === 'api_token' && scope.apiTokenAllowDirectWrite === false) {
      return { error: 'Forbidden: direct write is disabled for this API token' };
    }
  }
  const explicitOwnerId =
    typeof options.boardOwnerId === 'string' && options.boardOwnerId.trim()
      ? options.boardOwnerId.trim()
      : undefined;

  if (scope.authType === 'api_token') {
    if (explicitOwnerId && explicitOwnerId !== scope.dataOwnerId) {
      return {
        error:
          'Forbidden: API token is strictly scoped to its workspace and cannot access another workspace',
      };
    }
  }

  // Workspace API tokens MUST always pin requestedOwnerId to scope.dataOwnerId (never undefined)
  // so resolveBoardAccess cannot fall back via listMembersForActor to a collaborator board in another workspace.
  const requestedOwnerId =
    scope.authType === 'api_token' ? scope.dataOwnerId : explicitOwnerId;

  if (rbac.accessService) {
    const access = await rbac.accessService.resolveBoardAccess({
      boardId,
      actor: scope,
      requestedOwnerId,
    });
    if (!access.ok) {
      if (access.code === 'board_not_found') {
        if (options.requireExistingBoard) {
          return { error: `Board "${boardId}" not found` };
        }
        const err = action === 'edit' ? await checkMcpWorkspaceWrite(scope, rbac, options) : null;
        return { error: err };
      }
      return { error: `Forbidden: ${access.error}` };
    }
    if (scope.authType === 'api_token' && access.boardOwnerId !== scope.dataOwnerId) {
      return {
        error: 'Forbidden: API token is strictly scoped to its workspace',
      };
    }
    if (!canPerformBoardAction(access.role, action)) {
      return { error: `Forbidden: ${action} permission required on board "${boardId}"` };
    }
    return { error: null, access };
  }

  if (requestedOwnerId && requestedOwnerId !== scope.dataOwnerId) {
    return { error: 'Forbidden: cross-tenant board access denied' };
  }
  if (action === 'edit') {
    return { error: await checkMcpWorkspaceWrite(scope, rbac, options) };
  }
  return { error: null };
}

type LoadedMcpBoard = {
  boardId: string;
  boardOwnerId: string;
  workspaceId: string;
  projectId: string;
  name: string;
  snapshot: Record<string, unknown>;
  revision: number;
  updatedAt: Date;
  source: 'live_room' | 'board_snapshot';
};

export async function loadMcpAuthoritativeBoard(params: {
  scope: AuthScope;
  boardId: string;
  backend: McpWorkspaceBackend;
  rbac: McpRbacContext;
  access?: Extract<ResolveBoardAccessResult, { ok: true }>;
}): Promise<LoadedMcpBoard | null> {
  const { scope, boardId, backend, rbac, access } = params;
  const targetOwnerId = access?.boardOwnerId ?? scope.dataOwnerId;

  let stored: {
    workspaceId: string;
    projectId: string;
    name: string;
    snapshot: Record<string, unknown>;
    revision: number;
    updatedAt: Date;
  } | null = null;

  if (access?.board) {
    const rawSnap =
      access.board.snapshot && typeof access.board.snapshot === 'object' && !Array.isArray(access.board.snapshot)
        ? (access.board.snapshot as Record<string, unknown>)
        : { version: 1, boardId, name: access.board.name, shapes: [] };
    stored = {
      workspaceId: access.workspaceId,
      projectId: access.projectId,
      name: access.board.name,
      snapshot: rawSnap,
      revision: access.board.revision,
      updatedAt: access.board.updatedAt,
    };
  } else {
    const fromBackend = await backend.getBoard(scope, boardId);
    if (fromBackend) {
      stored = {
        workspaceId: fromBackend.workspaceId,
        projectId: fromBackend.projectId,
        name: fromBackend.name,
        snapshot: fromBackend.snapshot,
        revision: fromBackend.revision,
        updatedAt: fromBackend.updatedAt,
      };
    }
  }

  if (rbac.roomManager.hasActiveRoom(targetOwnerId, boardId)) {
    const live = await rbac.roomManager.getAuthoritativeBoardSnapshot(targetOwnerId, boardId);
    if (live) {
      return {
        boardId,
        boardOwnerId: targetOwnerId,
        workspaceId: live.workspaceId || stored?.workspaceId || scope.workspaceId,
        projectId: live.projectId || stored?.projectId || 'default',
        name: live.name || stored?.name || boardId,
        snapshot: live.snapshot,
        revision: live.revision,
        updatedAt: stored?.updatedAt ?? new Date(),
        source: 'live_room',
      };
    }
  }

  if (!stored) return null;
  return {
    boardId,
    boardOwnerId: targetOwnerId,
    ...stored,
    source: 'board_snapshot',
  };
}

export type ResolveMcpBoardOrDraftShapesInput = {
  scope: AuthScope;
  boardId: string;
  draftId?: string;
  boardOwnerId?: string;
  deps: {
    backend: McpWorkspaceBackend;
    rbac: McpRbacContext;
  };
};

export type ResolveMcpBoardOrDraftShapesResult =
  | {
      ok: true;
      boardId: string;
      boardOwnerId: string;
      boardName: string;
      revision: number;
      role: BoardRole;
      canEdit: boolean;
      source: 'draft' | 'live_room' | 'board_snapshot';
      shapes: Record<string, unknown>[];
      snapshot: Record<string, unknown>;
      draft?: BoardDraftRecord;
      access?: Extract<ResolveBoardAccessResult, { ok: true }>;
      rlsCtx: DbRlsContext;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Shared MCP RBAC + live-room/draft resolution helper used by `check_board_layout`
 * and exposed as the integration seam for Wave 2 `render_board_preview`.
 */
export async function resolveMcpBoardOrDraftShapes(
  input: ResolveMcpBoardOrDraftShapesInput,
): Promise<ResolveMcpBoardOrDraftShapesResult> {
  const rawBoardId = typeof input.boardId === 'string' ? input.boardId.trim() : '';
  if (!rawBoardId) return { ok: false, error: 'boardId is required' };
  const boardId = normalizeBoardId(rawBoardId);
  const requestedOwnerId =
    typeof input.boardOwnerId === 'string' && input.boardOwnerId.trim()
      ? input.boardOwnerId.trim()
      : undefined;

  const rbacCheck = await checkMcpBoardAction(input.scope, boardId, 'view', input.deps.rbac, {
    boardOwnerId: requestedOwnerId,
    requireExistingBoard: true,
  });
  if (rbacCheck.error) return { ok: false, error: rbacCheck.error };

  const boardOwnerId = rbacCheck.access?.boardOwnerId ?? input.scope.dataOwnerId;
  const role = rbacCheck.access?.role ?? (await resolveMcpFallbackRole(input.scope, input.deps.rbac));
  const canEdit = canEditBoard(role);
  const rlsCtx = buildMcpDraftRlsCtx(input.scope, boardOwnerId, rbacCheck.access);

  const trimmedDraftId =
    typeof input.draftId === 'string' && input.draftId.trim() ? input.draftId.trim() : undefined;

  if (trimmedDraftId) {
    const draft = await input.deps.rbac.draftService.getDraft(
      boardOwnerId,
      boardId,
      trimmedDraftId,
      rlsCtx,
    );
    if (!draft) {
      return { ok: false, error: `Draft "${trimmedDraftId}" not found on board "${rawBoardId}"` };
    }
    const snapshot =
      draft.draftSnapshot && typeof draft.draftSnapshot === 'object' && !Array.isArray(draft.draftSnapshot)
        ? (draft.draftSnapshot as Record<string, unknown>)
        : { version: 1, boardId, shapes: extractShapesFromSnapshot(draft.draftSnapshot) };
    const shapes = extractShapesFromSnapshot(draft.draftSnapshot);
    const boardName =
      (typeof snapshot.name === 'string' && snapshot.name.trim()) ||
      rbacCheck.access?.board.name ||
      draft.title ||
      boardId;
    return {
      ok: true,
      boardId,
      boardOwnerId,
      boardName,
      revision: draft.baseRevision,
      role,
      canEdit,
      source: 'draft',
      shapes,
      snapshot,
      draft,
      access: rbacCheck.access,
      rlsCtx,
    };
  }

  const board = await loadMcpAuthoritativeBoard({
    scope: input.scope,
    boardId,
    backend: input.deps.backend,
    rbac: input.deps.rbac,
    access: rbacCheck.access,
  });
  if (!board) {
    return { ok: false, error: `Board "${rawBoardId}" not found` };
  }
  const shapes = extractShapesFromSnapshot(board.snapshot);
  return {
    ok: true,
    boardId,
    boardOwnerId,
    boardName: board.name,
    revision: board.revision,
    role,
    canEdit,
    source: board.source,
    shapes,
    snapshot: board.snapshot,
    access: rbacCheck.access,
    rlsCtx,
  };
}
