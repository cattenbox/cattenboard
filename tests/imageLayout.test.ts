import { describe, expect, test } from 'bun:test';
import {
  buildImageShapes,
  getImageDisplaySize,
  IMAGE_INSERT_GAP,
  IMAGE_INSERT_MAX_ROW_WIDTH,
  layoutImagesAtCenter,
} from '../src/features/board/imageLayout';

const image = (width: number, height: number, dataUrl = 'data:image/png;base64,AAAA') => ({ width, height, dataUrl, name: 'a.png' });

describe('getImageDisplaySize', () => {
  test('fits large images to 320px while preserving proportions', () => {
    expect(getImageDisplaySize({ width: 640, height: 320 })).toEqual({ width: 320, height: 160 });
    expect(getImageDisplaySize({ width: 320, height: 640 })).toEqual({ width: 160, height: 320 });
  });

  test('retains the previous 80px and 100% minimum scale behaviour', () => {
    expect(getImageDisplaySize({ width: 50, height: 50 })).toEqual({ width: 80, height: 80 });
    expect(getImageDisplaySize({ width: 800, height: 50 })).toEqual({ width: 320, height: 80 });
  });
});

describe('layoutImagesAtCenter', () => {
  test('centres a single image exactly at the point', () => {
    expect(layoutImagesAtCenter([image(640, 320)], { x: 100, y: 50 })).toEqual([{ x: -60, y: -30, width: 320, height: 160 }]);
  });

  test('arranges three images horizontally in file order without overlap', () => {
    const placed = layoutImagesAtCenter([image(160, 120), image(320, 180), image(80, 200)], { x: 0, y: 0 });
    expect(placed.map(({ x, y, width, height }) => ({ x, y, width, height }))).toEqual([
      { x: -312, y: -60, width: 160, height: 120 },
      { x: -120, y: -90, width: 320, height: 180 },
      { x: 232, y: -100, width: 80, height: 200 },
    ]);
    for (let index = 1; index < placed.length; index += 1) {
      expect(placed[index - 1].x + placed[index - 1].width + IMAGE_INSERT_GAP).toBe(placed[index].x);
    }
  });

  test('centres multi-row batches around the same point without row overlap', () => {
    const count = Math.ceil(IMAGE_INSERT_MAX_ROW_WIDTH / (320 + IMAGE_INSERT_GAP)) + 1;
    const placed = layoutImagesAtCenter(Array.from({ length: count }, () => image(640, 320)), { x: 100, y: 50 });
    expect(placed.length).toBe(count);
    const rows = [...new Set(placed.map((item) => item.y))];
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (let row = 1; row < rows.length; row += 1) {
      expect(rows[row] - rows[row - 1]).toBe(160 + IMAGE_INSERT_GAP);
    }
    const firstRowY = Math.min(...placed.map((item) => item.y));
    const lastRowBottom = Math.max(...placed.map((item) => item.y + item.height));
    expect((firstRowY + lastRowBottom) / 2).toBe(50);
  });

  test('returns no placements for no files', () => {
    expect(layoutImagesAtCenter([], { x: 0, y: 0 })).toEqual([]);
  });
});

describe('buildImageShapes', () => {
  test('builds one undoable batch of regular image shapes', () => {
    let id = 0;
    const createId = (prefix: string) => `${prefix}-${++id}`;
    const shapes = buildImageShapes([image(320, 200), image(120, 120)], { x: 500, y: 400 }, createId);
    expect(shapes.map((shape) => shape.id)).toEqual(['image-1', 'image-2']);
    expect(shapes.every((shape) => shape.type === 'image' && shape.opacity === 1 && shape.name === 'a.png')).toBe(true);
    expect(shapes.every((shape) => shape.fileId === undefined)).toBe(true);
  });
});
