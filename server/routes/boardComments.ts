import * as Sentry from '@sentry/bun';
import { Hono, type Context } from 'hono';
import { getBoardRoleCapabilities, type CommentControlEvent } from '../../shared/collaboration';
import { buildCollaborationEntitlements, hasPremiumPlan } from '../billing';
import {
  canPerformBoardAction,
  defaultBoardAccessService,
  normalizeCollaboratorEmail,
  type BoardMemberRecord,
  type ResolveBoardAccessInput,
  type ResolveBoardAccessResult,
} from '../boardAccess';
import {
  defaultBoardCommentService,
  type BoardCommentService,
  type CreateCommentPayload,
} from '../boardComments';
import { fetchClerkUserProfile, type ClerkActorProfile } from '../clerkAuth';
import { defaultCollaborationRoomManager } from '../collaboration/roomManager';
import { getAuthScope, resolveScopeDefaultBoardRole, type AuthScope } from '../lib/auth';
import {
  dispatchNotificationSafely,
  isResendConfigured,
  MAX_COMMENT_EMAIL_RECIPIENTS,
  resolveSafeAppBaseUrl,
  sendBoardCommentEmail,
} from '../lib/emailNotifier';
import { normalizeBoardId } from '../lib/validation';
import { logger } from '../logger';

export type BoardCommentBroadcastFn = (
  boardOwnerId: string,
  boardId: string,
  payload: Omit<CommentControlEvent, 'type' | 'boardId'> & { boardId?: string },
) => void;

export type BoardCommentsRoutesDeps = {
  service?: BoardCommentService;
  authenticate?: typeof getAuthScope;
  resolveAccess?: (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult>;
  onCommentEvent?: BoardCommentBroadcastFn;
  listBoardMembers?: (boardOwnerId: string, boardId: string) => Promise<BoardMemberRecord[]>;
  resolveUserProfile?: (userId: string) => Promise<ClerkActorProfile | null>;
  sendCommentEmail?: typeof sendBoardCommentEmail;
};

const EMAIL_MENTION_PATTERN =
  /(?:^|[^a-zA-Z0-9._%+-])@([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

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

function extractMentionedEmails(body: string): Set<string> {
  const mentions = new Set<string>();
  EMAIL_MENTION_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EMAIL_MENTION_PATTERN.exec(body)) !== null) {
    const normalized = normalizeCollaboratorEmail(match[1]);
    if (normalized) {
      mentions.add(normalized);
    }
  }
  return mentions;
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

function createScopeFallbackResolver(): (input: ResolveBoardAccessInput) => Promise<ResolveBoardAccessResult> {
  return async (input) => {
    const actor = input.actor as AuthScope | null | undefined;
    if (!actor?.actorUserId || !actor.dataOwnerId) {
      return { ok: false, status: 401, code: 'login_required', error: 'Unauthorized' };
    }
    const role = resolveScopeDefaultBoardRole(actor);
    const isPremium = hasPremiumPlan(actor.claims ?? {});
    const entitlements = buildCollaborationEntitlements(isPremium);
    const capabilities = getBoardRoleCapabilities(role);
    const now = new Date();
    return {
      ok: true,
      boardOwnerId: actor.dataOwnerId,
      boardId: input.boardId,
      workspaceId: actor.workspaceId,
      projectId: 'default',
      role,
      via: 'owner_workspace',
      shareLinkId: null,
      capabilities,
      entitlements,
      isOwnerWorkspacePremium: isPremium,
      isAuthenticated: true,
      canView: capabilities.canView,
      canEdit: capabilities.canEdit,
      canComment: capabilities.canComment,
      canManageSharing: capabilities.canManageSharing,
      canDelete: capabilities.canDelete,
      board: {
        userId: actor.dataOwnerId,
        workspaceId: actor.workspaceId,
        projectId: 'default',
        boardId: input.boardId,
        name: '',
        revision: 1,
        snapshot: {},
        publicShareId: null,
        sharedAt: null,
        shareIncludesArticles: false,
        allowPublicComments: false,
        createdAt: now,
        updatedAt: now,
      },
    };
  };
}

export function createBoardCommentsRoutes(deps: BoardCommentsRoutesDeps = {}) {
  const service = deps.service ?? defaultBoardCommentService;
  const authenticate = deps.authenticate ?? getAuthScope;
  const resolveAccess =
    deps.resolveAccess ??
    (deps.service ? createScopeFallbackResolver() : defaultBoardAccessService.resolveBoardAccess);
  const broadcastComment: BoardCommentBroadcastFn =
    deps.onCommentEvent ??
    ((boardOwnerId, boardId, payload) => {
      defaultCollaborationRoomManager.broadcastCommentEvent(boardOwnerId, boardId, payload);
    });
  const listBoardMembers =
    deps.listBoardMembers ??
    (deps.service
      ? async () => []
      : (boardOwnerId: string, boardId: string) =>
          defaultBoardAccessService.repo.listMembersByBoard(boardOwnerId, boardId));
  const resolveUserProfile = deps.resolveUserProfile ?? fetchClerkUserProfile;
  const sendCommentEmail = deps.sendCommentEmail ?? sendBoardCommentEmail;
  const router = new Hono();

  router.get('/boards/:boardId/comments', async (context) => {
    try {
      const authHeader = context.req.header('authorization');
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);
      let scope: AuthScope | null = null;
      if (authHeader?.trim() || !shareToken) {
        const auth = await authenticate(
          authHeader,
          !isCrossTarget ? context.req.query('workspaceId') : undefined,
        );
        if (!auth.ok) return context.json({ error: auth.error }, auth.status);
        scope = auth.scope;
      }

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await resolveAccess({
        boardId,
        actor: scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }

      const comments = await service.listOwnerComments(access.boardOwnerId, boardId);
      return context.json({ comments });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to list board comments' }, 500);
    }
  });

  router.post('/boards/:boardId/comments', async (context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as CreateCommentPayload & {
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);
      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId'));
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'comment')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const created = await service.createOwnerComment(
        access.boardOwnerId,
        boardId,
        auth.scope.actorUserId,
        auth.scope.claims,
        body,
      );

      if (created.status === 'bad_request') {
        return context.json({ error: created.error }, 400);
      }
      if (created.status === 'not_found') {
        return context.json({ error: created.error }, 404);
      }

      broadcastComment(access.boardOwnerId, boardId, {
        action: 'created',
        boardId,
        commentId: created.comment.commentId,
        comment: created.comment as unknown as Record<string, unknown>,
      });

      if (deps.sendCommentEmail || isResendConfigured()) {
        const actorUserId = auth.scope.actorUserId;
        const actorEmail = extractActorEmail(auth.scope);
        const boardTitle = access.board.name || 'Untitled Board';
        const baseUrl = resolveSafeAppBaseUrl({ headers: context.req.raw.headers });
        const comment = created.comment;
        const isReply = Boolean(comment.parentCommentId);

        dispatchNotificationSafely(
          (async () => {
            const members = await listBoardMembers(access.boardOwnerId, boardId).catch(() => []);
            const nonRevokedMembers = members.filter((member) => member.status !== 'revoked');

            const excludedEmails = new Set<string>();
            if (actorEmail) excludedEmails.add(actorEmail);
            for (const member of nonRevokedMembers) {
              if (member.memberUserId === actorUserId && member.invitedEmail) {
                const normalized = normalizeCollaboratorEmail(member.invitedEmail);
                if (normalized) excludedEmails.add(normalized);
              }
            }

            const recipients = new Map<string, { email: string; recipientName?: string | null }>();
            const addRecipient = (rawEmail: string | null | undefined, recipientName?: string | null) => {
              if (recipients.size >= MAX_COMMENT_EMAIL_RECIPIENTS) return;
              const normalized = normalizeCollaboratorEmail(rawEmail);
              if (!normalized || excludedEmails.has(normalized) || recipients.has(normalized)) {
                return;
              }
              recipients.set(normalized, { email: normalized, recipientName });
            };

            const resolveUserContact = async (
              userId: string,
            ): Promise<{ email: string | null; name?: string | null }> => {
              const memberMatch = nonRevokedMembers.find(
                (member) => member.memberUserId === userId && Boolean(member.invitedEmail),
              );
              if (memberMatch?.invitedEmail) {
                return { email: normalizeCollaboratorEmail(memberMatch.invitedEmail) };
              }
              const profile = await resolveUserProfile(userId).catch(() => null);
              if (profile?.email && profile.emailVerified !== false) {
                return {
                  email: normalizeCollaboratorEmail(profile.email),
                  name: profile.name ?? null,
                };
              }
              return { email: null };
            };

            // 1. Reply: notify parent comment author (if different from current commenter).
            let parentAuthorUserId: string | null = null;
            if (comment.parentCommentId) {
              const parent = await service
                .getOwnerComment(access.boardOwnerId, boardId, comment.parentCommentId)
                .catch(() => null);
              if (parent?.authorUserId && parent.authorUserId !== actorUserId) {
                parentAuthorUserId = parent.authorUserId;
                const contact = await resolveUserContact(parent.authorUserId);
                addRecipient(contact.email, contact.name ?? parent.authorName);
              }
            }

            // 2. Personal workspace board owner (if different from current commenter and parent author).
            if (
              access.boardOwnerId.startsWith('user_') &&
              access.boardOwnerId !== actorUserId &&
              access.boardOwnerId !== parentAuthorUserId
            ) {
              const ownerContact = await resolveUserContact(access.boardOwnerId);
              addRecipient(ownerContact.email, ownerContact.name);
            }

            // 3. @email mentions matching active board_members (capped at MAX_COMMENT_EMAIL_RECIPIENTS).
            if (recipients.size < MAX_COMMENT_EMAIL_RECIPIENTS) {
              const mentionedEmails = extractMentionedEmails(comment.body);
              if (mentionedEmails.size > 0) {
                for (const member of nonRevokedMembers) {
                  if (recipients.size >= MAX_COMMENT_EMAIL_RECIPIENTS) break;
                  if (member.status !== 'active' || !member.invitedEmail) continue;
                  if (member.memberUserId && member.memberUserId === actorUserId) continue;
                  const normalized = normalizeCollaboratorEmail(member.invitedEmail);
                  if (normalized && mentionedEmails.has(normalized)) {
                    addRecipient(normalized);
                  }
                }
              }
            }

            if (recipients.size === 0) return;

            const results = await Promise.allSettled(
              Array.from(recipients.values()).map((recipient) =>
                sendCommentEmail({
                  toEmail: recipient.email,
                  recipientName: recipient.recipientName,
                  commenterName: comment.authorName,
                  boardTitle,
                  boardId,
                  boardOwnerId: access.boardOwnerId,
                  commentBody: comment.body,
                  isReply,
                  baseUrl,
                }),
              ),
            );
            for (const result of results) {
              if (result.status === 'rejected') {
                logger.warn(
                  {
                    err: result.reason,
                    event: 'board_comment',
                    boardOwnerId: access.boardOwnerId,
                    boardId,
                    commentId: comment.commentId,
                  },
                  'Comment email notification failed',
                );
              }
            }
          })(),
          {
            event: 'board_comment',
            boardOwnerId: access.boardOwnerId,
            boardId,
            commentId: comment.commentId,
          },
        );
      }

      return context.json({ comment: created.comment });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to create board comment' }, 500);
    }
  });

  const handleUpdateComment = async (context: Context) => {
    try {
      const body = (await context.req.json().catch(() => ({}))) as {
        resolved?: unknown;
        reaction?: unknown;
        workspaceId?: unknown;
        boardOwnerId?: unknown;
        ownerId?: unknown;
        shareToken?: unknown;
      };
      const requestedOwnerId = readRequestedOwnerId(context, body);
      const shareToken = readShareToken(context, body);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);
      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget && typeof body.workspaceId === 'string' ? body.workspaceId : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const commentId = (context.req.param('commentId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'comment')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      const updated = await service.updateOwnerComment(
        access.boardOwnerId,
        boardId,
        commentId,
        body,
      );

      if (updated.status === 'bad_request') {
        return context.json({ error: updated.error }, 400);
      }
      if (updated.status === 'not_found') {
        return context.json({ error: updated.error }, 404);
      }

      broadcastComment(access.boardOwnerId, boardId, {
        action: 'updated',
        boardId,
        commentId: updated.comment.commentId,
        comment: updated.comment as unknown as Record<string, unknown>,
      });

      return context.json({ comment: updated.comment });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to update board comment' }, 500);
    }
  };

  router.put('/boards/:boardId/comments/:commentId', handleUpdateComment);
  router.patch('/boards/:boardId/comments/:commentId', handleUpdateComment);

  router.delete('/boards/:boardId/comments/:commentId', async (context) => {
    try {
      const requestedOwnerId = readRequestedOwnerId(context);
      const shareToken = readShareToken(context);
      const isCrossTarget = Boolean(requestedOwnerId || shareToken);
      const auth = await authenticate(
        context.req.header('authorization'),
        !isCrossTarget ? context.req.query('workspaceId') : undefined,
      );
      if (!auth.ok) return context.json({ error: auth.error }, auth.status);

      const boardId = normalizeBoardId(context.req.param('boardId') ?? '');
      const commentId = (context.req.param('commentId') ?? '').trim();
      const access = await resolveAccess({
        boardId,
        actor: auth.scope,
        requestedOwnerId,
        shareToken,
      });
      if (!access.ok) {
        return context.json({ error: access.error, code: access.code }, access.status);
      }
      if (!canPerformBoardAction(access.role, 'comment')) {
        return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
      }

      if (access.role === 'commenter') {
        const existing = await service.getOwnerComment(access.boardOwnerId, boardId, commentId);
        if (!existing) {
          return context.json({ error: 'Comment not found' }, 404);
        }
        if (existing.authorUserId !== auth.scope.actorUserId) {
          return context.json({ error: 'Forbidden', code: 'forbidden' }, 403);
        }
      }

      const deleted = await service.deleteOwnerComment(access.boardOwnerId, boardId, commentId);
      if (!deleted) {
        return context.json({ error: 'Comment not found' }, 404);
      }

      broadcastComment(access.boardOwnerId, boardId, {
        action: 'deleted',
        boardId,
        commentId,
      });

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete board comment' }, 500);
    }
  });

  // Shared board comment endpoints (legacy public read-only board share with signed-in comments)
  router.get('/public-boards/:shareId/comments', async (context) => {
    try {
      const shareId = context.req.param('shareId').trim();
      const result = await service.listPublicBoardComments(shareId);
      if (result.status === 'not_found') {
        return context.json({ error: 'Not found' }, 404);
      }
      return context.json({ comments: result.comments });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to load public board comments' }, 500);
    }
  });

  router.post('/public-boards/:shareId/comments', async (context) => {
    try {
      // Strictly require signed-in authentication — never allow anonymous guest comments.
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) {
        return context.json({ error: auth.error }, auth.status);
      }

      const shareId = context.req.param('shareId').trim();
      const body = (await context.req.json().catch(() => ({}))) as CreateCommentPayload;

      const created = await service.createPublicBoardComment(
        shareId,
        auth.scope.actorUserId,
        auth.scope.claims,
        body,
      );

      if (created.status === 'not_found') {
        return context.json({ error: created.error }, 404);
      }
      if (created.status === 'forbidden') {
        return context.json({ error: created.error }, 403);
      }
      if (created.status === 'bad_request') {
        return context.json({ error: created.error }, 400);
      }

      return context.json({ comment: created.comment });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to post public board comment' }, 500);
    }
  });

  router.delete('/public-boards/:shareId/comments/:commentId', async (context) => {
    try {
      const auth = await authenticate(context.req.header('authorization'));
      if (!auth.ok) {
        return context.json({ error: auth.error }, auth.status);
      }

      const shareId = context.req.param('shareId').trim();
      const commentId = context.req.param('commentId').trim();
      const outcome = await service.deletePublicBoardComment(
        shareId,
        auth.scope.actorUserId,
        auth.scope.dataOwnerId,
        commentId,
      );

      if (outcome === 'not_found') {
        return context.json({ error: 'Not found' }, 404);
      }
      if (outcome === 'forbidden') {
        return context.json({ error: 'Forbidden' }, 403);
      }

      return context.json({ ok: true });
    } catch (error) {
      logger.error(error);
      Sentry.captureException(error);
      return context.json({ error: 'Failed to delete public board comment' }, 500);
    }
  });

  return router;
}

export const boardCommentsRoutes = createBoardCommentsRoutes();
