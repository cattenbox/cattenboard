# 画板分享（只读公开链接）设计

日期：2026-10-25
状态：已确认，待编写实施计划

## 目标

让画板作者生成一个只读公开链接，任何拿到链接的人无需登录即可查看画板的最新内容。可选地允许访问者阅读画板中引用的文章。

## 已确认的决策

| 问题 | 决策 |
|---|---|
| 链接展示的内容 | 实时版本，始终读取 `boards.snapshot` 的最新值 |
| 画板中的文章卡片 | 由作者通过开关决定是否随画板公开，默认关闭；开启时显示风险提示 |
| 嵌入（iframe） | 本期不做 |
| 关闭后重新开启 | 沿用原链接；另提供「重置链接」使旧链接永久失效 |

## 不在本期范围

嵌入、编辑权限链接、链接过期、访问统计、画板缩略图（og:image 使用默认图）。

## 数据模型

在 `boards` 表新增三列（Drizzle 迁移）：

```
public_share_id          text, nullable, unique index   -- 格式 board_<32位小写hex>
shared_at                timestamptz, nullable           -- null 表示未分享
share_includes_articles  boolean, not null, default false
```

- 「已分享」的唯一判定条件：`public_share_id IS NOT NULL AND shared_at IS NOT NULL`。
- 关闭分享：将 `shared_at` 置为 null，保留 `public_share_id`，以便重新开启时沿用原链接。
- 重置链接：生成新的 `public_share_id` 覆盖旧值。
- 删除画板时分享随之消失，无需额外清理。

不新建独立的分享表：本期需求只有单个链接，与 `articles` 的分享模式保持一致。未来如需多链接或分级权限，再迁移到独立表。

## API

### 作者端（需登录，沿用 `getAuthScope` 的工作区鉴权）

**`PUT /boards/:boardId/share`**
请求体：`{ enabled: boolean, includeArticles?: boolean, workspaceId?: string }`
- `enabled: true`：如无 `public_share_id` 则生成；设置 `shared_at = now()`（已分享时保持原值）。
- `enabled: false`：`shared_at = null`。
- `includeArticles` 传入时更新 `share_includes_articles`。
- 响应：`{ publicShareId, sharedAt, shareIncludesArticles, publicPath }`。
- 画板不存在或不属于当前用户：404。

**`POST /boards/:boardId/share/reset`**
- 生成新的 `public_share_id`，旧 ID 立即失效。分享状态与文章开关保持不变。
- 响应同上。

**`GET /boards/:boardId`**（已有）
- 响应中增加 `publicShareId`、`sharedAt`、`shareIncludesArticles` 三个字段，分享弹窗不额外请求。

### 公开端（无需登录，加 `rateLimit`）

**`GET /public-boards/:shareId`**
- 校验 `shareId` 符合 `/^board_[a-f0-9]{32}$/`。
- 仅返回已分享的画板：`{ board: { name, snapshot, updatedAt, shareIncludesArticles } }`。
- 不返回文章正文。文章卡片所需的标题和摘要已存在于快照中。

**`GET /public-boards/:shareId/articles/:articleId`**
- 同时满足以下条件才返回 `{ article: { title, html, updatedAt } }`：
  1. 画板已分享；
  2. `share_includes_articles = true`；
  3. `articleId` 出现在该画板快照中某个 `type: 'article'` 的 shape 上；
  4. 文章属于该画板的作者（`articles.userId = boards.userId`）。
- 文章不单独获得 `publicShareId`，其可读性完全依附于画板分享。关闭画板分享或关闭文章开关后立即不可读。

**`GET /public/boards/:shareId/meta`**
- 参照 `/public/articles/:shareId/meta`，输出 og:title（画板名）与默认 og:image。

### 404 一致性

shareId 格式错误、不存在、未分享、文章开关关闭、文章不在快照中、文章已删除——公开接口一律返回相同的 404 响应体，不泄露资源是否存在。

## 服务端模块

新文件 `server/publicBoards.ts`，导出纯函数，便于单元测试：

- `createBoardShareId(): string`：返回 `board_<32hex>`。
- `buildPublicBoardPath(shareId): string`：返回 `/public/boards/<encoded>`。
- `isBoardShareId(value): boolean`：格式校验。
- `extractArticleIds(snapshot: unknown): Set<string>`：从快照中提取文章 ID；对非数组、缺字段、重复项做容错。
- `canReadSharedArticle(board, articleId): boolean`：组合上文条件 1–3（条件 4 在查询时通过 `userId` 约束保证）。

路由本身仍写在 `server/index.ts`，与现有结构一致。

## 前端

### 分享弹窗

点击 `Topbar.tsx` 中现有的分享按钮打开（shadcn `Dialog`）：

- 「公开访问」开关。关闭时隐藏下方所有内容。
- 公开链接输入框 + 复制按钮。
- 「同时公开引用的 N 篇文章」开关，附提示「开启后访问者可以阅读这些文章的全文」。画板中没有文章卡片时不显示。
- 「重置链接」入口，点击后在弹窗内显示二次确认（不用 `window.confirm`）。
- 请求失败时开关回到原状态，并用 toast 提示；不做乐观更新。

新增 hooks（`src/hooks/`）：`useBoardShareMutation`、`useResetBoardShareMutation`，成功后使画板查询失效。

### 公开查看页

- 新路由 `/public/boards/$shareId`，无需登录，写法参照 `publicArticleRoute`。
- 新组件 `PublicBoardView`：
  - 顶部窄栏：画板名、「只读」标记、「用 Whiteboard 创建你自己的画板」引流链接。
  - 下方全屏 `CanvasBoard readOnly`。
  - 首次加载时缩放至内容范围（fit to content）。空画板保持默认视口。
  - 点击文章卡片：开关开启时，用侧边 `Sheet` 加载并只读渲染文章正文；开关关闭时卡片不可点击，悬停提示「该文章未公开」。
  - 图片加载失败显示占位，不影响其他元素。
  - 404 显示「链接已失效」空状态；429 提示「请稍后再试」。
- 所有新文案加入 `src/i18n.ts`（中英文）。

### `CanvasBoard` 只读模式

新增 `readOnly?: boolean` 属性。开启时：

- 工具固定为 `hand`，允许平移和缩放。
- 禁止选中、拖拽、变形、编辑文本、删除。
- 禁用键盘快捷键。
- 由调用方不渲染 Toolbar 和 Inspector。

实现方式：在事件入口处（指针事件与键盘事件的顶层处理函数）统一拦截，而不是在各个分支中零散判断。`onShapesChange`、`onSelect` 等回调在只读页面传入空函数。

## 错误处理

| 场景 | 行为 |
|---|---|
| 公开接口任一不可访问条件 | 统一 404，前端显示「链接已失效」 |
| 快照中引用的文章已被删除 | 卡片照常显示，点开提示「文章已删除」（文章接口返回 404） |
| 图片 `src` 加载失败 | 占位图 |
| 公开接口限流 | 429，前端提示稍后再试 |
| 分享设置请求失败 | 开关回到原状态 + toast |

## 测试

使用 `bun test`，风格参照 `server/publicArticles.test.ts` 与 `tests/`。

**单元测试（`server/publicBoards.test.ts`）**
- `createBoardShareId` 输出符合 `isBoardShareId`。
- `extractArticleIds`：空快照、非数组、shape 缺少 `articleId`、重复 ID、混合类型。
- `canReadSharedArticle`：未分享、开关关闭、文章不在快照中、正常可读。

**接口测试**
- 开启分享 → 关闭 → 再开启，`publicShareId` 不变。
- 关闭后公开接口返回 404。
- 重置后旧 ID 返回 404，新 ID 可访问。
- 未登录调用分享接口返回 401。
- 无法修改他人画板的分享设置（404）。
- 文章开关关闭时文章接口返回 404；开启后可读；请求快照中不存在的文章返回 404。

**手动验证**
- 分享弹窗完整流程。
- 在无痕窗口打开公开链接，确认只读行为（无法选中、删除、使用快捷键），文章抽屉在开关两种状态下的表现。
- 如测试环境支持渲染 Konva，则为 `readOnly` 补充组件测试；否则以手动验证覆盖。
