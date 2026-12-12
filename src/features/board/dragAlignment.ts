import type { BoardShape } from '@/types';
import { computeAlignmentSnap, type AlignmentSnap, type Bounds } from './alignmentSnap';
import { getShapeBounds, hasBounds } from './canvasGeometry';
import type { BoundedShape } from './types';

const SNAP_DISTANCE_PX = 6;

type Target = { shape: BoundedShape; bounds: Bounds };

// Yjs can decode fresh objects for the entire board after a single edit.
// Article titles also affect height through getRenderedBounds.
function sameGeometry(a: BoundedShape, b: BoundedShape) {
  return a === b || (
    a.type === b.type && a.x === b.x && a.y === b.y &&
    a.width === b.width && a.height === b.height && a.rotation === b.rotation &&
    (a.type !== 'article' || (b.type === 'article' && a.title === b.title))
  );
}

/** One gesture. Local previews leave the immutable canonical snapshot unchanged. */
export class DragAlignment {
  private snapshot?: readonly BoardShape[];
  private byId = new Map<string, Target>();
  private targets: Bounds[] = [];

  constructor(private readonly movingIds: ReadonlySet<string>) {}

  snap(
    moving: Bounds,
    shapes: readonly BoardShape[],
    scale: number,
    modifiers?: { ctrlKey?: boolean; metaKey?: boolean },
  ): AlignmentSnap {
    if (modifiers?.ctrlKey || modifiers?.metaKey) return { dx: 0, dy: 0, guides: [] };
    if (this.snapshot !== shapes) this.refresh(shapes);
    return computeAlignmentSnap(moving, this.targets, SNAP_DISTANCE_PX / scale);
  }

  private refresh(shapes: readonly BoardShape[]) {
    // Rebuild in board order to preserve tie-breaking and drop deleted targets.
    const byId = new Map<string, Target>();
    const targets: Bounds[] = [];
    for (const shape of shapes) {
      if (this.movingIds.has(shape.id) || !hasBounds(shape)) continue;
      const previous = this.byId.get(shape.id);
      const target = previous && sameGeometry(previous.shape, shape)
        ? previous
        : { shape, bounds: getShapeBounds(shape) };
      byId.set(shape.id, target);
      targets.push(target.bounds);
    }
    this.snapshot = shapes;
    this.byId = byId;
    this.targets = targets;
  }
}
