import { expect, test } from '@playwright/test';
import { exportBoardJson, openEditor, readObjectCount } from './helpers/editor';

test('frames, presentation mode, floating bar, and split-view article bridge work end-to-end', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });

  // 1. Place two sticky notes and wrap them in a Frame via Shift+F
  await tools.getByRole('button', { name: 'Sticky note', exact: true }).click();
  await canvas.click({ position: { x: 340, y: 260 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  await tools.getByRole('button', { name: 'Sticky note', exact: true }).click();
  await canvas.click({ position: { x: 580, y: 260 } });
  await expect.poll(() => readObjectCount(page)).toBe(2);

  await canvas.click({ position: { x: 340, y: 260 }, modifiers: ['Shift'] });
  await page.keyboard.press('Shift+F');
  await expect.poll(() => readObjectCount(page)).toBe(3);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes[0].type).toBe('frame');
  const frameId = snapshot.shapes[0].id;
  expect(snapshot.shapes.filter((s) => s.type === 'sticky').every((s) => s.frameId === frameId)).toBe(true);

  // 2. Start Presentation Mode and exit cleanly via Escape
  await page.getByRole('button', { name: 'Present frames', exact: true }).click();
  const presentationOverlay = page.getByRole('dialog', { name: 'Present frames' });
  await expect(presentationOverlay).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(presentationOverlay).toHaveCount(0);

  // 3. Select a sticky and send selection to Split-View Article Drawer
  await canvas.click({ position: { x: 340, y: 260 } });
  const floatingBar = page.getByRole('toolbar', { name: 'Arrange' });
  await expect(floatingBar).toBeVisible();
  await floatingBar.getByRole('button', { name: 'Send to article' }).click();

  const splitPane = page.getByRole('complementary', { name: 'Article split view' });
  await expect(splitPane).toBeVisible();
  await expect(splitPane).toContainText('New idea');

  // 4. Insert a Todo item via /task and verify checkbox-text vertical center alignment
  const proseMirror = splitPane.locator('.ProseMirror');
  await proseMirror.click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/task');
  await page.keyboard.press('Enter');
  await page.keyboard.type('代码设计');

  const taskItem = splitPane.locator('[data-task-item]').first();
  await expect(taskItem).toContainText('代码设计');
  const alignment = await taskItem.evaluate((el) => {
    const checkbox = el.querySelector('[role="checkbox"]');
    const paragraph = el.querySelector('p');
    if (!checkbox || !paragraph) return null;
    const cbRect = checkbox.getBoundingClientRect();
    const pRect = paragraph.getBoundingClientRect();
    return {
      cbCenterY: cbRect.top + cbRect.height / 2,
      pCenterY: pRect.top + pRect.height / 2,
      cbRight: cbRect.right,
      pLeft: pRect.left,
    };
  });
  expect(alignment).not.toBeNull();
  expect(Math.abs(alignment!.cbCenterY - alignment!.pCenterY)).toBeLessThanOrEqual(1.5);
  expect(alignment!.cbRight).toBeLessThan(alignment!.pLeft);

  await taskItem.getByRole('checkbox').click();
  await expect(taskItem.getByRole('checkbox')).toHaveAttribute('aria-checked', 'true');

  expect(errors).toEqual([]);
});

test('Mermaid paste, URL bookmark paste, Command Palette (Cmd+K), and Template Gallery work', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });

  // 1. Paste Mermaid flowchart directly onto canvas
  await canvas.focus();
  await canvas.evaluate((element) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'flowchart LR\n  A[Client] --> B{Gateway}\n  B -->|Auth| C[Service]');
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => readObjectCount(page)).toBeGreaterThanOrEqual(5);

  // 2. Paste standalone URL -> creates Bookmark card
  await canvas.focus();
  await canvas.evaluate((element) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', 'https://example.com/research-paper');
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  const snap = await exportBoardJson(page);
  expect(snap.shapes.some((s) => s.type === 'bookmark' && s.url === 'https://example.com/research-paper')).toBe(true);

  // 3. Open Cmd/Ctrl+K Command Palette -> launch Template Gallery -> apply template
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  await expect(palette).toBeVisible();
  await palette.getByPlaceholder('Search workspace or run a command...').fill('Templates');
  await page.keyboard.press('Enter');

  await expect(page.getByText('Start from a template')).toBeVisible();
  await page.getByRole('button', { name: 'Use template' }).first().click();

  // Template loads frames/shapes and opens paired article in split view
  await expect.poll(() => readObjectCount(page)).toBeGreaterThan(3);
  const splitPane = page.getByRole('complementary', { name: 'Article split view' });
  await expect(splitPane).toBeVisible();
  await expect(splitPane).toContainText('1. Problem & Goal');

  expect(errors).toEqual([]);
});
