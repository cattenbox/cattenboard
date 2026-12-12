// Run with bun scripts/benchmark-drag.ts. Excludes event dispatch, rendering and network activity.
import type { BoardShape } from '../src/types';
import { getShapeBounds } from '../src/features/board/canvasGeometry';
import { translateBounds } from '../src/features/board/alignmentSnap';
import { DragAlignment } from '../src/features/board/dragAlignment';

function rectangle(id: string, x: number, y: number) {
  return { id, type: 'rectangle', x, y, width: 160, height: 90, fill: 'white', stroke: 'black', strokeWidth: 1, opacity: 1 } as const;
}

for (const count of [1_000, 5_000, 10_000]) {
  const a = rectangle('a', -300, -300);
  const b = rectangle('b', -80, -300);
  const targets = Array.from({ length: count }, (_, i) => rectangle(String(i), i % 100 * 220, Math.floor(i / 100) * 140));
  for (const group of [false, true]) {
    const shapes: BoardShape[] = group ? [a, b, ...targets] : [a, ...targets];
    const ids = new Set(group ? ['a', 'b'] : ['a']);
    const bounds = getShapeBounds({ ...a, width: 380 });
    const starts: number[] = [];
    const samples: number[] = [];
    const drag = new DragAlignment(ids);
    let guides = 0;
    for (let i = 0; i < 250; i++) {
      const x = i * 7;
      const y = i * 5;
      const start = performance.now();
      const moving = group ? translateBounds(bounds, x - a.x, y - a.y) : getShapeBounds({ ...a, x, y });
      const result = drag.snap(moving, shapes, 1);
      const duration = performance.now() - start;
      if (i >= 50) samples.push(duration);
      guides += result.guides.length;
    }
    // Time the first snap separately so building a new cache is visible.
    for (let i = 0; i < 60; i++) {
      const start = performance.now();
      const initial = new DragAlignment(ids);
      initial.snap(group ? bounds : getShapeBounds(a), shapes, 1);
      if (i >= 10) starts.push(performance.now() - start);
    }
    starts.sort((a, b) => a - b);
    samples.sort((a, b) => a - b);
    console.log(count, group ? 'group' : 'single', 'first median', starts[24].toFixed(3),
      'move median', samples[99].toFixed(3), 'move p95', samples[189].toFixed(3), 'ms, guides', guides);
  }
}
