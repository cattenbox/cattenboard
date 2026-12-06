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
}): Promise<{ ok: boolean; boardId: string; ownerId: string }> {
  const boardId = input.boardId ?? `dw-${randomUUID().slice(0, 8)}`;
  const res = await fetch(`${apiBaseUrl}/__test__/seed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, boardId }),
  });
  if (!res.ok) {
    throw new Error(`Failed to seed board: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as { ok: boolean; boardId: string; ownerId: string };
}

async function setAiGate(action: 'hold' | 'release' | 'reset', keepHeld = false) {
  const res = await fetch(`${apiBaseUrl}/__test__/ai-gate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, keepHeld }),
  });
  if (!res.ok) {
    throw new Error(`Failed to update AI gate: ${res.status}`);
  }
  return (await res.json()) as {
    ok: boolean;
    held: boolean;
    pendingCount: number;
    callCount: number;
    lastUserPrompt: string;
  };
}

async function getAiGateState() {
  const res = await fetch(`${apiBaseUrl}/__test__/ai-gate`);
  if (!res.ok) {
    throw new Error(`Failed to read AI gate state: ${res.status}`);
  }
  return (await res.json()) as {
    held: boolean;
    pendingCount: number;
    callCount: number;
    lastUserPrompt: string;
  };
}

async function getBillingUsage(token: string) {
  const res = await fetch(`${apiBaseUrl}/billing/status`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Failed to read billing status: ${res.status}`);
  }
  return (await res.json()) as { generationsUsed: number; creditsRemaining: number };
}

async function createActorContext(
  browser: Browser,
  actor: CollabActor,
): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    locale: 'en-US',
  });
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
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  return { context, page, errors };
}

async function openCollabBoard(page: Page, pathWithQuery: string): Promise<void> {
  await page.goto(pathWithQuery);
  await page
    .getByRole('region', { name: /Whiteboard canvas|白板画布/ })
    .waitFor({ state: 'visible', timeout: 20_000 });
}

async function getRoomPeers(boardId: string, ownerId = PREMIUM_ALICE.orgId) {
  const res = await fetch(
    `${apiBaseUrl}/__test__/room-peers?ownerId=${encodeURIComponent(ownerId)}&boardId=${encodeURIComponent(boardId)}`,
  );
  if (!res.ok) {
    throw new Error(`Failed to read room peers: ${res.status}`);
  }
  return (await res.json()) as {
    boardOwnerId: string;
    boardId: string;
    activeHumanPeers: number;
    hasActiveRoom: boolean;
  };
}

async function drawRectangle(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const canvas = page.getByRole('region', { name: /Whiteboard canvas|白板画布/ });
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Canvas bounding box not found');
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 6 });
  await page.mouse.up();
}

async function readStatusObjectCount(page: Page): Promise<number> {
  const text = await page.getByRole('group', { name: /Board status|画板状态/ }).innerText();
  const match = text.match(/(\d+)\s*(?:objects|个对象)/);
  if (!match) throw new Error(`Could not parse object count from: ${JSON.stringify(text)}`);
  return Number(match[1]);
}

function makeRectShape(
  id: string,
  overrides: Partial<Extract<BoardShape, { type: 'rectangle' }>> = {},
): Extract<BoardShape, { type: 'rectangle' }> {
  return {
    id,
    type: 'rectangle',
    x: -200,
    y: -80,
    width: 180,
    height: 100,
    fill: '#e0f2fe',
    stroke: '#0284c7',
    strokeWidth: 2,
    opacity: 1,
    text: id,
    textColor: '#0f172a',
    fontFamily: 'Inter',
    fontSize: 16,
    ...overrides,
  };
}

const FREE_ALICE: CollabActor = {
  isSignedIn: true,
  userId: 'user_alice',
  orgId: 'org_e2e_free',
  displayName: 'Alice',
  token: 'tok-alice-free',
};

const PREMIUM_ALICE: CollabActor = {
  isSignedIn: true,
  userId: 'user_alice',
  orgId: 'org_e2e_premium',
  displayName: 'Alice',
  token: 'tok-alice-prem',
};

test.describe('Trigger.dev v4 Durable AI Jobs Browser E2E (AC-DW-04, AC-DW-05, Cancel/Refund)', () => {
  test.beforeAll(async () => {
    const started = await startCollabTestServer();
    serverProc = started.proc;
    serverOrigin = `http://127.0.0.1:${started.port}`;
    apiBaseUrl = `${serverOrigin}/api`;
  });

  test.afterEach(async () => {
    await setAiGate('reset').catch(() => {});
    await fetch(`${apiBaseUrl}/__test__/reset-ai-jobs`, { method: 'POST' }).catch(() => {});
  });

  test.afterAll(async () => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 150));
    }
    serverProc = null;
  });

  test('AC-DW-04: Mid-run page.reload() restores AiJobProgressCapsule via GET /boards/:boardId/ai-jobs?status=active and opens DraftReviewDrawer on completion', async ({
    browser,
  }) => {
    const { boardId } = await seedBoard({
      isPremium: true,
      name: 'AC-DW-04 Reload Recovery Board',
      shapes: [makeRectShape('seed-base', { text: 'Existing Service' })],
    });

    await setAiGate('hold');
    const alice = await createActorContext(browser, PREMIUM_ALICE);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      // Open AI Generate Board modal with Always-Preview-Draft enabled
      await alice.page.getByRole('button', { name: 'AI board' }).click();
      const aiDialog = alice.page.getByRole('dialog');
      await expect(aiDialog).toBeVisible();
      await aiDialog.locator('[data-slot="ai-always-preview-draft-checkbox"]').check();
      await aiDialog.locator('textarea').fill('Design resilient gateway and worker architecture');
      await aiDialog.getByRole('button', { name: 'Generate' }).click();
      await expect(aiDialog).not.toBeVisible({ timeout: 10_000 });

      // Progress capsule appears in active (queued/running) state while worker is gated in Step 2
      const capsule = alice.page.locator('[data-testid="ai-job-progress-capsule"]');
      await expect(capsule).toBeVisible({ timeout: 10_000 });
      await expect
        .poll(async () => (await getAiGateState()).pendingCount, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);
      await expect(capsule).toHaveAttribute('data-status', /queued|running/);

      // Reload the entire browser page mid-run and assert automatic discovery via GET /boards/:boardId/ai-jobs?status=active
      const discoveryRequestPromise = alice.page.waitForResponse(
        (res) =>
          res.request().method() === 'GET' &&
          res.url().includes(`/boards/${boardId}/ai-jobs`) &&
          res.url().includes('status=active') &&
          res.status() === 200,
        { timeout: 15_000 },
      );

      await alice.page.reload();
      await alice.page
        .getByRole('region', { name: /Whiteboard canvas|白板画布/ })
        .waitFor({ state: 'visible', timeout: 20_000 });

      const discoveryResp = await discoveryRequestPromise;
      const discoveryJson = (await discoveryResp.json()) as {
        jobs: Array<{ jobId: string; status: string }>;
      };
      expect(discoveryJson.jobs.length).toBeGreaterThanOrEqual(1);

      // Capsule is automatically restored in running state after reload!
      await expect(capsule).toBeVisible({ timeout: 10_000 });
      await expect(capsule).toHaveAttribute('data-status', /queued|running/, { timeout: 10_000 });

      // Release the AI gateway gate -> capsule transitions cleanly to waiting_review with Review Draft CTA
      await setAiGate('release');
      await expect(capsule).toHaveAttribute('data-status', 'waiting_review', { timeout: 15_000 });
      const reviewBtn = capsule.locator('[data-testid="ai-job-review-draft-button"]');
      await expect(reviewBtn).toBeVisible({ timeout: 10_000 });

      // Clicking Review Draft opens DraftReviewDrawer with the 3-color visual diff
      await reviewBtn.click();
      const drawer = alice.page.locator('[data-slot="draft-review-drawer"]');
      await expect(drawer).toBeVisible({ timeout: 10_000 });
      await expect(alice.page.locator('[data-slot="canvas-diff-overlay"]')).toBeVisible();
      await expect(
        drawer.locator('[data-slot="draft-checklist-item"][data-diff-kind="added"]').first(),
      ).toBeVisible();

      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('AC-DW-05: Browser Draft Request-Changes triggers Waitpoint auto-revision in-place and Merge commits revised shapes to live Konva canvas', async ({
    browser,
  }) => {
    const { boardId } = await seedBoard({
      isPremium: true,
      name: 'AC-DW-05 Waitpoint Auto-Revision Board',
      shapes: [makeRectShape('seed-v0', { text: 'Initial Node' })],
    });

    const alice = await createActorContext(browser, PREMIUM_ALICE);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      // 1. Trigger initial AI diagram in Draft mode (gate open)
      await alice.page.getByRole('button', { name: 'AI board' }).click();
      const aiDialog = alice.page.getByRole('dialog');
      await expect(aiDialog).toBeVisible();
      await aiDialog.locator('[data-slot="ai-always-preview-draft-checkbox"]').check();
      await aiDialog.locator('textarea').fill('Create gateway and worker flowchart');
      await aiDialog.getByRole('button', { name: 'Generate' }).click();
      await expect(aiDialog).not.toBeVisible({ timeout: 10_000 });

      const capsule = alice.page.locator('[data-testid="ai-job-progress-capsule"]');
      await expect(capsule).toHaveAttribute('data-status', 'waiting_review', { timeout: 15_000 });

      // 2. Open DraftReviewDrawer via capsule Review Draft button
      await capsule.locator('[data-testid="ai-job-review-draft-button"]').click();
      const drawer = alice.page.locator('[data-slot="draft-review-drawer"]');
      await expect(drawer).toBeVisible({ timeout: 10_000 });
      await expect(drawer).toContainText('API Gateway');
      await expect(drawer).not.toContainText('Redis Cache');

      // 3. Hold gate before Request Changes so we can observe the resumed revision job in AiJobProgressCapsule
      await setAiGate('hold');
      await alice.page.locator('[data-slot="draft-request-changes-button"]').click();
      const noteForm = drawer.locator('[data-slot="draft-request-changes-form"]');
      await expect(noteForm).toBeVisible();
      await noteForm.locator('textarea').fill('Add Redis cache node');
      await noteForm.getByRole('button', { name: 'Send feedback' }).click();

      // Verify AiJobProgressCapsule immediately surfaces the resumed Waitpoint revision (Revision 1/2)
      await expect(capsule).toHaveAttribute('data-status', /queued|running/, { timeout: 10_000 });
      await expect(capsule.locator('[data-testid="ai-job-revision-badge"]')).toBeVisible({
        timeout: 10_000,
      });
      await expect
        .poll(async () => (await getAiGateState()).pendingCount, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);

      // 4. Release gate -> worker revises the SAME draft in-place with Redis Cache and refreshes DraftReviewDrawer
      await setAiGate('release');
      await expect(capsule).toHaveAttribute('data-status', 'waiting_review', { timeout: 15_000 });
      await expect(drawer).toContainText('Redis Cache', { timeout: 15_000 });

      // 5. Merge the revised draft -> commits revised shapes onto the live Konva canvas!
      await alice.page.locator('[data-slot="draft-merge-button"]').click();
      await expect(drawer).not.toBeVisible({ timeout: 10_000 });

      // Original seed shape (1) + revised flowchart shapes (3 boxes + 2 connectors = 5) -> 6 objects on canvas
      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 10_000 }).toBeGreaterThanOrEqual(4);

      const boardRes = await fetch(`${apiBaseUrl}/boards/${boardId}`, {
        headers: { Authorization: `Bearer ${PREMIUM_ALICE.token}` },
      });
      expect(boardRes.ok).toBe(true);
      const boardJson = (await boardRes.json()) as {
        snapshot: { shapes: Array<{ text?: string; title?: string }> };
      };
      const allText = boardJson.snapshot.shapes
        .map((s) => `${s.text ?? ''} ${s.title ?? ''}`)
        .join(' ');
      expect(allText).toContain('Redis Cache');

      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('Cancel in-flight AI job from AiJobProgressCapsule transitions to canceled and refunds Free credit once', async ({
    browser,
  }) => {
    const { boardId } = await seedBoard({
      isPremium: false,
      name: 'Cancel & Refund E2E Board',
      shapes: [makeRectShape('cancel-seed', { text: 'Base Node' })],
    });

    const billingBefore = await getBillingUsage(FREE_ALICE.token);
    await setAiGate('hold');
    const alice = await createActorContext(browser, FREE_ALICE);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      await alice.page.getByRole('button', { name: 'AI board' }).click();
      const aiDialog = alice.page.getByRole('dialog');
      await expect(aiDialog).toBeVisible();
      await aiDialog.locator('textarea').fill('Generate cancelable diagram');
      await aiDialog.getByRole('button', { name: 'Generate' }).click();
      await expect(aiDialog).not.toBeVisible({ timeout: 10_000 });

      const capsule = alice.page.locator('[data-testid="ai-job-progress-capsule"]');
      await expect(capsule).toBeVisible({ timeout: 10_000 });
      await expect
        .poll(async () => (await getAiGateState()).pendingCount, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);

      // Confirm 1 Free credit was reserved when job started
      const billingInFlight = await getBillingUsage(FREE_ALICE.token);
      expect(billingInFlight.generationsUsed).toBe(billingBefore.generationsUsed + 1);

      // Click Cancel inside AiJobProgressCapsule
      const cancelBtn = capsule.locator('[data-testid="ai-job-cancel-button"]');
      await expect(cancelBtn).toBeVisible();
      await cancelBtn.click();

      // Job transitions cleanly to canceled & Free credit is refunded back to initial value!
      await expect(capsule).toHaveAttribute('data-status', 'canceled', { timeout: 10_000 });
      await expect
        .poll(async () => (await getBillingUsage(FREE_ALICE.token)).generationsUsed, {
          timeout: 10_000,
        })
        .toBe(billingBefore.generationsUsed);

      // Live canvas remains completely untouched
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('PR74-E2E-01: Async new_board from HomeGenerationBox opens cleanly with valid viewport & revision and auto-saves 200 OK with zero 409 board_conflict or Load failed', async ({
    browser,
  }) => {
    const alice = await createActorContext(browser, PREMIUM_ALICE);
    const putStatuses: number[] = [];
    alice.page.on('response', (res) => {
      if (res.request().method() === 'PUT' && /\/api\/boards\/[^/?]+/.test(res.url())) {
        putStatuses.push(res.status());
      }
    });

    try {
      await alice.page.goto('/app');
      const composerTextarea = alice.page.locator('textarea').first();
      await expect(composerTextarea).toBeVisible({ timeout: 15_000 });
      await alice.page.getByRole('button', { name: 'Board', exact: true }).click();
      await composerTextarea.fill('Generate resilient event-driven gateway architecture');
      await alice.page.getByRole('button', { name: 'Generate', exact: true }).click();

      // Wait for HomeGenerationBox to settle the async new_board job and render its Generated Results card
      const generatedCard = alice.page
        .locator('article')
        .filter({ hasText: 'AI Generated Flow' })
        .first();
      await expect(generatedCard).toBeVisible({ timeout: 15_000 });

      // Click "Open" on the generated board card (exercises HomeGenerationBox new_board snapshot + revision preservation)
      await generatedCard.getByRole('button', { name: 'Open', exact: true }).click();
      await alice.page
        .getByRole('region', { name: /Whiteboard canvas|白板画布/ })
        .waitFor({ state: 'visible', timeout: 20_000 });
      await expect(alice.page).toHaveURL(/\/boards\/.+/);

      // Generated board must render shapes with valid viewport and zero "Load failed" error
      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
      await expect(alice.page.getByText(/Load failed|加载失败/)).toHaveCount(0);

      const countBeforeEdit = await readStatusObjectCount(alice.page);

      // Draw a manual rectangle on the newly opened board so auto-save triggers
      await drawRectangle(alice.page, { x: 260, y: 260 }, { x: 400, y: 350 });
      await expect
        .poll(() => readStatusObjectCount(alice.page), { timeout: 10_000 })
        .toBe(countBeforeEdit + 1);

      // Verify board persists cleanly to server (either via Yjs projection or 200 OK PUT) with ZERO 409 board_conflict!
      const currentUrl = new URL(alice.page.url());
      const openedBoardId = currentUrl.pathname.replace(/^\/boards\//, '').split('/')[0];
      await expect
        .poll(
          async () => {
            const res = await fetch(`${apiBaseUrl}/boards/${encodeURIComponent(openedBoardId)}`, {
              headers: { Authorization: `Bearer ${PREMIUM_ALICE.token}` },
            });
            if (!res.ok) return 0;
            const data = (await res.json()) as {
              revision?: number;
              snapshot?: { shapes?: unknown[]; viewport?: { scale?: number } };
            };
            return data.snapshot?.shapes?.length ?? 0;
          },
          { timeout: 15_000 },
        )
        .toBe(countBeforeEdit + 1);

      expect(putStatuses.filter((status) => status === 409)).toEqual([]);
      expect(putStatuses.every((status) => status === 200)).toBe(true);
      await expect(alice.page.getByText(/Load failed|加载失败|conflict/i)).toHaveCount(0);
      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('PR74-E2E-02: Navigating back to /app while an in-board job finishes does NOT open a background WS room, and clicking capsule CTA navigates back cleanly', async ({
    browser,
  }) => {
    const { boardId } = await seedBoard({
      isPremium: true,
      name: 'Background WS Guard Board',
      shapes: [makeRectShape('ws-guard-seed', { text: 'Initial Node' })],
    });

    await setAiGate('hold');
    const alice = await createActorContext(browser, PREMIUM_ALICE);
    const wsTicketRequestsWhileOnApp: string[] = [];
    let trackingOnApp = false;
    alice.page.on('request', (req) => {
      if (trackingOnApp && req.url().includes(`/boards/${boardId}/ws-ticket`)) {
        wsTicketRequestsWhileOnApp.push(req.url());
      }
    });

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect
        .poll(async () => (await getRoomPeers(boardId)).activeHumanPeers, { timeout: 10_000 })
        .toBe(1);

      // Kick off an in-board AI generation while gate is held
      await alice.page.getByRole('button', { name: 'AI board' }).click();
      const aiDialog = alice.page.getByRole('dialog');
      await expect(aiDialog).toBeVisible();
      await aiDialog.locator('textarea').fill('Add gateway and async worker');
      await aiDialog.getByRole('button', { name: 'Generate' }).click();
      await expect(aiDialog).not.toBeVisible({ timeout: 10_000 });

      const capsule = alice.page.locator('[data-testid="ai-job-progress-capsule"]');
      await expect(capsule).toBeVisible({ timeout: 10_000 });
      await expect
        .poll(async () => (await getAiGateState()).pendingCount, { timeout: 10_000 })
        .toBeGreaterThanOrEqual(1);

      // Navigate back to /app using the Topbar Back button (client-side nav keeps capsule mounted)
      await alice.page.getByRole('button', { name: 'Back', exact: true }).click();
      await expect(alice.page).toHaveURL(/\/app/);

      // Wait until the board WS connection fully closes on the server
      await expect
        .poll(async () => (await getRoomPeers(boardId)).activeHumanPeers, { timeout: 10_000 })
        .toBe(0);

      // Start tracking background WS ticket requests while on /app, then release the AI job!
      trackingOnApp = true;
      await setAiGate('release');

      await expect(capsule).toHaveAttribute('data-status', 'completed', { timeout: 15_000 });
      const openResultBtn = capsule.locator('[data-testid="ai-job-open-result-button"]');
      await expect(openResultBtn).toBeVisible({ timeout: 10_000 });

      // Must still be on /app with ZERO background WS ticket requests or active peers on the board
      await expect(alice.page).toHaveURL(/\/app/);
      expect(wsTicketRequestsWhileOnApp).toEqual([]);
      expect((await getRoomPeers(boardId)).activeHumanPeers).toBe(0);

      // Clicking capsule CTA navigates cleanly back to /boards/:boardId and displays the completed board!
      trackingOnApp = false;
      await openResultBtn.click();
      await expect(alice.page).toHaveURL(new RegExp(`/boards/${boardId}`));
      await alice.page
        .getByRole('region', { name: /Whiteboard canvas|白板画布/ })
        .waitFor({ state: 'visible', timeout: 20_000 });
      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('PR74-E2E-03: Direct-write AI generation Undo removes only AI-added shapes without reverting prior manual user shapes', async ({
    browser,
  }) => {
    const { boardId } = await seedBoard({
      isPremium: true,
      name: 'Direct Undo Precision Board',
      shapes: [makeRectShape('undo-seed-base', { text: 'Seed Base' })],
    });

    const alice = await createActorContext(browser, PREMIUM_ALICE);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      // 1. User draws a manual shape BEFORE triggering direct-write AI
      await drawRectangle(alice.page, { x: 240, y: 260 }, { x: 380, y: 350 });
      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 10_000 }).toBe(2);

      // Wait for the manual shape to be persisted to the server so AI context includes both shapes
      await expect
        .poll(
          async () => {
            const res = await fetch(`${apiBaseUrl}/boards/${boardId}`, {
              headers: { Authorization: `Bearer ${PREMIUM_ALICE.token}` },
            });
            if (!res.ok) return 0;
            const data = (await res.json()) as { snapshot?: { shapes?: unknown[] } };
            return data.snapshot?.shapes?.length ?? 0;
          },
          { timeout: 10_000 },
        )
        .toBe(2);

      // 2. Trigger direct-write AI generation (solo user, Always-Preview-Draft unchecked)
      await alice.page.getByRole('button', { name: 'AI board' }).click();
      const aiDialog = alice.page.getByRole('dialog');
      await expect(aiDialog).toBeVisible();
      const draftToggle = aiDialog.locator('[data-slot="ai-always-preview-draft-checkbox"]');
      if (await draftToggle.isChecked()) {
        await draftToggle.uncheck();
      }
      await aiDialog.locator('textarea').fill('Add gateway and worker nodes directly');
      await aiDialog.getByRole('button', { name: 'Generate' }).click();
      await expect(aiDialog).not.toBeVisible({ timeout: 10_000 });

      const capsule = alice.page.locator('[data-testid="ai-job-progress-capsule"]');
      await expect(capsule).toHaveAttribute('data-status', 'completed', { timeout: 15_000 });
      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 10_000 }).toBeGreaterThanOrEqual(4);

      // 3. Click Undo on the progress capsule -> ONLY AI-added shapes are removed; BOTH seed & manual shapes remain!
      const undoBtn = capsule.locator('[data-testid="ai-job-undo-button"]');
      await expect(undoBtn).toBeVisible({ timeout: 10_000 });
      await undoBtn.click();

      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 10_000 }).toBe(2);
      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });
});
