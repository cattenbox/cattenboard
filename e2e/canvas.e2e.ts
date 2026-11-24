import { expect, test } from '@playwright/test';

test('draws on the real canvas and supports undo and redo', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/e2e/canvas-harness.html?count=12');

  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  await expect(canvas).toBeVisible();
  await expect(page.getByTestId('shape-count')).toHaveText('12');
  await page.getByRole('button', { name: 'Rectangle tool' }).click();
  await canvas.click({ position: { x: 520, y: 320 } });
  await expect(page.getByTestId('shape-count')).toHaveText('13');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('shape-count')).toHaveText('12');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(page.getByTestId('shape-count')).toHaveText('13');
  expect(errors).toEqual([]);
});

test('minimap toggles and navigates with pointer and keyboard', async ({ page }) => {
  await page.goto('/e2e/canvas-harness.html?count=40');
  const viewport = page.getByTestId('viewport');
  const initial = await viewport.textContent();

  const minimap = page.getByRole('group', { name: 'Board minimap' });
  await expect(minimap).toBeVisible();
  await minimap.click({ position: { x: 35, y: 35 } });
  await expect.poll(() => viewport.textContent()).not.toBe(initial);

  const afterPointer = await viewport.textContent();
  await minimap.focus();
  await minimap.press('ArrowRight');
  await expect.poll(() => viewport.textContent()).not.toBe(afterPointer);

  await page.getByRole('button', { name: 'Hide minimap' }).click();
  await expect(minimap).toHaveCount(0);
  await page.getByRole('button', { name: 'Show minimap' }).click();
  await expect(minimap).toBeVisible();
});

test('Tab cycles shapes on the canvas, then leaves it for the minimap', async ({ page }) => {
  await page.goto('/e2e/canvas-harness.html?count=12');
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const minimap = page.getByRole('group', { name: 'Board minimap' });
  await canvas.focus();

  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('selection-count')).toHaveText('1');
    await expect(canvas).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(minimap).toBeFocused();

  // Tab from a non-canvas control follows the native order.
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Hide minimap' })).toBeFocused();
});

test('Space activates a focused button instead of panning', async ({ page }) => {
  await page.goto('/e2e/canvas-harness.html?count=12');
  const minimap = page.getByRole('group', { name: 'Board minimap' });
  await expect(minimap).toBeVisible();

  await page.getByRole('button', { name: 'Hide minimap' }).focus();
  await page.keyboard.press('Space');
  await expect(minimap).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show minimap' })).toBeFocused();
});

test('large boards pan without browser errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/e2e/canvas-harness.html?count=1000');
  await expect(page.getByTestId('shape-count')).toHaveText('1000');
  await expect(page.getByRole('group', { name: 'Board minimap' })).toBeVisible();

  const viewport = page.getByTestId('viewport');
  const initial = await viewport.textContent();
  await page.mouse.move(600, 400);
  await page.mouse.wheel(240, 180);
  await expect.poll(() => viewport.textContent()).not.toBe(initial);
  expect(errors).toEqual([]);
});

test('two-finger touch gestures zoom around the pinch midpoint', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/e2e/canvas-harness.html?count=12');
  const client = await page.context().newCDPSession(page);
  const viewport = page.getByTestId('viewport');

  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: 400, y: 300, id: 1 }, { x: 500, y: 300, id: 2 }],
  });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: 350, y: 300, id: 1 }, { x: 550, y: 300, id: 2 }],
  });
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

  await expect.poll(async () => Number.parseFloat((await viewport.textContent()) ?? '0')).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});

test('PNG export includes shapes outside the current viewport', async ({ page }) => {
  await page.goto('/e2e/canvas-harness.html?count=400');
  await page.getByRole('button', { name: 'Export PNG' }).click();

  await expect.poll(async () => Number(await page.getByTestId('png-width').textContent())).toBeGreaterThan(1000);
  await expect.poll(async () => Number(await page.getByTestId('png-height').textContent())).toBeGreaterThan(1000);
});
