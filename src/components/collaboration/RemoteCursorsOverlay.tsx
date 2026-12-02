import { Bot } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { BoardShape } from '@/types';
import type { CollaboratorPresence } from '@/types/collaboration';
import { cn } from '@/lib/utils';
import {
  getShapeWorldBounds,
  hexToRgba,
  isCursorIdle,
  resolveCollaboratorColor,
  worldToScreen,
  type ScreenViewport,
} from './collaborationHelpers';

export type RemoteCursorsOverlayProps = {
  /** All remote (or combined) collaborator presence states. */
  presences: readonly CollaboratorPresence[];
  /** Current board shapes used to resolve selected shape world bounds. */
  shapes: readonly BoardShape[];
  /** Current Konva canvas viewport transform `{ x, y, scale }`. */
  viewport: ScreenViewport;
  /** Current user ID to exclude from remote rendering if included in `presences`. */
  currentUserId?: string | null;
  /** Milliseconds of cursor inactivity before gently fading out. Defaults to 10000ms. */
  idleFadeMs?: number;
  /** Optional clock override for deterministic rendering/tests. */
  now?: number;
  className?: string;
};

type ProjectedSelectionHighlight = {
  key: string;
  userId: string;
  displayName: string;
  color: string;
  isAgent: boolean;
  screenX: number;
  screenY: number;
  screenWidth: number;
  screenHeight: number;
};

type ProjectedRemoteCursor = {
  key: string;
  userId: string;
  displayName: string;
  color: string;
  isAgent: boolean;
  screenX: number;
  screenY: number;
  idle: boolean;
};

export function RemoteCursorsOverlay({
  presences,
  shapes,
  viewport,
  currentUserId = null,
  idleFadeMs = 10_000,
  now,
  className,
}: RemoteCursorsOverlayProps) {
  const [liveNow, setLiveNow] = useState(() => now ?? Date.now());
  const effectiveNow = now ?? liveNow;

  const remotePresences = useMemo(
    () =>
      presences.filter(
        (presence) => currentUserId === null || presence.userId !== currentUserId,
      ),
    [presences, currentUserId],
  );

  const hasAnyCursor = remotePresences.some((presence) => presence.cursor !== null);

  // Tick every 1.5s while at least one remote cursor exists.
  // CRITICAL: Do NOT depend on `remotePresences` here — otherwise every 40ms mouse move
  // by Peer A resets the interval and Peer B's stationary cursor never fades out!
  useEffect(() => {
    if (now !== undefined || !hasAnyCursor) return;

    const interval = setInterval(() => {
      setLiveNow(Date.now());
    }, 1500);
    return () => clearInterval(interval);
  }, [now, hasAnyCursor]);

  const shapeById = useMemo(() => {
    const map = new Map<string, BoardShape>();
    for (const shape of shapes) {
      map.set(shape.id, shape);
    }
    return map;
  }, [shapes]);

  const selectionHighlights = useMemo<ProjectedSelectionHighlight[]>(() => {
    const items: ProjectedSelectionHighlight[] = [];
    for (const presence of remotePresences) {
      if (!presence.selectedShapeIds || presence.selectedShapeIds.length === 0) continue;
      const color = resolveCollaboratorColor(presence.color, presence.userId);
      const isAgent = presence.actorType === 'mcp_agent';
      const seen = new Set<string>();

      for (const shapeId of presence.selectedShapeIds) {
        if (seen.has(shapeId)) continue;
        seen.add(shapeId);
        const shape = shapeById.get(shapeId);
        if (!shape) continue;

        const worldBounds = getShapeWorldBounds(shape);
        if (!worldBounds) continue;

        const topLeft = worldToScreen({ x: worldBounds.x, y: worldBounds.y }, viewport);
        const screenWidth = Math.max(8, worldBounds.width * viewport.scale);
        const screenHeight = Math.max(8, worldBounds.height * viewport.scale);

        items.push({
          key: `${presence.userId}:${shapeId}`,
          userId: presence.userId,
          displayName: presence.displayName,
          color,
          isAgent,
          screenX: topLeft.x,
          screenY: topLeft.y,
          screenWidth,
          screenHeight,
        });
      }
    }
    return items;
  }, [remotePresences, shapeById, viewport]);

  const cursors = useMemo<ProjectedRemoteCursor[]>(() => {
    const items: ProjectedRemoteCursor[] = [];
    for (const presence of remotePresences) {
      if (
        !presence.cursor ||
        typeof presence.cursor.x !== 'number' ||
        typeof presence.cursor.y !== 'number' ||
        !Number.isFinite(presence.cursor.x) ||
        !Number.isFinite(presence.cursor.y)
      ) {
        continue;
      }
      const color = resolveCollaboratorColor(presence.color, presence.userId);
      const screen = worldToScreen(presence.cursor, viewport);
      const idle = isCursorIdle(presence, effectiveNow, idleFadeMs);
      items.push({
        key: `${presence.userId}:${presence.clientId ?? 'cursor'}`,
        userId: presence.userId,
        displayName: presence.displayName,
        color,
        isAgent: presence.actorType === 'mcp_agent',
        screenX: screen.x,
        screenY: screen.y,
        idle,
      });
    }
    return items;
  }, [remotePresences, viewport, effectiveNow, idleFadeMs]);

  if (selectionHighlights.length === 0 && cursors.length === 0) {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      data-slot="remote-cursors-overlay"
      className={cn(
        'pointer-events-none absolute inset-0 z-[50] overflow-hidden select-none',
        className,
      )}
    >
      {/* Remote shape selection outlines + top-right collaborator badge */}
      {selectionHighlights.map((highlight) => (
        <div
          key={highlight.key}
          data-slot="remote-selection-highlight"
          data-user-id={highlight.userId}
          style={{
            transform: `translate3d(${Math.round(highlight.screenX)}px, ${Math.round(highlight.screenY)}px, 0)`,
            width: `${Math.round(highlight.screenWidth)}px`,
            height: `${Math.round(highlight.screenHeight)}px`,
            borderColor: highlight.color,
            backgroundColor: hexToRgba(highlight.color, 0.06),
          }}
          className="absolute left-0 top-0 rounded-md border-2 transition-[transform,opacity] duration-100 ease-out will-change-transform motion-reduce:transition-none"
        >
          <span
            style={{ backgroundColor: highlight.color }}
            className="absolute -right-0.5 -top-5 inline-flex max-w-[140px] items-center gap-1 truncate rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-sm ring-1 ring-white/80 dark:ring-slate-950/80"
          >
            {highlight.isAgent ? <Bot size={10} className="shrink-0" /> : null}
            <span className="truncate">{highlight.displayName}</span>
          </span>
        </div>
      ))}

      {/* Remote collaborator pointer cursors */}
      {cursors.map((cursor) => (
        <div
          key={cursor.key}
          data-slot="remote-cursor"
          data-user-id={cursor.userId}
          data-idle={cursor.idle ? 'true' : 'false'}
          style={{
            transform: `translate3d(${Math.round(cursor.screenX)}px, ${Math.round(cursor.screenY)}px, 0)`,
            opacity: cursor.idle ? 0 : 1,
          }}
          className="absolute left-0 top-0 transition-[transform,opacity] duration-150 ease-out will-change-transform motion-reduce:transition-none"
        >
          <svg
            width="20"
            height="22"
            viewBox="0 0 20 22"
            fill="none"
            className="block drop-shadow-[0_2px_4px_rgba(15,23,42,0.22)]"
          >
            <path
              d="M2.4 1.8L17.4 10.6L10.3 12.1L7.3 19.2L2.4 1.8Z"
              fill={cursor.color}
              stroke="#FFFFFF"
              strokeWidth="1.75"
              strokeLinejoin="round"
            />
          </svg>
          <span
            style={{ backgroundColor: cursor.color }}
            className="ml-3.5 -mt-1 inline-flex max-w-[160px] items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold leading-tight text-white shadow-[0_4px_12px_rgba(15,23,42,0.16)] ring-1 ring-white/85 dark:ring-slate-950/80"
          >
            {cursor.isAgent ? <Bot size={11} className="shrink-0" /> : null}
            <span className="truncate">{cursor.displayName}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
