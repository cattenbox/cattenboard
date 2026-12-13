import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { ShareLinkRole } from '../src/types/collaboration';
import { makeRectShape } from './helpers/rectangle';
import type { BoardShape } from '../src/types';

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
  shareLinkRoles?: ShareLinkRole[];
  createCheckpoint?: boolean;
}): Promise<SeedResponse> {
  const boardId = input.boardId ?? `p2-${randomUUID().slice(0, 8)}`;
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

async function drawRectangle(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  await page.getByRole('button', { name: 'Rectangle' }).click();
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Canvas bounding box not found');
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down();
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps: 6 });
  await page.mouse.up();
}

async function callMcpTool(
  bearerToken: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text: string }>;
}> {
  const res = await fetch(`${serverOrigin}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  expect(res.ok).toBe(true);
  const rpc = (await res.json()) as {
    result?: {
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
      content?: Array<{ type: string; text: string }>;
    };
  };
  if (!rpc.result) {
    throw new Error(`Unexpected MCP response: ${JSON.stringify(rpc)}`);
  }
  return rpc.result;
}

const FREE_ACTORS = {
  alice: {
    isSignedIn: true,
    userId: 'user_alice',
    orgId: 'org_e2e_free',
    displayName: 'Alice',
    token: 'tok-alice-free',
  },
  bob: {
    isSignedIn: true,
    userId: 'user_bob',
    orgId: 'org_e2e_free',
    displayName: 'Bob',
    token: 'tok-bob-free',
  },
};

const PREMIUM_ACTORS = {
  alice: {
    isSignedIn: true,
    userId: 'user_alice',
    orgId: 'org_e2e_premium',
    displayName: 'Alice',
    token: 'tok-alice-prem',
  },
  bob: {
    isSignedIn: true,
    userId: 'user_bob',
    orgId: 'org_e2e_premium',
    displayName: 'Bob',
    token: 'tok-bob-prem',
  },
};

test.describe('Phase 2 Human-AI Collaboration Harness E2E (AC-12 ~ AC-16, AC-20)', () => {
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

  test('AC-12: MCP & multiplayer built-in AI route to isolated Draft, broadcast 0x03 draft_event live, and enforce Free 1-draft 402 quota', async ({
    browser,
  }) => {
    const { boardId } = await seedBoard({
      name: 'AC-12 Isolated Harness Board',
      shapes: [makeRectShape('base-node', { x: -160, y: -80, text: 'Production API' })],
    });

    const alice = await createActorContext(browser, FREE_ACTORS.alice);
    const bob = await createActorContext(browser, FREE_ACTORS.bob);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);

      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(1);
      await expect(alice.page.locator('[data-slot="collaborator-avatar"]')).toHaveCount(2, {
        timeout: 10_000,
      });

      // Mint a default Draft-Protected API token via the real ApiTokensModal UI.
      await alice.page.getByRole('button', { name: 'More actions' }).click();
      await alice.page.getByRole('menuitem', { name: 'API & MCP tokens' }).click();
      const tokenDialog = alice.page.getByRole('dialog');
      await expect(tokenDialog).toBeVisible();
      await expect(tokenDialog.locator('[data-slot="token-allow-direct-write-checkbox"]')).not.toBeChecked();
      await tokenDialog.getByPlaceholder(/Claude Desktop|Cursor/i).fill('Claude Code Agent');
      await tokenDialog.getByRole('button', { name: 'Create token' }).click();

      const rawTokenInput = tokenDialog.locator('input[readonly]');
      await expect(rawTokenInput).toBeVisible({ timeout: 10_000 });
      const rawToken = await rawTokenInput.inputValue();
      expect(rawToken).toMatch(/^cbx_[a-f0-9]{32}$/);
      await expect(
        tokenDialog.locator('[data-slot="token-policy-badge"][data-policy="draft-protected"]').first(),
      ).toBeVisible();
      await alice.page.keyboard.press('Escape');
      await expect(tokenDialog).not.toBeVisible();

      // MCP agent calls append_shapes_to_board using the default allowDirectWrite=false token.
      const mcpResult = await callMcpTool(rawToken, 'append_shapes_to_board', {
        boardId,
        shapes: [
          { type: 'rectangle', x: 140, y: -80, width: 180, height: 100, text: 'MCP Cache Node' },
        ],
      });
      expect(mcpResult.isError).toBeFalsy();
      expect(mcpResult.structuredContent?.routedToDraft).toBe(true);
      const draftId = String(mcpResult.structuredContent?.draftId ?? '');
      expect(draftId).toBeTruthy();

      // Main canvas shapes on BOTH Alice and Bob remain 100% untouched (still 1 object).
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(1);

      // Topbar on BOTH Alice and Bob immediately updates via 0x03 draft_event to "Pending Drafts (1)".
      const alicePill = alice.page.locator('[data-slot="topbar-pending-drafts-pill"]');
      const bobPill = bob.page.locator('[data-slot="topbar-pending-drafts-pill"]');
      await expect(alicePill).toContainText('Pending Drafts (1)', { timeout: 10_000 });
      await expect(bobPill).toContainText('Pending Drafts (1)', { timeout: 10_000 });

      // Attempting a 2nd concurrent active Draft on this Free workspace returns 402 draft_limit_reached.
      const secondDraftRes = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${FREE_ACTORS.alice.token}`,
        },
        body: JSON.stringify({
          title: 'Second Concurrent Draft',
          status: 'ready_for_review',
          draftSnapshot: { shapes: [makeRectShape('base-node'), makeRectShape('extra-2')] },
        }),
      });
      expect(secondDraftRes.status).toBe(402);
      const limitPayload = (await secondDraftRes.json()) as {
        code?: string;
        error?: string;
        maxActiveDrafts?: number;
      };
      expect(limitPayload.code || limitPayload.error).toBe('draft_limit_reached');
      expect(limitPayload.maxActiveDrafts).toBe(1);

      // Built-in AI on a Free board with 2 users online ALSO auto-routes to Draft (after discarding first).
      const discardRes = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts/${draftId}/reject`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${FREE_ACTORS.alice.token}`,
        },
        body: JSON.stringify({ discard: true }),
      });
      expect(discardRes.ok).toBe(true);
      await expect(alicePill).not.toBeVisible({ timeout: 10_000 });
      await expect(bobPill).not.toBeVisible({ timeout: 10_000 });

      const aiMpRes = await fetch(`${apiBaseUrl}/boards/generate-content`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${FREE_ACTORS.alice.token}`,
        },
        body: JSON.stringify({
          prompt: 'Add async worker queue',
          language: 'en',
          agentId: 'default',
          workspaceId: FREE_ACTORS.alice.orgId,
          projectId: 'default',
          boardId,
          preferDraft: false,
        }),
      });
      expect(aiMpRes.ok).toBe(true);
      const aiMpBody = (await aiMpRes.json()) as { routedToDraft?: boolean; draftReason?: string };
      expect(aiMpBody.routedToDraft).toBe(true);
      expect(aiMpBody.draftReason).toBe('multiplayer_active');

      // Still 1 live object on both browsers; badge back to Pending Drafts (1) on both!
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(1);
      await expect(alicePill).toContainText('Pending Drafts (1)', { timeout: 10_000 });
      await expect(bobPill).toContainText('Pending Drafts (1)', { timeout: 10_000 });

      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });

  test('AC-13: solo direct-write AI inserts in one transaction with one-click Undo, while Always-Preview toggle routes solo AI into Draft', async ({
    browser,
  }) => {
    const { boardId } = await seedBoard({
      name: 'AC-13 Solo AI Mode Board',
      shapes: [makeRectShape('solo-base', { x: -120, y: -60, text: 'Solo Seed' })],
    });

    const alice = await createActorContext(browser, FREE_ACTORS.alice);
    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      // 1. Default solo mode: open AI Generate Board modal and insert directly onto canvas.
      await alice.page.getByRole('button', { name: 'AI board' }).click();
      const aiDialog = alice.page.getByRole('dialog');
      await expect(aiDialog).toBeVisible();
      const alwaysDraftCheckbox = aiDialog.locator('[data-slot="ai-always-preview-draft-checkbox"]');
      await expect(alwaysDraftCheckbox).not.toBeChecked();

      await aiDialog.locator('textarea').fill('Design gateway and worker flowchart');
      await aiDialog.getByRole('button', { name: 'Generate' }).click();
      await expect(aiDialog).not.toBeVisible({ timeout: 10_000 });

      // Shapes inserted directly on canvas (> 1 objects) and Undo toast is visible.
      await expect.poll(() => readStatusObjectCount(alice.page)).toBeGreaterThan(1);
      const undoButton = alice.page.locator('[data-sonner-toast] button', { hasText: 'Undo' }).first();
      await expect(undoButton).toBeVisible({ timeout: 10_000 });

      // Clicking Undo reverts the entire AI batch cleanly back to 1 object.
      await undoButton.click();
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      // 2. Toggle "Always preview AI changes as Draft" -> solo AI generation now routes into Draft.
      await alice.page.getByRole('button', { name: 'AI board' }).click();
      await expect(aiDialog).toBeVisible();
      await alwaysDraftCheckbox.check();
      await expect(alwaysDraftCheckbox).toBeChecked();

      await aiDialog.locator('textarea').fill('Propose worker cluster in draft');
      await aiDialog.getByRole('button', { name: 'Generate' }).click();
      await expect(aiDialog).not.toBeVisible({ timeout: 10_000 });

      // Live canvas stays untouched at 1 object; Topbar shows Pending Drafts (1).
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect(alice.page.locator('[data-slot="topbar-pending-drafts-pill"]')).toContainText(
        'Pending Drafts (1)',
        { timeout: 10_000 },
      );

      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('AC-14: deep link opens 3-color Canvas Diff + Split-Pane Article Rich Diff + Request Changes + Partial Merge + Discard', async ({
    browser,
  }) => {
    const keepShape = makeRectShape('s-keep', { x: -260, y: -120, text: 'Unchanged Service' });
    const modShape = makeRectShape('s-mod', { x: -40, y: -120, text: 'Old Gateway' });
    const delShape = makeRectShape('s-del', { x: 180, y: -120, text: 'Legacy Queue' });

    const { boardId } = await seedBoard({
      isPremium: true,
      name: 'AC-14 Visual Diff Board',
      shapes: [keepShape, modShape, delShape],
      article: {
        articleId: 'art-arch',
        title: 'Architecture Spec v1',
        text: 'Legacy monolith setup',
      },
    });

    // Create Draft #1 with added (2), modified (1), deleted (1), article diff, and layout report.
    const createDraftRes = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${PREMIUM_ACTORS.alice.token}`,
      },
      body: JSON.stringify({
        title: 'Architecture Overhaul Proposal',
        summary: 'Add cache & worker, update gateway, remove legacy queue, update spec',
        status: 'ready_for_review',
        actorType: 'mcp_agent',
        actorName: 'Architect Agent',
        layoutReport: { passed: true, issueCount: 0 },
        draftSnapshot: {
          version: 1,
          boardId,
          name: 'AC-14 Visual Diff Board',
          shapes: [
            keepShape,
            { ...modShape, x: -20, y: -60, text: 'New Edge Gateway' },
            makeRectShape('s-add-1', { x: -40, y: 120, text: 'Redis Cache' }),
            makeRectShape('s-add-2', { x: 200, y: 120, text: 'Optional Telemetry' }),
          ],
        },
        articleDiffs: [
          {
            articleId: 'art-arch',
            baseTitle: 'Architecture Spec v1',
            title: 'Architecture Spec v2',
            baseMarkdown: '# Architecture\n\nLegacy monolith setup',
            draftMarkdown: '# Architecture\n\nEdge gateway with Redis cache',
          },
        ],
      }),
    });
    expect(createDraftRes.status).toBe(201);
    const created = (await createDraftRes.json()) as { draft: { draftId: string } };
    const draftId = created.draft.draftId;

    // Create Draft #2 to verify Discard flow afterwards.
    const createDraft2Res = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${PREMIUM_ACTORS.alice.token}`,
      },
      body: JSON.stringify({
        title: 'Discardable Draft',
        status: 'ready_for_review',
        draftSnapshot: {
          version: 1,
          boardId,
          shapes: [keepShape, modShape, delShape, makeRectShape('s-temp', { x: 300, y: 0, text: 'Temp' })],
        },
      }),
    });
    expect(createDraft2Res.status).toBe(201);

    const alice = await createActorContext(browser, PREMIUM_ACTORS.alice);
    try {
      // Open via deep link `/boards/:boardId?draft=:draftId`.
      await openCollabBoard(alice.page, `/boards/${boardId}?draft=${draftId}`);

      const banner = alice.page.locator('[data-slot="draft-review-banner"]');
      const drawer = alice.page.locator('[data-slot="draft-review-drawer"]');
      await expect(banner).toBeVisible({ timeout: 15_000 });
      await expect(drawer).toBeVisible();
      await expect(banner).toContainText('Architecture Overhaul Proposal');
      await expect(banner.locator('[data-slot="draft-layout-badge"]')).toBeVisible();

      // Verify 3-color checklist items (added, modified, deleted) AND CanvasDiffOverlay badges.
      await expect(drawer.locator('[data-slot="draft-checklist-item"][data-diff-kind="added"]')).toHaveCount(2);
      await expect(drawer.locator('[data-slot="draft-checklist-item"][data-diff-kind="modified"]')).toHaveCount(1);
      await expect(drawer.locator('[data-slot="draft-checklist-item"][data-diff-kind="deleted"]')).toHaveCount(1);
      await expect(alice.page.locator('[data-slot="canvas-diff-overlay"]')).toBeVisible();

      // Open Split-Pane Article Rich Diff view and verify inline green/red diff lines + title diff.
      const articleRow = drawer.locator('[data-slot="draft-article-diff-item"]').first();
      await expect(articleRow).toBeVisible();
      await articleRow.getByRole('button', { name: 'View article diff' }).click();

      const articleDiffView = alice.page.locator('[data-slot="article-diff-view"]');
      await expect(articleDiffView).toBeVisible({ timeout: 10_000 });
      await expect(articleDiffView.locator('[data-slot="article-title-diff"]')).toContainText(
        'Architecture Spec v2',
      );
      await expect(
        articleDiffView.locator('[data-slot="article-diff-line"][data-diff-line-kind="added"]'),
      ).toContainText('Edge gateway with Redis cache');
      await expect(
        articleDiffView.locator('[data-slot="article-diff-line"][data-diff-line-kind="removed"]'),
      ).toContainText('Legacy monolith setup');

      // Test Request Changes with a review note.
      await alice.page.locator('[data-slot="draft-request-changes-button"]').click();
      const noteForm = drawer.locator('[data-slot="draft-request-changes-form"]');
      await expect(noteForm).toBeVisible();
      await noteForm.locator('textarea').fill('Please skip optional telemetry box');
      await noteForm.getByRole('button', { name: 'Send feedback' }).click();
      await expect(drawer).toContainText('Please skip optional telemetry box', { timeout: 10_000 });

      // Partial Merge: uncheck `s-add-2` so only `s-add-1`, `s-mod`, `s-del`, and `art-arch` merge!
      await drawer
        .locator('[data-slot="draft-checklist-item"][data-shape-id="s-add-2"] input[type="checkbox"]')
        .uncheck();
      const mergeBtn = alice.page.locator('[data-slot="draft-merge-button"]');
      await expect(mergeBtn).toContainText('Merge Selected');
      await mergeBtn.click();

      await expect(drawer).not.toBeVisible({ timeout: 10_000 });
      // Result on live board: s-keep + s-mod + s-add-1 = 3 objects (s-del removed, s-add-2 excluded).
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(3);

      const boardRes = await fetch(`${apiBaseUrl}/boards/${boardId}`, {
        headers: { Authorization: `Bearer ${PREMIUM_ACTORS.alice.token}` },
      });
      const boardJson = (await boardRes.json()) as {
        snapshot: { shapes: Array<{ id: string; text?: string }> };
      };
      const shapeIds = boardJson.snapshot.shapes.map((s) => s.id).sort();
      expect(shapeIds).toEqual(['s-add-1', 's-keep', 's-mod']);
      expect(boardJson.snapshot.shapes.find((s) => s.id === 's-mod')?.text).toBe('New Edge Gateway');

      // Verify article was updated on merge.
      const articleRes = await fetch(`${apiBaseUrl}/articles/art-arch`, {
        headers: { Authorization: `Bearer ${PREMIUM_ACTORS.alice.token}` },
      });
      expect(articleRes.ok).toBe(true);
      const articleJson = (await articleRes.json()) as { article: { title: string; html: string } };
      expect(articleJson.article.title).toBe('Architecture Spec v2');
      expect(articleJson.article.html).toContain('Edge gateway with Redis cache');

      // Now open remaining Draft #2 and Discard it!
      const pill = alice.page.locator('[data-slot="topbar-pending-drafts-pill"]');
      await expect(pill).toContainText('Pending Drafts (1)', { timeout: 10_000 });
      await pill.click();
      await expect(drawer).toBeVisible({ timeout: 10_000 });
      await alice.page.locator('[data-slot="draft-discard-button"]').click();
      await expect(drawer).not.toBeVisible({ timeout: 10_000 });
      await expect(pill).not.toBeVisible({ timeout: 10_000 });

      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('AC-15: 3-way merge resolves conflicts live across browsers, preserves unrelated/non-conflicting human edits, and maintains Yjs clock continuity', async ({
    browser,
  }) => {
    const sUnrelated = makeRectShape('s-unrelated', { x: -240, y: -120, text: 'Unrelated Box' });
    const sNonConflict = makeRectShape('s-nonconflict', {
      x: 0,
      y: -120,
      fill: '#e0f2fe',
      text: 'Shared Box',
    });
    const sConflict = makeRectShape('s-conflict', {
      x: 240,
      y: -120,
      text: 'Original Title',
    });

    const { boardId } = await seedBoard({
      name: 'AC-15 3-Way Merge Board',
      shapes: [sUnrelated, sNonConflict, sConflict],
    });

    const alice = await createActorContext(browser, FREE_ACTORS.alice);
    const bob = await createActorContext(browser, FREE_ACTORS.bob);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(3);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(3);

      // Create an isolated Draft at baseRevision=1 that:
      // - Changes `s-nonconflict.fill` (non-overlapping with Bob's x/y move!)
      // - Changes `s-conflict.text` to 'Draft Winning Title' (conflicts with Bob's text edit!)
      // - Adds `s-draft-added`
      const createRes = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${FREE_ACTORS.alice.token}`,
        },
        body: JSON.stringify({
          title: 'Concurrent 3-Way Draft',
          status: 'ready_for_review',
          actorType: 'mcp_agent',
          actorName: 'Merge Test Agent',
          draftSnapshot: {
            version: 1,
            boardId,
            name: 'AC-15 3-Way Merge Board',
            shapes: [
              sUnrelated,
              { ...sNonConflict, fill: '#bbf7d0' },
              { ...sConflict, text: 'Draft Winning Title' },
              makeRectShape('s-draft-added', { x: 0, y: 120, text: 'Added By Draft' }),
            ],
          },
        }),
      });
      expect(createRes.status).toBe(201);

      // While the Draft is pending, Bob updates Main live:
      // - Moves `s-unrelated` to x=350
      // - Moves `s-nonconflict` to x=80, y=40 (non-conflicting with Draft's fill edit!)
      // - Changes `s-conflict.text` to 'Bob Main Title' (same field conflict!)
      const bobUpdateRes = await fetch(`${apiBaseUrl}/boards/${boardId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${FREE_ACTORS.bob.token}`,
        },
        body: JSON.stringify({
          workspaceId: FREE_ACTORS.bob.orgId,
          snapshot: {
            version: 1,
            boardId,
            workspaceId: FREE_ACTORS.bob.orgId,
            projectId: 'default',
            name: 'AC-15 3-Way Merge Board',
            savedAt: new Date().toISOString(),
            language: 'en',
            viewport: { scale: 1, position: { x: 580, y: 424 } },
            shapes: [
              { ...sUnrelated, x: 350 },
              { ...sNonConflict, x: 80, y: 40 },
              { ...sConflict, text: 'Bob Main Title' },
            ],
          },
        }),
      });
      expect(bobUpdateRes.ok).toBe(true);

      // Bob ALSO draws a brand-new shape directly in his browser canvas via live Yjs!
      await drawRectangle(bob.page, { x: 180, y: 520 }, { x: 300, y: 600 });
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(4);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(4);

      // Alice opens Draft Review from Topbar pill.
      await alice.page.locator('[data-slot="topbar-pending-drafts-pill"]').click();
      const drawer = alice.page.locator('[data-slot="draft-review-drawer"]');
      await expect(drawer).toBeVisible({ timeout: 10_000 });

      // Conflict on `s-conflict` is flagged and Merge button is disabled until resolved.
      const conflictRow = drawer.locator(
        '[data-slot="draft-checklist-item"][data-shape-id="s-conflict"][data-diff-kind="conflict"]',
      );
      await expect(conflictRow).toBeVisible({ timeout: 10_000 });
      await expect(alice.page.locator('[data-slot="unresolved-conflicts-notice"]')).toBeVisible();
      const mergeBtn = alice.page.locator('[data-slot="draft-merge-button"]');
      await expect(mergeBtn).toBeDisabled();

      // Alice selects "Accept Draft" on the conflict, enabling Merge, then clicks Merge!
      await conflictRow.getByRole('button', { name: 'Accept Draft' }).click();
      await expect(mergeBtn).toBeEnabled();
      await mergeBtn.click();

      await expect(drawer).not.toBeVisible({ timeout: 10_000 });

      // Both Alice and Bob immediately receive the merged Yjs state (4 existing + 1 draft-added = 5).
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(5);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(5);

      // Verify exact 3-way merged attributes on the authoritative board snapshot!
      const mergedBoardRes = await fetch(`${apiBaseUrl}/boards/${boardId}`, {
        headers: { Authorization: `Bearer ${FREE_ACTORS.alice.token}` },
      });
      const mergedBoard = (await mergedBoardRes.json()) as {
        snapshot: { shapes: Array<{ id: string; x?: number; y?: number; fill?: string; text?: string }> };
      };
      const byId = new Map(mergedBoard.snapshot.shapes.map((s) => [s.id, s]));
      expect(byId.get('s-unrelated')?.x).toBe(350); // Bob's unrelated edit preserved
      expect(byId.get('s-nonconflict')?.x).toBe(80); // Bob's move preserved
      expect(byId.get('s-nonconflict')?.y).toBe(40);
      expect(byId.get('s-nonconflict')?.fill).toBe('#bbf7d0'); // Draft's fill preserved
      expect(byId.get('s-conflict')?.text).toBe('Draft Winning Title'); // Conflict resolved as Accept Draft
      expect(byId.has('s-draft-added')).toBe(true); // Draft addition merged
      expect(mergedBoard.snapshot.shapes.length).toBe(5); // Includes Bob's live-drawn canvas shape!

      // CRITICAL YJS CLOCK CONTINUITY PROOF:
      // Alice draws a follow-up shape right after merging -> must sync cleanly to Bob!
      await drawRectangle(alice.page, { x: 420, y: 520 }, { x: 540, y: 600 });
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(6);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(6);

      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });

  test('AC-16 & AC-20: Version History shows MCP Agent provenance + change summary, Compare Diff preview, live multi-browser Rollback, EN/ZH i18n, theme, and Escape a11y', async ({
    browser,
  }) => {
    const baseShape = makeRectShape('v-base', { x: -120, y: -60, text: 'Initial Human Node' });
    const { boardId } = await seedBoard({
      name: 'AC-16 Provenance Board',
      shapes: [baseShape],
      createCheckpoint: true,
    });

    // Create & merge an MCP Agent draft so a real attributed `mcp_agent` checkpoint is recorded.
    const createRes = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${FREE_ACTORS.alice.token}`,
      },
      body: JSON.stringify({
        title: 'Agent Pipeline Proposal',
        status: 'ready_for_review',
        actorType: 'mcp_agent',
        actorName: 'Deploy Bot',
        draftSnapshot: {
          version: 1,
          boardId,
          name: 'AC-16 Provenance Board',
          shapes: [
            baseShape,
            makeRectShape('v-agent-1', { x: 140, y: -60, text: 'Agent Step 1' }),
            makeRectShape('v-agent-2', { x: 140, y: 80, text: 'Agent Step 2' }),
          ],
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const { draft } = (await createRes.json()) as { draft: { draftId: string } };

    const mergeRes = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts/${draft.draftId}/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${FREE_ACTORS.alice.token}`,
      },
      body: JSON.stringify({}),
    });
    expect(mergeRes.ok).toBe(true);

    const alice = await createActorContext(browser, FREE_ACTORS.alice);
    const bob = await createActorContext(browser, FREE_ACTORS.bob);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await openCollabBoard(bob.page, `/boards/${boardId}`);

      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(3);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(3);

      // Open Version History drawer.
      await alice.page.getByRole('button', { name: 'More actions' }).click();
      await alice.page.getByRole('menuitem', { name: 'Version history' }).click();

      const agentRow = alice.page
        .locator('[data-slot="version-history-row"]')
        .filter({ has: alice.page.locator('[data-slot="version-provenance-badge"][data-actor-type="mcp_agent"]') })
        .first();
      await expect(agentRow).toBeVisible({ timeout: 10_000 });
      await expect(agentRow).toContainText('MCP Agent');
      await expect(agentRow).toContainText('Deploy Bot');
      await expect(agentRow.locator('[data-slot="version-change-summary"]')).toContainText('+2');

      // Preview Diff of the initial human checkpoint ("Initial Seed").
      const initialRow = alice.page
        .locator('[data-slot="version-history-row"]', { hasText: 'Initial Seed' })
        .first();
      await expect(initialRow).toBeVisible();
      await initialRow.locator('[data-slot="version-compare-diff-button"]').click();

      const diffBanner = alice.page.locator('[data-slot="draft-review-banner"]');
      await expect(diffBanner).toBeVisible({ timeout: 10_000 });
      await expect(diffBanner).toContainText('Initial Seed');

      const versionOverlay = alice.page.locator('[data-slot="canvas-diff-overlay"]');
      await expect(versionOverlay).toHaveAccessibleName('Version Diff Preview');
      await alice.page.locator('[data-slot="diff-status-badge"]').first().click();
      await expect(alice.page.locator('[data-slot="diff-comparison-popover"]')).toBeVisible();
      await expect(alice.page.locator('[data-slot="diff-card-keep-button"]')).toHaveCount(0);
      await expect(alice.page.locator('[data-slot="diff-card-reject-button"]')).toHaveCount(0);
      await expect(alice.page.getByRole('button', { name: 'Restore entire board' })).toBeVisible();

      // AC-20 Keyboard Accessibility: Escape cleanly exits diff preview mode.
      await alice.page.keyboard.press('Escape');
      await expect(diffBanner).not.toBeVisible({ timeout: 5_000 });

      // Re-open Version History and Restore "Initial Seed" -> both Alice and Bob roll back to 1 object!
      await alice.page.getByRole('button', { name: 'More actions' }).click();
      await alice.page.getByRole('menuitem', { name: 'Version history' }).click();
      const restoreRow = alice.page
        .locator('[data-slot="version-history-row"]', { hasText: 'Initial Seed' })
        .first();
      await expect(restoreRow).toBeVisible({ timeout: 10_000 });
      await restoreRow.getByRole('button', { name: 'Restore' }).click();

      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);
      await expect.poll(() => readStatusObjectCount(bob.page)).toBe(1);

      // AC-20 i18n (EN -> ZH) & Theme switching check with an active Draft open.
      const zhDraftRes = await fetch(`${apiBaseUrl}/boards/${boardId}/drafts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${FREE_ACTORS.alice.token}`,
        },
        body: JSON.stringify({
          title: 'I18n Review Draft',
          status: 'ready_for_review',
          actorType: 'ai_builtin',
          actorName: 'Cattenbox AI',
          draftSnapshot: {
            version: 1,
            boardId,
            shapes: [baseShape, makeRectShape('zh-added', { x: 180, y: 0, text: 'New Card' })],
          },
        }),
      });
      expect(zhDraftRes.status).toBe(201);

      const topbarPill = alice.page.locator('[data-slot="topbar-pending-drafts-pill"]');
      await expect(topbarPill).toContainText('Pending Drafts (1)', { timeout: 10_000 });

      // Switch language to Chinese and switch theme color to cyan.
      await alice.page.getByRole('button', { name: 'Language' }).click();
      await expect(topbarPill).toContainText('待审阅提案 (1)', { timeout: 5_000 });

      await alice.page.getByRole('button', { name: '主题色' }).click();
      await alice.page.getByRole('menuitemradio', { name: /cyan/i }).click();
      await expect
        .poll(() => alice.page.evaluate(() => document.documentElement.dataset.theme))
        .toBe('cyan');

      // Open Draft Review in ZH and exit cleanly with Escape.
      await topbarPill.click();
      await expect(alice.page.locator('[data-slot="draft-review-drawer"]')).toBeVisible({
        timeout: 10_000,
      });
      await expect(alice.page.locator('[data-slot="draft-review-banner"]')).toContainText('+1 新增');
      await alice.page.keyboard.press('Escape');
      await expect(alice.page.locator('[data-slot="draft-review-drawer"]')).not.toBeVisible();

      expect(alice.errors).toEqual([]);
      expect(bob.errors).toEqual([]);
    } finally {
      await alice.context.close();
      await bob.context.close();
    }
  });
});
