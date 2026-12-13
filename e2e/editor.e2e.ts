import { expect, test } from '@playwright/test';
import { dropFiles, exportBoardJson, makePngBase64, openEditor, pasteFiles, readObjectCount } from './helpers/editor';

test('opens the real editor without Clerk and without page errors', async ({ page }) => {
  const boardId = 'e2e-open-without-clerk';
  const { errors } = await openEditor(page, { boardId });

  await expect(page.getByRole('region', { name: 'Whiteboard canvas' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Drawing tools' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Style' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  // ClerkSaveControls / ClerkUserMenu are not rendered in no-login mode.
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
  expect(await readObjectCount(page)).toBeGreaterThan(0);

  const snapshot = await exportBoardJson(page);
  // openBoardById adopts the id from the route in no-login mode.
  expect(snapshot.boardId).toBe(boardId);
  expect(snapshot.shapes.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('board search selects the matched sticky and keeps it editable with the keyboard', async ({ page }) => {
  const { errors } = await openEditor(page);
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const before = await exportBoardJson(page);
  const sticky = before.shapes.find(shape => shape.id === 'sticky-1');
  if (sticky?.type !== 'sticky') throw new Error('Expected the kickoff sticky on the seed board');

  await canvas.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await palette.getByRole('textbox').fill('owners kickoff');
  await expect(palette.getByRole('button', { name: /Kickoff/ })).toBeVisible();
  await palette.getByRole('textbox').press('Enter');
  await expect(palette).toHaveCount(0);

  await canvas.press('ArrowRight');
  const after = await exportBoardJson(page);
  expect(after.shapes.find(shape => shape.id === sticky.id)).toMatchObject({ x: sticky.x + 1, y: sticky.y });
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  expect((await exportBoardJson(page)).shapes).toEqual(before.shapes);
  expect(errors).toEqual([]);
});

test('a cold landing page can open a template with its paired article', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Open workspace', exact: true }).press('Control+k');
  await page.getByRole('dialog', { name: 'Command palette' })
    .getByRole('button', { name: 'Templates', exact: true }).click();
  await page.getByRole('dialog', { name: 'Start from a template' })
    .getByRole('button', { name: 'Use template' }).first().click();

  await expect(page).toHaveURL(/\/boards\/[^/]+$/);
  await expect(page.getByRole('region', { name: 'Whiteboard canvas' })).toBeVisible();
  const split = page.getByRole('complementary', { name: 'Article split view' });
  await expect(split).toBeVisible();
  const body = split.locator('.ProseMirror');
  await expect(body).toContainText(/\S/);
  const content = await body.innerText();
  await expect.poll(() => readObjectCount(page)).toBeGreaterThan(0);
  const title = split.getByRole('textbox', { name: 'Article title' });
  await title.fill('Local draft before closing');
  await split.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(split).toHaveCount(0);
  await page.getByRole('button', { name: 'Article split view', exact: true }).click();
  await expect(title).toHaveValue('Local draft before closing');
  await expect(body).toHaveText(content, { useInnerText: true });
});

test('switching boards isolates edits, undo history and the article split view', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const originalUrl = page.url();
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const split = page.getByRole('complementary', { name: 'Article split view' });
  const toggleSplit = page.getByRole('button', { name: 'Article split view', exact: true });

  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);
  await toggleSplit.click();
  await expect(split).toBeVisible();

  await page.keyboard.press('Control+k');
  await page.getByRole('dialog', { name: 'Command palette' })
    .getByRole('button', { name: 'New', exact: true }).click();
  await expect(page).not.toHaveURL(originalUrl);
  await expect.poll(() => readObjectCount(page)).toBe(0);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await expect(split).toHaveCount(0);

  await page.goBack();
  await expect(page).toHaveURL(originalUrl);
  await expect.poll(() => readObjectCount(page)).toBe(1);
  await expect(split).toHaveCount(0);
  await toggleSplit.click();
  await expect(split).toBeVisible();
  expect(errors).toEqual([]);
});

test('a late save does not change the next board or stop its autosave', async ({ page }) => {
  const apiEndpoint = 'http://api.e2e.invalid';
  await page.addInitScript((endpoint) => {
    Object.assign(window, {
      __WHITEBOARD_E2E_AUTH__: {
        authEnabled: true, isSignedIn: true, userId: 'test-user', apiEndpoint: endpoint, token: 'test',
      },
    });
  }, apiEndpoint);
  let releaseFirst!: () => void;
  const pending = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const saves: Array<{ boardId: string; baseRevision: number; count: number }> = [];
  await page.route(apiEndpoint + '/**', async (route) => {
    const request = route.request();
    if (request.method() !== 'PUT' || !new URL(request.url()).pathname.startsWith('/boards/')) {
      return route.fulfill({ json: { jobs: [], drafts: [], articles: [], agents: [], items: [] } });
    }
    const { snapshot, baseRevision } = request.postDataJSON();
    saves.push({ boardId: snapshot.boardId, baseRevision, count: snapshot.shapes.length });
    if (snapshot.boardId === 'pending') await pending;
    await route.fulfill({ json: { revision: baseRevision + 1 } });
  });

  await page.goto('/boards/pending');
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const rectangle = page.getByRole('button', { name: 'Rectangle', exact: true });
  await rectangle.click();
  await canvas.click({ position: { x: 300, y: 250 } });
  try {
    await expect.poll(() => saves[0]?.boardId).toBe('pending');
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog', { name: 'Command palette' })
      .getByRole('button', { name: 'New', exact: true }).click();
    await expect(page).not.toHaveURL(/\/boards\/pending$/);
    await expect(page.getByText('Autosaved', { exact: true })).toBeVisible();
    const nextId = new URL(page.url()).pathname.split('/').pop();
    expect(saves[1]).toEqual({ boardId: nextId, baseRevision: 0, count: 0 });

    const firstResponse = page.waitForResponse((response) =>
      response.url().endsWith('/boards/pending') && response.request().method() === 'PUT');
    releaseFirst();
    await firstResponse;
    await rectangle.click();
    await canvas.click({ position: { x: 300, y: 250 } });
    await expect.poll(() => saves[2]).toEqual({ boardId: nextId, baseRevision: 1, count: 1 });
    await expect.poll(() => readObjectCount(page)).toBe(1);
  } finally {
    releaseFirst();
  }
});

test('rectangle tool adds a shape that appears in the exported board', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  const rectangle = snapshot.shapes[0];
  if (rectangle.type !== 'rectangle') throw new Error(`expected a rectangle, got ${rectangle.type}`);
  expect(rectangle.width).toBe(220);
  expect(rectangle.height).toBe(132);
  expect(rectangle.fill).toBe('#e0f2fe');
  expect(errors).toEqual([]);
});

test('style panel edits one fill and the stroke width of a multi-selection', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });
  const panel = page.getByRole('complementary', { name: 'Style' });

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  // The new rectangle is selected after drawing; the swatch patches its fill.
  await panel.getByRole('button', { name: 'Fill #dcfce7', exact: true }).click();
  let snapshot = await exportBoardJson(page);
  const filled = snapshot.shapes[0];
  if (filled.type !== 'rectangle') throw new Error(`expected a rectangle, got ${filled.type}`);
  expect(filled.fill).toBe('#dcfce7');

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 620, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(2);
  // Shift-click adds the first rectangle to the selection.
  await canvas.click({ position: { x: 300, y: 250 }, modifiers: ['Shift'] });
  await expect.poll(() => panel.getByText('2 selected', { exact: true }).count()).toBeGreaterThan(0);

  // Keyboard drives a real native input/change event on the range input;
  // End jumps to max="16". The canvas shortcut handler ignores End on sliders.
  const strokeWidth = panel.getByRole('slider', { name: 'Stroke width' });
  await strokeWidth.focus();
  await strokeWidth.press('End');
  await expect(strokeWidth).toHaveValue('16');
  await expect.poll(() => panel.getByText('2 selected', { exact: true }).count()).toBeGreaterThan(0);

  snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(2);
  for (const shape of snapshot.shapes) {
    if (shape.type !== 'rectangle') throw new Error('expected rectangles only');
    expect(shape.strokeWidth).toBe(16);
  }
  expect(errors).toEqual([]);
});

test('context menu locks a shape and groups a multi-selection', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });
  const panel = page.getByRole('complementary', { name: 'Style' });

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  // Right-clicking the selected rectangle keeps it selected and opens the menu.
  await canvas.click({ button: 'right', position: { x: 300, y: 250 } });
  await page.getByRole('menuitem', { name: /^Lock/ }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  let snapshot = await exportBoardJson(page);
  expect(snapshot.shapes[0].locked).toBe(true);

  // Start over with two fresh rectangles for the grouping half.
  await panel.getByRole('button', { name: 'Clear board', exact: true }).click();
  await expect.poll(() => readObjectCount(page)).toBe(0);
  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);
  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 620, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(2);
  await canvas.click({ position: { x: 300, y: 250 }, modifiers: ['Shift'] });
  await expect.poll(() => panel.getByText('2 selected', { exact: true }).count()).toBeGreaterThan(0);

  await canvas.click({ button: 'right', position: { x: 620, y: 250 } });
  await page.getByRole('menuitem', { name: /^Group/ }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);

  snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(2);
  const [first, second] = snapshot.shapes;
  expect(first.groupId).toBeDefined();
  expect(second.groupId).toBe(first.groupId);
  expect(errors).toEqual([]);
});

test('topbar zoom buttons and undo/redo drive the real editor state', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });
  const status = page.getByRole('group', { name: 'Board status' });
  const readZoom = async () => {
    const text = await status.innerText();
    const match = text.match(/(\d+)%/);
    if (!match) throw new Error(`No zoom percentage in the status bar: ${JSON.stringify(text)}`);
    return Number(match[1]);
  };

  expect(await readZoom()).toBe(100);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(readZoom).toBeGreaterThan(100);
  const zoomedIn = await readZoom();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect.poll(readZoom).toBeLessThan(zoomedIn);

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => readObjectCount(page)).toBe(0);
  await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('pasting a PNG file inserts an image shape with a data URL source', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const base64 = await makePngBase64(page, 24, 18, '#ff0000');

  await pasteFiles(page, [{ name: 'red.png', mimeType: 'image/png', base64 }]);
  // FileReader + Image.onload are asynchronous; wait for the commit.
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  const image = snapshot.shapes[0];
  if (image.type !== 'image') throw new Error(`expected an image, got ${image.type}`);
  expect(image.name).toBe('red.png');
  expect(image.src.startsWith('data:image/png')).toBe(true);
  expect(errors).toEqual([]);
});

test('dropping a PNG file on the canvas inserts an image at the drop point', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const base64 = await makePngBase64(page, 24, 18, '#22c55e');

  await dropFiles(page, { x: 450, y: 550 }, [{ name: 'green.png', mimeType: 'image/png', base64 }]);
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  const image = snapshot.shapes[0];
  if (image.type !== 'image') throw new Error(`expected an image, got ${image.type}`);
  expect(image.name).toBe('green.png');
  expect(image.src.startsWith('data:image/png')).toBe(true);
  // At 1280x800 the initial viewport is scale 1 with position (580, 424), so
  // screen point (450, 550) is board point (-130, 126). A 24x18 image is stored
  // at the 80x80 minimum size, centred on that point.
  expect(image.width).toBe(80);
  expect(image.height).toBe(80);
  expect(image.x).toBeCloseTo(-170);
  expect(image.y).toBeCloseTo(86);
  expect(errors).toEqual([]);
});

test('question mark opens the shortcuts dialog and Escape closes it', async ({ page }) => {
  const { errors } = await openEditor(page);
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });

  await canvas.focus();
  // "?" on the US keyboard layout forced by locale en-US. Focus must not be in
  // a text input, otherwise the canvas shortcut handler ignores the key.
  await page.keyboard.press('Shift+Slash');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Press ? on the canvas to open this list.')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});
