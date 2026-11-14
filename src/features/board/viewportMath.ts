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
