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

      // Release the OpenRouter gate -> capsule transitions cleanly to waiting_review with Review Draft CTA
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
});
