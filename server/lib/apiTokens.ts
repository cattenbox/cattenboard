import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/client';
import { apiTokens } from '../db/schema';
import { logger } from '../logger';
import type { AuthResult, AuthScope } from './auth';
import { normalizeWorkspaceId } from './validation';

export const API_TOKEN_PREFIX = 'cbx_';
const API_TOKEN_PATTERN = /^cbx_[a-f0-9]{32}$/;

export type ApiTokenSummary = {
  tokenId: string;
  workspaceId: string;
  name: string;
  tokenPrefix: string;
  allowDirectWrite?: boolean;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  revokedAt?: string | null;
  createdAt: string;
};

export type ApiTokenRecord = {
  tokenId: string;
  userId: string;
  actorUserId: string;
  workspaceId: string;
  name: string;
  tokenPrefix: string;
  tokenHash: string;
  allowDirectWrite?: boolean;
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
};

export interface ApiTokenRepository {
  insert(record: ApiTokenRecord): Promise<ApiTokenRecord>;
  listByOwner(userId: string, workspaceId: string): Promise<ApiTokenRecord[]>;
  findByHash(tokenHash: string): Promise<ApiTokenRecord | null>;
  revoke(userId: string, workspaceId: string, tokenId: string, revokedAt: Date): Promise<boolean>;
  touchLastUsed(tokenId: string, usedAt: Date): Promise<void>;
}

export function isApiTokenFormat(value: string): boolean {
  return API_TOKEN_PATTERN.test(value);
}

export function generateRawApiToken(): string {
  return `${API_TOKEN_PREFIX}${randomBytes(16).toString('hex')}`;
}

export function hashApiToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

export function extractApiTokenPrefix(rawToken: string): string {
  return rawToken.slice(0, 12);
}

export function createApiTokenId(): string {
  return `tok_${randomUUID().replace(/-/g, '')}`;
}

export function isApiTokenActive(
  row: Pick<ApiTokenRecord, 'revokedAt' | 'expiresAt'>,
  now: Date = new Date(),
): boolean {
  if (row.revokedAt) return false;
  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

export function resolveApiTokenScope(
  row: Pick<ApiTokenRecord, 'tokenId' | 'userId' | 'actorUserId' | 'workspaceId'> &
    Partial<Pick<ApiTokenRecord, 'name' | 'allowDirectWrite'>>,
): AuthScope {
  const workspaceId = normalizeWorkspaceId(row.workspaceId);
  return {
    actorUserId: row.actorUserId,
    dataOwnerId: row.userId,
    workspaceId,
    orgId: workspaceId !== 'default' ? workspaceId : undefined,
    authType: 'api_token',
    apiTokenId: row.tokenId,
    ...(row.name ? { apiTokenName: row.name } : {}),
    apiTokenAllowDirectWrite: Boolean(row.allowDirectWrite),
    claims: {
      sub: row.actorUserId,
      token_id: row.tokenId,
    },
  };
}

export function serializeApiToken(row: ApiTokenRecord): ApiTokenSummary {
  return {
    tokenId: row.tokenId,
    workspaceId: row.workspaceId,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    allowDirectWrite: Boolean(row.allowDirectWrite),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createDrizzleApiTokenRepository(database: typeof db = db): ApiTokenRepository {
  return {
    async insert(record) {
      const [inserted] = await database
        .insert(apiTokens)
        .values({
          tokenId: record.tokenId,
          userId: record.userId,
          actorUserId: record.actorUserId,
          workspaceId: record.workspaceId,
          name: record.name,
          tokenPrefix: record.tokenPrefix,
          tokenHash: record.tokenHash,
          allowDirectWrite: Boolean(record.allowDirectWrite),
          lastUsedAt: record.lastUsedAt,
          expiresAt: record.expiresAt,
          revokedAt: record.revokedAt,
          createdAt: record.createdAt,
        })
        .returning();
      return inserted;
    },

    async listByOwner(userId, workspaceId) {
      return database
        .select()
        .from(apiTokens)
        .where(and(eq(apiTokens.userId, userId), eq(apiTokens.workspaceId, workspaceId)))
        .orderBy(desc(apiTokens.createdAt));
    },

    async findByHash(tokenHash) {
      const [row] = await database
        .select()
        .from(apiTokens)
        .where(eq(apiTokens.tokenHash, tokenHash))
        .limit(1);
      return row ?? null;
    },

    async revoke(userId, workspaceId, tokenId, revokedAt) {
      const updated = await database
        .update(apiTokens)
        .set({ revokedAt })
        .where(
          and(
            eq(apiTokens.userId, userId),
            eq(apiTokens.workspaceId, workspaceId),
            eq(apiTokens.tokenId, tokenId),
          ),
        )
        .returning({ tokenId: apiTokens.tokenId });
      return updated.length > 0;
    },

    async touchLastUsed(tokenId, usedAt) {
      await database
        .update(apiTokens)
        .set({ lastUsedAt: usedAt })
        .where(eq(apiTokens.tokenId, tokenId));
    },
  };
}

export function createInMemoryApiTokenRepository(initial: ApiTokenRecord[] = []): ApiTokenRepository {
  const rows = new Map<string, ApiTokenRecord>(initial.map((r) => [r.tokenId, { ...r }]));

  return {
    async insert(record) {
      for (const existing of rows.values()) {
        if (existing.tokenHash === record.tokenHash) {
          throw new Error('Duplicate token hash');
        }
      }
      const stored = { ...record };
      rows.set(stored.tokenId, stored);
      return { ...stored };
    },

    async listByOwner(userId, workspaceId) {
      return Array.from(rows.values())
        .filter((r) => r.userId === userId && r.workspaceId === workspaceId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((r) => ({ ...r }));
    },

    async findByHash(tokenHash) {
      for (const row of rows.values()) {
        if (row.tokenHash === tokenHash) return { ...row };
      }
      return null;
    },

    async revoke(userId, workspaceId, tokenId, revokedAt) {
      const existing = rows.get(tokenId);
      if (!existing || existing.userId !== userId || existing.workspaceId !== workspaceId) {
        return false;
      }
      existing.revokedAt = existing.revokedAt ?? revokedAt;
      return true;
    },

    async touchLastUsed(tokenId, usedAt) {
      const existing = rows.get(tokenId);
      if (existing) existing.lastUsedAt = usedAt;
    },
  };
}

export type CreateApiTokenInput = {
  userId: string;
  actorUserId: string;
  workspaceId?: string | null;
  name: string;
  expiresInDays?: number | null;
  allowDirectWrite?: boolean;
};

export type ApiTokenService = ReturnType<typeof createApiTokenService>;

export function createApiTokenService(
  repo: ApiTokenRepository = createDrizzleApiTokenRepository(),
  options: { now?: () => Date; onError?: (err: unknown) => void } = {},
) {
  const getNow = options.now ?? (() => new Date());
  const onError = options.onError ?? ((err: unknown) => logger.error({ err }, 'API token background update failed'));

  const createToken = async (input: CreateApiTokenInput): Promise<{ token: ApiTokenSummary; rawToken: string }> => {
    const now = getNow();
    const rawToken = generateRawApiToken();
    const tokenId = createApiTokenId();
    const workspaceId = normalizeWorkspaceId(input.workspaceId);
    const trimmedName = input.name.trim().slice(0, 80);
    const expiresAt =
      typeof input.expiresInDays === 'number' && input.expiresInDays > 0
        ? new Date(now.getTime() + input.expiresInDays * 86_400_000)
        : null;

    const inserted = await repo.insert({
      tokenId,
      userId: input.userId,
      actorUserId: input.actorUserId,
      workspaceId,
      name: trimmedName,
      tokenPrefix: extractApiTokenPrefix(rawToken),
      tokenHash: hashApiToken(rawToken),
      allowDirectWrite: Boolean(input.allowDirectWrite),
      lastUsedAt: null,
      expiresAt,
      revokedAt: null,
      createdAt: now,
    });

    return {
      token: serializeApiToken(inserted),
      rawToken,
    };
  };

  const listTokens = async (userId: string, workspaceId?: string | null): Promise<ApiTokenSummary[]> => {
    const normalizedWorkspace = normalizeWorkspaceId(workspaceId);
    const records = await repo.listByOwner(userId, normalizedWorkspace);
    return records.map(serializeApiToken);
  };

  const revokeToken = async (userId: string, workspaceId: string, tokenId: string): Promise<boolean> => {
    return repo.revoke(userId, normalizeWorkspaceId(workspaceId), tokenId, getNow());
  };

  const verifyToken = async (rawToken: string, requestedWorkspaceId?: string | null): Promise<AuthResult> => {
    if (!isApiTokenFormat(rawToken)) {
      return { ok: false, status: 401, error: 'Unauthorized' };
    }

    const now = getNow();
    const tokenHash = hashApiToken(rawToken);
    let record: ApiTokenRecord | null;
    try {
      record = await repo.findByHash(tokenHash);
    } catch (err) {
      logger.error({ err }, 'API token verification query failed');
      return { ok: false, status: 503, error: 'Authentication service unavailable' };
    }

    if (!record || !isApiTokenActive(record, now)) {
      return { ok: false, status: 401, error: 'Unauthorized' };
    }

    const tokenWorkspaceId = normalizeWorkspaceId(record.workspaceId);
    const requested = requestedWorkspaceId ? normalizeWorkspaceId(requestedWorkspaceId) : tokenWorkspaceId;
    if (requested !== tokenWorkspaceId) {
      return { ok: false, status: 403, error: 'Workspace does not match API token scope' };
    }

    // Asynchronously update lastUsedAt without blocking request completion.
    void repo.touchLastUsed(record.tokenId, now).catch(onError);

    return {
      ok: true,
      scope: resolveApiTokenScope({ ...record, workspaceId: tokenWorkspaceId }),
    };
  };

  return {
    createToken,
    listTokens,
    revokeToken,
    verifyToken,
  };
}

export const defaultApiTokenService = createApiTokenService();

type ApiTokenVerifier = (rawToken: string, requestedWorkspaceId?: string | null) => Promise<AuthResult>;

let activeVerifier: ApiTokenVerifier = defaultApiTokenService.verifyToken;

export function setApiTokenVerifierForTests(verifier: ApiTokenVerifier | null) {
  activeVerifier = verifier ?? defaultApiTokenService.verifyToken;
}

export async function verifyApiToken(rawToken: string, requestedWorkspaceId?: string | null): Promise<AuthResult> {
  return activeVerifier(rawToken, requestedWorkspaceId);
}
