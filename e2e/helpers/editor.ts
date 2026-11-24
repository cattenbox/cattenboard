import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import type { BoardSnapshot } from '../../src/types';

export type E2EFile = { name: string; mimeType: string; base64: string };

const OPEN_TIMEOUT_MS = 30_000;

function canvasRegion(page: Page): Locator {
  return page.getByRole('region', { name: 'Whiteboard canvas' });
}

function stylePanel(page: Page): Locator {
  return page.getByRole('complementary', { name: 'Style' });
}

function boardStatus(page: Page): Locator {
  return page.getByRole('group', { name: 'Board status' });
}

/** 在无登录模式下打开真实编辑器 /boards/<boardId>，等画布、工具栏、样式面板出现。`empty: true` 时先清空种子图形。返回收集到的 pageerror 列表（测试结尾应断言为空）。boardId 缺省时生成一个随机 id。 */
export async function openEditor(page: Page, options?: { boardId?: string; empty?: boolean }): Promise<{ errors: string[] }> {
  const boardId = options?.boardId ?? `e2e-${randomUUID()}`;
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));

  // React 19 hands render errors to onCaughtError (Sentry), and TanStack Router
  // shows its own error component, so a route crash never reaches pageerror.
  // The router logs this warning in development for the same crash.
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'warning' && text.startsWith('Warning: Error in route match:')) {
      errors.push(`route render error: ${text}`);
    }
  });

  // The E2E dev server has no backend, Sentry or Clerk. Any other origin is a
  // regression; the fake API host is api.e2e.invalid (reserved .invalid TLD).
  page.on('request', (request) => {
    const url = request.url();
    if (!/^https?:/i.test(url)) return;
    try {
      const { hostname } = new URL(url);
      if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
        errors.push(`external request: ${request.method()} ${url}`);
      }
    } catch {
      errors.push(`unparseable request url: ${url}`);
    }
  });

  await page.goto(`/boards/${encodeURIComponent(boardId)}`);
  try {
    await canvasRegion(page).waitFor({ state: 'visible', timeout: OPEN_TIMEOUT_MS });
    await page.getByRole('complementary', { name: 'Drawing tools' }).waitFor({ state: 'visible', timeout: OPEN_TIMEOUT_MS });
    await stylePanel(page).waitFor({ state: 'visible', timeout: OPEN_TIMEOUT_MS });
  } catch (cause) {
    const body = await page.locator('body').innerText().catch(() => '');
    throw new Error(
      `Editor did not open at /boards/${boardId}.\nErrors: ${JSON.stringify(errors)}\nPage text:\n${body.slice(0, 1200)}\n${String(cause)}`,
    );
  }

  if (options?.empty) {
    await stylePanel(page).getByRole('button', { name: 'Clear board', exact: true }).click();
    // Clearing commits one history entry; the next render shows zero objects.
    await expect.poll(() => readObjectCount(page), { timeout: OPEN_TIMEOUT_MS }).toBe(0);
  }

  return { errors };
}

/** 通过顶栏的 JSON 导出（真实下载）读出当前画板。 */
export async function exportBoardJson(page: Page): Promise<BoardSnapshot> {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Board file (JSON)', exact: true }).click();
  const download = await downloadPromise;
  if (!download.suggestedFilename().endsWith('.whiteboard.json')) {
    throw new Error(`Unexpected download: ${download.suggestedFilename()}`);
  }
  // Radix keeps the menu mounted during its exit animation; an open menu makes
  // the canvas ignore paste events and keyboard shortcuts.
  await expect(page.getByRole('menu')).toHaveCount(0);
  const path = await download.path();
  if (!path) throw new Error(`JSON export failed: ${await download.failure()}`);
  return JSON.parse(await readFile(path, 'utf8')) as BoardSnapshot;
}

/** 左下角状态栏里的图形数量。 */
export async function readObjectCount(page: Page): Promise<number> {
  const text = await boardStatus(page).innerText();
  const match = text.match(/(\d+)\s+objects/);
  if (!match) throw new Error(`Could not read the object count from the status bar: ${JSON.stringify(text)}`);
  return Number(match[1]);
}

/** 在页面里用 canvas 生成一张纯色 PNG，返回 base64（不含 data: 前缀）。 */
export async function makePngBase64(page: Page, width: number, height: number, color = '#ff0000'): Promise<string> {
  return page.evaluate(
    ({ width: w, height: h, color: fill }) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No 2d context');
      context.fillStyle = fill;
      context.fillRect(0, 0, w, h);
      return canvas.toDataURL('image/png').split(',')[1];
    },
    { width, height, color },
  );
}

/** Construct files and events in the browser realm, where DOM APIs exist. */
async function dispatchInPage(
  target: Locator,
  files: E2EFile[],
  point?: { x: number; y: number },
): Promise<void> {
  await target.evaluate((element, { files: incoming, point: at }) => {
    const transfer = new DataTransfer();
    for (const file of incoming) {
      const binary = atob(file.base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      transfer.items.add(new File([bytes], file.name, { type: file.mimeType }));
    }
    const event = at
      ? new DragEvent('drop', { clientX: at.x, clientY: at.y, dataTransfer: transfer, bubbles: true, cancelable: true })
      : new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true });
    element.dispatchEvent(event);
  }, { files, point });
}

/** 向画布派发一个带这些文件的 paste 事件（合成 ClipboardEvent + DataTransfer）。 */
export async function pasteFiles(page: Page, files: E2EFile[]): Promise<void> {
  // A real paste targets the focused element; the canvas handler ignores text
  // fields, so focus the canvas region first.
  await canvasRegion(page).focus();
  await dispatchInPage(canvasRegion(page), files);
}

/** 把这些文件拖放到画布上的屏幕坐标 point。 */
export async function dropFiles(page: Page, point: { x: number; y: number }, files: E2EFile[]): Promise<void> {
  const target = canvasRegion(page);
  const inside = await target.evaluate((element, at) => {
    const hit = document.elementFromPoint(at.x, at.y);
    return Boolean(hit && element.contains(hit));
  }, point);
  if (!inside) {
    throw new Error(`Drop point (${point.x}, ${point.y}) is covered by a panel, not the canvas.`);
  }
  // CanvasBoard reads clientX/clientY and dataTransfer.files in a React onDrop
  // on this element; dispatching straight at it is equivalent to a real drop.
  await dispatchInPage(target, files, point);
}
