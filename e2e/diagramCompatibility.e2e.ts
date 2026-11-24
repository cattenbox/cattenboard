import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { BoardShape, BoardSnapshot, ConnectorRouting } from '../src/types';
import { exportBoardJson, openEditor, readObjectCount } from './helpers/editor';

function snapshot(shapes: BoardShape[]): BoardSnapshot {
  return { version: 1, boardId: 'compatibility-fixture', savedAt: '2026-11-24T00:00:00.000Z', language: 'en', name: 'Compatibility fixture', shapes, viewport: { scale: 1, position: { x: 0, y: 0 } } };
}
async function importSnapshot(page: Page, board: BoardSnapshot) {
  await page.locator('input[type="file"][accept*=".whiteboard.json"]').setInputFiles({
    name: 'compatibility.whiteboard.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(board)),
  });
  await expect.poll(() => readObjectCount(page)).toBe(board.shapes.length);
  await expect.poll(async () => (await exportBoardJson(page)).shapes).toEqual(board.shapes);
}
async function pngDimensions(page: Page) {
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Image (PNG)', exact: true }).click();
  const file = await downloaded;
  const path = await file.path();
  if (!path) throw new Error(`PNG export failed: ${await file.failure()}`);
  const png = await readFile(path);
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  await expect(page.getByRole('menu')).toHaveCount(0);
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

for (const routing of ['straight', 'curve', 'elbow'] as ConnectorRouting[]) {
  test(`${routing} PNG export includes a long wrapped label and keeps v1 JSON compatibility`, async ({ page }) => {
    const { errors } = await openEditor(page, { empty: true });
    const line: BoardShape = { id: 'legacy-line', type: 'connector', points: [300, 350, 500, 350], stroke: '#123456', strokeWidth: 2, arrowHead: 'end', routing };
    await importSnapshot(page, snapshot([line]));
    const oldPng = await pngDimensions(page);
    const labelled = { ...line, label: '长标签 Long label\n'.repeat(8).trim(), fontSize: 20, textColor: '#ff0000' };
    await importSnapshot(page, snapshot([labelled]));
    const labelledPng = await pngDimensions(page);
    expect(labelledPng.height).toBeGreaterThan(oldPng.height + 150);
    expect(labelledPng.width).toBeGreaterThanOrEqual(oldPng.width);
    expect((await exportBoardJson(page)).version).toBe(1);
    expect(errors).toEqual([]);
  });
}

test('public shared diagrams render new connectors and ignore editing commands', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const board = snapshot([
    { id: 'a', type: 'rectangle', x: 100, y: 200, width: 160, height: 100, fill: '#eef', stroke: '#123', strokeWidth: 2, opacity: 1 },
    { id: 'b', type: 'ellipse', x: 500, y: 200, width: 160, height: 100, fill: '#efe', stroke: '#123', strokeWidth: 2, opacity: 1 },
    { id: 'line', type: 'connector', points: [260, 250, 500, 250], stroke: '#123', strokeWidth: 2, routing: 'elbow', arrowHead: 'end', startBindingId: 'a', endBindingId: 'b', startAnchor: { x: 1, y: 0.3 }, endBindingPoint: 'left', label: 'Shared 共享标签', fontSize: 20 },
  ]);
  await page.route('http://api.e2e.invalid/public-boards/compatibility-share', (route) => route.fulfill({ json: { board: { name: board.name, snapshot: board, shareIncludesArticles: false, updatedAt: '2026-11-24T00:00:00.000Z' } } }));
  await page.goto('/public/boards/compatibility-share');
  await expect(page.getByText('Compatibility fixture', { exact: true })).toBeVisible();
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  await expect(canvas).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const rendered = () => canvas.locator('canvas').evaluateAll((nodes) => nodes.map((node) => (node as HTMLCanvasElement).toDataURL()));
  const before = await rendered();
  expect(before.length).toBeGreaterThan(0);
  await canvas.dblclick({ position: { x: 640, y: 360 } });
  await canvas.focus();
  await page.keyboard.press('Delete');
  await page.keyboard.press('ControlOrMeta+ArrowRight');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('textarea')).toHaveCount(0);
  expect(await rendered()).toEqual(before);
  expect(errors).toEqual([]);
});

test('double-clicking a curve control point only straightens the curve', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const line: BoardShape = { id: 'curved', type: 'connector', points: [300, 350, 400, 250, 500, 350], stroke: '#123456', strokeWidth: 2, arrowHead: 'end', routing: 'curve', label: 'Keep label' };
  await importSnapshot(page, snapshot([line]));
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  await canvas.click({ position: { x: 400, y: 300 } });
  await canvas.dblclick({ position: { x: 400, y: 250 } });
  await expect(canvas.locator('textarea')).toHaveCount(0);
  expect((await exportBoardJson(page)).shapes[0]).toMatchObject({ routing: 'straight', points: [300, 350, 500, 350], label: 'Keep label' });
  await page.keyboard.press('ControlOrMeta+z');
  expect((await exportBoardJson(page)).shapes[0]).toEqual(line);
  expect(errors).toEqual([]);
});
