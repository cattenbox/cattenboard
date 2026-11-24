import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { BoardSnapshot, Point } from '../src/types';
import { exportBoardJson, openEditor, readObjectCount } from './helpers/editor';

function rectangles(snapshot: BoardSnapshot) {
  return snapshot.shapes.filter((shape): shape is Extract<BoardSnapshot['shapes'][number], { type: 'rectangle' | 'ellipse' | 'diamond' }> & { type: 'rectangle' } => shape.type === 'rectangle');
}

function connectors(snapshot: BoardShapeList) {
  return snapshot.shapes.filter((shape): shape is Extract<BoardSnapshot['shapes'][number], { type: 'connector' }> => shape.type === 'connector');
}

type BoardShapeList = { shapes: BoardSnapshot['shapes'] };

async function boardPointToCanvas(page: Page, snapshot: BoardSnapshot, point: Point) {
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Canvas has no bounding box');
  return {
    x: point.x * snapshot.viewport.scale + snapshot.viewport.position.x - bounds.x,
    y: point.y * snapshot.viewport.scale + snapshot.viewport.position.y - bounds.y,
  };
}

test('connector labels, elbow routing, exact anchors and linked nodes survive JSON export', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('whiteboard-language', 'en'));
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  await expect(canvas).toBeVisible();
  await page.getByRole('button', { name: '100%', exact: true }).click();

  const rectangleTool = page.getByRole('button', { name: 'Rectangle', exact: true });
  await rectangleTool.click();
  await canvas.click({ position: { x: 280, y: 300 } });
  await rectangleTool.click();
  await canvas.click({ position: { x: 600, y: 300 } });
  await expect.poll(() => readObjectCount(page)).toBe(2);

  await page.getByRole('button', { name: 'Connector', exact: true }).click();
  // CDP mouse positions are viewport-relative; the editor canvas is full-screen at 0,0.
  await page.mouse.move(280, 300);
  await page.mouse.down();
  await page.mouse.move(600, 300, { steps: 16 });
  await page.mouse.up();
  await expect.poll(() => readObjectCount(page)).toBe(3);

  let snapshot = await exportBoardJson(page);
  let boxes = rectangles(snapshot);
  let lines = connectors(snapshot);
  expect(boxes).toHaveLength(2);
  expect(lines).toHaveLength(1);
  const firstBox = boxes.find((box) => box.id === lines[0].startBindingId)!;
  const secondBox = boxes.find((box) => box.id === lines[0].endBindingId)!;
  expect(firstBox).toBeDefined();
  expect(secondBox).toBeDefined();

  const lineMidpoint = await boardPointToCanvas(page, snapshot, {
    x: (firstBox.x + firstBox.width + secondBox.x) / 2,
    y: firstBox.y + firstBox.height / 2,
  });
  await canvas.dblclick({ position: lineMidpoint });
  const labelEditor = canvas.locator('textarea');
  await expect(labelEditor).toBeVisible();
  await expect(labelEditor).toBeFocused();
  await labelEditor.fill('Approved');
  await labelEditor.press('ControlOrMeta+Enter');
  await expect(labelEditor).toHaveCount(0);

  snapshot = await exportBoardJson(page);
  expect(connectors(snapshot)[0].label).toBe('Approved');

  await page.getByRole('button', { name: 'Elbow', exact: true }).click();
  snapshot = await exportBoardJson(page);
  expect(connectors(snapshot)[0].routing).toBe('elbow');

  // Drag the end away from the target's left midpoint to 25% along its top edge.
  const endHandle = await boardPointToCanvas(page, snapshot, {
    x: secondBox.x,
    y: secondBox.y + secondBox.height / 2,
  });
  const offMidpoint = await boardPointToCanvas(page, snapshot, {
    x: secondBox.x + secondBox.width * 0.25,
    y: secondBox.y,
  });
  await page.mouse.move(endHandle.x, endHandle.y);
  await page.mouse.down();
  await page.mouse.move(offMidpoint.x, offMidpoint.y, { steps: 12 });
  await page.mouse.up();

  snapshot = await exportBoardJson(page);
  expect(connectors(snapshot)[0].endBindingId).toBe(secondBox.id);
  expect(connectors(snapshot)[0].endAnchor).toBeDefined();
  expect(connectors(snapshot)[0].endAnchor!.x).toBeCloseTo(0.25, 1);
  expect(connectors(snapshot)[0].endAnchor!.y).toBeCloseTo(0, 1);

  const secondCenter = await boardPointToCanvas(page, snapshot, {
    x: secondBox.x + secondBox.width / 2,
    y: secondBox.y + secondBox.height / 2,
  });
  await canvas.click({ position: secondCenter });
  await page.keyboard.press('ControlOrMeta+ArrowRight');
  await expect.poll(() => readObjectCount(page)).toBe(5);

  snapshot = await exportBoardJson(page);
  boxes = rectangles(snapshot);
  lines = connectors(snapshot);
  expect(boxes).toHaveLength(3);
  expect(lines).toHaveLength(2);
  const linked = lines.find((line) => line.startBindingId === secondBox.id && line.endBindingId !== firstBox.id)!;
  expect(linked).toBeDefined();
  const linkedNode = boxes.find((box) => box.id === linked!.endBindingId)!;
  expect(linkedNode).toBeDefined();
  expect(linkedNode).not.toBe(secondBox);
  expect(linkedNode.width).toBe(secondBox.width);
  expect(linkedNode.height).toBe(secondBox.height);
  expect(linkedNode.fill).toBe(secondBox.fill);
  expect('text' in linkedNode && linkedNode.text).toBeFalsy();
  expect(linked!.startBindingPoint).toBe('right');
  expect(linked!.endBindingPoint).toBe('left');
  expect(linkedNode.x).toBeGreaterThanOrEqual(secondBox.x + secondBox.width + 99);

  // One undo removes both the generated node and its connector.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => readObjectCount(page)).toBe(3);
  expect(errors).toEqual([]);
});

test('wrapped label hit area supports selection, editing, dragging and one-entry undo', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const panel = page.getByRole('complementary', { name: 'Style' });
  await page.getByRole('button', { name: '100%', exact: true }).click();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await page.mouse.move(300, 450); await page.mouse.down();
  await page.mouse.move(700, 450, { steps: 12 }); await page.mouse.up();
  await expect.poll(() => readObjectCount(page)).toBe(2);
  await canvas.dblclick({ position: { x: 500, y: 450 } });
  const editor = canvas.locator('textarea');
  await expect(editor).toBeVisible();
  const label = 'Approved 审批通过\nLine two 第二行\nLine three 第三行\nLine four 第四行';
  await editor.fill(label); await editor.press('ControlOrMeta+Enter');
  await expect(editor).toHaveCount(0);
  const original = connectors(await exportBoardJson(page))[0];
  expect(original.label).toBe(label);
  // This point is inside the label background and well away from the line/hit stroke.
  const labelHit = { x: 500, y: 485 };
  await canvas.click({ position: { x: 300, y: 250 } });
  await canvas.click({ position: labelHit, modifiers: ['Shift'] });
  await expect(panel.getByText('2 selected', { exact: true }).first()).toBeVisible();
  await canvas.click({ position: labelHit, modifiers: ['Shift'] });
  await expect(panel.getByText('2 selected', { exact: true })).toHaveCount(0);
  await canvas.click({ position: labelHit, button: 'right' });
  await expect(editor).toHaveCount(0);
  await page.keyboard.press('Escape');
  await canvas.dblclick({ position: labelHit });
  await expect(editor).toBeFocused();
  await editor.fill('Cancelled edit'); await editor.press('Escape');
  expect(connectors(await exportBoardJson(page))[0].label).toBe(label);
  await page.mouse.move(labelHit.x, labelHit.y); await page.mouse.down();
  await page.mouse.move(labelHit.x + 40, labelHit.y + 25, { steps: 12 }); await page.mouse.up();
  const dragged = connectors(await exportBoardJson(page))[0];
  expect(dragged.points).toEqual(original.points.map((value, index) => value + (index % 2 ? 25 : 40)));
  expect(dragged.label).toBe(label);
  await page.keyboard.press('ControlOrMeta+z');
  expect(connectors(await exportBoardJson(page))[0].points).toEqual(original.points);
  // Unsupported connector selection owns Cmd+Arrow without nudging or creating.
  await canvas.click({ position: labelHit });
  await page.keyboard.press('ControlOrMeta+ArrowRight');
  const unchanged = await exportBoardJson(page);
  expect(unchanged.shapes).toHaveLength(2);
  expect(connectors(unchanged)[0].points).toEqual(original.points);
  await canvas.dblclick({ position: labelHit });
  await expect(editor).toBeVisible();
  await editor.fill(''); await editor.press('ControlOrMeta+Enter');
  expect(connectors(await exportBoardJson(page))[0].label).toBeUndefined();
  await page.keyboard.press('ControlOrMeta+z');
  expect(connectors(await exportBoardJson(page))[0].label).toBe(label);
  expect(errors).toEqual([]);
});

test('linked-node shortcut respects multiple selections, legacy nudges and input ownership', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  await page.getByRole('button', { name: '100%', exact: true }).click();
  for (const x of [300, 620]) {
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await canvas.click({ position: { x, y: 300 } });
  }
  await canvas.click({ position: { x: 300, y: 300 }, modifiers: ['Shift'] });
  const original = await exportBoardJson(page);
  await page.keyboard.press('ControlOrMeta+ArrowRight');
  expect((await exportBoardJson(page)).shapes).toEqual(original.shapes);
  await canvas.click({ position: { x: 300, y: 300 } });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight');
  const moved = await exportBoardJson(page);
  expect(rectangles(moved)[0].x).toBe(rectangles(original)[0].x + 21);
  expect(moved.shapes).toHaveLength(2);
  const slider = page.getByRole('slider', { name: 'Stroke width' });
  await slider.focus(); await slider.press('ControlOrMeta+ArrowRight');
  expect((await exportBoardJson(page)).shapes).toHaveLength(2);
  await canvas.dblclick({ position: { x: 321, y: 300 } });
  const editor = canvas.locator('textarea');
  await expect(editor).toBeVisible();
  await editor.fill('Text owns arrow keys'); await editor.press('ControlOrMeta+ArrowRight');
  await expect(editor).toBeFocused();
  await editor.press('Escape');
  expect((await exportBoardJson(page)).shapes).toHaveLength(2);
  expect(errors).toEqual([]);
});
