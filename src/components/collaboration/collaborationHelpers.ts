import type { BoardShape } from '@/types';
import {
  assignCollaboratorColor,
  type BoardRole,
  type CollaboratorPresence,
  type FrontendCollaboratorViewport,
} from '@/types/collaboration';
import { getShapeBounds, hasBounds } from '@/features/board/canvasGeometry';
import type { Messages } from '@/i18n';

export type ScreenViewport = {
  x: number;
  y: number;
  scale: number;
};

export type WorldRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * Resolves a safe WCAG-AA collaborator color, falling back to deterministic
 * palette assignment when an upstream presence lacks a valid hex string.
 */
export function resolveCollaboratorColor(
  color: string | null | undefined,
  userId: string,
): string {
  if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim())) {
    return color.trim();
  }
  return assignCollaboratorColor(userId).hex;
}

/**
 * Converts a hex color (`#RRGGBB`) to an `rgba(...)` string with the given alpha
 * for soft selection washes and viewport follow borders.
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `rgba(37, 99, 235, ${alpha})`;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Extracts 1-2 crisp initials for avatar fallbacks (supports both Latin and CJK names).
 */
export function getInitials(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return '?';

  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const first = Array.from(parts[0])[0] ?? '';
    const last = Array.from(parts[parts.length - 1])[0] ?? '';
    return `${first}${last}`.toUpperCase();
  }

  const chars = Array.from(trimmed);
  if (chars.length === 1) return chars[0].toUpperCase();
  // CJK names look cleanest as a single character or first 2 characters without odd casing
  if (/[\u4e00-\u9fff]/.test(chars[0])) {
    return chars.slice(0, 2).join('');
  }
  return chars.slice(0, 2).join('').toUpperCase();
}

export function getBoardRoleLabel(role: BoardRole, t: Messages): string {
  switch (role) {
    case 'owner':
      return t.collabRoleOwner;
    case 'editor':
      return t.collabRoleEditor;
    case 'commenter':
      return t.collabRoleCommenter;
    case 'viewer':
      return t.collabRoleViewer;
  }
}

export function getRoleBadgeClassName(role: BoardRole): string {
  switch (role) {
    case 'owner':
      return 'border-[rgba(var(--theme-rgb),0.26)] bg-[rgba(var(--theme-rgb),0.10)] text-[color:var(--theme)] dark:border-[rgba(var(--theme-rgb),0.36)] dark:bg-[rgba(var(--theme-rgb),0.18)]';
    case 'editor':
      return 'border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300';
    case 'commenter':
      return 'border-amber-600/20 bg-amber-500/10 text-amber-800 dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300';
    case 'viewer':
      return 'border-[color:var(--line)] bg-slate-500/10 text-slate-600 dark:border-white/12 dark:bg-white/10 dark:text-slate-300';
  }
}

export function worldToScreen(
  point: { x: number; y: number },
  viewport: ScreenViewport,
): { x: number; y: number } {
  return {
    x: point.x * viewport.scale + viewport.x,
    y: point.y * viewport.scale + viewport.y,
  };
}

/**
 * Computes an axis-aligned world-space bounding box for any BoardShape variant
 * so remote selection highlights can be projected cleanly onto the HTML overlay.
 */
export function getShapeWorldBounds(shape: BoardShape): WorldRect | null {
  if (hasBounds(shape)) {
    const bounds = getShapeBounds(shape);
    const width = Math.max(bounds.right - bounds.left, 8);
    const height = Math.max(bounds.bottom - bounds.top, 8);
    return { x: bounds.left, y: bounds.top, width, height };
  }

  if (shape.type === 'text') {
    const lines = (shape.text || ' ').split('\n');
    const maxChars = Math.max(1, ...lines.map((line) => line.length));
    const fontSize = shape.fontSize || 18;
    const width = Math.max(48, Math.round(maxChars * fontSize * 0.62));
    const height = Math.max(fontSize * 1.35, Math.round(lines.length * fontSize * 1.35));
    return { x: shape.x, y: shape.y, width, height };
  }

  if (shape.type === 'pen' || shape.type === 'connector') {
    if (shape.points.length < 2) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < shape.points.length; i += 2) {
      const px = shape.points[i];
      const py = shape.points[i + 1];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
    const pad = Math.max(4, (shape.strokeWidth || 2) * 1.5);
    return {
      x: minX - pad,
      y: minY - pad,
      width: Math.max(12, maxX - minX + pad * 2),
      height: Math.max(12, maxY - minY + pad * 2),
    };
  }

  return null;
}

export function isCursorIdle(
  presence: Pick<CollaboratorPresence, 'cursor' | 'lastActiveAt'>,
  now: number,
  idleFadeMs: number,
): boolean {
  if (!presence.cursor) return true;
  const timestamp = presence.cursor.updatedAt ?? presence.lastActiveAt;
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return false;
  }
  return now - timestamp > idleFadeMs;
}

/**
 * Computes the local canvas stage position so the follower frames the exact same
 * world-space center as the followed collaborator regardless of screen resolution.
 */
export function computeFollowedViewportPosition(
  targetViewport: FrontendCollaboratorViewport,
  followerSize: { width: number; height: number },
): { scale: number; x: number; y: number } {
  const scale = targetViewport.scale;
  const peerCenterX =
    typeof targetViewport.centerX === 'number' && Number.isFinite(targetViewport.centerX)
      ? targetViewport.centerX
      : typeof targetViewport.width === 'number' &&
          Number.isFinite(targetViewport.width) &&
          targetViewport.width > 0
        ? (targetViewport.width / 2 - targetViewport.x) / scale
        : null;
  const peerCenterY =
    typeof targetViewport.centerY === 'number' && Number.isFinite(targetViewport.centerY)
      ? targetViewport.centerY
      : typeof targetViewport.height === 'number' &&
          Number.isFinite(targetViewport.height) &&
          targetViewport.height > 0
        ? (targetViewport.height / 2 - targetViewport.y) / scale
        : null;

  if (peerCenterX !== null && peerCenterY !== null) {
    return {
      scale,
      x: followerSize.width / 2 - peerCenterX * scale,
      y: followerSize.height / 2 - peerCenterY * scale,
    };
  }

  return { scale, x: targetViewport.x, y: targetViewport.y };
}

/**
 * Builds local viewport presence payload including world center coordinates
 * for resolution-independent viewport following.
 */
export function buildLocalViewportPresence(
  position: { x: number; y: number },
  scale: number,
  size: { width: number; height: number },
): FrontendCollaboratorViewport {
  return {
    x: position.x,
    y: position.y,
    scale,
    width: size.width,
    height: size.height,
    centerX: (size.width / 2 - position.x) / scale,
    centerY: (size.height / 2 - position.y) / scale,
  };
}
