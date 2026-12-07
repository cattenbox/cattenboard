import { expect, test, type Browser, type Page } from '@playwright/test';

const API_ORIGIN = 'http://api.e2e.invalid';

const LONG_UNBROKEN_TITLE =
  'SuperLongUnbrokenProjectBoardName_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_测试超长白板标题不换行';

const MOCK_BOARDS = Array.from({ length: 8 }, (_, index) => ({
  boardId: `board-${index + 1}`,
  name: index === 0 ? LONG_UNBROKEN_TITLE : `Architecture Board #${index + 1}`,
  updatedAt: new Date(Date.now() - index * 3600_000).toISOString(),
}));

const MOCK_SHARED_BOARDS = [
  {
    boardId: 'shared-1',
    boardOwnerId: 'user_collaborator',
    name: `Shared_${LONG_UNBROKEN_TITLE}`,
    role: 'editor',
    updatedAt: new Date().toISOString(),
  },
];

const MOCK_ARTICLES = Array.from({ length: 6 }, (_, index) => ({
  articleId: `article-${index + 1}`,
  title: index === 0 ? `Article_${LONG_UNBROKEN_TITLE}` : `Design Doc #${index + 1}`,
  excerpt: index === 0 ? LONG_UNBROKEN_TITLE : 'Concise architecture summary.',
  updatedAt: new Date(Date.now() - index * 3600_000).toISOString(),
}));

const MOCK_AGENTS = Array.from({ length: 6 }, (_, index) => ({
  agentId: `agent-${index + 1}`,
  name: index === 0 ? `Agent_${LONG_UNBROKEN_TITLE}` : `Diagram Agent #${index + 1}`,
  description: index === 0 ? LONG_UNBROKEN_TITLE : 'Generates structured system diagrams.',
  updatedAt: new Date().toISOString(),
}));

async function openSignedInApp(
  browser: Browser,
  options: {
    viewport: { width: number; height: number };
    sidebarState: 'collapsed' | 'expanded';
    path: string;
  },
) {
  const context = await browser.newContext({
    viewport: options.viewport,
    locale: 'en-US',
  });

  await context.addInitScript(
    ({ apiEndpoint, sidebarState }) => {
      window.localStorage.setItem('cattenbox-sidebar-state', sidebarState);
      (window as unknown as { __WHITEBOARD_E2E_AUTH__?: unknown }).__WHITEBOARD_E2E_AUTH__ = {
        authEnabled: true,
        isSignedIn: true,
        userId: 'user_e2e_owner',
        orgId: 'org_cattenbox_workspace_demo',
        displayName: 'e2e_owner',
        apiEndpoint,
        token: 'e2e-token',
      };
    },
    { apiEndpoint: API_ORIGIN, sidebarState: options.sidebarState },
  );

  const page = await context.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.route(`${API_ORIGIN}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes('/shared-with-me')) {
      return route.fulfill({ json: { boards: MOCK_SHARED_BOARDS } });
    }
    if (url.includes('/boards')) {
      return route.fulfill({ json: { boards: MOCK_BOARDS } });
    }
    if (url.includes('/articles')) {
      return route.fulfill({ json: { articles: MOCK_ARTICLES } });
    }
    if (url.includes('/agents')) {
      return route.fulfill({ json: { agents: MOCK_AGENTS } });
    }
    if (url.includes('/ai-jobs')) {
      return route.fulfill({ json: { jobs: [] } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(options.path, { waitUntil: 'networkidle' });
  await expect(page.locator('main header')).toBeVisible({ timeout: 15_000 });

  return { context, page, pageErrors };
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => {
    const docEl = document.documentElement;
    const docOverflowX = docEl.scrollWidth - docEl.clientWidth;

    const main = document.querySelector('main > div > div:last-child') as HTMLElement | null;
    const mainOverflowX = main ? main.scrollWidth - main.clientWidth : 0;

    // Verify no visible descendant inside the main panel overhangs main's client box,
    // catching width bugs (like 100vw / unshrunk flex items) even when clipped.
    const overhangs: Array<{ tag: string; cls: string; leftOv: number; rightOv: number }> = [];
    if (main) {
      const mr = main.getBoundingClientRect();
      const maxRight = mr.left + main.clientWidth;
      for (const el of Array.from(main.querySelectorAll('*'))) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const leftOv = Math.round((mr.left - r.left) * 10) / 10;
        const rightOv = Math.round((r.right - maxRight) * 10) / 10;
        if (leftOv > 1 || rightOv > 1) {
          overhangs.push({
            tag: el.tagName.toLowerCase(),
            cls: typeof el.className === 'string' ? el.className.slice(0, 120) : '',
            leftOv,
            rightOv,
          });
        }
      }
    }

    const horizontalScrollers: Array<{ tag: string; cls: string; clientW: number; scrollW: number }> = [];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth - el.clientWidth > 1) {
        horizontalScrollers.push({
          tag: el.tagName.toLowerCase(),
          cls: typeof el.className === 'string' ? el.className.slice(0, 120) : '',
          clientW: el.clientWidth,
          scrollW: el.scrollWidth,
        });
      }
    }

    return {
      docClientW: docEl.clientWidth,
      docScrollW: docEl.scrollWidth,
      docOverflowX,
      mainClientW: main?.clientWidth ?? 0,
      mainScrollW: main?.scrollWidth ?? 0,
      mainOverflowX,
      overhangs: overhangs.slice(0, 5),
      horizontalScrollers: horizontalScrollers.slice(0, 5),
    };
  });

  expect(metrics.docOverflowX, `${label}: documentElement overflowX`).toBeLessThanOrEqual(0);
  expect(metrics.mainOverflowX, `${label}: main scroll container overflowX`).toBeLessThanOrEqual(0);
  expect(metrics.overhangs, `${label}: visible descendant overhangs inside main`).toEqual([]);
  expect(metrics.horizontalScrollers, `${label}: unexpected horizontal scrollbars`).toEqual([]);
}

test.describe('Logged-in /app home horizontal overflow regressions', () => {
  const viewports = [
    { name: '1440x900', width: 1440, height: 900 },
    { name: '1366x768', width: 1366, height: 768 },
    { name: '1280x800', width: 1280, height: 800 },
    { name: '1024x768', width: 1024, height: 768 },
    { name: '768x1024', width: 768, height: 1024 },
    { name: '390x844', width: 390, height: 844 },
  ];

  test('default /app composer view has zero horizontal overflow with collapsed or expanded sidebar across viewports', async ({
    browser,
  }) => {
    for (const vp of viewports) {
      for (const sidebarState of ['collapsed', 'expanded'] as const) {
        const { context, page, pageErrors } = await openSignedInApp(browser, {
          viewport: vp,
          sidebarState,
          path: '/app',
        });
        try {
          await assertNoHorizontalOverflow(page, `${vp.name} /app sidebar=${sidebarState}`);
          expect(pageErrors).toEqual([]);
        } finally {
          await context.close();
        }
      }
    }
  });

  test('expanding workspace search on desktop and mobile causes zero horizontal overflow', async ({
    browser,
  }) => {
    for (const vp of [
      { name: '1280x800', width: 1280, height: 800 },
      { name: '390x844', width: 390, height: 844 },
    ]) {
      const { context, page, pageErrors } = await openSignedInApp(browser, {
        viewport: vp,
        sidebarState: 'expanded',
        path: '/app',
      });
      try {
        const searchTrigger = page.locator('input[type="search"]').locator('..');
        await searchTrigger.click();
        await page.waitForTimeout(450);
        await assertNoHorizontalOverflow(page, `${vp.name} /app searchExpanded`);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    }
  });

  test('populated /app boards, articles, and agents tabs have zero horizontal overflow with long unbroken titles', async ({
    browser,
  }) => {
    const sections = ['boards', 'articles', 'agents'] as const;
    for (const vp of [
      { name: '1280x800', width: 1280, height: 800 },
      { name: '768x1024', width: 768, height: 1024 },
      { name: '390x844', width: 390, height: 844 },
    ]) {
      for (const section of sections) {
        const { context, page, pageErrors } = await openSignedInApp(browser, {
          viewport: vp,
          sidebarState: 'expanded',
          path: `/app?section=${section}`,
        });
        try {
          await assertNoHorizontalOverflow(page, `${vp.name} /app?section=${section} cards`);

          const listViewBtn = page
            .locator('button[aria-label*="List"], button[title*="List"]')
            .first();
          if (await listViewBtn.count()) {
            await listViewBtn.click();
            await page.waitForTimeout(100);
            await assertNoHorizontalOverflow(page, `${vp.name} /app?section=${section} list`);
          }
          expect(pageErrors).toEqual([]);
        } finally {
          await context.close();
        }
      }
    }
  });
});
