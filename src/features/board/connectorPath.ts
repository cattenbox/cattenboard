import type { ConnectorRouting, Point } from '@/types';

/** How densely cubic curves are sampled to find the arc-length midpoint. */
const CURVE_SAMPLES_PER_SEGMENT = 32;

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

/** Flattens the routed path into a polyline: curves are sampled, other routings are already polylines. */
export function sampleConnectorPath(points: number[], routing?: ConnectorRouting): Point[] {
  if (routing !== 'curve' || points.length < 8) {
    const list: Point[] = [];
    for (let index = 0; index + 1 < points.length; index += 2) list.push({ x: points[index], y: points[index + 1] });
    return list;
  }
  const sampled: Point[] = [];
  let index = 0;
  while (index + 7 < points.length) {
    const p0 = { x: points[index], y: points[index + 1] };
    const p1 = { x: points[index + 2], y: points[index + 3] };
    const p2 = { x: points[index + 4],	y: points[index + 5] };
    const p3 = { x: points[index + 6], y: points[index + 7] };
    for (let step = 0; step <= CURVE_SAMPLES_PER_SEGMENT; step += 1) {
      if (step === 0 && sampled.length > 0) continue;
      sampled.push(cubicPoint(p0, p1, p2, p3, step / CURVE_SAMPLES_PER_SEGMENT));
    }
    index += 6;
  }
  if (index + 1 < points.length) sampled.push({ x: points[points.length - 2], y: points[points.length - 1] });
  return sampled;
}

/** Point halfway along the path's length (not halfway through its vertices or its bezier parameter). */
export function getPathMidpoint(points: number[], routing?: ConnectorRouting): Point {
  const sampled = sampleConnectorPath(points, routing);
  if (sampled.length === 0) return { x: 0, y: 0 };
  if (sampled.length === 1) return sampled[0];
  const lengths: number[] = [];
  let total = 0;
  for (let index = 1; index < sampled.length; index += 1) {
    const length = Math.hypot(sampled[index].x - sampled[index - 1].x, sampled[index].y - sampled[index - 1].y);
    lengths.push(length);
    total += length;
  }
  if (total < 0.001) return sampled[0];
  let remaining = total / 2;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index];
    if (remaining > length && index < lengths.length - 1) {
      remaining -= length;
      continue;
    }
    const from = sampled[index];
    const to = sampled[index + 1];
    const ratio = length < 0.001 ? 0 : Math.min(1, remaining / length);
    return { x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio };
  }
  return sampled[sampled.length - 1];
}
