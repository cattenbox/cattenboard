/**
 * Ramer–Douglas–Peucker on a flat [x0, y0, x1, y1, ...] list: drops points
 * that lie within `tolerance` of the line through their neighbours. The first
 * and last points are always kept.
 */
export function simplifyPoints(points: number[], tolerance: number): number[] {
  const count = Math.floor(points.length / 2);
  if (count <= 2 || tolerance <= 0) return points;

  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const stack: Array<[number, number]> = [[0, count - 1]];
  const toleranceSquared = tolerance * tolerance;

  while (stack.length > 0) {
    const [first, last] = stack.pop()!;
    const ax = points[first * 2];
    const ay = points[first * 2 + 1];
    const dx = points[last * 2] - ax;
    const dy = points[last * 2 + 1] - ay;
    const lengthSquared = dx * dx + dy * dy;

    let farthest = -1;
    let farthestDistance = toleranceSquared;
    for (let index = first + 1; index < last; index += 1) {
      const px = points[index * 2] - ax;
      const py = points[index * 2 + 1] - ay;
      let distance: number;
      if (lengthSquared === 0) {
        distance = px * px + py * py;
      } else {
        const t = Math.min(1, Math.max(0, (px * dx + py * dy) / lengthSquared));
        const ex = px - t * dx;
        const ey = py - t * dy;
        distance = ex * ex + ey * ey;
      }
      if (distance > farthestDistance) {
        farthest = index;
        farthestDistance = distance;
      }
    }

    if (farthest !== -1) {
      keep[farthest] = 1;
      stack.push([first, farthest], [farthest, last]);
    }
  }

  const result: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (keep[index]) result.push(points[index * 2], points[index * 2 + 1]);
  }
  return result.length === points.length ? points : result;
}
