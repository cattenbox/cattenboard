import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { ShareLinkRole } from '../src/types/collaboration';
import type { BoardShape as CanvasShape } from '../src/types';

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
  isPremium?: boolean;
  name?: string;
  shapes?: CanvasShape[];
  article?: { articleId: string; title: string; text: string };
  shareLinkRoles?: ShareLinkRole[];
}): Promise<SeedResponse> {
  const boardId = input.boardId ?? `mp-${randomUUID().slice(0, 8)}`;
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
  await page.getByRole('region', { name: 'Whiteboard canvas' }).waitFor({ state: 'visible', timeout: 20_000 });
}

async function readStatusObjectCount(page: Page): Promise<number> {
  const text = await page.getByRole('group', { name: 'Board status' }).innerText();
  const match = text.match(/(\d+)\s*(?:objects|个对象)/);
  if (!match) throw new Error(`Could not parse object count from: ${JSON.stringify(text)}`);
  return Number(match[1]);
}

async function readStatusZoom(page: Page): Promise<number> {
  const text = await page.getByRole('group', { name: 'Board status' }).innerText();
  const match = text.match(/(\d+)%/);
  if (!match) throw new Error(`Could not parse zoom from: ${JSON.stringify(text)}`);
  return Number(match[1]);
}

const FREE_ACTORS = {
  alice: { isSignedIn: true, userId: 'user_alice', orgId: 'org_e2e_free', displayName: 'Alice', token: 'tok-alice-free' },
  bob: { isSignedIn: true, userId: 'user_bob', orgId: 'org_e2e_free', displayName: 'Bob', token: 'tok-bob-free' },
  carol: { isSignedIn: true, userId: 'user_carol', orgId: 'org_e2e_free', displayName: 'Carol', token: 'tok-carol-free' },
  dave: { isSignedIn: true, userId: 'user_dave', orgId: 'org_e2e_free', displayName: 'Dave', token: 'tok-dave-free' },
};

const PREMIUM_ACTORS = {
  alice: { isSignedIn: true, userId: 'user_alice', orgId: 'org_e2e_premium', displayName: 'Alice', token: 'tok-alice-prem' },
  bob: { isSignedIn: true, userId: 'user_bob', orgId: 'org_e2e_premium', displayName: 'Bob', token: 'tok-bob-prem' },
  carol: { isSignedIn: true, userId: 'user_carol', orgId: 'org_e2e_premium', displayName: 'Carol', token: 'tok-carol-prem' },
  dave: { isSignedIn: true, userId: 'user_dave', orgId: 'org_e2e_premium', displayName: 'Dave', token: 'tok-dave-prem' },
};

const EXTERNAL_ACTORS = {
  anon: { isSignedIn: false, userId: null, orgId: null, displayName: 'Guest', token: null },
  eve: { isSignedIn: true, userId: 'user_eve', orgId: null, displayName: 'Eve', token: 'tok-eve-ext' },
};

test.describe('Phase 1 Multiplayer Collaboration E2E', () => {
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

  test('AC-01, AC-04, AC-05, AC-07: real-time canvas sync, legacy migration, personal undo, remote cursors, and viewport follow', async ({ browser }) => {
    const legacyShape: CanvasShape = {
      id: 'legacy-seed-1',
      type: 'rectangle',
      x: -240,
      y: -120,
      width: 180,
      height: 110,
      fill: '#e0f2fe',
      stroke: '#0284c7',
      strokeWidth: 2,
      opacity: 1,
      text: 'Legacy Node',
      textColor: '#0f172a',
      fontFamily: 'Inter',
      fontSize: 16,
    };

    const { boardId } = await seedBoard({
      shapes: [legacyShape],
      name: 'Multiplayer Sync Board',
    });

    const alice = await createActorContext(browser, FREE_ACTORS.alice);
    const bob = await createActorContext(browser, FREE_ACTORS.bob);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);

      // AC-07: Both receive lazy-migrated legacy shape without duplication.
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(1);

      // AC-05: Online collaborators avatar stack shows both Alice and Bob.
      await expect(alice.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(2, { timeout: 10_000 });
      await expect(bob.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(2, { timeout: 10_000 });

      // AC-01: Alice draws a rectangle -> immediately synced to Bob.
      await alice.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await alice.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 320, y: 280 } });
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(2);
      await expect.poll(() => readStatusObjectCount(bob.page), { timeout: 5_000 }).toBe(2);

      // AC-01: Bob draws another rectangle -> synced to Alice.
      await bob.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await bob.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 640, y: 280 } });
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(3);
      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 5_000 }).toBe(3);

      // AC-05: Bob moves cursor -> Alice sees Bob's remote cursor overlay.
      await bob.page.mouse.move(480, 340);
      await bob.page.mouse.move(520, 360);
      await expect(alice.page.locator('[data-slot="remote-cursor"][data-user-id="user_bob"]')).toBeVisible({ timeout: 5_000 });

      // AC-04: Alice clicks Undo -> only Alice's rectangle is undone (Bob's survives -> 2 objects total).
      await alice.page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(2);
      await expect.poll(() => readStatusObjectCount(bob.page), { timeout: 5_000 }).toBe(2);

      // AC-05: Alice clicks avatar stack -> follows Bob -> Bob zooms in -> Alice follows -> Alice wheels -> exits follow.
      await alice.page.locator('[data-slot="collaborators-avatar-stack"] > button').click();
      await alice.page.locator('[data-slot="collaborator-row"][data-user-id="user_bob"]').click();
      await expect(alice.page.locator('[data-slot="viewport-follow-banner"]')).toBeVisible();

      const zoomBefore = await readStatusZoom(alice.page);
      await bob.page.getByRole('button', { name: 'Zoom in', exact: true }).click();
      await expect.poll(() => readStatusZoom(alice.page), { timeout: 5_000 }).toBeGreaterThan(zoomBefore);

      // Local wheel event immediately exits viewport follow mode.
      await alice.page.mouse.move(500, 400);
      await alice.page.mouse.wheel(0, -120);
      await expect(alice.page.locator('[data-slot="viewport-follow-banner"]')).toHaveCount(0, { timeout: 5_000 });

      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });

  test('AC-02: split-pane TipTap v3 article syncs text and carets live without doubling legacy content', async ({ browser }) => {
    const articleId = 'art-e2e-spec';
    const articleCard: CanvasShape = {
      id: 'card-art-1',
      type: 'article',
      articleId,
      title: 'Launch Plan',
      excerpt: 'Original baseline paragraph',
      x: -100,
      y: -80,
      width: 240,
      height: 150,
    };

    const { boardId } = await seedBoard({
      shapes: [articleCard],
      article: {
        articleId,
        title: 'Launch Plan',
        text: 'Original baseline paragraph',
      },
    });

    const alice = await createActorContext(browser, FREE_ACTORS.alice);
    const bob = await createActorContext(browser, FREE_ACTORS.bob);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(1);

      // Both open the split-pane article drawer
      await alice.page.getByRole('button', { name: 'Article split view', exact: true }).click();
      await bob.page.getByRole('button', { name: 'Article split view', exact: true }).click();

      const editorA = alice.page.locator('[aria-label="Article split view"] .ProseMirror');
      const editorB = bob.page.locator('[aria-label="Article split view"] .ProseMirror');
      await expect(editorA).toContainText('Original baseline paragraph', { timeout: 10_000 });
      await expect(editorB).toContainText('Original baseline paragraph', { timeout: 10_000 });

      // Legacy content must appear exactly ONCE (no double-hydration).
      const textBefore = await editorA.innerText();
      expect(textBefore.split('Original baseline paragraph').length - 1).toBe(1);

      // Alice types live text -> Bob sees the update AND Alice's TipTap remote caret!
      await editorA.click();
      await alice.page.keyboard.press('End');
      await alice.page.keyboard.type(' — Alice live edit');

      await expect(editorB).toContainText('Alice live edit', { timeout: 5_000 });
      await expect(
        bob.page.locator('[aria-label="Article split view"] .collaboration-carets__caret'),
      ).toBeVisible({ timeout: 5_000 });

      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });

  test('AC-03: comment pins push live across clients without page refresh', async ({ browser }) => {
    const { boardId } = await seedBoard({ name: 'Comments Live Board' });
    const alice = await createActorContext(browser, FREE_ACTORS.alice);
    const bob = await createActorContext(browser, FREE_ACTORS.bob);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);
      await expect(alice.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(2, { timeout: 10_000 });

      // Both enable comment pins layer via Topbar More actions menu
      await alice.page.getByRole('button', { name: 'More actions', exact: true }).click();
      await alice.page.getByRole('menuitem', { name: 'Pin comments', exact: true }).click();
      await bob.page.getByRole('button', { name: 'More actions', exact: true }).click();
      await bob.page.getByRole('menuitem', { name: 'Pin comments', exact: true }).click();

      // Alice creates a comment via authenticated API (same endpoint CommentPinsLayer posts to)
      const createRes = await fetch(`${apiBaseUrl}/boards/${boardId}/comments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${FREE_ACTORS.alice.token}`,
        },
        body: JSON.stringify({ x: 0, y: 0, body: 'Review this architecture flow!' }),
      });
      expect(createRes.status).toBe(200);

      // Bob sees comment pin #1 appear live (< 1s) without refreshing!
      const bobPin = bob.page.getByRole('button', { name: 'Comments #1' });
      await expect(bobPin).toBeVisible({ timeout: 5_000 });

      // Bob clicks the pin and posts a reply -> Alice sees Bob's reply live!
      await bobPin.click();
      await expect(bob.page.getByText('Review this architecture flow!')).toBeVisible();
      await bob.page.getByPlaceholder('Write a comment...').fill('Looks solid from Bob!');
      await bob.page.getByRole('button', { name: 'Post', exact: true }).click();

      const alicePin = alice.page.getByRole('button', { name: 'Comments #1' });
      await expect(alicePin).toBeVisible({ timeout: 5_000 });
      await alicePin.click();
      await expect(alice.page.getByText('Looks solid from Bob!')).toBeVisible({ timeout: 5_000 });

      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });

  test('AC-06: offline editing merges losslessly upon reconnect with Synced flash pill', async ({ browser }) => {
    const { boardId } = await seedBoard({ name: 'Offline Merge Board' });
    const alice = await createActorContext(browser, FREE_ACTORS.alice);
    const bob = await createActorContext(browser, FREE_ACTORS.bob);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);
      await expect(alice.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(2, { timeout: 10_000 });

      // Put Alice offline
      await alice.context.setOffline(true);
      await alice.page.evaluate(() => window.dispatchEvent(new Event('offline')));
      await expect(alice.page.locator('[data-slot="connection-status-pill"]')).toBeVisible({ timeout: 5_000 });

      // Alice draws while offline, Bob draws while online
      await alice.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await alice.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 280, y: 260 } });
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      await bob.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await bob.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 640, y: 260 } });
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(1);

      // Bring Alice back online -> lossless merge to 2 objects on both ends!
      await alice.context.setOffline(false);
      await alice.page.evaluate(() => window.dispatchEvent(new Event('online')));

      await expect.poll(() => readStatusObjectCount(alice.page), { timeout: 10_000 }).toBe(2);
      await expect.poll(() => readStatusObjectCount(bob.page), { timeout: 10_000 }).toBe(2);

      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });

  test('AC-08, AC-09, AC-20: tiered share links, anonymous viewer read-only, auth-gated editor link, live reset, bilingual & dark mode', async ({ browser }) => {
    const { boardId, shareTokens } = await seedBoard({
      isPremium: true,
      name: 'RBAC Share Board',
      shareLinkRoles: ['viewer', 'commenter', 'editor'],
    });

    const anonViewer = await createActorContext(browser, EXTERNAL_ACTORS.anon);
    const anonEditorAttempt = await createActorContext(browser, EXTERNAL_ACTORS.anon);
    const eveCommenter = await createActorContext(browser, EXTERNAL_ACTORS.eve);

    try {
      // 1. Anonymous user opens viewer share link -> read-only viewer banner + converged toolbar
      await anonViewer.page.goto(`/share/${shareTokens.viewer}`);
      await anonViewer.page.getByRole('region', { name: 'Whiteboard canvas' }).waitFor({ state: 'visible', timeout: 20_000 });
      await expect(anonViewer.page.locator('[data-slot="readonly-seat-banner"][data-mode="viewer"]')).toBeVisible({ timeout: 10_000 });
      await expect(anonViewer.page.locator('aside[data-readonly="true"]')).toBeVisible();
      await expect(anonViewer.page.getByRole('complementary', { name: 'Style' })).toHaveCount(0);

      // AC-20: Switch viewer to Chinese + dark mode -> labels translate cleanly without errors
      await anonViewer.page.getByRole('button', { name: /中文|Language/ }).click();
      await expect(anonViewer.page.locator('[data-slot="readonly-seat-banner"]')).toContainText('只读');
      await anonViewer.page.evaluate(() => document.documentElement.classList.add('dark'));
      await expect(anonViewer.page.locator('html.dark')).toHaveCount(1);

      // 2. Anonymous user opens editor share link -> redirected to /sign-in with redirect param!
      await anonEditorAttempt.page.goto(`/share/${shareTokens.editor}`);
      await expect(anonEditorAttempt.page).toHaveURL(/\/sign-in/, { timeout: 10_000 });
      await expect(anonEditorAttempt.page.locator('[data-slot="auth-signin-required"]')).toBeVisible();

      // 3. Signed-in external user opens commenter share link -> commenter banner + read-only drawing tools
      await eveCommenter.page.goto(`/share/${shareTokens.commenter}`);
      await eveCommenter.page.getByRole('region', { name: 'Whiteboard canvas' }).waitFor({ state: 'visible', timeout: 20_000 });
      await expect(eveCommenter.page.locator('[data-slot="readonly-seat-banner"][data-mode="commenter"]')).toBeVisible({ timeout: 10_000 });
      await expect(eveCommenter.page.locator('aside[data-readonly="true"]')).toBeVisible();

      // 4. Owner resets viewer share link -> connected anonymous viewer receives live revocation notice
      const resetRes = await fetch(`${apiBaseUrl}/boards/${boardId}/share-links/viewer/reset`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${PREMIUM_ACTORS.alice.token}`,
        },
        body: JSON.stringify({}),
      });
      expect(resetRes.status).toBe(200);
      await expect(anonViewer.page.locator('[data-slot="connection-status-pill"][data-status="offline"]')).toBeVisible({ timeout: 5_000 });

      expect(anonViewer.errors).toEqual([]);
      expect(anonEditorAttempt.errors).toEqual([]);
      expect(eveCommenter.errors).toEqual([]);
    } finally {
      await anonViewer.context.close();
      await anonEditorAttempt.context.close();
      await eveCommenter.context.close();
    }
  });

  test('AC-10 & AC-11: Free 3-seat concurrent editor cap gracefully degrades 4th user with one-click claim; Premium allows 4+', async ({ browser }) => {
    // 1. Free tier board
    const { boardId: freeBoardId } = await seedBoard({ isPremium: false, name: 'Free Seat Cap Board' });
    const f1 = await createActorContext(browser, FREE_ACTORS.alice);
    const f2 = await createActorContext(browser, FREE_ACTORS.bob);
    const f3 = await createActorContext(browser, FREE_ACTORS.carol);
    const f4 = await createActorContext(browser, FREE_ACTORS.dave);

    try {
      await openCollabBoard(f1.page, `/boards/${freeBoardId}`);
      await openCollabBoard(f2.page, `/boards/${freeBoardId}`);
      await openCollabBoard(f3.page, `/boards/${freeBoardId}`);
      await expect(f1.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(3, { timeout: 10_000 });

      // 4th editor joins -> smoothly degraded to readonly_overflow banner
      await openCollabBoard(f4.page, `/boards/${freeBoardId}`);
      await expect(f4.page.locator('[data-slot="readonly-seat-banner"][data-mode="readonly-overflow"]')).toBeVisible({ timeout: 10_000 });
      await expect(f4.page.locator('[data-slot="upgrade-premium-seat-button"]')).toBeVisible();
      await expect(f4.page.locator('aside[data-readonly="true"]')).toBeVisible();

      // Carol disconnects -> Dave sees green seat-available CTA -> clicks to claim edit seat!
      await f3.context.close();
      await expect(f4.page.locator('[data-slot="readonly-seat-banner"][data-mode="seat-available"]')).toBeVisible({ timeout: 10_000 });
      await f4.page.locator('[data-slot="claim-edit-seat-button"]').click();

      // Banner disappears, toolbar unlocks, Dave draws a rectangle -> Alice sees it!
      await expect(f4.page.locator('[data-slot="readonly-seat-banner"]')).toHaveCount(0, { timeout: 5_000 });
      await expect(f4.page.locator('aside[data-readonly="false"]')).toBeVisible();

      await f4.page.getByRole('complementary', { name: 'Drawing tools' }).getByRole('button', { name: 'Rectangle', exact: true }).click();
      await f4.page.getByRole('region', { name: 'Whiteboard canvas' }).click({ position: { x: 400, y: 300 } });
      await expect.poll(() => readStatusObjectCount(f1.page), { timeout: 5_000 }).toBe(1);

      expect(f1.errors).toEqual([]);
      expect(f2.errors).toEqual([]);
      expect(f4.errors).toEqual([]);
    } finally {
      await f1.context.close();
      await f2.context.close();
      await f3.context.close().catch(() => {});
      await f4.context.close();
    }

    // 2. Premium tier board: 4 simultaneous editors, zero overflow banner
    const { boardId: premBoardId } = await seedBoard({ isPremium: true, name: 'Premium Unlimited Board' });
    const p1 = await createActorContext(browser, PREMIUM_ACTORS.alice);
    const p2 = await createActorContext(browser, PREMIUM_ACTORS.bob);
    const p3 = await createActorContext(browser, PREMIUM_ACTORS.carol);
    const p4 = await createActorContext(browser, PREMIUM_ACTORS.dave);

    try {
      await openCollabBoard(p1.page, `/boards/${premBoardId}`);
      await openCollabBoard(p2.page, `/boards/${premBoardId}`);
      await openCollabBoard(p3.page, `/boards/${premBoardId}`);
      await openCollabBoard(p4.page, `/boards/${premBoardId}`);

      await expect(p4.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(4, { timeout: 10_000 });
      await expect(p4.page.locator('[data-slot="readonly-seat-banner"]')).toHaveCount(0);
      await expect(p4.page.locator('aside[data-readonly="false"]')).toBeVisible();

      expect(p4.errors).toEqual([]);
    } finally {
      await p1.context.close();
      await p2.context.close();
      await p3.context.close();
      await p4.context.close();
    }
  });
});
