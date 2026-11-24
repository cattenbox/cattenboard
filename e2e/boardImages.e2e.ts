import { expect, test } from '@playwright/test';
import type { BoardSnapshot } from '../src/types';
import { dropFiles, exportBoardJson, makePngBase64, openEditor, pasteFiles, readObjectCount } from './helpers/editor';

function placedImages(snapshot: BoardSnapshot) {
  return snapshot.shapes.filter((shape) => shape.type === 'image');
}

async function decodeDimensions(snapshotSource: string, page: Parameters<typeof makePngBase64>[0]) {
  return page.evaluate(async (src) => {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('Could not decode pasted source'));
      image.src = src;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  }, snapshotSource);
}

test('three pasted images insert in one row, one undo step, and all selected', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/board-files')) uploads.push(request.url());
  });
  await pasteFiles(page, [
    { name: 'one.png', mimeType: 'image/png', base64: await makePngBase64(page, 160, 120, '#ef4444') },
    { name: 'two.png', mimeType: 'image/png', base64: await makePngBase64(page, 200, 100, '#22c55e') },
    { name: 'three.png', mimeType: 'image/png', base64: await makePngBase64(page, 120, 160, '#3b82f6') },
  ]);
  await expect.poll(() => readObjectCount(page)).toBe(3);

  const snapshot = await exportBoardJson(page);
  const images = placedImages(snapshot);
  expect(images).toHaveLength(3);
  expect(images.every((shape) => shape.src.startsWith('data:image/'))).toBe(true);
  for (let index = 1; index < images.length; index += 1) {
    const left = images[index - 1];
    const right = images[index];
    expect(right.x).toBeGreaterThanOrEqual(left.x + left.width);
    expect(right.x).toBeLessThan(left.x + left.width + 33); // row, not wrapping
  }
  await expect(page.locator('main[role="region"] [aria-live="polite"]')).toContainText('3 shapes selected');

  // Cyclic IDs are unique even though three shapes share one committed batch.
  expect(new Set(images.map((shape) => shape.id)).size).toBe(3);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => readObjectCount(page)).toBe(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => readObjectCount(page)).toBe(3);
  expect(uploads).toEqual([]); // no-login mode stays completely local
  expect(errors).toEqual([]);
});

test('3000x2000 PNG compresses to WebP with its longest decoded side at most 2048', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  await pasteFiles(page, [{ name: 'large.png', mimeType: 'image/png', base64: await makePngBase64(page, 3000, 2000, '#2563eb') }]);
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  const source = placedImages(snapshot)[0].src;
  expect(source.startsWith('data:image/webp;base64,')).toBe(true);
  const dimensions = await decodeDimensions(source, page);
  expect(dimensions.width).toBe(2048);
  expect(dimensions.height).toBe(Math.round(2000 * (2048 / 3000)));
  expect(Math.max(dimensions.width, dimensions.height)).toBeLessThanOrEqual(2048);
  expect(errors).toEqual([]);
});

test('dropFiles inserts all dropped files around the same board-coordinate point', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  await dropFiles(page, { x: 420, y: 330 }, [
    { name: 'drop-one.png', mimeType: 'image/png', base64: await makePngBase64(page, 200, 120, '#f97316') },
    { name: 'drop-two.png', mimeType: 'image/png', base64: await makePngBase64(page, 240, 160, '#8b5cf6') },
  ]);
  await expect.poll(() => readObjectCount(page)).toBe(2);

  const snapshot = await exportBoardJson(page);
  const images = placedImages(snapshot);
  expect(images).toHaveLength(2);
  const imageCenter = {
    x: (Math.min(...images.map((shape) => shape.x)) + Math.max(...images.map((shape) => shape.x + shape.width))) / 2,
    y: (Math.min(...images.map((shape) => shape.y)) + Math.max(...images.map((shape) => shape.y + shape.height))) / 2,
  };
  const droppedAt = {
    x: (420 - snapshot.viewport.position.x) / snapshot.viewport.scale,
    y: (330 - snapshot.viewport.position.y) / snapshot.viewport.scale,
  };
  expect(imageCenter.x).toBeCloseTo(droppedAt.x, 5);
  expect(imageCenter.y).toBeCloseTo(droppedAt.y, 5);
  expect(images[1].x).toBeGreaterThanOrEqual(images[0].x + images[0].width);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => readObjectCount(page)).toBe(0);
  expect(errors).toEqual([]);
});

 test('more than ten pasted images keeps the first ten for one bounded batch', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const one = await makePngBase64(page, 40, 40, '#0ea5e9');
  await pasteFiles(page, Array.from({ length: 11 }, (_, index) => ({ name: `${index}.png`, mimeType: 'image/png', base64: one })));
  await expect.poll(() => readObjectCount(page)).toBe(10);
  const images = placedImages(await exportBoardJson(page));
  expect(images.map((shape) => shape.name)).toEqual(Array.from({ length: 10 }, (_, index) => `${index}.png`));
  await expect(page.getByText('Only the first 10 images were inserted in this batch.')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => readObjectCount(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('image preparation finishing during a drag waits and keeps the moved scene with one insertion undo', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const base64 = await makePngBase64(page, 100, 80, '#f97316');
  await dropFiles(page, { x: 420, y: 330 }, [{ name: 'existing.png', mimeType: 'image/png', base64 }]);
  await expect.poll(() => readObjectCount(page)).toBe(1);
  const before = await exportBoardJson(page);
  const initial = placedImages(before)[0];
  await page.evaluate(() => {
    const original = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (blob) {
      FileReader.prototype.readAsDataURL = original;
      (window as unknown as { releaseImageRead: () => void }).releaseImageRead = () => original.call(this, blob);
    };
  });
  await pasteFiles(page, [{ name: 'delayed.png', mimeType: 'image/png', base64 }]);
  await page.waitForFunction(() => 'releaseImageRead' in window);
  await page.mouse.move(420, 330);
  await page.mouse.down();
  await page.mouse.move(470, 350, { steps: 5 });
  await page.evaluate(() => (window as unknown as { releaseImageRead: () => void }).releaseImageRead());
  await page.waitForTimeout(150); // allow decoding to complete while the pointer remains down
  expect(await readObjectCount(page)).toBe(1);
  await page.mouse.move(500, 370, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => readObjectCount(page)).toBe(2);
  const final = placedImages(await exportBoardJson(page));
  const existing = final.find((image) => image.name === 'existing.png')!;
  expect(existing.x).toBeCloseTo(initial.x + 80 / before.viewport.scale, 4);
  expect(existing.y).toBeCloseTo(initial.y + 40 / before.viewport.scale, 4);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => readObjectCount(page)).toBe(1);
  const afterUndo = placedImages(await exportBoardJson(page));
  expect(afterUndo[0].id).toBe(existing.id);
  expect(afterUndo[0].x).toBe(existing.x);
  expect(afterUndo[0].y).toBe(existing.y);
  expect(errors).toEqual([]);
});
