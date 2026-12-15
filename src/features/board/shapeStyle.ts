import type { BoardShape, BoardStyle } from '@/types';

type StyleKey = keyof BoardStyle;
type StyleValue = BoardStyle[StyleKey];

const BOX_TYPES: ReadonlySet<BoardShape['type']> = new Set(['rectangle', 'ellipse', 'diamond']);
const TEXT_TYPES: ReadonlySet<BoardShape['type']> = new Set(['rectangle', 'ellipse', 'diamond', 'sticky', 'text']);

/**
 * Which shape field a style setting lives in for a given shape type, or
 * undefined when the setting does not apply to that type.
 */
function fieldFor(type: BoardShape['type'], key: StyleKey): string | undefined {
  const box = BOX_TYPES.has(type);
  switch (key) {
    case 'fill':
      return box || type === 'sticky' || type === 'frame' ? 'fill' : undefined;
    case 'stroke':
      // A text shape keeps its base colour in `fill`.
      if (type === 'text') return 'fill';
      return box || type === 'pen' || type === 'connector' || type === 'frame' ? 'stroke' : undefined;
    case 'strokeWidth':
      return box || type === 'pen' || type === 'connector' ? 'strokeWidth' : undefined;
    case 'opacity':
      return type === 'resource' || type === 'article' || type === 'bookmark' || type === 'boardRef' || type === 'pdfPage' ? undefined : 'opacity';
    case 'textColor':
    case 'fontFamily':
    case 'fontSize':
      return TEXT_TYPES.has(type) || type === 'connector' ? key : undefined;
    case 'textAlign':
    case 'verticalAlign':
      return TEXT_TYPES.has(type) ? key : undefined;
    case 'connectorRouting':
      return type === 'connector' ? 'routing' : undefined;
    case 'lineStyle':
      if (type === 'connector') return 'lineStyle';
      return box ? 'strokeStyle' : undefined;
    case 'connectorArrowHead':
      return type === 'connector' ? 'arrowHead' : undefined;
    case 'sharpCorners':
      return type === 'rectangle' ? 'sharpCorners' : undefined;
    default:
      return undefined;
  }
}

/** The shape's own value for a style setting; undefined when it does not apply or is unset. */
export function readShapeStyle(shape: BoardShape, key: StyleKey): StyleValue | undefined {
  const field = fieldFor(shape.type, key);
  return field ? ((shape as unknown as Record<string, StyleValue | undefined>)[field]) : undefined;
}

/**
 * Applies only the settings in `patch` to the shapes in `ids`, each where it
 * applies. Settings not in the patch are left exactly as each shape has them.
 */
export function applyStylePatch(shapes: BoardShape[], ids: ReadonlySet<string>, patch: Partial<BoardStyle>): BoardShape[] {
  const entries = Object.entries(patch) as Array<[StyleKey, StyleValue]>;
  if (entries.length === 0 || ids.size === 0) return shapes;

  return shapes.map((shape) => {
    if (!ids.has(shape.id)) return shape;
    let next: Record<string, unknown> | undefined;
    for (const [key, value] of entries) {
      const field = fieldFor(shape.type, key);
      if (!field || (shape as unknown as Record<string, unknown>)[field] === value) continue;
      next ??= { ...shape };
      next[field] = value;
      // A straight connector has no control point to keep.
      if (key === 'connectorRouting' && value !== 'curve' && shape.type === 'connector' && shape.points.length > 4) {
        next.points = [...shape.points.slice(0, 2), ...shape.points.slice(-2)];
      }
    }
    return next ? (next as unknown as BoardShape) : shape;
  });
}

/**
 * The style to show for a selection: for each setting the selected shapes'
 * shared value, falling back to `defaults` when no selected shape has one.
 * `mixed` lists the settings on which the selection disagrees (the first
 * shape's value is shown for those).
 */
export function selectionStyle(selected: BoardShape[], defaults: BoardStyle): { style: BoardStyle; mixed: Set<StyleKey> } {
  const style: Record<string, StyleValue> = { ...defaults };
  const mixed = new Set<StyleKey>();

  for (const key of Object.keys(defaults) as StyleKey[]) {
    let found = false;
    for (const shape of selected) {
      const value = readShapeStyle(shape, key);
      if (value === undefined) continue;
      if (!found) {
        style[key] = value;
        found = true;
      } else if (style[key] !== value) {
        mixed.add(key);
      }
    }
  }

  return { style: style as unknown as BoardStyle, mixed };
}
