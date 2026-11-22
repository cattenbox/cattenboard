import type { Point } from '@/types';
import { MAX_SCALE, MIN_SCALE } from './canvasGeometry';

export type Viewport = { scale: number; position: Point };

/** Step used by the zoom buttons and Cmd/Ctrl +/-. */
export const ZOOM_STEP = 1.15;

export function clampScale(scale: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

/**
 * Zooms to `nextScale` (clamped to the board limits) while keeping the world
 * point under the screen-space `anchor` where it is.
 */
export function zoomAroundPoint(viewport: Viewport, nextScale: number, anchor: Point): Viewport {
  const scale = clampScale(nextScale);
  if (scale === viewport.scale) return viewport;
  const worldX = (anchor.x - viewport.position.x) / viewport.scale;
  const worldY = (anchor.y - viewport.position.y) / viewport.scale;
  return {
    scale,
    position: { x: anchor.x - worldX * scale, y: anchor.y - worldY * scale },
  };
}

export type PinchStart = Viewport & { distance: number; center: Point };
export type PinchCurrent = { distance: number; center: Point };

/** Keep the world point beneath the initial midpoint under the moving midpoint. */
export function getPinchViewport(start: PinchStart, current: PinchCurrent): Viewport {
  if (start.distance <= 0 || current.distance <= 0) {
    return { scale: start.scale, position: start.position };
  }
  const scale = clampScale(start.scale * (current.distance / start.distance));
  const worldX = (start.center.x - start.position.x) / start.scale;
  const worldY = (start.center.y - start.position.y) / start.scale;
  return {
    scale,
    position: {
      x: current.center.x - worldX * scale,
      y: current.center.y - worldY * scale,
    },
  };
}
