import { Check, MessageSquarePlus, Send, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { Messages } from '@/i18n';
import { useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
import type { BoardCommentItem, BoardShape, Point } from '@/types';
import type { BoardRole, CommentControlEvent } from '@/types/collaboration';
import { getShapeBounds, hasBounds } from '../canvasGeometry';

export const COMMENT_POPOVER_WIDTH = 304;
const COMMENT_POPOVER_EST_HEIGHT = 320;

export function computeClampedCommentPopoverPosition(params: {
  pinScreenX: number;
  pinScreenY: number;
  popoverWidth?: number;
  popoverHeight?: number;
  viewportWidth: number;
  viewportHeight: number;
  safeMargin?: number;
  topInset?: number;
  bottomInset?: number;
}): { left: number; top: number; placedAbove: boolean } {
  const width = params.popoverWidth ?? COMMENT_POPOVER_WIDTH;
  const height = params.popoverHeight ?? COMMENT_POPOVER_EST_HEIGHT;
  const margin = params.safeMargin ?? 12;
  const topInset = params.topInset ?? 64;
  const bottomInset = params.bottomInset ?? 72;
  const gap = 10;

  // Prefer placing to the right of pin, flip to left if overflowing right edge, then clamp strictly inside [margin, viewportWidth - width - margin]
  const fitsRight = params.pinScreenX + 20 + width <= params.viewportWidth - margin;
  const preferredLeft = fitsRight
    ? params.pinScreenX + 16
    : params.pinScreenX - width - 16;
  const maxLeft = Math.max(margin, params.viewportWidth - width - margin);
  const left = Math.round(Math.min(maxLeft, Math.max(margin, preferredLeft)));

  const spaceBelow = params.viewportHeight - bottomInset - (params.pinScreenY + gap);
  const spaceAbove = params.pinScreenY - gap - topInset;
  const placedAbove = spaceBelow < height && spaceAbove >= spaceBelow;

  const rawTop = placedAbove
    ? params.pinScreenY - height - gap
    : params.pinScreenY + gap;
  const maxTop = Math.max(topInset, params.viewportHeight - height - bottomInset);
  const top = Math.round(Math.min(maxTop, Math.max(topInset, rawTop)));

  return { left, top, placedAbove };
}

export type CommentPinsLayerProps = {
  apiEndpoint?: string;
  boardId?: string;
  boardOwnerId?: string;
  shareId?: string;
  shareToken?: string;
  workspaceId?: string;
  boardRole?: BoardRole;
  canComment?: boolean;
  canDeleteAnyComment?: boolean;
  subscribeCommentEvent?: (listener: (event: CommentControlEvent) => void) => () => void;
  shapes: BoardShape[];
  scale: number;
  position: Point;
  t: Messages;
  visible?: boolean;
  placingComment?: boolean;
  onPlacingCommentChange?: (placing: boolean) => void;
  /** Controlled toggle for showing resolved comments (managed via Topbar / Overflow Sheet, zero floating corner button). */
  showResolved?: boolean;
  onResolvedCountChange?: (count: number) => void;
  /** Optional initial seed data for deterministic tests & previews. */
  initialComments?: readonly BoardCommentItem[];
  initialActiveCommentId?: string | null;
};

/**
 * Determines whether the current user may delete a comment or reply.
 * Requires `canComment` AND either `isOwnComment` or `canDeleteAnyComment` (`owner` / `editor`).
 */
export function canDeleteCommentItem(params: {
  isSignedIn: boolean | undefined;
  canComment: boolean;
  canDeleteAnyComment: boolean;
  userId: string | null | undefined;
  authorUserId: string;
}): boolean {
  if (!params.isSignedIn || !params.canComment) return false;
  if (params.canDeleteAnyComment) return true;
  return Boolean(params.userId && params.authorUserId === params.userId);
}

/**
 * Merges a fetched comments list with live state while filtering out any comments
 * (or replies whose parent thread was deleted) recorded in `deletedIds` tombstones.
 */
export function mergeFetchedCommentsWithLiveState(
  fetched: readonly BoardCommentItem[],
  prev: readonly BoardCommentItem[],
  deletedIds: ReadonlySet<string>,
  hadLiveEvents: boolean,
): BoardCommentItem[] {
  const isDeleted = (item: BoardCommentItem) =>
    deletedIds.has(item.commentId) ||
    Boolean(item.parentCommentId && deletedIds.has(item.parentCommentId));

  const cleanFetched = fetched.filter((item) => !isDeleted(item));
  if (!hadLiveEvents) {
    return cleanFetched;
  }

  const byId = new Map<string, BoardCommentItem>();
  for (const item of cleanFetched) {
    byId.set(item.commentId, item);
  }
  for (const item of prev) {
    if (!isDeleted(item)) {
      byId.set(item.commentId, item);
    }
  }
  return Array.from(byId.values());
}

const REACTIONS = ['👍', '🎯', '💡', '❤️'] as const;

type DraftPin = {
  worldX: number;
  worldY: number;
  targetShapeId: string | null;
};

function findHitShapeId(shapes: readonly BoardShape[], worldPoint: Point): string | null {
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    const shape = shapes[i];
    if (shape.type === 'frame' || !hasBounds(shape)) continue;
    const b = getShapeBounds(shape);
    if (
      worldPoint.x >= b.left &&
      worldPoint.x <= b.right &&
      worldPoint.y >= b.top &&
      worldPoint.y <= b.bottom
    ) {
      return shape.id;
    }
  }
  for (let i = shapes.length - 1; i >= 0; i -= 1) {
    const shape = shapes[i];
    if (shape.type !== 'frame') continue;
    const b = getShapeBounds(shape);
    if (
      worldPoint.x >= b.left &&
      worldPoint.x <= b.right &&
      worldPoint.y >= b.top &&
      worldPoint.y <= b.bottom
    ) {
      return shape.id;
    }
  }
  return null;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function CommentPinsLayer({
  apiEndpoint,
  boardId,
  boardOwnerId,
  shareId,
  shareToken,
  workspaceId,
  boardRole,
  canComment,
  canDeleteAnyComment,
  subscribeCommentEvent,
  shapes,
  scale,
  position,
  t,
  visible = true,
  placingComment = false,
  onPlacingCommentChange,
  showResolved = false,
  onResolvedCountChange,
  initialComments,
  initialActiveCommentId = null,
}: CommentPinsLayerProps) {
  const { getToken, isSignedIn, userId, orgId } = useAppAuth();
  const viewport = useWorkspaceViewport();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const effectiveCanComment = canComment ?? Boolean(isSignedIn && boardId && !shareId);
  const effectiveCanDeleteAny =
    canDeleteAnyComment ??
    (boardRole !== undefined
      ? boardRole === 'owner' || boardRole === 'editor'
      : Boolean(boardId && !shareId && !boardOwnerId));
  const safeCallerWorkspaceId =
    isSignedIn && orgId ? orgId : workspaceId === 'default' ? 'default' : undefined;

  const resolveToken = useCallback(
    () =>
      orgId && orgId !== 'default'
        ? getToken({ organizationId: orgId, skipCache: true })
        : getToken(),
    [getToken, orgId],
  );

  const commentsBaseUrl = useMemo(() => {
    if (!endpoint) return '';
    if (shareId) return `${endpoint}/public-boards/${encodeURIComponent(shareId)}/comments`;
    if (boardId) return `${endpoint}/boards/${encodeURIComponent(boardId)}/comments`;
    return '';
  }, [boardId, endpoint, shareId]);

  const buildScopeQuery = useCallback(() => {
    if (shareId) return '';
    const params = new URLSearchParams();
    if (safeCallerWorkspaceId) params.set('workspaceId', safeCallerWorkspaceId);
    if (boardOwnerId) params.set('owner', boardOwnerId);
    if (shareToken) params.set('share', shareToken);
    const serialized = params.toString();
    return serialized ? `?${serialized}` : '';
  }, [boardOwnerId, safeCallerWorkspaceId, shareId, shareToken]);

  const [comments, setComments] = useState<BoardCommentItem[]>(() =>
    initialComments ? [...initialComments] : [],
  );
  const [activeCommentId, setActiveCommentId] = useState<string | null>(initialActiveCommentId);
  const [draftPin, setDraftPin] = useState<DraftPin | null>(null);
  const [draftBody, setDraftBody] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const shapeAnchorOffsetsRef = useRef<Map<string, { dx: number; dy: number }>>(new Map());
  const liveEventEpochRef = useRef(0);
  const deletedCommentIdsRef = useRef<Set<string>>(new Set());
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const shapeById = useMemo(() => new Map(shapes.map((s) => [s.id, s])), [shapes]);

  useEffect(() => {
    deletedCommentIdsRef.current.clear();
  }, [commentsBaseUrl]);

  const loadComments = useCallback(async () => {
    if (!commentsBaseUrl) return;
    const requestEpoch = liveEventEpochRef.current;
    try {
      const token = isSignedIn ? await resolveToken() : null;
      const query = buildScopeQuery();
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (shareToken && !shareId) headers['X-Share-Token'] = shareToken;
      const response = await fetch(`${commentsBaseUrl}${query}`, {
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      });
      if (response.status === 404) {
        if (liveEventEpochRef.current === requestEpoch) {
          setComments([]);
        }
        return;
      }
      if (!response.ok) return;
      const data = (await response.json()) as { comments?: BoardCommentItem[] } | BoardCommentItem[];
      const fetched = Array.isArray(data) ? data : (data.comments ?? []);
      const hadLiveEvents = liveEventEpochRef.current !== requestEpoch;
      setComments((prev) =>
        mergeFetchedCommentsWithLiveState(
          fetched,
          prev,
          deletedCommentIdsRef.current,
          hadLiveEvents,
        ),
      );
    } catch {
      // Non-blocking overlay load
    }
  }, [buildScopeQuery, commentsBaseUrl, isSignedIn, resolveToken, shareId, shareToken]);

  useEffect(() => {
    if (visible || placingComment) {
      void loadComments();
    }
  }, [visible, placingComment, loadComments]);

  // Real-time comment push via WebSocket control channel (AC-03)
  useEffect(() => {
    if (!subscribeCommentEvent) return undefined;
    return subscribeCommentEvent((event) => {
      if (boardId && event.boardId && event.boardId !== boardId) return;
      liveEventEpochRef.current += 1;

      if (event.action === 'deleted') {
        deletedCommentIdsRef.current.add(event.commentId);
        setComments((prev) => {
          for (const item of prev) {
            if (item.parentCommentId === event.commentId) {
              deletedCommentIdsRef.current.add(item.commentId);
            }
          }
          return prev.filter(
            (item) =>
              item.commentId !== event.commentId && item.parentCommentId !== event.commentId,
          );
        });
        setActiveCommentId((curr) => (curr === event.commentId ? null : curr));
        return;
      }

      const incoming = event.comment as BoardCommentItem | undefined;
      if (incoming && typeof incoming.commentId === 'string') {
        if (
          deletedCommentIdsRef.current.has(incoming.commentId) ||
          (incoming.parentCommentId && deletedCommentIdsRef.current.has(incoming.parentCommentId))
        ) {
          return;
        }
        setComments((prev) => {
          const exists = prev.some((item) => item.commentId === incoming.commentId);
          if (exists) {
            return prev.map((item) => (item.commentId === incoming.commentId ? incoming : item));
          }
          return [...prev, incoming];
        });
        return;
      }

      void loadComments();
    });
  }, [boardId, loadComments, subscribeCommentEvent]);

  const resolveCommentWorldPosition = useCallback(
    (comment: BoardCommentItem): Point => {
      if (comment.targetShapeId) {
        const targetShape = shapeById.get(comment.targetShapeId);
        if (targetShape && 'x' in targetShape && 'y' in targetShape) {
          let offset = shapeAnchorOffsetsRef.current.get(comment.commentId);
          if (!offset) {
            if (hasBounds(targetShape)) {
              const bounds = getShapeBounds(targetShape);
              const nearShape =
                comment.x >= bounds.left - 32 &&
                comment.x <= bounds.right + 32 &&
                comment.y >= bounds.top - 32 &&
                comment.y <= bounds.bottom + 32;
              offset = nearShape
                ? { dx: comment.x - targetShape.x, dy: comment.y - targetShape.y }
                : { dx: Math.max(12, targetShape.width - 12), dy: 12 };
            } else {
              offset = { dx: 0, dy: 0 };
            }
            shapeAnchorOffsetsRef.current.set(comment.commentId, offset);
          }
          return {
            x: targetShape.x + offset.dx,
            y: targetShape.y + offset.dy,
          };
        }
      }
      return { x: comment.x, y: comment.y };
    },
    [shapeById],
  );

  const rootThreads = useMemo(() => {
    const roots = comments
      .filter((c) => !c.parentCommentId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const repliesByParent = new Map<string, BoardCommentItem[]>();
    for (const c of comments) {
      if (!c.parentCommentId) continue;
      const list = repliesByParent.get(c.parentCommentId) ?? [];
      list.push(c);
      repliesByParent.set(c.parentCommentId, list);
    }
    for (const list of repliesByParent.values()) {
      list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }

    return roots.map((root, index) => ({
      number: index + 1,
      root,
      replies: repliesByParent.get(root.commentId) ?? [],
    }));
  }, [comments]);

  const resolvedCount = useMemo(
    () => rootThreads.filter((thread) => Boolean(thread.root.resolvedAt)).length,
    [rootThreads],
  );

  useEffect(() => {
    onResolvedCountChange?.(resolvedCount);
  }, [onResolvedCountChange, resolvedCount]);

  const visibleThreads = useMemo(
    () =>
      showResolved
        ? rootThreads
        : rootThreads.filter((thread) => !thread.root.resolvedAt),
    [rootThreads, showResolved],
  );

  const activeThread = useMemo(
    () => visibleThreads.find((thread) => thread.root.commentId === activeCommentId) ?? null,
    [activeCommentId, visibleThreads],
  );

  const handleOverlayClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!placingComment) return;
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const localX = event.clientX - rect.left;
    const localY = event.clientY - rect.top;
    const worldX = (localX - position.x) / scale;
    const worldY = (localY - position.y) / scale;
    const targetShapeId = findHitShapeId(shapes, { x: worldX, y: worldY });

    setActiveCommentId(null);
    setDraftBody('');
    setDraftPin({ worldX, worldY, targetShapeId });
  };

  const handleCreateComment = async (parentComment?: BoardCommentItem) => {
    const body = (parentComment ? replyBody : draftBody).trim();
    if (!body || !commentsBaseUrl || !isSignedIn || !effectiveCanComment || submitting) return;

    setSubmitting(true);
    try {
      const token = await resolveToken();
      const payload = parentComment
        ? {
            x: parentComment.x,
            y: parentComment.y,
            parentCommentId: parentComment.commentId,
            targetShapeId: parentComment.targetShapeId ?? null,
            body,
            ...(safeCallerWorkspaceId ? { workspaceId: safeCallerWorkspaceId } : {}),
            ...(boardOwnerId ? { boardOwnerId } : {}),
            ...(shareToken ? { shareToken } : {}),
          }
        : {
            x: draftPin?.worldX ?? 0,
            y: draftPin?.worldY ?? 0,
            targetShapeId: draftPin?.targetShapeId ?? null,
            body,
            ...(safeCallerWorkspaceId ? { workspaceId: safeCallerWorkspaceId } : {}),
            ...(boardOwnerId ? { boardOwnerId } : {}),
            ...(shareToken ? { shareToken } : {}),
          };

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (shareToken && !shareId) headers['X-Share-Token'] = shareToken;

      const response = await fetch(commentsBaseUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (!response.ok) throw new Error('Failed to post comment');

      const data = (await response.json()) as { comment?: BoardCommentItem } & Partial<BoardCommentItem>;
      const created = data.comment ?? (data.commentId ? (data as BoardCommentItem) : null);

      if (created) {
        if (!parentComment && created.targetShapeId) {
          const target = shapeById.get(created.targetShapeId);
          if (target && 'x' in target && 'y' in target) {
            shapeAnchorOffsetsRef.current.set(created.commentId, {
              dx: created.x - target.x,
              dy: created.y - target.y,
            });
          }
        }
        setComments((prev) =>
          prev.some((item) => item.commentId === created.commentId)
            ? prev.map((item) => (item.commentId === created.commentId ? created : item))
            : [...prev, created],
        );
        if (!parentComment) {
          setActiveCommentId(created.commentId);
        }
      } else {
        await loadComments();
      }

      if (parentComment) {
        setReplyBody('');
      } else {
        setDraftBody('');
        setDraftPin(null);
        onPlacingCommentChange?.(false);
      }
    } catch {
      showToast(t.saveFailed, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePatchComment = async (
    comment: BoardCommentItem,
    patch: { resolved?: boolean; reaction?: string | null },
  ) => {
    if (!commentsBaseUrl || !isSignedIn || !effectiveCanComment) return;
    try {
      const token = await resolveToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      };
      if (shareToken && !shareId) headers['X-Share-Token'] = shareToken;
      const response = await fetch(
        `${commentsBaseUrl}/${encodeURIComponent(comment.commentId)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({
            ...patch,
            ...(safeCallerWorkspaceId ? { workspaceId: safeCallerWorkspaceId } : {}),
            ...(boardOwnerId ? { boardOwnerId } : {}),
            ...(shareToken ? { shareToken } : {}),
          }),
        },
      );
      if (!response.ok) throw new Error('Failed to update comment');
      const data = (await response.json()) as { comment?: BoardCommentItem };
      setComments((prev) =>
        prev.map((item) => {
          if (item.commentId !== comment.commentId) return item;
          if (data.comment) return data.comment;
          return {
            ...item,
            ...(patch.reaction !== undefined ? { reaction: patch.reaction } : {}),
            ...(patch.resolved !== undefined
              ? { resolvedAt: patch.resolved ? new Date().toISOString() : null }
              : {}),
          };
        }),
      );
    } catch {
      showToast(t.saveFailed, 'error');
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!commentsBaseUrl || !isSignedIn || !effectiveCanComment) return;
    try {
      const token = await resolveToken();
      const query = buildScopeQuery();
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      if (shareToken && !shareId) headers['X-Share-Token'] = shareToken;
      const response = await fetch(
        `${commentsBaseUrl}/${encodeURIComponent(commentId)}${query}`,
        {
          method: 'DELETE',
          headers,
        },
      );
      if (!response.ok) throw new Error('Failed to delete comment');
      deletedCommentIdsRef.current.add(commentId);
      setComments((prev) => {
        for (const item of prev) {
          if (item.parentCommentId === commentId) {
            deletedCommentIdsRef.current.add(item.commentId);
          }
        }
        return prev.filter((item) => item.commentId !== commentId && item.parentCommentId !== commentId);
      });
      if (activeCommentId === commentId) {
        setActiveCommentId(null);
      }
    } catch {
      showToast(t.saveFailed, 'error');
    }
  };

  if (!visible && !placingComment) {
    return null;
  }

  const isTouchMode = viewport.isTouch || viewport.isCompactWorkspace;

  const renderThreadDetails = (
    thread: { number: number; root: BoardCommentItem; replies: BoardCommentItem[] },
    inBottomSheet: boolean,
  ) => {
    const { root, replies } = thread;
    const canMutatePin = Boolean(isSignedIn && effectiveCanComment);
    const canDeleteRoot = canDeleteCommentItem({
      isSignedIn,
      canComment: effectiveCanComment,
      canDeleteAnyComment: effectiveCanDeleteAny,
      userId,
      authorUserId: root.authorUserId,
    });
    const iconBtnClass = inBottomSheet || isTouchMode ? 'size-11' : undefined;

    return (
      <>
        <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[color:var(--line)] pb-2">
          <div className="grid min-w-0">
            <span className="truncate text-sm font-extrabold">{root.authorName}</span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {new Date(root.createdAt).toLocaleString()}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {canMutatePin ? (
              <Button
                type="button"
                variant={root.resolvedAt ? 'secondary' : 'ghost'}
                size={inBottomSheet || isTouchMode ? 'icon' : 'icon-xs'}
                className={iconBtnClass}
                title={t.resolveComment}
                aria-label={t.resolveComment}
                onClick={() => void handlePatchComment(root, { resolved: !root.resolvedAt })}
              >
                <Check size={15} />
              </Button>
            ) : null}
            {canDeleteRoot ? (
              <Button
                type="button"
                variant="ghost"
                size={inBottomSheet || isTouchMode ? 'icon' : 'icon-xs'}
                className={iconBtnClass}
                aria-label={t.commandLabels.delete}
                onClick={() => void handleDeleteComment(root.commentId)}
              >
                <Trash2 size={15} />
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size={inBottomSheet || isTouchMode ? 'icon' : 'icon-xs'}
              className={iconBtnClass}
              aria-label={t.close}
              onClick={() => setActiveCommentId(null)}
            >
              <X size={15} />
            </Button>
          </div>
        </div>

        <div className={inBottomSheet ? 'min-h-0 flex-1 overflow-y-auto py-2' : ''}>
          <p className="m-0 py-2 text-sm leading-relaxed whitespace-pre-wrap">{root.body}</p>

          <div className="flex items-center gap-1 pb-2">
            {REACTIONS.map((emoji) => {
              const active = root.reaction === emoji;
              return (
                <button
                  key={emoji}
                  type="button"
                  disabled={!canMutatePin}
                  onClick={() =>
                    void handlePatchComment(root, {
                      reaction: active ? null : emoji,
                    })
                  }
                  className={`cursor-pointer rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    inBottomSheet || isTouchMode
                      ? 'flex min-h-11 min-w-11 items-center justify-center text-sm'
                      : 'px-2 py-0.5 text-xs'
                  } ${
                    active
                      ? 'bg-[rgba(var(--theme-rgb),0.16)] ring-1 ring-[color:var(--theme)]'
                      : 'bg-slate-900/5 hover:bg-slate-900/10 dark:bg-white/10'
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>

          {replies.length > 0 ? (
            <div
              className={`grid gap-2 border-t border-[color:var(--line)] py-2 ${
                inBottomSheet ? '' : 'max-h-40 overflow-y-auto'
              }`}
            >
              {replies.map((reply) => {
                const canDeleteReply = canDeleteCommentItem({
                  isSignedIn,
                  canComment: effectiveCanComment,
                  canDeleteAnyComment: effectiveCanDeleteAny,
                  userId,
                  authorUserId: reply.authorUserId,
                });
                return (
                  <div
                    key={reply.commentId}
                    className="rounded-lg bg-slate-900/4 p-2.5 text-xs dark:bg-white/6"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold">{reply.authorName}</span>
                      {canDeleteReply ? (
                        <button
                          type="button"
                          aria-label={t.commandLabels.delete}
                          onClick={() => void handleDeleteComment(reply.commentId)}
                          className={`flex cursor-pointer items-center justify-center text-slate-400 hover:text-rose-600 ${
                            inBottomSheet || isTouchMode ? 'size-11 -mr-2' : 'size-6'
                          }`}
                        >
                          <Trash2 size={13} />
                        </button>
                      ) : null}
                    </div>
                    <p className="m-0 mt-1 leading-snug whitespace-pre-wrap">{reply.body}</p>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        <div
          className="shrink-0 border-t border-[color:var(--line)] pt-2.5"
          style={
            inBottomSheet
              ? { paddingBottom: 'max(8px, var(--keyboard-inset, 0px), var(--safe-bottom, 0px))' }
              : undefined
          }
        >
          {!isSignedIn ? (
            <p className="m-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t.signInToComment}
            </p>
          ) : !effectiveCanComment ? (
            <p className="m-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
              {t.collabRoleViewerNotice}
            </p>
          ) : (
            <div className="flex items-end gap-1.5">
              <Textarea
                rows={2}
                data-slot="comment-reply-textarea"
                value={replyBody}
                onChange={(event) => setReplyBody(event.target.value)}
                placeholder={t.commentPlaceholder}
                className={
                  inBottomSheet || isTouchMode ? 'min-h-14 text-base' : 'min-h-14 text-xs'
                }
              />
              <Button
                type="button"
                size={inBottomSheet || isTouchMode ? 'icon' : 'icon-sm'}
                className={inBottomSheet || isTouchMode ? 'size-11 shrink-0' : undefined}
                aria-label={t.postComment}
                disabled={!replyBody.trim() || submitting}
                onClick={() => void handleCreateComment(root)}
              >
                <Send size={15} />
              </Button>
            </div>
          )}
        </div>
      </>
    );
  };

  return (
    <>
      <div
        ref={overlayRef}
        data-slot="comment-pins-layer"
        className={`absolute inset-0 z-[20] overflow-hidden ${
          placingComment ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
        }`}
        onClick={handleOverlayClick}
      >
        {placingComment ? (
          <div
            className="pointer-events-auto fixed left-1/2 top-16 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-full glass-strong px-3.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100"
            onClick={(event) => event.stopPropagation()}
          >
            <MessageSquarePlus size={14} className="text-[color:var(--theme)]" />
            <span>{t.addCommentHint}</span>
            {onPlacingCommentChange ? (
              <Button
                type="button"
                variant="ghost"
                size={isTouchMode ? 'icon' : 'icon-xs'}
                className={isTouchMode ? 'size-11 -mr-2' : undefined}
                aria-label={t.cancel}
                onClick={() => {
                  setDraftPin(null);
                  onPlacingCommentChange(false);
                }}
              >
                <X size={14} />
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Resolved comments filtering lives in Topbar / ⋯ Overflow Sheet (Spec §4.4). */}

        {visibleThreads.map(({ number, root }) => {
          const worldPos = resolveCommentWorldPosition(root);
          const screenX = worldPos.x * scale + position.x;
          const screenY = worldPos.y * scale + position.y;
          const isOpen = activeCommentId === root.commentId;

          return (
            <div
              key={root.commentId}
              className="pointer-events-auto absolute"
              style={{ transform: `translate3d(${screenX}px, ${screenY}px, 0)` }}
              onClick={(event) => event.stopPropagation()}
            >
              <button
                type="button"
                data-slot="comment-pin-button"
                data-comment-id={root.commentId}
                onClick={() => {
                  setDraftPin(null);
                  setReplyBody('');
                  setActiveCommentId(isOpen ? null : root.commentId);
                }}
                aria-label={`${t.comments} #${number}`}
                className="group flex min-h-11 min-w-11 -translate-x-1/2 -translate-y-full cursor-pointer items-end justify-center pb-0.5 transition-transform hover:scale-105 active:scale-95"
              >
                <span
                  className={`flex h-8 min-w-8 items-center justify-center gap-1 rounded-full rounded-bl-xs px-2 text-xs font-black ${
                    root.resolvedAt
                      ? 'glass-panel text-emerald-700 dark:text-emerald-300'
                      : 'bg-[color:var(--theme)] text-white shadow-[0_8px_20px_rgba(var(--theme-rgb),0.28)]'
                  }`}
                >
                  <span>{number}</span>
                  <span className="text-[10px] font-bold opacity-85">
                    {getInitials(root.authorName)}
                  </span>
                  {root.reaction ? <span>{root.reaction}</span> : null}
                </span>
              </button>
            </div>
          );
        })}

        {/* Draft pin marker on canvas */}
        {draftPin ? (
          <div
            className="pointer-events-auto absolute"
            style={{
              transform: `translate3d(${draftPin.worldX * scale + position.x}px, ${
                draftPin.worldY * scale + position.y
              }px, 0)`,
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex size-7 -translate-x-1/2 -translate-y-full items-center justify-center rounded-full rounded-bl-xs bg-[color:var(--theme)] text-xs font-black text-white shadow-[0_8px_20px_rgba(var(--theme-rgb),0.28)]">
              +
            </div>
          </div>
        ) : null}
      </div>

      {/* Phone (<640px): 65dvh Comment Thread Bottom Sheet (z-120) */}
      {viewport.isPhone && activeThread ? (
        <Sheet open onOpenChange={(open) => { if (!open) setActiveCommentId(null); }}>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            data-slot="comment-thread-sheet"
            className="z-[120] flex h-[65dvh] flex-col overflow-hidden rounded-t-[22px] border-t border-[color:var(--line-strong)] bg-[color:var(--surface)] px-4 pt-3 text-[color:var(--ink)]"
            overlayClassName="z-[120]"
          >
            <div className="mx-auto mb-2 h-1 w-9 shrink-0 rounded-full bg-slate-300 dark:bg-slate-700" />
            <SheetHeader className="sr-only">
              <SheetTitle>{t.commentThreadTitle(activeThread.number)}</SheetTitle>
            </SheetHeader>
            {renderThreadDetails(activeThread, true)}
          </SheetContent>
        </Sheet>
      ) : null}

      {/* Pad & Desktop (>=640px): 4-way viewport-clamped 304px Floating Popover (z-120) */}
      {!viewport.isPhone && activeThread
        ? (() => {
            const worldPos = resolveCommentWorldPosition(activeThread.root);
            const layerRect = overlayRef.current?.getBoundingClientRect();
            const screenX = (layerRect?.left ?? 0) + worldPos.x * scale + position.x;
            const screenY = (layerRect?.top ?? 0) + worldPos.y * scale + position.y;
            const clamped = computeClampedCommentPopoverPosition({
              pinScreenX: screenX,
              pinScreenY: screenY,
              popoverWidth: COMMENT_POPOVER_WIDTH,
              popoverHeight: COMMENT_POPOVER_EST_HEIGHT,
              viewportWidth: viewport.width || 1280,
              viewportHeight: viewport.height || 800,
            });
            return (
              <div
                data-slot="comment-thread-popover"
                data-clamped="true"
                role="dialog"
                aria-label={t.commentThreadTitle(activeThread.number)}
                onClick={(event) => event.stopPropagation()}
                style={{
                  left: `${clamped.left}px`,
                  top: `${clamped.top}px`,
                  width: `${COMMENT_POPOVER_WIDTH}px`,
                }}
                className="pointer-events-auto fixed z-[120] rounded-xl glass-strong border border-[color:var(--line-strong)] p-3.5 text-slate-900 shadow-[0_8px_28px_rgba(15,23,42,0.12)] dark:text-slate-100"
              >
                {renderThreadDetails(activeThread, false)}
              </div>
            );
          })()
        : null}

      {/* New Comment Composer (Phone Bottom Sheet z-120 / Pad & Desktop Clamped Popover z-120) */}
      {draftPin ? (
        viewport.isPhone ? (
          <Sheet open onOpenChange={(open) => { if (!open) { setDraftPin(null); onPlacingCommentChange?.(false); } }}>
            <SheetContent
              side="bottom"
              data-slot="comment-draft-sheet"
              className="z-[120] rounded-t-[22px] border-t border-[color:var(--line-strong)] bg-[color:var(--surface)] px-4 pt-3"
              overlayClassName="z-[120]"
            >
              <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-slate-300 dark:bg-slate-700" />
              <SheetHeader className="p-0 pb-2 text-left">
                <SheetTitle className="text-sm font-extrabold">{t.placeCommentPin}</SheetTitle>
              </SheetHeader>
              <div
                className="grid gap-2.5"
                style={{ paddingBottom: 'max(16px, var(--keyboard-inset, 0px), var(--safe-bottom, 0px))' }}
              >
                {!isSignedIn ? (
                  <p className="m-0 text-sm font-semibold text-slate-600 dark:text-slate-300">
                    {t.signInToComment}
                  </p>
                ) : (
                  <>
                    <Textarea
                      autoFocus
                      rows={3}
                      value={draftBody}
                      onChange={(event) => setDraftBody(event.target.value)}
                      placeholder={t.commentPlaceholder}
                      className="text-base"
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        className="min-h-11 min-w-11"
                        onClick={() => {
                          setDraftPin(null);
                          onPlacingCommentChange?.(false);
                        }}
                      >
                        {t.cancel}
                      </Button>
                      <Button
                        type="button"
                        className="min-h-11 min-w-11"
                        disabled={!draftBody.trim() || submitting}
                        onClick={() => void handleCreateComment()}
                      >
                        {t.postComment}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </SheetContent>
          </Sheet>
        ) : (
          (() => {
            const layerRect = overlayRef.current?.getBoundingClientRect();
            const clamped = computeClampedCommentPopoverPosition({
              pinScreenX: (layerRect?.left ?? 0) + draftPin.worldX * scale + position.x,
              pinScreenY: (layerRect?.top ?? 0) + draftPin.worldY * scale + position.y,
              popoverWidth: 288,
              popoverHeight: 180,
              viewportWidth: viewport.width || 1280,
              viewportHeight: viewport.height || 800,
            });
            return (
              <div
                data-slot="comment-draft-popover"
                style={{
                  left: `${clamped.left}px`,
                  top: `${clamped.top}px`,
                  width: '288px',
                }}
                onClick={(event) => event.stopPropagation()}
                className="pointer-events-auto fixed z-[120] rounded-xl glass-strong border border-[color:var(--line-strong)] p-3.5 shadow-[0_8px_28px_rgba(15,23,42,0.12)]"
              >
                {!isSignedIn ? (
                  <div className="grid gap-2">
                    <p className="m-0 text-xs font-semibold text-slate-600 dark:text-slate-300">
                      {t.signInToComment}
                    </p>
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setDraftPin(null);
                          onPlacingCommentChange?.(false);
                        }}
                      >
                        {t.cancel}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-2">
                    <Textarea
                      autoFocus
                      rows={3}
                      value={draftBody}
                      onChange={(event) => setDraftBody(event.target.value)}
                      placeholder={t.commentPlaceholder}
                      className={isTouchMode ? 'text-base' : 'text-xs'}
                    />
                    <div className="flex justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className={isTouchMode ? 'min-h-11 min-w-11' : undefined}
                        onClick={() => {
                          setDraftPin(null);
                          onPlacingCommentChange?.(false);
                        }}
                      >
                        {t.cancel}
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        className={isTouchMode ? 'min-h-11 min-w-11' : undefined}
                        disabled={!draftBody.trim() || submitting}
                        onClick={() => void handleCreateComment()}
                      >
                        {t.postComment}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })()
        )
      ) : null}
    </>
  );
}
