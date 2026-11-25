# Article Editor UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 优化文章页（`/articles/$articleId`）和公开阅读页的交互：斜杠菜单可键盘操作、中文界面下英文关键字可匹配、无结果有空状态；弹层可关闭；链接改为内联弹层；Cmd/Ctrl+S 保存、"未保存"状态、离开提醒；浮动工具栏显示激活态并本地化；AI 改写先预览再替换；文章列表删除二次确认并显示更新时间；编辑器显示字数；公开页显示目录。

**Architecture:** 所有可判定逻辑抽成纯函数模块（`slashCommands.ts`、`articleLink.ts`、`articleSaveState.ts`、`articleFormatState.ts`、`articleStats.ts`、`articleHeadings.ts`），用 `bun test` 做单元测试；React 组件只负责接线。弹层的"点外部/Esc 关闭"统一用一个 `useDismiss` hook。编辑器键盘事件通过 ref 读取最新的斜杠菜单状态，避免 TipTap `editorProps` 闭包过期。

**Tech Stack:** React 19、TipTap v3（`@tiptap/react` 3.23，`useEditorState`、`BubbleMenu`）、TanStack Router/Query、Clerk、shadcn/ui、Tailwind 4、sonner、Bun test。

**基线:** 本地 main `6532f5d`。新分支建议名 `feat/article-editor-ux`，从最新 `origin/main` 拉出。

## Global Constraints

- 只创建/修改 **File Structure** 表中的文件。不改服务端、不改数据库、不加依赖。
- 新增文案必须同时加入 `src/i18n.ts` 的 `en` 和 `zh` 两个对象，键名一致（`Messages` 是两者的联合类型，少一边 `tsc` 会报错）。函数型文案（如 `wordCount`）是允许的，文件里已有 `selectedCount: (count: number) => ...` 先例。
- `en` 的文章相关键在 `textOptimizeFailed`（约第 243 行）附近，`zh` 的对应位置约第 794 行。新键统一插在两边 `textOptimizeFailed` 那一行之后，按 Task 顺序追加。
- 仓库多数 `src/**` 文件是 CRLF 行尾。编辑时只替换目标片段，不要整文件重排或转换行尾。新建文件用 LF 即可。
- `ArticleEditor` 直接调用 Clerk `useAuth()`，无登录模式下会崩溃，因此本计划**不**写文章编辑器 E2E。UI 接线用 `bunx tsc --noEmit`、`bun run build` 和最后的人工检查清单验证。
- 已有行为保持不变：自动保存延迟 `AUTOSAVE_DELAY_MS`、标题 Enter/↓ 进入正文、正文首行 ↑ 回到标题、分享确认弹窗、Markdown 粘贴。
- 提交信息用英文 Conventional Commits（`feat(articles): ...`、`test(articles): ...`），末尾附：
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- 每个 Task 结尾跑该 Task 的验证命令并提交。

## 不在本计划范围

- 应用内路由跳转（点"返回"等）时的未保存拦截。本计划只做浏览器级 `beforeunload`；自动保存 1.4 秒内的修改在应用内跳转时仍可能丢失，记录为后续事项。
- 文章编辑器的无登录模式支持与 E2E。
- 相对时间（"3 分钟前"）。更新时间沿用 `SavedBoardList` 的 `t.updated + toLocaleString()` 写法，保持全站一致。

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `src/features/articles/slashCommands.ts` | Create | 斜杠命令关键字表、`filterSlashCommands`、`nextSlashIndex`、`slashMenuKeyAction` |
| `tests/slashCommands.test.ts` | Create | 斜杠过滤与键盘导航单测 |
| `src/features/articles/useDismiss.ts` | Create | 点外部 / Esc 关闭弹层的 hook |
| `src/features/articles/articleLink.ts` | Create | `normalizeLinkUrl` |
| `tests/articleLink.test.ts` | Create | 链接规范化单测 |
| `src/features/articles/components/ArticleLinkPopover.tsx` | Create | 内联链接编辑弹层 |
| `src/features/articles/articleSaveState.ts` | Create | `isSaveShortcut`、`hasUnsavedChanges`、`resolveSaveStatusLabel` |
| `tests/articleSaveState.test.ts` | Create | 保存快捷键与状态文案单测 |
| `src/features/articles/articleFormatState.ts` | Create | `readFormatState`、`toggleButtonState` |
| `tests/articleFormatState.test.ts` | Create | 工具栏激活态单测 |
| `src/features/articles/components/ArticleRewritePreview.tsx` | Create | AI 改写预览弹层 |
| `src/features/articles/articleStats.ts` | Create | `countArticleWords`、`canApplyRewrite` |
| `tests/articleStats.test.ts` | Create | 字数统计与改写可应用判断单测 |
| `src/features/articles/articleHeadings.ts` | Create | `extractArticleHeadings` |
| `tests/articleHeadings.test.ts` | Create | 目录提取单测 |
| `src/features/articles/components/ArticleEditor.tsx` | Modify | 斜杠菜单、弹层、链接、保存、AI 预览、字数接线 |
| `src/features/articles/components/ArticleBubbleMenu.tsx` | Modify | 激活态、本地化 title/aria-label、AI 按钮文字 |
| `src/features/articles/components/ArticleList.tsx` | Modify | 删除确认弹窗、更新时间 |
| `src/features/articles/components/PublicArticleView.tsx` | Modify | 目录导航 |
| `src/i18n.ts` | Modify | 新增文案（en + zh） |

## Interfaces

后面的 Task 按这些签名互相调用，实现时保持一致：

```ts
// src/features/articles/slashCommands.ts
export const slashCommandKeywords: Record<SlashCommand, readonly string[]>;
export type SlashCommandOption = { id: SlashCommand; label: string; description: string };
export function filterSlashCommands<T extends SlashCommandOption>(commands: readonly T[], query: string): T[];
export function nextSlashIndex(current: number, delta: 1 | -1, total: number): number;
export type SlashKeyEvent = { key: string; isComposing?: boolean; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean };
export function slashMenuKeyAction(event: SlashKeyEvent): 'next' | 'prev' | 'run' | null;

// src/features/articles/useDismiss.ts
export function useDismiss(open: boolean, onDismiss: () => void, ref: RefObject<HTMLElement | null>): void;

// src/features/articles/articleLink.ts
export type NormalizedLink = { kind: 'remove' } | { kind: 'set'; href: string } | { kind: 'invalid' };
export function normalizeLinkUrl(input: string): NormalizedLink;

// src/features/articles/articleSaveState.ts
export type ShortcutEvent = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };
export function isSaveShortcut(event: ShortcutEvent): boolean;
export function hasUnsavedChanges(changeVersion: number, savedVersion: number): boolean;
export function resolveSaveStatusLabel(input: { dirty: boolean; saving: boolean; status: string; unsavedLabel: string; failedLabel: string }): string;

// src/features/articles/articleFormatState.ts
export type ArticleBlockType = 'paragraph' | 'h1' | 'h2' | 'h3';
export type ArticleFormatState = { block: ArticleBlockType; bold: boolean; italic: boolean; bulletList: boolean; orderedList: boolean; blockquote: boolean; link: boolean };
export type FormatStateSource = { isActive: (name: string, attributes?: Record<string, unknown>) => boolean };
export function readFormatState(editor: FormatStateSource): ArticleFormatState;
export function toggleButtonState(active: boolean): { className: string; 'aria-pressed': boolean };

// src/features/articles/articleStats.ts
export function countArticleWords(text: string): number;
export function canApplyRewrite(currentText: string, originalText: string): boolean;

// src/features/articles/articleHeadings.ts
export type ArticleHeading = { level: 1 | 2 | 3; text: string; index: number };
export function extractArticleHeadings(content: unknown): ArticleHeading[];
```

---

## Task 1: 斜杠命令纯函数

**Files:**
- Create: `src/features/articles/slashCommands.ts`
- Create: `tests/slashCommands.test.ts`

**Interfaces:** 见上方 `slashCommands.ts`。

- [ ] **Step 1: 写失败测试** `tests/slashCommands.test.ts`

```ts
import { describe, expect, test } from 'bun:test';
import type { SlashCommand } from '../src/features/articles/articleEditorConfig';
import { filterSlashCommands, nextSlashIndex, slashCommandKeywords, slashMenuKeyAction } from '../src/features/articles/slashCommands';

const zhCommands: Array<{ id: SlashCommand; label: string; description: string }> = [
  { id: 'paragraph', label: '正文', description: '普通段落文本' },
  { id: 'heading1', label: '一级标题', description: '大号章节标题' },
  { id: 'heading2', label: '二级标题', description: '中号章节标题' },
  { id: 'bullet', label: '无序列表', description: '创建项目符号列表' },
  { id: 'divider', label: '分割线', description: '插入水平分隔线' },
  { id: 'board', label: '画板', description: '嵌入已保存画板' },
];

const ids = (list: Array<{ id: SlashCommand }>) => list.map((item) => item.id);

describe('filterSlashCommands', () => {
  test('empty query keeps every command in order', () => {
    expect(ids(filterSlashCommands(zhCommands, ''))).toEqual(ids(zhCommands));
  });

  test('english shorthand matches localized labels', () => {
    expect(ids(filterSlashCommands(zhCommands, 'h1'))).toEqual(['heading1']);
    expect(ids(filterSlashCommands(zhCommands, 'H2'))).toEqual(['heading2']);
    expect(ids(filterSlashCommands(zhCommands, 'list'))).toEqual(['bullet']);
    expect(ids(filterSlashCommands(zhCommands, 'canvas'))).toEqual(['board']);
  });

  test('localized label and description still match', () => {
    expect(ids(filterSlashCommands(zhCommands, '标题'))).toEqual(['heading1', 'heading2']);
    expect(ids(filterSlashCommands(zhCommands, '分隔'))).toEqual(['divider']);
  });

  test('no match returns an empty list instead of everything', () => {
    expect(filterSlashCommands(zhCommands, 'zzz')).toEqual([]);
  });

  test('every command has lowercase ascii keywords', () => {
    for (const keywords of Object.values(slashCommandKeywords)) {
      expect(keywords.length).toBeGreaterThan(0);
      for (const keyword of keywords) expect(keyword).toMatch(/^[a-z0-9]+$/);
    }
  });
});

describe('slash menu keyboard', () => {
  test('nextSlashIndex wraps in both directions', () => {
    expect(nextSlashIndex(0, 1, 3)).toBe(1);
    expect(nextSlashIndex(2, 1, 3)).toBe(0);
    expect(nextSlashIndex(0, -1, 3)).toBe(2);
    expect(nextSlashIndex(5, 1, 0)).toBe(0);
  });

  test('maps arrow and enter keys', () => {
    expect(slashMenuKeyAction({ key: 'ArrowDown' })).toBe('next');
    expect(slashMenuKeyAction({ key: 'ArrowUp' })).toBe('prev');
    expect(slashMenuKeyAction({ key: 'Enter' })).toBe('run');
    expect(slashMenuKeyAction({ key: 'a' })).toBeNull();
  });

  test('ignores IME composition and modified keys', () => {
    expect(slashMenuKeyAction({ key: 'Enter', isComposing: true })).toBeNull();
    expect(slashMenuKeyAction({ key: 'Enter', shiftKey: true })).toBeNull();
    expect(slashMenuKeyAction({ key: 'Enter', metaKey: true })).toBeNull();
    expect(slashMenuKeyAction({ key: 'ArrowDown', ctrlKey: true })).toBeNull();
  });
});
```

- [ ] **Step 2: 运行，确认失败**

Run: `bun test tests/slashCommands.test.ts`
Expected: FAIL，报错找不到模块 `../src/features/articles/slashCommands`。

- [ ] **Step 3: 实现** `src/features/articles/slashCommands.ts`

```ts
import type { SlashCommand } from './articleEditorConfig';

// English shorthands so `/h1`, `/list`, `/table` work in every UI language.
export const slashCommandKeywords: Record<SlashCommand, readonly string[]> = {
  ai: ['ai', 'write', 'generate'],
  paragraph: ['p', 'paragraph', 'text'],
  heading1: ['h1', 'heading1', 'title'],
  heading2: ['h2', 'heading2', 'subtitle'],
  heading3: ['h3', 'heading3'],
  bullet: ['ul', 'bullet', 'list', 'unordered'],
  ordered: ['ol', 'ordered', 'numbered', 'list'],
  quote: ['quote', 'blockquote'],
  code: ['code', 'codeblock', 'pre'],
  divider: ['hr', 'divider', 'line', 'separator'],
  callout: ['callout', 'note', 'tip'],
  image: ['img', 'image', 'picture', 'photo'],
  table: ['table', 'grid'],
  board: ['board', 'canvas', 'whiteboard', 'embed'],
};

export type SlashCommandOption = { id: SlashCommand; label: string; description: string };

export function filterSlashCommands<T extends SlashCommandOption>(commands: readonly T[], query: string): T[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...commands];

  return commands.filter(
    (command) =>
      command.id.toLowerCase().startsWith(normalized) ||
      command.label.toLowerCase().includes(normalized) ||
      command.description.toLowerCase().includes(normalized) ||
      slashCommandKeywords[command.id].some((keyword) => keyword.startsWith(normalized)),
  );
}

export function nextSlashIndex(current: number, delta: 1 | -1, total: number): number {
  if (total <= 0) return 0;
  return (((current + delta) % total) + total) % total;
}

export type SlashKeyEvent = { key: string; isComposing?: boolean; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean };

export function slashMenuKeyAction(event: SlashKeyEvent): 'next' | 'prev' | 'run' | null {
  if (event.isComposing) return null;
  if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return null;
  if (event.key === 'ArrowDown') return 'next';
  if (event.key === 'ArrowUp') return 'prev';
  if (event.key === 'Enter') return 'run';
  return null;
}
```

- [ ] **Step 4: 运行，确认通过**

Run: `bun test tests/slashCommands.test.ts`
Expected: PASS，8 个测试全部通过。

- [ ] **Step 5: 提交**

```bash
git add src/features/articles/slashCommands.ts tests/slashCommands.test.ts
git commit -m "feat(articles): add slash command keyword filter and key mapping

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 2: 斜杠菜单接线（键盘导航、空状态）

**Files:**
- Modify: `src/features/articles/components/ArticleEditor.tsx`
- Modify: `src/i18n.ts`

**Interfaces:** 使用 Task 1 的 `filterSlashCommands`、`nextSlashIndex`、`slashMenuKeyAction`。

- [ ] **Step 1: 加文案**

`src/i18n.ts` 的 `en` 中 `textOptimizeFailed: 'Text optimization failed',` 之后加：

```ts
    slashNoResults: 'No matching blocks',
```

`zh` 中 `textOptimizeFailed: '文字优化失败',` 之后加：

```ts
    slashNoResults: '没有匹配的内容块',
```

- [ ] **Step 2: 改 import**

在 `ArticleEditor.tsx` 顶部的本地 import 区加：

```ts
import { filterSlashCommands, nextSlashIndex, slashMenuKeyAction } from '../slashCommands';
```

- [ ] **Step 3: 加状态和 ref**

在 `const [colorMenuOpen, setColorMenuOpen] = ...` 之后加：

```ts
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  // TipTap reads editorProps once; this ref always points at the latest handler.
  const slashKeyHandlerRef = useRef<(event: KeyboardEvent) => boolean>(() => false);
```

- [ ] **Step 4: 编辑器 `handleKeyDown` 先交给斜杠菜单**

把 `handleKeyDown: (_view, event) => {` 的函数体开头改为：

```ts
      handleKeyDown: (_view, event) => {
        if (slashKeyHandlerRef.current(event)) return true;
        if (event.key === 'Escape') {
```

（其余 Escape、ArrowUp 分支保持不变。）

- [ ] **Step 5: 替换过滤逻辑并挂上键盘处理**

把这一行：

```ts
  const visibleSlashCommands = slashCommands.filter((command) => command.label.toLowerCase().includes(slashMenu.query) || command.description.toLowerCase().includes(slashMenu.query));
```

替换为：

```ts
  const visibleSlashCommands = filterSlashCommands(slashCommands, slashMenu.query);
  const activeSlashIndex = Math.min(slashActiveIndex, Math.max(visibleSlashCommands.length - 1, 0));

  slashKeyHandlerRef.current = (event) => {
    if (!slashMenu.open) return false;
    const action = slashMenuKeyAction(event);
    if (!action) return false;
    if (action === 'run') {
      const command = visibleSlashCommands[activeSlashIndex];
      // With no match, let Enter insert a normal line break.
      if (!command) return false;
      event.preventDefault();
      runSlashCommand(command.id);
      return true;
    }
    event.preventDefault();
    setSlashActiveIndex(nextSlashIndex(activeSlashIndex, action === 'next' ? 1 : -1, visibleSlashCommands.length));
    return true;
  };
```

并在 `useEffect(() => { void loadBoards(); }, []);` 之前加一个重置 effect：

```ts
  useEffect(() => {
    setSlashActiveIndex(0);
  }, [slashMenu.open, slashMenu.query]);
```

- [ ] **Step 6: 渲染高亮项、空状态、滚动跟随**

在 `slashKeyHandlerRef` 声明之后加：

```ts
  const slashMenuRef = useRef<HTMLDivElement>(null);
```

在 Step 5 的重置 effect 之后加：

```ts
  useEffect(() => {
    slashMenuRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeSlashIndex, slashMenu.open]);
```

把整个 `{slashMenu.open && !articleLoading ? ( ... ) : null}` 块替换为：

```tsx
        {slashMenu.open && !articleLoading ? (
          <div
            ref={slashMenuRef}
            className="fixed z-[130] grid max-h-[360px] w-[280px] gap-2 overflow-auto rounded-lg border border-slate-200 bg-white p-2 shadow-xl"
            style={{ left: slashMenu.x, top: slashMenu.y }}
            role="listbox"
            aria-label={t.slashCommands}
          >
            <div className="text-xs font-semibold text-slate-500">{t.slashCommands}</div>
            {visibleSlashCommands.length === 0 ? <div className="px-2 py-3 text-sm text-slate-500">{t.slashNoResults}</div> : null}
            {visibleSlashCommands.map((command, index) => {
              const Icon = command.icon;
              const active = index === activeSlashIndex;
              return (
                <Button
                  key={command.id}
                  type="button"
                  variant="ghost"
                  role="option"
                  aria-selected={active}
                  className={active ? `${articleCommandItemClassName} bg-slate-100` : articleCommandItemClassName}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setSlashActiveIndex(index)}
                  onClick={() => runSlashCommand(command.id)}
                >
                  <Icon size={16} className={articleCommandIconClassName} />
                  <span className={articleCommandCopyClassName}>
                    <strong className={articleCommandTitleClassName}>{command.label}</strong>
                    <small className={articleCommandDescriptionClassName}>{command.description}</small>
                  </span>
                </Button>
              );
            })}
          </div>
        ) : null}
```

- [ ] **Step 7: 验证**

Run: `bunx tsc --noEmit && bun test tests/slashCommands.test.ts`
Expected: tsc 无输出；测试 PASS。

- [ ] **Step 8: 提交**

```bash
git add src/features/articles/components/ArticleEditor.tsx src/i18n.ts
git commit -m "feat(articles): keyboard navigation and empty state for slash menu

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 3: 弹层关闭与内联链接弹层

**Files:**
- Create: `src/features/articles/useDismiss.ts`
- Create: `src/features/articles/articleLink.ts`
- Create: `tests/articleLink.test.ts`
- Create: `src/features/articles/components/ArticleLinkPopover.tsx`
- Modify: `src/features/articles/components/ArticleEditor.tsx`
- Modify: `src/i18n.ts`

**Interfaces:** `useDismiss`、`normalizeLinkUrl`（见 Interfaces 块）。`ArticleLinkPopover` props 见 Step 6。

- [ ] **Step 1: 写失败测试** `tests/articleLink.test.ts`

```ts
import { describe, expect, test } from 'bun:test';
import { normalizeLinkUrl } from '../src/features/articles/articleLink';

describe('normalizeLinkUrl', () => {
  test('blank input removes the link', () => {
    expect(normalizeLinkUrl('')).toEqual({ kind: 'remove' });
    expect(normalizeLinkUrl('   ')).toEqual({ kind: 'remove' });
  });

  test('keeps explicit http(s) and mailto links', () => {
    expect(normalizeLinkUrl(' https://example.com ')).toEqual({ kind: 'set', href: 'https://example.com' });
    expect(normalizeLinkUrl('mailto:hi@example.com')).toEqual({ kind: 'set', href: 'mailto:hi@example.com' });
  });

  test('adds https to bare domains, including ones with a port', () => {
    expect(normalizeLinkUrl('example.com/docs')).toEqual({ kind: 'set', href: 'https://example.com/docs' });
    expect(normalizeLinkUrl('example.com:8080/x')).toEqual({ kind: 'set', href: 'https://example.com:8080/x' });
  });

  test('rejects unsafe schemes and junk', () => {
    expect(normalizeLinkUrl('javascript:alert(1)')).toEqual({ kind: 'invalid' });
    expect(normalizeLinkUrl('data:text/html,hi')).toEqual({ kind: 'invalid' });
    expect(normalizeLinkUrl('not a url')).toEqual({ kind: 'invalid' });
    expect(normalizeLinkUrl('word')).toEqual({ kind: 'invalid' });
  });
});
```

- [ ] **Step 2: 运行，确认失败**

Run: `bun test tests/articleLink.test.ts`
Expected: FAIL，找不到模块 `../src/features/articles/articleLink`。

- [ ] **Step 3: 实现** `src/features/articles/articleLink.ts`

```ts
export type NormalizedLink = { kind: 'remove' } | { kind: 'set'; href: string } | { kind: 'invalid' };

const allowedProtocols = new Set(['http:', 'https:', 'mailto:']);
// A scheme is `name:` not followed by a digit, so `example.com:8080` is a host with a port.
const schemePattern = /^[a-z][a-z0-9+.-]*:(?!\d)/i;

export function normalizeLinkUrl(input: string): NormalizedLink {
  const trimmed = input.trim();
  if (!trimmed) return { kind: 'remove' };

  const href = schemePattern.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(href);
    if (!allowedProtocols.has(url.protocol)) return { kind: 'invalid' };
    if (url.protocol !== 'mailto:' && url.hostname !== 'localhost' && !url.hostname.includes('.')) return { kind: 'invalid' };
    return { kind: 'set', href };
  } catch {
    return { kind: 'invalid' };
  }
}
```

- [ ] **Step 4: 运行，确认通过**

Run: `bun test tests/articleLink.test.ts`
Expected: PASS，4 个测试通过。

- [ ] **Step 5: 实现** `src/features/articles/useDismiss.ts`

```ts
import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/** Calls onDismiss on Escape or on a pointer press outside `ref` while `open`. */
export function useDismiss(open: boolean, onDismiss: () => void, ref: RefObject<HTMLElement | null>) {
  const onDismissRef = useRef(onDismiss);

  useLayoutEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && ref.current?.contains(event.target)) return;
      onDismissRef.current();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismissRef.current();
    };

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, ref]);
}
```

- [ ] **Step 6: 实现** `src/features/articles/components/ArticleLinkPopover.tsx`

```tsx
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Messages } from '@/i18n';
import { normalizeLinkUrl } from '../articleLink';
import { useDismiss } from '../useDismiss';

export const articleLinkPopoverWidth = 320;

type ArticleLinkPopoverProps = {
  initialUrl: string;
  hasLink: boolean;
  x: number;
  y: number;
  t: Messages;
  onApply: (href: string) => void;
  onRemove: () => void;
  onClose: () => void;
};

export function ArticleLinkPopover({ initialUrl, hasLink, x, y, t, onApply, onRemove, onClose }: ArticleLinkPopoverProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [value, setValue] = useState(initialUrl);
  const [invalid, setInvalid] = useState(false);

  useDismiss(true, onClose, formRef);

  return (
    <form
      ref={formRef}
      role="dialog"
      aria-label={t.setLink}
      className="fixed z-[140] grid gap-2 rounded-lg border border-slate-200 bg-white p-2 shadow-xl"
      style={{ left: x, top: y, width: articleLinkPopoverWidth }}
      onSubmit={(event) => {
        event.preventDefault();
        const result = normalizeLinkUrl(value);
        if (result.kind === 'invalid') {
          setInvalid(true);
          return;
        }
        if (result.kind === 'remove') {
          onRemove();
          return;
        }
        onApply(result.href);
      }}
    >
      <Input
        autoFocus
        value={value}
        placeholder={t.linkPrompt}
        aria-label={t.linkPrompt}
        aria-invalid={invalid}
        onChange={(event) => {
          setValue(event.target.value);
          setInvalid(false);
        }}
      />
      {invalid ? (
        <p className="px-1 text-xs text-red-600" role="alert">
          {t.linkInvalid}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {hasLink ? (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            {t.removeLink}
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          {t.cancel}
        </Button>
        <Button type="submit" size="sm">
          {t.linkApply}
        </Button>
      </div>
    </form>
  );
}
```

- [ ] **Step 7: 加文案**

`en`（接在 Task 2 加的 `slashNoResults` 之后）：

```ts
    linkApply: 'Apply',
    linkInvalid: 'Enter a valid http(s) or mailto link.',
```

`zh`：

```ts
    linkApply: '应用',
    linkInvalid: '请输入有效的 http(s) 或 mailto 链接。',
```

- [ ] **Step 8: 编辑器接入 import、状态和 dismiss**

`ArticleEditor.tsx`：

1. lucide import 列表里加 `X`。
2. 本地 import 区加：

```ts
import { useDismiss } from '../useDismiss';
import { ArticleLinkPopover, articleLinkPopoverWidth } from './ArticleLinkPopover';
```

3. 在 Task 2 加的 `slashMenuRef` 之后加：

```ts
  const [linkPopover, setLinkPopover] = useState<{ url: string; hasLink: boolean; x: number; y: number } | null>(null);
  const boardPickerRef = useRef<HTMLDivElement>(null);
  const aiPromptRef = useRef<HTMLDivElement>(null);
  useDismiss(boardPickerOpen, () => setBoardPickerOpen(false), boardPickerRef);
  useDismiss(aiPromptOpen && !generatingContent, () => setAiPromptOpen(false), aiPromptRef);
```

4. 编辑器 `handleKeyDown` 的 Escape 分支里，在 `setColorMenuOpen(null);` 后加 `setLinkPopover(null);`。

- [ ] **Step 9: 用弹层替换 `window.prompt`**

把整个 `setSelectedLink` 函数替换为：

```ts
  const setSelectedLink = () => {
    if (!editor) return;

    const { from, to } = editor.state.selection;
    const start = editor.view.coordsAtPos(from);
    const end = editor.view.coordsAtPos(to);
    const margin = 12;
    setLinkPopover({
      url: (editor.getAttributes('link').href as string | undefined) ?? '',
      hasLink: editor.isActive('link'),
      x: Math.min(Math.max(start.left, margin), window.innerWidth - articleLinkPopoverWidth - margin),
      y: Math.min(end.bottom + 8, window.innerHeight - 140),
    });
  };

  const applySelectedLink = (href: string) => {
    editor?.chain().focus().extendMarkRange('link').setLink({ href }).run();
    setLinkPopover(null);
  };

  const removeSelectedLink = () => {
    editor?.chain().focus().extendMarkRange('link').unsetLink().run();
    setLinkPopover(null);
  };
```

在 `<ArticleBubbleMenu ... />` 那个条件块之后加：

```tsx
        {linkPopover && !articleLoading ? (
          <ArticleLinkPopover
            initialUrl={linkPopover.url}
            hasLink={linkPopover.hasLink}
            x={linkPopover.x}
            y={linkPopover.y}
            t={t}
            onApply={applySelectedLink}
            onRemove={removeSelectedLink}
            onClose={() => setLinkPopover(null)}
          />
        ) : null}
```

- [ ] **Step 10: 画板选择器加标题与关闭按钮，AI 弹层挂 ref**

把画板选择器外层 `<div className="fixed left-1/2 top-28 ... p-2 shadow-xl">` 及其第一个子元素之前的部分改为：

```tsx
        {boardPickerOpen && !articleLoading ? (
          <div
            ref={boardPickerRef}
            role="dialog"
            aria-label={t.insertBoard}
            className="fixed left-1/2 top-28 z-[130] grid w-[min(520px,calc(100vw-40px))] -translate-x-1/2 gap-2 rounded-lg border border-slate-200 bg-white p-2 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2 px-2 pt-1">
              <strong className="text-sm font-semibold text-slate-900">{t.insertBoard}</strong>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t.close} title={t.close} onClick={() => setBoardPickerOpen(false)}>
                <X size={14} />
              </Button>
            </div>
```

（`noAvailableBoards` 提示和画板按钮列表保持不变。）

AI 写作弹层外层 `<div className="fixed left-1/2 top-28 ... p-4 shadow-xl" role="dialog" aria-label={t.commandAiWrite}>` 加上 `ref={aiPromptRef}`。

- [ ] **Step 11: 验证**

Run: `bunx tsc --noEmit && bun test tests/articleLink.test.ts tests/slashCommands.test.ts`
Expected: tsc 无输出；测试 PASS。

- [ ] **Step 12: 提交**

```bash
git add src/features/articles/useDismiss.ts src/features/articles/articleLink.ts tests/articleLink.test.ts src/features/articles/components/ArticleLinkPopover.tsx src/features/articles/components/ArticleEditor.tsx src/i18n.ts
git commit -m "feat(articles): inline link popover and dismissable editor popovers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 4: 保存快捷键、未保存状态、离开提醒、去掉加载 toast、空标题

**Files:**
- Create: `src/features/articles/articleSaveState.ts`
- Create: `tests/articleSaveState.test.ts`
- Modify: `src/features/articles/components/ArticleEditor.tsx`
- Modify: `src/i18n.ts`

**Interfaces:** `isSaveShortcut`、`hasUnsavedChanges`、`resolveSaveStatusLabel`（见 Interfaces 块）。

- [ ] **Step 1: 写失败测试** `tests/articleSaveState.test.ts`

```ts
import { describe, expect, test } from 'bun:test';
import { hasUnsavedChanges, isSaveShortcut, resolveSaveStatusLabel } from '../src/features/articles/articleSaveState';

const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

const labels = { unsavedLabel: 'Unsaved changes', failedLabel: 'Article save failed' };

describe('isSaveShortcut', () => {
  test('Cmd+S and Ctrl+S save', () => {
    expect(isSaveShortcut(key('s', { metaKey: true }))).toBe(true);
    expect(isSaveShortcut(key('S', { ctrlKey: true }))).toBe(true);
  });

  test('plain or extra-modifier S does not save', () => {
    expect(isSaveShortcut(key('s'))).toBe(false);
    expect(isSaveShortcut(key('s', { metaKey: true, shiftKey: true }))).toBe(false);
    expect(isSaveShortcut(key('s', { ctrlKey: true, altKey: true }))).toBe(false);
  });
});

describe('save status', () => {
  test('hasUnsavedChanges compares change and saved versions', () => {
    expect(hasUnsavedChanges(3, 2)).toBe(true);
    expect(hasUnsavedChanges(2, 2)).toBe(false);
    expect(hasUnsavedChanges(0, 0)).toBe(false);
  });

  test('saving keeps the in-progress label', () => {
    expect(resolveSaveStatusLabel({ ...labels, dirty: true, saving: true, status: 'Saving...' })).toBe('Saving...');
  });

  test('a failure stays visible even with new edits', () => {
    expect(resolveSaveStatusLabel({ ...labels, dirty: true, saving: false, status: 'Article save failed' })).toBe('Article save failed');
  });

  test('dirty shows unsaved, clean shows the last status', () => {
    expect(resolveSaveStatusLabel({ ...labels, dirty: true, saving: false, status: 'Saved' })).toBe('Unsaved changes');
    expect(resolveSaveStatusLabel({ ...labels, dirty: false, saving: false, status: 'Saved' })).toBe('Saved');
    expect(resolveSaveStatusLabel({ ...labels, dirty: false, saving: false, status: '' })).toBe('');
  });
});
```

- [ ] **Step 2: 运行，确认失败**

Run: `bun test tests/articleSaveState.test.ts`
Expected: FAIL，找不到模块 `../src/features/articles/articleSaveState`。

- [ ] **Step 3: 实现** `src/features/articles/articleSaveState.ts`

```ts
export type ShortcutEvent = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

export function isSaveShortcut(event: ShortcutEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's';
}

export function hasUnsavedChanges(changeVersion: number, savedVersion: number): boolean {
  return changeVersion > savedVersion;
}

export function resolveSaveStatusLabel({
  dirty,
  saving,
  status,
  unsavedLabel,
  failedLabel,
}: {
  dirty: boolean;
  saving: boolean;
  status: string;
  unsavedLabel: string;
  failedLabel: string;
}): string {
  if (saving || status === failedLabel) return status;
  if (dirty) return unsavedLabel;
  return status;
}
```

- [ ] **Step 4: 运行，确认通过**

Run: `bun test tests/articleSaveState.test.ts`
Expected: PASS，6 个测试通过。

- [ ] **Step 5: 加文案**

`en`：`    unsavedChanges: 'Unsaved changes',`
`zh`：`    unsavedChanges: '有未保存的修改',`

- [ ] **Step 6: 空标题与去掉"已加载"toast**

`ArticleEditor.tsx`：

1. `const [title, setTitle] = useState<string>(t.untitledArticle);` 改为 `useState('')`。
2. `loadArticle` 的 404 分支和 `catch` 分支里的 `setTitle(t.untitledArticle);` 都改为 `setTitle('');`。
3. 新建文章 effect（`else if (editor) { ... }`）里的 `setTitle(t.untitledArticle);` 改为 `setTitle('');`。
4. 删除 `loadArticle` 成功分支末尾这段：

```ts
      if (lastLoadedIdRef.current !== nextArticleId) {
        lastLoadedIdRef.current = nextArticleId;
        onNotify?.(t.loaded, 'success');
      }
```

5. 删除 `const lastLoadedIdRef = useRef<string | null>(null);`（再无引用）。

标题 `Textarea` 的 `placeholder={t.untitledArticle}` 和 `saveArticle` 里的 `title.trim() || t.untitledArticle` 保持不变，所以空标题显示占位文字，保存时仍落库为"未命名文章"。

- [ ] **Step 7: 未保存状态、Cmd/Ctrl+S、beforeunload**

1. 本地 import 区加：

```ts
import { hasUnsavedChanges, isSaveShortcut, resolveSaveStatusLabel } from '../articleSaveState';
```

2. 在 `const toolbarDisabled = ...` 这一行之后加：

```ts
  const dirty = hasUnsavedChanges(articleChangeVersion, lastSavedArticleVersionRef.current);
  const saveStatusLabel = resolveSaveStatusLabel({
    dirty,
    saving,
    status: articleSaveStatus,
    unsavedLabel: t.unsavedChanges,
    failedLabel: t.articleSaveFailed,
  });

  const saveShortcutRef = useRef<() => void>(() => undefined);
  saveShortcutRef.current = () => {
    if (articleLoading || saving || sharing) return;
    void saveArticle('manual');
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      // Stop the browser's "Save page as" dialog even while a save is running.
      event.preventDefault();
      saveShortcutRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!dirty && !saving) return undefined;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirty, saving]);
```

说明：`lastSavedArticleVersionRef` 在保存成功后更新，紧接着 `finally` 里的 `setSaving(false)` 会触发重渲染，所以 `dirty` 在渲染期读取 ref 是准确的。

3. 侧栏状态行：

```tsx
          {articleSaveStatus ? <span className="text-xs font-semibold text-slate-500">{articleSaveStatus}</span> : null}
```

替换为（常驻节点，`aria-live` 才能播报变化）：

```tsx
          <span className="min-h-4 text-xs font-semibold text-slate-500" aria-live="polite">
            {saveStatusLabel}
          </span>
```

4. 保存按钮加上快捷键提示：在 `<Button type="button" className="w-full justify-start" disabled={articleLoading || saving || sharing} onClick={() => void saveArticle('manual')}>` 上加 `title={`${t.save} (⌘S / Ctrl+S)`}`。

- [ ] **Step 8: 验证**

Run: `bunx tsc --noEmit && bun test tests/articleSaveState.test.ts`
Expected: tsc 无输出；测试 PASS。

- [ ] **Step 9: 提交**

```bash
git add src/features/articles/articleSaveState.ts tests/articleSaveState.test.ts src/features/articles/components/ArticleEditor.tsx src/i18n.ts
git commit -m "feat(articles): save shortcut, unsaved status and leave warning

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 5: 浮动工具栏激活态、本地化、AI 按钮文字

**Files:**
- Create: `src/features/articles/articleFormatState.ts`
- Create: `tests/articleFormatState.test.ts`
- Modify: `src/features/articles/components/ArticleBubbleMenu.tsx`
- Modify: `src/i18n.ts`

**Interfaces:** `readFormatState`、`toggleButtonState`（见 Interfaces 块）。

背景：TipTap v3 的 `useEditor` 默认不在每个 transaction 重渲染，`ArticleBubbleMenu` 直接调用 `editor.isActive()` 会读到旧值。这里改用 `useEditorState`，只在格式状态变化时重渲染。

- [ ] **Step 1: 写失败测试** `tests/articleFormatState.test.ts`

```ts
import { describe, expect, test } from 'bun:test';
import { readFormatState, toggleButtonState } from '../src/features/articles/articleFormatState';

// Fake editor: active entries are mark/node names, or `heading2` for heading level 2.
const fakeEditor = (active: string[]) => ({
  isActive: (name: string, attributes?: Record<string, unknown>) =>
    active.includes(attributes && typeof attributes.level === 'number' ? `${name}${attributes.level}` : name),
});

describe('readFormatState', () => {
  test('plain paragraph has nothing active', () => {
    expect(readFormatState(fakeEditor([]))).toEqual({
      block: 'paragraph',
      bold: false,
      italic: false,
      bulletList: false,
      orderedList: false,
      blockquote: false,
      link: false,
    });
  });

  test('reports marks, lists, quote and link', () => {
    const state = readFormatState(fakeEditor(['bold', 'italic', 'bulletList', 'blockquote', 'link']));
    expect(state.bold).toBe(true);
    expect(state.italic).toBe(true);
    expect(state.bulletList).toBe(true);
    expect(state.orderedList).toBe(false);
    expect(state.blockquote).toBe(true);
    expect(state.link).toBe(true);
  });

  test('maps heading levels to block types', () => {
    expect(readFormatState(fakeEditor(['heading1'])).block).toBe('h1');
    expect(readFormatState(fakeEditor(['heading2'])).block).toBe('h2');
    expect(readFormatState(fakeEditor(['heading3'])).block).toBe('h3');
  });
});

describe('toggleButtonState', () => {
  test('active buttons get the active class and aria-pressed', () => {
    expect(toggleButtonState(true)).toEqual({ className: 'active', 'aria-pressed': true });
    expect(toggleButtonState(false)).toEqual({ className: '', 'aria-pressed': false });
  });
});
```

- [ ] **Step 2: 运行，确认失败**

Run: `bun test tests/articleFormatState.test.ts`
Expected: FAIL，找不到模块 `../src/features/articles/articleFormatState`。

- [ ] **Step 3: 实现** `src/features/articles/articleFormatState.ts`

```ts
export type ArticleBlockType = 'paragraph' | 'h1' | 'h2' | 'h3';

export type ArticleFormatState = {
  block: ArticleBlockType;
  bold: boolean;
  italic: boolean;
  bulletList: boolean;
  orderedList: boolean;
  blockquote: boolean;
  link: boolean;
};

export type FormatStateSource = { isActive: (name: string, attributes?: Record<string, unknown>) => boolean };

function readBlockType(editor: FormatStateSource): ArticleBlockType {
  if (editor.isActive('heading', { level: 1 })) return 'h1';
  if (editor.isActive('heading', { level: 2 })) return 'h2';
  if (editor.isActive('heading', { level: 3 })) return 'h3';
  return 'paragraph';
}

export function readFormatState(editor: FormatStateSource): ArticleFormatState {
  return {
    block: readBlockType(editor),
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    blockquote: editor.isActive('blockquote'),
    link: editor.isActive('link'),
  };
}

export function toggleButtonState(active: boolean): { className: string; 'aria-pressed': boolean } {
  return { className: active ? 'active' : '', 'aria-pressed': active };
}
```

- [ ] **Step 4: 运行，确认通过**

Run: `bun test tests/articleFormatState.test.ts`
Expected: PASS，4 个测试通过。

- [ ] **Step 5: 加文案**

`en`：

```ts
    formatBold: 'Bold',
    formatItalic: 'Italic',
    aiImproveShort: 'Improve',
```

`zh`：

```ts
    formatBold: '加粗',
    formatItalic: '斜体',
    aiImproveShort: '润色',
```

列表和引用按钮复用已有的 `t.commandBulletedList`、`t.commandNumberedList`、`t.commandQuote`，不新增键。

- [ ] **Step 6: 工具栏接入 `useEditorState`**

`ArticleBubbleMenu.tsx`：

1. import 区加：

```ts
import { useEditorState } from '@tiptap/react';
import { readFormatState, toggleButtonState } from '../articleFormatState';
```

2. 组件函数体开头（`return (` 之前）加：

```ts
  const formatState = useEditorState({ editor, selector: ({ editor: current }) => readFormatState(current) });
```

3. 标题 `Select` 的 `value={editor.isActive('heading', { level: 1 }) ? 'h1' : ... : 'paragraph'}` 改为 `value={formatState.block}`。

4. 把从第一个 `<span className="h-4 w-px ..." />` 之后的 Bold 按钮，到 Table 按钮（含）这一段替换为：

```tsx
      <Button type="button" variant="ghost" size="icon-sm" title={t.formatBold} aria-label={t.formatBold} {...toggleButtonState(formatState.bold)} disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.formatItalic} aria-label={t.formatItalic} {...toggleButtonState(formatState.italic)} disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic size={14} />
      </Button>
      <span className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
      <Button type="button" variant="ghost" size="icon-sm" title={t.commandBulletedList} aria-label={t.commandBulletedList} {...toggleButtonState(formatState.bulletList)} disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBulletList().run()}>
        <ListIcon size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.commandNumberedList} aria-label={t.commandNumberedList} {...toggleButtonState(formatState.orderedList)} disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleOrderedList().run()}>
        <ListOrdered size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.commandQuote} aria-label={t.commandQuote} {...toggleButtonState(formatState.blockquote)} disabled={toolbarDisabled} onClick={() => editor.chain().focus().toggleBlockquote().run()}>
        <Quote size={14} />
      </Button>
      <span className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
      <Button type="button" variant="ghost" size="icon-sm" title={t.setLink} aria-label={t.setLink} {...toggleButtonState(formatState.link)} disabled={toolbarDisabled} onClick={onSetSelectedLink}>
        <LinkIcon size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.removeLink} aria-label={t.removeLink} disabled={toolbarDisabled || !formatState.link} onClick={() => editor.chain().focus().extendMarkRange('link').unsetLink().run()}>
        <Minus size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.commandImage} aria-label={t.commandImage} disabled={toolbarDisabled} onClick={() => setImageInsertOpen(true)}>
        <ImagePlus size={14} />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" title={t.commandTable} aria-label={t.commandTable} disabled={toolbarDisabled} onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>
        <Table2 size={14} />
      </Button>
```

5. 最后的 AI 按钮替换为：

```tsx
      <Button type="button" size="sm" title={t.optimizeSelectedText} aria-label={t.optimizeSelectedText} disabled={toolbarDisabled} onClick={onOptimizeSelection}>
        <Sparkles size={14} />
        {t.aiImproveShort}
      </Button>
```

- [ ] **Step 7: 验证**

Run: `bunx tsc --noEmit && bun test tests/articleFormatState.test.ts`
Expected: tsc 无输出；测试 PASS。若 `useEditorState` 的 selector 参数类型推断为 `Editor | null`，改为 `selector: ({ editor: current }) => (current ? readFormatState(current) : readFormatState({ isActive: () => false }))`，不要用非空断言。

- [ ] **Step 8: 提交**

```bash
git add src/features/articles/articleFormatState.ts tests/articleFormatState.test.ts src/features/articles/components/ArticleBubbleMenu.tsx src/i18n.ts
git commit -m "feat(articles): active states and localized labels in bubble menu

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 6: AI 改写先预览，确认后替换

**Files:**
- Create: `src/features/articles/articleStats.ts`
- Create: `tests/articleStats.test.ts`
- Create: `src/features/articles/components/ArticleRewritePreview.tsx`
- Modify: `src/features/articles/components/ArticleEditor.tsx`
- Modify: `src/i18n.ts`

**Interfaces:** `canApplyRewrite`（本 Task 建文件），`countArticleWords` 在 Task 8 追加到同一文件。

- [ ] **Step 1: 写失败测试** `tests/articleStats.test.ts`

```ts
import { describe, expect, test } from 'bun:test';
import { canApplyRewrite } from '../src/features/articles/articleStats';

describe('canApplyRewrite', () => {
  test('applies when the range still holds the original text', () => {
    expect(canApplyRewrite('Hello world', 'Hello world')).toBe(true);
    expect(canApplyRewrite('  Hello world\n', 'Hello world')).toBe(true);
  });

  test('refuses when the text changed or was empty', () => {
    expect(canApplyRewrite('Hello there', 'Hello world')).toBe(false);
    expect(canApplyRewrite('', '')).toBe(false);
  });
});
```

- [ ] **Step 2: 运行，确认失败**

Run: `bun test tests/articleStats.test.ts`
Expected: FAIL，找不到模块 `../src/features/articles/articleStats`。

- [ ] **Step 3: 实现** `src/features/articles/articleStats.ts`

```ts
/** The AI result may only replace the range if it still holds the text that was sent. */
export function canApplyRewrite(currentText: string, originalText: string): boolean {
  const original = originalText.trim();
  return original.length > 0 && currentText.trim() === original;
}
```

- [ ] **Step 4: 运行，确认通过**

Run: `bun test tests/articleStats.test.ts`
Expected: PASS，2 个测试通过。

- [ ] **Step 5: 加文案**

`en`：

```ts
    rewritePreviewTitle: 'AI suggestion',
    acceptRewrite: 'Replace selection',
    discardRewrite: 'Discard',
    rewriteReady: 'Suggestion ready',
    rewriteSelectionChanged: 'The selected text changed. Run AI improve again.',
```

`zh`：

```ts
    rewritePreviewTitle: 'AI 建议',
    acceptRewrite: '替换选中内容',
    discardRewrite: '放弃',
    rewriteReady: '建议已生成',
    rewriteSelectionChanged: '选中内容已变化，请重新运行 AI 优化。',
```

- [ ] **Step 6: 实现** `src/features/articles/components/ArticleRewritePreview.tsx`

点外部**不**关闭，避免误点丢掉 AI 结果；只有"放弃"按钮和 Esc 关闭。

```tsx
import { Check, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';

export const articleRewritePreviewWidth = 360;
export const articleRewritePreviewMaxHeight = 320;

type ArticleRewritePreviewProps = {
  original: string;
  suggestion: string;
  x: number;
  y: number;
  t: Messages;
  onAccept: () => void;
  onDiscard: () => void;
};

export function ArticleRewritePreview({ original, suggestion, x, y, t, onAccept, onDiscard }: ArticleRewritePreviewProps) {
  return (
    <div
      role="dialog"
      aria-label={t.rewritePreviewTitle}
      className="fixed z-[140] grid gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-xl"
      style={{ left: x, top: y, width: articleRewritePreviewWidth, maxHeight: articleRewritePreviewMaxHeight }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onDiscard();
        }
      }}
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
        <Sparkles size={14} />
        {t.rewritePreviewTitle}
      </div>
      <p className="max-h-20 overflow-auto whitespace-pre-wrap text-sm text-slate-400 line-through">{original}</p>
      <p className="max-h-40 overflow-auto whitespace-pre-wrap text-sm leading-6 text-slate-900">{suggestion}</p>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDiscard}>
          {t.discardRewrite}
        </Button>
        <Button type="button" size="sm" autoFocus onClick={onAccept}>
          <Check size={14} />
          {t.acceptRewrite}
        </Button>
      </div>
    </div>
  );
}
```

- [ ] **Step 7: 编辑器接线**

`ArticleEditor.tsx`：

1. 本地 import 区加：

```ts
import { canApplyRewrite } from '../articleStats';
import { ArticleRewritePreview, articleRewritePreviewMaxHeight, articleRewritePreviewWidth } from './ArticleRewritePreview';
```

2. 在 Task 3 加的 `linkPopover` 状态之后加：

```ts
  const [rewritePreview, setRewritePreview] = useState<{ from: number; to: number; original: string; text: string; x: number; y: number } | null>(null);
```

3. 编辑器 `handleKeyDown` 的 Escape 分支里，在 `setLinkPopover(null);` 后加 `setRewritePreview(null);`。

4. 在 `optimizeSelection` 函数之前加一个读取区间文本的小工具：

```ts
  const readRangeText = (from: number, to: number) => {
    if (!editor || to > editor.state.doc.content.size) return '';
    return editor.state.doc.textBetween(from, to, '\n');
  };
```

5. 在 `optimizeSelection` 里，把：

```ts
      editor.chain().focus().insertContent(data.text).run();
      onNotify?.(t.textOptimized, 'success');
```

替换为：

```ts
      // The user may have edited the document while the request was running.
      if (!canApplyRewrite(readRangeText(from, to), selectedText)) throw new Error(t.rewriteSelectionChanged);

      const start = editor.view.coordsAtPos(from);
      const end = editor.view.coordsAtPos(to);
      const margin = 12;
      const opensUp = end.bottom + 8 + articleRewritePreviewMaxHeight > window.innerHeight;
      setRewritePreview({
        from,
        to,
        original: selectedText,
        text: data.text,
        x: Math.min(Math.max(start.left, margin), window.innerWidth - articleRewritePreviewWidth - margin),
        y: opensUp ? Math.max(margin, start.top - articleRewritePreviewMaxHeight - 8) : end.bottom + 8,
      });
      onNotify?.(t.rewriteReady, 'success');
```

6. 在 `optimizeSelection` 之后加：

```ts
  const acceptRewrite = () => {
    if (!editor || !rewritePreview) return;

    const { from, to, original, text } = rewritePreview;
    setRewritePreview(null);
    if (!canApplyRewrite(readRangeText(from, to), original)) {
      onNotify?.(t.rewriteSelectionChanged, 'warning');
      return;
    }
    editor.chain().focus().insertContentAt({ from, to }, text).run();
    onNotify?.(t.textOptimized, 'success');
  };

  const discardRewrite = () => {
    setRewritePreview(null);
    editor?.commands.focus();
  };
```

7. `toolbarDisabled` 加上预览中的条件，避免重复触发：

```ts
  const toolbarDisabled = !editor || articleLoading || saving || sharing || optimizing || generatingContent || rewritePreview !== null;
```

8. 在 Task 3 加的 `ArticleLinkPopover` 条件块之后加：

```tsx
        {rewritePreview && !articleLoading ? (
          <ArticleRewritePreview
            original={rewritePreview.original}
            suggestion={rewritePreview.text}
            x={rewritePreview.x}
            y={rewritePreview.y}
            t={t}
            onAccept={acceptRewrite}
            onDiscard={discardRewrite}
          />
        ) : null}
```

- [ ] **Step 8: 验证**

Run: `bunx tsc --noEmit && bun test tests/articleStats.test.ts`
Expected: tsc 无输出；测试 PASS。

- [ ] **Step 9: 提交**

```bash
git add src/features/articles/articleStats.ts tests/articleStats.test.ts src/features/articles/components/ArticleRewritePreview.tsx src/features/articles/components/ArticleEditor.tsx src/i18n.ts
git commit -m "feat(articles): preview AI rewrite before replacing the selection

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 7: 文章列表删除确认与更新时间

**Files:**
- Modify: `src/features/articles/components/ArticleList.tsx`
- Modify: `src/i18n.ts`

**Interfaces:** 无新增导出。本 Task 只有 UI 接线，没有可抽出的判定逻辑，用 `tsc` 和人工检查验证。

- [ ] **Step 1: 加文案**

`en`：

```ts
    deleteArticleConfirmTitle: 'Delete this article?',
    deleteArticleConfirmDescription: (title: string) => `"${title}" will be deleted permanently. This can't be undone.`,
```

`zh`：

```ts
    deleteArticleConfirmTitle: '删除这篇文章？',
    deleteArticleConfirmDescription: (title: string) => `「${title}」将被永久删除，且无法恢复。`,
```

更新时间复用已有的 `t.updated`（en `Updated` / zh `更新于`），与 `SavedBoardList` 一致。

- [ ] **Step 2: 删除改为先确认**

`ArticleList.tsx`：

1. 在 `const [status, setStatus] = useState('');` 之后加：

```ts
  const [pendingDelete, setPendingDelete] = useState<ArticleSummary | null>(null);
```

2. 把：

```ts
  const deleteArticle = (articleId: string) => {
    deleteArticleMutation.mutate(articleId);
  };
```

替换为：

```ts
  const confirmDeleteArticle = () => {
    if (!pendingDelete) return;
    deleteArticleMutation.mutate(pendingDelete.articleId, {
      onSettled: () => setPendingDelete(null),
    });
  };
```

3. 卡片视图和列表视图里两处 `deleteArticle(article.articleId);` 都改为 `setPendingDelete(article);`。

4. 在 `</section>` 之前（最外层 `listClassName` 的 `</div>` 之后）加确认弹窗：

```tsx
      {pendingDelete ? (
        <div className="fixed inset-0 z-[150] grid place-items-center bg-slate-950/40 p-5" role="presentation" onMouseDown={() => !deleteArticleMutation.isPending && setPendingDelete(null)}>
          <div
            className="grid w-[min(420px,100%)] gap-4 rounded-lg border border-slate-200 bg-white p-5 shadow-xl"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="delete-article-title"
            aria-describedby="delete-article-description"
            onMouseDown={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !deleteArticleMutation.isPending) setPendingDelete(null);
            }}
          >
            <div className="grid gap-2">
              <div className="grid size-10 place-items-center rounded-full bg-red-50 text-red-600">
                <Trash2 size={18} />
              </div>
              <h2 id="delete-article-title" className="text-lg font-black text-slate-950">
                {t.deleteArticleConfirmTitle}
              </h2>
              <p id="delete-article-description" className="text-sm leading-6 text-slate-600">
                {t.deleteArticleConfirmDescription(pendingDelete.title || t.untitledArticle)}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button type="button" variant="outline" autoFocus disabled={deleteArticleMutation.isPending} onClick={() => setPendingDelete(null)}>
                {t.cancel}
              </Button>
              <Button type="button" variant="destructive" disabled={deleteArticleMutation.isPending} onClick={confirmDeleteArticle}>
                <Trash2 size={16} />
                {t.deleteArticle}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
```

"取消"按钮 `autoFocus`，键盘用户按 Enter 不会误删，Esc 可关闭。

- [ ] **Step 3: 显示更新时间**

卡片视图里，在 `<span className={`${cardMetaClassName} line-clamp-3`}>...</span>` 之后加：

```tsx
                  <time className={`${cardMetaClassName} text-xs`} dateTime={article.updatedAt}>
                    {t.updated} {new Date(article.updatedAt).toLocaleString()}
                  </time>
```

列表视图里，在 `<span className={cardMetaClassName}>{article.excerpt || t.emptyArticle}</span>` 之后加同样的 `<time>` 元素（缩进按所在层级）。

- [ ] **Step 4: 验证**

Run: `bunx tsc --noEmit`
Expected: 无输出。

- [ ] **Step 5: 提交**

```bash
git add src/features/articles/components/ArticleList.tsx src/i18n.ts
git commit -m "feat(articles): confirm before deleting and show updated time in list

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 8: 编辑器字数统计

**Files:**
- Modify: `src/features/articles/articleStats.ts`
- Modify: `tests/articleStats.test.ts`
- Modify: `src/features/articles/components/ArticleEditor.tsx`
- Modify: `src/i18n.ts`

**Interfaces:** `countArticleWords(text: string): number`。中日韩字符每个算 1，其他文字按词算。

- [ ] **Step 1: 写失败测试**

把 `tests/articleStats.test.ts` 整个替换为：

```ts
import { describe, expect, test } from 'bun:test';
import { canApplyRewrite, countArticleWords } from '../src/features/articles/articleStats';

describe('canApplyRewrite', () => {
  test('applies when the range still holds the original text', () => {
    expect(canApplyRewrite('Hello world', 'Hello world')).toBe(true);
    expect(canApplyRewrite('  Hello world\n', 'Hello world')).toBe(true);
  });

  test('refuses when the text changed or was empty', () => {
    expect(canApplyRewrite('Hello there', 'Hello world')).toBe(false);
    expect(canApplyRewrite('', '')).toBe(false);
  });
});

describe('countArticleWords', () => {
  test('empty and whitespace-only text count zero', () => {
    expect(countArticleWords('')).toBe(0);
    expect(countArticleWords('  \n\t ')).toBe(0);
  });

  test('latin text counts words, keeping contractions and hyphens together', () => {
    expect(countArticleWords('Hello world')).toBe(2);
    expect(countArticleWords("don't stop-me now")).toBe(3);
  });

  test('CJK characters count one each', () => {
    expect(countArticleWords('你好世界')).toBe(4);
    expect(countArticleWords('こんにちは')).toBe(5);
  });

  test('mixed text adds both', () => {
    expect(countArticleWords('React 19 很好用')).toBe(5);
  });
});
```

- [ ] **Step 2: 运行，确认失败**

Run: `bun test tests/articleStats.test.ts`
Expected: FAIL，`countArticleWords` 不是导出的函数（import 为 undefined，调用时报 `is not a function`）。

- [ ] **Step 3: 实现**

在 `src/features/articles/articleStats.ts` 末尾追加：

```ts
// Hiragana/Katakana, CJK ideographs and Hangul have no spaces between words.
const cjkCharacterPattern = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/g;
const wordPattern = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

export function countArticleWords(text: string): number {
  const cjkCount = text.match(cjkCharacterPattern)?.length ?? 0;
  const wordCount = text.replace(cjkCharacterPattern, ' ').match(wordPattern)?.length ?? 0;
  return cjkCount + wordCount;
}
```

- [ ] **Step 4: 运行，确认通过**

Run: `bun test tests/articleStats.test.ts`
Expected: PASS，6 个测试通过。

- [ ] **Step 5: 加文案**

`en`：``    wordCount: (count: number) => `${count} ${count === 1 ? 'word' : 'words'}`,``
`zh`：``    wordCount: (count: number) => `${count} 字`,``

- [ ] **Step 6: 编辑器显示**

`ArticleEditor.tsx`：

1. React import 改为 `import { useCallback, useEffect, useMemo, useRef, useState } from 'react';`
2. import `countArticleWords`：把 Task 6 加的 `import { canApplyRewrite } from '../articleStats';` 改为 `import { canApplyRewrite, countArticleWords } from '../articleStats';`
3. 在 Task 4 加的 `saveStatusLabel` 之后加：

```ts
  // articleChangeVersion bumps on every edit; loading toggles when content is replaced without an update event.
  const wordCount = useMemo(
    () => (editor && !articleLoading ? countArticleWords(editor.getText()) : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [articleChangeVersion, articleLoading, editor],
  );
```

4. 侧栏 Task 4 改过的状态 `<span ... aria-live="polite">` 之后加：

```tsx
          {!articleLoading ? <span className="text-xs text-slate-500">{t.wordCount(wordCount)}</span> : null}
```

- [ ] **Step 7: 验证**

Run: `bunx tsc --noEmit && bun test tests/articleStats.test.ts`
Expected: tsc 无输出；测试 PASS。

- [ ] **Step 8: 提交**

```bash
git add src/features/articles/articleStats.ts tests/articleStats.test.ts src/features/articles/components/ArticleEditor.tsx src/i18n.ts
git commit -m "feat(articles): show word count in the editor sidebar

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 9: 公开阅读页目录

**Files:**
- Create: `src/features/articles/articleHeadings.ts`
- Create: `tests/articleHeadings.test.ts`
- Modify: `src/features/articles/components/PublicArticleView.tsx`
- Modify: `src/i18n.ts`

**Interfaces:** `extractArticleHeadings(content: unknown): ArticleHeading[]`。`index` 是该标题在全部 h1–h3 中的序号（包括空标题），用于在渲染后的 HTML 里 `querySelectorAll('h1, h2, h3')[index]` 定位，不依赖 DOMPurify 是否保留 `id`。公开接口 `/public-articles/:shareId` 已返回 `content`。

- [ ] **Step 1: 写失败测试** `tests/articleHeadings.test.ts`

```ts
import { describe, expect, test } from 'bun:test';
import { extractArticleHeadings } from '../src/features/articles/articleHeadings';

const heading = (level: number, ...texts: string[]) => ({
  type: 'heading',
  attrs: { level },
  content: texts.map((text) => ({ type: 'text', text })),
});

describe('extractArticleHeadings', () => {
  test('non-document input yields no headings', () => {
    expect(extractArticleHeadings(null)).toEqual([]);
    expect(extractArticleHeadings('text')).toEqual([]);
    expect(extractArticleHeadings({ type: 'doc' })).toEqual([]);
  });

  test('collects h1-h3 in order with DOM indexes', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Lead' }] },
        heading(1, 'Intro'),
        heading(2, 'De', 'tails'),
        heading(4, 'Too deep'),
        heading(3),
        heading(3, '  End  '),
      ],
    };

    expect(extractArticleHeadings(doc)).toEqual([
      { level: 1, text: 'Intro', index: 0 },
      { level: 2, text: 'Details', index: 1 },
      { level: 3, text: 'End', index: 3 },
    ]);
  });

  test('finds headings nested in other blocks', () => {
    const doc = { type: 'doc', content: [{ type: 'blockquote', content: [heading(2, 'Quoted')] }] };
    expect(extractArticleHeadings(doc)).toEqual([{ level: 2, text: 'Quoted', index: 0 }]);
  });
});
```

- [ ] **Step 2: 运行，确认失败**

Run: `bun test tests/articleHeadings.test.ts`
Expected: FAIL，找不到模块 `../src/features/articles/articleHeadings`。

- [ ] **Step 3: 实现** `src/features/articles/articleHeadings.ts`

```ts
export type ArticleHeading = { level: 1 | 2 | 3; text: string; index: number };

type JsonNode = { type?: unknown; attrs?: { level?: unknown }; text?: unknown; content?: unknown };

const asNode = (value: unknown): JsonNode | null => (value && typeof value === 'object' ? (value as JsonNode) : null);
const childrenOf = (node: JsonNode): unknown[] => (Array.isArray(node.content) ? node.content : []);

function textOf(node: JsonNode): string {
  if (typeof node.text === 'string') return node.text;
  return childrenOf(node)
    .map((child) => {
      const childNode = asNode(child);
      return childNode ? textOf(childNode) : '';
    })
    .join('');
}

/** Headings (h1-h3) of a TipTap JSON document, in document order. */
export function extractArticleHeadings(content: unknown): ArticleHeading[] {
  const headings: ArticleHeading[] = [];
  let index = 0;

  const visit = (value: unknown) => {
    const node = asNode(value);
    if (!node) return;

    if (node.type === 'heading') {
      const level = node.attrs?.level;
      if (level === 1 || level === 2 || level === 3) {
        const text = textOf(node).trim();
        if (text) headings.push({ level, text, index });
        // Empty headings still render as <hN>, so they keep their DOM slot.
        index += 1;
      }
      return;
    }

    childrenOf(node).forEach(visit);
  };

  visit(content);
  return headings;
}
```

- [ ] **Step 4: 运行，确认通过**

Run: `bun test tests/articleHeadings.test.ts`
Expected: PASS，3 个测试通过。

- [ ] **Step 5: 加文案**

`en`：`    tableOfContents: 'Contents',`
`zh`：`    tableOfContents: '目录',`

- [ ] **Step 6: 公开页渲染目录**

`PublicArticleView.tsx`：

1. React import 改为 `import { useEffect, useMemo, useRef, useState } from 'react';`，并加：

```ts
import { extractArticleHeadings } from '@/features/articles/articleHeadings';
```

2. 在 `const [error, setError] = useState('');` 之后加：

```ts
  const bodyRef = useRef<HTMLDivElement>(null);
  const headings = useMemo(() => (article ? extractArticleHeadings(article.content) : []), [article]);

  const scrollToHeading = (index: number) => {
    bodyRef.current?.querySelectorAll('h1, h2, h3')[index]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
```

3. 在 `<h1 className="mb-6 ...">{article.title}</h1>` 与 `<TracingBeam ...>` 之间加（少于 2 个标题时不显示）：

```tsx
            {headings.length >= 2 ? (
              <nav aria-label={t.tableOfContents} className="mb-8 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <p className="mb-2 text-xs font-black uppercase tracking-[0.16em] text-slate-500">{t.tableOfContents}</p>
                <ol className="grid gap-1">
                  {headings.map((heading) => (
                    <li key={heading.index} className={heading.level === 2 ? 'pl-4' : heading.level === 3 ? 'pl-8' : ''}>
                      <button
                        type="button"
                        className="cursor-pointer text-left text-sm text-slate-700 underline-offset-4 hover:text-slate-950 hover:underline"
                        onClick={() => scrollToHeading(heading.index)}
                      >
                        {heading.text}
                      </button>
                    </li>
                  ))}
                </ol>
              </nav>
            ) : null}
```

4. 正文 `<div className={publicArticleSurfaceClassName} dangerouslySetInnerHTML=... />` 加上 `ref={bodyRef}`。

- [ ] **Step 7: 验证**

Run: `bunx tsc --noEmit && bun test tests/articleHeadings.test.ts tests/publicArticleView.test.ts`
Expected: tsc 无输出；两个测试文件 PASS（`publicArticleView.test.ts` 的类名断言不受影响）。

- [ ] **Step 8: 提交**

```bash
git add src/features/articles/articleHeadings.ts tests/articleHeadings.test.ts src/features/articles/components/PublicArticleView.tsx src/i18n.ts
git commit -m "feat(articles): table of contents on the public article page

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

## Task 10: 整体验证与人工检查

**Files:** 无改动（发现问题时回到对应 Task 修复并单独提交）。

- [ ] **Step 1: 全量自动化检查**

Run: `bunx tsc --noEmit && bun test && bun run build`
Expected: tsc 无输出；`bun test` 全部通过（新增 6 个测试文件，共 31 个新测试）；build 成功。

- [ ] **Step 2: 人工检查（需要登录态）**

启动 `docker compose up -d`、`bun run server`、`bun run dev`，登录后打开一篇文章，逐项确认：

斜杠菜单与弹层
- [ ] 中文界面输入 `/h1` 只剩"一级标题"，回车后当前块变成 H1。
- [ ] `/` 后按 ↓/↑ 高亮项移动并循环，列表滚动跟随；鼠标悬停也会移动高亮。
- [ ] `/zzz` 显示"没有匹配的内容块"，此时回车正常换行。
- [ ] `/board` 打开画板选择器：有标题和 ✕ 按钮；点外部、按 Esc 都能关闭。
- [ ] AI 写作弹层点外部可关闭，生成中点外部不关闭。
- [ ] 选中文字点链接按钮，出现内联弹层；输入 `example.com` 应用后链接为 `https://example.com`；输入 `javascript:alert(1)` 提示无效；清空后应用会移除链接；Esc 关闭。浏览器不再出现 `prompt` 对话框。

保存与离开
- [ ] 打字后侧栏立刻显示"有未保存的修改"，约 1.4 秒后变为"自动保存中..."→"已自动保存"。
- [ ] Cmd/Ctrl+S 触发保存并提示"已保存"，不弹浏览器另存为。
- [ ] 有未保存修改时刷新页面，浏览器弹出离开确认；保存后刷新不弹。
- [ ] 打开已有文章不再出现"已加载"toast。
- [ ] 新建文章标题为空，显示灰色占位"未命名文章"；不改标题直接写正文，列表里标题为"未命名文章"。

浮动工具栏
- [ ] 选中加粗文字时 B 按钮高亮；移到普通文字后取消高亮。列表、引用、链接同理；标题下拉跟随当前块。
- [ ] 切换到英文界面，按钮 title 为英文；中文界面为中文。
- [ ] AI 按钮显示"润色"文字。

AI 改写
- [ ] 选中文字点"润色"，出现预览（原文删除线 + 建议），正文未改动。
- [ ] "替换选中内容"后正文替换；"放弃"或 Esc 后正文不变。
- [ ] 请求进行中修改选中文字，返回后提示"选中内容已变化"，不替换。

列表与阅读
- [ ] 文章列表点删除先弹确认，焦点在"取消"；确认后才删除。
- [ ] 卡片和列表视图都显示"更新于 …"。
- [ ] 侧栏显示字数，中文按字、英文按词计。
- [ ] 分享一篇含 2 个以上标题的文章，公开页显示目录，点击平滑滚动到对应标题；少于 2 个标题时不显示目录。

- [ ] **Step 3: 收尾**

全部通过后，使用 superpowers:finishing-a-development-branch 决定合并或开 PR。PR 描述末尾附：

```
🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

