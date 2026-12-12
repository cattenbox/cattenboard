import { randomBytes } from 'node:crypto';
import * as Sentry from '@sentry/bun';
import { Hono, type Context } from 'hono';
import {
  isBoardRole,
  isShareLinkRole,
  type ShareLinkRole,
} from '../../shared/collaboration';
import {
  canPerformBoardAction,
  createBoardMemberId,
  createBoardShareLinkId,
  createShareLinkToken,
  defaultBoardAccessService,
  emitBoardPermissionChanged,
  extractActorAvatarUrl,
  extractActorDisplayName,
  isShareLinkActive,
  isShareLinkToken,
  normalizeCollaboratorEmail,
  serializeBoardMember,
  serializeBoardShareLink,
  type BoardAccessService,
  type BoardMemberRecord,
  type SerializedBoardShareLink,
} from '../boardAccess';
import { verifyClerkOrgMembership, type ClerkOrgMembershipVerifier } from '../clerkAuth';
import {
  defaultCollaborationRoomManager,
  type CollaborationRoomManager,
} from '../collaboration/roomManager';
import { getAuthScope, type AuthScope } from '../lib/auth';
import { trackAttributionMilestoneSafely } from '../lib/attribution';
import {
  dispatchNotificationSafely,
  isResendConfigured,
  resolveSafeAppBaseUrl,
  sendBoardInviteEmail,
} from '../lib/emailNotifier';
import { normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';
import { defaultWsTicketStore, type WsTicketStore } from '../wsTicket';

export type CollaborationRoutesDeps = {
  accessService?: BoardAccessService;
  authenticate?: typeof getAuthScope;
  ticketStore?: WsTicketStore;
  roomManager?: CollaborationRoomManager;
  verifyOrgMembership?: ClerkOrgMembershipVerifier;
  sendInviteEmail?: typeof sendBoardInviteEmail;
  now?: () => Date;
};

function extractActorEmail(scope: AuthScope): string | null {
  if (typeof scope.actorEmail === 'string' && scope.actorEmail.trim()) {
    return normalizeCollaboratorEmail(scope.actorEmail);
  }
  const claimEmail =
    typeof scope.claims?.email === 'string'
      ? scope.claims.email
      : typeof scope.claims?.primary_email_address === 'string'
        ? scope.claims.primary_email_address
        : null;
  return normalizeCollaboratorEmail(claimEmail);
}

function readRequestedOwnerId(context: Context, body?: Record<string, unknown>): string | undefined {
  const fromBody =
    typeof body?.boardOwnerId === 'string'
      ? body.boardOwnerId.trim()
      : typeof body?.ownerId === 'string'
        ? body.ownerId.trim()
        : '';
  if (fromBody) return fromBody;

  const fromQuery = (context.req.query('owner') ?? context.req.query('boardOwnerId') ?? '').trim();
  if (fromQuery) return fromQuery;

  const fromHeader = (context.req.header('x-board-owner-id') ?? '').trim();
  return fromHeader || undefined;
}

function readShareToken(context: Context, body?: Record<string, unknown>): string | undefined {
  const fromBody = typeof body?.shareToken === 'string' ? body.shareToken.trim() : '';
  if (fromBody) return fromBody;

  const fromQuery = (context.req.query('share') ?? context.req.query('shareToken') ?? '').trim();
  if (fromQuery) return fromQuery;

  const fromHeader = (context.req.header('x-share-token') ?? '').trim();
  return fromHeader || undefined;
}

function wouldLeaveZeroOwners(
  members: BoardMemberRecord[],
  target: BoardMemberRecord,
  actorUserId: string,
): boolean {
  if (target.role !== 'owner') return false;
  const otherExplicitOwner = members.some(
    (m) => m.memberId !== target.memberId && m.status !== 'revoked' && m.role === 'owner',
  );
  if (otherExplicitOwner) return false;
  // If another distinct owner (e.g. personal workspace owner or org:admin) is performing
  // the action on someone else, the board still has that owner. Only block when the
  // sole owner is removing/downgrading themselves.
  return Boolean(target.memberUserId && target.memberUserId === actorUserId);
}

export function createCollaborationRoutes(deps: CollaborationRoutesDeps = {}) {
  const accessService = deps.accessService ?? defaultBoardAccessService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const ticketStore = deps.ticketStore ?? defaultWsTicketStore;
  const roomManager = deps.roomManager ?? defaultCollaborationRoomManager;
  const verifyOrgMembership = deps.verifyOrgMembership ?? verifyClerkOrgMembership;
  const sendInviteEmail = deps.sendInviteEmail ?? sendBoardInviteEmail;
  const getNow = deps.now ?? (() => new Date());
  const router = new Hono();

  const readOptionalAuth = async (
    context: Context,
    requestedWorkspaceId?: string,
  ): Promise<{ ok: true; scope: AuthScope | null } | { ok: false; status: 401 | 403 | 503; error: string }> => {
    const authHeader = context.req.header('authorization');
    if (!authHeader || !authHeader.trim()) {
      return { ok: true, scope: null };
    }
    const auth = await authenticate(authHeader, requestedWorkspaceId);
    if (!auth.ok) {
      return { ok: false, status: auth.status, error: auth.error };
    }
    return { ok: true, scope: auth.scope };
  };

  // ── Immediate Room Flush Endpoint (prevents 409 conflict & stale revision before sharing/export) ──
  router.post('/boards/:boardId/flush', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
        workspaceId?: unknown;
      };
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);

      const optionalAuth = await readOptionalAuth(
        context,
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!optionalAuth.ok) {
        return context.json({ error: optionalAuth.error }, optionalAuth.status);
      }
      if (!optionalAuth.scope && !shareToken) {
        return context.json({ error: 'Unauthorized' }, 401);
      }

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await accessService.resolveBoardAccess({
        boardId,
        actor: optionalAuth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }

      if (roomManager.hasActiveRoom(access.boardOwnerId, boardId)) {
        await roomManager.flushRoomById(access.boardOwnerId, boardId);
      }

      const latest = await accessService.repo.findBoard(access.boardOwnerId, boardId);
      const roomRevision = roomManager.getRoomRevision(access.boardOwnerId, boardId);
      const revision = Math.max(
        latest?.revision ?? access.board.revision,
        roomRevision ?? 0,
      );
      return context.json({
        ok: true,
        revision,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to flush board room' }, 500);
    }
  });

  // ── Cross-workspace "Shared with me" board listing ──
  router.get('/boards/shared-with-me', async (context) => {
    try {
      const auth = await authenticate(
        context.req.header('authorization'),
        context.req.query('workspaceId'),
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boards = await accessService.listSharedBoardsWithActor(auth.scope);
      return context.json({ boards });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list shared boards' }, 500);
    }
  });

  // ── Collaborator Management (Owner-only) ──

  router.get('/boards/:boardId/collaborators', async (context) => {
    try {
      const requestedOwnerId = readRequestedOwnerId(context);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId ? context.req.query('workspaceId') : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await accessService.resolveBoardAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
      });

      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const now = getNow();
      const [members, links] = await Promise.all([
        accessService.repo.listMembersByBoard(access.boardOwnerId, boardId),
        accessService.repo.listShareLinksByBoard(access.boardOwnerId, boardId),
      ]);

      const shareLinksByLevel: Record<ShareLinkRole, SerializedBoardShareLink | null> = {
        viewer: null,
        commenter: null,
        editor: null,
      };
      const serializedLinks = links.map((link) => serializeBoardShareLink(link, now));
      for (const link of serializedLinks) {
        if (!shareLinksByLevel[link.role]) {
          shareLinksByLevel[link.role] = link;
        }
      }

      return context.json({
        boardId,
        boardOwnerId: access.boardOwnerId,
        role: access.role,
        entitlements: access.entitlements,
        collaborators: members.map(serializeBoardMember),
        shareLinks: shareLinksByLevel,
        shareLinksList: serializedLinks,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load collaborators' }, 500);
    }
  });

  router.post('/boards/:boardId/collaborators', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        email?: unknown;
        role?: unknown;
        memberUserId?: unknown;
        workspaceMember?: unknown;
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
      };

      const requestedOwnerId = readRequestedOwnerId(context, body);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await accessService.resolveBoardAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
      });

      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      // Flush active room first so sharing always sees latest persisted board metadata.
      if (roomManager.hasActiveRoom(access.boardOwnerId, boardId)) {
        await roomManager.flushRoomById(access.boardOwnerId, boardId);
      }

      if (!isBoardRole(body.role)) {
        return context.json(
          { error: 'role must be owner, editor, commenter, or viewer', code: 'invalid_role' },
          400,
        );
      }

      const email = normalizeCollaboratorEmail(body.email);
      const explicitUserId =
        typeof body.memberUserId === 'string' && body.memberUserId.trim()
          ? body.memberUserId.trim().slice(0, 128)
          : null;

      if (!email && !explicitUserId) {
        return context.json({ error: 'Valid email is required', code: 'invalid_email' }, 400);
      }

      // NEVER trust client-supplied `body.workspaceMember`: verify server-side org membership.
      const isVerifiedWorkspaceMember = await verifyOrgMembership(access.boardOwnerId, {
        userId: explicitUserId,
        email,
      });
      if (!isVerifiedWorkspaceMember && !access.entitlements.canInviteExternalCollaborators) {
        return context.json(
          {
            error: 'Upgrade to Premium to invite external collaborators',
            code: 'upgrade_required',
            feature: 'external_collaborators',
            entitlements: access.entitlements,
          },
          402,
        );
      }

      const now = getNow();
      let existing: BoardMemberRecord | null = null;
      if (email) {
        existing = await accessService.repo.findMemberByEmail(access.boardOwnerId, boardId, email);
      }
      if (!existing && explicitUserId) {
        existing = accessService.repo.findMemberByUserId
          ? await accessService.repo.findMemberByUserId(access.boardOwnerId, boardId, explicitUserId)
          : await accessService.repo.findMemberForActor(access.boardOwnerId, boardId, {
              userId: explicitUserId,
            });
      }

      let saved: BoardMemberRecord;
      if (existing) {
        const nextUserId = existing.memberUserId ?? explicitUserId;
        const nextStatus = nextUserId ? 'active' : 'pending';
        const updated = await accessService.repo.updateMember(
          access.boardOwnerId,
          boardId,
          existing.memberId,
          {
            role: body.role,
            status: nextStatus,
            memberUserId: nextUserId,
            acceptedAt: nextStatus === 'active' ? (existing.acceptedAt ?? now) : null,
            updatedAt: now,
          },
        );
        saved = updated ?? existing;
      } else {
        saved = await accessService.repo.insertMember({
          memberId: createBoardMemberId(),
          boardOwnerId: access.boardOwnerId,
          boardId,
          memberUserId: explicitUserId,
          invitedEmail: email,
          role: body.role,
          status: explicitUserId ? 'active' : 'pending',
          inviteTokenHash: null,
          invitedBy: auth.scope.actorUserId,
          acceptedAt: explicitUserId ? now : null,
          createdAt: now,
          updatedAt: now,
        });
      }

      emitBoardPermissionChanged({
        boardOwnerId: access.boardOwnerId,
        boardId,
        reason: 'member_invited',
        targetUserId: saved.memberUserId,
        targetEmail: saved.invitedEmail,
        memberId: saved.memberId,
        newRole: saved.role,
        actorUserId: auth.scope.actorUserId,
        timestamp: now,
      });

      const invitedEmail = normalizeCollaboratorEmail(saved.invitedEmail);
      const actorEmail = extractActorEmail(auth.scope);
      const isSelfInvite = Boolean(
        (invitedEmail && actorEmail && invitedEmail === actorEmail) ||
          (saved.memberUserId && saved.memberUserId === auth.scope.actorUserId),
      );
      const canQueueEmail = Boolean(deps.sendInviteEmail || isResendConfigured());
      const emailNotificationQueued = Boolean(invitedEmail && !isSelfInvite && canQueueEmail);

      if (emailNotificationQueued && invitedEmail) {
        const inviterName = extractActorDisplayName(auth.scope);
        const baseUrl = resolveSafeAppBaseUrl({ headers: context.req.raw.headers });
        dispatchNotificationSafely(
          (async () => {
            const latestBoard = await accessService.repo
              .findBoard(access.boardOwnerId, boardId)
              .catch(() => null);
            const boardTitle = latestBoard?.name || access.board.name || 'Untitled Board';
            await sendInviteEmail({
              toEmail: invitedEmail,
              inviterName,
              boardTitle,
              boardId,
              boardOwnerId: access.boardOwnerId,
              role: saved.role,
              baseUrl,
            });
          })(),
          {
            event: 'board_invite',
            boardOwnerId: access.boardOwnerId,
            boardId,
            memberId: saved.memberId,
          },
        );
      }

      if (!isSelfInvite) {
        trackAttributionMilestoneSafely(auth.scope.actorUserId, 'first_collab');
      }

      return context.json(
        {
          collaborator: serializeBoardMember(saved),
          emailNotificationQueued,
        },
        201,
      );
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to invite collaborator' }, 500);
    }
  });

  router.patch('/boards/:boardId/collaborators/:memberId', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        role?: unknown;
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
      };

      const requestedOwnerId = readRequestedOwnerId(context, body);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const memberId = context.req.param('memberId').trim();
      const access = await accessService.resolveBoardAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
      });

      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      if (!isBoardRole(body.role)) {
        return context.json(
          { error: 'role must be owner, editor, commenter, or viewer', code: 'invalid_role' },
          400,
        );
      }

      const target = await accessService.repo.findMemberById(
        access.boardOwnerId,
        boardId,
        memberId,
      );
      if (!target || target.status === 'revoked') {
        return context.json({ error: 'Collaborator not found' }, 404);
      }

      if (target.role === 'owner' && body.role !== 'owner') {
        const allMembers = await accessService.repo.listMembersByBoard(access.boardOwnerId, boardId);
        if (wouldLeaveZeroOwners(allMembers, target, auth.scope.actorUserId)) {
          return context.json(
            { error: 'Board must have at least one owner', code: 'last_owner_required' },
            400,
          );
        }
      }

      const now = getNow();
      const updated = await accessService.repo.updateMember(
        access.boardOwnerId,
        boardId,
        memberId,
        { role: body.role, updatedAt: now },
      );
      if (!updated) {
        return context.json({ error: 'Collaborator not found' }, 404);
      }

      emitBoardPermissionChanged({
        boardOwnerId: access.boardOwnerId,
        boardId,
        reason: 'role_updated',
        targetUserId: updated.memberUserId,
        targetEmail: updated.invitedEmail,
        memberId: updated.memberId,
        newRole: updated.role,
        actorUserId: auth.scope.actorUserId,
        timestamp: now,
      });

      return context.json({ collaborator: serializeBoardMember(updated) });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to update collaborator' }, 500);
    }
  });

  router.delete('/boards/:boardId/collaborators/:memberId', async (context) => {
    try {
      const requestedOwnerId = readRequestedOwnerId(context);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId ? context.req.query('workspaceId') : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const memberId = context.req.param('memberId').trim();
      const access = await accessService.resolveBoardAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
      });

      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const target = await accessService.repo.findMemberById(
        access.boardOwnerId,
        boardId,
        memberId,
      );
      if (!target || target.status === 'revoked') {
        return context.json({ error: 'Collaborator not found' }, 404);
      }

      if (target.role === 'owner') {
        const allMembers = await accessService.repo.listMembersByBoard(access.boardOwnerId, boardId);
        if (wouldLeaveZeroOwners(allMembers, target, auth.scope.actorUserId)) {
          return context.json(
            { error: 'Board must have at least one owner', code: 'last_owner_required' },
            400,
          );
        }
      }

      const now = getNow();
      await accessService.repo.revokeMember(access.boardOwnerId, boardId, memberId, now);

      emitBoardPermissionChanged({
        boardOwnerId: access.boardOwnerId,
        boardId,
        reason: 'member_removed',
        targetUserId: target.memberUserId,
        targetEmail: target.invitedEmail,
        memberId: target.memberId,
        newRole: null,
        actorUserId: auth.scope.actorUserId,
        timestamp: now,
      });

      return context.json({ ok: true, memberId });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to remove collaborator' }, 500);
    }
  });

  // ── Tiered Share Links (Owner-only) ──

  router.put('/boards/:boardId/share-links', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        role?: unknown;
        level?: unknown;
        enabled?: unknown;
        expiresAt?: unknown;
        includeArticles?: unknown;
        requireAuth?: unknown;
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
      };

      const requestedOwnerId = readRequestedOwnerId(context, body);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await accessService.resolveBoardAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
      });

      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      // Flush active room first so share link operations always see persisted board metadata.
      if (roomManager.hasActiveRoom(access.boardOwnerId, boardId)) {
        await roomManager.flushRoomById(access.boardOwnerId, boardId);
      }

      const rawRole = body.role ?? body.level;
      if (!isShareLinkRole(rawRole)) {
        return context.json(
          { error: 'role must be viewer, commenter, or editor', code: 'invalid_role' },
          400,
        );
      }
      if (typeof body.enabled !== 'boolean') {
        return context.json({ error: 'enabled must be a boolean' }, 400);
      }
      if (body.includeArticles !== undefined && typeof body.includeArticles !== 'boolean') {
        return context.json({ error: 'includeArticles must be a boolean' }, 400);
      }
      if (body.requireAuth !== undefined && typeof body.requireAuth !== 'boolean') {
        return context.json({ error: 'requireAuth must be a boolean' }, 400);
      }

      const now = getNow();
      let parsedExpiresAt: Date | null | undefined = undefined;
      if (body.expiresAt !== undefined) {
        if (body.expiresAt === null || body.expiresAt === '') {
          parsedExpiresAt = null;
        } else if (typeof body.expiresAt === 'string') {
          const candidate = new Date(body.expiresAt);
          if (Number.isNaN(candidate.getTime()) || candidate.getTime() <= now.getTime()) {
            return context.json(
              { error: 'expiresAt must be a valid future ISO timestamp', code: 'invalid_expiry' },
              400,
            );
          }
          parsedExpiresAt = candidate;
        } else {
          return context.json(
            { error: 'expiresAt must be an ISO timestamp string or null', code: 'invalid_expiry' },
            400,
          );
        }
      }

      if (!body.enabled) {
        const revoked = await accessService.repo.revokeShareLinksByRole(
          access.boardOwnerId,
          boardId,
          rawRole,
          now,
        );
        for (const link of revoked) {
          emitBoardPermissionChanged({
            boardOwnerId: access.boardOwnerId,
            boardId,
            reason: 'link_disabled',
            shareLinkId: link.linkId,
            shareLinkRole: rawRole,
            newRole: null,
            actorUserId: auth.scope.actorUserId,
            timestamp: now,
          });
        }
        if (revoked.length === 0) {
          emitBoardPermissionChanged({
            boardOwnerId: access.boardOwnerId,
            boardId,
            reason: 'link_disabled',
            shareLinkId: null,
            shareLinkRole: rawRole,
            newRole: null,
            actorUserId: auth.scope.actorUserId,
            timestamp: now,
          });
        }
        return context.json({ shareLink: null, role: rawRole, enabled: false });
      }

      // Commercial entitlement checks for enabling privileged share links or expirations.
      if (
        (rawRole === 'commenter' || rawRole === 'editor') &&
        !access.entitlements.canCreatePrivilegedShareLinks
      ) {
        return context.json(
          {
            error: 'Upgrade to Premium to enable commenter or editor share links',
            code: 'upgrade_required',
            feature: 'privileged_share_links',
            entitlements: access.entitlements,
          },
          402,
        );
      }

      if (
        parsedExpiresAt !== undefined &&
        parsedExpiresAt !== null &&
        !access.entitlements.canCreatePrivilegedShareLinks
      ) {
        return context.json(
          {
            error: 'Upgrade to Premium to set share link expiration',
            code: 'upgrade_required',
            feature: 'share_link_expiration',
            entitlements: access.entitlements,
          },
          402,
        );
      }

      const existing = await accessService.repo.findActiveShareLinkByRole(
        access.boardOwnerId,
        boardId,
        rawRole,
      );
      // Commenter & editor share links ALWAYS enforce Clerk authentication (AC-08 / AC-09).
      // When updating an existing viewer link without passing `requireAuth`, preserve its existing setting.
      const effectiveRequireAuth =
        rawRole === 'viewer'
          ? body.requireAuth !== undefined
            ? body.requireAuth
            : Boolean(existing?.requireAuth ?? false)
          : true;

      let saved;
      if (existing && isShareLinkActive(existing, now)) {
        saved = await accessService.repo.updateShareLink(existing.linkId, {
          requireAuth: effectiveRequireAuth,
          includeArticles: body.includeArticles ?? existing.includeArticles,
          expiresAt: parsedExpiresAt === undefined ? existing.expiresAt : parsedExpiresAt,
        });
      }

      if (!saved) {
        if (existing) {
          await accessService.repo.revokeShareLinksByRole(access.boardOwnerId, boardId, rawRole, now);
        }
        saved = await accessService.repo.insertShareLink({
          linkId: createBoardShareLinkId(),
          boardOwnerId: access.boardOwnerId,
          boardId,
          shareToken: createShareLinkToken(),
          role: rawRole,
          requireAuth: effectiveRequireAuth,
          includeArticles: body.includeArticles ?? false,
          expiresAt: parsedExpiresAt ?? null,
          revokedAt: null,
          createdBy: auth.scope.actorUserId,
          createdAt: now,
        });
      }

      emitBoardPermissionChanged({
        boardOwnerId: access.boardOwnerId,
        boardId,
        reason: 'link_updated',
        shareLinkId: saved.linkId,
        shareLinkRole: rawRole,
        requireAuth: saved.requireAuth,
        expiresAt: saved.expiresAt,
        newRole: rawRole,
        actorUserId: auth.scope.actorUserId,
        timestamp: now,
      });

      trackAttributionMilestoneSafely(auth.scope.actorUserId, 'first_collab');

      return context.json({ shareLink: serializeBoardShareLink(saved, now) });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to update share link' }, 500);
    }
  });

  router.post('/boards/:boardId/share-links/:level/reset', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
      };

      const requestedOwnerId = readRequestedOwnerId(context, body);
      const auth = await authenticate(
        context.req.header('authorization'),
        !requestedOwnerId && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const level = context.req.param('level').trim();
      if (!isShareLinkRole(level)) {
        return context.json(
          { error: 'level must be viewer, commenter, or editor', code: 'invalid_role' },
          400,
        );
      }

      const access = await accessService.resolveBoardAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
      });

      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'manage_sharing')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      if (
        (level === 'commenter' || level === 'editor') &&
        !access.entitlements.canCreatePrivilegedShareLinks
      ) {
        return context.json(
          {
            error: 'Upgrade to Premium to manage commenter or editor share links',
            code: 'upgrade_required',
            feature: 'privileged_share_links',
            entitlements: access.entitlements,
          },
          402,
        );
      }

      const now = getNow();
      const previous = await accessService.repo.findActiveShareLinkByRole(
        access.boardOwnerId,
        boardId,
        level,
      );
      const revoked = await accessService.repo.revokeShareLinksByRole(
        access.boardOwnerId,
        boardId,
        level,
        now,
      );

      const preservedExpiry =
        previous?.expiresAt && previous.expiresAt.getTime() > now.getTime()
          ? previous.expiresAt
          : null;

      const created = await accessService.repo.insertShareLink({
        linkId: createBoardShareLinkId(),
        boardOwnerId: access.boardOwnerId,
        boardId,
        shareToken: createShareLinkToken(),
        role: level,
        requireAuth: level === 'viewer' ? Boolean(previous?.requireAuth ?? false) : true,
        includeArticles: previous?.includeArticles ?? false,
        expiresAt: preservedExpiry,
        revokedAt: null,
        createdBy: auth.scope.actorUserId,
        createdAt: now,
      });

      for (const oldLink of revoked) {
        emitBoardPermissionChanged({
          boardOwnerId: access.boardOwnerId,
          boardId,
          reason: 'link_reset',
          shareLinkId: oldLink.linkId,
          shareLinkRole: level,
          newRole: null,
          actorUserId: auth.scope.actorUserId,
          timestamp: now,
        });
      }
      if (revoked.length === 0) {
        emitBoardPermissionChanged({
          boardOwnerId: access.boardOwnerId,
          boardId,
          reason: 'link_reset',
          shareLinkId: null,
          shareLinkRole: level,
          newRole: null,
          actorUserId: auth.scope.actorUserId,
          timestamp: now,
        });
      }

      return context.json({
        shareLink: serializeBoardShareLink(created, now),
        previousLinkId: previous?.linkId ?? null,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to reset share link' }, 500);
    }
  });

  // ── Share Link Resolution & Redemption (Frontend `/share/:token` entrypoint) ──

  const handleResolveShareLink = async (context: Context, enforceAuthForRedeem: boolean) => {
    try {
      const token = context.req.param('token')?.trim() ?? '';
      if (!isShareLinkToken(token)) {
        return context.json({ error: 'Share link is invalid', code: 'share_link_invalid' }, 404);
      }

      const link = await accessService.repo.findShareLinkByToken(token);
      if (!link) {
        return context.json({ error: 'Share link not found', code: 'share_link_invalid' }, 404);
      }

      const now = getNow();
      if (link.revokedAt !== null) {
        return context.json(
          { error: 'Share link has been revoked', code: 'share_link_revoked' },
          403,
        );
      }
      if (link.expiresAt !== null && link.expiresAt.getTime() <= now.getTime()) {
        return context.json(
          { error: 'Share link has expired', code: 'share_link_expired' },
          403,
        );
      }

      const board = await accessService.repo.findBoard(link.boardOwnerId, link.boardId);
      if (!board) {
        return context.json({ error: 'No saved board', code: 'board_not_found' }, 404);
      }

      const optionalAuth = await readOptionalAuth(context);
      if (!optionalAuth.ok) {
        return context.json({ error: optionalAuth.error }, optionalAuth.status);
      }

      const isAuthenticated = Boolean(optionalAuth.scope?.actorUserId);
      const requiresAuth = link.role !== 'viewer' || link.requireAuth;

      if (requiresAuth && !isAuthenticated) {
        // Redact private boardTitle/boardName, boardId, and boardOwnerId before login!
        if (enforceAuthForRedeem) {
          return context.json(
            {
              error: 'Sign in required to access this share link',
              code: 'login_required',
              requiresAuth: true,
              role: link.role,
            },
            401,
          );
        }

        return context.json({
          ok: true,
          role: link.role,
          requiresAuth: true,
          authenticated: false,
          canAccess: false,
        });
      }

      const redirectPath = `/boards/${encodeURIComponent(link.boardId)}?owner=${encodeURIComponent(link.boardOwnerId)}&share=${encodeURIComponent(link.shareToken)}`;

      return context.json({
        ok: true,
        boardId: link.boardId,
        boardOwnerId: link.boardOwnerId,
        boardName: board.name,
        role: link.role,
        linkId: link.linkId,
        requiresAuth,
        includeArticles: link.includeArticles,
        expiresAt: link.expiresAt ? link.expiresAt.toISOString() : null,
        authenticated: isAuthenticated,
        canAccess: !requiresAuth || isAuthenticated,
        redirectPath,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to resolve share link' }, 500);
    }
  };

  router.get('/share-links/:token', (context) => handleResolveShareLink(context, false));
  router.get('/share-links/:token/resolve', (context) => handleResolveShareLink(context, false));
  router.post('/share-links/:token/redeem', (context) => handleResolveShareLink(context, true));

  // ── Short-lived Single-use WebSocket Ticket Issuance (Wave 3 Handshake) ──

  router.post('/boards/:boardId/ws-ticket', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
        publicShareId?: unknown;
        displayName?: unknown;
        avatarUrl?: unknown;
        workspaceId?: unknown;
      };

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const publicShareId =
        typeof body.publicShareId === 'string' && body.publicShareId.trim()
          ? body.publicShareId.trim()
          : (context.req.query('publicShareId') ?? '').trim() || undefined;
      const isCrossTarget = Boolean(requestedOwnerId || shareToken || publicShareId);

      const optionalAuth = await readOptionalAuth(
        context,
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!optionalAuth.ok) {
        return context.json({ error: optionalAuth.error }, optionalAuth.status);
      }

      if (!optionalAuth.scope && !shareToken && !publicShareId) {
        return context.json({ error: 'Unauthorized', code: 'login_required' }, 401);
      }

      const access = await accessService.resolveBoardAccess({
        boardId,
        actor: optionalAuth.scope,
        requestedOwnerId,
        shareToken,
        publicShareId,
      });

      if (!access.ok) {
        return context.json(
          {
            error: access.error,
            code: access.code,
            ...(access.requiredRole ? { requiredRole: access.requiredRole } : {}),
          },
          access.status,
        );
      }

      const actor = optionalAuth.scope;
      const userId = actor?.actorUserId ?? `anon_${randomBytes(8).toString('hex')}`;
      const displayName = extractActorDisplayName(
        actor,
        typeof body.displayName === 'string' ? body.displayName : undefined,
      );
      const avatarUrl = extractActorAvatarUrl(
        actor,
        typeof body.avatarUrl === 'string' ? body.avatarUrl : undefined,
      );

      const issued = ticketStore.issueTicket({
        boardId: access.boardId,
        boardOwnerId: access.boardOwnerId,
        userId,
        displayName,
        avatarUrl,
        role: access.role,
        shareLinkId: access.shareLinkId,
        shareLinkExpiresAt: access.shareLinkExpiresAt ? access.shareLinkExpiresAt.getTime() : null,
        shareIncludeArticles: access.shareIncludeArticles,
        isAuthenticated: access.isAuthenticated,
        via: access.via,
        isOwnerWorkspacePremium: access.isOwnerWorkspacePremium,
        entitlements: access.entitlements,
      });

      return context.json({
        ticket: issued.token,
        ticketId: issued.payload.ticketId,
        wsPath: `/api/ws/boards/${encodeURIComponent(access.boardId)}?ticket=${encodeURIComponent(issued.token)}`,
        boardId: access.boardId,
        boardOwnerId: access.boardOwnerId,
        role: access.role,
        via: access.via,
        shareLinkId: access.shareLinkId,
        isAuthenticated: access.isAuthenticated,
        entitlements: access.entitlements,
        issuedAt: issued.payload.issuedAt,
        expiresAt: issued.payload.expiresAt,
      });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to issue WebSocket ticket' }, 500);
    }
  });

  return router;
}

export const collaborationRoutes = createCollaborationRoutes();
