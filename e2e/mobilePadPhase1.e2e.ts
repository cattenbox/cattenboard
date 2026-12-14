import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { BoardShape } from '../src/types';

type CollabActor = {
  isSignedIn: boolean;
  userId: string;
  orgId: string;
  displayName: string;
  token: string;
};

const PREMIUM_ALICE: CollabActor = {
  isSignedIn: true,
  userId: 'user_alice',
  orgId: 'org_e2e_premium',
  displayName: 'Alice',
  token: 'tok-alice-prem',
};

const PREMIUM_BOB: CollabActor = {
  isSignedIn: true,
  userId: 'user_bob',
  orgId: 'org_e2e_premium',
  displayName: 'Bob',
  token: 'tok-bob-prem',
};

const ALLOWED_Z_INDEX_SCALE = new Set([0, 10, 20, 50, 60, 110, 120, 130, 140, 150]);

let serverProc: ChildProcess | null = null;
let serverOrigin = '';
let apiBaseUrl = '';

async function startCollabTestServer(): Promise<{ proc: ChildProcess; port: number }> {
  const scriptPath = path.resolve(process.cwd(), 'e2e/helpers/collabTestServer.ts');
  const proc = spawn('bun', [scriptPath], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });

  const port = await new Promise<number>((resolve, reject) => {
    let stdoutBuf = '';
    let stderrBuf = '';
    const timer = setTimeout(() => {
      reject(
        new Error(
          `Timed out waiting for collab test server.\nstdout: ${stdoutBuf}\nstderr: ${stderrBuf}`,
        ),
      );
    }, 15_000);

    proc.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString();
      const match = stdoutBuf.match(/COLLAB_SERVER_READY:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString();
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`collabTestServer exited early with code ${code}.\nstderr: ${stderrBuf}`));
    });
  });

  return { proc, port };
}

async function seedBoard(input: {
  boardId?: string;
  isPremium?: boolean;
  name?: string;
  shapes?: BoardShape[];
  article?: { articleId: string; title: string; text: string };
}): Promise<{ ok: boolean; boardId: string; ownerId: string }> {
  const boardId = input.boardId ?? `mp1-${randomUUID().slice(0, 8)}`;
  const res = await fetch(`${apiBaseUrl}/__test__/seed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ isPremium: true, ...input, boardId }),
  });
  if (!res.ok) {
    throw new Error(`Failed to seed board: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as { ok: boolean; boardId: string; ownerId: string };
}

async function createDraft(
  boardId: string,
  payload: {
    title: string;
    summary?: string;
    shapes: BoardShape[];
    articleDiffs?: Array<{
      articleId: string;
      baseTitle?: string;
      title: string;
      baseMarkdown: string;
      draftMarkdown: string;
    }>;
  },
): Promise<string> {
  const res = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${PREMIUM_ALICE.token}`,
    },
    body: JSON.stringify({
      title: payload.title,
      summary: payload.summary ?? 'AI proposal for mobile & Pad layout validation',
      status: 'ready_for_review',
      actorType: 'ai_builtin',
      actorName: 'Studio AI',
      layoutReport: { passed: true, issueCount: 0 },
      draftSnapshot: {
        version: 1,
        boardId,
        name: payload.title,
        shapes: payload.shapes,
      },
      articleDiffs: payload.articleDiffs ?? [],
    }),
  });
  expect(res.status).toBe(201);
  const data = (await res.json()) as { draft: { draftId: string } };
  return data.draft.draftId;
}

async function createComment(
  boardId: string,
  body: { x: number; y: number; body: string; targetShapeId?: string | null },
): Promise<string> {
  const res = await fetch(`${apiBaseUrl}/boards/${boardId}/comments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${PREMIUM_ALICE.token}`,
    },
    body: JSON.stringify({
      ...body,
      workspaceId: PREMIUM_ALICE.orgId,
      boardOwnerId: PREMIUM_ALICE.orgId,
    }),
  });
  expect(res.ok).toBe(true);
  const data = (await res.json()) as { comment?: { commentId: string }; commentId?: string };
  return data.comment?.commentId ?? data.commentId ?? '';
}

async function setAiGate(action: 'hold' | 'release' | 'reset', keepHeld = false) {
  const res = await fetch(`${apiBaseUrl}/__test__/ai-gate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, keepHeld }),
  });
  expect(res.ok).toBe(true);
  return (await res.json()) as { pendingCount: number; held: boolean };
}

type RectShape = Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' }>;

function makeRectShape(
  id: string,
  overrides: Partial<RectShape> = {},
): RectShape {
  return {
    id,
    type: 'rectangle',
    x: -120,
    y: -100,
    width: 200,
    height: 110,
    fill: '#ffffff',
    stroke: '#2563eb',
    strokeWidth: 2,
    opacity: 1,
    text: id,
    textColor: '#171717',
    fontFamily: 'Geist Variable',
    fontSize: 16,
    ...overrides,
  };
}

function makeStickyShape(
  id: string,
  overrides: Partial<Extract<BoardShape, { type: 'sticky' }>> = {},
): Extract<BoardShape, { type: 'sticky' }> {
  return {
    id,
    type: 'sticky',
    x: -90,
    y: 40,
    width: 190,
    height: 140,
    fill: '#fef08a',
    opacity: 1,
    text: 'Touch Sticky Note',
    textColor: '#171717',
    fontFamily: 'Geist Variable',
    fontSize: 16,
    ...overrides,
  };
}

function makeArticleShape(
  id: string,
  articleId: string,
  title: string,
  overrides: Partial<Extract<BoardShape, { type: 'article' }>> = {},
): Extract<BoardShape, { type: 'article' }> {
  return {
    id,
    type: 'article',
    x: 120,
    y: -100,
    width: 220,
    height: 130,
    articleId,
    title,
    excerpt: 'Mobile & Pad Phase 1 specification summary.',
    ...overrides,
  };
}

async function attachAuthBridge(context: BrowserContext, actor: CollabActor = PREMIUM_ALICE) {
  await context.addInitScript(
    ({ bridge }) => {
      (window as unknown as { __WHITEBOARD_E2E_AUTH__?: unknown }).__WHITEBOARD_E2E_AUTH__ = bridge;
    },
    {
      bridge: {
        authEnabled: true,
        isSignedIn: actor.isSignedIn,
        userId: actor.userId,
        orgId: actor.orgId,
        displayName: actor.displayName,
        apiEndpoint: apiBaseUrl,
        token: actor.token,
      },
    },
  );
}

async function openBoard(page: Page, pathWithQuery: string): Promise<void> {
  await page.goto(pathWithQuery);
  await page
    .getByRole('region', { name: /Whiteboard canvas|白板画布/ })
    .waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(350);
}

async function readShapeCount(page: Page): Promise<number> {
  const raw = await page.locator('[data-slot="board-workspace-root"]').getAttribute('data-shape-count');
  return Number(raw ?? '0');
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    return {
      scrollWidth: doc.scrollWidth,
      clientWidth: doc.clientWidth,
      overflowX: doc.scrollWidth - doc.clientWidth,
    };
  });
  expect(
    metrics.scrollWidth,
    `${label}: scrollWidth (${metrics.scrollWidth}) must be <= clientWidth (${metrics.clientWidth})`,
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

async function assertZeroPairwiseOverlap(
  page: Page,
  selectors: string[],
  label: string,
): Promise<void> {
  const result = await page.evaluate((sels) => {
    type BoxEntry = { selector: string; x: number; y: number; width: number; height: number };
    const boxes: BoxEntry[] = [];
    for (const sel of sels) {
      const els = Array.from(document.querySelectorAll(sel));
      for (const el of els) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        boxes.push({
          selector: sel,
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        });
      }
    }

    const collisions: Array<{ a: string; b: string; area: number; rectA: BoxEntry; rectB: BoxEntry }> = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.selector === b.selector) continue;
        const overlapW = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const overlapH = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        if (overlapW > 0.5 && overlapH > 0.5) {
          collisions.push({
            a: a.selector,
            b: b.selector,
            area: Math.round(overlapW * overlapH * 10) / 10,
            rectA: a,
            rectB: b,
          });
        }
      }
    }
    return { count: boxes.length, collisions };
  }, selectors);

  expect(result.collisions, `${label}: chrome bounding-box collisions detected`).toEqual([]);
}

async function assertTouchTargetsAtLeast44(
  page: Page,
  selectors: string[],
  label: string,
): Promise<number> {
  const findings = await page.evaluate((sels) => {
    const violations: Array<{
      selector: string;
      text: string;
      ariaLabel: string | null;
      width: number;
      height: number;
    }> = [];
    let measured = 0;

    for (const sel of sels) {
      for (const el of Array.from(document.querySelectorAll(sel))) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        measured += 1;
        // Allow 0.5px subpixel rounding tolerance in WebKit layout
        if (rect.width < 43.5 || rect.height < 43.5) {
          violations.push({
            selector: sel,
            text: (el.textContent ?? '').trim().slice(0, 40),
            ariaLabel: el.getAttribute('aria-label'),
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
          });
        }
      }
    }

    return { measured, violations };
  }, selectors);

  expect(findings.measured, `${label}: expected at least 1 visible control to measure`).toBeGreaterThan(0);
  expect(findings.violations, `${label}: touch hit targets below 44x44px`).toEqual([]);
  return findings.measured;
}

async function assertStrictZIndexScale(page: Page, label: string): Promise<void> {
  const violations = await page.evaluate((allowedValues) => {
    const allowed = new Set<number>(allowedValues);
    const bad: Array<{ tag: string; slot: string | null; cls: string; zIndex: string }> = [];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const raw = style.zIndex;
      if (!raw || raw === 'auto') continue;
      const num = Number(raw);
      if (!Number.isFinite(num) || !allowed.has(num)) {
        bad.push({
          tag: el.tagName.toLowerCase(),
          slot: el.getAttribute('data-slot'),
          cls: typeof el.className === 'string' ? el.className.slice(0, 100) : '',
          zIndex: raw,
        });
      }
    }
    return bad;
  }, Array.from(ALLOWED_Z_INDEX_SCALE));

  expect(violations, `${label}: non-scale z-index values found in DOM`).toEqual([]);
}

async function countVisiblePhoneBottomSlots(page: Page): Promise<number> {
  return page.evaluate(() => {
    const selectors = [
      '[data-slot="phone-companion-dock"]',
      '[data-slot="phone-selection-bar"]',
      '[data-slot="locked-shape-unlock-bar"]',
      '[data-slot="draft-review-bottom-sheet"]',
      '[data-slot="inspector-bottom-sheet"]',
    ];
    let count = 0;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const style = window.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0) {
        count += 1;
      }
    }
    return count;
  });
}

async function dispatchTouchHoldOnCanvas(
  page: Page,
  clientX: number,
  clientY: number,
  durationMs = 560,
): Promise<void> {
  await page.evaluate(
    async ({ x, y, ms }) => {
      const target = document.elementFromPoint(x, y);
      if (!target) throw new Error(`No element at (${x}, ${y})`);
      const down = new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerId: 41,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        buttons: 1,
        clientX: x,
        clientY: y,
      });
      target.dispatchEvent(down);
      await new Promise((r) => setTimeout(r, ms));
      const up = new PointerEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        pointerId: 41,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        buttons: 0,
        clientX: x,
        clientY: y,
      });
      target.dispatchEvent(up);
    },
    { x: clientX, y: clientY, ms: durationMs },
  );
}

test.describe('Mobile & Pad Phase 1 — 6 Mandatory WebKit & Touch Gates', () => {
  test.beforeAll(async () => {
    const started = await startCollabTestServer();
    serverProc = started.proc;
    serverOrigin = `http://127.0.0.1:${started.port}`;
    apiBaseUrl = `${serverOrigin}/api`;
  });

  test.afterAll(async () => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 150));
    }
    serverProc = null;
  });

  test.beforeEach(async ({ context }) => {
    await setAiGate('reset');
    await attachAuthBridge(context, PREMIUM_ALICE);
  });

  test('Gate 1: Zero Horizontal Overflow across viewports, workspace tabs, Diff Review, /public/boards/*, /public/articles/* & Konva DPR <= 2', async ({
    page,
    browser,
  }, testInfo) => {
    const projectName = testInfo.project.name;
    const articleId = `art-g1-${randomUUID().slice(0, 6)}`;
    const baseShape = makeRectShape('g1-rect', { x: -110, y: -90, text: 'Core Architecture' });
    const { boardId } = await seedBoard({
      name: 'SuperLongMobileBoardName_Phase1_Verification_2026',
      shapes: [
        baseShape,
        makeStickyShape('g1-sticky', { x: -80, y: 50, text: 'Zero Overflow Check' }),
        makeArticleShape('g1-article', articleId, 'Mobile & Pad Spec'),
      ],
      article: {
        articleId,
        title: 'Mobile & Pad Phase 1 Specification',
        text: 'Long-form collaborative document paired with infinite canvas.',
      },
    });
    const draftId = await createDraft(boardId, {
      title: 'Gate 1 Diff Proposal',
      shapes: [
        { ...baseShape, text: 'Core Architecture v2' },
        makeRectShape('g1-added', { x: 100, y: 60, text: 'New Telemetry Node' }),
      ],
      articleDiffs: [
        {
          articleId,
          baseTitle: 'Mobile & Pad Phase 1 Specification',
          title: 'Mobile & Pad Phase 1 Specification (Updated)',
          baseMarkdown: '# Spec\n\nLegacy layout notes.',
          draftMarkdown: '# Spec\n\nZero-collision 4-tier responsive layout.',
        },
      ],
    });

    // 1. Board Workspace Canvas tab
    await openBoard(page, `/boards/${boardId}`);
    await assertNoHorizontalOverflow(page, `${projectName} board canvas`);

    // Verify Konva caps stage backing DPR <= 2 on 3x Retina phone-390x844-touch
    if (projectName === 'phone-390x844-touch') {
      const dprMetrics = await page.evaluate(() => {
        const canvas = document.querySelector('.konvajs-content canvas') as HTMLCanvasElement | null;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        return {
          windowDpr: window.devicePixelRatio,
          backingRatio: rect.width > 0 ? canvas.width / rect.width : 0,
        };
      });
      expect(dprMetrics).not.toBeNull();
      expect(dprMetrics!.windowDpr).toBe(3);
      expect(dprMetrics!.backingRatio).toBeLessThanOrEqual(2.05);
    }

    // 2. Article tab (Phone / Pad Portrait) or Split Pane (Pad Landscape)
    if (projectName === 'pad-landscape-1180x820-touch') {
      await page.getByRole('button', { name: 'Article split view' }).tap();
      await expect(page.locator('[data-slot="board-article-split-pane"]')).toBeVisible({ timeout: 10_000 });
      await assertNoHorizontalOverflow(page, `${projectName} board split article`);
    } else {
      await page.locator('[data-slot="compact-tab-article"]').click();
      await expect(page.locator('[data-slot="compact-workspace-article"]')).toBeVisible({ timeout: 10_000 });
      await assertNoHorizontalOverflow(page, `${projectName} board article tab`);
      await page.locator('[data-slot="compact-tab-canvas"]').click();
    }

    // 3. Diff Review mode
    await openBoard(page, `/boards/${boardId}?draft=${draftId}`);
    await expect(page.locator('[data-slot="draft-review-banner"]')).toBeVisible({ timeout: 10_000 });
    await assertNoHorizontalOverflow(page, `${projectName} board diff review`);

    // 4. Exhaustive 6-viewport sweep on public boards, public articles & workspace (run once on phone project)
    if (projectName === 'phone-390x844-touch') {
      const sweepViewports = [
        { name: '375x667', width: 375, height: 667, isMobile: true },
        { name: '390x844', width: 390, height: 844, isMobile: true },
        { name: '430x932', width: 430, height: 932, isMobile: true },
        { name: '768x1024', width: 768, height: 1024, isMobile: false },
        { name: '1180x820', width: 1180, height: 820, isMobile: false },
        { name: '1280x800', width: 1280, height: 800, isMobile: false },
      ];

      for (const vp of sweepViewports) {
        const ctx = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          hasTouch: vp.width < 1280,
          isMobile: vp.isMobile,
          locale: 'en-US',
        });
        await attachAuthBridge(ctx, PREMIUM_ALICE);
        const vpPage = await ctx.newPage();

        // Intercept public-boards & public-articles API calls cleanly
        await vpPage.route(`${apiBaseUrl}/public-boards/**`, async (route) => {
          await route.fulfill({
            json: {
              board: {
                name: 'VeryLongPublicSharedBoardTitle_NoWrapCheck_2026',
                updatedAt: new Date().toISOString(),
                shareIncludesArticles: true,
                allowPublicComments: true,
                snapshot: {
                  version: 1,
                  boardId: 'pub-board-1',
                  name: 'Public Board',
                  savedAt: new Date().toISOString(),
                  language: 'en',
                  shapes: [baseShape],
                  viewport: { scale: 1, position: { x: 200, y: 200 } },
                },
              },
            },
          });
        });

        await vpPage.route(`${apiBaseUrl}/public-articles/**`, async (route) => {
          await route.fulfill({
            json: {
              article: {
                articleId: 'pub-art-1',
                title: 'Public Multi-Column Architecture Article',
                publishedAt: new Date().toISOString(),
                content: { type: 'doc', content: [] },
                html: `
                  <h1>Responsive Columns</h1>
                  <div class="article-columns" data-col-count="2">
                    <div class="article-column"><p>Col 1</p></div>
                    <div class="article-column"><p>Col 2</p></div>
                  </div>
                  <div class="article-columns" data-col-count="3">
                    <div class="article-column"><p>Col A</p></div>
                    <div class="article-column"><p>Col B</p></div>
                    <div class="article-column"><p>Col C</p></div>
                  </div>
                  <div class="article-columns" data-col-count="4">
                    <div class="article-column"><p>Q1</p></div>
                    <div class="article-column"><p>Q2</p></div>
                    <div class="article-column"><p>Q3</p></div>
                    <div class="article-column"><p>Q4</p></div>
                  </div>
                `,
              },
            },
          });
        });

        try {
          // Board workspace
          await openBoard(vpPage, `/boards/${boardId}`);
          await assertNoHorizontalOverflow(vpPage, `sweep ${vp.name} board`);
          if (vp.width < 640) {
            await vpPage.locator('[data-slot="compact-tab-article"]').click();
            await expect(vpPage.locator('[data-slot="phone-article-compact-header"]')).toBeVisible({
              timeout: 10_000,
            });
            await assertNoHorizontalOverflow(vpPage, `sweep ${vp.name} board article`);
            await assertTouchTargetsAtLeast44(
              vpPage,
              [
                '[data-slot="phone-article-compact-header"] button',
                '[data-slot="phone-article-selector"]',
              ],
              `sweep ${vp.name} phone article header`,
            );
          }

          // /public/boards/*
          await vpPage.goto('/public/boards/share-e2e-demo');
          const pubHeader = vpPage.locator('[data-slot="public-board-topbar"]');
          await expect(pubHeader).toBeVisible({ timeout: 15_000 });
          await assertNoHorizontalOverflow(vpPage, `sweep ${vp.name} /public/boards`);
          if (vp.width < 640) {
            const hBox = await pubHeader.boundingBox();
            expect(hBox).not.toBeNull();
            expect(Math.round(hBox!.height)).toBe(48);
          }

          // /public/articles/*
          await vpPage.goto('/public/articles/share-art-e2e');
          await expect(vpPage.locator('.article-columns[data-col-count="3"]')).toBeVisible({ timeout: 15_000 });
          await assertNoHorizontalOverflow(vpPage, `sweep ${vp.name} /public/articles`);

          if (vp.width <= 680) {
            const colCounts = await vpPage.evaluate(() => {
              return Array.from(document.querySelectorAll('.article-columns[data-col-count]')).map((el) => {
                const cols = window.getComputedStyle(el).gridTemplateColumns.trim().split(/\s+/).length;
                return { count: el.getAttribute('data-col-count'), renderedTracks: cols };
              });
            });
            expect(colCounts.length).toBe(3);
            for (const entry of colCounts) {
              expect(
                entry.renderedTracks,
                `sweep ${vp.name}: data-col-count="${entry.count}" must collapse to 1 column at <=680px`,
              ).toBe(1);
            }
          }
        } finally {
          await ctx.close();
        }
      }
    }
  });

  test('Gate 2: Zero Chrome Bounding-Box Collision across Companion, Selection, AI Running & Diff Review states', async ({
    page,
  }, testInfo) => {
    const projectName = testInfo.project.name;
    const articleId = `art-g2-${randomUUID().slice(0, 6)}`;
    const rectShape = makeRectShape('g2-rect', { x: -80, y: -60, text: 'Gateway Node' });
    const { boardId } = await seedBoard({
      name: 'Gate 2 Collision Board',
      shapes: [rectShape, makeArticleShape('g2-art', articleId, 'Architecture Doc')],
      article: {
        articleId,
        title: 'Architecture Doc',
        text: 'Detailed design notes.',
      },
    });

    const CHROME_SELECTORS = [
      '[data-slot="compact-topbar"]',
      '[data-slot="pad-landscape-topbar"]',
      '[data-slot="readonly-seat-banner"]',
      '[data-slot="draft-review-banner"]',
      '[data-slot="viewport-follow-banner"]',
      '[data-testid="ai-job-progress-capsule"]',
      '[data-slot="compact-zoom-capsule-region"]',
      '[data-slot="phone-companion-dock"]',
      '[data-slot="phone-selection-bar"]',
      '[data-slot="locked-shape-unlock-bar"]',
      '[data-slot="draft-review-bottom-sheet"]',
      '[data-slot="pad-portrait-toolbar"]',
      '[data-slot="pad-landscape-toolbar"]',
      '[data-slot="draft-review-narrow-rail"]',
      '[data-slot="board-article-split-pane"]',
    ];

    // 1. Companion / Default state
    await openBoard(page, `/boards/${boardId}`);
    await assertZeroPairwiseOverlap(page, CHROME_SELECTORS, `${projectName} companion state`);
    if (projectName === 'phone-390x844-touch') {
      expect(await countVisiblePhoneBottomSlots(page)).toBe(1);
    }

    // 2. Selection state
    if (projectName === 'phone-390x844-touch') {
      await page.locator('[data-slot="phone-dock-sticky"]').tap();
      await page.waitForTimeout(150);
      // Finish inline editing by tapping top-left empty canvas area
      await page.touchscreen.tap(40, 120);
      await page.waitForTimeout(150);
      // Tap center where sticky was created to select it
      const box = await page.getByRole('region', { name: /Whiteboard canvas|白板画布/ }).boundingBox();
      await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
      await expect(page.locator('[data-slot="phone-selection-bar"]')).toBeVisible({ timeout: 5_000 });
      expect(await countVisiblePhoneBottomSlots(page)).toBe(1);
      await assertZeroPairwiseOverlap(page, CHROME_SELECTORS, `${projectName} selection state`);
      // Deselect back to companion state
      await page.locator('[data-slot="phone-selection-deselect"]').tap();
      await expect(page.locator('[data-slot="phone-companion-dock"]')).toBeVisible();
    }

    // 3. AI Job Running state (real gated durable async AI job!)
    await setAiGate('hold');
    try {
      const startJobRes = await fetch(`${apiBaseUrl}/boards/generate-content`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${PREMIUM_ALICE.token}`,
          'X-AI-Execution-Mode': 'async',
          'Idempotency-Key': `e2e-g2-${randomUUID()}`,
        },
        body: JSON.stringify({
          prompt: 'Design microservices event bus',
          language: 'en',
          agentId: 'default',
          workspaceId: PREMIUM_ALICE.orgId,
          projectId: 'default',
          boardId,
          preferDraft: true,
        }),
      });
      expect(startJobRes.status).toBe(202);

      // Reload so active job discovery mounts AiJobProgressCapsule cleanly across all tiers
      await openBoard(page, `/boards/${boardId}`);
      await expect(page.locator('[data-testid="ai-job-progress-capsule"]')).toBeVisible({
        timeout: 12_000,
      });
      await assertZeroPairwiseOverlap(page, CHROME_SELECTORS, `${projectName} AI running state`);
      if (projectName === 'phone-390x844-touch') {
        expect(await countVisiblePhoneBottomSlots(page)).toBe(1);
      }
    } finally {
      await setAiGate('release');
    }

    // 4. Draft Diff Review state
    const draftId = await createDraft(boardId, {
      title: 'Gate 2 Diff Check',
      shapes: [
        { ...rectShape, x: -60, y: -50, text: 'Gateway Node v2' },
        makeRectShape('g2-added', { x: 100, y: 80, text: 'Edge Cache' }),
      ],
      articleDiffs: [
        {
          articleId,
          baseTitle: 'Architecture Doc',
          title: 'Architecture Doc v2',
          baseMarkdown: '# Design\n\nOld text.',
          draftMarkdown: '# Design\n\nUpdated mobile-ready text.',
        },
      ],
    });
    await openBoard(page, `/boards/${boardId}?draft=${draftId}`);
    await expect(page.locator('[data-slot="draft-review-banner"]')).toBeVisible({ timeout: 10_000 });
    await assertZeroPairwiseOverlap(page, CHROME_SELECTORS, `${projectName} diff review state`);
    if (projectName === 'phone-390x844-touch') {
      expect(await countVisiblePhoneBottomSlots(page)).toBe(1);
    }

    // On Pad Landscape, also open right split pane during Diff Review -> auto-collapses to 44px rail, zero overlap!
    if (projectName === 'pad-landscape-1180x820-touch') {
      await page.getByRole('button', { name: 'Article split view' }).tap();
      await expect(page.locator('[data-slot="draft-review-narrow-rail"]')).toBeVisible({
        timeout: 8_000,
      });
      await expect(page.locator('[data-slot="board-article-split-pane"]')).toBeVisible();
      await assertZeroPairwiseOverlap(
        page,
        CHROME_SELECTORS,
        `${projectName} diff review + split pane rail`,
      );
    }
  });

  test('Gate 3: Touch Hit-Target Ergonomics (>= 44x44px) on every visible interactive control', async ({
    page,
    browser,
  }, testInfo) => {
    const projectName = testInfo.project.name;
    const articleId = `art-g3-${randomUUID().slice(0, 6)}`;
    const rectShape = makeRectShape('g3-rect', { x: -60, y: -50, text: 'Touch Node' });
    const lockedShape = makeRectShape('g3-locked', {
      x: 150,
      y: -50,
      text: 'Locked Node',
      locked: true,
    });
    const { boardId } = await seedBoard({
      name: 'Gate 3 Ergonomics',
      shapes: [rectShape, lockedShape, makeArticleShape('g3-art', articleId, 'Touch Doc')],
      article: {
        articleId,
        title: 'Touch Ergonomics Doc',
        text: 'Paragraph for touch keyboard bar and block handle verification.',
      },
    });
    await createComment(boardId, { x: -10, y: -10, body: 'Verify 44x44 comment pin target' });

    // Connect a second collaborator so CollaboratorsAvatarStack renders on Pad tiers
    const bobCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: 'en-US',
    });
    await attachAuthBridge(bobCtx, PREMIUM_BOB);
    const bobPage = await bobCtx.newPage();

    try {
      await openBoard(page, `/boards/${boardId}`);
      await openBoard(bobPage, `/boards/${boardId}`);

      // Verify inputMode === 'touch' on all 3 touch projects!
      await expect(page.locator('[data-slot="board-workspace-root"]')).toHaveAttribute(
        'data-input-mode',
        'touch',
      );

      if (projectName !== 'phone-390x844-touch') {
        await expect(
          page.locator('[data-slot="collaborators-avatar-stack"] > button'),
        ).toBeVisible({ timeout: 10_000 });
      }

      // 1. Topbar, Dock/Toolbar, Zoom Capsule controls
      const canvasControlSelectors =
        projectName === 'phone-390x844-touch'
          ? [
              '[data-slot="compact-topbar"] button',
              '[data-slot="phone-companion-dock"] button',
              '[data-slot="compact-zoom-capsule"]',
            ]
          : projectName === 'pad-portrait-768x1024-touch'
            ? [
                '[data-slot="compact-topbar"] button',
                '[data-slot="pad-portrait-toolbar"] button',
                '[data-slot="compact-zoom-capsule"]',
              ]
            : [
                '[data-slot="pad-landscape-topbar"] button',
                '[data-slot="pad-landscape-toolbar"] button',
              ];

      await assertTouchTargetsAtLeast44(page, canvasControlSelectors, `${projectName} canvas chrome`);

      // On Pad Portrait, explicitly verify the Marquee (框选) button exists and is >= 44x44
      if (projectName === 'pad-portrait-768x1024-touch') {
        await expect(page.locator('[data-slot="pad-tool-marquee"]')).toBeVisible();
      }

      // 2. Comment pin hit targets (>= 44x44)
      if (projectName === 'phone-390x844-touch') {
        await page.locator('[data-slot="phone-dock-comment"]').tap();
      } else if (projectName === 'pad-portrait-768x1024-touch') {
        await page.locator('[data-slot="toolbar-comment-pin-button"]').tap();
      } else {
        await page.getByRole('button', { name: /More actions/i }).tap();
        await page.getByRole('menuitem', { name: /Toggle comments|Comments/i }).first().tap();
      }
      await expect(page.locator('[data-slot="comment-pin-button"]').first()).toBeVisible({
        timeout: 10_000,
      });
      await assertTouchTargetsAtLeast44(
        page,
        ['[data-slot="comment-pin-button"]'],
        `${projectName} comment pins`,
      );
      // Exit comment placing mode if active
      if (projectName === 'phone-390x844-touch') {
        await page.locator('[data-slot="phone-dock-browse"]').tap();
      } else if (projectName === 'pad-portrait-768x1024-touch') {
        await page.locator('[data-slot="pad-tool-select"]').tap();
      }

      // 3. Phone SelectionFloatingBar + Locked Unlock Bar
      if (projectName === 'phone-390x844-touch') {
        await page.locator('[data-slot="phone-dock-sticky"]').tap();
        await page.waitForTimeout(150);
        await page.touchscreen.tap(40, 120);
        await page.waitForTimeout(150);
        const box = await page.getByRole('region', { name: /Whiteboard canvas|白板画布/ }).boundingBox();
        await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
        await expect(page.locator('[data-slot="phone-selection-bar"]')).toBeVisible({ timeout: 5_000 });
        await assertTouchTargetsAtLeast44(
          page,
          ['[data-slot="phone-selection-bar"] button'],
          `${projectName} SelectionFloatingBar`,
        );

        // Lock it via More menu and verify Locked Unlock Bar button >= 44px
        await page.locator('[data-slot="phone-selection-more"]').tap();
        await page.getByRole('menuitem', { name: /Lock/i }).tap();
        await page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2);
        await expect(page.locator('[data-slot="locked-shape-unlock-bar"]')).toBeVisible({
          timeout: 5_000,
        });
        await assertTouchTargetsAtLeast44(
          page,
          ['[data-slot="locked-shape-unlock-button"]'],
          `${projectName} LockedUnlockBar`,
        );
      }

      // 4. TipTap 44px keyboard format bar & ⋮⋮ block handle
      if (projectName === 'pad-landscape-1180x820-touch') {
        await page.getByRole('button', { name: 'Article split view' }).tap();
      } else {
        await page.locator('[data-slot="compact-tab-article"]').tap();
      }
      const proseMirror = page.locator('.ProseMirror').first();
      await expect(proseMirror).toBeVisible({ timeout: 12_000 });
      await proseMirror.tap();
      await expect(page.locator('[data-slot="article-touch-keyboard-bar"]')).toBeVisible({
        timeout: 8_000,
      });
      await assertTouchTargetsAtLeast44(
        page,
        projectName === 'phone-390x844-touch'
          ? [
              '[data-slot="phone-article-compact-header"] button',
              '[data-slot="phone-article-selector"]',
              '[data-slot="article-touch-keyboard-bar"] button',
              '[data-slot="article-block-grip-button"]',
            ]
          : [
              '[data-slot="article-touch-keyboard-bar"] button',
              '[data-slot="article-block-grip-button"]',
            ],
        `${projectName} TipTap touch controls`,
      );
      if (projectName === 'phone-390x844-touch') {
        const headerBox = await page.locator('[data-slot="phone-article-compact-header"]').boundingBox();
        expect(headerBox).not.toBeNull();
        expect(Math.round(headerBox!.height)).toBe(48);
        await assertNoHorizontalOverflow(page, `${projectName} compact article header`);
      }

      // 5. Diff Overlay badges & DraftReviewDrawer controls
      const draftId = await createDraft(boardId, {
        title: 'Gate 3 Diff Targets',
        shapes: [
          { ...rectShape, text: 'Touch Node Modified' },
          makeRectShape('g3-added', { x: -60, y: 120, text: 'Added Node' }),
        ],
        articleDiffs: [
          {
            articleId,
            baseTitle: 'Touch Ergonomics Doc',
            title: 'Touch Ergonomics Doc v2',
            baseMarkdown: 'Old paragraph',
            draftMarkdown: 'New paragraph',
          },
        ],
      });
      await openBoard(page, `/boards/${boardId}?draft=${draftId}`);
      await expect(page.locator('[data-slot="diff-status-badge"]').first()).toBeVisible({
        timeout: 10_000,
      });

      const diffSelectors =
        projectName === 'pad-landscape-1180x820-touch'
          ? ['[data-slot="diff-status-badge"]', '[data-slot="draft-drawer-collapse-button"]']
          : [
              '[data-slot="diff-status-badge"]',
              '[data-slot="draft-merge-button"]',
              '[data-slot="draft-discard-button"]',
            ];
      await assertTouchTargetsAtLeast44(page, diffSelectors, `${projectName} diff controls`);

      // On compact tiers, expand to Full to check filter pills >= 44px
      if (projectName !== 'pad-landscape-1180x820-touch') {
        // Tap blank header area to toggle peek -> half
        const header = page.locator('[data-slot="draft-sheet-header"]');
        await header.tap({ position: { x: 120, y: 10 } });
        await expect(page.locator('[data-slot="draft-review-bottom-sheet"]')).toHaveAttribute(
          'data-snap',
          'half',
        );
        // Drag header up to full (synthetic touch pointer drag)
        await header.evaluate(async (el) => {
          const rect = el.getBoundingClientRect();
          const cx = rect.left + rect.width / 2;
          const startY = rect.top + 10;
          el.dispatchEvent(
            new PointerEvent('pointerdown', {
              bubbles: true,
              pointerId: 7,
              pointerType: 'touch',
              clientX: cx,
              clientY: startY,
            }),
          );
          for (let i = 1; i <= 6; i += 1) {
            await new Promise((r) => setTimeout(r, 12));
            el.dispatchEvent(
              new PointerEvent('pointermove', {
                bubbles: true,
                pointerId: 7,
                pointerType: 'touch',
                clientX: cx,
                clientY: startY - i * 70,
              }),
            );
          }
          el.dispatchEvent(
            new PointerEvent('pointerup', {
              bubbles: true,
              pointerId: 7,
              pointerType: 'touch',
              clientX: cx,
              clientY: startY - 420,
            }),
          );
        });
        await expect(page.locator('[data-slot="draft-review-bottom-sheet"]')).toHaveAttribute(
          'data-snap',
          'full',
        );
        await assertTouchTargetsAtLeast44(
          page,
          ['[data-slot="draft-filter-pills"] button'],
          `${projectName} draft filter pills`,
        );
      }
    } finally {
      await bobCtx.close();
    }
  });

  test('Gate 4: Zero-Keyboard Touch Creation Closed Loop (phone-390x844-touch)', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-390x844-touch', 'Phone-only zero-keyboard loop');

    const { boardId } = await seedBoard({
      name: 'Gate 4 Touch Creation',
      shapes: [],
    });

    await openBoard(page, `/boards/${boardId}`);
    expect(await readShapeCount(page)).toBe(0);

    // 1. Tap Sticky in Dock -> new sticky appears & inline <textarea> focuses with fontSize >= 16px
    await page.locator('[data-slot="phone-dock-sticky"]').tap();
    const inlineTextarea = page.locator('textarea').first();
    await expect(inlineTextarea).toBeVisible({ timeout: 5_000 });
    await expect(inlineTextarea).toBeFocused();
    const textareaFontSize = await inlineTextarea.evaluate((el) =>
      Number.parseFloat(window.getComputedStyle(el).fontSize),
    );
    expect(textareaFontSize).toBeGreaterThanOrEqual(16);

    // 2. Type text & finish editing by tapping empty canvas top-left
    await inlineTextarea.fill('Mobile Sticky Note');
    await page.touchscreen.tap(36, 120);
    await expect(inlineTextarea).toHaveCount(0);
    await expect.poll(() => readShapeCount(page)).toBe(1);

    // 3. Tap sticky note at canvas center -> SelectionFloatingBar replaces Companion Dock
    const canvasBox = await page
      .getByRole('region', { name: /Whiteboard canvas|白板画布/ })
      .boundingBox();
    expect(canvasBox).not.toBeNull();
    const centerX = Math.round(canvasBox!.x + canvasBox!.width / 2);
    const centerY = Math.round(canvasBox!.y + canvasBox!.height / 2);

    await page.touchscreen.tap(centerX, centerY);
    await expect(page.locator('[data-slot="phone-selection-bar"]')).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[data-slot="phone-companion-dock"]')).toHaveCount(0);

    // 4. Drag to move sticky note slightly (from center to center + 40, -30)
    await page.mouse.move(centerX, centerY);
    await page.mouse.down();
    await page.mouse.move(centerX + 36, centerY - 24, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(150);

    // 5. Tap Duplicate -> shape count becomes 2
    await page.locator('[data-slot="phone-selection-duplicate"]').tap();
    await expect.poll(() => readShapeCount(page)).toBe(2);

    // 6. Tap Copy, long-press empty canvas -> touch context menu opens -> tap Paste -> shape count becomes 3
    await page.locator('[data-slot="phone-selection-copy"]').tap();
    await page.waitForTimeout(120);
    await dispatchTouchHoldOnCanvas(page, 44, 140, 560);
    const touchMenu = page.locator('[data-slot="touch-long-press-menu"]');
    await expect(touchMenu).toBeVisible({ timeout: 5_000 });
    await touchMenu.getByRole('menuitem', { name: /Paste/i }).tap();
    await expect.poll(() => readShapeCount(page)).toBe(3);

    // 7. Re-select a shape (newly pasted shape is auto-selected!) -> More -> Lock
    await expect(page.locator('[data-slot="phone-selection-bar"]')).toBeVisible({ timeout: 5_000 });
    await page.locator('[data-slot="phone-selection-more"]').tap();
    await page.getByRole('menuitem', { name: /Lock/i }).tap();
    await page.waitForTimeout(150);

    // Tap the locked shape (try pasted center or sticky offset) to verify 48px Unlock Bar
    // First find where the locked shape sits by tapping center + offset where duplicate/paste landed
    let unlockVisible = await page.locator('[data-slot="locked-shape-unlock-bar"]').isVisible();
    if (!unlockVisible) {
      for (const pt of [
        { x: centerX + 56, y: centerY },
        { x: centerX + 36, y: centerY - 24 },
        { x: centerX + 24, y: centerY + 24 },
        { x: centerX, y: centerY },
        { x: 64, y: 160 },
      ]) {
        await page.touchscreen.tap(pt.x, pt.y);
        await page.waitForTimeout(120);
        if (await page.locator('[data-slot="locked-shape-unlock-bar"]').isVisible()) {
          unlockVisible = true;
          break;
        }
      }
    }
    expect(unlockVisible, 'Locked shape tap must reveal Locked Unlock Bar').toBe(true);
    const unlockBarBox = await page.locator('[data-slot="locked-shape-unlock-bar"]').boundingBox();
    expect(Math.round(unlockBarBox!.height)).toBe(48);

    // Tap Unlock -> returns to SelectionFloatingBar
    await page.locator('[data-slot="locked-shape-unlock-button"]').tap();
    await expect(page.locator('[data-slot="phone-selection-bar"]')).toBeVisible({ timeout: 5_000 });

    // 8. Tap Style -> Inspector Bottom Sheet (z-110) opens -> close returns to SelectionFloatingBar
    await page.locator('[data-slot="phone-selection-style"]').tap();
    const inspectorSheet = page.locator('[data-slot="inspector-bottom-sheet"]');
    await expect(inspectorSheet).toBeVisible({ timeout: 5_000 });
    const sheetZ = await inspectorSheet.evaluate((el) => Number(window.getComputedStyle(el).zIndex));
    expect(sheetZ).toBe(110);
    await inspectorSheet.getByRole('button', { name: /Close/i }).tap();
    await expect(inspectorSheet).not.toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[data-slot="phone-selection-bar"]')).toBeVisible({ timeout: 5_000 });

    // 9. Tap Delete -> shape count drops to 2 with Undo toast -> tap Topbar Undo -> restored to 3!
    await page.locator('[data-slot="phone-selection-delete"]').tap();
    await expect.poll(() => readShapeCount(page)).toBe(2);
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible({ timeout: 5_000 });
    await page.locator('[data-slot="compact-topbar"] button[aria-label*="Undo"]').tap();
    await expect.poll(() => readShapeCount(page)).toBe(3);
  });

  test('Gate 5: Touch Article Writing, Comments & 3-Way Visual Diff Closed Loop', async ({
    page,
  }, testInfo) => {
    const projectName = testInfo.project.name;
    const articleId = `art-g5-${randomUUID().slice(0, 6)}`;
    const baseShape = makeRectShape('g5-base', { x: -120, y: -80, text: 'Legacy Gateway' });
    const delShape = makeRectShape('g5-del', { x: -120, y: 90, text: 'Deprecated Proxy' });
    const { boardId } = await seedBoard({
      name: 'Gate 5 Loop Board',
      shapes: [baseShape, delShape, makeArticleShape('g5-art', articleId, 'Architecture Spec')],
      article: {
        articleId,
        title: 'Architecture Spec',
        text: 'Initial paragraph for mobile touch writing and AI rewrite checks.',
      },
    });
    await createComment(boardId, { x: -40, y: -30, body: 'Please review the touch hit area here.' });

    const draftId = await createDraft(boardId, {
      title: 'Phase 1 Visual Diff',
      summary: 'Refactored gateway node, added edge cache, and updated specification paragraphs.',
      shapes: [
        { ...baseShape, x: -90, y: -70, text: 'Edge Gateway v2' },
        makeRectShape('g5-add', { x: 110, y: 70, text: 'Redis Edge Cache' }),
      ],
      articleDiffs: [
        {
          articleId,
          baseTitle: 'Architecture Spec',
          title: 'Architecture Spec v2',
          baseMarkdown: '# Overview\n\nLegacy single-column layout notes.\n\n## Next\n\nManual sync.',
          draftMarkdown:
            '# Overview\n\nZero-collision 4-tier responsive workspace with 44px touch targets.\n\n## Next\n\nReal-time Yjs sync.',
        },
      ],
    });

    if (projectName === 'phone-390x844-touch') {
      // A. TipTap touch writing loop
      await openBoard(page, `/boards/${boardId}`);
      await page.locator('[data-slot="compact-tab-article"]').tap();
      const editor = page.locator('.ProseMirror').first();
      await expect(editor).toBeVisible({ timeout: 12_000 });
      await editor.tap();

      const kbBar = page.locator('[data-slot="article-touch-keyboard-bar"]');
      await expect(kbBar).toBeVisible({ timeout: 8_000 });
      const kbZ = await kbBar.evaluate((el) => Number(window.getComputedStyle(el).zIndex));
      expect(kbZ).toBe(120);

      // Desktop floating ArticleBubbleMenu must NOT appear
      await expect(page.locator('[data-slot="article-bubble-menu"]')).toHaveCount(0);

      // Tap ⋮⋮ block handle -> Block Action Bottom Sheet (z-120) opens
      const grip = page.locator('[data-slot="article-block-grip-button"]');
      await expect(grip).toBeVisible({ timeout: 5_000 });
      await grip.tap();
      const blockSheet = page.locator('[data-slot="article-block-action-sheet"]');
      await expect(blockSheet).toBeVisible({ timeout: 5_000 });
      expect(await blockSheet.evaluate((el) => Number(window.getComputedStyle(el).zIndex))).toBe(120);
      await blockSheet.getByRole('button', { name: /Close/i }).tap();
      await expect(blockSheet).not.toBeVisible();

      // Tap + button -> keyboard-avoiding Slash menu opens at z-120
      await editor.tap();
      await page.locator('[data-slot="kb-bar-insert-button"]').tap();
      const slashMenu = page.locator('[data-slot="article-slash-menu"]');
      await expect(slashMenu).toBeVisible({ timeout: 5_000 });
      expect(await slashMenu.evaluate((el) => Number(window.getComputedStyle(el).zIndex))).toBe(120);
      await page.keyboard.press('Escape');
      await expect(slashMenu).not.toBeVisible();

      // B. Comment Thread Bottom Sheet (65dvh, z-120, 16px reply input, zero standalone bottom-5 right-5 toggle)
      await page.locator('[data-slot="compact-tab-canvas"]').tap();
      await page.locator('[data-slot="phone-dock-comment"]').tap();
      const pin = page.locator('[data-slot="comment-pin-button"]').first();
      await expect(pin).toBeVisible({ timeout: 10_000 });
      await pin.tap();
      const threadSheet = page.locator('[data-slot="comment-thread-sheet"]');
      await expect(threadSheet).toBeVisible({ timeout: 5_000 });
      expect(await threadSheet.evaluate((el) => Number(window.getComputedStyle(el).zIndex))).toBe(120);
      const replyFontPx = await threadSheet
        .locator('[data-slot="comment-reply-textarea"]')
        .evaluate((el) => Number.parseFloat(window.getComputedStyle(el).fontSize));
      expect(replyFontPx).toBeGreaterThanOrEqual(16);
      // Verify zero standalone bottom-5 right-5 resolved toggle exists
      await expect(page.locator('.fixed.bottom-5.right-5')).toHaveCount(0);
      await threadSheet.getByRole('button', { name: /Close/i }).tap();

      // C. 3-Way Visual Diff Touch Loop
      await openBoard(page, `/boards/${boardId}?draft=${draftId}`);
      const banner = page.locator('[data-slot="draft-review-banner"]');
      await expect(banner).toBeVisible({ timeout: 10_000 });
      await expect(banner).toHaveAttribute('data-in-flow', 'true');

      const sheet = page.locator('[data-slot="draft-review-bottom-sheet"]');
      await expect(sheet).toBeVisible();
      await expect(sheet).toHaveAttribute('data-snap', 'peek');
      const sheetBox = await sheet.boundingBox();
      expect(sheetBox!.height).toBeLessThanOrEqual(84); // 68px peek exposes >80% canvas!

      // CanvasDiffOverlay frames have pointer-events: none (pass-through!)
      const framePE = await page
        .locator('[data-slot="diff-highlight-box"]')
        .first()
        .evaluate((el) => window.getComputedStyle(el).pointerEvents);
      expect(framePE).toBe('none');

      // Tapping + / ~ / - badge opens Phone bottom Diff comparison card (z-110)
      const badge = page.locator('[data-slot="diff-status-badge"]').first();
      await expect(badge).toBeVisible();
      await badge.tap();
      const diffCard = page.locator('[data-slot="canvas-diff-comparison-card"]');
      await expect(diffCard).toBeVisible({ timeout: 5_000 });
      expect(await diffCard.evaluate((el) => Number(window.getComputedStyle(el).zIndex))).toBe(110);
      await diffCard.locator('[data-slot="diff-card-close-button"]').tap();
      await expect(diffCard).not.toBeVisible();

      // Expand to Half -> tap Article diff item -> Fullscreen ArticleDiffView (z-130) -> Back returns to Half
      await page.locator('[data-slot="draft-sheet-header"]').tap({ position: { x: 100, y: 12 } });
      await expect(sheet).toHaveAttribute('data-snap', 'half');

      const artDiffBtn = page.locator('[data-slot="draft-article-open-button"]').first();
      await expect(artDiffBtn).toBeVisible();
      await artDiffBtn.tap();

      const fullscreenDiff = page.locator('[data-slot="article-diff-fullscreen"]');
      await expect(fullscreenDiff).toBeVisible({ timeout: 5_000 });
      expect(await fullscreenDiff.evaluate((el) => Number(window.getComputedStyle(el).zIndex))).toBe(130);

      await fullscreenDiff.locator('[data-slot="article-diff-back-button"]').tap();
      await expect(fullscreenDiff).not.toBeVisible();
      await expect(sheet).toHaveAttribute('data-snap', 'half');
    } else if (projectName === 'pad-portrait-768x1024-touch') {
      // Pad Portrait: Comment pin opens 4-way clamped 304px popover (z-120), zero standalone bottom-5 right-5 toggle
      await openBoard(page, `/boards/${boardId}`);
      await page.locator('[data-slot="toolbar-comment-pin-button"]').tap();
      const pin = page.locator('[data-slot="comment-pin-button"]').first();
      await expect(pin).toBeVisible({ timeout: 10_000 });
      await pin.tap();
      const popover = page.locator('[data-slot="comment-thread-popover"]');
      await expect(popover).toBeVisible({ timeout: 5_000 });
      const pBox = await popover.boundingBox();
      expect(pBox).not.toBeNull();
      expect(pBox!.x).toBeGreaterThanOrEqual(8);
      expect(pBox!.y).toBeGreaterThanOrEqual(56);
      expect(pBox!.x + pBox!.width).toBeLessThanOrEqual(768 - 8);
      expect(pBox!.y + pBox!.height).toBeLessThanOrEqual(1024 - 8);
      expect(await popover.evaluate((el) => Number(window.getComputedStyle(el).zIndex))).toBe(120);
      await expect(page.locator('.fixed.bottom-5.right-5')).toHaveCount(0);
    } else if (projectName === 'pad-landscape-1180x820-touch') {
      // Pad Landscape: Opening right BoardArticleSplitPane during Diff Review auto-collapses left DraftReviewDrawer to 44px rail
      await openBoard(page, `/boards/${boardId}?draft=${draftId}`);
      await expect(page.locator('[data-slot="draft-review-drawer"]')).toBeVisible({ timeout: 10_000 });
      await page.getByRole('button', { name: 'Article split view' }).tap();
      const rail = page.locator('[data-slot="draft-review-narrow-rail"]');
      await expect(rail).toBeVisible({ timeout: 8_000 });
      await expect(page.locator('[data-slot="board-article-split-pane"]')).toBeVisible();
      const railBox = await rail.boundingBox();
      expect(railBox).not.toBeNull();
      expect(Math.round(railBox!.width)).toBe(44);
    }
  });

  test('Gate 6: Strict Z-Index Scale Audit & Portal Collaborators Popover Check', async ({
    page,
    browser,
  }, testInfo) => {
    const projectName = testInfo.project.name;
    const articleId = `art-g6-${randomUUID().slice(0, 6)}`;
    const rectShape = makeRectShape('g6-rect', { x: -100, y: -60, text: 'Z-Index Audit' });
    const { boardId } = await seedBoard({
      name: 'Gate 6 Z-Index & Portal',
      shapes: [rectShape, makeArticleShape('g6-art', articleId, 'Portal Check Doc')],
      article: { articleId, title: 'Portal Check Doc', text: 'Audit content.' },
    });
    const draftId = await createDraft(boardId, {
      title: 'Gate 6 Diff',
      shapes: [{ ...rectShape, text: 'Z-Index Audit v2' }],
      articleDiffs: [
        {
          articleId,
          title: 'Portal Check Doc v2',
          baseMarkdown: 'Before',
          draftMarkdown: 'After',
        },
      ],
    });

    const bobCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: 'en-US',
    });
    await attachAuthBridge(bobCtx, PREMIUM_BOB);
    const bobPage = await bobCtx.newPage();

    try {
      await openBoard(page, `/boards/${boardId}`);
      await openBoard(bobPage, `/boards/${boardId}`);
      await assertStrictZIndexScale(page, `${projectName} canvas`);

      // On Pad Portrait & Pad Landscape, open Collaborators Popover and verify Body Portal @ z-120 below Topbar
      if (projectName !== 'phone-390x844-touch') {
        const trigger = page.locator('[data-slot="collaborators-avatar-stack"] > button');
        await expect(trigger).toBeVisible({ timeout: 10_000 });
        await trigger.tap();

        const popover = page.locator('[data-slot="collaborators-popover"]');
        await expect(popover).toBeVisible({ timeout: 5_000 });

        const portalCheck = await popover.evaluate((el) => {
          const topbar = document.querySelector(
            '[data-slot="compact-topbar"], [data-slot="pad-landscape-topbar"]',
          );
          const popRect = el.getBoundingClientRect();
          const topRect = topbar?.getBoundingClientRect();
          return {
            parentIsBody: el.parentElement === document.body,
            zIndex: Number(window.getComputedStyle(el).zIndex),
            top: popRect.top,
            bottom: popRect.bottom,
            left: popRect.left,
            right: popRect.right,
            topbarBottom: topRect ? topRect.bottom : 0,
            viewportW: window.innerWidth,
            viewportH: window.innerHeight,
          };
        });

        expect(portalCheck.parentIsBody, 'Collaborators popover must render via document.body Portal').toBe(true);
        expect(portalCheck.zIndex).toBe(120);
        expect(portalCheck.top).toBeGreaterThanOrEqual(portalCheck.topbarBottom);
        expect(portalCheck.left).toBeGreaterThanOrEqual(0);
        expect(portalCheck.right).toBeLessThanOrEqual(portalCheck.viewportW);
        expect(portalCheck.bottom).toBeLessThanOrEqual(portalCheck.viewportH);

        await assertStrictZIndexScale(page, `${projectName} collaborators popover open`);
      }

      // Check Diff Review state z-index scale as well
      await openBoard(page, `/boards/${boardId}?draft=${draftId}`);
      await expect(page.locator('[data-slot="draft-review-banner"]')).toBeVisible({ timeout: 10_000 });
      await assertStrictZIndexScale(page, `${projectName} diff review`);
    } finally {
      await bobCtx.close();
    }
  });

  test('Gate 7: Phone Standalone Article Compact Header, Instant New Article, Weak-Network Recovery & GPT Paste', async ({
    page,
  }, testInfo) => {
    const projectName = testInfo.project.name;

    await page.goto('/app?section=articles');
    const newBtn = page.getByRole('button', { name: /New article|新建文章/ }).first();
    await expect(newBtn).toBeVisible({ timeout: 15_000 });
    await newBtn.tap();

    const prose = page.locator('.ProseMirror').first();
    await expect(prose).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await assertNoHorizontalOverflow(page, `${projectName} standalone new article`);

    if (projectName === 'phone-390x844-touch') {
      const compactHeader = page.locator('[data-slot="phone-article-compact-header"]');
      await expect(compactHeader).toBeVisible();
      const headerBox = await compactHeader.boundingBox();
      expect(headerBox).not.toBeNull();
      expect(Math.round(headerBox!.height)).toBeLessThanOrEqual(56);

      await assertTouchTargetsAtLeast44(
        page,
        ['[data-slot="phone-article-compact-header"] button'],
        'phone standalone article compact header buttons',
      );

      // Verify title starts near top (<= 85px) rather than pushed down by desktop action stacks
      const titleInput = page.getByRole('textbox', { name: /Article title|文章标题/ });
      const titleBox = await titleInput.boundingBox();
      expect(titleBox).not.toBeNull();
      expect(Math.round(titleBox!.y)).toBeLessThanOrEqual(85);

      // Paste mobile HTML-wrapped ChatGPT Markdown and verify H3/H4, nested list, bold, inline code & codeBlock
      await prose.tap();
      await page.evaluate(() => {
        const md = [
          '### Mobile Paste Verification',
          '',
          '#### 1. Structured Formats',
          '',
          '1. **Copy button**: keeps `Markdown` blocks',
          '   - Nested sub-item preserved',
          '',
          '2. **Plain identifiers**: keeps user_billing_status intact',
          '',
          '```ts',
          'const ready = true;',
          '```',
        ].join('\n');
        const dt = new DataTransfer();
        dt.setData('text/plain', md);
        dt.setData('text/html', `<meta charset="utf-8"><span style="white-space: pre-wrap;">${md}</span>`);
        const evt = new ClipboardEvent('paste', {
          clipboardData: dt,
          bubbles: true,
          cancelable: true,
        });
        document.querySelector('.ProseMirror')?.dispatchEvent(evt);
      });

      await expect(prose.locator('h3')).toHaveText('Mobile Paste Verification');
      await expect(prose.locator('h4')).toHaveText('1. Structured Formats');
      await expect(prose.locator('ol ul li')).toHaveCount(1);
      await expect(prose.locator('strong')).toHaveCount(2);
      await expect(prose).toContainText('user_billing_status');

      // Simulate weak-network failure on PUT /articles/:id, edit title, reload, and verify zero content loss
      let blockPut = true;
      await page.route('**/articles/*', async (route) => {
        if (route.request().method() === 'PUT' && blockPut) {
          return route.fulfill({ status: 503, json: { error: 'Weak network' } });
        }
        return route.continue();
      });

      await titleInput.fill('Offline Mobile Draft');
      await page.waitForTimeout(1400);
      await page.reload();
      await expect(page.locator('.ProseMirror').first()).toBeVisible({ timeout: 5_000 });
      await expect(page.getByRole('textbox', { name: /Article title|文章标题/ })).toHaveValue('Offline Mobile Draft');
      await expect(page.locator('.ProseMirror h3')).toHaveText('Mobile Paste Verification');

      blockPut = false;
      await page.unroute('**/articles/*');
    }
  });
});
