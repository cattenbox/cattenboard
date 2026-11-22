export type MinimapPoint = { x: number; y: number };

export type MinimapRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type MinimapItem = MinimapRect & {
  id: string;
  color: string;
  kind?: 'line' | 'box';
};

export type MinimapLayout = {
  bounds: MinimapRect;
  scale: number;
  /** The SVG viewBox coordinate corresponding to world coordinate (0, 0). */
  offset: MinimapPoint;
  width: number;
  height: number;
};

export type MinimapLayoutOptions = {
  width?: number;
  height?: number;
  padding?: number;
};

function normalizeRect(rect: MinimapRect): MinimapRect {
  const oppositeX = rect.x + rect.width;
  const oppositeY = rect.y + rect.height;
  const x = Math.min(rect.x, oppositeX);
  const y = Math.min(rect.y, oppositeY);
  return { x, y, width: Math.abs(rect.width), height: Math.abs(rect.height) };
}

/** Fits world content into an SVG viewBox without changing its aspect ratio. */
export function createMinimapLayout(
  items: readonly MinimapRect[],
  viewport: MinimapRect,
  options: MinimapLayoutOptions = {},
): MinimapLayout {
  const width = options.width ?? 180;
  const height = options.height ?? 120;
  const padding = options.padding ?? 8;
  const rectangles = [viewport, ...items].map(normalizeRect);
  const minX = Math.min(...rectangles.map((rect) => rect.x));
  const minY = Math.min(...rectangles.map((rect) => rect.y));
  const maxX = Math.max(...rectangles.map((rect) => rect.x + rect.width));
  const maxY = Math.max(...rectangles.map((rect) => rect.y + rect.height));
  const bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  const availableWidth = width - padding * 2;
  const availableHeight = height - padding * 2;
  const scales: number[] = [];

  if (bounds.width > 0) scales.push(availableWidth / bounds.width);
  if (bounds.height > 0) scales.push(availableHeight / bounds.height);
  const fittedScale = scales.length > 0 ? Math.min(...scales) : 1;
  const scale = Number.isFinite(fittedScale) && fittedScale > 0 ? fittedScale : 1;
  const offset = {
    x: padding + (availableWidth - bounds.width * scale) / 2 - bounds.x * scale,
    y: padding + (availableHeight - bounds.height * scale) / 2 - bounds.y * scale,
  };

  return { bounds, scale, offset, width, height };
}

export function worldToMinimap(point: MinimapPoint, layout: MinimapLayout): MinimapPoint {
  return {
    x: point.x * layout.scale + layout.offset.x,
    y: point.y * layout.scale + layout.offset.y,
  };
}

/** Inverse of worldToMinimap. Deliberately unclamped for infinite-board navigation. */
export function minimapToWorld(point: MinimapPoint, layout: MinimapLayout): MinimapPoint {
  return {
    x: (point.x - layout.offset.x) / layout.scale,
    y: (point.y - layout.offset.y) / layout.scale,
  };
}
