import { describe, expect, test } from 'bun:test';
import { inferElbowHeading, oppositeHeading, routeElbow, simplifyElbowPath } from '../src/features/board/elbowRouting';
import type { ElbowBox, ElbowEnd } from '../src/features/board/elbowRouting';

const box = (left: number, top: number, width: number, height: number): ElbowBox => ({ left, top, right: left + width, bottom: top + height });
const A = box(0, 0, 200, 100);
const B = box(400, 0, 200, 100);
const end = (x: number, y: number, heading: 'up' | 'down' | 'left' | 'right', shape?: ElbowBox): ElbowEnd => ({ point: { x, y }, heading, box: shape });

describe('opposites and inference', () => {
  test('opposites', () => {
    expect(oppositeHeading('left')).toBe('right');
    expect(oppositeHeading('up')).toBe('down');
  });
  test('inference uses the dominant axis', () => {
    expect(inferElbowHeading({ x: 0, y: 0 }, { x: 100, y: 20 })).toBe('right');
    expect(inferElbowHeading({ x: 0, y: 0 }, { x: 20, y: -100 })).toBe('up');
  });
});

describe('simplifyElbowPath', () => {
  test('drops collinear points and duplicates but keeps reversals', () => {
    expect(simplifyElbowPath([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }]))
      .toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }]);
    expect(simplifyElbowPath([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 20, y: 0 }]).length).toBe(3);
  });
});

describe('routeElbow', () => {
  test('facing, aligned ends become a single straight segment', () => {
    expect(routeElbow(end(200, 50, 'right', A), end(400, 50, 'left', B))).toEqual([{ x: 200, y: 50 }, { x: 400, y: 50 }]);
  });

  test('facing, vertically offset ends cross the gap halfway', () => {
    expect(routeElbow(end(200, 50, 'right', A), end(400, 250, 'left', box(400, 200, 200, 100))))
      .toEqual([{ x: 200, y: 50 }, { x: 300, y: 50 }, { x: 300, y: 250 }, { x: 400, y: 250 }]);
  });

  test('perpendicular ends bend around the target without crossing it', () => {
    expect(routeElbow(end(200, 50, 'right', A), end(500, -100, 'up', box(400, -100, 200, 100))))
      .toEqual([{ x: 200, y: 50 }, { x: 362, y: 50 }, { x: 362, y: -124 }, { x: 500, y: -124 }, { x: 500, y: -100 }]);
  });

  test('same-heading ends form a U around both shapes', () => {
    const path = routeElbow(end(100, 0, 'up', A), end(500, 0, 'up', B));
    expect(path.length).toBe(4);
    expect(path[1]).toEqual({ x: 100, y: -24 });
    expect(path[2]).toEqual({ x: 500, y: -24 });
  });

  test('back-to-back ends never cross the shapes and stay orthogonal', () => {
    const path = routeElbow(end(0, 50, 'left', A), end(600, 50, 'right', B));
    expect(path.length).toBe(6);
    expect(path[1]).toEqual({ x: -24, y: 50 });
    expect(path[path.length - 2]).toEqual({ x: 624, y: 50 });
    for (let index = 1; index < path.length; index += 1) {
      expect(path[index].x === path[index - 1].x || path[index].y === path[index - 1].y).toBe(true);
    }
  });

  test('free ends without shapes produce an orthogonal Z', () => {
    const path = routeElbow(end(0, 0, 'right'), end(400, 200, 'left'));
    expect(path[0]).toEqual({ x: 0, y: 0 });
    expect(path[path.length - 1]).toEqual({ x: 400, y: 200 });
    expect(path.length).toBe(4);
  });

  test('many arrangements keep stubs, orthogonality and segment count', () => {
    const headings = ['up', 'down', 'left', 'right'] as const;
    for (let seed = 1; seed <= 200; seed += 1) {
      const x = ((seed * 37) % 400) - 100;
      const y = ((seed * 53) % 400) - 100;
      const path = routeElbow(end(200, 50, headings[seed % 4], A), end(x, y, headings[(seed + 2) % 4], box(x - 40, y - 40, 80, 80)));
      expect(path.length).toBeLessThanOrEqual(6);
      expect(path[0]).toEqual({ x: 200, y: 50 });
      expect(path[path.length - 1]).toEqual({ x, y });
      for (let index = 1; index < path.length; index += 1) {
        expect(path[index].x === path[index - 1].x || path[index].y === path[index - 1].y).toBe(true);
      }
    }
  });
});

function assertDirections(path: {x:number;y:number}[], start: ElbowEnd, end: ElbowEnd) {
  const vectors = {left:[-1,0],right:[1,0],up:[0,-1],down:[0,1]};
  const deltas = path.slice(1).map((p,i)=>[p.x-path[i].x,p.y-path[i].y]);
  expect(path.length).toBeLessThanOrEqual(6);
  for (const [x,y] of deltas) { expect(x===0 || y===0).toBe(true); expect(Math.abs(x)+Math.abs(y)).toBeGreaterThan(0); }
  const first=deltas[0], last=deltas[deltas.length-1];
  expect(first[0]*vectors[start.heading][0]+first[1]*vectors[start.heading][1]).toBeGreaterThan(0);
  expect(last[0]*vectors[end.heading][0]+last[1]*vectors[end.heading][1]).toBeLessThan(0);
  for(let i=1;i<deltas.length;i++) expect(deltas[i][0]*deltas[i-1][0]+deltas[i][1]*deltas[i-1][1]).toBeGreaterThanOrEqual(0);
}
test('free back-to-back ends detour without reversals',()=>{
 const a=end(0,0,'left'), b=end(100,0,'right'); assertDirections(routeElbow(a,b),a,b);
});
test('headings and no reversals hold for every pair of free headings',()=>{
 const headings=['up','down','left','right'] as const;
 for(const first of headings) for(const last of headings) for(let seed=0;seed<20;seed++) {
  const a=end(0,0,first),b=end(seed*13,seed%3*47,last);assertDirections(routeElbow(a,b),a,b);
 }
});
test('rotated-shape bounds require a stub long enough to exit the expanded box',()=>{
 const a=end(100,50,'right',box(-100,-100,300,300)), b=end(500,50,'left',box(500,0,100,100));
 const path=routeElbow(a,b);assertDirections(path,a,b);
 for(let i=2;i<path.length-1;i++) expect(Math.min(path[i-1].x,path[i].x)).toBeGreaterThanOrEqual(216);
});

test('separated bound shapes retain endpoint directions and avoid both interiors', () => {
  const headings = ['up', 'right', 'down', 'left'] as const;
  const endpoint = (bounds: ElbowBox, heading: typeof headings[number]): ElbowEnd => ({
    heading, box: bounds,
    point: { x: heading === 'left' ? bounds.left : heading === 'right' ? bounds.right : (bounds.left + bounds.right) / 2,
      y: heading === 'up' ? bounds.top : heading === 'down' ? bounds.bottom : (bounds.top + bounds.bottom) / 2 },
  });
  const crosses = (a: {x:number;y:number}, b: {x:number;y:number}, box: ElbowBox) => a.x === b.x
    ? a.x > box.left && a.x < box.right && Math.max(a.y,b.y) > box.top && Math.min(a.y,b.y) < box.bottom
    : a.y > box.top && a.y < box.bottom && Math.max(a.x,b.x) > box.left && Math.min(a.x,b.x) < box.right;
  for (const first of headings) for (const last of headings) for (let seed = 0; seed < 10; seed++) {
    const a = endpoint(box(-100, -100, 180, 120), first);
    const b = endpoint(box(300 + seed * 31, -200 + seed * 47, 140, 80), last);
    const path = routeElbow(a,b);
    assertDirections(path,a,b);
    for (let i=1;i<path.length;i++) {
      expect(crosses(path[i-1],path[i],a.box!)).toBe(false);
      expect(crosses(path[i-1],path[i],b.box!)).toBe(false);
    }
  }
});
