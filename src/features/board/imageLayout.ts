import type { BoardShape, Point } from '@/types';

/** Unchanged single-image defaults; an inserted image still fits the viewport comfortably. */
export const IMAGE_MAX_DISPLAY_SIZE = 320;
export const IMAGE_MIN_DISPLAY_SIZE = 80;
export const IMAGE_INSERT_GAP = 32;
export const IMAGE_INSERT_MAX_ROW_WIDTH = 1200;

export type ImageNaturalSize = { width: number; height: number };
type LayoutItem = {
  id: string;
  width: number;
  height: number;
  name: string;
  src: string;
  fileId?: string;
};

/** Largest edge gets IMAGE_MAX_DISPLAY_SIZE; small images retain their size except for the existing 80px min. */
export function getImageDisplaySize(size: ImageNaturalSize): { width: number; height: number } {
  const ratio = Math.min(IMAGE_MAX_DISPLAY_SIZE / size.width, IMAGE_MAX_DISPLAY_SIZE / size.height, 1);
  return {
    width: Math.max(IMAGE_MIN_DISPLAY_SIZE, size.width * ratio),
    height: Math.max(IMAGE_MIN_DISPLAY_SIZE, size.height * ratio),
  };
}

export type InsertableImage = {
  dataUrl: string;
  width: number;
  height: number;
  name: string;
  fileId?: string;
};

export type ImageShape = Extract<BoardShape, { type: 'image' }>;

/**
 * Centres the whole batch on `center` and lays out left-to-right in rows.
 * Each row is centred separately, and its own dominant height avoids row
 * overlap if both portrait and landscape images were pasted together.
 * One 320px image stays exactly at the point, and a single wider/larger file
 * follows the old min-size/max-size calculation.
 */
export function layoutImagesAtCenter(items: InsertableImage[], center: Point): Array<{ x: number; y: number; width: number; height: number }> {
  const display = items.map((item) => getImageDisplaySize(item));
  const rows: Array<{ width: number; height: number; items: Array<{ x: number; y: number; width: number; height: number }> }> = [];
  let row: (typeof rows)[number] | undefined;

  display.forEach((size) => {
    if (row && row.width + IMAGE_INSERT_GAP + size.width > IMAGE_INSERT_MAX_ROW_WIDTH) row = undefined;
    if (!row) {
      row = { width: 0, height: 0, items: [] };
      rows.push(row);
    }
    const x = row.items.length > 0 ? row.width + IMAGE_INSERT_GAP : 0;
    row.width = x + size.width;
    row.height = Math.max(row.height, size.height);
    row.items.push({ x, y: 0, width: size.width, height: size.height });
  });

  const totalHeight = rows.reduce((sum, current) => sum + current.height, 0) + IMAGE_INSERT_GAP * Math.max(0, rows.length - 1);
  let y = center.y - totalHeight / 2;
  return rows.flatMap((current) => {
    const result = current.items.map((item) => ({
      x: center.x - current.width / 2 + item.x,
      y: y + (current.height - item.height) / 2,
      width: item.width,
      height: item.height,
    }));
    y += current.height + IMAGE_INSERT_GAP;
    return result;
  });
}

export function buildImageShapes(
  items: InsertableImage[],
  center: Point,
  createId: (prefix: string) => string,
): ImageShape[] {
  const layouts = layoutImagesAtCenter(items, center);
  return items.map((item, index) => ({
    id: createId('image'),
    type: 'image',
    ...layouts[index],
    src: item.dataUrl,
    name: item.name,
    opacity: 1,
    ...(item.fileId ? { fileId: item.fileId } : {}),
  }));
}
