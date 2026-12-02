import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { WS_TICKET_TTL_SECONDS, type BoardRole } from '../shared/collaboration';
import type { CollaborationEntitlements } from './billing';
import type { BoardAccessVia } from './boardAccess';

export const WS_TICKET_PREFIX = 'wst_';
const WS_TICKET_FORMAT = /^wst_([a-f0-9]{32})\.([a-f0-9]{64})$/;

export type WsTicketPayload = {
  ticketId: string;
  boardId: string;
  boardOwnerId: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  role: BoardRole;
  shareLinkId: string | null;
  shareLinkExpiresAt?: number | null;
  shareIncludeArticles?: boolean;
  isAuthenticated: boolean;
  issuedAt: number;
  expiresAt: number;
  via?: BoardAccessVia;
  isOwnerWorkspacePremium?: boolean;
  entitlements?: CollaborationEntitlements;
};

export type IssueWsTicketInput = {
  boardId: string;
  boardOwnerId: string;
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  role: BoardRole;
  shareLinkId?: string | null;
  shareLinkExpiresAt?: number | null;
  shareIncludeArticles?: boolean;
  isAuthenticated: boolean;
  via?: BoardAccessVia;
  isOwnerWorkspacePremium?: boolean;
  entitlements?: CollaborationEntitlements;
  ttlSeconds?: number;
};

export type IssuedWsTicket = {
  token: string;
  payload: WsTicketPayload;
};

export type ConsumeWsTicketOptions = {
  expectedBoardId?: string;
  expectedBoardOwnerId?: string;
  now?: Date;
};

export type WsTicketStoreOptions = {
  secret?: string;
  ttlSeconds?: number;
  now?: () => Date;
  maxEntries?: number;
};

export type WsTicketStore = ReturnType<typeof createWsTicketStore>;

const WS_TICKET_KEY_DOMAIN = 'cattenbox-ws-ticket-v1';

export function resolveDefaultWsTicketSecret(
  env: Record<string, string | undefined> = process.env,
): string {
  const baseSecret =
    env.WS_TICKET_SECRET?.trim() ||
    env.API_TOKEN_SECRET?.trim() ||
    env.CLERK_SECRET_KEY?.trim();
  if (baseSecret && baseSecret.length >= 16) {
    return createHmac('sha256', WS_TICKET_KEY_DOMAIN).update(baseSecret).digest('hex');
  }
  return randomBytes(32).toString('hex');
}

function resolveDefaultSecret(): string {
  return resolveDefaultWsTicketSecret(process.env);
}

function computeSignature(secret: string, ticketId: string, boardId: string, boardOwnerId: string, expiresAt: number): string {
  return createHmac('sha256', secret)
    .update(`${ticketId}:${boardId}:${boardOwnerId}:${expiresAt}`)
    .digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function createWsTicketStore(options: WsTicketStoreOptions = {}) {
  const secret = options.secret ?? resolveDefaultSecret();
  const defaultTtlSeconds = options.ttlSeconds ?? WS_TICKET_TTL_SECONDS;
  const getNow = options.now ?? (() => new Date());
  const maxEntries = options.maxEntries ?? 10_000;

  const tickets = new Map<string, { payload: WsTicketPayload; signature: string }>();

  const pruneExpired = (nowMs: number) => {
    for (const [id, entry] of tickets.entries()) {
      if (entry.payload.expiresAt <= nowMs) {
        tickets.delete(id);
      }
    }
  };

  const issueTicket = (input: IssueWsTicketInput): IssuedWsTicket => {
    const nowMs = getNow().getTime();
    if (tickets.size >= maxEntries) {
      pruneExpired(nowMs);
    }
    if (tickets.size >= maxEntries) {
      // Evict oldest entry if still at capacity to bound memory under abuse.
      const oldestKey = tickets.keys().next().value;
      if (oldestKey) tickets.delete(oldestKey);
    }

    const ttlSeconds =
      typeof input.ttlSeconds === 'number' && input.ttlSeconds > 0
        ? input.ttlSeconds
        : defaultTtlSeconds;
    const ticketId = randomBytes(16).toString('hex');
    const issuedAt = nowMs;
    const expiresAt = issuedAt + Math.round(ttlSeconds * 1000);

    const payload: WsTicketPayload = {
      ticketId,
      boardId: input.boardId,
      boardOwnerId: input.boardOwnerId,
      userId: input.userId,
      displayName: input.displayName,
      avatarUrl: input.avatarUrl ?? null,
      role: input.role,
      shareLinkId: input.shareLinkId ?? null,
      ...(input.shareLinkExpiresAt !== undefined ? { shareLinkExpiresAt: input.shareLinkExpiresAt } : {}),
      ...(input.shareIncludeArticles !== undefined ? { shareIncludeArticles: input.shareIncludeArticles } : {}),
      isAuthenticated: input.isAuthenticated,
      issuedAt,
      expiresAt,
      ...(input.via ? { via: input.via } : {}),
      ...(input.isOwnerWorkspacePremium !== undefined
        ? { isOwnerWorkspacePremium: input.isOwnerWorkspacePremium }
        : {}),
      ...(input.entitlements ? { entitlements: input.entitlements } : {}),
    };

    const signature = computeSignature(
      secret,
      ticketId,
      payload.boardId,
      payload.boardOwnerId,
      expiresAt,
    );

    tickets.set(ticketId, { payload, signature });
    const token = `${WS_TICKET_PREFIX}${ticketId}.${signature}`;

    return {
      token,
      payload: { ...payload },
    };
  };

  /**
   * Atomically verifies and consumes a one-time WebSocket ticket.
   * Returns the ticket payload on the first valid call, or `null` if invalid,
   * expired, tampered, already consumed (anti-replay), or bound to a different board.
   */
  const consumeTicket = (
    token: string | null | undefined,
    consumeOptions: ConsumeWsTicketOptions = {},
  ): WsTicketPayload | null => {
    if (typeof token !== 'string') return null;
    const match = WS_TICKET_FORMAT.exec(token.trim());
    if (!match) return null;

    const [, ticketId, providedSig] = match;
    const entry = tickets.get(ticketId);
    if (!entry) return null;

    const expectedSig = computeSignature(
      secret,
      ticketId,
      entry.payload.boardId,
      entry.payload.boardOwnerId,
      entry.payload.expiresAt,
    );
    if (!safeEqualHex(providedSig, expectedSig) || !safeEqualHex(providedSig, entry.signature)) {
      return null;
    }

    // Burn-after-read: delete immediately so concurrent or subsequent replays always fail.
    tickets.delete(ticketId);

    const nowMs = (consumeOptions.now ?? getNow()).getTime();
    if (nowMs >= entry.payload.expiresAt) {
      return null;
    }

    if (
      consumeOptions.expectedBoardId &&
      entry.payload.boardId !== consumeOptions.expectedBoardId
    ) {
      return null;
    }

    if (
      consumeOptions.expectedBoardOwnerId &&
      entry.payload.boardOwnerId !== consumeOptions.expectedBoardOwnerId
    ) {
      return null;
    }

    return { ...entry.payload };
  };

  const size = () => tickets.size;

  const clear = () => {
    tickets.clear();
  };

  return {
    issueTicket,
    consumeTicket,
    pruneExpired,
    size,
    clear,
  };
}

export const defaultWsTicketStore = createWsTicketStore();

export function issueWsTicket(input: IssueWsTicketInput): IssuedWsTicket {
  return defaultWsTicketStore.issueTicket(input);
}

export function consumeWsTicket(
  token: string | null | undefined,
  options?: ConsumeWsTicketOptions,
): WsTicketPayload | null {
  return defaultWsTicketStore.consumeTicket(token, options);
}
