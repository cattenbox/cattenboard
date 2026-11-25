# Editor E2E Foundation (No-login Editor + Shared Playwright Helpers) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让真实编辑器 `/boards/:boardId` 在未设置 `VITE_CLERK_PUBLISHABLE_KEY` 的无登录模式下可用，并用 Playwright 直接驱动完整编辑器（顶栏、工具栏、画布、样式面板、右键菜单、快捷键帮助），同时产出后续两份计划共用的 E2E 辅助函数。

**Architecture:** 新增 `src/lib/appAuth.tsx`，用一个带默认值的 React Context 把 Clerk 的 `useAuth()` 隔离在 `ClerkAppAuthProvider` 内；无登录分支不挂 Clerk，所有 App 级消费者改读 `useAppAuth()`。Playwright 的 `webServer` 通过进程环境强制无登录、无 Sentry、假 API 地址，并且永不复用开发者服务器。`e2e/helpers/editor.ts` 只通过真实 UI（打开路由、点击导出、读取状态栏、派发 paste/drop 事件）观察和操作编辑器。

**Tech Stack:** React 19、TanStack Router、Konva/react-konva、Clerk (`@clerk/clerk-react` 5.61.6)、Playwright 1.65.1（本机 Chrome channel）、Bun 1.2.4、TypeScript 5.7。

**基线:** 本地 main `4ce8951`。本计划是三份计划中的第 1 份，独立从 `origin/main` 拉分支、独立 PR；第 2、3 份计划会 import 本计划的 `e2e/helpers/editor.ts`。

## Global Constraints

- 只创建/修改 **File Structure** 中列出的文件。不做其他路由的无登录支持，不做带 Clerk 测试账号的登录态 E2E，不改 CI。
- 新分支从最新 `origin/main` 拉出（建议名 `feat/editor-e2e-foundation`），不与其他两份计划叠 PR。
- 新增界面文案必须同时加入 `src/i18n.ts` 的 `en` 和 `zh`（`Messages` 类型要求两边键一致）。本计划唯一新增文案 key 是 `boardStatus`（en `Board status` / zh `画板状态`）；Inspector 的名称复用已有 `t.style`，不新增 key。
- E2E 选择器一律使用 **英文** 可访问名称（`getByRole` / `getByLabel` / `getByText`），Playwright `use.locale` 固定 `en-US`；不得新增只为测试服务的应用逻辑、`data-testid` 或全局状态钩子。允许补充真实的 ARIA 命名。
- E2E 不得依赖后端或外网：`VITE_API_ENDPOINT` 指向保留域名 `http://api.e2e.invalid`，`openEditor()` 会把任何非 `127.0.0.1` / `localhost` 的 HTTP(S) 请求记为错误。
- `e2e/helpers/editor.ts` 的 6 个导出函数签名必须与 **Interfaces** 块一字不差；第 2、3 份计划按这些签名调用。
- 若某个 E2E 场景因现有产品 bug 失败：**保留失败断言**，在同一 Task 内先复现、再做最小产品修复、最后重跑；不得通过放宽断言、跳过测试、增加 test-only 分支来“变绿”。
- 仓库多数 `src/**` 文件是 CRLF 行尾（`core.autocrlf=true`）。编辑时只替换目标片段，不要整文件格式化或转换行尾。
- 提交信息使用英文 Conventional Commits（如 `fix(app): ...`、`test(e2e): ...`），**不加** `Co-Authored-By`。
- 每个 Task 末尾都要跑该 Task 的验证命令；最后一个 Task 做整体验证和 PR 前人工检查。

## 计划编写时的验证状态（临时副本，端口 5181）

已在 `/var/folders/zt/hgrsmn_53fz49nxm8gtpmp9r0000gn/T/opencode/plan1/repo`（4ce8951 工作区副本）实测：

- 基线：`bunx tsc --noEmit` 通过；`bun test` 267 pass；原有 `bun run test:e2e` 7 pass。
- 进程环境中的空字符串确实覆盖 `.env`：给 `webServer.env` 设置后，Vite dev 模块里的 `VITE_CLERK_PUBLISHABLE_KEY` 与 `VITE_SENTRY_DSN` 均为空。**未覆盖时**测试浏览器会真实请求 `*.clerk.accounts.dev` 与 `*.ingest.us.sentry.io`，所以这些覆盖是必须的。
- 未修复时 `/boards/probe-board` 在无登录模式下白屏，页面文本为 `@clerk/clerk-react: useAuth can only be used within the <ClerkProvider /> component`（由 TanStack Router 默认错误组件渲染）。
- 应用 Task 2 的 `appAuth.tsx`、`main.tsx`、`App.tsx`、`useBillingStatus.ts`、`BillingModal.tsx` 改动后：新增单测 2 pass、`tsc` 通过，探针 E2E 通过，画布可见、`pageerror` 为空、非本机请求为空。
- 通过 `locator.ariaSnapshot()` 核对了本文引用的既有可访问名称：`Drawing tools`、`Whiteboard canvas`、`Style` 标题、`Fill #dcfce7`、`Custom colour`、`Font size`、`Stroke width …` slider、`Opacity …` slider、`Clear board`、`Export`、`Undo`、`Redo`、`Zoom in`、`Zoom out`、`Board minimap`、`Keyboard shortcuts`、状态栏文本 `Select 100% 6 objects`。
- 实测发现：路由渲染崩溃**不会**触发 Playwright `pageerror`（React 19 把错误交给 `onCaughtError`/Sentry，TanStack Router 再渲染默认错误组件），因此 `openEditor()` 需要额外的路由错误监听与失败时页面文本快照，不能只等 `pageerror`。

**计划编写时尚未实测**：Task 3 的两个 ARIA 改动、Task 4–7 的 8 个新 E2E 场景、`tsconfig.e2e.json` 类型检查、最终 `bun run build` 与 15 个测试的完整组合。执行者必须按各 Task 的命令实跑；若断言与真实行为不符，按 Global Constraints 的失败处理规则修复产品或修正选择器，不得降低断言强度。

## 已知遗留与本次发现的现有 bug

- **本计划修复**：无登录模式下 `App`、`useBillingStatus`、`BillingModal` 直接调用 Clerk `useAuth()`，导致所有页面（包括 `/boards/:boardId`）加载即崩溃。
- **不在本计划修复（记录给后续）**：在 1280×800 的无登录编辑器里，Topbar 第三个 island（含 `Sign in to save and sync your workspace.` 状态文案）会换行到第二行并遮住工具栏顶部；同时右下角 minimap 被 Inspector 覆盖（`document.elementFromPoint` 在 minimap 中心命中的是 Inspector 内部元素）。本计划的编辑器测试不点击 minimap，也不依赖被遮住的 Select 工具按钮中心点。
- **已知遗留路由**：`BoardHome`、`AgentLibrary`、`AssetLibrary`、`ArticleLibrary`、`ArticleEditor`、`HomeSearch`、`AuthPanel` 等仍在其他路由上直接使用 Clerk；本计划只保证根组件与 `/boards/:boardId` 在无登录模式可用。无登录模式下点击顶栏 Back/Assets/Articles 会进入这些遗留路由，不属于本 PR 范围。

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `playwright.config.ts` | Modify | 强制无登录/无 Sentry/假 API 的 dev server；`strictPort`；`reuseExistingServer: false`；`locale: en-US` |
| `src/lib/appAuth.tsx` | Create | `AppAuth` 类型、`SIGNED_OUT_APP_AUTH`、`ClerkAppAuthProvider`、`useAppAuth()` |
| `tests/appAuth.test.ts` | Create | 默认值与无 Provider 时不抛错的单元测试 |
| `src/main.tsx` | Modify | 仅在 Clerk 分支用 `ClerkAppAuthProvider` 包住 `AuthenticatedRouter` |
| `src/App.tsx` | Modify | `useAuth()` → `useAppAuth()` |
| `src/hooks/useBillingStatus.ts` | Modify | `useAuth()` → `useAppAuth()` |
| `src/components/BillingModal.tsx` | Modify | `useAuth()` → `useAppAuth()` |
| `src/components/Inspector.tsx` | Modify | 用 `aria-labelledby` 给样式面板 landmark 命名（复用 `t.style`） |
| `src/routeTree.tsx` | Modify | 给左下角状态栏加 `role="group"` 与 `aria-label={ctx.t.boardStatus}` |
| `src/i18n.ts` | Modify | 新增 `boardStatus`（en + zh） |
| `e2e/helpers/editor.ts` | Create | 6 个共享 E2E 辅助函数 |
| `e2e/editor.e2e.ts` | Create | 8 个真实编辑器 E2E 场景 |
| `tsconfig.e2e.json` | Create | 对 `e2e/` 与 `playwright.config.ts` 做类型检查 |

---

### Task 1: Playwright 强制无登录、无外网的 dev server

**Files:**
- Modify: `playwright.config.ts`（整文件替换；截至 4ce8951 共 24 行）

**Interfaces:**
- Produces: 所有 E2E 共享的运行环境。`baseURL` 仍为 `http://127.0.0.1:5175`；`webServer.env.VITE_API_ENDPOINT = 'http://api.e2e.invalid'`（Task 4 的 `openEditor` 依赖它识别意外 API 请求）；`use.locale = 'en-US'`（Task 4–7 的英文可访问名称依赖它）。

- [ ] **Step 1: 用以下内容替换 `playwright.config.ts` 全文**

```ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5175',
    viewport: { width: 1280, height: 800 },
    channel: 'chrome',
    headless: true,
    // Tests assert English accessible names, whatever the developer's OS language is.
    locale: 'en-US',
  },
  webServer: {
    command: 'bun run dev -- --host 127.0.0.1 --port 5175 --strictPort',
    url: 'http://127.0.0.1:5175/e2e/canvas-harness.html',
    // Never reuse a developer server: it may carry a real Clerk key and would
    // silently run these tests in signed-in mode against real services.
    // A busy port is an explicit error instead (strictPort + no reuse).
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      // Process env wins over .env in Vite, including an empty string:
      // the app always boots in no-login mode for E2E.
      VITE_CLERK_PUBLISHABLE_KEY: '',
      // Reserved .invalid TLD: there is no API to talk to. openEditor() fails
      // any test that requests a non-local origin, including this one.
      VITE_API_ENDPOINT: 'http://api.e2e.invalid',
      // Keep test crashes, traces and replays out of the real Sentry project.
      VITE_SENTRY_DSN: '',
      VITE_ANALYTICS_SCRIPT: '',
    },
  },
});
```

- [ ] **Step 2: 确认端口空闲并运行既有 E2E**

Run: `lsof -nP -iTCP:5175 -sTCP:LISTEN`（应无输出；若有，先停掉占用者，不要改端口去复用别人的服务器）
Run: `bun run test:e2e`
Expected: 既有 `e2e/canvas.e2e.ts` 7 个测试全部 PASS。`webServer` 日志中可能出现本地字体等 4xx 资源提示，不影响测试结果；不得出现对 Clerk/Sentry 的请求。

- [ ] **Step 3: 验证强制无登录确实生效（一次性手动检查，不新增测试文件）**

另起终端运行：
```bash
VITE_CLERK_PUBLISHABLE_KEY= VITE_API_ENDPOINT=http://api.e2e.invalid VITE_SENTRY_DSN= bun run dev -- --host 127.0.0.1 --port 5199 --strictPort
curl -s http://127.0.0.1:5199/src/main.tsx | grep -o '"VITE_CLERK_PUBLISHABLE_KEY": *"[^"]*"'
```
Expected: 输出 `"VITE_CLERK_PUBLISHABLE_KEY": ""`。结束后 `Ctrl+C` 关闭 5199 服务器。

- [ ] **Step 4: Commit**

```bash
git add playwright.config.ts
git commit -m "test(e2e): force a no-login dev server for Playwright"
```

---

### Task 2: 用 `useAppAuth` 隔离 Clerk，修复无登录崩溃

**Files:**
- Create: `src/lib/appAuth.tsx`
- Test: `tests/appAuth.test.ts`
- Modify: `src/main.tsx`（import 区 ≈line 9；`Root` 的 Clerk 分支 ≈line 103，截至 4ce8951）
- Modify: `src/App.tsx`（import 区 line 1/5；`App` 内 ≈line 68）
- Modify: `src/hooks/useBillingStatus.ts`（line 1、line 15）
- Modify: `src/components/BillingModal.tsx`（import 区 line 1–6；组件内 line 29）

**Interfaces:**
- Produces（Task 3–7 及后续前端代码依赖）：
  ```ts
  export type AppAuth = {
    getToken: (options?: { organizationId?: string; skipCache?: boolean }) => Promise<string | null>;
    isSignedIn: boolean | undefined;
    orgId: string | null | undefined;
  };
  export const SIGNED_OUT_APP_AUTH: AppAuth;
  export function ClerkAppAuthProvider(props: { children: React.ReactNode }): JSX.Element;
  export function useAppAuth(): AppAuth;
  ```
  无 Provider 时 `useAppAuth()` 返回 `SIGNED_OUT_APP_AUTH`（`isSignedIn: false`、`orgId: null`、`getToken` 恒为 `null`）。Clerk 的 `GetToken` 参数类型是 `{ organizationId?: string; skipCache?: boolean; template?: string }`，结构上可直接赋给 `AppAuth['getToken']`，无需包装（已在副本通过 `tsc` 验证）。

- [ ] **Step 1: 先写失败的单元测试 `tests/appAuth.test.ts`**

```ts
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SIGNED_OUT_APP_AUTH, useAppAuth } from '../src/lib/appAuth';

function AuthProbe() {
  const auth = useAppAuth();
  return createElement('output', null, `${auth === SIGNED_OUT_APP_AUTH}:${String(auth.isSignedIn)}:${String(auth.orgId)}`);
}

describe('app auth', () => {
  test('the signed-out value has no user, no organization and never a token', async () => {
    expect(SIGNED_OUT_APP_AUTH.isSignedIn).toBe(false);
    expect(SIGNED_OUT_APP_AUTH.orgId).toBeNull();
    expect(await SIGNED_OUT_APP_AUTH.getToken()).toBeNull();
    expect(await SIGNED_OUT_APP_AUTH.getToken({ organizationId: 'org_1', skipCache: true })).toBeNull();
  });

  test('without a provider, components read the signed-out value instead of throwing', () => {
    expect(renderToStaticMarkup(createElement(AuthProbe))).toBe('<output>true:false:null</output>');
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `bun test tests/appAuth.test.ts`
Expected: FAIL — `Cannot find module '../src/lib/appAuth'`。

- [ ] **Step 3: 新建 `src/lib/appAuth.tsx` 全文**

```tsx
import { useAuth } from '@clerk/clerk-react';
import { createContext, useContext, useMemo } from 'react';
import type { JSX, ReactNode } from 'react';

/** The slice of Clerk's auth state the app reads. Signed-out values outside Clerk mode. */
export type AppAuth = {
  getToken: (options?: { organizationId?: string; skipCache?: boolean }) => Promise<string | null>;
  /** undefined while Clerk is still restoring the session. */
  isSignedIn: boolean | undefined;
  orgId: string | null | undefined;
};

/** No-login mode (no VITE_CLERK_PUBLISHABLE_KEY): nobody is signed in and there is never a token. */
export const SIGNED_OUT_APP_AUTH: AppAuth = {
  getToken: async () => null,
  isSignedIn: false,
  orgId: null,
};

const AppAuthContext = createContext<AppAuth>(SIGNED_OUT_APP_AUTH);

/** Must sit inside <ClerkProvider>. Without it, useAppAuth() reads SIGNED_OUT_APP_AUTH. */
export function ClerkAppAuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const { getToken, isSignedIn, orgId } = useAuth();
  const value = useMemo<AppAuth>(() => ({ getToken, isSignedIn, orgId }), [getToken, isSignedIn, orgId]);
  return <AppAuthContext.Provider value={value}>{children}</AppAuthContext.Provider>;
}

export function useAppAuth(): AppAuth {
  return useContext(AppAuthContext);
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `bun test tests/appAuth.test.ts`
Expected: 2 pass。

- [ ] **Step 5: 在 `src/main.tsx` 只在 Clerk 分支挂 Provider**

要替换的原文片段（import 区）：
```tsx
import { router } from './routeTree';
import { applyThemeColor, getInitialThemeColor } from './components/ThemeToggle';
```
替换后的片段：
```tsx
import { router } from './routeTree';
import { ClerkAppAuthProvider } from './lib/appAuth';
import { applyThemeColor, getInitialThemeColor } from './components/ThemeToggle';
```

要替换的原文片段（`Root` 的 Clerk 分支）：
```tsx
      <AuthenticatedRouter language={language} onLanguageChange={setLanguage} />
    </ClerkProvider>
```
替换后的片段：
```tsx
      <ClerkAppAuthProvider>
        <AuthenticatedRouter language={language} onLanguageChange={setLanguage} />
      </ClerkAppAuthProvider>
    </ClerkProvider>
```

`UnauthenticatedRouter` 分支保持不变：不挂 Provider，`useAppAuth()` 自动读到默认值。`AuthenticatedRouter` 内部继续使用 Clerk 的 `useAuth()` 读取 `isSignedIn` 传给路由 context，它仍在 `ClerkProvider` 内，不需要改。

- [ ] **Step 6: `src/App.tsx` 改用 `useAppAuth`**

要替换的原文片段（文件开头）：
```tsx
import { useAuth } from '@clerk/clerk-react';
import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';
```
替换后的片段：
```tsx
import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';
```

要替换的原文片段（`validateFile` import）：
```tsx
import { validateFile } from '@/lib/fileValidation';
```
替换后的片段：
```tsx
import { useAppAuth } from '@/lib/appAuth';
import { validateFile } from '@/lib/fileValidation';
```

要替换的原文片段（`App` 组件内）：
```tsx
  const { getToken, isSignedIn, orgId } = useAuth();
```
替换后的片段：
```tsx
  const { getToken, isSignedIn, orgId } = useAppAuth();
```

- [ ] **Step 7: `src/hooks/useBillingStatus.ts` 改用 `useAppAuth`**

要替换的原文片段：
```ts
import { useAuth } from '@clerk/clerk-react';
import { useCallback, useEffect, useState } from 'react';
```
替换后的片段：
```ts
import { useCallback, useEffect, useState } from 'react';
import { useAppAuth } from '@/lib/appAuth';
```

要替换的原文片段：
```ts
  const { getToken, isSignedIn } = useAuth();
```
替换后的片段：
```ts
  const { getToken, isSignedIn } = useAppAuth();
```

无登录时 `isSignedIn === false`，`refresh()` 第一行就返回，不会发起 `/billing/status` 请求。

- [ ] **Step 8: `src/components/BillingModal.tsx` 改用 `useAppAuth`**

要替换的原文片段：
```tsx
import { useAuth } from '@clerk/clerk-react';
import { AlertTriangle, Check, CreditCard, Sparkles, X, Zap } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { showToast } from '@/lib/notifications';
```
替换后的片段：
```tsx
import { AlertTriangle, Check, CreditCard, Sparkles, X, Zap } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Dialog } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
```

要替换的原文片段：
```tsx
  const { getToken } = useAuth();
```
替换后的片段：
```tsx
  const { getToken } = useAppAuth();
```

`BillingModal` 仍然始终挂载；无登录时它只会在用户主动打开时读到 `getToken` 恒为 `null`，不会再因为没有 `ClerkProvider` 而抛错。

- [ ] **Step 9: 全量验证**

Run: `bunx tsc --noEmit && bun test`
Expected: 无类型错误；269 pass（267 + 新增 2）。
Run: `grep -n "useAuth" src/App.tsx src/hooks/useBillingStatus.ts src/components/BillingModal.tsx`
Expected: 无输出（这三个文件不再直接使用 Clerk `useAuth`）。

- [ ] **Step 10: Commit**

```bash
git add src/lib/appAuth.tsx tests/appAuth.test.ts src/main.tsx src/App.tsx src/hooks/useBillingStatus.ts src/components/BillingModal.tsx
git commit -m "fix(app): read auth through a Clerk-optional app auth context"
```

---

### Task 3: 给样式面板和状态栏补上可访问名称

**Files:**
- Modify: `src/components/Inspector.tsx`（`<aside>` ≈line 136；标题 `<h2>` ≈line 140，截至 4ce8951）
- Modify: `src/routeTree.tsx`（`EditorPage` 左下角状态栏 `<div>` ≈line 294）
- Modify: `src/i18n.ts`（en `objects` ≈line 501；zh `objects` ≈line 1038）

**Interfaces:**
- Produces（Task 4–7 依赖的 landmark）：
  - `page.getByRole('complementary', { name: 'Style' })` → Inspector 样式面板。
  - `page.getByRole('group', { name: 'Board status' })` → 左下角状态栏，文本形如 `Select 100% 6 objects`。
- Consumes: 既有 `t.style`（en `Style` / zh `样式`）、`t.objects`（en `objects` / zh `个对象`）。

- [ ] **Step 1: Inspector 用已有标题命名 landmark**

`src/components/Inspector.tsx` 中要替换的原文片段（`<aside>` 开始标签）：
```tsx
    <aside className="fixed right-4 top-[104px] z-50 grid max-h-[calc(100vh-130px)] w-[290px] gap-4.5 overflow-auto rounded-xl p-4 max-[1050px]:hidden glass-panel">
```
替换后的片段：
```tsx
    <aside aria-labelledby="board-inspector-heading" className="fixed right-4 top-[104px] z-50 grid max-h-[calc(100vh-130px)] w-[290px] gap-4.5 overflow-auto rounded-xl p-4 max-[1050px]:hidden glass-panel">
```

要替换的原文片段（标题）：
```tsx
        <h2 className="m-0 text-[15px] font-black text-slate-900 dark:text-slate-100">{t.style}</h2>
```
替换后的片段：
```tsx
        <h2 id="board-inspector-heading" className="m-0 text-[15px] font-black text-slate-900 dark:text-slate-100">{t.style}</h2>
```

这是真实的可访问性修复：页面上本来就有两个 `complementary` landmark（工具栏和 Inspector），之前 Inspector 没有名称。

- [ ] **Step 2: 状态栏加 group 名称**

`src/routeTree.tsx` 中要替换的原文片段：
```tsx
        <div className="fixed bottom-4 left-5 z-40 flex items-center gap-3 rounded-lg glass-subtle px-4 py-2 text-sm font-semibold text-slate-500 dark:text-slate-400">
```
替换后的片段：
```tsx
        <div role="group" aria-label={ctx.t.boardStatus} className="fixed bottom-4 left-5 z-40 flex items-center gap-3 rounded-lg glass-subtle px-4 py-2 text-sm font-semibold text-slate-500 dark:text-slate-400">
```

这里故意用 `group` 而不是 `status`/`output`：画布已有独立的 sr-only live region，不能再引入一个每次绘制都播报的新 live region。

- [ ] **Step 3: i18n 增加 `boardStatus`（en + zh）**

`src/i18n.ts` 英文段要替换的原文片段：
```ts
    objects: 'objects',
```
替换后的片段：
```ts
    objects: 'objects',
    boardStatus: 'Board status',
```

中文段要替换的原文片段：
```ts
    objects: '个对象',
```
替换后的片段：
```ts
    objects: '个对象',
    boardStatus: '画板状态',
```

- [ ] **Step 4: 验证**

Run: `bunx tsc --noEmit && bun test && bun run test:e2e`
Expected: 无类型错误；269 个单元测试通过；既有 7 个 E2E 通过（它们不使用新 landmark，不应受影响）。

- [ ] **Step 5: Commit**

```bash
git add src/components/Inspector.tsx src/routeTree.tsx src/i18n.ts
git commit -m "feat(board): name the inspector and status bar landmarks"
```

---

### Task 4: 共享 E2E 辅助函数 + 无登录冒烟测试

**Files:**
- Create: `e2e/helpers/editor.ts`
- Create: `e2e/editor.e2e.ts`
- Create: `tsconfig.e2e.json`

**Interfaces:**
- Consumes: Task 1 的运行环境；Task 2 的无登录修复；Task 3 的 `Style` / `Board status` landmark；既有 `Whiteboard canvas`、`Drawing tools`、`Export`、`Board file (JSON)`、`Clear board` 可访问名称；`CanvasBoard` 的 paste（`window` 监听 `paste`，读 `event.clipboardData.files`，插入视口中心）与 drop（canvas `<main>` 上的 React `onDrop`，读 `event.dataTransfer.files` 并用 `clientX/clientY` 计算画板坐标）处理路径。
- Produces（**第 2、3 份计划严格按此签名调用，不得更改**）：
  ```ts
  import type { Page } from '@playwright/test';
  import type { BoardSnapshot } from '../../src/types';

  export type E2EFile = { name: string; mimeType: string; base64: string };

  export async function openEditor(page: Page, options?: { boardId?: string; empty?: boolean }): Promise<{ errors: string[] }>;
  export async function exportBoardJson(page: Page): Promise<BoardSnapshot>;
  export async function readObjectCount(page: Page): Promise<number>;
  export async function makePngBase64(page: Page, width: number, height: number, color?: string): Promise<string>;
  export async function pasteFiles(page: Page, files: E2EFile[]): Promise<void>;
  export async function dropFiles(page: Page, point: { x: number; y: number }, files: E2EFile[]): Promise<void>;
  ```

行为约定（同样属于接口的一部分）：
- `openEditor` 导航到 `/boards/<boardId>`，等待画布、工具栏、样式面板可见；`boardId` 缺省生成 `e2e-<uuid>`；`empty: true` 通过样式面板的 `Clear board` 清空种子图形并等到计数为 0。
- 返回的 `errors` 是**持续收集**的数组，测试结尾必须 `expect(errors).toEqual([])`。它收集：`pageerror`、TanStack Router 开发态的路由渲染错误警告、任何非本机 HTTP(S) 请求。
- `exportBoardJson` 通过顶栏 `Export` → `Board file (JSON)` 的真实下载读取快照，并等待导出菜单关闭，避免后续 paste/快捷键被 `[role="menu"]` 抑制。
- `readObjectCount` 是即时读取；需要等待变化时用 `await expect.poll(() => readObjectCount(page)).toBe(n)`。
- `pasteFiles` / `dropFiles` 只负责派发事件；图片插入要经过 `FileReader` + `Image.onload`，调用方必须用 `expect.poll` 等计数变化。
- `dropFiles` 的 `point` 是**屏幕坐标**；若该点被面板覆盖会直接抛错，防止测试误把文件拖到 UI 上。

- [ ] **Step 1: 新建 `e2e/helpers/editor.ts` 全文**

```ts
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

/** Shared by pasteFiles/dropFiles: the DataTransfer is built in the page and
 *  passed into the page function as a JSHandle. */
async function dispatchInPage(
  page: Page,
  target: Locator,
  buildEvent: (dataTransfer: DataTransfer) => Event,
  files: E2EFile[],
): Promise<void> {
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await page.evaluate(
    ({ transfer, files: incoming }) => {
      for (const file of incoming) {
        const binary = atob(file.base64);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        transfer.items.add(new File([bytes], file.name, { type: file.mimeType }));
      }
    },
    { transfer: dataTransfer, files },
  );
  await target.evaluate((element, event) => element.dispatchEvent(event), buildEvent(dataTransfer));
  await dataTransfer.dispose();
}

/** 向画布派发一个带这些文件的 paste 事件（合成 ClipboardEvent + DataTransfer）。 */
export async function pasteFiles(page: Page, files: E2EFile[]): Promise<void> {
  // A real paste targets the focused element; the canvas handler ignores text
  // fields, so focus the canvas region first.
  await canvasRegion(page).focus();
  await dispatchInPage(
    page,
    canvasRegion(page),
    (dataTransfer) => new ClipboardEvent('paste', { clipboardData: dataTransfer, bubbles: true, cancelable: true }),
    files,
  );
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
  await dispatchInPage(
    page,
    target,
    (dataTransfer) => new DragEvent('drop', { clientX: point.x, clientY: point.y, dataTransfer, bubbles: true, cancelable: true }),
    files,
  );
}
```

- [ ] **Step 2: 新建 `e2e/editor.e2e.ts`（先只含场景 a）**

```ts
import { expect, test } from '@playwright/test';
import { exportBoardJson, openEditor, readObjectCount } from './helpers/editor';

test('opens the real editor without Clerk and without page errors', async ({ page }) => {
  const boardId = 'e2e-open-without-clerk';
  const { errors } = await openEditor(page, { boardId });

  await expect(page.getByRole('region', { name: 'Whiteboard canvas' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Drawing tools' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Style' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  // ClerkSaveControls / ClerkUserMenu are not rendered in no-login mode.
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
  expect(await readObjectCount(page)).toBeGreaterThan(0);

  const snapshot = await exportBoardJson(page);
  // openBoardById adopts the id from the route in no-login mode.
  expect(snapshot.boardId).toBe(boardId);
  expect(snapshot.shapes.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
```

- [ ] **Step 3: 新建 `tsconfig.e2e.json`，让辅助函数的签名也受类型检查**

根 `tsconfig.json` 只 include `src`，Playwright 只是转译不做类型检查；这个文件专门覆盖 E2E。

```json
{
  "extends": "./tsconfig.json",
  "include": ["e2e", "playwright.config.ts", "src/vite-env.d.ts"]
}
```

`src/vite-env.d.ts` 必须包含进来：`e2e/canvasHarness.tsx` 会 `import '../src/tailwind.css'`，CSS 模块声明来自 `vite/client`。

- [ ] **Step 4: 运行场景 a 与类型检查**

Run: `bunx playwright test e2e/editor.e2e.ts`
Expected: 1 pass；无 `pageerror`、无外部请求。若超时，错误信息里会附带 `errors` 数组和页面文本（例如 Clerk Provider 报错），先按 Global Constraints 修产品。
Run: `bunx tsc -p tsconfig.e2e.json --noEmit`
Expected: 无类型错误。

- [ ] **Step 5: Commit**

```bash
git add e2e/helpers/editor.ts e2e/editor.e2e.ts tsconfig.e2e.json
git commit -m "test(e2e): add shared editor helpers and a no-login smoke test"
```

---

### Task 5: 场景 b/c —— 画矩形与样式面板编辑

**Files:**
- Modify: `e2e/editor.e2e.ts`（在场景 a 之后追加两个测试）

**Interfaces:**
- Consumes: Task 4 的 `openEditor` / `exportBoardJson` / `readObjectCount`；既有工具按钮 `Rectangle`、填充色按钮 `Fill #dcfce7`（来自 `src/boardData.ts` 的 `colors`）、`Stroke width …` slider、多选标签 `2 selected`（`t.selectedCount(2)`）。
- Produces: 无新接口；只增加测试覆盖。
- 坐标依据（1280×800 视口）：画布初始 `scale = 1`、`position = { x: innerWidth / 2 - 60 = 580, y: innerHeight / 2 + 24 = 424 }`。点选工具点画布会得到以点击点为中心的 220×132 默认矩形（`CanvasBoard` 的 `DEFAULT_SHAPE_SIZE`）。测试点击 `(300,250)`、`(620,250)`，均避开 Topbar、工具栏、Inspector 与底部状态栏。

- [ ] **Step 1: 追加场景 b 和 c**

要替换的原文片段（`e2e/editor.e2e.ts` 当前文件末尾，场景 a 的最后三行）：
```ts
  expect(snapshot.shapes.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
```
替换后的片段：
```ts
  expect(snapshot.shapes.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('rectangle tool adds a shape that appears in the exported board', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  const rectangle = snapshot.shapes[0];
  if (rectangle.type !== 'rectangle') throw new Error(`expected a rectangle, got ${rectangle.type}`);
  expect(rectangle.width).toBe(220);
  expect(rectangle.height).toBe(132);
  expect(rectangle.fill).toBe('#e0f2fe');
  expect(errors).toEqual([]);
});

test('style panel edits one fill and the stroke width of a multi-selection', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });
  const panel = page.getByRole('complementary', { name: 'Style' });

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  // The new rectangle is selected after drawing; the swatch patches its fill.
  await panel.getByRole('button', { name: 'Fill #dcfce7', exact: true }).click();
  let snapshot = await exportBoardJson(page);
  const filled = snapshot.shapes[0];
  if (filled.type !== 'rectangle') throw new Error(`expected a rectangle, got ${filled.type}`);
  expect(filled.fill).toBe('#dcfce7');

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 620, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(2);
  // Shift-click adds the first rectangle to the selection.
  await canvas.click({ position: { x: 300, y: 250 }, modifiers: ['Shift'] });
  await expect.poll(() => panel.getByText('2 selected', { exact: true }).count()).toBeGreaterThan(0);

  // Keyboard drives a real native input/change event on the range input;
  // End jumps to max="16". The canvas shortcut handler ignores End on sliders.
  const strokeWidth = panel.getByRole('slider', { name: 'Stroke width' });
  await strokeWidth.focus();
  await strokeWidth.press('End');
  await expect(strokeWidth).toHaveValue('16');
  await expect.poll(() => panel.getByText('2 selected', { exact: true }).count()).toBeGreaterThan(0);

  snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(2);
  for (const shape of snapshot.shapes) {
    if (shape.type !== 'rectangle') throw new Error('expected rectangles only');
    expect(shape.strokeWidth).toBe(16);
  }
  expect(errors).toEqual([]);
});
```

- [ ] **Step 2: 运行编辑器 E2E 与类型检查**

Run: `bunx playwright test e2e/editor.e2e.ts && bunx tsc -p tsconfig.e2e.json --noEmit`
Expected: 3 pass（a、b、c）；无类型错误。注意 Inspector 的头部和 Layers 区都会渲染 `2 selected`，所以这里用 `getByText(...).count()` 判断多选标签出现，而不是会触发严格模式冲突的 `toBeVisible()`。若计数一直为 0，先检查 Shift 点选是否真的命中第一个矩形，不要改成直接调用 `applyStylePatch` 之类的单元级绕过。

- [ ] **Step 3: Commit**

```bash
git add e2e/editor.e2e.ts
git commit -m "test(e2e): cover drawing and style panel edits in the real editor"
```

---

### Task 6: 场景 d/e —— 右键菜单、缩放、撤销/重做

**Files:**
- Modify: `e2e/editor.e2e.ts`（在场景 c 之后追加两个测试）

**Interfaces:**
- Consumes: Task 4 辅助函数；Radix `ContextMenu` 的 `menuitem`（`Lock`、`Group`，其可访问名称带有快捷键后缀，因此用 `/^Lock/`、`/^Group/` 匹配）；Topbar 的 `Zoom in` / `Zoom out` / `Undo` / `Redo` 按钮；Task 3 的 `Board status` 状态栏（含 `100%` 缩放文本）。
- Produces: 无新接口。

- [ ] **Step 1: 追加场景 d 和 e**

要替换的原文片段（当前文件末尾，场景 c 的最后六行）：
```ts
  for (const shape of snapshot.shapes) {
    if (shape.type !== 'rectangle') throw new Error('expected rectangles only');
    expect(shape.strokeWidth).toBe(16);
  }
  expect(errors).toEqual([]);
});
```
替换后的片段：
```ts
  for (const shape of snapshot.shapes) {
    if (shape.type !== 'rectangle') throw new Error('expected rectangles only');
    expect(shape.strokeWidth).toBe(16);
  }
  expect(errors).toEqual([]);
});

test('context menu locks a shape and groups a multi-selection', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });
  const panel = page.getByRole('complementary', { name: 'Style' });

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  // Right-clicking the selected rectangle keeps it selected and opens the menu.
  await canvas.click({ button: 'right', position: { x: 300, y: 250 } });
  await page.getByRole('menuitem', { name: /^Lock/ }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  let snapshot = await exportBoardJson(page);
  expect(snapshot.shapes[0].locked).toBe(true);

  // Start over with two fresh rectangles for the grouping half.
  await panel.getByRole('button', { name: 'Clear board', exact: true }).click();
  await expect.poll(() => readObjectCount(page)).toBe(0);
  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);
  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 620, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(2);
  await canvas.click({ position: { x: 300, y: 250 }, modifiers: ['Shift'] });
  await expect.poll(() => panel.getByText('2 selected', { exact: true }).count()).toBeGreaterThan(0);

  await canvas.click({ button: 'right', position: { x: 620, y: 250 } });
  await page.getByRole('menuitem', { name: /^Group/ }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);

  snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(2);
  const [first, second] = snapshot.shapes;
  expect(first.groupId).toBeDefined();
  expect(second.groupId).toBe(first.groupId);
  expect(errors).toEqual([]);
});

test('topbar zoom buttons and undo/redo drive the real editor state', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const tools = page.getByRole('complementary', { name: 'Drawing tools' });
  const status = page.getByRole('group', { name: 'Board status' });
  const readZoom = async () => {
    const text = await status.innerText();
    const match = text.match(/(\d+)%/);
    if (!match) throw new Error(`No zoom percentage in the status bar: ${JSON.stringify(text)}`);
    return Number(match[1]);
  };

  expect(await readZoom()).toBe(100);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect.poll(readZoom).toBeGreaterThan(100);
  const zoomedIn = await readZoom();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await expect.poll(readZoom).toBeLessThan(zoomedIn);

  await tools.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await canvas.click({ position: { x: 300, y: 250 } });
  await expect.poll(() => readObjectCount(page)).toBe(1);

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => readObjectCount(page)).toBe(0);
  await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  expect(errors).toEqual([]);
});
```

- [ ] **Step 2: 运行编辑器 E2E 与类型检查**

Run: `bunx playwright test e2e/editor.e2e.ts && bunx tsc -p tsconfig.e2e.json --noEmit`
Expected: 5 pass（a–e）；无类型错误。右键菜单未出现时，先确认右键点确实命中图形而不是 Transformer 手柄或空白画布；不得用直接调用 command 的方式替代真实右键。

- [ ] **Step 3: Commit**

```bash
git add e2e/editor.e2e.ts
git commit -m "test(e2e): cover context menu, zoom and history in the real editor"
```

---

### Task 7: 场景 f/g —— 图片粘贴/拖放与快捷键帮助

**Files:**
- Modify: `e2e/editor.e2e.ts`（import 行 + 在场景 e 之后追加三个测试）

**Interfaces:**
- Consumes: Task 4 的 `makePngBase64` / `pasteFiles` / `dropFiles`；`insertImageFile` → `insertImageFromSource` 的既有行为（PNG 以 `data:image/png;base64,...` 内嵌；小于 80px 的图片按 80×80 最小尺寸插入；drop 以落点为中心）；`ShortcutsDialog` 的 `dialog` 可访问名称 `Keyboard shortcuts`。
- Produces: 无新接口；此 Task 之后共享辅助函数全部被真实测试使用。

- [ ] **Step 1: 更新 import**

要替换的原文片段：
```ts
import { exportBoardJson, openEditor, readObjectCount } from './helpers/editor';
```
替换后的片段：
```ts
import { dropFiles, exportBoardJson, makePngBase64, openEditor, pasteFiles, readObjectCount } from './helpers/editor';
```

- [ ] **Step 2: 追加场景 f（两个测试）和场景 g**

要替换的原文片段（当前文件末尾，场景 e 的最后三行）：
```ts
  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  expect(errors).toEqual([]);
});
```
替换后的片段：
```ts
  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('pasting a PNG file inserts an image shape with a data URL source', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const base64 = await makePngBase64(page, 24, 18, '#ff0000');

  await pasteFiles(page, [{ name: 'red.png', mimeType: 'image/png', base64 }]);
  // FileReader + Image.onload are asynchronous; wait for the commit.
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  const image = snapshot.shapes[0];
  if (image.type !== 'image') throw new Error(`expected an image, got ${image.type}`);
  expect(image.name).toBe('red.png');
  expect(image.src.startsWith('data:image/png')).toBe(true);
  expect(errors).toEqual([]);
});

test('dropping a PNG file on the canvas inserts an image at the drop point', async ({ page }) => {
  const { errors } = await openEditor(page, { empty: true });
  const base64 = await makePngBase64(page, 24, 18, '#22c55e');

  await dropFiles(page, { x: 450, y: 550 }, [{ name: 'green.png', mimeType: 'image/png', base64 }]);
  await expect.poll(() => readObjectCount(page)).toBe(1);

  const snapshot = await exportBoardJson(page);
  expect(snapshot.shapes).toHaveLength(1);
  const image = snapshot.shapes[0];
  if (image.type !== 'image') throw new Error(`expected an image, got ${image.type}`);
  expect(image.name).toBe('green.png');
  expect(image.src.startsWith('data:image/png')).toBe(true);
  // At 1280x800 the initial viewport is scale 1 with position (580, 424), so
  // screen point (450, 550) is board point (-130, 126). A 24x18 image is stored
  // at the 80x80 minimum size, centred on that point.
  expect(image.width).toBe(80);
  expect(image.height).toBe(80);
  expect(image.x).toBeCloseTo(-170);
  expect(image.y).toBeCloseTo(86);
  expect(errors).toEqual([]);
});

test('question mark opens the shortcuts dialog and Escape closes it', async ({ page }) => {
  const { errors } = await openEditor(page);
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });

  await canvas.focus();
  // "?" on the US keyboard layout forced by locale en-US. Focus must not be in
  // a text input, otherwise the canvas shortcut handler ignores the key.
  await page.keyboard.press('Shift+Slash');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Press ? on the canvas to open this list.')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});
```

- [ ] **Step 3: 运行编辑器 E2E 与类型检查**

Run: `bunx playwright test e2e/editor.e2e.ts && bunx tsc -p tsconfig.e2e.json --noEmit`
Expected: 8 pass（a–g）；无类型错误。若粘贴/拖放后计数一直为 0，先检查是否有 `[role="menu"]` 或 `[role="dialog"]` 仍挂在 DOM 上（`CanvasBoard` 会因此忽略 paste），再检查文件名/MIME 是否通过 `validateFile`（`red.png` + `image/png` 一定合法）。

- [ ] **Step 4: Commit**

```bash
git add e2e/editor.e2e.ts
git commit -m "test(e2e): cover image paste, drop and the shortcuts dialog"
```

---

### Task 8: 整体验证与 PR 前人工检查清单

**Files:** 无（只验证；发现问题回到对应 Task 的文件修复并重跑该 Task）

**Interfaces:**
- Consumes: Task 1–7 的全部产物。
- Produces: 一个可独立合并的 PR；合并后第 2、3 份计划从新的 `origin/main` 拉分支并 import `e2e/helpers/editor.ts`。

- [ ] **Step 1: 全量自动化验证**

依次运行（后一条只有在前一条通过后才执行）：
```bash
bunx tsc --noEmit
bunx tsc -p tsconfig.e2e.json --noEmit
bun test
bun run build
bun run test:e2e
```
Expected:
- 两个 tsc 命令都无错误。
- `bun test`：269 pass、0 fail（基线 267 + `tests/appAuth.test.ts` 2）。
- `bun run build` 成功（包含 `tsc -b` 与 Vite build）。
- `bun run test:e2e`：15 pass、0 fail = 既有 `e2e/canvas.e2e.ts` 7 + 新 `e2e/editor.e2e.ts` 8。

- [ ] **Step 2: 变更范围检查**

Run: `git status --short && git diff --stat origin/main...HEAD`
Expected: 代码变更只出现 File Structure 中列出的 13 个文件（`docs/superpowers/plans/*.md` 计划文档可单独提交或保持未跟踪）；没有 `.env`、`bun.lock`、`dist/`、`test-results/`、`playwright-report/`、`vite.config.js`、`*.tsbuildinfo` 等生成物或密钥文件被提交。
Run: `git log --oneline origin/main..HEAD`
Expected: 7 个 Task 提交（若中途有修复提交也可以），提交信息全英文、无 `Co-Authored-By`。

- [ ] **Step 3: 共享接口逐项核对（给第 2、3 份计划的承诺）**

打开 `e2e/helpers/editor.ts`，逐个确认以下签名与 Task 4 的 Interfaces 块完全一致，且没有被后续 Task 改名或改参数：
`E2EFile`、`openEditor(page, options?)`、`exportBoardJson(page)`、`readObjectCount(page)`、`makePngBase64(page, width, height, color?)`、`pasteFiles(page, files)`、`dropFiles(page, point, files)`。
确认 `openEditor` 的 `errors` 会覆盖 `pageerror`、路由渲染错误和非本机请求；确认 `dropFiles` 使用屏幕坐标、`exportBoardJson` 走真实下载。任何一处不一致都必须在本 PR 内修正，不能留给第 2、3 份计划适配。

- [ ] **Step 4: 人工浏览器检查（无登录模式）**

```bash
VITE_CLERK_PUBLISHABLE_KEY= VITE_API_ENDPOINT= VITE_SENTRY_DSN= bun run dev -- --host 127.0.0.1 --port 5199 --strictPort
```
在 Chrome 打开 `http://127.0.0.1:5199/boards/manual-check`，确认：
- 页面不出现 `useAuth can only be used within the <ClerkProvider />`，画布、顶栏、工具栏、样式面板、左下状态栏都渲染。
- 画一个矩形、改填充色、Shift 多选改线宽、右键锁定/编组、撤销/重做、导出 JSON、粘贴一张图片、`?` 打开并 `Esc` 关闭快捷键帮助均正常。
- DevTools Network 没有对 Clerk、Sentry 或任何 API 的请求；Console 没有未捕获异常。
- 已知遗留复现并记录即可，不在本 PR 修复：顶栏第三个 island 在 1280 宽换行遮住工具栏顶部；minimap 被 Inspector 覆盖；进入 `/app`、`/assets`、`/articles` 等其他路由仍可能因直接使用 Clerk 而报错。

- [ ] **Step 5: 人工浏览器检查（带 Clerk 的正常开发模式，确认没有回归）**

直接用普通 `bun run dev`（读取本地 `.env`）启动，登录后打开一个画板：
- 画板能加载/保存，撤销/重做、导出 JSON、粘贴图片正常。
- 打开一次 BillingModal 再关闭，确认 `useAppAuth` 在 Clerk 分支下仍能取到 token，没有 Provider 相关报错。
- 打开一次 ShareBoardModal（它会用到 App 的 `getActiveWorkspaceToken`，间接受本 PR 影响），确认分享开关能正常读取状态。

- [ ] **Step 6: 开 PR**

推送当前分支并创建一个 PR（不要与第 2、3 份计划叠 PR）：
- Title: `feat(app): support no-login editor and add editor E2E foundation`
- Body 必须包含：
  - 无登录崩溃的根因与 `useAppAuth` 方案一句话说明；
  - Playwright 强制无登录/无 Sentry/假 API、`reuseExistingServer: false` 的理由（避免复用带 Clerk 的开发服务器而静默跑在登录态）；
  - `e2e/helpers/editor.ts` 的 6 个函数签名原文，注明第 2、3 份计划依赖；
  - 验证结果原文：`bun test` 269 pass、`bun run test:e2e` 15 pass、两个 tsc 命令与 `bun run build` 通过；
  - 已知遗留：其他路由的无登录支持、登录态 E2E、CI、Topbar 换行遮挡与 minimap 被 Inspector 覆盖均不在本 PR。
- 合并后通知第 2、3 份计划的作者：从新的 `origin/main` 拉分支，直接 `import { openEditor, exportBoardJson, readObjectCount, makePngBase64, pasteFiles, dropFiles } from './helpers/editor'`（路径按各自测试文件位置调整）。

