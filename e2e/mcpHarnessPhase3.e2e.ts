import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { BoardShape } from '../src/types';

type SeedResponse = {
  ok: boolean;
  boardId: string;
  ownerId: string;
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
  createCheckpoint?: boolean;
}): Promise<SeedResponse> {
  const boardId = input.boardId ?? `p3-${randomUUID().slice(0, 8)}`;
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
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  await context.addInitScript(
    ({ bridge }) => {
      (window as unknown as { __WHITEBOARD_E2E_AUTH__?: unknown }).__WHITEBOARD_E2E_AUTH__ = bridge;
      // Record clipboard writes deterministically in addition to native clipboard.
      const clipboardLog: string[] = [];
      (window as unknown as { __E2E_CLIPBOARD_WRITES__?: string[] }).__E2E_CLIPBOARD_WRITES__ =
        clipboardLog;
      const origClipboard = navigator.clipboard;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            clipboardLog.push(text);
            if (origClipboard?.writeText) {
              try {
                await origClipboard.writeText(text);
              } catch {
                // Ignore headless permission quirks after recording the written payload.
              }
            }
          },
          readText: async () => clipboardLog[clipboardLog.length - 1] ?? '',
        },
      });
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
    x: 48,
    y: 48,
    width: 192,
    height: 96,
    fill: '#e0f2fe',
    stroke: '#0284c7',
    strokeWidth: 2,
    opacity: 1,
    text: id,
    textColor: '#0f172a',
    fontFamily: 'Inter',
    fontSize: 14,
    ...overrides,
  };
}

type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

async function callMcpTool(
  bearerToken: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{
  isError: boolean;
  content: McpContentBlock[];
  json: Record<string, unknown>;
}> {
  const res = await fetch(`${serverOrigin}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://127.0.0.1:5175',
      Authorization: `Bearer ${bearerToken}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: `e2e-${name}`,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  expect(res.ok).toBe(true);
  const rpc = (await res.json()) as {
    result?: {
      isError?: boolean;
      content: McpContentBlock[];
    };
  };
  if (!rpc.result) {
    throw new Error(`Unexpected MCP response: ${JSON.stringify(rpc)}`);
  }
  const textBlock = rpc.result.content.find(
    (b): b is { type: 'text'; text: string } => b.type === 'text',
  );
  return {
    isError: Boolean(rpc.result.isError),
    content: rpc.result.content,
    json: textBlock ? (JSON.parse(textBlock.text) as Record<string, unknown>) : {},
  };
}

const ALICE_FREE: CollabActor = {
  isSignedIn: true,
  userId: 'user_alice',
  orgId: 'org_e2e_free',
  displayName: 'Alice',
  token: 'tok-alice-free',
};

test.describe('Phase 3 MCP Verify & Fix Harness, Headless Preview & Agent Skill E2E (AC-19, AC-20)', () => {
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
  });

  test('AC-19: Live browser + external MCP Agent closed loop (read -> draft -> layout check -> fix -> PNG preview -> submit -> reviewUrl visual diff merge -> Version History attribution)', async ({
    browser,
  }) => {
    const seedNode = makeRectShape('live-seed', {
      x: 48,
      y: 48,
      width: 216,
      height: 96,
      text: 'Human Seed Node',
    });
    const { boardId } = await seedBoard({
      name: 'AC-19 Phase 3 Closed-Loop Board',
      shapes: [seedNode],
      createCheckpoint: true,
    });

    // Provision a real workspace API token (Draft Protected by default).
    const tokenRes = await fetch(`${apiBaseUrl}/api-tokens`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ALICE_FREE.token}`,
      },
      body: JSON.stringify({
        name: 'Phase3 Claude Agent',
        workspaceId: ALICE_FREE.orgId,
        allowDirectWrite: false,
      }),
    });
    expect(tokenRes.status).toBe(200);
    const tokenJson = (await tokenRes.json()) as { token?: string; rawToken?: string };
    const agentApiToken =
      tokenJson.rawToken ?? (typeof tokenJson.token === 'string' ? tokenJson.token : '');
    expect(agentApiToken.startsWith('cbx_')).toBe(true);

    const alice = await createActorContext(browser, ALICE_FREE);

    try {
      // 1. Human opens board in live browser.
      await openCollabBoard(alice.page, `/boards/${boardId}`);
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      // 2. External MCP Agent executes read_board -> create_draft -> update_draft (overlapping nodes)
      const readRes = await callMcpTool(agentApiToken, 'read_board', { boardId });
      expect(readRes.isError).toBe(false);
      expect(readRes.json.boardId).toBe(boardId);

      const createRes = await callMcpTool(agentApiToken, 'create_draft', {
        boardId,
        title: 'Agent Verified Architecture Proposal',
        summary: 'Adds Gateway + Worker inside a Frame after layout check & PNG preview.',
      });
      expect(createRes.isError).toBe(false);
      const draftId = String(createRes.json.draftId);
      expect(draftId).toBeTruthy();

      // Live browser canvas must remain untouched while draft is editing.
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(1);

      const overlappingUpdate = await callMcpTool(agentApiToken, 'update_draft', {
        boardId,
        draftId,
        ops: {
          addShapes: [
            {
              id: 'frame-p3',
              type: 'frame',
              x: 48,
              y: 216,
              width: 672,
              height: 240,
              title: 'MCP Harness Layer',
              fill: '#fafaf9',
              stroke: '#cbd5e1',
              opacity: 1,
            },
            {
              id: 'node-p3-gateway',
              type: 'rectangle',
              frameId: 'frame-p3',
              x: 96,
              y: 288,
              width: 216,
              height: 96,
              fill: '#eff6ff',
              stroke: '#2563eb',
              strokeWidth: 2,
              opacity: 1,
              text: 'API Gateway',
              textColor: '#0f172a',
              fontSize: 14,
            },
            {
              // Intentionally overlaps node-p3-gateway
              id: 'node-p3-worker',
              type: 'rectangle',
              frameId: 'frame-p3',
              x: 144,
              y: 296,
              width: 216,
              height: 96,
              fill: '#ffffff',
              stroke: '#334155',
              strokeWidth: 2,
              opacity: 1,
              text: 'Layout Worker',
              textColor: '#0f172a',
              fontSize: 14,
            },
            {
              id: 'edge-p3-gw-worker',
              type: 'connector',
              points: [312, 336, 432, 336],
              stroke: '#475569',
              strokeWidth: 2,
              routing: 'elbow',
              arrowHead: 'end',
              startBindingId: 'node-p3-gateway',
              endBindingId: 'node-p3-worker',
              label: 'RPC',
            },
          ],
        },
      });
      expect(overlappingUpdate.isError).toBe(false);

      // 3. check_board_layout catches node_overlap
      const check1 = await callMcpTool(agentApiToken, 'check_board_layout', {
        boardId,
        draftId,
      });
      expect(check1.isError).toBe(false);
      expect(check1.json.ok).toBe(false);
      expect(
        (check1.json.countsByCode as Record<string, number>).node_overlap,
      ).toBeGreaterThanOrEqual(1);

      // 4. Agent separates overlapping nodes via update_draft -> check_board_layout passes cleanly
      const fixRes = await callMcpTool(agentApiToken, 'update_draft', {
        boardId,
        draftId,
        ops: {
          updateShapes: [
            {
              id: 'node-p3-worker',
              x: 432,
              y: 288,
            },
          ],
        },
      });
      expect(fixRes.isError).toBe(false);

      const check2 = await callMcpTool(agentApiToken, 'check_board_layout', {
        boardId,
        draftId,
      });
      expect(check2.isError).toBe(false);
      expect(check2.json.ok).toBe(true);
      expect(check2.json.issueCount).toBe(0);

      // 5. render_board_preview produces a valid PNG image block (<= 1280x800)
      const previewRes = await callMcpTool(agentApiToken, 'render_board_preview', {
        boardId,
        draftId,
      });
      expect(previewRes.isError).toBe(false);
      const imageBlock = previewRes.content.find(
        (b): b is { type: 'image'; data: string; mimeType: string } => b.type === 'image',
      );
      expect(imageBlock).toBeDefined();
      expect(imageBlock!.mimeType).toBe('image/png');
      const pngBytes = Buffer.from(imageBlock!.data, 'base64');
      expect(pngBytes[0]).toBe(0x89);
      expect(pngBytes[1]).toBe(0x50);
      expect(pngBytes[2]).toBe(0x4e);
      expect(pngBytes[3]).toBe(0x47);
      expect(Number(previewRes.json.width)).toBeLessThanOrEqual(1280);
      expect(Number(previewRes.json.height)).toBeLessThanOrEqual(800);

      // 6. submit_draft transitions to ready_for_review and returns reviewUrl
      const submitRes = await callMcpTool(agentApiToken, 'submit_draft', {
        boardId,
        draftId,
        title: 'Agent Verified Architecture Proposal',
        summary: 'Layout verified (0 issues) and PNG preview inspected.',
      });
      expect(submitRes.isError).toBe(false);
      expect(submitRes.json.status).toBe('ready_for_review');
      const reviewUrl = String(submitRes.json.reviewUrl);
      expect(reviewUrl).toContain(`/boards/${boardId}?draft=${draftId}`);

      // 7. Human receives real-time pending-review notification in the live tab!
      const pendingPill = alice.page.locator('[data-slot="topbar-pending-drafts-pill"]');
      await expect(pendingPill).toContainText('Pending Drafts (1)', { timeout: 10_000 });

      // Navigate directly via the returned reviewUrl (?draft=:draftId deep link) to verify deep linking!
      const reviewTarget = new URL(reviewUrl);
      await openCollabBoard(alice.page, `${reviewTarget.pathname}${reviewTarget.search}`);

      const drawer = alice.page.locator('[data-slot="draft-review-drawer"]');
      await expect(drawer).toBeVisible({ timeout: 10_000 });
      await expect(drawer).toContainText('MCP Harness Layer');
      await expect(drawer).toContainText('API Gateway');
      await expect(drawer).toContainText('Layout Worker');

      const diffBanner = alice.page.locator('[data-slot="draft-review-banner"]');
      await expect(diffBanner).toBeVisible({ timeout: 10_000 });
      await expect(diffBanner).toContainText('Agent Verified Architecture Proposal');
      await expect(diffBanner).toContainText('+4');

      // Verify green added items in checklist
      await expect(
        drawer.locator('[data-slot="draft-checklist-item"][data-diff-kind="added"]'),
      ).toHaveCount(4);

      // 8. Click Merge -> live canvas immediately updates to 5 objects (1 seed + 4 added)
      const mergeBtn = alice.page.locator('[data-slot="draft-merge-button"]');
      await expect(mergeBtn).toBeEnabled();
      await mergeBtn.click();
      await expect(drawer).not.toBeVisible({ timeout: 10_000 });
      await expect.poll(() => readStatusObjectCount(alice.page)).toBe(5);

      // 9. Verify Agent attribution badge in Version History
      await alice.page.getByRole('button', { name: 'More actions' }).click();
      await alice.page.getByRole('menuitem', { name: 'Version history' }).click();

      const agentVersionRow = alice.page
        .locator('[data-slot="version-history-row"]')
        .filter({
          has: alice.page.locator(
            '[data-slot="version-provenance-badge"][data-actor-type="mcp_agent"]',
          ),
        })
        .first();
      await expect(agentVersionRow).toBeVisible({ timeout: 10_000 });
      await expect(agentVersionRow).toContainText('MCP Agent');
      await expect(agentVersionRow).toContainText('Phase3 Claude Agent');
      await expect(
        agentVersionRow.locator('[data-slot="version-change-summary"]'),
      ).toContainText('+4');

      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });

  test('AC-20: ApiTokensModal Agent Skill guide renders cleanly in EN & ZH and light & dark themes, copies guide text, and closes on Escape', async ({
    browser,
  }) => {
    const { boardId } = await seedBoard({
      name: 'AC-20 ApiTokensModal Board',
      shapes: [makeRectShape('ac20-node', { text: 'Token Guide Check' })],
    });

    const alice = await createActorContext(browser, ALICE_FREE);

    try {
      await openCollabBoard(alice.page, `/boards/${boardId}`);

      // Open API & MCP tokens modal in English + Light mode
      await alice.page.getByRole('button', { name: 'More actions' }).click();
      await alice.page.getByRole('menuitem', { name: 'API & MCP tokens' }).click();

      const dialog = alice.page.getByRole('dialog');
      await expect(dialog).toBeVisible({ timeout: 10_000 });

      const guideCard = dialog.locator('[data-slot="agent-skill-guide"]');
      await expect(guideCard).toBeVisible();
      await expect(guideCard).toContainText('Agent Skill & Verify-Fix Harness');
      await expect(guideCard).toContainText('.claude/skills/cattenbox-whiteboard/SKILL.md');

      const stepPills = guideCard.locator('[data-slot="agent-skill-step"]');
      await expect(stepPills).toHaveCount(4);
      await expect(stepPills.nth(0)).toContainText('Draft');
      await expect(stepPills.nth(1)).toContainText('Layout Check');
      await expect(stepPills.nth(2)).toContainText('PNG Preview');
      await expect(stepPills.nth(3)).toContainText('Visual Diff Merge');

      // Click copy-agent-skill-button and verify copied content + copied label state
      const copyBtn = dialog.getByTestId('copy-agent-skill-button');
      await copyBtn.click();
      await expect(copyBtn).toContainText('Agent Skill guide copied');

      const copiedEn = await alice.page.evaluate(() => {
        const writes = (window as unknown as { __E2E_CLIPBOARD_WRITES__?: string[] })
          .__E2E_CLIPBOARD_WRITES__;
        return writes?.[writes.length - 1] ?? '';
      });
      expect(copiedEn).toContain('.claude/skills/cattenbox-whiteboard/SKILL.md');
      expect(copiedEn).toContain('check_board_layout');
      expect(copiedEn).toContain('render_board_preview');
      expect(copiedEn).toContain('submit_draft');

      // Verify Light vs Dark theme contrast/styling transitions cleanly without errors
      const lightHeadingColor = await guideCard
        .locator('#agent-skill-guide-heading')
        .evaluate((el) => getComputedStyle(el).color);

      await alice.page.evaluate(() => {
        document.documentElement.classList.add('dark');
      });

      await expect
        .poll(() =>
          guideCard
            .locator('#agent-skill-guide-heading')
            .evaluate((el) => getComputedStyle(el).color),
        )
        .not.toBe(lightHeadingColor);

      await expect(guideCard).toBeVisible();
      await expect(copyBtn).toBeVisible();

      // Switch back to light mode
      await alice.page.evaluate(() => {
        document.documentElement.classList.remove('dark');
      });

      // Keyboard accessibility: Escape closes modal cleanly
      await alice.page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible({ timeout: 5_000 });

      // Switch UI language to ZH and verify Chinese Agent Skill guide + copy + Escape close
      await alice.page.getByRole('button', { name: 'Language' }).click();
      await alice.page.getByRole('button', { name: '更多操作' }).click();
      await alice.page.getByRole('menuitem', { name: 'API 与 MCP 令牌' }).click();

      await expect(dialog).toBeVisible({ timeout: 10_000 });
      await expect(guideCard).toBeVisible();
      await expect(guideCard).toContainText('Agent Skill 与排版自检闭环');
      await expect(stepPills.nth(0)).toContainText('隔离草稿');
      await expect(stepPills.nth(1)).toContainText('排版自检');
      await expect(stepPills.nth(2)).toContainText('PNG 预览');
      await expect(stepPills.nth(3)).toContainText('视觉 Diff 合并');

      await copyBtn.click();
      await expect(copyBtn).toContainText('已复制 Agent Skill 指引');

      await alice.page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible({ timeout: 5_000 });

      expect(alice.errors).toEqual([]);
    } finally {
      await alice.context.close();
    }
  });
});
