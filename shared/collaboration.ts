// Shared multiplayer collaboration types, RBAC matrix helpers, and WebSocket
// binary/control protocol contracts shared across server/ and src/.

export const BOARD_ROLES = ['owner', 'editor', 'commenter', 'viewer'] as const;
export type BoardRole = (typeof BOARD_ROLES)[number];

export const SHARE_LINK_ROLES = ['viewer', 'commenter', 'editor'] as const;
export type ShareLinkRole = (typeof SHARE_LINK_ROLES)[number];

export const BOARD_MEMBER_STATUSES = ['pending', 'active', 'revoked'] as const;
export type BoardMemberStatus = (typeof BOARD_MEMBER_STATUSES)[number];

export const DRAFT_STATUSES = [
  'editing',
  'ready_for_review',
  'merged',
  'changes_requested',
  'discarded',
] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export const ACTIVE_DRAFT_STATUSES = [
  'editing',
  'ready_for_review',
  'changes_requested',
] as const;
export type ActiveDraftStatus = (typeof ACTIVE_DRAFT_STATUSES)[number];

export function isDraftStatus(value: unknown): value is DraftStatus {
  return typeof value === 'string' && (DRAFT_STATUSES as readonly string[]).includes(value);
}

export function isActiveDraftStatus(status: DraftStatus | string | null | undefined): boolean {
  return typeof status === 'string' && (ACTIVE_DRAFT_STATUSES as readonly string[]).includes(status);
}

export type ActorType = 'human' | 'ai_builtin' | 'mcp_agent';
export type DraftActorType = ActorType;
export type DraftConflictResolution = 'keep_main' | 'accept_draft';
export type PresenceActorType = 'human' | 'mcp_agent';

export type ArticleDraftDiffEntry = {
  articleId: string;
  title: string;
  baseTitle?: string;
  baseMarkdown: string;
  draftMarkdown: string;
  baseContentJson?: unknown;
  draftContentJson?: unknown;
};

export type DraftChangeSummary = {
  added: number;
  modified: number;
  deleted: number;
  articlesChanged?: number;
};

export type ShapeDiffKind = 'added' | 'modified' | 'deleted' | 'conflict';

export type ShapeDiffItem = {
  shapeId: string;
  kind: ShapeDiffKind;
  baseShape: Record<string, unknown> | null;
  draftShape: Record<string, unknown> | null;
  mainShape: Record<string, unknown> | null;
  changedFields: string[];
  conflictingFields: string[];
};

export type DraftThreeWayDiffResult = {
  currentMainRevision: number;
  items: ShapeDiffItem[];
  summary: {
    added: number;
    modified: number;
    deleted: number;
    conflicts: number;
  };
};

export type BoardDraftSummary = {
  draftId: string;
  boardOwnerId: string;
  boardId: string;
  baseRevision: number;
  title: string;
  summary: string;
  status: DraftStatus;
  actorType: DraftActorType;
  actorUserId: string;
  actorName: string;
  layoutReport?: unknown | null;
  reviewNote?: string | null;
  mergedVersionId?: string | null;
  changeSummary: DraftChangeSummary;
  createdAt: string;
  updatedAt: string;
};

export type BoardDraftDetail = BoardDraftSummary & {
  baseSnapshot: { shapes: unknown[]; title?: string };
  draftSnapshot: { shapes: unknown[]; title?: string };
  articleDiffs?: ArticleDraftDiffEntry[] | null;
  diffPlan?: DraftThreeWayDiffResult;
};

/**
 * Seat allocation state for a connected collaboration peer.
 * - `editing`: holds an active edit seat (owner/editor within tier limit)
 * - `readonly_overflow`: owner/editor gracefully degraded to read-only spectator due to Free tier seat limit
 * - `readonly_role`: commenter or viewer (never consumes an edit seat)
 */
export type SeatMode = 'editing' | 'readonly_overflow' | 'readonly_role';

/**
 * Effective runtime capability mode inside a collaboration room.
 */
export type EffectiveMode = 'edit' | 'readonly_overflow' | 'comment' | 'view';

export const FREE_CONCURRENT_EDITOR_LIMIT = 3;
export const FREE_ACTIVE_DRAFT_LIMIT = 1;
export const FREE_VERSION_HISTORY_LIMIT = 10;

export const WS_HEARTBEAT_INTERVAL_MS = 25_000;
export const WS_HEARTBEAT_TIMEOUT_MS = 50_000;
export const WS_MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
export const WS_TICKET_TTL_SECONDS = 30;

export const WS_CLOSE_CODES = {
  HEARTBEAT_TIMEOUT: 4008,
  INVALID_FRAME: 4400,
  UNAUTHORIZED: 4401,
  ACCESS_REVOKED: 4403,
} as const;

// ── Role capability matrix (pure functions) ──

export function isBoardRole(value: unknown): value is BoardRole {
  return typeof value === 'string' && (BOARD_ROLES as readonly string[]).includes(value);
}

export function isShareLinkRole(value: unknown): value is ShareLinkRole {
  return typeof value === 'string' && (SHARE_LINK_ROLES as readonly string[]).includes(value);
}

export function canEditBoard(role: BoardRole | null | undefined): boolean {
  return role === 'owner' || role === 'editor';
}

export function canCommentBoard(role: BoardRole | null | undefined): boolean {
  return role === 'owner' || role === 'editor' || role === 'commenter';
}

export function canManageSharing(role: BoardRole | null | undefined): boolean {
  return role === 'owner';
}

export function canDeleteBoard(role: BoardRole | null | undefined): boolean {
  return role === 'owner';
}

export function canReviewDraft(role: BoardRole | null | undefined): boolean {
  return role === 'owner' || role === 'editor';
}

export function occupiesEditSeat(role: BoardRole | null | undefined): boolean {
  return canEditBoard(role);
}

export type BoardRoleCapabilities = {
  canView: boolean;
  canEdit: boolean;
  canComment: boolean;
  canManageSharing: boolean;
  canDelete: boolean;
  canReviewDraft: boolean;
  occupiesEditSeat: boolean;
};

export function getBoardRoleCapabilities(role: BoardRole | null | undefined): BoardRoleCapabilities {
  const valid = isBoardRole(role);
  return {
    canView: valid,
    canEdit: canEditBoard(role),
    canComment: canCommentBoard(role),
    canManageSharing: canManageSharing(role),
    canDelete: canDeleteBoard(role),
    canReviewDraft: canReviewDraft(role),
    occupiesEditSeat: occupiesEditSeat(role),
  };
}

export function resolveEffectiveMode(role: BoardRole, seatMode: SeatMode): EffectiveMode {
  if (seatMode === 'editing' && canEditBoard(role)) return 'edit';
  if (seatMode === 'readonly_overflow') return 'readonly_overflow';
  if (role === 'commenter') return 'comment';
  return 'view';
}

export function seatModeFromEffectiveMode(mode: EffectiveMode): SeatMode {
  if (mode === 'edit') return 'editing';
  if (mode === 'readonly_overflow') return 'readonly_overflow';
  return 'readonly_role';
}

/**
 * Normalizes a Clerk organization role claim (v1 `org_role` or v2 `o.rol`)
 * into a canonical `BoardRole`.
 * - Personal mode (no orgId): `'owner'`
 * - `org:admin` / `admin`: `'owner'`
 * - `org:member` / `member` (or custom member role): `defaultMemberRole` (defaults to `'editor'`)
 */
export function mapOrgRoleToBoardRole(
  orgRole: string | null | undefined,
  options: { hasOrg?: boolean; defaultMemberRole?: BoardRole } = {},
): BoardRole {
  const { hasOrg = Boolean(orgRole), defaultMemberRole = 'editor' } = options;
  if (!hasOrg) return 'owner';

  const normalized = normalizeClerkOrgRole(orgRole);
  if (normalized === 'org:admin') return 'owner';
  if (normalized === 'org:member') return defaultMemberRole;

  // Custom Clerk roles containing `admin` / `owner` map to owner; otherwise fallback to workspace default.
  if (normalized && (normalized.endsWith(':admin') || normalized.endsWith(':owner'))) {
    return 'owner';
  }
  return defaultMemberRole;
}

/**
 * Normalizes Clerk JWT v1 (`org:admin`, `org:member`) and v2 (`admin`, `member`, `org:admin`)
 * role strings to canonical `org:<role>` form.
 */
export function normalizeClerkOrgRole(rawRole: unknown): string | undefined {
  if (typeof rawRole !== 'string') return undefined;
  const trimmed = rawRole.trim().toLowerCase();
  if (!trimmed) return undefined;
  return trimmed.startsWith('org:') ? trimmed : `org:${trimmed}`;
}

// ── Binary WebSocket Multiplexing Protocol (0x00 ~ 0x03) ──

export const CollabFrameType = {
  BOARD_SYNC: 0x00,
  AWARENESS: 0x01,
  ARTICLE_SYNC: 0x02,
  CONTROL: 0x03,
} as const;

export type CollabFrameTypeValue = (typeof CollabFrameType)[keyof typeof CollabFrameType];

export function isCollabFrameType(byte: number): byte is CollabFrameTypeValue {
  return (
    byte === CollabFrameType.BOARD_SYNC ||
    byte === CollabFrameType.AWARENESS ||
    byte === CollabFrameType.ARTICLE_SYNC ||
    byte === CollabFrameType.CONTROL
  );
}

export type SessionReadyControlEvent = {
  type: 'session_ready';
  /** Client updates may append a varUint write ID after the length-prefixed Yjs payload. */
  supportsWriteReceipts?: boolean;
  boardId: string;
  boardOwnerId: string;
  role: BoardRole;
  seatMode: SeatMode;
  effectiveMode: EffectiveMode;
  seatCount: number;
  seatLimit: number | null;
  activeEditorCount?: number;
  maxConcurrentEditors?: number | null;
  canClaimSeat?: boolean;
  isPremium: boolean;
  revision?: number;
  userId?: string;
  color?: string;
  activeDraftCount?: number;
  activeAgents?: Array<{ actorUserId: string; actorName: string; draftId?: string }>;
};

export type RoomStateControlEvent = Omit<SessionReadyControlEvent, 'type'> & {
  type: 'room_state';
};

// Private to the sending socket. A receipt covers this document through writeId,
// including deletion-only edits that do not advance a Yjs state vector.
export type WritePersistedControlEvent = {
  type: 'write_persisted';
  writeId: number;
  articleId?: string;
};

export type BoardSavedControlEvent = {
  type: 'board_saved';
  boardId?: string;
  revision: number;
  updatedAt?: string;
};

export type CommentControlEvent = {
  type: 'comment_event';
  action: 'created' | 'updated' | 'deleted';
  boardId: string;
  commentId: string;
  comment?: Record<string, unknown>;
};

export type PermissionChangedControlEvent = {
  type: 'permission_changed';
  role: BoardRole | null;
  seatMode: SeatMode;
  effectiveMode: EffectiveMode;
  revoked?: boolean;
  reason?:
    | 'role_updated'
    | 'member_removed'
    | 'link_revoked'
    | 'link_disabled'
    | 'link_reset'
    | 'link_updated';
};

export type AccessRevokedControlEvent = {
  type: 'access_revoked';
  reason:
    | 'member_removed'
    | 'link_disabled'
    | 'link_revoked'
    | 'link_reset'
    | 'link_expired'
    | 'board_deleted'
    | 'auth_required';
  boardId?: string;
  message?: string;
};

export type SeatStatusChangedControlEvent = {
  type: 'seat_status_changed';
  seatMode: SeatMode;
  effectiveMode: EffectiveMode;
  seatCount: number;
  seatLimit: number | null;
  activeEditorCount?: number;
  maxConcurrentEditors?: number | null;
  canClaimSeat?: boolean;
  reason: 'free_tier_limit' | 'seat_available' | 'seat_claimed';
};

export type ClaimEditSeatControlEvent = {
  type: 'claim_edit_seat';
};

export type DraftNotificationControlEvent = {
  type: 'draft_notification';
  action: 'created' | 'ready_for_review' | 'merged' | 'changes_requested' | 'discarded';
  boardId: string;
  draftId: string;
  title?: string;
  actorType?: ActorType;
  actorName?: string;
};

export type DraftEventAction =
  | 'created'
  | 'updated'
  | 'ready_for_review'
  | 'merged'
  | 'changes_requested'
  | 'discarded';

export type DraftControlEvent = {
  type: 'draft_event';
  action: DraftEventAction;
  boardId: string;
  boardOwnerId: string;
  draft: BoardDraftSummary;
  activeDraftCount: number;
  revision?: number;
};

export type DraftEventControlEvent = DraftControlEvent;

export type ArticleMetaUpdatedControlEvent = {
  type: 'article_meta_updated';
  articleId: string;
  title: string;
  excerpt?: string;
};

export type SubscribeArticleControlEvent = {
  type: 'subscribe_article';
  articleId: string;
};

export type UnsubscribeArticleControlEvent = {
  type: 'unsubscribe_article';
  articleId: string;
};

export type PingControlEvent = {
  type: 'ping';
  ts: number;
};

export type PongControlEvent = {
  type: 'pong';
  ts: number;
};

export type ErrorControlEvent = {
  type: 'error';
  code: string;
  message?: string;
};

export type CollabControlEvent =
  | SessionReadyControlEvent
  | RoomStateControlEvent
  | BoardSavedControlEvent
  | WritePersistedControlEvent
  | CommentControlEvent
  | PermissionChangedControlEvent
  | AccessRevokedControlEvent
  | SeatStatusChangedControlEvent
  | ClaimEditSeatControlEvent
  | DraftNotificationControlEvent
  | DraftControlEvent
  | ArticleMetaUpdatedControlEvent
  | SubscribeArticleControlEvent
  | UnsubscribeArticleControlEvent
  | PingControlEvent
  | PongControlEvent
  | ErrorControlEvent;

export type ServerControlMessage = CollabControlEvent;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function encodePrefixedFrame(frameType: CollabFrameTypeValue, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + payload.byteLength);
  out[0] = frameType;
  out.set(payload, 1);
  return out;
}

export function encodeControlFrame(event: CollabControlEvent): Uint8Array {
  const body = textEncoder.encode(JSON.stringify(event));
  return encodePrefixedFrame(CollabFrameType.CONTROL, body);
}

export function decodeControlFrame(frame: Uint8Array): CollabControlEvent | null {
  if (frame.byteLength < 2 || frame[0] !== CollabFrameType.CONTROL) return null;
  try {
    const parsed = JSON.parse(textDecoder.decode(frame.subarray(1))) as unknown;
    if (!parsed || typeof parsed !== 'object' || typeof (parsed as { type?: unknown }).type !== 'string') {
      return null;
    }
    return parsed as CollabControlEvent;
  } catch {
    return null;
  }
}

export function encodeArticleSyncFrame(articleId: string, syncPayload: Uint8Array): Uint8Array {
  const idBytes = textEncoder.encode(articleId);
  if (idBytes.byteLength === 0 || idBytes.byteLength > 255) {
    throw new RangeError('articleId UTF-8 byte length must be between 1 and 255');
  }
  const out = new Uint8Array(2 + idBytes.byteLength + syncPayload.byteLength);
  out[0] = CollabFrameType.ARTICLE_SYNC;
  out[1] = idBytes.byteLength;
  out.set(idBytes, 2);
  out.set(syncPayload, 2 + idBytes.byteLength);
  return out;
}

export function decodeArticleSyncFrame(
  frame: Uint8Array,
): { articleId: string; payload: Uint8Array } | null {
  if (frame.byteLength < 3 || frame[0] !== CollabFrameType.ARTICLE_SYNC) return null;
  const idLen = frame[1];
  if (idLen === 0 || frame.byteLength < 2 + idLen) return null;
  const articleId = textDecoder.decode(frame.subarray(2, 2 + idLen));
  const payload = frame.subarray(2 + idLen);
  return { articleId, payload };
}

// ── Presence & Collision-Resistant High-Contrast Palette ──

export type CollaboratorColor = {
  id: string;
  hex: string;
  lightText: string;
  softBg: string;
};

/**
 * 8 high-contrast collaborator colors calibrated for WCAG 2.1 AA (>= 4.5:1 against #FFFFFF)
 * and crisp visibility on both light and dark canvases.
 */
export const COLLABORATOR_PALETTE: readonly CollaboratorColor[] = [
  { id: 'cobalt', hex: '#2563EB', lightText: '#FFFFFF', softBg: 'rgba(37, 99, 235, 0.14)' },
  { id: 'emerald', hex: '#047857', lightText: '#FFFFFF', softBg: 'rgba(4, 120, 87, 0.14)' },
  { id: 'crimson', hex: '#DC2626', lightText: '#FFFFFF', softBg: 'rgba(220, 38, 38, 0.14)' },
  { id: 'violet', hex: '#7C3AED', lightText: '#FFFFFF', softBg: 'rgba(124, 58, 237, 0.14)' },
  { id: 'amber', hex: '#B45309', lightText: '#FFFFFF', softBg: 'rgba(180, 83, 9, 0.14)' },
  { id: 'teal', hex: '#0F766E', lightText: '#FFFFFF', softBg: 'rgba(15, 118, 110, 0.14)' },
  { id: 'magenta', hex: '#BE185D', lightText: '#FFFFFF', softBg: 'rgba(190, 24, 93, 0.14)' },
  { id: 'indigo', hex: '#4338CA', lightText: '#FFFFFF', softBg: 'rgba(67, 56, 202, 0.14)' },
] as const;

function hashUserId(input: string): number {
  // FNV-1a 32-bit hash for deterministic, well-distributed palette assignment
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Assigns a deterministic, collision-resistant high-contrast color to a user.
 * When `usedColors` is provided, linearly probes the palette to avoid reusing
 * a color already held by another active peer in the room.
 */
export function assignCollaboratorColor(
  userId: string,
  usedColors?: Iterable<string>,
): CollaboratorColor {
  const startIndex = hashUserId(userId || 'anonymous') % COLLABORATOR_PALETTE.length;
  if (!usedColors) {
    return COLLABORATOR_PALETTE[startIndex];
  }

  const taken = new Set<string>();
  for (const color of usedColors) {
    taken.add(color.toLowerCase());
  }

  for (let offset = 0; offset < COLLABORATOR_PALETTE.length; offset += 1) {
    const candidate = COLLABORATOR_PALETTE[(startIndex + offset) % COLLABORATOR_PALETTE.length];
    if (!taken.has(candidate.hex.toLowerCase())) {
      return candidate;
    }
  }

  return COLLABORATOR_PALETTE[startIndex];
}

export type CollaboratorCursor = {
  x: number;
  y: number;
  updatedAt?: number;
};

export type CollaboratorViewport = {
  x: number;
  y: number;
  scale: number;
  width?: number;
  height?: number;
  centerX?: number;
  centerY?: number;
};

export type PresenceViewport = CollaboratorViewport;

export type EphemeralShapeTransform = {
  x: number;
  y: number;
  width?: number;
  height?: number;
  rotation?: number;
};

export type CollaboratorPresence = {
  userId: string;
  clientId?: number;
  displayName: string;
  avatarUrl?: string | null;
  color: string;
  role: BoardRole;
  seatMode: SeatMode;
  actorType: PresenceActorType;
  cursor: CollaboratorCursor | null;
  selectedShapeIds: string[];
  editingShapeId?: string | null;
  viewport: CollaboratorViewport | null;
  dragging?: Record<string, EphemeralShapeTransform> | null;
  drawingStroke?: {
    points: number[];
    stroke: string;
    strokeWidth: number;
    opacity?: number;
  } | null;
  articleCarets?: Record<string, unknown> | null;
  lastActiveAt?: number;
};
