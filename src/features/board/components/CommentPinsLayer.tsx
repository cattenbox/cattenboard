import { Check, MessageSquarePlus, Send, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { Messages } from '@/i18n';
import { useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
import type { BoardCommentItem, BoardShape, Point } from '@/types';
import type { BoardRole, CommentControlEvent } from '@/types/collaboration';
import { getShapeBounds, hasBounds } from '../canvasGeometry';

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
  // Search topmost non-frame shapes first, then frames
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
}: CommentPinsLayerProps) {
  const { getToken, isSignedIn, userId, orgId } = useAppAuth();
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

  const [comments, setComments] = useState<BoardCommentItem[]>([]);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [draftPin, setDraftPin] = useState<DraftPin | null>(null);
  const [draftBody, setDraftBody] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Preserve relative offset between a comment pin and its target shape so live dragging moves the pin smoothly
  const shapeAnchorOffsetsRef = useRef<Map<string, { dx: number; dy: number }>>(new Map());
  const liveEventEpochRef = useRef(0);
  const deletedCommentIdsRef = useRef<Set<string>>(new Set());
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

  const visibleThreads = useMemo(
    () =>
      showResolved
        ? rootThreads
        : rootThreads.filter((thread) => !thread.root.resolvedAt),
    [rootThreads, showResolved],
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

  const hasResolvedCount = rootThreads.some((thread) => Boolean(thread.root.resolvedAt));

  return (
    <div
      className={`fixed inset-0 z-40 overflow-hidden ${
        placingComment ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
      }`}
      onClick={handleOverlayClick}
    >
      {placingComment ? (
        <div
          className="pointer-events-auto fixed left-1/2 top-16 flex -translate-x-1/2 items-center gap-2 rounded-full glass-strong px-3.5 py-1.5 text-xs font-bold text-slate-800 dark:text-slate-100"
          onClick={(event) => event.stopPropagation()}
        >
          <MessageSquarePlus size={14} className="text-[color:var(--theme)]" />
          <span>{t.addCommentHint}</span>
          {onPlacingCommentChange ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t.cancel}
              onClick={() => {
                setDraftPin(null);
                onPlacingCommentChange(false);
              }}
            >
              <X size={12} />
            </Button>
          ) : null}
        </div>
      ) : null}

      {hasResolvedCount ? (
        <div
          className="pointer-events-auto fixed bottom-5 right-5 flex items-center gap-1.5"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => setShowResolved((prev) => !prev)}
            className={`cursor-pointer rounded-full px-3 py-1.5 text-xs font-bold transition-colors glass-panel ${
              showResolved ? 'text-[color:var(--theme)]' : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {t.resolvedComments}
          </button>
        </div>
      ) : null}

      {visibleThreads.map(({ number, root, replies }) => {
        const worldPos = resolveCommentWorldPosition(root);
        const screenX = worldPos.x * scale + position.x;
        const screenY = worldPos.y * scale + position.y;
        const isOpen = activeCommentId === root.commentId;
        const canMutatePin = Boolean(isSignedIn && effectiveCanComment);
        const canDeleteRoot = canDeleteCommentItem({
          isSignedIn,
          canComment: effectiveCanComment,
          canDeleteAnyComment: effectiveCanDeleteAny,
          userId,
          authorUserId: root.authorUserId,
        });

        return (
          <div
            key={root.commentId}
            className="pointer-events-auto absolute"
            style={{ transform: `translate3d(${screenX}px, ${screenY}px, 0)` }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                setDraftPin(null);
                setReplyBody('');
                setActiveCommentId(isOpen ? null : root.commentId);
              }}
              aria-label={`${t.comments} #${number}`}
              className={`group flex h-8 min-w-8 -translate-x-1/2 -translate-y-full cursor-pointer items-center justify-center gap-1 rounded-full rounded-bl-xs px-2 text-xs font-black transition-transform hover:scale-105 ${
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
            </button>

            {isOpen ? (
              <div className="mt-2 w-76 rounded-xl glass-strong p-3.5 text-slate-900 dark:text-slate-100">
                <div className="flex items-start justify-between gap-2 border-b border-[color:var(--line)] pb-2">
                  <div className="grid min-w-0">
                    <span className="truncate text-xs font-extrabold">{root.authorName}</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {new Date(root.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    {canMutatePin ? (
                      <Button
                        type="button"
                        variant={root.resolvedAt ? 'secondary' : 'ghost'}
                        size="icon-xs"
                        title={t.resolveComment}
                        aria-label={t.resolveComment}
                        onClick={() =>
                          void handlePatchComment(root, { resolved: !root.resolvedAt })
                        }
                      >
                        <Check size={13} />
                      </Button>
                    ) : null}
                    {canDeleteRoot ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t.commandLabels.delete}
                        onClick={() => void handleDeleteComment(root.commentId)}
                      >
                        <Trash2 size={13} />
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t.close}
                      onClick={() => setActiveCommentId(null)}
                    >
                      <X size={13} />
                    </Button>
                  </div>
                </div>

                <p className="m-0 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">{root.body}</p>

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
                        className={`cursor-pointer rounded-full px-2 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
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
                  <div className="grid max-h-40 gap-2 overflow-y-auto border-t border-[color:var(--line)] py-2">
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
                          className="rounded-lg bg-slate-900/4 p-2 text-xs dark:bg-white/6"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold">{reply.authorName}</span>
                            {canDeleteReply ? (
                              <button
                                type="button"
                                aria-label={t.commandLabels.delete}
                                onClick={() => void handleDeleteComment(reply.commentId)}
                                className="cursor-pointer text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 size={11} />
                              </button>
                            ) : null}
                          </div>
                          <p className="m-0 mt-1 leading-snug whitespace-pre-wrap">{reply.body}</p>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                <div className="border-t border-[color:var(--line)] pt-2.5">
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
                        value={replyBody}
                        onChange={(event) => setReplyBody(event.target.value)}
                        placeholder={t.commentPlaceholder}
                        className="min-h-14 text-xs"
                      />
                      <Button
                        type="button"
                        size="icon-sm"
                        aria-label={t.postComment}
                        disabled={!replyBody.trim() || submitting}
                        onClick={() => void handleCreateComment(root)}
                      >
                        <Send size={13} />
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        );
      })}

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
          <div className="mt-2 w-72 rounded-xl glass-strong p-3.5">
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
                  className="text-sm"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDraftPin(null);
                      onPlacingCommentChange?.(false);
                    }}
                  >
                    {t.cancel}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!draftBody.trim() || submitting}
                    onClick={() => void handleCreateComment()}
                  >
                    <Send size={13} />
                    {t.postComment}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
