# Cattenbox Whiteboard 多人实时协同与人机协作 Harness 技术架构与实施拆解方案

| 项目 | 内容 |
| --- | --- |
| **文档版本** | **v1.0**（基于 `origin/main` 真实源码深度审计编写） |
| **对应产品 PRD** | [prd-multiplayer-ai-harness.md](prd-multiplayer-ai-harness.md)（v1.0，覆盖 `AC-01` ～ `AC-20`） |
| **竞品调研基线** | [benchmark-univer.md](benchmark-univer.md) |
| **设计系统约束** | [DESIGN.md](../DESIGN.md) · [PRODUCT.md](../PRODUCT.md) |
| **目标代码库** | `milkrong/whiteboard`（React 19.3 + Konva 10.11 + TipTap 3.35 + Bun 1.2.4 + Hono 4.13 + Drizzle 0.45 + Neon PostgreSQL + Clerk + Creem） |
| **文档定位** | 代码级工程架构设计与分阶段任务拆解（供研发、UI、安全、QA 与 PR 评审直接落地） |
| **编写日期** | 2026-12-01 |

---

## 1. 架构总览与核心工程决策

### 1.1 真实源码审计基线与 6 项高危现状发现

动笔前对仓库核心代码逐文件精读，确认以下 **6 项直接决定架构成败的真实代码真相**（避免纸上谈兵踩坑）：

| # | 审计文件 | 真实代码现状 | 架构冲击与必须处理的问题 |
| --- | --- | --- | --- |
| **F1** | `server/db/schema.ts`<br>`server/routes/boards.ts`<br>`server/routes/articles.ts` | `boards` 主键为复合主键 `(user_id, board_id)`（`board_id` 默认 `'default'`），所有单板/文章/评论/版本接口均写死 `WHERE user_id = auth.scope.dataOwnerId`。 | 跨组织受邀的外部协作者其 `dataOwnerId` 是自己的 `orgId`/`userId`，直接查询会返回 `404`；且 `board_id='default'` 在全库不唯一。必须引入统一的 `(boardOwnerId, boardId)` 目标解析与中央 RBAC 守卫 `resolveBoardAccess()`。 |
| **F2** | `drizzle/0009_enable_rls.sql`<br>`drizzle/0014_mute_starhawk.sql`<br>`drizzle/0015_api_tokens.sql`<br>`drizzle/0016_history_and_comments.sql`<br>`server/db/client.ts` | `0009` 对 7 张旧表启用非 FORCE RLS 且策略为 `user_id = current_setting('app.user_id', true)`；`0014`/`0015`/`0016` 对 `board_files` / `api_tokens` / `board_versions` / `board_comments` 启用 RLS 但**无任何 Policy**；当前 `pg.Pool` 使用表属主/服务角色绕过非 FORCE RLS，未执行 `SET LOCAL`。 | 若未来切换最小权限数据库角色或启用 `FORCE ROW LEVEL SECURITY`，旧策略将静默拦截所有外部协作者对画板、文章、评论、版本及 Yjs 表的访问；且 Neon `-pooler`（PgBouncer 事务池）严禁使用会话级 `SET`，必须采用事务内 `SET LOCAL` + 联合 `board_members` 的多协作者 RLS 策略。 |
| **F3** | `server/lib/auth.ts`<br>`server/clerkAuth.ts`<br>`server/lib/apiTokens.ts` | `readActiveOrgClaim()` 仅解析了 `org_id`/`o.id` 与 `org_slug`/`o.slg`，**未解析** Clerk JWT 的 `org_role`（v1）/`o.rol`（v2），也未区分 `authType: 'clerk' \| 'api_token'`；`verifyClerkToken` 仅支持短期（~60s）JWT 验签。 | 必须补齐 `orgRole`（v1/v2 双格式）与 `authType` 字段以支持组织角色默认权限（`org:admin` → `owner`、`org:member` → `editor`）；同时 WebSocket 必须采用**一次性短期 WS Ticket** 握手，杜绝 URL Query 泄露长效凭证与 60s JWT 过期断连。 |
| **F4** | `server/index.ts`<br>`server/app.ts`<br>`server/securityHeaders.ts`<br>`Dockerfile` / `.railway/railway.ts` | `Bun.serve` 仅挂载 `fetch: app.fetch`，无 `websocket` 处理器；Railway 为单副本（`replicas: { "us-west2": 1 }`），容器镜像为 `oven/bun:1.2.4-slim`；**关键发现**：`server/securityHeaders.ts` 第 34 行 CSP `connect-src` **未包含 `ws:`/`wss:`**！ | 必须在 `Bun.serve` 层拦截 `/api/ws/*` 升级请求，在 `server/app.ts` 的 `API_ONLY_PREFIXES` 中放行 `/api/ws/`；**必须更新 `securityHeaders.ts` 的 `connect-src` 放行 `wss:`（及本地 `ws:`）**，否则线上浏览器将直接拦截 WebSocket 建连。 |
| **F5** | `src/App.tsx` (1987 行)<br>`src/features/board/useBoardHistory.ts`<br>`src/features/board/canvasGeometry.ts`<br>`src/types.ts` | `App.tsx` 通过 `useBoardHistory` 维护 `BoardShape[][]` 整包历史栈，提供 `onShapesChange`（提交历史）与 `onShapesPreview`（拖拽预览）；**利好发现**：`canvasGeometry.ts` 的 `getConnectorPointsForShapes()` 已在渲染期依据 `startBindingId`/`endBindingId` + `startAnchor`/`endAnchor` 动态重算 `elbow`/`curve`/`straight` 路径！但 `pdfPage` 类型仍残留 `dataUrl?: string`。 | 拖拽绑定图形时**无需**高频广播 `connector.points`，极大降低 CRDT 流量并消除连线冲突抖动；同时拖拽预览应走 Awareness 临时变换 + 落手单次 `Y.Map` 事务，彻底避开 Yjs `UndoManager` 拖拽撤销断裂坑；`pdfPage` 缩略图须统一走 `board_files` URL，严禁 Base64 进 `Y.Doc`。 |
| **F6** | `package.json`<br>`src/features/articles/components/ArticleEditor.tsx`<br>`src/features/articles/articleEditorExtensions.ts` | `@tiptap/*` 版本为 **`^3.35.1`（TipTap v3）**；`StarterKit` 默认开启内置历史；`ArticleEditor` 挂载时以 `content: emptyContent` 初始化并经 REST 覆写（无乐观锁）；含 8 个自定义 NodeView（含 `ToggleBlockNode`、`Table`、`ColumnsNode`、`BoardEmbedNode`）。 | **TipTap v3 关键差异**：`StarterKit` 已将 v2 的 `history` 更名为 `undoRedo`，协同模式下必须写 `StarterKit.configure({ codeBlock: false, undoRedo: false })`；光标扩展使用 `@tiptap/extension-collaboration-caret@^3.35.1`；初始文章内容必须在**服务端 Room 懒迁移时单次写入 `Y.Doc`**，客户端严禁重复 `setContent` 导致段落翻倍。 |

### 1.2 总体系统架构图

```mermaid
flowchart TB
    subgraph Client["浏览器客户端 (React 19 + Konva 10 + TipTap 3.35)"]
        UI["App.tsx / CanvasBoard / BoardArticleSplitPane / CommentPinsLayer / DiffOverlay"]
        STORE["BoardCollaborationStore\n- Board Y.Doc (shapes Y.Map + Fractional zIndex)\n- Article Y.Doc (Y.XmlFragment + title Y.Text)\n- Personal Y.UndoManager (origin 隔离)\n- Ephemeral Drag & Presence Awareness"]
        WS_CLIENT["BunWebSocketProvider\n- 一次性 Ticket 建连 + 指数退避重连\n- 短时 IndexedDB 断网缓冲 (24h TTL)"]
        UI <--> STORE <--> WS_CLIENT
    end

    subgraph External["外部 AI Agent (Claude Code / Codex / Cursor / Orca)"]
        SKILL["官方 cattenbox-whiteboard Skill"]
        AGENT["MCP Client (API Token cbx_*)"]
        SKILL --> AGENT
    end

    subgraph Server["现有 Bun 1.2.4 + Hono 4 单容器服务 (Railway / Dokploy)"]
        HTTP["Hono HTTP Routes (/api/* & /*)\n- POST /api/boards/:id/ws-ticket\n- RBAC / Members / ShareLinks API\n- Comments / Versions / Drafts API\n- POST /mcp (AI Harness 扩展工具)"]
        RBAC["中央鉴权与 RBAC 层\n- Clerk JWT (补齐 org_role) + API Token\n- resolveBoardAccess(auth, target)\n- Creem/Clerk Premium 权益解析"]
        WS_SRV["Bun.serve Native WebSocket\n- Upgrade /api/ws/boards/:boardId\n- 25s 心跳 Ping/Pong 保活\n- 二进制+控制帧多路复用 (0x00~0x03)"]
        ROOM["CollabRoomManager\n- Board & Article 内存 Y.Doc\n- 活跃编辑席位计数 (按 actorUserId 去重)\n- 服务端写权限强拦截 (防伪造更新)\n- 30s 空房回收 & 50步 Compaction"]
        BUS["RoomBus 接口\n(Phase 1: InMemoryRoomBus\n未来扩容: RedisRoomBus)"]
        PROJ["节流持久化与投影器\n- 1.5s~3s 批量落盘 board_yjs_updates\n- 定时压缩写入 board_yjs_docs\n- 投影回写 boards.snapshot & articles.content"]
        HARNESS["Phase 2/3 AI Harness 引擎\n- Draft 三方合并引擎\n- check_board_layout 几何/文本检查\n- render_board_preview (SVG + @resvg/resvg-js)"]

        HTTP --> RBAC
        WS_SRV --> RBAC --> ROOM
        ROOM <--> BUS
        ROOM --> PROJ
        HTTP --> HARNESS --> ROOM
    end

    subgraph Data["持久化与对象存储"]
        PG["Neon PostgreSQL (Drizzle + 多协作者 RLS)\nboards / articles / board_comments / board_versions\nboard_yjs_docs / board_yjs_updates\nboard_members / board_share_links / board_drafts"]
        S3["S3 / board_files (图片/PDF/视频，不入 Y.Doc)"]
    end

    WS_CLIENT <-->|WSS 0x00/0x01/0x02/0x03| WS_SRV
    UI <-->|HTTPS REST + Ticket| HTTP
    AGENT <-->|HTTPS MCP JSON-RPC| HTTP
    PROJ --> PG
    HTTP --> PG
    UI -.->|独立媒体上传/读取| S3
```

### 1.3 核心技术选型依据

| 决策项 | 选定方案 | 放弃方案与工程理由 |
| --- | --- | --- |
| **实时同步引擎** | **自建 `yjs` + `y-protocols` + `lib0` + Bun 原生 WebSocket** | 放弃 Liveblocks/PartyKit/Hocuspocus 独立服务：当前部署为 Railway 单副本（`oven/bun:1.2.4-slim`），Bun 原生 C++/Zig WebSocket 单机可轻松支撑数千并发连接，零额外 SaaS 成本，数据 100% 留在 Neon PostgreSQL，并通过 `RoomBus` 预留多实例 Redis 扩展点。 |
| **图层 Z-Order 排序** | **`fractional-indexing` 字典序字符串键 (`zIndex`)** | 放弃 `Y.Array<shapeId>`：多人并发“置顶/插入”时 `Y.Array` 易产生重复 ID 或移动丢失；属性级 `zIndex` 排序键配合 `shapeId` 决胜负，天然无冲突、无需维护第二份索引结构。 |
| **画布拖拽实时同步** | **Awareness 临时变换（30–50ms 节流）+ 落手单次 `Y.Map` 事务** | 放弃拖拽期间每帧写 `Y.Map`：避免产生大量 Yjs CRDT 墓碑膨胀，同时彻底规避 `Y.UndoManager` 只撤销最后 1 帧位移的经典缺陷。 |
| **服务端无头渲染** | **纯 TS SVG 渲染器 + `@resvg/resvg-js` PNG 光栅化** | 放弃 Playwright/Chromium：避免运行时镜像膨胀 400MB+ 及单容器 OOM；且纯本地矢量渲染**天然免疫 SSRF**，15ms 内输出稳定缩略图。 |
| **无登录本地试用兼容** | **统一 `BoardCollaborationStore`（内存 `Y.Doc`，`provider = null`）** | 放弃维护“旧数组状态栈 + 新 Yjs 状态栈”双代码路径：减少 50% 维护成本，确保 `playwright.config.ts` 无登录 E2E 套件零回归。 |

---

## 2. 数据库 Schema 演进与 RLS 多协作者安全模型

### 2.1 跨组织画板唯一标识与访问解析模型

因现有 `boards` 表主键为 `(user_id, board_id)`（且历史默认板可能使用 `board_id = 'default'`），而新建画板均由 `crypto.randomUUID()`（前端）或 `board-<8hex>`（MCP）生成，跨组织协作必须解决**「外部协作者如何定位目标画板的 `boardOwnerId`」**问题：

1. **URL 与参数约定**：
   - 同组织内访问继续使用 `/boards/:boardId`（无需改动任何现有链接）。
   - 外部协作者通过邀请链接、Dashboard「与我共享」列表或分级分享链接进入时：
     - 分享链接入口：`/share/:shareToken`（前端调用 `GET /api/share-links/:shareToken/resolve` 解析得到 `{ boardOwnerId, boardId, role, requiresAuth }`，未登录且 `role !== 'viewer'` 时跳转 `/sign-in?redirect=/share/:shareToken`，登录后跳转 `/boards/:boardId?owner=<boardOwnerId>&share=<shareToken>`）；
     - 外部成员直达入口：`/boards/:boardId?owner=<boardOwnerId>`（若省略 `owner` 且当前组织无此 `boardId`，服务端回退查 `board_members` 表 `WHERE member_user_id = actorUserId AND board_id = :boardId AND status = 'active'`，若命中唯一记录则自动定位 `boardOwnerId`）。
2. **REST 与 WS 统一目标解析器 `resolveBoardAccess()`**（`server/lib/boardAccess.ts`）：
   - 接收 `{ auth: AuthScope | null, boardId, requestedOwnerId?, shareToken? }`；
   - 按严格优先级解析出 `{ boardOwnerId, boardId, role: BoardRole, source, canEdit, canComment, canManage, isOwnerWorkspacePremium }`：
     1. **单板显式成员（最高优先级）**：查 `board_members`（`board_owner_id`, `board_id`, `member_user_id = auth.actorUserId`, `status = 'active'`）→ 返回其显式 `role`（即使该用户同时在组织内，单板降权/提权也优先生效，满足 PRD 4.2）；
     2. **Clerk 组织/个人属主默认权限**：当 `auth.dataOwnerId === boardOwnerId`：
        - 个人空间（`!auth.orgId`）或 `auth.orgRole === 'org:admin'` → `'owner'`；
        - `auth.orgRole === 'org:member'`（或其他自定义成员角色）→ 读取 `workspaces.default_member_role`（默认 `'editor'`）；
        - API Token（`auth.authType === 'api_token'`）→ `'editor'`（写操作在 Phase 2 受 `allow_direct_write` 与 Draft 路由策略约束，严禁执行删除画板/成员管理等 `owner` 操作）；
     3. **分级分享链接（`board_share_links`）**：校验 `share_token` 未吊销（`revoked_at IS NULL`）且未过期（`expires_at IS NULL OR expires_at > NOW()`）：
        - `role === 'editor' || role === 'commenter'` 时**强制校验 `auth !== null`（必须 Clerk 登录）**，未登录返回 `401 auth_required_for_share`；
        - `role === 'viewer'` 时若 `require_auth === false` 允许匿名只读；
     4. **存量公开只读分享（`boards.public_share_id`）**：保持现有 `/public/boards/:shareId` 与 `allowPublicComments` 100% 向后兼容。
3. **关联资源属主透传**：
   - 分屏文章（`GET /api/articles/:articleId`、`PUT /api/articles/:articleId`）、评论（`/api/boards/:boardId/comments`）、版本（`/api/boards/:boardId/versions`）、画板图片上传（`POST /api/board-files`）均支持可选 `boardOwnerId` / `boardId` 参数：一旦 `resolveBoardAccess` 校验通过，所有下游 DB 查询均以解析出的 **`boardOwnerId`** 作为租户键，外部协作者上传的画板图片亦归属至 `boardOwnerId` 下（确保画板属主导出/迁移完整）。

### 2.2 Clerk `org_role` 与 `AuthScope` 扩展（`server/lib/auth.ts`）

针对审计发现 **F3**，扩展 `AuthScope` 与 `readActiveOrgClaim()`：

```ts
// server/lib/auth.ts 扩展定义
export type AuthScope = {
  actorUserId: string;
  actorEmail?: string;
  actorName?: string;
  dataOwnerId: string;
  workspaceId: string;
  orgId?: string;
  orgSlug?: string;
  orgRole?: string; // 如 'org:admin' | 'org:member'
  authType: 'clerk' | 'api_token';
  apiTokenId?: string;
  apiTokenName?: string;
  apiTokenAllowDirectWrite?: boolean;
  claims: Record<string, unknown>;
};

export function readActiveOrgClaim(payload: Record<string, unknown>) {
  const v1OrgId = typeof payload.org_id === 'string' ? payload.org_id : undefined;
  const v1OrgSlug = typeof payload.org_slug === 'string' ? payload.org_slug : undefined;
  const v1OrgRole = typeof payload.org_role === 'string' ? payload.org_role : undefined;

  const v2Org = payload.o && typeof payload.o === 'object' ? (payload.o as Record<string, unknown>) : undefined;
  const v2OrgId = typeof v2Org?.id === 'string' ? v2Org.id : undefined;
  const v2OrgSlug = typeof v2Org?.slg === 'string' ? v2Org.slg : undefined;
  // Clerk Session Token v2 中 o.rol 可能是简写 'admin'/'member' 或完整 'org:admin'
  const rawV2Role = typeof v2Org?.rol === 'string' ? v2Org.rol : undefined;
  const normalizedV2Role = rawV2Role
    ? rawV2Role.startsWith('org:') ? rawV2Role : `org:${rawV2Role}`
    : undefined;

  return {
    orgId: v1OrgId || v2OrgId,
    orgSlug: v1OrgSlug || v2OrgSlug,
    orgRole: v1OrgRole || normalizedV2Role,
  };
}
```

### 2.3 新增与扩展 Drizzle 表结构设计（`server/db/schema.ts`）

遵循现有 `schema.ts` 的 `bytea` 自定义类型与命名规范，新增 5 张表并扩展 3 张存量表（迁移文件 `drizzle/0017_collab_and_harness.sql`）：

```ts
// 1. Yjs 压缩快照表（同时承载画布 Y.Doc 与文章 Y.Doc）
export const boardYjsDocs = pgTable(
  'board_yjs_docs',
  {
    boardOwnerId: text('board_owner_id').notNull(),
    docType: text('doc_type').notNull(), // 'board' | 'article'
    docId: text('doc_id').notNull(),     // boardId 或 articleId
    stateData: bytea('state_data').notNull(),        // Y.encodeStateAsUpdate(ydoc)
    stateVector: bytea('state_vector').notNull(),    // Y.encodeStateVector(ydoc)
    compactedSeq: integer('compacted_seq').notNull().default(0),
    schemaVersion: integer('schema_version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.boardOwnerId, table.docType, table.docId] }),
  }),
);

// 2. Yjs 增量更新日志表（追加写 + Compaction 后按 seq 裁剪）
export const boardYjsUpdates = pgTable(
  'board_yjs_updates',
  {
    updateId: text('update_id').primaryKey(), // upd_<uuid> 或 ULID
    boardOwnerId: text('board_owner_id').notNull(),
    docType: text('doc_type').notNull(), // 'board' | 'article'
    docId: text('doc_id').notNull(),
    seq: integer('seq').notNull(),       // 房间内单调递增序号
    updateData: bytea('update_data').notNull(),
    actorUserId: text('actor_user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    docSeqIdx: index('board_yjs_updates_doc_seq_idx').on(
      table.boardOwnerId,
      table.docType,
      table.docId,
      table.seq,
    ),
  }),
);

// 3. 单画板协作者与外部邮箱邀请表
export const boardMembers = pgTable(
  'board_members',
  {
    memberId: text('member_id').primaryKey(), // mbr_<uuid>
    boardOwnerId: text('board_owner_id').notNull(),
    boardId: text('board_id').notNull(),
    memberUserId: text('member_user_id'),     // 接受邀请后绑定 Clerk userId
    invitedEmail: text('invited_email'),      // 小写归一化邮箱
    role: text('role').notNull(),             // 'owner' | 'editor' | 'commenter' | 'viewer'
    status: text('status').notNull().default('pending'), // 'pending' | 'active' | 'revoked'
    inviteTokenHash: text('invite_token_hash'),
    invitedBy: text('invited_by').notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    boardUserUnique: uniqueIndex('board_members_board_user_unique').on(
      table.boardOwnerId,
      table.boardId,
      table.memberUserId,
    ),
    boardEmailIdx: index('board_members_board_email_idx').on(
      table.boardOwnerId,
      table.boardId,
      table.invitedEmail,
    ),
    userBoardsIdx: index('board_members_user_boards_idx').on(table.memberUserId, table.status),
    inviteTokenIdx: uniqueIndex('board_members_invite_token_unique').on(table.inviteTokenHash),
  }),
);

// 4. 分级分享链接表（可与存量 boards.public_share_id 平滑共存）
export const boardShareLinks = pgTable(
  'board_share_links',
  {
    linkId: text('link_id').primaryKey(), // shl_<uuid>
    boardOwnerId: text('board_owner_id').notNull(),
    boardId: text('board_id').notNull(),
    shareToken: text('share_token').notNull(), // sh_<32hex>
    role: text('role').notNull(),              // 'viewer' | 'commenter' | 'editor'
    requireAuth: boolean('require_auth').notNull().default(true), // viewer 可为 false；commenter/editor 强制 true
    includeArticles: boolean('include_articles').notNull().default(false),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    tokenUnique: uniqueIndex('board_share_links_token_unique').on(table.shareToken),
    boardIdx: index('board_share_links_board_idx').on(table.boardOwnerId, table.boardId),
  }),
);

// 5. Phase 2/3 AI & MCP 隔离草稿分支表（Phase 1 预留落库，避免二次破坏性迁移）
export const boardDrafts = pgTable(
  'board_drafts',
  {
    draftId: text('draft_id').primaryKey(), // drf_<uuid>
    boardOwnerId: text('board_owner_id').notNull(),
    boardId: text('board_id').notNull(),
    baseRevision: integer('base_revision').notNull(),
    baseSnapshot: jsonb('base_snapshot').notNull(),
    draftSnapshot: jsonb('draft_snapshot').notNull(),
    articleDiffs: jsonb('article_diffs'), // 可选：{ [articleId]: { baseContent, draftContent, title } }
    title: text('title').notNull().default(''),
    summary: text('summary').notNull().default(''),
    status: text('status').notNull().default('editing'), // 'editing'|'ready_for_review'|'merged'|'changes_requested'|'discarded'
    actorType: text('actor_type').notNull(), // 'human' | 'ai_builtin' | 'mcp_agent'
    actorUserId: text('actor_user_id').notNull(),
    actorName: text('actor_name').notNull().default(''),
    layoutReport: jsonb('layout_report'), // Phase 3 check_board_layout 最近自检结果
    reviewNote: text('review_note'),
    mergedVersionId: text('merged_version_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    boardStatusIdx: index('board_drafts_board_status_idx').on(
      table.boardOwnerId,
      table.boardId,
      table.status,
      table.createdAt,
    ),
  }),
);
```

**存量表扩展字段（均带安全默认值，零停机兼容）**：
- `board_versions` 新增：
  - `actor_type text NOT NULL DEFAULT 'human'`（`'human' | 'ai_builtin' | 'mcp_agent'`）
  - `actor_user_id text`
  - `actor_name text NOT NULL DEFAULT ''`
  - `change_summary jsonb`（`{ added: number, modified: number, deleted: number }`）
  - `source_draft_id text`
- `workspaces` 新增：
  - `default_member_role text NOT NULL DEFAULT 'editor'`（允许组织管理员配置新成员默认是 `editor` / `commenter` / `viewer`）
- `api_tokens` 新增：
  - `allow_direct_write boolean NOT NULL DEFAULT false`（支持 PRD 5.2：单人独享画板时允许信任的 Agent 跳过 Draft 直写）
- `articles` 新增：
  - `revision integer NOT NULL DEFAULT 1`（即使在纯 REST 回退写入或 MCP `upsert_article` 时也消除静默覆盖）

### 2.4 PostgreSQL RLS 多协作者安全演进方案（重点）

针对审计发现 **F2**，必须同时解决**当前运行时安全隔离**与**未来切最小权限 Postgres 角色（或启用 `FORCE ROW LEVEL SECURITY`）时的外部协作者读写通路**：

#### 1. 会话上下文变量规范（严格适配 Neon `-pooler` 事务池）
Neon `-pooler` 运行在 PgBouncer **Transaction Pooling** 模式，严禁在连接池上执行会话级 `SET app.user_id = ...`（连接复用会导致跨租户上下文污染）。统一封装 `server/db/rls.ts`：

```ts
// server/db/rls.ts
import { sql } from 'drizzle-orm';
import { db } from './client';

export type DbRlsContext = {
  ownerId: string;       // 当前请求的租户 dataOwnerId（或经 RBAC 解析的 boardOwnerId）
  actorUserId?: string;  // 当前 Clerk actorUserId（用于匹配 board_members）
  shareToken?: string;   // 若经 board_share_links 访问，传入已校验 token
};

/**
 * 仅在单事务内生效（SET LOCAL），事务提交/回滚自动清除，100% 兼容 Neon -pooler。
 */
export async function withRlsContext<T>(
  ctx: DbRlsContext,
  fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.user_id', ${ctx.ownerId}, true)`);
    await tx.execute(sql`SELECT set_config('app.actor_user_id', ${ctx.actorUserId ?? ''}, true)`);
    await tx.execute(sql`SELECT set_config('app.share_token', ${ctx.shareToken ?? ''}, true)`);
    return fn(tx);
  });
}
```

#### 2. 多协作者 RLS Policy SQL 演进（`drizzle/0017_collab_and_harness.sql`）

- **区分两类查询**：
  1. **租户工作区列表查询**（`GET /boards`、`GET /articles`、`GET /workspaces`、`GET /search`）：仅查 `user_id = auth.scope.dataOwnerId`，不混入他方组织私有资产；外部协作者被邀请的画板通过独立端点 `GET /api/boards/shared-with-me`（查 `board_members WHERE member_user_id = actorUserId AND status = 'active'` JOIN `boards`）返回，职责清晰零越权。
  2. **单板及关联资源读写**（`boards`、`board_yjs_docs`、`board_yjs_updates`、`board_comments`、`board_versions`、`board_drafts`、`articles`）：先经过应用层 `resolveBoardAccess()` 强校验，同时数据库层 RLS Policy 同步放行三类合法主体——**(a) 画板属主租户 (`user_id = app.user_id`)**、**(b) `board_members` 中 `status = 'active'` 的显式协作者**、**(c) 持有有效 `board_share_links` 的访客**（写操作额外限制 `role IN ('owner', 'editor')`）：

```sql
-- 启用新表 RLS（与 0009/0014/0015/0016 保持一致）
ALTER TABLE board_yjs_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE board_yjs_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE board_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE board_share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE board_drafts ENABLE ROW LEVEL SECURITY;

-- 辅助函数：判定当前 actor 是否对指定画板具备读/写权限（STABLE 利于 PG 计划缓存）
CREATE OR REPLACE FUNCTION public.can_access_board(
  target_owner_id text,
  target_board_id text,
  require_write boolean DEFAULT false
) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT
    -- 1. 属主组织/个人直接访问
    target_owner_id = NULLIF(current_setting('app.user_id', true), '')
    -- 2. 受邀外部协作者（board_members）
    OR EXISTS (
      SELECT 1 FROM board_members m
      WHERE m.board_owner_id = target_owner_id
        AND m.board_id = target_board_id
        AND m.member_user_id = NULLIF(current_setting('app.actor_user_id', true), '')
        AND m.status = 'active'
        AND (NOT require_write OR m.role IN ('owner', 'editor'))
    )
    -- 3. 有效分级分享链接（board_share_links）
    OR EXISTS (
      SELECT 1 FROM board_share_links l
      WHERE l.board_owner_id = target_owner_id
        AND l.board_id = target_board_id
        AND l.share_token = NULLIF(current_setting('app.share_token', true), '')
        AND l.revoked_at IS NULL
        AND (l.expires_at IS NULL OR l.expires_at > now())
        AND (NOT require_write OR l.role = 'editor')
    );
$$;

-- 更新 boards 策略：读允许任意合法协作者/公开只读板；写仅允许属主或 Editor 协作者
DROP POLICY IF EXISTS "Users can access own boards" ON boards;
CREATE POLICY "Boards read by owner, collaborator, or public share"
  ON boards FOR SELECT
  USING (
    public.can_access_board(user_id, board_id, false)
    OR (public_share_id IS NOT NULL AND shared_at IS NOT NULL)
  );
CREATE POLICY "Boards write by owner or editor collaborator"
  ON boards FOR ALL
  USING (public.can_access_board(user_id, board_id, true))
  WITH CHECK (public.can_access_board(user_id, board_id, true));

-- 同步为 board_yjs_docs / board_yjs_updates / board_comments / board_versions / board_drafts
-- 与 articles（当 articles.board_id 关联至有权限画板，或被该画板 snapshot 引用）配置对等 Policy
CREATE POLICY "Board Yjs docs access"
  ON board_yjs_docs FOR SELECT
  USING (
    CASE WHEN doc_type = 'board' THEN public.can_access_board(board_owner_id, doc_id, false)
         ELSE board_owner_id = NULLIF(current_setting('app.user_id', true), '')
              OR EXISTS (
                SELECT 1 FROM articles a
                WHERE a.user_id = board_yjs_docs.board_owner_id
                  AND a.article_id = board_yjs_docs.doc_id
                  AND a.board_id IS NOT NULL
                  AND public.can_access_board(a.user_id, a.board_id, false)
              )
    END
  );
```

> **安全边界说明**：数据库层仍保持非 `FORCE` RLS 以兼容现有 Neon owner 连接池和 `publicRoutes` 无登录 OG 抓取；而 `withRlsContext()` + `can_access_board()` 确保一旦生产运维将连接切换为最小权限 `app_runtime` 角色，所有单板跨组织协作依然 100% 正常且零跨租户泄露。

---

## 3. WebSocket 二进制+控制帧协议与 Room Manager 架构

### 3.1 单端口 `Bun.serve` 挂载与代理保活配置

改造 `server/index.ts` 与 `server/app.ts`，在现有 `PORT`（默认 `8787`）无损同时服务 HTTP 与 WebSocket：

1. **升级路由路径**：主路径 `/api/ws/boards/:boardId`（兼容本地直连别名 `/ws/boards/:boardId`），以及独立文章页路径 `/api/ws/articles/:articleId`。
2. **`server/app.ts` 兼容调整**：
   - 将 `'/api/ws/'`、 `'/ws/'` 加入 `API_ONLY_PREFIXES`，确保 `isSpaDocumentNavigation()` 永不误拦截；
   - `server/securityHeaders.ts` 的 CSP `connect-src` 新增动态放行：生产环境加入 `wss://*.cattenbox.com` 及同源 `wss:`，开发环境加入 `ws://localhost:* ws://127.0.0.1:*`（测试同步覆盖 `tests/securityHeaders.test.ts`）。
3. **`server/index.ts` 核心入口骨架**：

```ts
// server/index.ts 核心结构
import { app, isAllowedWsOrigin } from './app';
import { collabWsHandler, handleWsUpgrade, type WsPeerData } from './collab/wsServer';

const server = Bun.serve<WsPeerData>({
  hostname: '0.0.0.0',
  port,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/ws/') || url.pathname.startsWith('/ws/')) {
      return handleWsUpgrade(req, srv, isAllowedWsOrigin);
    }
    return app.fetch(req);
  },
  websocket: {
    open: collabWsHandler.open,
    message: collabWsHandler.message,
    close: collabWsHandler.close,
    drain: collabWsHandler.drain,
    perMessageDeflate: true,
    maxPayloadLength: 4 * 1024 * 1024, // 4MB 单帧上限（防恶意超大包 OOM）
    idleTimeout: 90,                   // 90s 无帧自动回收
    sendPings: true,                   // Bun 原生 RFC 6455 Ping 保活
  },
});
```

4. **Railway / Dokploy 反向代理保活策略**：
   - 反向代理（Railway Edge / Traefik / Nginx）通常在 60s～100s 无数据帧时切断空闲连接。
   - 服务端每 **25 秒** 下发一次原生 WebSocket Ping（同时客户端每 **25 秒** 发应用层 `0x03 {"type":"ping","ts":...}`，服务端回 `{"type":"pong","ts":...}`）；若连续 **2 次（50s）** 未收到 Pong，服务端主动 `ws.close(4008, 'heartbeat_timeout')` 释放幽灵编辑席位，客户端自动触发指数退避重连。

### 3.2 一次性 WS Ticket 握手流（规避 JWT 泄露与 60s 过期）

```mermaid
sequenceDiagram
    participant C as Client (React SPA)
    participant H as Hono HTTP (/api/boards/:id/ws-ticket)
    participant A as Auth & RBAC + Billing
    participant T as TicketStore (30s TTL / 单次消费)
    participant W as Bun WS (/api/ws/boards/:id)
    participant R as CollabRoomManager

    C->>H: POST /api/boards/:boardId/ws-ticket<br/>Authorization: Bearer <Clerk JWT><br/>Body: { boardOwnerId?, shareToken? }
    H->>A: verifyClerkToken (含 org_role) + resolveBoardAccess()
    A-->>H: { boardOwnerId, boardId, role, actorUserId, actorName, isPremium }
    H->>T: issueTicket(payload, ttl=30s) -> opaque 32-byte hex
    H-->>C: 200 { ticket, wsPath, role, boardOwnerId }

    C->>W: GET /api/ws/boards/:boardId?ticket=<opaque><br/>Upgrade: websocket (校验 Origin)
    W->>T: consumeTicket(ticket) [原子读取并立即删除]
    alt Ticket 无效/已消费/超时/boardId 不匹配
        W-->>C: 401 Unauthorized (拒绝 Upgrade)
    else Ticket 有效
        W->>R: server.upgrade(req, { data: WsPeerData })
        R->>R: 计算编辑席位 (按 actorUserId 去重)<br/>决定 effectiveMode ('edit' | 'readonly_overflow' | 'comment' | 'view')
        R-->>C: 0x03 room_state (role, effectiveMode, seatCount, seatLimit, peers)
        R-->>C: 0x00 Yjs SyncStep1 + SyncStep2 (完成增量对齐)
        R-->>C: 0x01 Awareness 当前在线成员状态
    end
```

**长连接期间权限实时撤销保障**：
- 不依赖短寿命 Clerk JWT 续签，改由 **事件驱动推送 + 60 秒周期轻量 DB 复核** 双重保障：
  - 当 Owner 调用 `DELETE/PATCH /api/boards/:boardId/members/:memberId` 或 `POST /api/boards/:boardId/share-links/:linkId/revoke` 时，HTTP Handler 立即调用 `roomManager.enforcePermissionChange(boardKey, targetUserIdOrLinkId, newRole)`；
  - 若降为 `viewer` / `commenter`：修改连接 `ws.data.role` 与 `effectiveMode`，释放占用的编辑席位，下发 `0x03 {"type":"permission_downgraded","role":"viewer"}`；
  - 若彻底撤销访问权限：先下发 `0x03 {"type":"access_revoked"}`（给前端 500ms 触发本地未同步内容导出保护弹窗），随后 `ws.close(4003, 'access_revoked')`。

### 3.3 多路复用帧协议定义（`0x00` ～ `0x03`）

所有 WebSocket 消息均为二进制 `Uint8Array`，首字节 `msg[0]` 为协议通道前缀：

| 前缀字节 | 通道名称 | 载荷格式 | 方向 | 服务端安全校验与行为 |
| --- | --- | --- | --- | --- |
| **`0x00`** | **Board Yjs Sync** | `[0x00, ...y-protocols/sync 报文]`（`SyncStep1=0`, `SyncStep2=1`, `Update=2`） | 双向 | `SyncStep1` 允许所有合法连接；**`SyncStep2` / `Update` 强制校验 `ws.data.effectiveMode === 'edit'`**，非编辑态直接丢弃并返回 `0x03 { type: 'error', code: 'forbidden_write' }`（满足 **AC-08**）。合法更新经 `Y.applyUpdate` 应用后广播给同房间其余连接并入持久化队列。 |
| **`0x01`** | **Awareness（在线感知）** | `[0x01, ...y-protocols/awareness 报文]` | 双向 | 允许所有连接发送光标/视口/选区，但**服务端覆写/校核 `userId`、`role`、`effectiveMode`** 与 `ws.data` 一致，防止客户端伪造他人身份或管理员徽章；客户端单连接 Awareness 频率限流 **30 msg/s**。 |
| **`0x02`** | **Article Yjs Sync** | `[0x02, articleIdLen(uint8), ...utf8(articleId), ...y-protocols/sync 报文]` | 双向 | 复用同一画板 WS 连接同步分屏打开的 TipTap 文章 `Y.Doc`！服务端校验该 `articleId` 属于 `boardOwnerId` 且关联于当前画板；写操作同样强制要求 `effectiveMode === 'edit'`。 |
| **`0x03`** | **JSON Control Events** | `[0x03, ...utf8(JSON)]` | 双向 | 承载结构化控制指令与实时业务事件（见下表）。 |

**`0x03` 控制事件目录**：

| `type` | 方向 | 载荷示例 | 触发时机与语义 |
| --- | --- | --- | --- |
| `room_state` | S → C | `{ role, effectiveMode, seatCount, seatLimit, isPremium, activeDraftCount, activeAgents }` | 握手成功及关键状态变更时下发 |
| `seat_degraded` | S → C | `{ seatCount: 3, seatLimit: 3, reason: 'free_tier_limit' }` | Free 画板第 4 位独立编辑者进入，平滑降级只读围观 |
| `seat_available` | S → C | `{ seatCount: 2, seatLimit: 3 }` | 某编辑者离开释放席位，唤醒只读围观者顶部一键切换条 |
| `claim_edit_seat` | C → S | `{}` | 围观者点击「切换为编辑模式」，服务端原子抢占席位并回复 `room_state` |
| `permission_downgraded` | S → C | `{ newRole, effectiveMode }` | Owner 修改成员角色，前端立即切换只读/评论态 |
| `access_revoked` | S → C | `{ reason: 'member_removed' \| 'link_revoked' }` | 权限被吊销，前端保留本地副本引导导出后退出 |
| `comment_event` | S → C | `{ action: 'created' \| 'updated' \| 'deleted', comment?, commentId? }` | REST 写评论落库后即时推送全房（满足 **AC-03**） |
| `draft_event` | S → C | `{ action: 'created' \| 'ready' \| 'merged' \| 'rejected' \| 'discarded', draft }` | Phase 2/3 AI/MCP Draft 状态变化实时通知顶栏角标 |
| `article_meta_updated` | S → C | `{ articleId, title, excerpt }` | 分屏文章标题/摘要变更，同步刷新画布文章卡片 |
| `subscribe_article` / `unsubscribe_article` | C → S | `{ articleId }` | 打开/切换/关闭分屏文章时按需挂载/卸载文章 `Y.Doc` 订阅 |
| `ping` / `pong` | 双向 | `{ ts }` | 25s 应用层心跳与 RTT 延迟监控 |

### 3.4 Free 3 人并发编辑席位准入与去重算法

```ts
// 房间内席位数据结构（按 actorUserId 去重，同一用户多标签只占 1 席）
type RoomSeatState = {
  // key: actorUserId, value: 该用户当前以 edit 模式在线的 connId 集合
  activeEditors: Map<string, Set<string>>;
  // 因席位满员处于 readonly_overflow 的连接集合
  overflowPeers: Set<string>;
};

const FREE_CONCURRENT_EDITOR_LIMIT = 3;

function admitPeer(room: CollabRoom, peer: WsPeerData): EffectiveMode {
  if (peer.role === 'viewer') return 'view';
  if (peer.role === 'commenter') return 'comment';

  // owner / editor 尝试获取编辑席位
  const seatLimit = room.isOwnerWorkspacePremium ? Infinity : FREE_CONCURRENT_EDITOR_LIMIT;
  const existingConns = room.seats.activeEditors.get(peer.actorUserId);

  // 同一用户已持有席位（多标签页打开）→ 直接复用席位，不重复计数！
  if (existingConns) {
    existingConns.add(peer.connId);
    return 'edit';
  }

  if (room.seats.activeEditors.size < seatLimit) {
    room.seats.activeEditors.set(peer.actorUserId, new Set([peer.connId]));
    return 'edit';
  }

  // 超出 Free 3 人上限 → 平滑降级为只读围观，不踢人
  room.seats.overflowPeers.add(peer.connId);
  return 'readonly_overflow';
}
```

- 当某连接断开或被降权时，从 `activeEditors.get(actorUserId)` 删除其 `connId`；仅当 `Set.size === 0` 时真正删除该 `actorUserId` 键，并向所有 `overflowPeers` 广播 `0x03 { type: 'seat_available' }`。
- `Viewer`、`Commenter` 与外部 MCP Agent（写 Draft）永不进入 `activeEditors`。

### 3.5 懒迁移、节流 Compaction 与向后兼容投影回写

1. **存量画板零停机懒迁移（`hydrateBoardYDoc`）**：
   - 房间首次加载时先查 `board_yjs_docs` + `board_yjs_updates`（按 `seq ASC` 依次 `Y.applyUpdate`）；
   - 若 `board_yjs_docs` 无记录，读取 `boards.snapshot` JSONB，按顺序为每个 `BoardShape` 生成等距初始 `zIndex`（如 `generateNKeysBetween(null, null, shapes.length)`），在单次 `ydoc.transact()` 中写入 `shapes` `Y.Map` 与 `meta` `Y.Map`，并立即将初始状态写入 `board_yjs_docs`（`ON CONFLICT DO NOTHING` 防并发初始化竞态）。
2. **存量文章零停机懒迁移（`hydrateArticleYDoc`）**：
   - 查 `board_yjs_docs`（`doc_type = 'article'`）；若无记录，读取 `articles.content`（TipTap JSON）与 `articles.title`，服务端使用与前端共享的纯节点 Schema（无 React NodeView 依赖，定义于 `shared/articleSchema.ts`）通过 `prosemirrorJSONToYDoc(schema, content, 'default')` 生成标准 `Y.XmlFragment`，并将 `title` 写入 `ydoc.getText('title')`，落库 `board_yjs_docs`。
3. **写放大控制与 Compaction**：
   - 增量更新在内存中经 `Y.mergeUpdates(pendingUpdates)` 合并，每 **1.5s 防抖**（最长 **10s** 强制刷盘）向 `board_yjs_updates` 追加 1 行；
   - 当未压缩行数 `>= 50` 或房间最后一位成员离开等待 **30s 宽限期** 即将回收内存时，执行 Compaction 事务：将 `Y.encodeStateAsUpdate(ydoc)` 与 `Y.encodeStateVector(ydoc)` 覆写 `board_yjs_docs`（更新 `compacted_seq`），并 `DELETE FROM board_yjs_updates WHERE seq <= compacted_seq`。
4. **向后兼容投影回写（`projectToLegacyTables`）**：
   - **画板投影**：3 秒无新更新或房关时，将 `Y.Doc` 序列化回 `BoardSnapshot` JSONB，更新 `boards.snapshot`、`boards.name`、`boards.revision = revision + 1`、`boards.updated_at`，并调用既有 `recordBoardVersionForDatabase()`（5 分钟自动检查点，写入 `actorType: 'human'` 与变更摘要）。由此现有 `/public/boards/:shareId`、SEO/OG 注入、`GET /boards/:boardId`、`GET /search` 与 MCP `read_board` 100% 自动获得最新数据！
   - **文章投影**：3 秒无新更新或文章订阅清零时，经 `yDocToProsemirrorJSON(articleYDoc, 'default')` + `articleContentToHtml()` 同步回写 `articles.content`、`articles.html`、`articles.title`、`articles.excerpt` 与 `articles.revision + 1`，并通过 `0x03 article_meta_updated` 广播更新画布上的文章引用卡片。

### 3.6 `RoomBus` 水平扩容抽象接口（`server/collab/roomBus.ts`）

```ts
export interface RoomBus {
  publishYjsUpdate(roomKey: string, docType: 'board' | 'article', docId: string, update: Uint8Array, originInstanceId: string): Promise<void>;
  subscribeYjsUpdates(roomKey: string, handler: (docType: 'board' | 'article', docId: string, update: Uint8Array) => void): () => void;
  publishControlEvent(roomKey: string, event: ControlEventPayload, targetUserId?: string): Promise<void>;
  subscribeControlEvents(roomKey: string, handler: (event: ControlEventPayload, targetUserId?: string) => void): () => void;
  issueTicket(payload: WsTicketPayload, ttlSeconds: number): Promise<string>;
  consumeTicket(ticket: string): Promise<WsTicketPayload | null>;
}
```
- **Phase 1**：默认注入 `InMemoryRoomBus`（零外部依赖，契合当前 Railway 单副本）。
- **未来多实例扩容**：仅需实现 `RedisRoomBus`（Redis Pub/Sub + `SET EX` + `GETDEL` 原子消费 Ticket），业务与 Room Manager 代码零改动。

---

## 4. 前端 Konva + TipTap v3 + Presence 协同状态架构

### 4.1 `src/App.tsx` 状态解耦与双模式统一架构

当前 `src/App.tsx`（1987 行）通过 `useBoardHistory`（`src/features/board/useBoardHistory.ts`）持有全量 `BoardShape[][]` 数组，并在 `AUTOSAVE_DELAY_MS (1400ms)` 后调用 `boardSaveClient.save()` 整包 `PUT /boards/:boardId`。解耦路径如下：

```mermaid
flowchart LR
    subgraph Unified["统一画布状态层 (云端多人 & 本地无登录共享)"]
        STORE["BoardCollaborationStore\n- ydoc: Y.Doc\n- yShapes: Y.Map<shapeId, Y.Map>\n- yMeta: Y.Map (name, language)\n- undoManager: Y.UndoManager (trackedOrigins: {LOCAL_USER})\n- ephemeralDrag: Map<shapeId, PartialTransform>\n- awareness: Awareness"]
        HOOK["useBoardCollaboration()\n对外暴露与 useBoardHistory 同构 API:\nshapes / canUndo / canRedo /\npreviewShapes / commitShapes /\nundoHistory / redoHistory / getShapes\n+ collab: { peers, status, role, effectiveMode, follow }"]
        STORE --> HOOK
    end

    MODE_CLOUD["已登录云端模式\n挂载 BunWebSocketProvider\n+ IndexeddbPersistence (24h)\n禁用 REST 整包自动保存"]
    MODE_LOCAL["无登录本地试用模式\nprovider = null (纯内存 Y.Doc)\n保留 JSON/PNG/Mermaid 导入导出"]

    MODE_CLOUD --> STORE
    MODE_LOCAL --> STORE
    HOOK --> APP["App.tsx (瘦身，保留 AppContextValue 兼容)"]
    APP --> CANVAS["CanvasBoard.tsx (Konva 10)\n+ RemoteCursorsLayer\n+ RemoteSelectionLayer"]
```

**关键解耦细节**：
1. **保持 `AppContextValue` 接口平稳演进**：`useBoardCollaboration()` 导出与 `useBoardHistory()` 兼容的 `shapes`、`getShapes`、`canUndo`、`canRedo`、`previewShapes`、`commitShapes`、`undoHistory`、`redoHistory`、`resetHistory`、`rewriteHistory` 方法，最小化对 `App.tsx` 其余 1500 行交互逻辑（剪贴板、对齐分布、Mermaid 导入、PDF 抽取、模板、演示模式）的侵入。
2. **云端协同模式停用旧 REST 自动保存**：当 `collabConnected` 激活时，关闭 `App.tsx` 第 478 行的 `AUTOSAVE_DELAY_MS` `PUT /boards/:boardId` 定时保存，避免与 Room Manager 投影写回抢 `revision` 引发假 `409 Conflict`；顶栏「保存」按钮语义升级为「创建手动版本检查点（`POST /api/boards/:boardId/versions`）」或「确认已同步」。
3. **无登录本地模式 100% 零回归**：当 `!authEnabled || !isSignedIn`（包括 `playwright.config.ts` 全部现有 E2E），`provider` 为 `null`，`BoardCollaborationStore` 纯本地运行，行为与现有 `useBoardHistory` 完全一致。

### 4.2 12 种 `BoardShape` 的 `Y.Map` 精确映射与复合事务规则

根 `Y.Doc` 包含两个顶级共享类型：`yShapes = ydoc.getMap<Y.Map<unknown>>('shapes')` 与 `yMeta = ydoc.getMap<unknown>('meta')`。每个图元的 `Y.Map` 额外携带内部排序键 `_z: string`（Fractional Indexing 字符串），读取投影成 `BoardShape[]` 时按 `(isFrame ? 0 : 1, _z, id)` 确定性排序，天然保证 `enforceFrameStackingOrder()` 且无 Z-Order 并发冲突。

| `BoardShape.type` | `Y.Map` 字段序列化策略 | 并发编辑合并与性能要点 |
| --- | --- | --- |
| **`rectangle` / `ellipse` / `diamond`** | 扁平标量键：`x, y, width, height, fill, stroke, strokeWidth, opacity, strokeStyle, sharpCorners, text, textColor, fontFamily, fontSize, textAlign, verticalAlign, rotation, locked, groupId, frameId, _z` | A 拖拽改 `x/y` 与 B 改 `fill`/`text` 落在不同键上，自动无损合并；双击进入文本编辑时在 Awareness 写入 `editingShapeId`，对端显示「XXX 正在编辑」。 |
| **`sticky` / `text`** | 同上标量键（`text` 为字符串，支持 `MarkdownText`） | 文本框输入每 250ms 防抖或失焦写入 `Y.Map`，同一用户连续键入合并为单个 `UndoManager` 步骤（`captureTimeout: 500ms`）。 |
| **`pen`** | `points: number[]` 作为不可变扁平数组整体存储（经 `simplifyPoints.ts` 抽稀），加 `stroke, strokeWidth, opacity, _z` | 绘制过程中通过 Awareness 广播 `drawingStroke`（30–50ms 节流，对端实时看到笔迹生长）；`pointerup` 后执行抽稀并单次 `transact(LOCAL_USER)` 写入 `yShapes`。 |
| **`connector`** | `points: number[]`, `stroke, strokeWidth, opacity, routing, lineStyle, arrowHead, startBindingId, endBindingId, startBindingPoint, endBindingPoint, startAnchor ({x,y}), endAnchor ({x,y}), label, textColor, fontFamily, fontSize, _z` | **关键优化（基于审计 F5）**：绑定图形移动时，由于 `getConnectorPointsForShapes()` 已在渲染期动态重算 `elbow`/`curve`/`straight` 路径，**拖拽节点不写 `connector.points`**！仅在拖拽自由端点、拖拽曲线控制点 `Q` 或解绑/删节点时更新连线字段。 |
| **`frame`** | `x, y, width, height, title, fill, stroke, opacity, order, locked, _z` | **原子事务强约束**：拖动 Frame 连带所有 `shape.frameId === frame.id` 子元素移动时，拖拽过程用 Awareness `dragging` 批量广播所有子元素位移，落手时在**单次 `ydoc.transact(..., LOCAL_USER)`** 内同时更新 Frame 与全部子元素坐标，彻底消除对端「框动了、内容留在原地」的撕裂帧！ |
| **`image` / `video`** | `x, y, width, height, src (URL), fileId, assetId?, posterUrl?, name, opacity, rotation, frameId, _z` | **严禁 Data URL 进入 `Y.Doc`**！粘贴/拖入图片时先上传 `POST /api/board-files`（带上 `boardOwnerId`），获取稳定 `fileId` 与 `/board-files/:ownerId/:fileId` URL 后再写入 `yShapes`；存量懒迁移或 `rewriteHistory` 使用 `SYSTEM_MIGRATION_ORIGIN`（排除在 `UndoManager` 外）。 |
| **`pdfPage`** | `x, y, width, height, fileName, pageNumber, totalPages, excerptText, src (board_files URL), _z` | 改造 `pdfExtractor.ts` 落库路径：将渲染出的 PDF 页图先上传至 `board_files` 获取 `src`，**严禁**将 `dataUrl` 写入 `Y.Doc`（兼容老快照读取 `dataUrl` 只读兜底）。 |
| **`article` / `boardRef` / `bookmark`** | 轻量化元数据字段（`articleId/title/excerpt`、`targetBoardId/title/shapeCount`、`url/title/description/imageUrl`） | 书签 `unfurl` 异步回填（`loading: true -> false`）以 `SYSTEM_ASYNC_ORIGIN` 写入，不污染用户撤销栈；文章卡片 `title/excerpt` 随文章 `0x03 article_meta_updated` 同步刷新。 |

### 4.3 个人作用域 `UndoManager` 与高频拖拽无损策略

**事务 Origin 隔离表**：
- `LOCAL_USER`：本地用户的提交型编辑（增删改、落手坐标、成组/解组、图层重排、文本提交）→ **唯一被 `Y.UndoManager` 追踪的 Origin**！
- `REMOTE_WS`：来自服务端 WebSocket 的远端更新 → **不入本地撤销栈**。
- `SYSTEM_MIGRATION` / `SYSTEM_ASYNC`：图片上传 URL 替换、书签 Unfurl 回填 → **不入本地撤销栈**。
- `DRAFT_MERGE`：合并 AI Draft 的单次原子事务 → 服务端广播后记录在 `board_versions`（支持版本一键回滚），不污染个体本地编辑栈。

**拖拽/缩放 30–50ms 节流 + 撤销不撕裂实现**：
1. `pointerdown` 开始拖拽时，本地记录 `dragStart` 初始几何快照；
2. 拖拽移动期间（`onShapesPreview`）：本地 Konva 直接 60fps 渲染，同时每 **40ms** 节流更新一次 Awareness `dragging: { [shapeId]: { x, y, width?, height?, rotation? } }`；
3. 远端客户端渲染器将 `yShapes` 投影状态与各远端 Peer 的 `awareness.dragging` 叠加，并通过 `requestAnimationFrame` 做 80ms 线性插值渲染，呈现丝滑 60fps 协同拖拽；
4. `pointerup` 落手时（`onShapesChange`）：清空本地 `awareness.dragging`，并在**单次 `ydoc.transact(..., LOCAL_USER)`** 中将变化图元的最终属性（含 Frame 子元素、解绑连线等）写入 `yShapes`，随后调用 `undoManager.stopCapturing()`。
5. 用户按 `Cmd/Ctrl+Z` 时，`undoManager.undo()` **精准且完整地只撤销自己的上一步复合操作**，绝不误撤他人改动（满足 **AC-04**）。

### 4.4 TipTap v3（`^3.35.1`）分屏文章协同与自定义扩展适配

针对审计发现 **F6**，`src/features/articles/components/ArticleEditor.tsx` 接入协同的精确工程要点：

1. **依赖包与版本锁定**（与 `package.json` 中 `@tiptap/*: ^3.35.1` 严格对齐）：
   - `yjs`、`y-protocols`、`lib0`、`y-indexeddb`、`fractional-indexing`
   - `@tiptap/extension-collaboration@^3.35.1`
   - `@tiptap/extension-collaboration-caret@^3.35.1`（TipTap v3 官方多色协作者光标与姓名气泡扩展）
2. **必须禁用内置 `undoRedo`**：
   ```ts
   StarterKit.configure({
     codeBlock: false,
     // TipTap v3 关键点：v2 名为 history，v3 已更名为 undoRedo！
     ...(isCollaborative ? { undoRedo: false } : {}),
   })
   ```
3. **杜绝初始化内容重复插入**：
   - 协同模式下，`useEditor` **不得**传入 `content: emptyContent` 或在客户端调用 `editor.commands.setContent(fetchedJson)`；
   - 客户端发送 `0x03 { type: 'subscribe_article', articleId }` 后，服务端完成单次 `hydrateArticleYDoc` 并经 `0x02` 通道下发完整 Yjs 初始态，客户端通过 `Collaboration.configure({ document: articleYDoc, field: 'default' })` 直接渲染。
4. **8 个自定义扩展与双向联动适配清单**：
   - `ToggleBlockNode`：将折叠/展开 `open` 状态改为 NodeView 局部 React 状态（初始值取 `node.attrs.open`），防止一人折叠文档影响他人阅读。
   - `Table` / `ColumnsNode` / `CalloutNode` / `TaskListNode` / `TaskItemNode` / `EnhancedCodeBlockNode` / `BoardEmbedNode`：均为标准 ProseMirror Schema 节点，天然支持 `y-prosemirror` 协同；在 `shared/articleSchema.ts` 中抽取无 React 依赖的纯 Schema 定义供服务端懒迁移与投影复用。
   - `ArticleRewritePreview`（划词改写）：保持现有 `mapRewriteRange` 借助 ProseMirror `tr.mapping` 追踪远程编辑偏移；若远端直接删空了目标选区，自动优雅提示重选。
   - **画布 ↔ 文章双向联动**：`onSendSelectionToArticle`（`pendingAppendBlocks`）与 `onSendArticleSelectionToCanvas` 分别写入对应 `Y.Doc` 事务，全房成员实时可见；文章标题通过 `articleYDoc.getText('title')` 实时协同。
   - **只读/评论模式**：当 `effectiveMode !== 'edit'` 时调用 `editor.setEditable(false)` 并隐藏斜杠菜单与 AI 改写入口。

### 4.5 Presence、Viewport Follow 与断网/权限撤销数据保护

1. **在线感知与防撞色**：基于 `hash(actorUserId) % 8` 分配 8 套深浅主题均达 WCAG 2.1 AA（≥ 4.5:1 对比度）的协作者主色（符合 `DESIGN.md`）；光标静止 10 秒自动淡出；顶栏右岛平铺最多 4 个在线头像（含角色徽章 + MCP Agent 专属徽章），超出折叠 `+N` 浮层。
2. **视口跟随（Follow Mode）**：编辑者/讲解者每 100ms 节流上报 Awareness `viewport: { scale, position, viewportW, viewportH }`；点击头像进入 Follow 模式后，前端计算对方中心点并平滑对齐本地视口，顶部展示「正在跟随 XXX · 点击退出」温和色框胶囊；本地一旦发生滚轮缩放、抓手拖拽或空格平移，立即自动退出 Follow（满足 **AC-05**）。
3. **短时断网重连与权限撤销兜底**：
   - 断网检测触发顶栏黄色微胶囊（「连接暂时中断，本地改动将在重连后自动同步」），本地继续在 `Y.Doc` + `y-indexeddb`（仅保留最近 24h）缓冲编辑，执行指数退避重连（`500ms → 1s → 2s → 4s → 15s` + 随机抖动）并重新拉取 WS Ticket；
   - 重连后若服务端返回 `403`/`access_revoked`/`permission_downgraded`/`seat_degraded`，且客户端检测到存在本地未同步状态向量差异（`hasUnsyncedLocalChanges`），**绝不覆盖或清空本地画布**，立即弹出保护对话框提供两个按钮：**「导出 `.whiteboard.json` 本地备份」** 与 **「另存为我的个人画板副本」**（满足 **AC-06** 与 PRD 3.5）。

---

## 5. Phase 2 & Phase 3（AI Harness）架构设计与协议预留

为保证 Phase 1 上线后无需推倒数据结构即可平滑演进，所有关键表结构（`board_drafts`、`board_versions` 溯源列、`api_tokens.allow_direct_write`）与 WebSocket `0x03 draft_event` / Awareness `isAgent` 字段均在 Phase 1 预留就位。

### 5.1 Phase 2：隔离草稿分支（Draft → 视觉 Diff → 三方 Merge）

1. **Draft 路由决策器（`server/lib/draftPolicy.ts`）**：
   - **外部 MCP 写操作**（`append_shapes_to_board`、`upsert_article` 等对已有画板/文章的写操作，新建空板 `create_diagram_board` 除外）：
     - 若房间当前在线人数 `>= 2` → **强制路由至 Draft**；
     - 若单人在线且 `api_tokens.allow_direct_write === false`（默认）→ **默认路由至 Draft**；仅当用户显式勾选 `allow_direct_write = true` 且单人在线时允许直写主画板。
   - **站内 OpenRouter AI 大改动**（`generate-content` 插入当前板、`ai-cluster`、`ai-synthesize-article`）：
     - 若房间当前在线人数 `>= 2` → **默认路由至 Draft**；
     - 若单人独享且未开启「一律先预览 Draft」偏好 → 允许直写主画板并弹出顶部「一键撤回」Toast（直接调用个人 `undoHistory()`）。
   - **商业化配额卡点**：Free 工作区每板最多 **1 个** 活跃（`status IN ('editing', 'ready_for_review', 'changes_requested')`）Draft，创建第 2 个时返回 `402 draft_limit_reached` 触发温和升级引导；Premium 不限数量。

2. **三方合并引擎（`server/lib/draftMerge.ts`）**：
   - 输入三份状态：`baseMap`（创建 Draft 时的 `base_snapshot.shapes`）、`draftMap`（`draft_snapshot.shapes`）、`mainMap`（当前主画板最新 `Y.Doc` 投影）。
   - 按 `shapeId` 计算 Diff 与合并计划：
     - `added`（仅在 `draftMap`）：无冲突合入；
     - `deleted`（在 `baseMap` 存在、`draftMap` 删除）：若 `mainMap` 未修改该图元则无冲突删除；若 `mainMap` 已修改则标记为 **`conflict`**；
     - `modified`（`baseMap` 与 `draftMap` 均有且有字段变更）：
       - 若 `mainMap` 与 `baseMap` 相同 → 无冲突应用变更；
       - 若 `mainMap` 仅修改了与 `draftMap` **互不相交的属性集合**（例如人类挪动了 `x/y`，AI 修改了 `text`/`fill`）→ 自动属性级无冲突合入；
       - 若同一属性在 `mainMap` 与 `draftMap` 发生不同修改 → 标记为 **`conflict`**，由审阅者在 UI 二选一（`keep_main` / `accept_draft`）。
   - **部分勾选合并 & 单事务合入**：前端提交 `{ acceptedShapeIds, conflictResolutions }`，服务端校验 `Owner/Editor` 权限后：
     - 若目标画板 Room 正在活跃，通过 `roomManager.applyDraftMerge(boardKey, ops)` 在**单次 `ydoc.transact(..., DRAFT_MERGE_ORIGIN)`** 中合入并毫秒级广播全房；
     - 若 Room 未活跃，加载/懒迁移 `Y.Doc` 合入并回写 `board_yjs_docs` + `boards.snapshot`；
     - 同步写入一条 `board_versions` 检查点，填充 `actor_type`（如 `'mcp_agent'`）、`actor_name`（如 API Token 名称或模型名）、`change_summary`（`+N / ~M / -K`）与 `source_draft_id`，并将 Draft 状态置为 `merged`（广播 `0x03 draft_event`）。

3. **画布与文章视觉 Diff UI**：
   - **画布覆层（`CanvasDiffOverlay.tsx`）**：进入 Draft 审阅模式时，底层主画布切换只读，未变化图元降不透明度至 `0.45`；覆层按 Diff 结果绘制：
     - 🟢 新增图元：绿色描边（`#10b981`）+ 右上角 `+` 徽标；
     - 🟡 修改图元：琥珀色描边（`#f59e0b`）+ 原位置虚线残影 + 悬停对比气泡；
     - 🔴 删除图元：红色半透明虚线框（`#ef4444`）保留原位；
     - 左侧浮层列出变更与冲突清单，支持逐条点击定位视口、取消勾选排除某项、以及底部操作栏（`一键合并` / `打回补充意见` / `丢弃`）。
   - **文章 Diff 视图**：在 `BoardArticleSplitPane` 内切换为块级行内红删/绿增 Rich Diff 对比视图。

### 5.2 Phase 3：MCP 排版自检闭环（Verify & Fix）与零 Chromium 无头预览

在 `server/routes/mcp.ts` 保留现有 8 个工具 100% 兼容的基础上，新增 6 个 AI Harness 工具：
`create_draft`、`update_draft`、`list_drafts`、`submit_draft`、`check_board_layout`、`render_board_preview`。

#### 1. `check_board_layout` 静态排版检查引擎（`server/lib/boardLayoutCheck.ts`）
纯 TypeScript 确定性几何引擎（复用 `canvasGeometry.ts` 的 `getShapeBounds` 计算），检查 4 类核心结构问题：

| 问题码 (`code`) | 检测算法 | 返回建议 (`suggestion`) |
| --- | --- | --- |
| `node_overlap` | 枚举同级非 Frame、非 Connector 节点 AABB 交集面积，若 `intersectionArea / min(areaA, areaB) > 0.15` 报错 | 返回两个 `shapeId`、重叠像素面积及推荐最小平移向量 `(dx, dy)` |
| `text_overflow` | 按字号 `fontSize` 与全角/半角字符宽系数（CJK `1.0em` / Latin `0.58em`）估算自动换行后文本包围盒，对比图形内边距后若高或宽超出 `> 10%` 报错 | 返回 `shapeId`、估算所需最小 `(minWidth, minHeight)` |
| `frame_out_of_bounds` | 检查携带 `frameId` 的子元素 AABB 是否超出对应 Frame 的内边距边界（顶栏预留 `44px` 标题区） | 返回 `shapeId`、`frameId` 及推荐扩展后的 Frame 矩形 |
| `dangling_connector` / `extreme_aspect_ratio` | 检查连线 `startBindingId`/`endBindingId` 指向图元是否存在，及图形长宽比是否 `> 8:1` | 返回悬空连线 `shapeId` 或畸形节点 `shapeId` |

#### 2. `render_board_preview` 无头缩略图渲染（零 Chromium、天然免疫 SSRF）
针对生产容器 `oven/bun:1.2.4-slim` 体积与内存约束，**坚决不引入 Playwright/Chromium**，采用 **服务端矢量 SVG 生成 + `@resvg/resvg-js` 光栅化 PNG**：
- **渲染管线**：`BoardShape[]`（支持按 `frameId` 或 `bbox` 裁剪聚焦区域，最大画布输出 `1280 × 800` PNG）→ `server/lib/boardSvgRenderer.ts` 生成标准 SVG（精确绘制 Frame、圆角/直角矩形、椭圆、菱形、便签、多行自动换行文本、正交/曲线/直线箭头连线、以及图片/视频/文章/书签/PDF 卡片结构化占位框）→ `@resvg/resvg-js` 加载仓库内置轻量中英双语子集字体（~1.5MB）光栅化为 PNG（耗时 **~15ms**、内存峰值 **< 25MB**）→ 通过 MCP `image` content block 返回 `base64` PNG。
- **SSRF 与跨租户安全硬防线**：
  1. SVG 渲染器**零网络 I/O**——严禁拉取任何外部 `http(s)://` URL（`image.src`、`bookmark.imageUrl`、`faviconUrl` 均仅绘制矢量卡片占位与标题，绝不发起服务端外网请求，从根源消灭 SSRF）；
  2. 入参强制经过 `resolveBoardAccess()` 校验，仅允许渲染调用方 Token 有权读取的画板或 Draft（满足 **AC-18**）。

#### 3. 官方 `cattenbox-whiteboard` Agent Skill
在仓库新增 `skills/cattenbox-whiteboard/SKILL.md`（并更新 `ApiTokensModal.tsx` 复制一键安装指引），规范外部 Agent（Claude Code / Codex / Cursor / Orca）的标准闭环：
`read_board` → `create_draft` → `update_draft` → `check_board_layout` →（若有问题自动修正）→ `render_board_preview`（多模态视觉审美观感）→ `submit_draft` → 向人类返回可一键打开视觉 Diff 的审阅链接 `/boards/:boardId?draft=:draftId`（满足 **AC-19**）。

---

## 6. 分阶段工程实施拆解（Task DAG 与并行 Worktree 切分方案）

### 6.1 Phase 1 任务依赖图（DAG）

```mermaid
flowchart LR
    T1["P1-T1: Schema 迁移(0017) +\n多协作者 RLS + AuthScope org_role"]
    T2["P1-T2: RBAC 守卫 + 外部邀请/分级分享 API +\nCreem 协作权益卡点"]
    T3["P1-T3: Bun Native WS + Ticket 握手 +\nYjs Room Manager + 席位降级 + 投影回写"]
    T4["P1-T4: 前端 BoardCollaborationStore +\n12种图元 Y.Map + 个人 Undo + App.tsx 解耦"]
    T5["P1-T5: TipTap v3 文章协同 +\n实时评论广播 + Presence/光标/Follow"]
    T6["P1-T6: 分享/协作者弹窗 + 席位横幅 +\n断网/撤权保护弹窗 + i18n/DESIGN.md"]
    T7["P1-T7: 单元/RBAC越权/压测 +\n多 Context Playwright E2E + 安全/PR终审"]

    T1 --> T2
    T1 --> T3
    T2 --> T3
    T1 --> T4
    T3 --> T5
    T4 --> T5
    T2 --> T6
    T5 --> T6
    T5 --> T7
    T6 --> T7
```

**并行 Worktree 推进波次建议**（严格控制文件边界零冲突）：
- **Wave 1（串行基座）**：`P1-T1` 单独先合并至集成分支（锁定 DB Schema、迁移 SQL 与 `AuthScope` 类型契约）。
- **Wave 2（双线并行）**：`P1-T2`（后端 REST 权限/分享/计费）与 `P1-T4`（前端 Yjs Store 纯状态层与本地模式解耦）**零文件重叠，完全并行**！
- **Wave 3（核心汇合）**：`P1-T3`（服务端 WS + Room Manager）与 `P1-T6`（纯 UI 组件/弹窗与 i18n，基于 `P1-T2` 接口契约）并行推进。
- **Wave 4（全链路联调与验收）**：`P1-T5`（前端 WS Provider 接入 Canvas + TipTap v3 + Comments + Presence）→ `P1-T7`（全量测试、多端 E2E 与安全评审）。

### 6.2 Phase 1 子任务包明细（`P1-T1` ～ `P1-T7`）

| 任务包 | 目标与核心交付物 | 精确修改/新增文件范围 | 前置依赖 | 风险点 | 团队分工 |
| --- | --- | --- | --- | --- | --- |
| **`P1-T1`** | **数据层 Schema、RLS 与 `AuthScope` 升级**<br>• 新增 5 张表 + 扩展 4 张旧表字段<br>• 编写 `0017_collab_and_harness.sql`（含 `can_access_board()` 多协作者 RLS）<br>• 封装 `server/db/rls.ts` (`SET LOCAL`)<br>• 补齐 `server/lib/auth.ts` 解析 Clerk `org_role` (v1/v2) 与 `authType` | `server/db/schema.ts`<br>`server/db/rls.ts` (新)<br>`drizzle/0017_collab_and_harness.sql` (新)<br>`server/lib/auth.ts`<br>`server/lib/apiTokens.ts`<br>`tests/authOrgRole.test.ts` (新) | 无 | Neon `-pooler` 事务池下切忌会话级 `SET`；Clerk JWT v1/v2 `org_role` 格式需双测 | **SDE** 主导<br>**安全工程师** 复核 RLS SQL |
| **`P1-T2`** | **中央 RBAC、外部邀请、分级分享与 Creem 协作权益**<br>• `resolveBoardAccess()` 4 级权限矩阵与优先级<br>• `board_members` 邀请/接受/改角色/移除 API + `shared-with-me` 列表<br>• `board_share_links` 增删查重置/解析 API（强登录校验）<br>• 将 RBAC 接入既有 `boards`/`articles`/`boardComments`/`boardVersions`/`boardFiles` 路由<br>• 扩展 `server/billing.ts` 输出协作权益（3 席位/1 Draft/10 版本 vs Premium 无限） | `server/lib/boardAccess.ts` (新)<br>`server/routes/boardCollab.ts` (新)<br>`server/routes/boards.ts`<br>`server/routes/articles.ts`<br>`server/routes/boardComments.ts`<br>`server/routes/boardVersions.ts`<br>`server/routes/boardFiles.ts`<br>`server/billing.ts`<br>`tests/boardAccessRbac.test.ts` (新) | `P1-T1` | 外部协作者查/写目标必须统一使用解析后的 `boardOwnerId`，防止返回 404 或串户写入 | **SDE** 主导<br>**安全工程师** 审查 IDOR/越权 |
| **`P1-T3`** | **Bun 原生 WebSocket、Ticket 握手与 Yjs Room Manager**<br>• `POST /api/boards/:boardId/ws-ticket`（30s 单次消费）<br>• `Bun.serve` 挂载 `websocket` 与 Origin 校验 + 25s Ping/Pong 保活<br>• 更新 `server/app.ts` `API_ONLY_PREFIXES` 与 `server/securityHeaders.ts` CSP `connect-src`<br>• 实现 `CollabRoomManager`、`InMemoryRoomBus`、`0x00`~`0x03` 帧路由、服务端写权限拦截、Free 3 席去重/降级/唤醒、老画板/文章懒迁移、Compaction 与投影回写<br>• 接入评论 REST 成功后调用 `roomManager.broadcastCommentEvent()` | `server/index.ts`<br>`server/app.ts`<br>`server/securityHeaders.ts`<br>`server/collab/roomBus.ts` (新)<br>`server/collab/wsTicket.ts` (新)<br>`server/collab/roomManager.ts` (新)<br>`server/collab/wsServer.ts` (新)<br>`server/collab/yjsHydrate.ts` (新)<br>`shared/articleSchema.ts` (新)<br>`tests/collabRoom.test.ts` (新) | `P1-T1`<br>`P1-T2` | 服务端 `prosemirrorJSONToYDoc` 需与前端自定义 Node Schema 严格一致；断连时务必原子清理席位防泄露 | **SDE** 主导<br>**PR 评审** 重点审并发竞态与内存回收 |
| **`P1-T4`** | **前端 `BoardCollaborationStore` 与 `App.tsx` 解耦**<br>• 安装 `yjs`、`y-protocols`、`lib0`、`y-indexeddb`、`fractional-indexing`<br>• 实现 `BoardCollaborationStore`（12 种 `BoardShape` 映射、`zIndex` 排序、个人 `Y.UndoManager`、Awareness 40ms 节流拖拽 + 落手单事务）<br>• 改造 `pdfExtractor.ts` 图片上传 `board_files` 不入 `Y.Doc`<br>• 替换 `App.tsx` 中 `useBoardHistory` 为 `useBoardCollaboration`，保持无登录模式零回归 | `package.json`<br>`src/features/board/collab/shapeYjsCodec.ts` (新)<br>`src/features/board/collab/BoardCollaborationStore.ts` (新)<br>`src/features/board/collab/useBoardCollaboration.ts` (新)<br>`src/features/board/pdfExtractor.ts`<br>`src/App.tsx`<br>`src/AppContext.ts`<br>`tests/boardCollabStore.test.ts` (新) | `P1-T1` | Frame 连带子元素移动必须在单次 `transact(LOCAL_USER)`；确保 `useBoardImages` 后台替换 URL 使用 `SYSTEM_MIGRATION` origin | **SDE** 主导<br>**PR 评审** 重点审 `App.tsx` 回归面 |
| **`P1-T5`** | **前端 WS Provider、TipTap v3 协同、实时评论与 Presence**<br>• 实现 `BunWebSocketProvider`（Ticket 建连、多路 `0x00`~`0x03` 帧、指数退避重连、IndexedDB 缓冲）<br>• 接入 `@tiptap/extension-collaboration@^3.35.1` + `@tiptap/extension-collaboration-caret@^3.35.1`（`undoRedo: false`、`ToggleBlockNode` 局部折叠态、只读态锁写）<br>• `CommentPinsLayer.tsx` 订阅 `0x03 comment_event` 实时增量更新<br>• Canvas 渲染远端平滑光标、他人选区彩色框、Follow 视口跟随与本地打断 | `src/features/board/collab/BunWebSocketProvider.ts` (新)<br>`src/features/board/components/RemotePresenceLayer.tsx` (新)<br>`src/features/board/components/CanvasBoard.tsx`<br>`src/features/board/components/CommentPinsLayer.tsx`<br>`src/features/articles/components/ArticleEditor.tsx`<br>`src/features/articles/components/ArticleCustomNodeViews.tsx`<br>`src/features/board/components/BoardArticleSplitPane.tsx` | `P1-T3`<br>`P1-T4` | TipTap v3 严禁重复 `setContent`；Follow 模式必须防止与 `onViewportChange` 形成循环广播 | **SDE** 主导<br>**UIDesigner** 联调光标/选区微动效 |
| **`P1-T6`** | **协作者/分级分享 UI、降级横幅、数据保护弹窗与双语主题**<br>• 重构 `ShareBoardModal.tsx` 为双 Tab（「协作者管理」+「链接分享」分级权限/过期/重置）<br>• 新增 `/share/$shareToken` 路由与 Dashboard「与我共享」Tab<br>• 顶栏右岛新增在线头像栈、角色微标、Follow 边框条、断网黄胶囊、Free 3 席只读围观横幅（含「切换编辑」与 Creem 升级引导）<br>• 权限撤销未同步内容保护弹窗（导出 JSON / 另存副本）<br>• 补齐 `src/i18n.ts` 中英双语与深浅主题 WCAG 2.1 AA 校验 | `src/components/ShareBoardModal.tsx`<br>`src/components/Topbar.tsx`<br>`src/components/CollabPresenceBar.tsx` (新)<br>`src/components/CollabStatusBanners.tsx` (新)<br>`src/routeTree.tsx`<br>`src/features/home/components/BoardHome.tsx`<br>`src/i18n.ts` | `P1-T2`<br>`P1-T5` | 只读围观模式下须隐藏写入工具栏但保留缩放、抓手、复制、导出、评论能力；严格遵循 `DESIGN.md` | **UIDesigner** + **SDE** 共建 |
| **`P1-T7`** | **全量自动化验收、越权安全审计与多端并发 E2E**<br>• 搭建本地测试 WS 协同 Playwright 配置（`playwright.collab.config.ts`，可注入 Mock Auth，无外部 Clerk/Neon 依赖）<br>• 编写 3 BrowserContext 并发同编、文章同编、评论秒推、个人 Undo、断网 60s 合并、4 人席位降级恢复 E2E<br>• 执行 RBAC 越权帧攻击测试与 500 节点压测<br>• 全量 `bun test` + `bun run build` + 原有 `bun run test:e2e` 零回归校验 | `playwright.collab.config.ts` (新)<br>`e2e/collabMultiplayer.e2e.ts` (新)<br>`e2e/collabRbacSeats.e2e.ts` (新)<br>`tests/collabSecurityStress.test.ts` (新) | `P1-T5`<br>`P1-T6` | 控制 Playwright 多 Context 时序断言使用条件等待，杜绝 `waitForTimeout` 抖动 | **测试** 主导<br>**安全工程师** + **PR 评审** 终审 |

### 6.3 Phase 2 & Phase 3 任务包概览

| 阶段 | 任务包 | 核心交付物与范围 | 前置依赖 |
| --- | --- | --- | --- |
| **Phase 2** | **`P2-T1`** | **Draft 引擎、路由策略与三方合并后端**：`server/lib/draftPolicy.ts`、`server/lib/draftMerge.ts`、`server/routes/boardDrafts.ts`（CRUD、冲突检测、单事务 Yjs Merge、Creem Free 1 Draft 限额） | Phase 1 完成 |
| **Phase 2** | **`P2-T2`** | **站内 AI 接入 Draft 分流 & `board_versions` 溯源升级**：改造 `generate-content`/`ai-cluster`/`ai-synthesize-article` 多人默认走 Draft + 单人直写偏好开关；升级 `boardVersions.ts` 记录 `actorType`/`actorName`/`changeSummary` | `P2-T1` |
| **Phase 2** | **`P2-T3`** | **画布视觉 Diff 覆层、文章行内 Diff 与版本抽屉升级**：`CanvasDiffOverlay.tsx`（🟢/🟡/🔴高亮 + 冲突二选一 + 部分勾选合并）、`DraftReviewDrawer.tsx`、`VersionHistoryDrawer.tsx` 溯源徽章与 Diff 对比 | `P2-T1`、`P2-T2` |
| **Phase 2** | **`P2-T4`** | **Phase 2 自动化测试与 `AC-12`～`AC-16` 验收**：三方合并单测、并发合并 E2E 与版本回滚回归测试 | `P2-T3` |
| **Phase 3** | **`P3-T1`** | **MCP Draft 工具集 & `check_board_layout` 静态排版检查**：扩展 `server/routes/mcp.ts` 新增 5 个工具与 `server/lib/boardLayoutCheck.ts`（重叠/文本溢出/Frame 越界/断头连线） | Phase 2 完成 |
| **Phase 3** | **`P3-T2`** | **`render_board_preview` 无头渲染引擎（SVG + `@resvg/resvg-js`）**：`server/lib/boardSvgRenderer.ts`、内置字体打包、SSRF 零网络 I/O 隔离测试 | `P3-T1` |
| **Phase 3** | **`P3-T3`** | **官方 `cattenbox-whiteboard` Agent Skill、文档与端到端验收**：`skills/cattenbox-whiteboard/SKILL.md`、`ApiTokensModal.tsx` 接入指引、`README.md`/`CLAUDE.md` 更新与 `AC-17`～`AC-20` 验收 | `P3-T1`、`P3-T2` |

---

## 7. 测试策略与 `AC-01` ～ `AC-20` 自动化验收映射矩阵

### 7.1 四层质量与安全验证体系

1. **单元测试与契约测试（`bun test`，毫秒级执行）**：覆盖 12 种 `BoardShape` ↔ `Y.Map` 双向编解码、`fractional-indexing` 排序与 `enforceFrameStackingOrder`、个人 `UndoManager` 隔离、RBAC 优先级矩阵、WS Ticket 原子消费与过期、Free 3 席去重/溢出/唤醒、三方合并冲突判定、`check_board_layout` 4 类几何规则、`boardSvgRenderer` 输出校验。
2. **安全与越权专项测试（`tests/collabSecurityStress.test.ts`）**：
   - `Viewer`/`Commenter`/降级只读连接直接发送伪造 `0x00` Yjs Update 二进制帧 → 必须被服务端拒绝且 `Y.Doc` 状态零变更；
   - 外部成员尝试跨组织访问未受邀画板或使用已吊销/过期分享链接 → 明确返回 `403`/`404`；
   - 伪造 Awareness `userId`/`role` 字段 → 服务端强行覆盖为 Ticket 认证身份；
   - 向 `render_board_preview` 注入内网 IP（`http://169.254.169.254/...`）图片/书签 URL → 断言零出网请求、安全渲染占位符。
3. **Yjs 并发与性能压测**：模拟 500 图元画板 + 10 并发编辑者以 25 ops/s 持续写入 60 秒，验证 P95 广播延迟 `< 150ms`、Compaction 后 `board_yjs_updates` 行数回落至 `< 50`、单房 RSS 内存增量 `< 30MB`。
4. **多 BrowserContext Playwright E2E（`playwright.collab.config.ts`）**：启动本地带内存存储与可注入测试鉴权的 Bun WS 协同服务 + Vite 前端，在单个用例中同时拉起 3～5 个独立 `browser.newContext()`（模拟独立用户与单用户多标签），完整覆盖真实 Konva Canvas 交互、TipTap v3 协同输入、`context.setOffline(true)` 60s 断网合并、与现有 `bun run test:e2e` 无登录套件并行守护零回归。

### 7.2 `AC-01` ～ `AC-20` 全量验收追溯矩阵

| AC 编号 | 所属阶段 | 验收核心点 | 自动化验证层级 | 目标测试文件 / 验证方式 | 通过判定标准 |
| --- | :---: | --- | --- | --- | --- |
| **AC-01** | P1 | 3 人画布并发拖拽/改字/连线/移 Frame，延迟 <150ms、无撕裂、无 409 | 多 Context E2E + 压测 | `e2e/collabMultiplayer.e2e.ts`<br>`tests/collabSecurityStress.test.ts` | 3 端最终图元坐标与连线路径 100% 一致，P95 同步延迟 <150ms，零 `409` 请求 |
| **AC-02** | P1 | 2 人分屏文章同时编辑不同/相邻段落，光标与文字实时无覆盖 | 多 Context E2E | `e2e/collabMultiplayer.e2e.ts` | 双方交替键入 50+ 字符与表格/折叠块，最终文本无丢失、对方彩色光标可见 |
| **AC-03** | P1 | 图钉评论创建/回复/表情/Resolve 1s 内实时推送 | 多 Context E2E + 单测 | `e2e/collabMultiplayer.e2e.ts`<br>`tests/collabRoom.test.ts` | A 发起评论/Resolve 后 B 端无刷新 <1000ms 内 DOM 渲染新图钉状态 |
| **AC-04** | P1 | 个人作用域 `Cmd/Ctrl+Z` 仅撤销本人操作 | 单测 + 多 Context E2E | `tests/boardCollabStore.test.ts`<br>`e2e/collabMultiplayer.e2e.ts` | A、B 交替增改后 A 按撤销，仅 A 最后一步回退，B 改动纹丝不动 |
| **AC-05** | P1 | 顶栏头像/角色、彩色光标、他人选区框、Follow 视口跟随与打断 | 多 Context E2E | `e2e/collabMultiplayer.e2e.ts` | 头像角色徽章正确；选区框显示对方姓名；点击跟随同步视口，滚轮立即退出 |
| **AC-06** | P1 | 断网 60s 继续编辑画布与文章，联网后自动无损合并 | 多 Context E2E | `e2e/collabMultiplayer.e2e.ts` | `setOffline(true)` 期间双方并行修改，恢复联网后双方改动全部保留合并 |
| **AC-07** | P1 | 存量老画板零损懒迁移；无登录本地编辑器与只读公开页零回归 | 集成测试 + 既有 E2E | `tests/collabRoom.test.ts`<br>`bun run test:e2e`（全部存量 E2E） | 含 12 种图元的老快照无损迁移；`editor.e2e.ts`/`connectors.e2e.ts`/`boardImages.e2e.ts` 全绿 |
| **AC-08** | P1 | `Viewer`/`Commenter` 构造 HTTP 或 WS `0x00` 二进制帧被服务端拒写 | 安全单测 + WS 协议测试 | `tests/boardAccessRbac.test.ts`<br>`tests/collabSecurityStress.test.ts` | HTTP 返回 `403`，WS 返回 `forbidden_write` 且服务端 `Y.Doc` 状态零变化 |
| **AC-09** | P1 | 外部邮箱邀请、可编辑/评论链接强登录、重置/降权实时生效 | 多 Context E2E + 单测 | `e2e/collabRbacSeats.e2e.ts`<br>`tests/boardAccessRbac.test.ts` | 非组织成员受邀可入板；未登录点编辑链接跳登录；Owner 降权 1s 内对端切只读 |
| **AC-10** | P1 | Free 3 编辑席去重 + 第 4 人平滑降级只读 + 无限 Viewer + 空位一键恢复 | 多 Context E2E + 单测 | `e2e/collabRbacSeats.e2e.ts`<br>`tests/collabRoom.test.ts` | 同人 2 标签仅占 1 席；第 4 人只读围观不丢数据；第 5 位 Viewer 正常看；释放后一键切回编辑 |
| **AC-11** | P1 | Creem Premium 解锁无限并发、完整 RBAC/外邀、无限 Draft、全量历史 | 单测 + E2E | `tests/billing.test.ts`<br>`e2e/collabRbacSeats.e2e.ts` | Premium 属主画板 4 人并发均可编辑，所有高阶分享/Draft/历史入口无锁 |
| **AC-12** | P2 | 外部 MCP 改已有板 & 多人在线站内 AI 默认进 Draft，主画板纹丝不动 | 集成测试 + E2E | `tests/draftPolicy.test.ts`<br>`e2e/aiHarnessDraft.e2e.ts` | 触发写操作后 `boards.snapshot` 与主 `Y.Doc` 字节不变，顶栏出现待审阅 Draft |
| **AC-13** | P2 | 单人独享开启直写偏好时站内 AI 直写附一键撤回；MCP 仍默认进 Draft | 单测 + E2E | `tests/draftPolicy.test.ts`<br>`e2e/aiHarnessDraft.e2e.ts` | 单人直写立即生效且点撤回恢复原态；未开启直写的 MCP Token 仍进 Draft |
| **AC-14** | P2 | 画布 🟢新增 / 🟡修改 / 🔴删除 Diff 覆层 + 文章行内 Diff + 打回/丢弃 | E2E + 组件测试 | `e2e/aiHarnessDraft.e2e.ts` | 三色视觉 Diff 准确渲染，变更清单点击定位视口，打回/丢弃状态机流转正确 |
| **AC-15** | P2 | 三方合并：无关区域自动单事务合并广播；同元素冲突提示人工二选一 | 单测 + 多 Context E2E | `tests/draftMerge.test.ts`<br>`e2e/aiHarnessDraft.e2e.ts` | 非冲突变更单事务合入全房秒见；同 `shapeId` 同字段冲突正确弹窗二选一 |
| **AC-16** | P2 | Draft 合并写入带 Agent 名称与变更统计的 `board_versions`，支持一键回滚 | 集成测试 + E2E | `tests/boardVersions.test.ts`<br>`e2e/aiHarnessDraft.e2e.ts` | 版本抽屉展示 `mcp_agent`/`ai_builtin` 徽章与 `+N/~M/-K`，恢复后全房同步回滚 |
| **AC-17** | P3 | `check_board_layout` 准确检出重叠、文本溢出、Frame 越界与孤立连线 | 单元测试 | `tests/boardLayoutCheck.test.ts` | 4 类构造用例 100% 返回精确 `shapeId`、`code` 与修复建议，零误报 |
| **AC-18** | P3 | `render_board_preview` 返回清晰 PNG 缩略图，无 SSRF 与跨租户泄露 | 单元 + 安全测试 | `tests/boardPreviewRender.test.ts` | 输出合法 PNG 魔数且非空白；注入内网 URL 断言零出网；跨租户调用返回错误 |
| **AC-19** | P3 | 官方 Skill 端到端闭环（读板→Draft→建图→自检修复→预览→提交→人类 Merge） | MCP 集成测试 + 手动实测 | `tests/mcpHarnessFlow.test.ts` | 外部 Agent 跑通全链路并返回可点击审阅链接，人类点击 Merge 成功落板 |
| **AC-20** | P1–P3 | 全部新增协作与 Diff UI 支持深/浅主题、中/英双语与 WCAG 2.1 AA 键盘可访问 | 组件测试 + E2E 巡检 | `e2e/collabA11yThemeI18n.e2e.ts` | 深浅双主题无硬编码低对比色、中英文零缺失键、弹窗焦点陷阱与 Esc/Tab 正常 |
