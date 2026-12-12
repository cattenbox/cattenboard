import { randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq, isNull, ne, or, sql, type SQL } from 'drizzle-orm';
import {
  canCommentBoard,
  canDeleteBoard,
  canEditBoard,
  canManageSharing,
  getBoardRoleCapabilities,
  isBoardRole,
  isShareLinkRole,
  type BoardMemberStatus,
  type BoardRole,
  type BoardRoleCapabilities,
  type ShareLinkRole,
} from '../shared/collaboration';
import {
  buildCollaborationEntitlements,
  hasCachedClerkWorkspacePremium,
  hasPremiumPlan,
  recordClerkWorkspacePremium,
  type CollaborationEntitlements,
} from './billing';
import { db } from './db/client';
import { withSystemRlsContext } from './db/rls';
import { articles, boardMembers, boards, boardShareLinks, userBilling, workspaces } from './db/schema';
import { resolveScopeDefaultBoardRole, type AuthScope } from './lib/auth';
import { logger } from './logger';
import { isBoardShareId, isBoardShared } from './publicBoards';

const SHARE_LINK_TOKEN_PATTERN = /^sh_[a-f0-9]{32}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createBoardMemberId(): string {
  return `mbr_${randomUUID().replace(/-/g, '')}`;
}

export function createBoardShareLinkId(): string {
  return `shl_${randomUUID().replace(/-/g, '')}`;
}

export function createShareLinkToken(): string {
  return `sh_${randomBytes(16).toString('hex')}`;
}

export function isShareLinkToken(value: unknown): value is string {
  return typeof value === 'string' && SHARE_LINK_TOKEN_PATTERN.test(value.trim());
}

export function normalizeCollaboratorEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized || normalized.length > 254 || !EMAIL_PATTERN.test(normalized)) {
    return null;
  }
  return normalized;
}

export function buildTieredSharePath(shareToken: string): string {
  return `/share/${encodeURIComponent(shareToken)}`;
}

// ── In-process Permission Change Event Hook (consumed by Wave 3 RoomManager) ──

export type BoardPermissionChangeReason =
  | 'member_invited'
  | 'role_updated'
  | 'member_removed'
  | 'link_updated'
  | 'link_disabled'
  | 'link_revoked'
  | 'link_reset'
  | 'public_share_disabled'
  | 'public_share_reset'
  | 'board_deleted';

export type BoardPermissionChangedEvent = {
  boardOwnerId: string;
  boardId: string;
  reason: BoardPermissionChangeReason;
  targetUserId?: string | null;
  targetEmail?: string | null;
  memberId?: string | null;
  shareLinkId?: string | null;
  shareLinkRole?: ShareLinkRole | null;
  requireAuth?: boolean;
  expiresAt?: Date | null;
  newRole: BoardRole | null;
  actorUserId: string;
  timestamp: Date;
};

export type BoardPermissionChangedListener = (event: BoardPermissionChangedEvent) => void;

const permissionChangedListeners = new Set<BoardPermissionChangedListener>();

export function onBoardPermissionChanged(listener: BoardPermissionChangedListener): () => void {
  permissionChangedListeners.add(listener);
  return () => {
    permissionChangedListeners.delete(listener);
  };
}

export function emitBoardPermissionChanged(event: BoardPermissionChangedEvent): void {
  for (const listener of Array.from(permissionChangedListeners)) {
    try {
      listener(event);
    } catch (error) {
      logger.error({ err: error, event }, 'Board permission change listener failed');
    }
  }
}

export function clearBoardPermissionListenersForTests(): void {
  permissionChangedListeners.clear();
}

// ── RBAC Action Matrix ──

export type BoardPermissionAction =
  | 'view'
  | 'comment'
  | 'edit'
  | 'ai'
  | 'restore_version'
  | 'manage_sharing'
  | 'delete';

export function canPerformBoardAction(
  role: BoardRole | null | undefined,
  action: BoardPermissionAction,
): boolean {
  if (!isBoardRole(role)) return false;
  switch (action) {
    case 'view':
      return true;
    case 'comment':
      return canCommentBoard(role);
    case 'edit':
    case 'ai':
    case 'restore_version':
      return canEditBoard(role);
    case 'manage_sharing':
      return canManageSharing(role);
    case 'delete':
      return canDeleteBoard(role);
  }
}

// ── Repository & Domain Types ──

export type BoardAccessBoardRecord = {
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId: string;
  name: string;
  revision: number;
  snapshot: unknown;
  publicShareId: string | null;
  sharedAt: Date | null;
  shareIncludesArticles: boolean;
  allowPublicComments: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type BoardMemberRecord = {
  memberId: string;
  boardOwnerId: string;
  boardId: string;
  memberUserId: string | null;
  invitedEmail: string | null;
  role: BoardRole;
  status: BoardMemberStatus;
  inviteTokenHash: string | null;
  invitedBy: string;
  acceptedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type SerializedBoardMember = {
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

export function serializeBoardMember(row: BoardMemberRecord): SerializedBoardMember {
  return {
    memberId: row.memberId,
    boardOwnerId: row.boardOwnerId,
    boardId: row.boardId,
    memberUserId: row.memberUserId,
    invitedEmail: row.invitedEmail,
    role: row.role,
    status: row.status,
    invitedBy: row.invitedBy,
    acceptedAt: row.acceptedAt ? row.acceptedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export type BoardShareLinkRecord = {
  linkId: string;
  boardOwnerId: string;
  boardId: string;
  shareToken: string;
  role: ShareLinkRole;
  requireAuth: boolean;
  includeArticles: boolean;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdBy: string;
  createdAt: Date;
};

export type SerializedBoardShareLink = {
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

export function isShareLinkActive(
  link: Pick<BoardShareLinkRecord, 'revokedAt' | 'expiresAt'>,
  now: Date = new Date(),
): boolean {
  if (link.revokedAt) return false;
  if (link.expiresAt && link.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

export function serializeBoardShareLink(
  link: BoardShareLinkRecord,
  now: Date = new Date(),
): SerializedBoardShareLink {
  const active = isShareLinkActive(link, now);
  return {
    linkId: link.linkId,
    boardOwnerId: link.boardOwnerId,
    boardId: link.boardId,
    shareToken: link.shareToken,
    role: link.role,
    enabled: active,
    requireAuth: link.role !== 'viewer' ? true : link.requireAuth,
    includeArticles: link.includeArticles,
    expiresAt: link.expiresAt ? link.expiresAt.toISOString() : null,
    revokedAt: link.revokedAt ? link.revokedAt.toISOString() : null,
    createdBy: link.createdBy,
    createdAt: link.createdAt.toISOString(),
    sharePath: active ? buildTieredSharePath(link.shareToken) : null,
  };
}

export type ArticleLinkTarget = {
  userId: string;
  articleId: string;
  boardId: string | null;
};

export interface BoardAccessRepository {
  findBoard(ownerId: string, boardId: string): Promise<BoardAccessBoardRecord | null>;
  findBoardByPublicShareId(publicShareId: string): Promise<BoardAccessBoardRecord | null>;
  findWorkspaceDefaultMemberRole(ownerId: string, workspaceId: string): Promise<BoardRole>;
  getOwnerPremiumStatus(boardOwnerId: string): Promise<boolean>;
  findMemberForActor(
    boardOwnerId: string,
    boardId: string,
    criteria: { userId?: string; email?: string; emailVerified?: boolean },
  ): Promise<BoardMemberRecord | null>;
  findMemberById(
    boardOwnerId: string,
    boardId: string,
    memberId: string,
  ): Promise<BoardMemberRecord | null>;
  findMemberByEmail(
    boardOwnerId: string,
    boardId: string,
    email: string,
  ): Promise<BoardMemberRecord | null>;
  findMemberByUserId?(
    boardOwnerId: string,
    boardId: string,
    userId: string,
  ): Promise<BoardMemberRecord | null>;
  listMembersByBoard(boardOwnerId: string, boardId: string): Promise<BoardMemberRecord[]>;
  listMembersForActor(
    criteria: { userId?: string; email?: string; emailVerified?: boolean },
    boardId?: string,
  ): Promise<BoardMemberRecord[]>;
  insertMember(record: BoardMemberRecord): Promise<BoardMemberRecord>;
  updateMember(
    boardOwnerId: string,
    boardId: string,
    memberId: string,
    patch: Partial<Pick<BoardMemberRecord, 'role' | 'status' | 'memberUserId' | 'acceptedAt' | 'updatedAt'>>,
  ): Promise<BoardMemberRecord | null>;
  activateMember(memberId: string, userId: string, now: Date): Promise<BoardMemberRecord | null>;
  revokeMember(
    boardOwnerId: string,
    boardId: string,
    memberId: string,
    now: Date,
  ): Promise<BoardMemberRecord | null>;
  findShareLinkByToken(shareToken: string): Promise<BoardShareLinkRecord | null>;
  listShareLinksByBoard(boardOwnerId: string, boardId: string): Promise<BoardShareLinkRecord[]>;
  findActiveShareLinkByRole(
    boardOwnerId: string,
    boardId: string,
    role: ShareLinkRole,
  ): Promise<BoardShareLinkRecord | null>;
  insertShareLink(record: BoardShareLinkRecord): Promise<BoardShareLinkRecord>;
  updateShareLink(
    linkId: string,
    patch: Partial<Pick<BoardShareLinkRecord, 'requireAuth' | 'includeArticles' | 'expiresAt' | 'revokedAt'>>,
  ): Promise<BoardShareLinkRecord | null>;
  revokeShareLinksByRole(
    boardOwnerId: string,
    boardId: string,
    role: ShareLinkRole,
    revokedAt: Date,
  ): Promise<BoardShareLinkRecord[]>;
  findArticleLinkTarget(ownerId: string, articleId: string): Promise<ArticleLinkTarget | null>;
}

function coerceBoardRole(value: unknown, fallback: BoardRole = 'editor'): BoardRole {
  return isBoardRole(value) ? value : fallback;
}

function coerceMemberStatus(value: unknown): BoardMemberStatus {
  if (value === 'active' || value === 'pending' || value === 'revoked') return value;
  return 'pending';
}

function coerceShareLinkRole(value: unknown): ShareLinkRole {
  return isShareLinkRole(value) ? value : 'viewer';
}

function toBoardMemberRecord(row: typeof boardMembers.$inferSelect): BoardMemberRecord {
  return {
    memberId: row.memberId,
    boardOwnerId: row.boardOwnerId,
    boardId: row.boardId,
    memberUserId: row.memberUserId,
    invitedEmail: row.invitedEmail,
    role: coerceBoardRole(row.role, 'viewer'),
    status: coerceMemberStatus(row.status),
    inviteTokenHash: row.inviteTokenHash,
    invitedBy: row.invitedBy,
    acceptedAt: row.acceptedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toBoardShareLinkRecord(row: typeof boardShareLinks.$inferSelect): BoardShareLinkRecord {
  return {
    linkId: row.linkId,
    boardOwnerId: row.boardOwnerId,
    boardId: row.boardId,
    shareToken: row.shareToken,
    role: coerceShareLinkRole(row.role),
    requireAuth: row.requireAuth,
    includeArticles: row.includeArticles,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

// ── Drizzle Repository Implementation ──

export function createDrizzleBoardAccessRepository(database: typeof db = db): BoardAccessRepository {
  const runSystem = async <T>(fn: (tx: typeof db) => Promise<T>): Promise<T> => {
    if (typeof (database as { transaction?: unknown }).transaction === 'function') {
      return withSystemRlsContext((tx) => fn(tx as unknown as typeof db), database);
    }
    return fn(database);
  };

  return {
    async findBoard(ownerId, boardId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(boards)
          .where(and(eq(boards.userId, ownerId), eq(boards.boardId, boardId)))
          .limit(1);
        return row ?? null;
      });
    },

    async findBoardByPublicShareId(publicShareId) {
      if (!isBoardShareId(publicShareId)) return null;
      return runSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(boards)
          .where(eq(boards.publicShareId, publicShareId))
          .limit(1);
        return row ?? null;
      });
    },

    async findWorkspaceDefaultMemberRole(ownerId, workspaceId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select({ defaultMemberRole: workspaces.defaultMemberRole })
          .from(workspaces)
          .where(and(eq(workspaces.userId, ownerId), eq(workspaces.workspaceId, workspaceId)))
          .limit(1);
        return coerceBoardRole(row?.defaultMemberRole, 'editor');
      });
    },

    async getOwnerPremiumStatus(boardOwnerId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select({ isPremium: userBilling.isPremium })
          .from(userBilling)
          .where(eq(userBilling.userId, boardOwnerId))
          .limit(1);
        return Boolean(row?.isPremium);
      });
    },

    async findMemberForActor(boardOwnerId, boardId, criteria) {
      const normalizedEmail = criteria.email ? criteria.email.trim().toLowerCase() : undefined;
      const matchers: SQL[] = [];
      if (criteria.userId) {
        matchers.push(eq(boardMembers.memberUserId, criteria.userId));
      }
      // Pending email invitations may ONLY match when the actor's email is verified
      // AND the row is still unbound (`status = 'pending' AND member_user_id IS NULL`).
      // Active rows bound to another `member_user_id` MUST NEVER match by email.
      if (normalizedEmail && criteria.emailVerified === true) {
        matchers.push(
          and(
            eq(boardMembers.status, 'pending'),
            isNull(boardMembers.memberUserId),
            sql`lower(${boardMembers.invitedEmail}) = ${normalizedEmail}`,
          )!,
        );
      }
      if (matchers.length === 0) return null;

      return runSystem(async (tx) => {
        const rows = await tx
          .select()
          .from(boardMembers)
          .where(
            and(
              eq(boardMembers.boardOwnerId, boardOwnerId),
              eq(boardMembers.boardId, boardId),
              ne(boardMembers.status, 'revoked'),
              matchers.length === 1 ? matchers[0] : or(...matchers),
            ),
          );

        if (rows.length === 0) return null;
        const byUserId = criteria.userId
          ? rows.find((r) => r.memberUserId === criteria.userId)
          : undefined;
        return toBoardMemberRecord(byUserId ?? rows[0]);
      });
    },

    async findMemberById(boardOwnerId, boardId, memberId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(boardMembers)
          .where(
            and(
              eq(boardMembers.boardOwnerId, boardOwnerId),
              eq(boardMembers.boardId, boardId),
              eq(boardMembers.memberId, memberId),
            ),
          )
          .limit(1);
        return row ? toBoardMemberRecord(row) : null;
      });
    },

    async findMemberByEmail(boardOwnerId, boardId, email) {
      const normalizedEmail = email.trim().toLowerCase();
      return runSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(boardMembers)
          .where(
            and(
              eq(boardMembers.boardOwnerId, boardOwnerId),
              eq(boardMembers.boardId, boardId),
              sql`lower(${boardMembers.invitedEmail}) = ${normalizedEmail}`,
            ),
          )
          .orderBy(desc(boardMembers.updatedAt))
          .limit(1);
        return row ? toBoardMemberRecord(row) : null;
      });
    },

    async findMemberByUserId(boardOwnerId, boardId, userId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(boardMembers)
          .where(
            and(
              eq(boardMembers.boardOwnerId, boardOwnerId),
              eq(boardMembers.boardId, boardId),
              eq(boardMembers.memberUserId, userId),
            ),
          )
          .orderBy(desc(boardMembers.updatedAt))
          .limit(1);
        return row ? toBoardMemberRecord(row) : null;
      });
    },

    async listMembersByBoard(boardOwnerId, boardId) {
      return runSystem(async (tx) => {
        const rows = await tx
          .select()
          .from(boardMembers)
          .where(
            and(
              eq(boardMembers.boardOwnerId, boardOwnerId),
              eq(boardMembers.boardId, boardId),
              ne(boardMembers.status, 'revoked'),
            ),
          )
          .orderBy(desc(boardMembers.createdAt));
        return rows.map(toBoardMemberRecord);
      });
    },

    async listMembersForActor(criteria, boardId) {
      const normalizedEmail = criteria.email ? criteria.email.trim().toLowerCase() : undefined;
      const matchers = [];
      if (criteria.userId) {
        matchers.push(eq(boardMembers.memberUserId, criteria.userId));
      }
      if (normalizedEmail && criteria.emailVerified === true) {
        matchers.push(
          and(
            eq(boardMembers.status, 'pending'),
            isNull(boardMembers.memberUserId),
            sql`lower(${boardMembers.invitedEmail}) = ${normalizedEmail}`,
          )!,
        );
      }
      if (matchers.length === 0) return [];

      const conditions = [
        ne(boardMembers.status, 'revoked'),
        matchers.length === 1 ? matchers[0] : or(...matchers),
      ];
      if (boardId) {
        conditions.push(eq(boardMembers.boardId, boardId));
      }

      return runSystem(async (tx) => {
        const rows = await tx
          .select()
          .from(boardMembers)
          .where(and(...conditions))
          .orderBy(desc(boardMembers.updatedAt));
        return rows.map(toBoardMemberRecord);
      });
    },

    async insertMember(record) {
      return runSystem(async (tx) => {
        const [inserted] = await tx
          .insert(boardMembers)
          .values({
            memberId: record.memberId,
            boardOwnerId: record.boardOwnerId,
            boardId: record.boardId,
            memberUserId: record.memberUserId,
            invitedEmail: record.invitedEmail,
            role: record.role,
            status: record.status,
            inviteTokenHash: record.inviteTokenHash,
            invitedBy: record.invitedBy,
            acceptedAt: record.acceptedAt,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
          })
          .returning();
        return toBoardMemberRecord(inserted);
      });
    },

    async updateMember(boardOwnerId, boardId, memberId, patch) {
      return runSystem(async (tx) => {
        const [updated] = await tx
          .update(boardMembers)
          .set({
            ...(patch.role !== undefined ? { role: patch.role } : {}),
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.memberUserId !== undefined ? { memberUserId: patch.memberUserId } : {}),
            ...(patch.acceptedAt !== undefined ? { acceptedAt: patch.acceptedAt } : {}),
            updatedAt: patch.updatedAt ?? new Date(),
          })
          .where(
            and(
              eq(boardMembers.boardOwnerId, boardOwnerId),
              eq(boardMembers.boardId, boardId),
              eq(boardMembers.memberId, memberId),
            ),
          )
          .returning();
        return updated ? toBoardMemberRecord(updated) : null;
      });
    },

    async activateMember(memberId, userId, now) {
      return runSystem(async (tx) => {
        const [updated] = await tx
          .update(boardMembers)
          .set({
            memberUserId: userId,
            status: 'active',
            acceptedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(boardMembers.memberId, memberId),
              eq(boardMembers.status, 'pending'),
              isNull(boardMembers.memberUserId),
            ),
          )
          .returning();
        return updated ? toBoardMemberRecord(updated) : null;
      });
    },

    async revokeMember(boardOwnerId, boardId, memberId, now) {
      return runSystem(async (tx) => {
        const [updated] = await tx
          .update(boardMembers)
          .set({
            status: 'revoked',
            updatedAt: now,
          })
          .where(
            and(
              eq(boardMembers.boardOwnerId, boardOwnerId),
              eq(boardMembers.boardId, boardId),
              eq(boardMembers.memberId, memberId),
            ),
          )
          .returning();
        return updated ? toBoardMemberRecord(updated) : null;
      });
    },

    async findShareLinkByToken(shareToken) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(boardShareLinks)
          .where(eq(boardShareLinks.shareToken, shareToken))
          .limit(1);
        return row ? toBoardShareLinkRecord(row) : null;
      });
    },

    async listShareLinksByBoard(boardOwnerId, boardId) {
      return runSystem(async (tx) => {
        const rows = await tx
          .select()
          .from(boardShareLinks)
          .where(
            and(
              eq(boardShareLinks.boardOwnerId, boardOwnerId),
              eq(boardShareLinks.boardId, boardId),
              isNull(boardShareLinks.revokedAt),
            ),
          )
          .orderBy(desc(boardShareLinks.createdAt));
        return rows.map(toBoardShareLinkRecord);
      });
    },

    async findActiveShareLinkByRole(boardOwnerId, boardId, role) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select()
          .from(boardShareLinks)
          .where(
            and(
              eq(boardShareLinks.boardOwnerId, boardOwnerId),
              eq(boardShareLinks.boardId, boardId),
              eq(boardShareLinks.role, role),
              isNull(boardShareLinks.revokedAt),
            ),
          )
          .orderBy(desc(boardShareLinks.createdAt))
          .limit(1);
        return row ? toBoardShareLinkRecord(row) : null;
      });
    },

    async insertShareLink(record) {
      return runSystem(async (tx) => {
        const [inserted] = await tx
          .insert(boardShareLinks)
          .values({
            linkId: record.linkId,
            boardOwnerId: record.boardOwnerId,
            boardId: record.boardId,
            shareToken: record.shareToken,
            role: record.role,
            requireAuth: record.requireAuth,
            includeArticles: record.includeArticles,
            expiresAt: record.expiresAt,
            revokedAt: record.revokedAt,
            createdBy: record.createdBy,
            createdAt: record.createdAt,
          })
          .returning();
        return toBoardShareLinkRecord(inserted);
      });
    },

    async updateShareLink(linkId, patch) {
      return runSystem(async (tx) => {
        const [updated] = await tx
          .update(boardShareLinks)
          .set({
            ...(patch.requireAuth !== undefined ? { requireAuth: patch.requireAuth } : {}),
            ...(patch.includeArticles !== undefined ? { includeArticles: patch.includeArticles } : {}),
            ...(patch.expiresAt !== undefined ? { expiresAt: patch.expiresAt } : {}),
            ...(patch.revokedAt !== undefined ? { revokedAt: patch.revokedAt } : {}),
          })
          .where(eq(boardShareLinks.linkId, linkId))
          .returning();
        return updated ? toBoardShareLinkRecord(updated) : null;
      });
    },

    async revokeShareLinksByRole(boardOwnerId, boardId, role, revokedAt) {
      return runSystem(async (tx) => {
        const updated = await tx
          .update(boardShareLinks)
          .set({ revokedAt })
          .where(
            and(
              eq(boardShareLinks.boardOwnerId, boardOwnerId),
              eq(boardShareLinks.boardId, boardId),
              eq(boardShareLinks.role, role),
              isNull(boardShareLinks.revokedAt),
            ),
          )
          .returning();
        return updated.map(toBoardShareLinkRecord);
      });
    },

    async findArticleLinkTarget(ownerId, articleId) {
      return runSystem(async (tx) => {
        const [row] = await tx
          .select({
            userId: articles.userId,
            articleId: articles.articleId,
            boardId: articles.boardId,
          })
          .from(articles)
          .where(and(eq(articles.userId, ownerId), eq(articles.articleId, articleId)))
          .limit(1);
        return row ?? null;
      });
    },
  };
}

// ── In-Memory Repository Implementation (for deterministic unit & HTTP tests) ──

export type InMemoryBoardAccessSeed = {
  boards?: BoardAccessBoardRecord[];
  members?: BoardMemberRecord[];
  shareLinks?: BoardShareLinkRecord[];
  workspaceDefaultRoles?: Record<string, BoardRole>; // key: `${ownerId}:${workspaceId}`
  premiumOwners?: string[];
  articles?: ArticleLinkTarget[];
};

export function createInMemoryBoardAccessRepository(seed: InMemoryBoardAccessSeed = {}) {
  const boardMap = new Map<string, BoardAccessBoardRecord>(
    (seed.boards ?? []).map((b) => [`${b.userId}:${b.boardId}`, { ...b }]),
  );
  const memberMap = new Map<string, BoardMemberRecord>(
    (seed.members ?? []).map((m) => [m.memberId, { ...m }]),
  );
  const linkMap = new Map<string, BoardShareLinkRecord>(
    (seed.shareLinks ?? []).map((l) => [l.linkId, { ...l }]),
  );
  const workspaceRoles = new Map<string, BoardRole>(
    Object.entries(seed.workspaceDefaultRoles ?? {}),
  );
  const premiumOwners = new Set<string>(seed.premiumOwners ?? []);
  const articleMap = new Map<string, ArticleLinkTarget>(
    (seed.articles ?? []).map((a) => [`${a.userId}:${a.articleId}`, { ...a }]),
  );

  const repo: BoardAccessRepository & {
    upsertBoard(board: BoardAccessBoardRecord): void;
    deleteBoard(ownerId: string, boardId: string): void;
    setOwnerPremium(ownerId: string, isPremium: boolean): void;
    setWorkspaceDefaultRole(ownerId: string, workspaceId: string, role: BoardRole): void;
    upsertArticleTarget(article: ArticleLinkTarget): void;
  } = {
    upsertBoard(board) {
      boardMap.set(`${board.userId}:${board.boardId}`, { ...board });
    },
    deleteBoard(ownerId, boardId) {
      boardMap.delete(`${ownerId}:${boardId}`);
    },
    setOwnerPremium(ownerId, isPremium) {
      if (isPremium) premiumOwners.add(ownerId);
      else premiumOwners.delete(ownerId);
    },
    setWorkspaceDefaultRole(ownerId, workspaceId, role) {
      workspaceRoles.set(`${ownerId}:${workspaceId}`, role);
    },
    upsertArticleTarget(article) {
      articleMap.set(`${article.userId}:${article.articleId}`, { ...article });
    },

    async findBoard(ownerId, boardId) {
      const row = boardMap.get(`${ownerId}:${boardId}`);
      return row ? { ...row } : null;
    },

    async findBoardByPublicShareId(publicShareId) {
      if (!isBoardShareId(publicShareId)) return null;
      for (const row of boardMap.values()) {
        if (row.publicShareId === publicShareId) return { ...row };
      }
      return null;
    },

    async findWorkspaceDefaultMemberRole(ownerId, workspaceId) {
      return workspaceRoles.get(`${ownerId}:${workspaceId}`) ?? 'editor';
    },

    async getOwnerPremiumStatus(boardOwnerId) {
      return premiumOwners.has(boardOwnerId);
    },

    async findMemberForActor(boardOwnerId, boardId, criteria) {
      const email = criteria.email?.trim().toLowerCase();
      const candidates = Array.from(memberMap.values()).filter(
        (m) =>
          m.boardOwnerId === boardOwnerId &&
          m.boardId === boardId &&
          m.status !== 'revoked' &&
          ((criteria.userId && m.memberUserId === criteria.userId) ||
            (email &&
              criteria.emailVerified === true &&
              m.status === 'pending' &&
              m.memberUserId === null &&
              m.invitedEmail?.toLowerCase() === email)),
      );
      if (candidates.length === 0) return null;
      const byUserId = criteria.userId
        ? candidates.find((m) => m.memberUserId === criteria.userId)
        : undefined;
      return { ...(byUserId ?? candidates[0]) };
    },

    async findMemberById(boardOwnerId, boardId, memberId) {
      const found = memberMap.get(memberId);
      if (!found || found.boardOwnerId !== boardOwnerId || found.boardId !== boardId) return null;
      return { ...found };
    },

    async findMemberByEmail(boardOwnerId, boardId, email) {
      const normalized = email.trim().toLowerCase();
      const matches = Array.from(memberMap.values())
        .filter(
          (m) =>
            m.boardOwnerId === boardOwnerId &&
            m.boardId === boardId &&
            m.invitedEmail?.toLowerCase() === normalized,
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      return matches[0] ? { ...matches[0] } : null;
    },

    async findMemberByUserId(boardOwnerId, boardId, userId) {
      const matches = Array.from(memberMap.values())
        .filter(
          (m) =>
            m.boardOwnerId === boardOwnerId &&
            m.boardId === boardId &&
            m.memberUserId === userId,
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      return matches[0] ? { ...matches[0] } : null;
    },

    async listMembersByBoard(boardOwnerId, boardId) {
      return Array.from(memberMap.values())
        .filter((m) => m.boardOwnerId === boardOwnerId && m.boardId === boardId && m.status !== 'revoked')
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((m) => ({ ...m }));
    },

    async listMembersForActor(criteria, boardId) {
      const email = criteria.email?.trim().toLowerCase();
      return Array.from(memberMap.values())
        .filter(
          (m) =>
            m.status !== 'revoked' &&
            (!boardId || m.boardId === boardId) &&
            ((criteria.userId && m.memberUserId === criteria.userId) ||
              (email &&
                criteria.emailVerified === true &&
                m.status === 'pending' &&
                m.memberUserId === null &&
                m.invitedEmail?.toLowerCase() === email)),
        )
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
        .map((m) => ({ ...m }));
    },

    async insertMember(record) {
      const copy = { ...record };
      memberMap.set(copy.memberId, copy);
      return { ...copy };
    },

    async updateMember(boardOwnerId, boardId, memberId, patch) {
      const found = memberMap.get(memberId);
      if (!found || found.boardOwnerId !== boardOwnerId || found.boardId !== boardId) return null;
      const updated: BoardMemberRecord = {
        ...found,
        ...(patch.role !== undefined ? { role: patch.role } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.memberUserId !== undefined ? { memberUserId: patch.memberUserId } : {}),
        ...(patch.acceptedAt !== undefined ? { acceptedAt: patch.acceptedAt } : {}),
        updatedAt: patch.updatedAt ?? new Date(),
      };
      memberMap.set(memberId, updated);
      return { ...updated };
    },

    async activateMember(memberId, userId, now) {
      const found = memberMap.get(memberId);
      if (!found || found.status !== 'pending' || found.memberUserId !== null) return null;
      const updated: BoardMemberRecord = {
        ...found,
        memberUserId: userId,
        status: 'active',
        acceptedAt: found.acceptedAt ?? now,
        updatedAt: now,
      };
      memberMap.set(memberId, updated);
      return { ...updated };
    },

    async revokeMember(boardOwnerId, boardId, memberId, now) {
      const found = memberMap.get(memberId);
      if (!found || found.boardOwnerId !== boardOwnerId || found.boardId !== boardId) return null;
      const updated: BoardMemberRecord = {
        ...found,
        status: 'revoked',
        updatedAt: now,
      };
      memberMap.set(memberId, updated);
      return { ...updated };
    },

    async findShareLinkByToken(shareToken) {
      for (const link of linkMap.values()) {
        if (link.shareToken === shareToken) return { ...link };
      }
      return null;
    },

    async listShareLinksByBoard(boardOwnerId, boardId) {
      return Array.from(linkMap.values())
        .filter(
          (l) => l.boardOwnerId === boardOwnerId && l.boardId === boardId && l.revokedAt === null,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((l) => ({ ...l }));
    },

    async findActiveShareLinkByRole(boardOwnerId, boardId, role) {
      const matches = Array.from(linkMap.values())
        .filter(
          (l) =>
            l.boardOwnerId === boardOwnerId &&
            l.boardId === boardId &&
            l.role === role &&
            l.revokedAt === null,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return matches[0] ? { ...matches[0] } : null;
    },

    async insertShareLink(record) {
      const copy = { ...record };
      linkMap.set(copy.linkId, copy);
      return { ...copy };
    },

    async updateShareLink(linkId, patch) {
      const found = linkMap.get(linkId);
      if (!found) return null;
      const updated: BoardShareLinkRecord = {
        ...found,
        ...(patch.requireAuth !== undefined ? { requireAuth: patch.requireAuth } : {}),
        ...(patch.includeArticles !== undefined ? { includeArticles: patch.includeArticles } : {}),
        ...(patch.expiresAt !== undefined ? { expiresAt: patch.expiresAt } : {}),
        ...(patch.revokedAt !== undefined ? { revokedAt: patch.revokedAt } : {}),
      };
      linkMap.set(linkId, updated);
      return { ...updated };
    },

    async revokeShareLinksByRole(boardOwnerId, boardId, role, revokedAt) {
      const revoked: BoardShareLinkRecord[] = [];
      for (const [id, link] of linkMap.entries()) {
        if (
          link.boardOwnerId === boardOwnerId &&
          link.boardId === boardId &&
          link.role === role &&
          link.revokedAt === null
        ) {
          const next = { ...link, revokedAt };
          linkMap.set(id, next);
          revoked.push({ ...next });
        }
      }
      return revoked;
    },

    async findArticleLinkTarget(ownerId, articleId) {
      const found = articleMap.get(`${ownerId}:${articleId}`);
      return found ? { ...found } : null;
    },
  };

  return repo;
}

// ── Unified Board Access Resolver ──

export type BoardAccessActor = {
  actorUserId?: string | null;
  actorEmail?: string | null;
  actorEmailVerified?: boolean;
  actorName?: string | null;
  actorAvatarUrl?: string | null;
  dataOwnerId?: string | null;
  workspaceId?: string | null;
  orgId?: string | null;
  orgRole?: string | null;
  authType?: 'clerk' | 'api_token';
  apiTokenAllowDirectWrite?: boolean;
  claims?: Record<string, unknown>;
};

export type ResolveBoardAccessInput = {
  boardId: string;
  actor?: BoardAccessActor | AuthScope | null;
  requestedOwnerId?: string | null;
  shareToken?: string | null;
  publicShareId?: string | null;
};

export type BoardAccessVia =
  | 'owner_workspace'
  | 'explicit_member'
  | 'share_link'
  | 'public_share';

export type ResolvedBoardAccess = {
  ok: true;
  boardOwnerId: string;
  boardId: string;
  workspaceId: string;
  projectId: string;
  role: BoardRole;
  via: BoardAccessVia;
  shareLinkId: string | null;
  shareLinkExpiresAt?: Date | null;
  shareIncludeArticles?: boolean;
  capabilities: BoardRoleCapabilities;
  entitlements: CollaborationEntitlements;
  isOwnerWorkspacePremium: boolean;
  isAuthenticated: boolean;
  canView: boolean;
  canEdit: boolean;
  canComment: boolean;
  canManageSharing: boolean;
  canDelete: boolean;
  board: BoardAccessBoardRecord;
};

export type BoardAccessDeniedCode =
  | 'login_required'
  | 'board_not_found'
  | 'ambiguous_board_owner'
  | 'forbidden'
  | 'share_link_invalid'
  | 'share_link_expired'
  | 'share_link_revoked';

export type BoardAccessDenied = {
  ok: false;
  status: 400 | 401 | 403 | 404;
  code: BoardAccessDeniedCode;
  error: string;
  boardId?: string;
  boardOwnerId?: string;
  requiredRole?: ShareLinkRole;
};

export type ResolveBoardAccessResult = ResolvedBoardAccess | BoardAccessDenied;

export type SharedBoardEntry = {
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

function extractVerifiedEmailFromActor(actor?: BoardAccessActor | AuthScope | null): {
  email?: string;
  emailVerified: boolean;
} {
  if (!actor) return { emailVerified: false };
  const claims = actor.claims;
  let email: string | undefined;
  if (typeof actor.actorEmail === 'string' && actor.actorEmail.trim()) {
    email = actor.actorEmail.trim().toLowerCase();
  } else if (claims) {
    const candidate =
      typeof claims.email === 'string'
        ? claims.email
        : typeof claims.primary_email_address === 'string'
          ? claims.primary_email_address
          : undefined;
    if (candidate && candidate.trim()) {
      email = candidate.trim().toLowerCase();
    }
  }
  const emailVerified = Boolean(
    email &&
      (actor.actorEmailVerified === true || claims?.email_verified === true),
  );
  return { email, emailVerified };
}

export function extractActorDisplayName(
  actor?: BoardAccessActor | AuthScope | null,
  explicitName?: string | null,
): string {
  if (typeof explicitName === 'string' && explicitName.trim()) {
    return explicitName.trim().slice(0, 80);
  }
  if (actor?.actorName && actor.actorName.trim()) {
    return actor.actorName.trim().slice(0, 80);
  }
  const claims = actor?.claims;
  if (claims) {
    const candidates = [claims.name, claims.full_name, claims.username, claims.email];
    for (const value of candidates) {
      if (typeof value === 'string' && value.trim()) {
        return value.trim().slice(0, 80);
      }
    }
  }
  if (actor?.actorEmail) return actor.actorEmail;
  return actor?.actorUserId ? 'Member' : 'Guest';
}

export function extractActorAvatarUrl(
  actor?: BoardAccessActor | AuthScope | null,
  explicitAvatarUrl?: string | null,
): string | null {
  if (typeof explicitAvatarUrl === 'string' && explicitAvatarUrl.trim()) {
    return explicitAvatarUrl.trim().slice(0, 512);
  }
  if (actor && 'actorAvatarUrl' in actor && typeof actor.actorAvatarUrl === 'string' && actor.actorAvatarUrl.trim()) {
    return actor.actorAvatarUrl.trim().slice(0, 512);
  }
  const claims = actor?.claims;
  if (claims) {
    for (const key of ['image_url', 'picture', 'avatar_url'] as const) {
      const val = claims[key];
      if (typeof val === 'string' && val.trim()) {
        return val.trim().slice(0, 512);
      }
    }
  }
  return null;
}

export type BoardAccessService = ReturnType<typeof createBoardAccessService>;

export function createBoardAccessService(
  repo: BoardAccessRepository = createDrizzleBoardAccessRepository(),
  options: { now?: () => Date } = {},
) {
  const getNow = options.now ?? (() => new Date());

  const resolveBoardAccess = async (
    input: ResolveBoardAccessInput,
  ): Promise<ResolveBoardAccessResult> => {
    const now = getNow();
    const boardId = input.boardId.trim();
    const actor = input.actor ?? null;
    const actorUserId = actor?.actorUserId?.trim() || undefined;
    const { email: actorEmail, emailVerified: actorEmailVerified } = extractVerifiedEmailFromActor(actor);
    const actorDataOwnerId = actor?.dataOwnerId?.trim() || undefined;
    const isAuthenticated = Boolean(actorUserId);
    const requestedOwnerId = input.requestedOwnerId?.trim() || undefined;
    const shareToken = input.shareToken?.trim() || undefined;
    const publicShareId = input.publicShareId?.trim() || undefined;

    // Step 1: Inspect optional share link token if supplied.
    let shareLinkRecord: BoardShareLinkRecord | null = null;
    let shareLinkError: BoardAccessDenied | null = null;
    if (shareToken) {
      const foundLink = await repo.findShareLinkByToken(shareToken);
      if (!foundLink || (boardId && foundLink.boardId !== boardId)) {
        shareLinkError = {
          ok: false,
          status: 404,
          code: 'share_link_invalid',
          error: 'Share link is invalid',
        };
      } else if (foundLink.revokedAt !== null) {
        shareLinkError = {
          ok: false,
          status: 403,
          code: 'share_link_revoked',
          error: 'Share link has been revoked',
          boardId: foundLink.boardId,
          boardOwnerId: foundLink.boardOwnerId,
        };
      } else if (foundLink.expiresAt !== null && foundLink.expiresAt.getTime() <= now.getTime()) {
        shareLinkError = {
          ok: false,
          status: 403,
          code: 'share_link_expired',
          error: 'Share link has expired',
          boardId: foundLink.boardId,
          boardOwnerId: foundLink.boardOwnerId,
        };
      } else {
        shareLinkRecord = foundLink;
      }
    }

    const isApiToken = actor?.authType === 'api_token';

    // Workspace-scoped API tokens (`cbx_...`) are strictly bound to their owning workspace
    // (`actorDataOwnerId`) and may NEVER target another workspace or fall back via board_members.
    if (isApiToken && requestedOwnerId && actorDataOwnerId && requestedOwnerId !== actorDataOwnerId) {
      return {
        ok: false,
        status: 403,
        code: 'forbidden',
        error: 'API token is scoped to a single workspace',
        boardId,
        boardOwnerId: requestedOwnerId,
      };
    }

    // Step 2: Locate the target board & canonical `boardOwnerId`.
    let board: BoardAccessBoardRecord | null = null;

    if (requestedOwnerId) {
      board = await repo.findBoard(requestedOwnerId, boardId);
    } else if (shareLinkRecord) {
      board = await repo.findBoard(shareLinkRecord.boardOwnerId, boardId);
    } else if (publicShareId) {
      const shared = await repo.findBoardByPublicShareId(publicShareId);
      if (shared && (!boardId || shared.boardId === boardId)) {
        board = shared;
      }
    } else if (actorDataOwnerId) {
      // First look in the caller's own workspace/org (actor.orgId ?? actor.userId).
      board = await repo.findBoard(actorDataOwnerId, boardId);

      // Cross-org fallback: look up explicit membership in `board_members` for this boardId.
      // Never allow workspace-scoped API tokens to cross workspace boundaries, and never
      // pick an arbitrary tenant when multiple distinct owners match (e.g. `default`).
      if (!board && !isApiToken && (actorUserId || (actorEmail && actorEmailVerified))) {
        const memberships = await repo.listMembersForActor(
          { userId: actorUserId, email: actorEmail, emailVerified: actorEmailVerified },
          boardId,
        );
        const matchedBoards: BoardAccessBoardRecord[] = [];
        const seenOwners = new Set<string>();
        for (const membership of memberships) {
          if (seenOwners.has(membership.boardOwnerId)) continue;
          seenOwners.add(membership.boardOwnerId);
          const candidate = await repo.findBoard(membership.boardOwnerId, boardId);
          if (candidate) {
            matchedBoards.push(candidate);
          }
        }
        if (matchedBoards.length === 1) {
          board = matchedBoards[0];
        } else if (matchedBoards.length > 1) {
          return {
            ok: false,
            status: 400,
            code: 'ambiguous_board_owner',
            error: 'Multiple shared boards match this boardId; specify boardOwnerId',
            boardId,
          };
        }
      }
    }

    if (!board) {
      if (shareLinkError) return shareLinkError;
      return {
        ok: false,
        status: 404,
        code: 'board_not_found',
        error: 'No saved board',
        boardId,
      };
    }

    const boardOwnerId = board.userId;

    const buildSuccess = async (
      role: BoardRole,
      via: BoardAccessVia,
      shareLinkId: string | null,
      extra: { shareLinkExpiresAt?: Date | null; shareIncludeArticles?: boolean } = {},
    ): Promise<ResolvedBoardAccess> => {
      const hasClerkPremium = Boolean(
        actorDataOwnerId === boardOwnerId &&
          actor?.claims &&
          hasPremiumPlan(actor.claims, { boardOwnerId }),
      );
      if (hasClerkPremium) {
        recordClerkWorkspacePremium(boardOwnerId);
      }
      const ownerDbPremium =
        hasClerkPremium || hasCachedClerkWorkspacePremium(boardOwnerId)
          ? true
          : await repo.getOwnerPremiumStatus(boardOwnerId);
      const isOwnerWorkspacePremium = hasClerkPremium || ownerDbPremium;
      const entitlements = buildCollaborationEntitlements(isOwnerWorkspacePremium);
      const capabilities = getBoardRoleCapabilities(role);

      return {
        ok: true,
        boardOwnerId,
        boardId: board.boardId,
        workspaceId: board.workspaceId,
        projectId: board.projectId,
        role,
        via,
        shareLinkId,
        ...(extra.shareLinkExpiresAt !== undefined ? { shareLinkExpiresAt: extra.shareLinkExpiresAt } : {}),
        shareIncludeArticles: extra.shareIncludeArticles ?? true,
        capabilities,
        entitlements,
        isOwnerWorkspacePremium,
        isAuthenticated,
        canView: capabilities.canView,
        canEdit: capabilities.canEdit,
        canComment: capabilities.canComment,
        canManageSharing: capabilities.canManageSharing,
        canDelete: capabilities.canDelete,
        board,
      };
    };

    // Step 3: Priority 1 & 2 — Authenticated internal workspace member & explicit board_members.
    if (isAuthenticated && actorUserId) {
      let explicitMember = await repo.findMemberForActor(boardOwnerId, board.boardId, {
        userId: actorUserId,
        email: actorEmail,
        emailVerified: actorEmailVerified,
      });

      // Auto-bind ONLY unbound pending email invites (`status === 'pending' && memberUserId === null`)
      // when the actor's email is verified. Never overwrite an existing `memberUserId`.
      if (
        explicitMember &&
        explicitMember.status === 'pending' &&
        explicitMember.memberUserId === null &&
        actorEmailVerified
      ) {
        const activated = await repo.activateMember(explicitMember.memberId, actorUserId, now);
        if (activated) explicitMember = activated;
      }

      const isInternalWorkspaceMember = Boolean(
        actorDataOwnerId && actorDataOwnerId === boardOwnerId,
      );

      if (isInternalWorkspaceMember) {
        // Explicit per-board role override takes precedence (including for API tokens created by
        // a downgraded user, so an API token cannot bypass a board_members downgrade).
        if (explicitMember) {
          const effectiveRole: BoardRole =
            actor?.authType === 'api_token' && explicitMember.role === 'owner'
              ? 'editor'
              : explicitMember.role;
          return buildSuccess(effectiveRole, 'explicit_member', null);
        }

        const defaultMemberRole = await repo.findWorkspaceDefaultMemberRole(
          boardOwnerId,
          board.workspaceId,
        );
        const defaultRole = resolveScopeDefaultBoardRole(
          {
            orgId: actor?.orgId ?? undefined,
            orgRole: actor?.orgRole ?? undefined,
            authType: actor?.authType,
          },
          defaultMemberRole,
        );
        return buildSuccess(defaultRole, 'owner_workspace', null);
      }

      if (explicitMember) {
        // API tokens are never promoted to 'owner'.
        const effectiveRole: BoardRole =
          actor?.authType === 'api_token' && explicitMember.role === 'owner'
            ? 'editor'
            : explicitMember.role;
        return buildSuccess(effectiveRole, 'explicit_member', null);
      }
    }

    // Step 4: Priority 3 — Active tiered share link (`board_share_links`).
    if (shareLinkRecord && shareLinkRecord.boardOwnerId === boardOwnerId) {
      const mustLogin =
        shareLinkRecord.role === 'commenter' ||
        shareLinkRecord.role === 'editor' ||
        shareLinkRecord.requireAuth;

      if (mustLogin && !isAuthenticated) {
        return {
          ok: false,
          status: 401,
          code: 'login_required',
          error: 'Sign in required to access this share link',
          boardId: board.boardId,
          boardOwnerId,
          requiredRole: shareLinkRecord.role,
        };
      }

      return buildSuccess(shareLinkRecord.role, 'share_link', shareLinkRecord.linkId, {
        shareLinkExpiresAt: shareLinkRecord.expiresAt,
        shareIncludeArticles: shareLinkRecord.includeArticles,
      });
    }

    // Step 5: Priority 4 — Legacy public read-only share (`boards.public_share_id`).
    if (
      publicShareId &&
      board.publicShareId === publicShareId &&
      isBoardShared(board)
    ) {
      return buildSuccess('viewer', 'public_share', null, {
        shareIncludeArticles: board.shareIncludesArticles,
      });
    }

    if (shareLinkError) {
      return shareLinkError;
    }

    return {
      ok: false,
      status: 403,
      code: 'forbidden',
      error: 'Forbidden',
      boardId: board.boardId,
      boardOwnerId,
    };
  };

  /**
   * Resolves access to a board-associated article.
   * Strictly enforces `articles.board_id === boardId` and share-link `includeArticles`
   * (never trusting untrusted `board.snapshot` article cards, preventing cross-board IDOR).
   */
  const resolveArticleBoardAccess = async (input: {
    articleId: string;
    boardId?: string | null;
    actor?: BoardAccessActor | AuthScope | null;
    requestedOwnerId?: string | null;
    shareToken?: string | null;
  }): Promise<ResolveBoardAccessResult | null> => {
    const requestedOwnerId = input.requestedOwnerId?.trim() || undefined;
    let targetBoardId = input.boardId?.trim() || undefined;

    if (!targetBoardId && input.shareToken) {
      const link = await repo.findShareLinkByToken(input.shareToken.trim());
      if (link) targetBoardId = link.boardId;
    }

    if (!targetBoardId && requestedOwnerId) {
      const articleMeta = await repo.findArticleLinkTarget(requestedOwnerId, input.articleId);
      if (articleMeta?.boardId) {
        targetBoardId = articleMeta.boardId;
      }
    }

    if (!targetBoardId) return null;

    const access = await resolveBoardAccess({
      boardId: targetBoardId,
      actor: input.actor,
      requestedOwnerId,
      shareToken: input.shareToken,
    });
    if (!access.ok) return access;

    // Share links and legacy public shares MUST explicitly enable `includeArticles`.
    if (
      (access.via === 'share_link' || access.via === 'public_share') &&
      !access.shareIncludeArticles
    ) {
      return {
        ok: false,
        status: 403,
        code: 'forbidden',
        error: 'Articles are not shared by this link',
        boardId: access.boardId,
        boardOwnerId: access.boardOwnerId,
      };
    }

    const articleMeta = await repo.findArticleLinkTarget(access.boardOwnerId, input.articleId);

    if (articleMeta) {
      if (articleMeta.boardId === access.boardId) {
        return access;
      }

      // Article exists but belongs to a DIFFERENT board (or is standalone with boardId === null).
      // Single-board guests and share-link users MUST NOT access it via this board context!
      if (access.via !== 'owner_workspace') {
        return {
          ok: false,
          status: 403,
          code: 'forbidden',
          error: 'Article is not associated with this board',
          boardId: access.boardId,
          boardOwnerId: access.boardOwnerId,
        };
      }

      // Full workspace member: if the article belongs to another board, verify their direct
      // access on THAT board so per-board downgrades cannot be bypassed via `?boardId=other`.
      if (articleMeta.boardId) {
        return resolveBoardAccess({
          boardId: articleMeta.boardId,
          actor: input.actor,
          requestedOwnerId: access.boardOwnerId,
        });
      }

      // Standalone workspace article (`boardId === null`) accessed by workspace member.
      return access;
    }

    // Brand-new article not yet in `articles` table: only allow if actor has edit permission
    // (or internal workspace member doing a lookup that will 404).
    if (access.via !== 'owner_workspace' && !access.canEdit) {
      return {
        ok: false,
        status: 403,
        code: 'forbidden',
        error: 'Article is not associated with this board',
        boardId: access.boardId,
        boardOwnerId: access.boardOwnerId,
      };
    }

    return access;
  };

  /**
   * Lists boards explicitly shared with the authenticated user across workspaces,
   * activating any pending verified-email invitations along the way.
   */
  const listSharedBoardsWithActor = async (
    actor: Pick<AuthScope, 'actorUserId' | 'actorEmail' | 'actorEmailVerified' | 'dataOwnerId' | 'claims'>,
  ): Promise<SharedBoardEntry[]> => {
    const now = getNow();
    const { email, emailVerified } = extractVerifiedEmailFromActor(actor);
    const memberships = await repo.listMembersForActor({
      userId: actor.actorUserId,
      email,
      emailVerified,
    });

    const results: SharedBoardEntry[] = [];
    const seen = new Set<string>();

    for (const rawMember of memberships) {
      const key = `${rawMember.boardOwnerId}:${rawMember.boardId}`;
      if (seen.has(key)) continue;
      seen.add(key);

      let member = rawMember;
      if (member.status === 'pending' && member.memberUserId === null && emailVerified) {
        const activated = await repo.activateMember(member.memberId, actor.actorUserId, now);
        if (activated) member = activated;
      }

      const board = await repo.findBoard(member.boardOwnerId, member.boardId);
      if (!board) continue;

      results.push({
        boardId: board.boardId,
        boardOwnerId: board.userId,
        name: board.name,
        role: member.role,
        status: member.status,
        memberId: member.memberId,
        invitedAt: member.createdAt.toISOString(),
        acceptedAt: member.acceptedAt ? member.acceptedAt.toISOString() : null,
        updatedAt: board.updatedAt.toISOString(),
      });
    }

    return results;
  };

  return {
    repo,
    resolveBoardAccess,
    resolveArticleBoardAccess,
    listSharedBoardsWithActor,
  };
}

export const defaultBoardAccessService = createBoardAccessService();

export async function resolveBoardAccess(
  input: ResolveBoardAccessInput,
  service: BoardAccessService = defaultBoardAccessService,
): Promise<ResolveBoardAccessResult> {
  return service.resolveBoardAccess(input);
}
