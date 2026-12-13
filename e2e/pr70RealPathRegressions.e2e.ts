import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { BoardRole, ShareLinkRole } from '../src/types/collaboration';
import type { BoardShape as CanvasShape, BoardSnapshot } from '../src/types';

type SeedResponse = {
  ok: boolean;
  boardId: string;
  ownerId: string;
  shareTokens: Partial<Record<ShareLinkRole, string>>;
};

type CollabActor = {
  isSignedIn: boolean;
  userId: string | null;
  orgId: string | null;
  displayName: string;
  token: string | null;
};

let serverProc: ChildProcess | null = null;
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
      reject(new Error(`Timed out waiting for collab test server.\nstdout: ${stdoutBuf}\nstderr: ${stderrBuf}`));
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
  ownerId?: string;
  isPremium?: boolean;
  name?: string;
  shapes?: CanvasShape[];
  article?: { articleId: string; title: string; text: string };
  shareLinkRoles?: ShareLinkRole[];
  members?: Array<{ userId?: string | null; email?: string | null; role: BoardRole }>;
  createCheckpoint?: boolean;
}): Promise<SeedResponse> {
  const boardId = input.boardId ?? `pr70-${randomUUID().slice(0, 8)}`;
  const res = await fetch(`${apiBaseUrl}/__test__/seed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...input, boardId }),
  });
  if (!res.ok) {
    throw new Error(`Failed to seed board: ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as SeedResponse;
}

async function createActorContext(
  browser: Browser,
  actor: CollabActor,
): Promise<{
  context: BrowserContext;
  page: Page;
  errors: string[];
  httpStatuses: Array<{ method: string; url: string; status: number }>;
}> {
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
  const httpStatuses: Array<{ method: string; url: string; status: number }> = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('response', (res) => {
    if (res.url().startsWith(apiBaseUrl)) {
      httpStatuses.push({
        method: res.request().method(),
        url: res.url(),
        status: res.status(),
      });
    }
  });
  return { context, page, errors, httpStatuses };
}

async function openCollabBoard(page: Page, pathWithQuery: string): Promise<void> {
  await page.goto(pathWithQuery);
  await page.getByRole('region', { name: 'Whiteboard canvas' }).waitFor({ state: 'visible', timeout: 20_000 });
}

async function readStatusObjectCount(page: Page): Promise<number> {
  const text = await page.getByRole('group', { name: 'Board status' }).innerText();
  const match = text.match(/(\d+)\s*(?:objects|个对象)/);
  if (!match) throw new Error(`Could not parse object count from: ${JSON.stringify(text)}`);
  return Number(match[1]);
}

const ACTORS = {
  aliceFree: {
    isSignedIn: true,
    userId: 'user_alice',
    orgId: 'org_e2e_free',
    displayName: 'Alice',
    token: 'tok-alice-free',
  },
  bobFree: {
    isSignedIn: true,
    userId: 'user_bob',
    orgId: 'org_e2e_free',
    displayName: 'Bob',
    token: 'tok-bob-free',
  },
  alicePrem: {
    isSignedIn: true,
    userId: 'user_alice',
    orgId: 'org_e2e_premium',
    displayName: 'Alice',
    token: 'tok-alice-prem',
  },
  bobPrem: {
    isSignedIn: true,
    userId: 'user_bob',
    orgId: 'org_e2e_premium',
    displayName: 'Bob',
    token: 'tok-bob-prem',
  },
  evePersonal: {
    isSignedIn: true,
    userId: 'user_eve',
    orgId: null,
    displayName: 'Eve',
    token: 'tok-eve-ext',
  },
  frankPersonal: {
    isSignedIn: true,
    userId: 'user_frank',
    orgId: null,
    displayName: 'Frank',
    token: 'tok-frank-ext',
  },
};

test.describe('PR #70 Real-Path Full-Stack Regressions', () => {
  test.beforeAll(async () => {
    const started = await startCollabTestServer();
    serverProc = started.proc;
    apiBaseUrl = `http://127.0.0.1:${started.port}/api`;
  });

  test.afterAll(async () => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 150));
    }
    serverProc = null;
  });

  test('E2E-R1: New board and template board shapes survive openBoardById 404 and persist cleanly', async ({ browser }) => {
    const { boardId: startBoardId } = await seedBoard({ name: 'Starter Board' });
    const alice = await createActorContext(browser, ACTORS.aliceFree);

    try {
      await openCollabBoard(alice.page, `/boards/${startBoardId}`);
      await expect(alice.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(1, { timeout: 10_000 });

      // 1. Create a brand-new board via Topbar More actions -> New
      await alice.page.getByRole('button', { name: 'More actions', exact: true }).click();
      await alice.page.getByRole('menuitem', { name: 'New', exact: true }).click();
      await expect(alice.page).not.toHaveURL(new RegExp(`/boards/${startBoardId}$`), { timeout: 10_000 });

      const newBoardUrl = new URL(alice.page.url());
      const newBoardId = newBoardUrl.pathname.replace('/boards/', '');
      expect(newBoardId).not.toBe(startBoardId);

      // Draw a shape immediately on the brand-new unsaved board
      await alice.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await alice.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 420, y: 320 } });
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      // Wait > 700ms to confirm openBoardById 404 does NOT wipe local shapes
      await alice.page.waitForTimeout(750);
      expect(await readStatusObjectCount(alice.page)).toBe(1);

      // Verify board persists cleanly to server (either via autosave or explicit Save)
      await expect
        .poll(
          async () => {
            const res = await fetch(`${apiBaseUrl}/boards/${encodeURIComponent(newBoardId)}`, {
              headers: { Authorization: `Bearer ${ACTORS.aliceFree.token}` },
            });
            if (!res.ok) return 0;
            const data = (await res.json()) as { snapshot?: BoardSnapshot };
            return data.snapshot?.shapes.length ?? 0;
          },
          { timeout: 10_000 },
        )
        .toBe(1);

      // 2. Create a Template board via More actions -> Templates -> pick first template
      await alice.page.getByRole('button', { name: 'More actions', exact: true }).click();
      await alice.page.getByRole('menuitem', { name: 'Templates', exact: true }).click();
      const templateDialog = alice.page.getByRole('dialog');
      await expect(templateDialog).toBeVisible({ timeout: 5_000 });
      await templateDialog.getByRole('button', { name: 'Use template' }).first().click();

      await expect(alice.page).not.toHaveURL(new RegExp(`/boards/${newBoardId}$`), { timeout: 10_000 });
      const tplShapeCountBefore = await readStatusObjectCount(alice.page);
      expect(tplShapeCountBefore).toBeGreaterThan(0);

      // Wait > 700ms: template shapes must NOT be wiped by openBoardById 404!
      await alice.page.waitForTimeout(750);
      expect(await readStatusObjectCount(alice.page)).toBe(tplShapeCountBefore);

      const tplBoardId = new URL(alice.page.url()).pathname.replace('/boards/', '');
      await expect
        .poll(
          async () => {
            const res = await fetch(`${apiBaseUrl}/boards/${encodeURIComponent(tplBoardId)}`, {
              headers: { Authorization: `Bearer ${ACTORS.aliceFree.token}` },
            });
            if (!res.ok) return 0;
            const data = (await res.json()) as { snapshot?: BoardSnapshot };
            return data.snapshot?.shapes.length ?? 0;
          },
          { timeout: 10_000 },
        )
        .toBe(tplShapeCountBefore);

      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('E2E-R2: Cross-org shared board works for personal user with zero 403 and no workspaceId pollution', async ({ browser }) => {
    const seedShapes: CanvasShape[] = [
      {
        id: 'org-shape-1',
        type: 'rectangle',
        x: -160,
        y: -80,
        width: 150,
        height: 90,
        fill: '#fef3c7',
        stroke: '#d97706',
        strokeWidth: 2,
        opacity: 1,
        text: 'Org Alpha Card',
        textColor: '#0f172a',
        fontFamily: 'Inter',
        fontSize: 16,
      },
    ];

    const { boardId, ownerId } = await seedBoard({
      isPremium: true,
      name: 'Org Alpha Shared Board',
      shapes: seedShapes,
      members: [{ userId: 'user_eve', email: 'eve@external.test', role: 'editor' }],
      createCheckpoint: true,
    });

    // 1. Verify /api/boards/shared-with-me lists the org board for personal user Eve
    const sharedListRes = await fetch(`${apiBaseUrl}/boards/shared-with-me?workspaceId=default`, {
      headers: { Authorization: `Bearer ${ACTORS.evePersonal.token}` },
    });
    expect(sharedListRes.status).toBe(200);
    const sharedListBody = (await sharedListRes.json()) as {
      boards: Array<{ boardId: string; boardOwnerId: string; role: string }>;
    };
    expect(sharedListBody.boards.some((b) => b.boardId === boardId && b.boardOwnerId === ownerId && b.role === 'editor')).toBe(true);

    const alice = await createActorContext(browser, ACTORS.alicePrem);
    const eve = await createActorContext(browser, ACTORS.evePersonal);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(eve.page, `/boards/${boardId}?owner=${encodeURIComponent(ownerId)}`);

      // Eve connects cleanly in editing mode and sees the seeded shape
      await expect.poll(() => readStatusObjectCount(eve.page), { timeout: 10_000 }).toBe(1);
      await expect(eve.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(2, { timeout: 10_000 });
      await expect(eve.page.locator('[data-slot="readonly-seat-banner"]')).toHaveCount(0);

      // Eve draws a shape -> synced to Alice over WS
      await eve.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await eve.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 640, y: 320 } });
      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 5_000 }).toBe(2);

      // Eve opens Version History drawer -> loads checkpoints cleanly (zero 403!)
      await eve.page.getByRole('button', { name: 'More actions', exact: true }).click();
      await eve.page.getByRole('menuitem', { name: 'Version history', exact: true }).click();
      await expect(eve.page.getByText('Initial Seed')).toBeVisible({ timeout: 5_000 });
      await eve.page.keyboard.press('Escape');

      // Eve places a comment on the cross-org board -> zero 403!
      await eve.page.locator('[data-slot="toolbar-comment-pin-button"]').click();
      await eve.page.mouse.click(540, 360);
      await eve.page.getByPlaceholder('Write a comment...').fill('Cross-org editor comment');
      await eve.page.getByRole('button', { name: 'Post', exact: true }).click();
      await expect(eve.page.getByText('Cross-org editor comment')).toBeVisible({ timeout: 5_000 });

      // Eve creates a new personal board afterwards -> personal workspaceId ('default') MUST NOT be polluted with org_e2e_premium!
      await eve.page.getByRole('button', { name: 'More actions', exact: true }).click();
      await eve.page.getByRole('menuitem', { name: 'New', exact: true }).click();
      await expect(eve.page).not.toHaveURL(new RegExp(`/boards/${boardId}`), { timeout: 10_000 });
      const personalBoardId = new URL(eve.page.url()).pathname.replace('/boards/', '');
      await eve.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await eve.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 420, y: 320 } });

      await expect
        .poll(
          async () => {
            const res = await fetch(`${apiBaseUrl}/boards/${encodeURIComponent(personalBoardId)}`, {
              headers: { Authorization: `Bearer ${ACTORS.evePersonal.token}` },
            });
            return res.status;
          },
          { timeout: 10_000 },
        )
        .toBe(200);

      // Assert ZERO 403 responses across Eve's entire session!
      const forbiddenResponses = eve.httpStatuses.filter((r) => r.status === 403);
      expect(forbiddenResponses).toEqual([]);
      expect(eve.errors).toEqual([]);
      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await eve.context.close();
    }
  });

  test('E2E-R3: Opening Share Modal after collaborative WS edits invites collaborator and enables link with zero 409', async ({ browser }) => {
    const { boardId } = await seedBoard({ isPremium: true, name: 'Zero 409 Share Board' });
    const alice = await createActorContext(browser, ACTORS.alicePrem);
    const bob = await createActorContext(browser, ACTORS.bobPrem);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);
      await expect(alice.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(2, { timeout: 10_000 });

      // Both Alice and Bob edit shapes over WS
      await alice.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await alice.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 340, y: 280 } });
      await bob.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await bob.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 640, y: 280 } });

      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 5_000 }).toBe(2);

      // Wait for Yjs debounced projection to bump boards.revision > 1 on the server
      await expect
        .poll(
          async () => {
            const res = await fetch(`${apiBaseUrl}/boards/${encodeURIComponent(boardId)}`, {
              headers: { Authorization: `Bearer ${ACTORS.alicePrem.token}` },
            });
            if (!res.ok) return 0;
            const data = (await res.json()) as { revision?: number };
            return data.revision ?? 0;
          },
          { timeout: 5_000 },
        )
        .toBeGreaterThan(1);

      // Alice opens Share Modal -> invites User C -> enables Viewer link -> ZERO 409!
      await alice.page.getByRole('button', { name: 'Share', exact: true }).click();
      const modal = alice.page.locator('[data-slot="collaboration-share-modal"]');
      await expect(modal).toBeVisible({ timeout: 5_000 });

      await modal.getByPlaceholder('Enter collaborator email…').fill('grace@external.test');
      await modal.locator('[data-slot="invite-collaborator-submit"]').click();
      await expect(modal.locator('[data-slot="collaborator-member-item"]').filter({ hasText: 'grace@external.test' })).toBeVisible({ timeout: 5_000 });

      await modal.locator('[data-slot="tab-share-links"]').click();
      const viewerCard = modal.locator('[data-slot="tiered-share-link-card"][data-level="viewer"]');
      await viewerCard.getByRole('switch').click();
      await expect(viewerCard.locator('input[readonly]')).toBeVisible({ timeout: 5_000 });

      // Assert ZERO 409 Conflict responses!
      const conflictResponses = alice.httpStatuses.filter((r) => r.status === 409);
      expect(conflictResponses).toEqual([]);
      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });

  test('E2E-R4: Concurrent drag isolation preserves remote shapes and personal Undo only reverts local move', async ({ browser }) => {
    const shapeA: CanvasShape = {
      id: 'drag-shape-a',
      type: 'rectangle',
      x: -140,
      y: -60,
      width: 160,
      height: 100,
      fill: '#dbeafe',
      stroke: '#2563eb',
      strokeWidth: 2,
      opacity: 1,
      text: 'Shape A',
      textColor: '#0f172a',
      fontFamily: 'Inter',
      fontSize: 16,
    };

    const { boardId } = await seedBoard({
      name: 'Concurrent Drag Isolation Board',
      shapes: [shapeA],
    });

    const alice = await createActorContext(browser, ACTORS.aliceFree);
    const bob = await createActorContext(browser, ACTORS.bobFree);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(1);
      await expect(alice.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(2, { timeout: 10_000 });

      // Viewport seeded at { scale: 1, position: { x: 580, y: 424 } }.
      // Shape A is at world (-140..-140+160, -60..-60+100) => screen center (520, 414).
      const startX = 520;
      const startY = 414;
      const dropX = 680;
      const dropY = 474;

      // Alice begins dragging Shape A and HOLDS mid-drag!
      await alice.page.mouse.move(startX, startY);
      await alice.page.mouse.down();
      await alice.page.mouse.move(dropX, dropY, { steps: 6 });

      // While Alice holds mid-drag, Bob adds Shape B!
      await bob.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await bob.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 260, y: 240 } });
      await expect.poll(() => readStatusObjectCount(bob.page), { timeout: 5_000 }).toBe(2);

      // Alice drops Shape A!
      await alice.page.mouse.up();

      // BOTH browsers MUST have 2 shapes (Bob's Shape B was NOT clobbered!)
      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 5_000 }).toBe(2);
      await expect.poll(() => readStatusObjectCount(bob.page), { timeout: 5_000 }).toBe(2);

      // Flush & verify on server that Shape A actually moved AND Shape B exists
      const getServerShapes = async (): Promise<CanvasShape[]> => {
        await fetch(`${apiBaseUrl}/boards/${encodeURIComponent(boardId)}/flush`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ACTORS.aliceFree.token}`,
          },
          body: JSON.stringify({}),
        });
        const res = await fetch(`${apiBaseUrl}/boards/${encodeURIComponent(boardId)}`, {
          headers: { Authorization: `Bearer ${ACTORS.aliceFree.token}` },
        });
        const data = (await res.json()) as { snapshot: BoardSnapshot };
        return data.snapshot.shapes;
      };

      await expect
        .poll(async () => {
          const shapes = await getServerShapes();
          const a = shapes.find((s) => s.id === 'drag-shape-a');
          return shapes.length === 2 && a && 'x' in a ? Math.round(a.x) : -9999;
        }, { timeout: 5_000 })
        .toBeGreaterThan(-40);

      // Alice triggers Undo -> ONLY Shape A's move is undone; Bob's Shape B remains intact (2 shapes total)!
      await alice.page.getByRole('button', { name: 'Undo', exact: true }).click();

      await expect
        .poll(async () => {
          const shapes = await getServerShapes();
          const a = shapes.find((s) => s.id === 'drag-shape-a');
          return shapes.length === 2 && a && 'x' in a ? Math.round(a.x) : -9999;
        }, { timeout: 5_000 })
        .toBe(-140);

      expect(await readStatusObjectCount(alice.page)).toBe(2);
      expect(await readStatusObjectCount(bob.page)).toBe(2);
      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });

  test('E2E-R5: Commenter places pin via Toolbar UI, Viewer is locked down, and Owner deletes Commenter root comment live', async ({ browser }) => {
    const { boardId, ownerId, shareTokens } = await seedBoard({
      isPremium: true,
      name: 'Comment RBAC Board',
      shareLinkRoles: ['commenter'],
      members: [{ userId: 'user_frank', email: 'frank@external.test', role: 'viewer' }],
    });

    const alice = await createActorContext(browser, ACTORS.alicePrem);
    const eveCommenter = await createActorContext(browser, ACTORS.evePersonal);
    const frankViewer = await createActorContext(browser, ACTORS.frankPersonal);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await eveCommenter.page.goto(`/share/${shareTokens.commenter}`);
      await eveCommenter.page.getByRole('region', { name: 'Whiteboard canvas' }).waitFor({ state: 'visible', timeout: 20_000 });
      await openCollabBoard(frankViewer.page, `/boards/${boardId}?owner=${encodeURIComponent(ownerId)}`);

      await expect(eveCommenter.page.locator('[data-slot="readonly-seat-banner"][data-mode="commenter"]')).toBeVisible({ timeout: 10_000 });
      await expect(frankViewer.page.locator('[data-slot="readonly-seat-banner"][data-mode="viewer"]')).toBeVisible({ timeout: 10_000 });

      // Viewer must NOT see the toolbar Comment Pin button; Commenter MUST see it!
      await expect(frankViewer.page.locator('[data-slot="toolbar-comment-pin-button"]')).toHaveCount(0);
      await expect(eveCommenter.page.locator('[data-slot="toolbar-comment-pin-button"]')).toBeVisible();

      // Enable comment visibility on Alice and Frank
      await alice.page.getByRole('button', { name: 'More actions', exact: true }).click();
      await alice.page.getByRole('menuitem', { name: 'Pin comments', exact: true }).click();
      await frankViewer.page.getByRole('button', { name: 'More actions', exact: true }).click();
      await frankViewer.page.getByRole('menuitem', { name: 'Pin comments', exact: true }).click();

      // Commenter clicks Toolbar Comment Pin button and places a pin comment on canvas!
      await eveCommenter.page.locator('[data-slot="toolbar-comment-pin-button"]').click();
      await eveCommenter.page.mouse.click(540, 380);
      await eveCommenter.page.getByPlaceholder('Write a comment...').fill('Commenter pin from Toolbar UI');
      await eveCommenter.page.getByRole('button', { name: 'Post', exact: true }).click();

      // Pin #1 appears LIVE on Alice's and Frank's screens!
      const alicePin = alice.page.getByRole('button', { name: 'Comments #1' });
      const frankPin = frankViewer.page.getByRole('button', { name: 'Comments #1' });
      await expect(alicePin).toBeVisible({ timeout: 5_000 });
      await expect(frankPin).toBeVisible({ timeout: 5_000 });

      // Frank (viewer) clicks pin #1 -> sees body & view-only notice, ZERO reply textarea or delete button!
      await frankPin.click();
      await expect(frankViewer.page.getByText('Commenter pin from Toolbar UI')).toBeVisible();
      await expect(frankViewer.page.getByPlaceholder('Write a comment...')).toHaveCount(0);
      await expect(frankViewer.page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);

      // Alice (owner) clicks pin #1 and deletes Eve's root comment!
      await alicePin.click();
      await expect(alice.page.getByText('Commenter pin from Toolbar UI')).toBeVisible();
      await alice.page.getByRole('button', { name: 'Delete', exact: true }).click();

      // Pin #1 disappears LIVE on Alice, Eve, and Frank without resurrection!
      await expect(alice.page.getByRole('button', { name: 'Comments #1' })).toHaveCount(0, { timeout: 5_000 });
      await expect(eveCommenter.page.getByRole('button', { name: 'Comments #1' })).toHaveCount(0, { timeout: 5_000 });
      await expect(frankViewer.page.getByRole('button', { name: 'Comments #1' })).toHaveCount(0, { timeout: 5_000 });

      await alice.page.waitForTimeout(400);
      await expect(alice.page.getByRole('button', { name: 'Comments #1' })).toHaveCount(0);

      expect(alice.errors).toEqual([]);
      expect(eveCommenter.errors).toEqual([]);
      expect(frankViewer.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await eveCommenter.context.close();
      await frankViewer.context.close();
    }
  });

  test('E2E-R6: Split-pane new collaborative article persists via Yjs projection and blocks cross-board article IDOR', async ({ browser }) => {
    const { boardId: board1, ownerId } = await seedBoard({
      name: 'Article Sync Board 1',
      members: [{ userId: 'user_eve', email: 'eve@external.test', role: 'editor' }],
    });
    const secretArticleId = `secret-art-${randomUUID().slice(0, 8)}`;
    await seedBoard({
      name: 'Other Private Board 2',
      article: {
        articleId: secretArticleId,
        title: 'Top Secret Board 2 Doc',
        text: 'Confidential content belonging only to Board 2',
      },
    });

    const alice = await createActorContext(browser, ACTORS.aliceFree);

    try {
      await openCollabBoard(alice.page, `/boards/${board1}`);
      await expect(alice.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(1, { timeout: 10_000 });

      // Open split-pane article view and create a brand-new article
      await alice.page.getByRole('button', { name: 'Article split view', exact: true }).click();
      const splitAside = alice.page.locator('aside[aria-label="Article split view"]');
      await expect(splitAside).toBeVisible({ timeout: 5_000 });

      await splitAside.getByRole('button', { name: 'New article', exact: true }).click();
      const newArticleId = await splitAside.locator('select[aria-label="Articles"]').inputValue();
      expect(newArticleId.length).toBeGreaterThan(0);

      // Type title and collaborative ProseMirror content
      const titleInput = splitAside.locator('textarea').first();
      await titleInput.fill('Collab Projected Article');
      const editor = splitAside.locator('.ProseMirror');
      await editor.click();
      await alice.page.keyboard.type('Synced cleanly over 0x02 Yjs frame');

      // Flush board room to persist article projection immediately
      const flushRes = await fetch(`${apiBaseUrl}/boards/${encodeURIComponent(board1)}/flush`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ACTORS.aliceFree.token}`,
        },
        body: JSON.stringify({}),
      });
      expect(flushRes.status).toBe(200);

      // GET /articles/:id?boardId=board1&owner=... returns 200 with synced title & content!
      await expect
        .poll(
          async () => {
            const res = await fetch(
              `${apiBaseUrl}/articles/${encodeURIComponent(newArticleId)}?boardId=${encodeURIComponent(board1)}&owner=${encodeURIComponent(ownerId)}`,
              {
                headers: { Authorization: `Bearer ${ACTORS.aliceFree.token}` },
              },
            );
            if (!res.ok) return '';
            const data = (await res.json()) as {
              article?: { title?: string; html?: string; boardId?: string | null };
            };
            return `${data.article?.boardId ?? ''}|${data.article?.title ?? ''}|${data.article?.html ?? ''}`;
          },
          { timeout: 5_000 },
        )
        .toContain(`${board1}|Collab Projected Article|`);

      const persistedRes = await fetch(
        `${apiBaseUrl}/articles/${encodeURIComponent(newArticleId)}?boardId=${encodeURIComponent(board1)}&owner=${encodeURIComponent(ownerId)}`,
        { headers: { Authorization: `Bearer ${ACTORS.aliceFree.token}` } },
      );
      expect(persistedRes.status).toBe(200);
      const persistedData = (await persistedRes.json()) as { article: { html: string; boardId: string } };
      expect(persistedData.article.boardId).toBe(board1);
      expect(persistedData.article.html).toContain('Synced cleanly over 0x02 Yjs frame');

      // Invited Board 1 collaborator Eve CAN read Board 1's projected article (200),
      // but CANNOT read Board 2's secret article by spoofing ?boardId=board1 (403 IDOR block)!
      const eveBoard1ArtRes = await fetch(
        `${apiBaseUrl}/articles/${encodeURIComponent(newArticleId)}?boardId=${encodeURIComponent(board1)}&owner=${encodeURIComponent(ownerId)}`,
        { headers: { Authorization: `Bearer ${ACTORS.evePersonal.token}` } },
      );
      expect(eveBoard1ArtRes.status).toBe(200);

      const idorRes = await fetch(
        `${apiBaseUrl}/articles/${encodeURIComponent(secretArticleId)}?boardId=${encodeURIComponent(board1)}&owner=${encodeURIComponent(ownerId)}`,
        { headers: { Authorization: `Bearer ${ACTORS.evePersonal.token}` } },
      );
      expect(idorRes.status).toBe(403);

      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });
});
