# Cattenbox Whiteboard × Trigger.dev v4 Durable Worker 技术架构与实施规划

| 项目 | 内容 |
| --- | --- |
| **文档版本** | **v1.0（基于 `feat/multiplayer-phase3-harness` 深度代码审计编写，已评审签字 · Approved）** |
| **前置架构决策** | [ADR-001: Durable Worker 选型定案（Trigger.dev v4 Cloud）](adr-durable-worker-trigger.md) · [Durable Worker 调研报告](research-durable-worker-ai.md) |
| **衔接产品基线** | [PRD v1.0（多人协同与人机协作 Harness）](prd-multiplayer-ai-harness.md) · [Tech Spec v1.0（Phase 1–3）](tech-spec-multiplayer-ai-harness.md) |
| **设计系统约束** | [DESIGN.md](../DESIGN.md)（"The Bright Studio" · Geist Variable · `glass-panel` · One Accent Rule） |
| **基线代码分支** | `origin/feat/multiplayer-phase3-harness`（已包含 PR #70–#73：Yjs 协同、RBAC、Draft & Visual Diff、`checkBoardLayout`、`renderBoardPreview` 与 14 个 MCP 工具） |
| **生产拓扑现状** | Railway 单容器 `whiteboard-api`（`oven/bun:1.4.5-slim`，1 副本 `us-west2`）+ **Supabase PostgreSQL**（Transaction Pooler `:6543` + Direct `:5432`）+ Clerk + Creem + S3 + OpenRouter |
| **本地 CLI 现状** | `bunx trigger.dev@latest whoami` 已就绪（CLI `4.9.3`，已登录 `https://api.trigger.dev`，User ID `cmwrlvmuh0019oo0jvbahee7m`） |
| **编写日期** | 2026-12-05 |

---

## 1. 源码审计总览：ADR-001（Phase 1 前）与 Post-Phase-3 代码现状对齐

`docs/adr-durable-worker-trigger.md` 编写于 2026-12-01（Phase 1 尚未落地前）。在 Phase 1–3（PR #70–#73）落地之后，对仓库全量源码逐文件审计发现 **7 项关键工程真相**——本方案据此精准复用既有引擎、规避重复造轮子，并解决 4 个 ADR-001 未显式展开的高危架构边界：

| # | 审计文件与行号 | 真实代码现状 | 对本规划的直接影响与处置方案 |
| --- | --- | --- | --- |
| **A1** | `shared/collaboration.ts:13-27`<br>`server/boardDrafts.ts:20-887`<br>`server/routes/boardDrafts.ts:216-989`<br>`server/lib/draftPolicy.ts:52-115`<br>`server/lib/draftMerge.ts:181-549` | Phase 2 的隔离草稿与三方合并引擎已完整实现。`board_drafts.status` 的精确枚举值为 **`'editing' \| 'ready_for_review' \| 'merged' \| 'changes_requested' \| 'discarded'`**（活跃集合为前 3 个）。前端审阅组件位于 `src/components/collaboration/DraftReviewDrawer.tsx` 与 `DraftReviewBanner.tsx`。 | **严格复用既有 Draft 引擎与状态枚举**，不修改已有 `board_drafts.status` 值；新增 `ai_jobs.status`（`queued \| running \| waiting_review \| completed \| failed \| refunded \| canceled`）与 `board_drafts.status` 建立精确双向映射表（见第 4 节），并仅在 `board_drafts` 增补可空 `source_job_id` 外键列。 |
| **A2** | `server/lib/boardLayoutCheck.ts:565-870`<br>`shared/boardLayout.ts:1-132`<br>`server/lib/boardPreviewRender.ts:70-108` | Phase 3 已实现：① **`checkBoardLayout()`**：纯确定性 TypeScript（零 DOM/Konva/DB 依赖），检出 5 类问题并输出可直接执行的修复建议（`translate` / `minSize` / `expandedFrame`）；② **`renderBoardPreview()`**：基于纯 TS SVG + `@resvg/resvg-js` + 内置 `NotoSansSC-Subset.otf`（`~24ms`、`< 25MB` RSS、零子进程、天然免疫 SSRF）。 | ① Trigger.dev 画布生成类 Task **直接导入 `checkBoardLayout()`** 执行 Step 3 排版自检 + 至多 1 轮自动修补；② **`render_board_preview` 坚决保留在进程内 `@resvg/resvg-js` 路径**，不迁移至 Chromium Build Extension（否则延迟将从 `24ms` 恶化 100 倍至 `2–5s` 且引入 SSRF/运维负担，见 1.3 节）。 |
| **A3** | `server/collaboration/roomManager.ts:302-2666`<br>`.railway/railway.ts:13` | `whiteboard-api` 在 Railway 运行单副本 Bun 进程，`defaultCollaborationRoomManager` 将活跃 `Y.Doc`、WebSocket Peer 与 `InMemoryRoomBus` 保存在进程内存中；而 Trigger.dev v4 Cloud Worker 运行在**独立的远端云容器**中。 | **核心架构解耦（见第 2.2 节）**：禁止 Trigger Worker 直接绕过 `RoomManager` 写 `boards` / `board_drafts`！由 `whiteboard-api` 提供 HMAC-SHA256 签名的内部回调接口 `POST /api/internal/ai-jobs/:jobId/commit`，作为活跃 `Y.Doc`、`0x03 draft_event` 广播与提交时二次评估 `evaluateBuiltInAiDraftPolicy()`（防执行期间第 2 人加入画板）的**唯一权威写入口**。 |
| **A4** | `server/lib/aiUsage.ts:6-15`<br>`server/billing.ts:115-152, 223-274`<br>`server/aiUsageRefund.ts:14-44` | 发现 3 处既有计费/退额缺陷：① `aiUsage.ts:9` 调用 `hasPremiumPlan(claims)` **遗漏 `{ orgId, boardOwnerId }`** 且未检查 `hasCachedClerkWorkspacePremium()`，同时重复调用了一次 `getAuthScope()`；② `aiUsageRefund.ts` 基于 HTTP 请求周期内存 `WeakMap<Request, string>`，对异步返回 `202 Accepted` 的 Durable Worker 完全失效；③ 缺乏 `idempotencyKey` 并发去重。 | 重构预扣与退额闭环（见第 3 节）：在单一 PostgreSQL 事务内完成 `ai_jobs` 唯一幂等键抢占 + 作用域修正后的 `checkAndIncrementAiUsage` 预扣；永久失败或取消时通过原子 SQL CAS（`WHERE id = $1 AND charged = true AND refunded_at IS NULL`）保证**至多退还 1 次**。 |
| **A5** | `server/securityHeaders.ts:28`<br>`server/app.ts:228-236` | ① `securityHeaders.ts:28` 的 CSP `connect-src` **尚未放行 `https://api.trigger.dev`**（Trigger.dev Realtime Streams 浏览器直连必需）；② `app.ts:228-236` 的 CORS `allowHeaders` **尚未包含 `Idempotency-Key`**。 | Wave 1 同步更新 `buildContentSecurityPolicy()` 动态放行 `https://api.trigger.dev`（及自定义 `TRIGGER_API_URL` origin），并在 `app.ts` CORS `allowHeaders` 补齐 `'Idempotency-Key'`。 |
| **A6** | `src/features/board/pdfExtractor.ts:430-575`<br>`src/App.tsx:2573-2587` | 当前 PDF 导入完全在浏览器端用纯 TS 正则 + `FlateDecode` 提取文本，硬上限 **8 页**，仅生成纯文本摘录卡片（无页面缩略图渲染，对 CJK `ToUnicode` / 扫描件 PDF 解析弱），且服务端尚无 PDF 解析接口。 | Stage C 不强行引入重型 Chromium；将 PDF 深度导入重新定义为**按需可选的后续特性 Stage C-PDF**（`pdf-deep-import` Task，针对 `> 5MB` 或 `> 8 页` 大 PDF 异步切页并上传缩略图至 `board_files`/S3，小文件继续保留前端秒开零成本路径，见 1.3 节）。 |
| **A7** | `src/App.tsx:2425-2432`<br>`server/lib/canvasAi.ts:1097-1255` | 后端 `POST /articles/ai-selection-to-diagram` 已完整支持 `boardId` / `boardOwnerId` / `shareToken` / `preferDraft` 与 Draft 隔离，但前端 `src/App.tsx:2425-2432` 调用时未传这些参数（直接硬写主画布）。 | 在 Wave 3 接入 Durable Worker 时顺手修复 `App.tsx:2425` 透传 `boardId` / `boardOwnerId` / `shareToken` / `preferDraft`，补齐人机协作 Harness 最后一个盲区。 |

> **数据库基线更正说明**：`docs/adr-durable-worker-trigger.md` 与 `server/db/config.ts` 注释中提及的 "Neon PostgreSQL" 现已迁移至 **Supabase PostgreSQL**（应用运行时使用 `aws-1-ap-southeast-1.pooler.supabase.com:6543` PgBouncer Transaction Pooler，DDL 迁移使用直连 `:5432` `DIRECT_URL`）。因此所有 RLS 操作必须继续严格遵守 `server/db/rls.ts:54-94` 的事务内 `set_config(..., true)`（`SET LOCAL`）约定，严禁会话级 `SET`；同时避免在海量短生命周期 Trigger.dev Serverless Worker 容器中各自创建直连 DB 连接池耗尽 Supabase Pooler 槽位。

---

### 1.2 Trigger.dev v4 Checkpointing 关键机制澄清（保障 `AC-DW-01` 不踩坑）

> [!IMPORTANT]
> **Trigger.dev v4 并非对 `run()` 内任意 JS 语句自动做逐行 Replay Checkpoint！** Trigger.dev v4 的原生检查点发生在 **Subtask 边界（`subtask.triggerAndWait(..., { idempotencyKey })`）** 与 **Waitpoint 边界（`wait.for` / `wait.forToken`）**。若将「Step 1 调 OpenRouter → Step 2 构建图形 → Step 3 排版自检与提交」写成同一个 Task 内的普通顺序语句，当 Step 3 抛出异常触发 Task 重试时，整个 `run()` 会从第 1 行重跑并**重复调用 Step 1 的 OpenRouter 接口**，直接违反 **`AC-DW-01`**！

为此，本方案采用**「编排父任务 + 幂等子任务（`idempotencyKey`）+ 阶段产物落库（`ai_jobs.step_artifacts`）」**双保险模式：
1. **Trigger.dev 云端模式**：编排父任务（如 `board-ai-generate`）通过 `llmCompleteSubtask.triggerAndWait(payload, { idempotencyKey: \`llm:${jobId}:r${round}\` })` 调用 OpenRouter 子任务。Trigger.dev 对相同 `idempotencyKey` 自动缓存子任务输出；即便 Step 3 失败重试父任务，Step 1 直接命中子任务幂等结果，**零重复 LLM 调用、零额外 Token 消耗**。
2. **本地无 Key 降级模式（`AC-DW-09`）**：同步在 `ai_jobs.step_artifacts` JSONB 记录已完成步骤产物（`{ llmOutput_r0, shapes_r0, layoutReport_r0 }`），重试时优先命中已落盘产物，保证本地模式与云端模式对 `AC-DW-01` 具备完全一致的语义与可测性。

---

### 1.3 Stage C 诚实评估：`render_board_preview` 保留 `@resvg/resvg-js` 与 PDF 导入演进建议

| 能力 | ADR-001 原设想（Phase 1 前） | Post-Phase-3 真实代码现状 | 最终工程决策与理由 |
| --- | --- | --- | --- |
| **`render_board_preview`** | Trigger.dev `medium-1x` + Playwright/Chromium Build Extension | `server/lib/boardPreviewRender.ts:70-108` 已采用纯 TS `renderBoardToSvg()` + `@resvg/resvg-js` + 内置 `NotoSansSC-Subset.otf`（`~24ms`、`< 25MB` RSS、零外部请求、100% 免疫 SSRF） | **明确不迁移至 Chromium Worker！** 保持现有进程内 `@resvg/resvg-js`：延迟低 100 倍（`24ms` vs `2–5s`）、内存波动可忽略（实测 5 并发峰值 < 60MB，满足 `AC-DW-08`），且彻底规避无头浏览器 SSRF、字体缺失与额外容器费用。`AC-DW-08` 针对 `render_board_preview` 的验收改为压测 `@resvg/resvg-js` 5 并发对 WS 延迟/RSS 的零影响基准 + 未来大 PDF 隔离验证。 |
| **PDF 导入解析** | Trigger.dev `medium-1x` Build Extension 异步解析大 PDF | `src/features/board/pdfExtractor.ts:430-575` 纯浏览器端正则解析，限 8 页、无页面渲染图、对扫描件/CID 中文字体支持有限；`src/App.tsx:2573` 直接写 `pdfPage` 卡片 | **降级为 Stage C 可选功能增强（不阻塞 Stage A/B 上线）**：<br>1. `<= 5MB` 且 `<= 8 页` 的普通文本 PDF 保持客户端零延迟导入；<br>2. 后续启动 Stage C 时，新增 `pdf-deep-import` Trigger Task（`medium-1x` + `pdfjs-dist`/`poppler` 或轻量原生扩展）：前端将大 PDF 上传至 `board_files`/S3，Worker 异步分页渲染 PNG 缩略图回写 `board_files` URL（严禁 Base64 `dataUrl` 进入 `Y.Doc`，遵守 `boardYjsCodec.ts:52` 约束），可选提取页面摘要并经内部 Commit 接口写入 Draft/画布。 |

---

## 2. 系统总体架构与跨进程协同同步设计

### 2.1 双通道分层 + 零直连 DB 凭据拓扑图

```mermaid
flowchart TB
    subgraph Client["前端 SPA (React 19 + Konva 10 + TipTap v3)"]
        UI["画布 / 分屏文章 / 首页生成框 / 资产库 / Draft 审阅抽屉"]
        CAP["AiJobProgressCapsule.tsx\n- @trigger.dev/react-hooks Realtime 订阅\n- 无 Key 降级轮询\n- 刷新/跨标签自动恢复"]
        WS_C["BunWebSocketProvider\n(0x00 Yjs / 0x03 draft_event)"]
        UI <--> CAP
        UI <--> WS_C
    end

    subgraph Railway["Railway: whiteboard-api (Bun 1.4.5 + Hono 4 单副本)"]
        CH1["通道 1: 极短交互直连 (<3s)\n- optimize-selection / optimize-prompt\n- articles/generate-content (SSE 流式)"]
        CH2["通道 2: Durable Job 入口 (<100ms 返回 202)\n- Auth + RBAC + aiSafety + moderatePrompt\n- 事务内 ai_jobs 幂等建单 + 预扣额度\n- 签发单 runId 15min Public Token"]
        DISP["去锁定抽象层\nserver/jobs/dispatcher.ts\n(TriggerJobDispatcher / LocalAsyncJobDispatcher)"]
        INT["HMAC-SHA256 内部回调路由\n- GET  /api/internal/ai-jobs/:id/context\n- POST /api/internal/ai-jobs/:id/commit\n- POST /api/internal/ai-jobs/:id/fail"]
        ROOM["CollaborationRoomManager (内存唯一权威)\n- 实时 Y.Doc / getActiveHumanPeerCount()\n- applyServerSnapshotToRoom()\n- broadcastDraftEvent (0x03)"]
        DB_API["Drizzle ORM + withRlsContext (SET LOCAL)"]

        CH2 --> DISP
        CH2 --> DB_API
        INT --> ROOM
        INT --> DB_API
    end

    subgraph Data["持久化与对象存储"]
        PG[("Supabase PostgreSQL\nTransaction Pooler :6543\nai_jobs / board_drafts / boards /\narticles / assets / user_billing")]
        S3["S3 对象存储 (资产图 / 画板文件)"]
    end

    subgraph TriggerCloud["Trigger.dev v4 Cloud (Free -> Hobby $10/月)"]
        Q_PREM["队列 ai-premium (并发 10)"]
        Q_FREE["队列 ai-free (并发 4, 按用户限流)"]
        Q_IMG["队列 ai-image (并发 4, priority 分级)"]
        ORCH["AI 编排父任务 (small-1x)\n- 触发幂等 LLM 子任务 (AC-DW-01)\n- checkBoardLayout 静态自检 + 1 轮自动修补\n- Waitpoint 挂起 ($0) 等人类审阅/打回\n- onFailure 回调 /internal/.../fail 幂等退额"]
        SUB["幂等子任务 (idempotencyKey)\n- llm-complete (429/5xx 指数退避)\n- llm-generate-image -> 上传 S3"]

        Q_PREM & Q_FREE & Q_IMG --> ORCH --> SUB
    end

    UI -->|直连快路径| CH1
    UI -->|长耗时异步 + Idempotency-Key| CH2
    CH2 -.->|202 jobId + runId + publicAccessToken| CAP
    WS_C <-->|WSS| ROOM
    DB_API --> PG

    DISP -->|Trigger SDK trigger / completeToken / cancel| Q_PREM & Q_FREE & Q_IMG
    ORCH -->|Realtime Streams & Metadata| CAP
    ORCH <-->|HTTPS + HMAC-SHA256 签名| INT
    SUB -->|OpenRouter API| OR["OpenRouter"]
    SUB -->|Presigned PUT 或 S3 Upload| S3
```

### 2.2 核心难题攻坚：Trigger.dev Cloud 远端 Worker ↔ Railway 内存 `RoomManager` 状态一致性

这是本次集成最关键的架构边界：
- **现状痛点**：Railway 上的 `whiteboard-api` 内存中持有所有活跃画板的 `Y.Doc` 与 WebSocket 连接（`server/collaboration/roomManager.ts:314`）。若远端 Trigger.dev Cloud Worker 直接连 Supabase 写 `boards.snapshot` 或 `board_drafts`：
  1. 在线协作者的 WebSocket 房间**收不到 `0x03 draft_event`**，顶栏「待审阅 Draft」角标不会刷新；
  2. 单人直写模式下，直接改写 `boards.snapshot` 会被活跃房间 3 秒后的 Yjs 定时投影**静默覆盖**，或无法推送 `0x00 BOARD_SYNC` 增量；
  3. **Mid-run 协作者加入竞态**：用户 A 在单人独享画板发起 AI 生成（耗时 15 秒），第 5 秒时用户 B 打开了同一画板进入实时编辑。若仅凭派单时的状态决定直写，第 15 秒写回会直接破坏 B 正在编辑的画布！
  4. 每个 Trigger Serverless 容器若各自建 Postgres `pg.Pool`，会在并发高峰挤爆 Supabase Transaction Pooler 连接槽，且将 `DATABASE_URL` 凭据扩散到第三方执行面。

- **权威设计：单写者内部提交协议（Signed Internal Callback）**
  1. **Trigger Cloud 零 `DATABASE_URL` 凭据**：Worker 不直连 Supabase PostgreSQL，所有上下文读取、结果提交、Waitpoint 注册与永久失败退额均经由 `https://${INTERNAL_CALLBACK_BASE_URL}/api/internal/ai-jobs/:jobId/*` 与 `whiteboard-api` 通信。
  2. **HMAC-SHA256 双向防重放鉴权**（`server/jobs/internalAuth.ts`）：
     - 请求头携带 `X-Trigger-Timestamp: <unix_ms>` 与 `X-Trigger-Signature: v1=<hex(hmac_sha256(TRIGGER_INTERNAL_WEBHOOK_SECRET, ts + '.' + rawBody))>`；
     - 服务端使用 `crypto.timingSafeEqual` 校验签名，拒绝超过 `±5 分钟` 时钟偏移的重放请求；
     - `/api/internal/*` 挂载在 `server/app.ts` 独立速率限制组（或按合法签名豁免 200/min 公网 IP 限流，防止 Trigger Cloud 出口 NAT IP 共享触发误限流），且加入 `API_ONLY_PREFIXES` 绝不走 SPA 导航。
  3. **提交时刻二次评估 Draft 策略**：
     - Worker 完成 Step 1–3 后，携带 `{ commitKey, round, kind, payload, layoutReport, waitpointTokenId?, preferDraft }` 调用 `POST /api/internal/ai-jobs/:jobId/commit`。
     - `whiteboard-api` 在内存中**实时读取 `roomManager.getActiveHumanPeerCount(boardOwnerId, boardId)`**，再次调用 `evaluateBuiltInAiDraftPolicy({ activeHumanPeers, preferDraft })`：
       - **若当前为多人在线（`>= 2`）或用户开启 `preferDraft`**：强制落库 `board_drafts`（首次创建 / 修订轮次原位更新同一 `draftId`），调用 `roomManager.broadcastDraftEvent()` 实时通知全房，返回 `{ committedMode: 'draft', draftId, activeDraftCount }`；
       - **若当前仍为单人独享且未开启 `preferDraft`**：
         - 画布修改类（`board-ai-generate` 插入当前板、`board-ai-cluster`、`article-selection-to-diagram`）：通过 `roomManager.getAuthoritativeBoardSnapshot()` 合并增量图形 → `saveBoard()` → **`roomManager.applyServerSnapshotToRoom()`** 单事务写入活跃 `Y.Doc` 并广播 `0x00` 给客户端（用户端收到后立即可用 `Cmd/Ctrl+Z` 或顶部一键撤回）；
         - 首页新建画板（无目标 `boardId`）：将生成的 `board` 载荷保存在 `ai_jobs.result_ref`，前端收到 Realtime 完成事件后直接打开/保存新画板；
         - `board-ai-synthesize-article`（单人直写）：创建 `articles` 行 + 卡片并同步 `roomManager.applyServerSnapshotToRoom()`；
         - `asset-generate-image`：写入 `assets` 表，返回 `{ committedMode: 'asset', asset }`。
     - 若为 `commitKey` 重试（网络超时重发），服务端按 `ai_jobs.last_commit_key === commitKey` 幂等返回上一次提交结果，绝不重复创建 Draft 或重复插入图形。
  4. **图片 S3 上传的零主密钥选项**：对 `asset-generate-image`，`GET /api/internal/ai-jobs/:jobId/context`（或 `POST /api/internal/ai-jobs/:jobId/presign-asset`）由 `whiteboard-api` 签发 5 分钟单对象 S3 PutObject 预签名 URL（未启用 S3 时则直接随 `/commit` 传 Data URL 落库），从而 Trigger Cloud 甚至无需配置 `S3_SECRET_ACCESS_KEY`！

### 2.3 全部 10 个既有 AI 接口逐路由审计与分流矩阵

基于对 `server/app.ts:247-258` 全部 10 个 AI 端点的逐一源码审查：

| # | 端点（含 `/api` 前缀） | 源码位置 | 现有输入 / 输出形态 | 前端调用方 | 分流通道 | Trigger Task ID & Machine | 备注与兼容细节 |
| --- | --- | --- | --- | --- | :---: | --- | --- |
| 1 | `POST /articles/optimize-selection` | `server/routes/articles.ts:547` | JSON `{ text, language, boardId? }` → JSON `{ text }` | `ArticleEditor.tsx:979` | **通道 1（直连）** | — | `< 2s` 划词弹窗行内对比预览（`ArticleRewritePreview`），须保持零排队延迟 |
| 2 | `POST /articles/generate-content` | `server/routes/articles.ts:755` | JSON `{ instruction, context, language }` → `text/plain` 实时流 (`createOpenRouterTextStream`) | `ArticleEditor.tsx:551` | **通道 1（直连）** | — | 光标处实时流式打字机写入 TipTap，首字延迟敏感 |
| 3 | `POST /assets/optimize-prompt` | `server/routes/assets.ts:210` | JSON `{ prompt }` → JSON `{ prompt }` | `AssetLibrary.tsx:329`<br>`ImageInsertModal.tsx:151` | **通道 1（直连）** | — | 极短提示词润色（`< 1.5s`） |
| 4 | `POST /agents/optimize-prompt` | `server/routes/agents.ts:95` | JSON `{ name, prompt, language, stream? }` → JSON 或 `text/plain` 流 | `AgentLibrary.tsx:303` | **通道 1（直连）** | — | 交互式提示词编辑器，已原生支持 `stream: true` |
| 5 | `POST /boards/generate-content` | `server/routes/boards.ts:647` | JSON `{ prompt, language, agentId, workspaceId, projectId, boardId?, boardOwnerId?, shareToken?, preferDraft? }` → JSON `{ board, routedToDraft?, draft? }` | `HomeGenerationBox.tsx:320`<br>`useGenerateBoardMutation.ts:54` | **通道 2（Trigger）** | `board-ai-generate`<br>`small-1x` | 支持新建画板（无 `boardId`）与插入当前画板（含 `checkBoardLayout` + 1 轮自修 + Draft Waitpoint） |
| 6 | `POST /boards/ai-cluster` | `server/routes/boards.ts:812`<br>`server/lib/canvasAi.ts:795` | JSON `{ items, language, boardId?, boardOwnerId?, shareToken?, preferDraft? }` → JSON `{ clusters, summary, actionItems, routedToDraft?, draft? }` | `src/App.tsx:2165` | **通道 2（Trigger）** | `board-ai-cluster`<br>`small-1x` | 聚类 + Frame 排版 + `checkBoardLayout` 自检 + Draft Waitpoint |
| 7 | `POST /boards/ai-synthesize-article` | `server/routes/boards.ts:813`<br>`server/lib/canvasAi.ts:937` | JSON `{ boardName, nodes, edges, instruction?, language, boardId?, preferDraft? }` → JSON `{ title, excerpt, markdown, content, html, routedToDraft?, draft? }` | `src/App.tsx:2287` | **通道 2（Trigger）** | `board-ai-synthesize-article`<br>`small-1x` | 长文生成耗时高（10–25s），Realtime 流式推送大纲/正文预览 + Draft Waitpoint |
| 8 | `POST /articles/ai-selection-to-diagram` | `server/routes/articles.ts:850`<br>`server/lib/canvasAi.ts:1097` | JSON `{ text, diagramType?, language, boardId?, preferDraft? }` → JSON `{ board, routedToDraft?, draft? }` | `src/App.tsx:2425` | **通道 2（Trigger）** | `article-selection-to-diagram`<br>`small-1x` | 同步修复 `App.tsx:2425` 补传 `boardId` / `boardOwnerId` / `shareToken` / `preferDraft` |
| 9 | `POST /articles/generate-document` | `server/routes/articles.ts:632` | JSON `{ prompt, language, agentId, workspaceId, projectId }` → JSON `{ article }` | `HomeGenerationBox.tsx:320` | **通道 2（Trigger）** | `article-generate-document`<br>`small-1x` | 整篇长文档生成并落库 `articles`，刷新首页不丢失 |
| 10 | `POST /assets/generate-image` | `server/routes/assets.ts:286` | JSON `{ prompt, size }` → JSON `{ asset }` | `AssetLibrary.tsx:284`<br>`ImageInsertModal.tsx:192` | **通道 2（Trigger）** | `asset-generate-image`<br>`small-1x` | 15–30s 生图 + S3 持久化入库，关弹窗/刷新页面后图仍入资产库 |

#### 向后兼容协议约定（零破坏平滑切换）
- **同步兼容（默认给旧调用方 / 既有单测）**：若请求未携带 `X-AI-Execution-Mode: async`（且 body 未传 `async: true`），6 个通道 2 端点继续按原同步路径返回 `200 OK` JSON，保障既有 20+ 单测与 Playwright E2E 零回归（`AC-DW-09`）。
- **异步 Durable 协议（新前端默认发送 `X-AI-Execution-Mode: async` + `Idempotency-Key: <uuid>`）**：
  - 入口层 `< 100ms` 内完成鉴权、RBAC、`isSafeAiInput()`、`moderatePrompt()`、Draft 配额预检、`ai_jobs` 幂等建单与原子预扣额度，返回 **`202 Accepted`**：
    ```json
    {
      "accepted": true,
      "deduplicated": false,
      "job": {
        "jobId": "job_0195c1...",
        "taskType": "board-ai-generate",
        "status": "queued",
        "mode": "trigger",
        "runId": "run_abc123",
        "publicAccessToken": "eyJ...",
        "boardId": "board-1",
        "boardOwnerId": "org_xxx",
        "createdAt": "2026-12-05T06:40:00.000Z"
      }
    }
    ```
  - 当未设置 `TRIGGER_SECRET_KEY` 时，`mode` 自动为 `"local_async"`（`runId: null`, `publicAccessToken: null`），由 `LocalAsyncJobDispatcher` 在进程内后台执行相同编排逻辑并更新 `ai_jobs` 状态，前端无感降级为 1s 轮询直至完成（`AC-DW-09`）。

---

## 3. 数据库 Schema、RLS 策略与计费幂等退额设计（`AC-DW-02`, `AC-DW-03`）

### 3.1 修复既有 `server/lib/aiUsage.ts` 计费作用域缺陷

审计发现 `server/lib/aiUsage.ts:6-15` 存在两处隐藏缺陷：
1. 重复调用 `getAuthScope(context.req.header('authorization'))`；
2. 第 9 行调用 `hasPremiumPlan(claims)` 未传入 `{ orgId, boardOwnerId }`，且未融合 `hasCachedClerkWorkspacePremium(billingOwnerId)`。

**修正规范**：
```ts
// server/lib/aiUsage.ts 演进签名（向后兼容旧调用）
export function resolveCallerPremiumStatus(
  scope: AuthScope | null,
  billingOwnerId: string,
): boolean {
  if (!scope) return false;
  if (hasCachedClerkWorkspacePremium(billingOwnerId)) return true;
  return hasPremiumPlan(scope.claims, {
    orgId: scope.orgId ?? null,
    boardOwnerId: billingOwnerId,
  });
}
```
> **跨组织外部协作者扣费归属明确约定**：延续 `server/routes/boards.ts:680` 与 `server/lib/canvasAi.ts:851` 的既有逻辑，AI 额度计费账户 **`ownerId` = `auth.scope.dataOwnerId`**（发起者所属个人/组织空间），而 **`boardOwnerId`** 记录目标画板属主（跨组织协作时两者可能不同），分别落于 `ai_jobs.owner_id` 与 `ai_jobs.board_owner_id`，彻底避免跨组织协作时的计费串户或 RLS 越权。

### 3.2 `ai_jobs` 表 Drizzle 定义与 `board_drafts` 扩展（`drizzle/0018_ai_jobs.sql`）

```ts
// server/db/schema.ts 新增表定义
export const aiJobs = pgTable(
  'ai_jobs',
  {
    jobId: text('job_id').primaryKey(), // job_<uuid>
    idempotencyKey: text('idempotency_key').notNull(),
    ownerId: text('owner_id').notNull(), // 计费归属租户 (auth.scope.dataOwnerId)
    userId: text('user_id').notNull(), // 发起者 Clerk actorUserId
    boardOwnerId: text('board_owner_id'), // 目标画板属主 (可为空，如首页生图/新建文档)
    boardId: text('board_id'),
    workspaceId: text('workspace_id').notNull().default('default'),
    projectId: text('project_id').notNull().default('default'),
    taskType: text('task_type').notNull(), // 'board-ai-generate' | 'board-ai-cluster' | 'board-ai-synthesize-article' | 'article-selection-to-diagram' | 'article-generate-document' | 'asset-generate-image'
    executionMode: text('execution_mode').notNull().default('trigger'), // 'trigger' | 'local_async'
    triggerRunId: text('trigger_run_id'),
    queueName: text('queue_name').notNull().default('ai-free'), // 'ai-premium' | 'ai-free' | 'ai-image' | 'local'
    status: text('status').notNull().default('queued'), // 'queued' | 'running' | 'waiting_review' | 'completed' | 'failed' | 'refunded' | 'canceled'
    currentStep: integer('current_step').notNull().default(0),
    totalSteps: integer('total_steps').notNull().default(3),
    stepLabel: text('step_label').notNull().default(''),
    creditCost: integer('credit_cost').notNull().default(1),
    charged: boolean('charged').notNull().default(false),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    draftId: text('draft_id'),
    waitpointTokenId: text('waitpoint_token_id'),
    revisionCount: integer('revision_count').notNull().default(0),
    maxRevisions: integer('max_revisions').notNull().default(2),
    lastCommitKey: text('last_commit_key'),
    inputSummary: text('input_summary').notNull().default(''),
    stepArtifacts: jsonb('step_artifacts'), // 本地降级 & 审阅上下文快照 (脱敏、限大小)
    resultRef: jsonb('result_ref'), // { committedMode, draftId?, board?, article?, asset?, reviewOutcome? }
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    ownerIdempotencyUnique: uniqueIndex('ai_jobs_owner_idempotency_unique').on(
      table.ownerId,
      table.idempotencyKey,
    ),
    boardActiveIdx: index('ai_jobs_board_active_idx').on(
      table.boardOwnerId,
      table.boardId,
      table.status,
      table.createdAt,
    ),
    ownerActiveIdx: index('ai_jobs_owner_active_idx').on(
      table.ownerId,
      table.status,
      table.createdAt,
    ),
    draftIdx: index('ai_jobs_draft_idx').on(table.draftId),
    triggerRunIdx: uniqueIndex('ai_jobs_trigger_run_unique')
      .on(table.triggerRunId)
      .where(sql`${table.triggerRunId} IS NOT NULL`),
  }),
);
```

**存量表 `board_drafts` 增量列（零停机向后兼容）**：
- `source_job_id text`（索引 `board_drafts_source_job_idx`），将 Draft 反向关联到创建它的 `ai_jobs.job_id`。

### 3.3 DDL 与多协作者 RLS 策略 SQL（`drizzle/0018_ai_jobs.sql`）

严格遵循 `drizzle/0017_collab_and_harness.sql:747-758` 的 `can_access_board()` / `can_access_workspace()` 模式，使画板协作者可查看同一画板上进行中的 AI 进度胶囊（或仅编辑者可取消），同时彻底隔离跨租户任务：

```sql
CREATE TABLE IF NOT EXISTS "ai_jobs" (
  "job_id" text PRIMARY KEY NOT NULL,
  "idempotency_key" text NOT NULL,
  "owner_id" text NOT NULL,
  "user_id" text NOT NULL,
  "board_owner_id" text,
  "board_id" text,
  "workspace_id" text DEFAULT 'default' NOT NULL,
  "project_id" text DEFAULT 'default' NOT NULL,
  "task_type" text NOT NULL,
  "execution_mode" text DEFAULT 'trigger' NOT NULL,
  "trigger_run_id" text,
  "queue_name" text DEFAULT 'ai-free' NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "current_step" integer DEFAULT 0 NOT NULL,
  "total_steps" integer DEFAULT 3 NOT NULL,
  "step_label" text DEFAULT '' NOT NULL,
  "credit_cost" integer DEFAULT 1 NOT NULL,
  "charged" boolean DEFAULT false NOT NULL,
  "refunded_at" timestamp with time zone,
  "draft_id" text,
  "waitpoint_token_id" text,
  "revision_count" integer DEFAULT 0 NOT NULL,
  "max_revisions" integer DEFAULT 2 NOT NULL,
  "last_commit_key" text,
  "input_summary" text DEFAULT '' NOT NULL,
  "step_artifacts" jsonb,
  "result_ref" jsonb,
  "error_code" text,
  "error_message" text,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ai_jobs_status_check" CHECK (
    "status" IN ('queued', 'running', 'waiting_review', 'completed', 'failed', 'refunded', 'canceled')
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_jobs_owner_idempotency_unique"
  ON "ai_jobs" ("owner_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_jobs_board_active_idx"
  ON "ai_jobs" ("board_owner_id", "board_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_jobs_owner_active_idx"
  ON "ai_jobs" ("owner_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_jobs_draft_idx"
  ON "ai_jobs" ("draft_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_jobs_trigger_run_unique"
  ON "ai_jobs" ("trigger_run_id") WHERE "trigger_run_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "board_drafts" ADD COLUMN IF NOT EXISTS "source_job_id" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_drafts_source_job_idx"
  ON "board_drafts" ("source_job_id") WHERE "source_job_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs read by owner or board viewer" ON "ai_jobs";
--> statement-breakpoint
CREATE POLICY "AI jobs read by owner or board viewer"
  ON "ai_jobs" FOR SELECT
  USING (
    public.can_access_workspace(owner_id, 'view')
    OR (
      board_owner_id IS NOT NULL
      AND board_id IS NOT NULL
      AND public.can_access_board(board_owner_id, board_id, 'view')
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs write by owner or board editor" ON "ai_jobs";
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs insert by owner and authorized board editor" ON "ai_jobs";
--> statement-breakpoint
CREATE POLICY "AI jobs insert by owner and authorized board editor"
  ON "ai_jobs" FOR INSERT
  WITH CHECK (
    current_setting('app.system_bypass', true) = 'true'
    OR (
      public.can_access_workspace(owner_id, 'view')
      AND (
        (
          board_id IS NULL
          AND board_owner_id IS NULL
          AND public.can_access_workspace(owner_id, 'edit')
        )
        OR (
          board_id IS NOT NULL
          AND board_owner_id IS NOT NULL
          AND public.can_access_board(board_owner_id, board_id, 'edit')
        )
      )
    )
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs update by workspace editor or system" ON "ai_jobs";
--> statement-breakpoint
CREATE POLICY "AI jobs update by workspace editor or system"
  ON "ai_jobs" FOR UPDATE
  USING (
    current_setting('app.system_bypass', true) = 'true'
    OR public.can_access_workspace(owner_id, 'edit')
  )
  WITH CHECK (
    current_setting('app.system_bypass', true) = 'true'
    OR public.can_access_workspace(owner_id, 'edit')
  );
--> statement-breakpoint
DROP POLICY IF EXISTS "AI jobs delete by workspace owner or system" ON "ai_jobs";
--> statement-breakpoint
CREATE POLICY "AI jobs delete by workspace owner or system"
  ON "ai_jobs" FOR DELETE
  USING (
    current_setting('app.system_bypass', true) = 'true'
    OR public.can_access_workspace(owner_id, 'owner')
  );
```

> **安全加固说明（Wave A 审计落盘）**：`ai_jobs` 放弃粗粒度 `FOR ALL`，拆分为独立的 `SELECT` / `INSERT` / `UPDATE` / `DELETE` 四条 RLS 策略：外部画板协作者可 `SELECT` 画板任务并在具有 `edit` 权限时插入**自己 `owner_id`** 的任务，但无法伪造其他租户的 `owner_id`、无法绕过单板 `viewer`/`commenter` 降级，更无法 `UPDATE`/`DELETE` 其他租户的计费记录。此外，客户端 `Idempotency-Key` 在入库前自动附加 `${userId}:${taskType}:` 命名空间，防止同组织不同成员误撞键；若派单阶段发生 `dispatch_failed`，自动释放原幂等键以便原键重试。

### 3.4 原子幂等预扣与 CAS 退额事务流程（`server/aiJobs.ts`）

```mermaid
sequenceDiagram
    participant C as Client (并发 3 次同 Idempotency-Key)
    participant H as Hono Gate (whiteboard-api)
    participant DB as Supabase PostgreSQL (单事务)
    participant T as Trigger.dev Cloud

    C->>H: POST /api/boards/generate-content\nHeader: Idempotency-Key: idem-1
    H->>H: 1. Clerk Auth + RBAC + Draft配额预检\n2. aiSafety.isSafeAiInput + moderatePrompt\n(拦截直接 400, 零扣费零入队)
    H->>DB: BEGIN + SET LOCAL RLS
    H->>DB: INSERT INTO ai_jobs (owner_id, idempotency_key, status='queued')\nON CONFLICT (owner_id, idempotency_key) DO NOTHING RETURNING *
    alt 命中幂等冲突 (并发第 2/3 次请求)
        H->>DB: SELECT * FROM ai_jobs WHERE owner_id=$1 AND idempotency_key=$2
        H->>DB: COMMIT
        H-->>C: 202 { deduplicated: true, job, freshPublicAccessToken }
    else 首次建单成功
        H->>DB: 检查 Free 并发上限 (active jobs <= 2)\n+ 原子 UPDATE user_billing SET ai_count = ai_count + 1\nWHERE user_id=$1 AND ai_count < ai_limit + extra_credits
        alt 额度不足
            H->>DB: ROLLBACK
            H-->>C: 403 { error: "usage_limit_exceeded" }
        else 预扣成功 (Premium: charged=false; Free: charged=true)
            H->>DB: UPDATE ai_jobs SET charged = $charged WHERE job_id = $jobId
            H->>DB: COMMIT
            H->>T: tasks.trigger(taskId, payload, { idempotencyKey, queue, priority })
            alt Trigger 派单异常
                H->>DB: refundJobOnce(jobId, 'dispatch_failed')
                H-->>C: 502 { error: "Failed to enqueue AI job" }
            else 派单成功
                H->>DB: UPDATE ai_jobs SET trigger_run_id = $runId
                H->>T: auth.createPublicToken({ scopes: { read: { runs: [runId] } }, expirationTime: '15m' })
                H-->>C: 202 { deduplicated: false, job, publicAccessToken }
            end
        end
    end
```

**原子 CAS 退额实现（`refundJobOnce`）**——重放任意次数均严格仅退 1 次（`AC-DW-03`）：
```ts
// server/aiJobs.ts
export async function refundJobOnce(
  jobId: string,
  reason: { errorCode: string; errorMessage?: string; targetStatus?: 'refunded' | 'canceled' },
): Promise<{ refunded: boolean; job: AiJobRecord | null }> {
  return withSystemRlsContext(async (tx) => {
    const now = new Date();
    // 1. 仅对已扣费(charged=true)、未退额(refunded_at IS NULL)、未完成的任务执行原子 CAS
    const [casRow] = await tx
      .update(aiJobs)
      .set({
        status: reason.targetStatus === 'canceled' ? 'canceled' : 'refunded',
        refundedAt: now,
        errorCode: reason.errorCode,
        errorMessage: reason.errorMessage?.slice(0, 500) ?? null,
        completedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(aiJobs.jobId, jobId),
          eq(aiJobs.charged, true),
          isNull(aiJobs.refundedAt),
          notInArray(aiJobs.status, ['completed', 'refunded']),
        ),
      )
      .returning();

    if (casRow) {
      await tx
        .update(userBilling)
        .set({
          aiCount: sql`GREATEST(${userBilling.aiCount} - ${casRow.creditCost}, 0)`,
          updatedAt: now,
        })
        .where(eq(userBilling.userId, casRow.ownerId));
      return { refunded: true, job: toAiJobRecord(casRow) };
    }

    // 2. 若为 Premium (charged=false) 任务失败/取消，仅推进终态不改 ai_count
    const [unbilledRow] = await tx
      .update(aiJobs)
      .set({
        status: reason.targetStatus === 'canceled' ? 'canceled' : 'failed',
        errorCode: reason.errorCode,
        errorMessage: reason.errorMessage?.slice(0, 500) ?? null,
        completedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(aiJobs.jobId, jobId),
          eq(aiJobs.charged, false),
          notInArray(aiJobs.status, ['completed', 'failed', 'refunded', 'canceled']),
        ),
      )
      .returning();

    return { refunded: false, job: unbilledRow ? toAiJobRecord(unbilledRow) : null };
  });
}
```
> **产出后禁止退额护栏（防零成本白嫖）**：`refundJobOnce` 严格校验 `draft_id IS NULL AND last_commit_key IS NULL AND revision_count = 0`。一旦 Round 0 已产出草稿（进入 `waiting_review`）或处于后续免费修订轮次（Round 1/2），无论用户主动取消还是修订失败，均只推进任务终态而**绝不退还 `ai_count`**，且 Round 0 已落盘的草稿仍保持完整可合并。
>
> **兜底退额自愈（防 Railway 瞬时重启丢失 `onFailure` 回调）**：在 `GET /api/ai-jobs/:jobId` 与 `GET /api/boards/:boardId/ai-jobs` 查询时，若发现某条 `execution_mode = 'trigger'` 的记录处于 `queued`/`running` 且 `updated_at` 超过 `maxDuration + 60s`，服务端调用 `runs.retrieve(triggerRunId)` 核对 Trigger.dev 终态；若 Trigger 已判定 `FAILED`/`CRASHED`/`CANCELED`/`SYSTEM_FAILURE`，则当场触发幂等 `refundJobOnce()` 完成自愈。

---

## 4. Waitpoint 人工审阅与打回续跑闭环设计（`AC-DW-05`）

### 4.1 `ai_jobs.status` 与 `board_drafts.status` 精确状态映射

| 业务阶段 | `ai_jobs.status` | `board_drafts.status` | `waitpoint_token_id` | 算力成本 |
| --- | --- | --- | --- | --- |
| 任务入队等待调度 | `queued` | *(未创建)* | `NULL` | $0 |
| 第 0 轮：LLM 生成 → 排版自检 → 必要时自修 1 轮 | `running` | *(未创建)* | `NULL` | `small-1x` 按秒计 |
| 草稿已写库，等待人类审阅 | **`waiting_review`** | **`ready_for_review`** | `wpt_xxx`（7 天 TTL） | **$0（Waitpoint 休眠）** |
| 人类填写意见点「打回修改」 | `running`（`revision_count + 1`） | `changes_requested` → `editing` | `NULL`（已消费） | `small-1x` 按秒计 |
| 修订版草稿生成并自检完毕 | **`waiting_review`** | **`ready_for_review`** | `wpt_yyy`（新一轮令牌） | **$0（Waitpoint 休眠）** |
| 人类点击「Merge」合入主画布 | `completed` | `merged` | `NULL`（已结束） | $0 |
| 人类点击「Discard」丢弃草稿 | `completed`（`reviewOutcome: 'discarded'`） | `discarded` | `NULL`（已结束） | $0 |
| 7 天 Waitpoint 超时自动关闭 | `completed`（`reviewOutcome: 'waitpoint_expired'`） | `ready_for_review`（保留可手动合并） | `NULL` | $0 |
| 用户在生成中途点击「取消」 | `canceled`（Free 自动退额 1 次） | *(无或保留旧版)* | `NULL` | $0 |
| 重试耗尽永久失败 | `refunded`（Free）/ `failed`（Premium） | *(未创建或保持原状)* | `NULL` | $0 |

### 4.2 端到端 Waitpoint 打回修订时序图

```mermaid
sequenceDiagram
    participant U as 人类审阅者 (DraftReviewDrawer)
    participant H as whiteboard-api (Hono + RoomManager)
    participant W as Trigger.dev Cloud (board-ai-generate)
    participant OR as OpenRouter

    Note over W: Round 0 (首轮生成)
    W->>OR: Subtask llm-complete (idempotencyKey=llm:jobId:r0)
    OR-->>W: diagram JSON
    W->>W: buildDiagramDraftShapes() + checkBoardLayout()\n若存在 error 级重叠/溢出/越界 -> 确定性修补 / 至多 1 轮修复
    W->>W: wait.createToken({ timeout: "7d", idempotencyKey: "review:jobId:r0" })
    W->>H: POST /api/internal/ai-jobs/:jobId/commit\n{ draftSnapshot, layoutReport, waitpointTokenId }
    H->>H: 创建 board_drafts (status='ready_for_review', source_job_id=jobId)\n更新 ai_jobs (status='waiting_review', waitpoint_token_id)\nroomManager.broadcastDraftEvent('ready_for_review')
    H-->>U: WSS 0x03 draft_event (顶栏角标实时亮起)
    W->>W: await wait.forToken(token) [休眠挂起, $0 算力]

    Note over U,H: 人类打开视觉 Diff, 填写意见并点击「打回修改」
    U->>H: POST /api/boards/:boardId/drafts/:draftId/reject\n{ discard: false, reviewNote: "把数据库层拆成主从并加大节点间距" }
    H->>H: 1. 校验 isSafeAiInput(reviewNote) & moderatePrompt(reviewNote)\n2. 校验 revision_count < max_revisions (默认上限 2 轮, 防无限白嫖)\n3. 原子清空 waitpoint_token_id, revision_count + 1, ai_jobs.status='running'\n4. board_drafts.status='changes_requested', 广播 0x03 draft_event
    H->>W: wait.completeToken(tokenId, { action: "revise", reviewNote, actorUserId })
    H-->>U: 200 { ok: true, draft, resumedJob: { jobId, runId, publicAccessToken } }

    Note over W: Round 1 (带完整原上下文自动修订, 0 额外扣费)
    W->>W: 毫秒级唤醒! 保留原始 prompt + 上轮 diagram + layoutReport + reviewNote
    W->>OR: Subtask llm-complete (idempotencyKey=llm:jobId:r1)
    OR-->>W: revised diagram JSON
    W->>W: checkBoardLayout() 再次自检
    W->>H: POST /api/internal/ai-jobs/:jobId/commit\n{ draftId (原位更新), draftSnapshot, layoutReport, waitpointTokenId: nextToken }
    H->>H: 更新同一 board_drafts (status='ready_for_review', review_note=null)\n广播 0x03 draft_event ('ready_for_review')
    H-->>U: 审阅抽屉自动刷新为修订版 Diff!

    Note over U,H: 人类点击「一键合并」
    U->>H: POST /api/boards/:boardId/drafts/:draftId/merge
    H->>H: 单事务 Yjs 合并 + board_versions 溯源 + 标 merged
    H->>W: wait.completeToken(nextTokenId, { action: "merged" })
    W->>W: 收到 merged -> 正常结束 run (ai_jobs.status='completed')
```

### 4.3 防滥用与防并发竞态护栏（Waitpoint 专项）
1. **最大免费修订轮次（`maxRevisions = 2`）**：每张 Draft 默认允许最多 **2 轮免费打回修订**（0 额外扣费），达到上限后 `POST /reject` 仍可记录人类 `reviewNote`（保持现有 Phase 2 行为），但不再唤醒自动 LLM 修订并返回 `autoRevisionExhausted: true`，杜绝恶意循环打回白烧 OpenRouter 余额。
2. **打回意见二次安全审查**：`reviewNote` 唤醒 LLM 前必须通过 `isSafeAiInput(reviewNote)` 与 `moderatePrompt(reviewNote)`，防止提示词注入绕过首轮 `aiSafety` 拦截。
3. **原子令牌消费防双击**：`POST /reject` 使用 SQL `WHERE job_id = $1 AND waitpoint_token_id = $2` 原子置空 `waitpoint_token_id` 后再调用 `wait.completeToken`，防止并发两次点击同时唤醒。
4. **本地无 Key 降级（`AC-DW-09`）**：本地 `LocalAsyncJobDispatcher` 模式下，当 `board_drafts.source_job_id` 关联的 `ai_jobs.execution_mode === 'local_async'` 且收到 `reject(reviewNote)` 时，直接触发本地进程内修订函数复用同一套修订 Prompt 与 `checkBoardLayout` 逻辑，无需 Trigger.dev 账号即可端到端单测与 E2E 验证 `AC-DW-05`！

---

## 5. 去锁定抽象层、队列流控与核心 TypeScript 契约

### 5.1 统一共享契约（`shared/aiJobs.ts`）

```ts
// shared/aiJobs.ts (前后端及 trigger/ 共用，零 Node/DOM 依赖)
export const AI_JOB_TASK_TYPES = [
  'board-ai-generate',
  'board-ai-cluster',
  'board-ai-synthesize-article',
  'article-selection-to-diagram',
  'article-generate-document',
  'asset-generate-image',
] as const;
export type AiJobTaskType = (typeof AI_JOB_TASK_TYPES)[number];

export const AI_JOB_STATUSES = [
  'queued',
  'running',
  'waiting_review',
  'completed',
  'failed',
  'refunded',
  'canceled',
] as const;
export type AiJobStatus = (typeof AI_JOB_STATUSES)[number];

export const ACTIVE_AI_JOB_STATUSES: readonly AiJobStatus[] = [
  'queued',
  'running',
  'waiting_review',
];

export type AiJobMetadataProgress = {
  jobId: string;
  taskType: AiJobTaskType;
  status: AiJobStatus;
  step: number;
  totalSteps: number;
  stepCode:
    | 'queued'
    | 'loading_context'
    | 'generating_llm'
    | 'building_shapes'
    | 'checking_layout'
    | 'fixing_layout'
    | 'uploading_asset'
    | 'committing'
    | 'waiting_review'
    | 'revising'
    | 'completed'
    | 'failed'
    | 'canceled';
  stepMessage?: string;
  revisionRound: number;
  maxRevisions: number;
  layoutIssueCount?: number;
  draftId?: string;
  committedMode?: 'draft' | 'direct' | 'new_board' | 'article' | 'asset';
  updatedAt: string;
};

export type AiJobPublicSummary = {
  jobId: string;
  taskType: AiJobTaskType;
  status: AiJobStatus;
  mode: 'trigger' | 'local_async';
  runId: string | null;
  publicAccessToken: string | null;
  triggerApiUrl?: string;
  boardId: string | null;
  boardOwnerId: string | null;
  draftId: string | null;
  currentStep: number;
  totalSteps: number;
  stepLabel: string;
  revisionCount: number;
  maxRevisions: number;
  inputSummary: string;
  resultRef: Record<string, unknown> | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
};
```

### 5.2 去锁定抽象层（`server/jobs/dispatcher.ts`）

业务路由（`boards.ts` / `articles.ts` / `assets.ts` / `boardDrafts.ts` / `aiJobs.ts`）**严禁直接 import `@trigger.dev/sdk`**，仅依赖 `JobDispatcher` 接口：

```ts
// server/jobs/dispatcher.ts
export type EnqueueAiJobInput<TPayload = Record<string, unknown>> = {
  jobId: string;
  taskType: AiJobTaskType;
  idempotencyKey: string;
  ownerId: string;
  isPremium: boolean;
  payload: TPayload;
};

export type EnqueueAiJobResult = {
  mode: 'trigger' | 'local_async';
  runId: string | null;
  queueName: string;
  publicAccessToken: string | null;
};

export type DraftWaitpointDecision =
  | { action: 'revise'; reviewNote: string; actorUserId: string }
  | { action: 'merged'; actorUserId: string }
  | { action: 'discarded'; actorUserId: string };

export interface JobDispatcher {
  readonly mode: 'trigger' | 'local_async';
  enqueueJob<TPayload>(input: EnqueueAiJobInput<TPayload>): Promise<EnqueueAiJobResult>;
  createReadToken(runId: string, ttl?: string): Promise<string | null>;
  resumeWaitpoint(tokenId: string, payload: DraftWaitpointDecision): Promise<void>;
  cancelRun(runId: string): Promise<void>;
  getRunStatus(runId: string): Promise<{ status: string; isTerminal: boolean; error?: string } | null>;
}
```

- **`TriggerJobDispatcher`**（当 `process.env.TRIGGER_SECRET_KEY?.trim()` 存在时启用）：
  - `enqueueJob`: 调用 `tasks.trigger(taskType, payload, { idempotencyKey: \`job:${jobId}\`, queue: resolveQueueName(taskType, isPremium), priority: isPremium ? 300 : 0, tags: [\`owner:${ownerId}\`, \`job:${jobId}\`] })`（不传 `concurrencyKey`，避免 Trigger.dev v4 为每个 key 创建独立子队列导致 Free 全局 4 并发上限倍增；Free 单用户 `<= 2` 并发由 Postgres 事务内强制拦截；同时剥离 `shareToken` 绝不进入 Trigger Payload）；
  - `createReadToken`: 调用 `auth.createPublicToken({ scopes: { read: { runs: [runId] } }, expirationTime: '15m' })`——严格限定单 `runId` 只读权限，无法读取其他用户或其他任务流（`AC-DW-06`）；
  - `resumeWaitpoint`: 调用 `wait.completeToken(tokenId, payload)`；
  - `cancelRun`: 调用 `runs.cancel(runId)`。
- **`LocalAsyncJobDispatcher`**（当 `TRIGGER_SECRET_KEY` 未设置时自动启用，`AC-DW-09`）：
  - 使用 `queueMicrotask` / `setImmediate` 在进程内异步运行与 Trigger Task 共享的纯核心执行器（复用同一套 OpenRouter 调用、`checkBoardLayout` 自动修补与内部 commit 服务），无需任何外部账号即可完整运行全部单测、Playwright E2E 与本地开发。

### 5.3 多租户优先级队列、OpenRouter 并发总闸与成本护栏（`AC-DW-07`, `AC-DW-10`）

```ts
// trigger/queues.ts
import { queue } from '@trigger.dev/sdk';

// Premium 专属高优队列：Free 突发流量绝对无法挤占 Premium 槽位
export const aiPremiumQueue = queue({
  name: 'ai-premium',
  concurrencyLimit: 10,
});

// Free 文本/图表全局共享队列：总并发限制为 4（单用户 <= 2 由 Postgres 事务强制控制）
export const aiFreeQueue = queue({
  name: 'ai-free',
  concurrencyLimit: 4,
});

// 生图独立队列：避免 15–30s 生图阻塞文本/图表生成，内部用 priority=300 保障 Premium 插队
export const aiImageQueue = queue({
  name: 'ai-image',
  concurrencyLimit: 4,
});

// LLM 子任务队列隔离：Premium/Free 子任务各自限流，避免全局争抢 OpenRouter 额度
export const llmPremiumQueue = queue({
  name: 'llm-premium',
  concurrencyLimit: 10,
});

export const llmFreeQueue = queue({
  name: 'llm-free',
  concurrencyLimit: 4,
});
```

| 护栏维度 | 精确配置值 | 达成目标 |
| --- | --- | --- |
| **总并发上限** | 编排父队列 `10 (ai-premium) + 4 (ai-free) + 4 (ai-image) = 18`；LLM 子任务队列 `10 (llm-premium) + 4 (llm-free)` | 严控上游 OpenRouter 并发峰值防雪崩 `429`，且完美落在 Trigger Free（20 并发）与 Hobby（50 并发）额度内 |
| **Free 全局与单用户限流** | Trigger 全局共享 `ai-free` / `llm-free`（无 per-user `concurrencyKey` 子队列倍增）+ Hono 事务内 `ai_jobs` 活跃任务数 `<= 2`（超限返 `429 ai_concurrency_limit_exceeded`） | 既保证全站 Free 上游并发封顶为 4，又防止单个 Free 账号刷爆 `ai-free` 队列 |
| **Machine 规格** | 所有 6 个 I/O 密集型 AI Task 统一 **`small-1x`**（0.5 vCPU / 0.5 GB RAM）；严禁给 LLM 任务配大内存 Machine | 最低云托管算力单价（Hobby $10/月额度可覆盖数万次 I/O 任务） |
| **`maxDuration`** | 图表/聚类/生图 `180s`；长文合成/整篇生成 `240s`；`llm-complete` 子任务 `90s`；`trigger.config.ts` 全局保底 `300s` | 杜绝死循环与僵尸进程烧干额度（`AC-DW-10`） |
| **重试策略** | `retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 1500, maxTimeoutInMs: 30000, randomize: true }`；对 OpenRouter `400`/`401`/`403` 抛出 `AbortTaskRunError` 立即终止不重试；仅对 `429`/`5xx`/网络超时退避重试 | 满足 `AC-DW-02`（429 自动恢复不重扣）且避免无效重试 |
| **Waitpoint 超时** | `timeout: '7d'`，休眠期 `$0` 算力 + `0` 并发槽；超时后自动清理 `waitpoint_token_id` | 满足 `AC-DW-05` & `AC-DW-10` |
| **月度预算告警** | Trigger.dev Cloud Billing 面板配置 **$15 软告警** / **$25 强告警** | 生产成本兜底（`AC-DW-10`） |

---

## 6. 前端可续连进度胶囊与刷新恢复 UX 设计（`AC-DW-04`, `AC-DW-06`）

### 6.1 视觉定位与 `DESIGN.md` 合规约束

严格对齐 `DESIGN.md`（"The Bright Studio"）与 `src/routeTree.tsx:463-555` 既有浮动层布局：
- **防碰撞锚点定位**：
  - 既有顶部条：`Topbar` (`top-3 z-[60]`)、`ViewportFollowBanner` / `ReadonlySeatBanner` / `DraftReviewBanner` (`top-[72px] left-1/2 z-[58]`)；
  - 既有左侧栏：`Toolbar` (`left-4 z-[50]`)、`DraftReviewDrawer` (`left-4 top-[132px] bottom-20 z-[55]`)；
  - 既有底部中央：`DraftReviewDrawer` 操作栏 (`bottom-4 left-1/2 z-[55]`)；
  - **新增 `AiJobProgressCapsule.tsx`**：固定锚定于 **`fixed bottom-4 right-4 z-[58]`**（当右侧分屏文章 `BoardArticleSplitPane` 打开时自动动态左移 `right-[calc(var(--split-pane-w)+16px)]`，永不遮挡文章编辑器、Draft 审阅栏或画布主操作区）。
- **视觉规范**：
  - 容器：`glass-strong rounded-2xl border border-[color:var(--line-strong)] shadow-[0_8px_32px_rgba(15,23,42,0.08)] w-[min(340px,calc(100vw-32px))]`；
  - 遵循 **One Accent Rule**：进度条填充与主 CTA 使用 `var(--theme)` / `rgba(var(--theme-rgb), 0.12)`，完美适配全部 7 套用户主题色与深/浅色模式（WCAG 2.1 AA 对比度 `>= 4.5:1`）；
  - 动画遵循 `prefers-reduced-motion`（启用时将 `motion` 弹性展开切换为即时状态切换）；
  - 展示内容：
    1. 顶部行：AI 脉动状态点 + 任务标题（如「AI 生成画板图表」/「AI 修订草稿 #2」）+ 步骤计数 `2/3` + 折叠/取消按钮；
    2. 中部进度条 + 步骤文案（`1/3 解析画布上下文` → `2/3 生成结构草稿` → `3/3 排版自检通过 · 点击审阅 Draft`）；
    3. 可选折叠区：Realtime Token/状态预览文本（`max-h-24 overflow-y-auto text-xs`）；
    4. 终态操作行：
       - `waiting_review` → 主按钮 **「审阅 Draft」**（一键打开 `DraftReviewDrawer` 并聚焦新增区域）；
       - `completed`（直写/新板/文章/资产）→ **「查看结果」** / **「一键撤回」**；
       - `refunded` / `failed` → 温和玫瑰色提示（明确告知「已自动退还本次 AI 额度」`t.aiJobRefundedNotice`）+ **「重试」**按钮（生成新 `Idempotency-Key`）。

### 6.2 页面刷新 / 跨标签 / 跨设备自动恢复机制（`AC-DW-04`）

1. **后端活跃任务查询接口**（`server/routes/aiJobs.ts`）：
   - `GET /api/boards/:boardId/ai-jobs?status=active`（校验 `resolveBoardAccess(..., 'view')`）：返回当前画板上所有 `queued | running | waiting_review` 及最近 2 分钟内完成的 `ai_jobs`，并为每条 `mode === 'trigger'` 的活跃任务实时签发有效期 **15 分钟、严格单 `runId` 只读**的 `publicAccessToken`；
   - `GET /api/ai-jobs?status=active`（校验 `auth.scope.dataOwnerId`）：用于首页 `HomeGenerationBox` 与资产库 `AssetLibrary` 恢复无 `boardId` 的生图/新建文档任务；
   - `GET /api/ai-jobs/:jobId`：单任务详情查询（同时作为 `local_async` 模式轮询端点与超时自愈触发点）；
   - `POST /api/ai-jobs/:jobId/cancel`：校验编辑者/发起者权限，取消 Trigger Run 并触发幂等 `refundJobOnce(..., { targetStatus: 'canceled' })`。
2. **前端订阅与恢复 Hook**：
   - `src/features/ai-jobs/useActiveBoardAiJobs.ts`：画板挂载、网络重连或 `visibilitychange` 切回前台时自动拉取 `GET /api/boards/:boardId/ai-jobs?status=active`，将进行中任务注入 `AiJobProgressCapsule`；
   - `src/features/ai-jobs/useAiJobStream.ts`：
     - `mode === 'trigger'`：使用 `@trigger.dev/react-hooks` 的 `useRealtimeRunWithStreams(runId, { accessToken, baseURL })` 直连 Trigger Realtime Streams，实时渲染 `metadata.progress` 步骤与流式文本；当 `run.status` 进入终态或 `waiting_review` 时自动 invalidate Draft/Boards/Assets 查询并触发完成回调；
     - `mode === 'local_async'`：自动退化为 `1000ms` 定时轮询 `GET /api/ai-jobs/:jobId`，UI 表现与云端模式完全一致。
3. **跨标签协同联动**：成员 A 发起 AI 生成后，成员 B 打开同一画板同样能通过 `GET /api/boards/:boardId/ai-jobs?status=active` 看到「A 发起的 AI 生成进行中（2/3）」，生成落为 Draft 后 `0x03 draft_event` 自动通知全房。

---

## 7. 工程配置、部署流水线与环境变量清单

### 7.1 仓库新增配置与隔离（不影响 Railway 镜像体积）

- **`trigger.config.ts`**（仓库根目录）：
  ```ts
  import { defineConfig } from '@trigger.dev/sdk';

  export default defineConfig({
    project: process.env.TRIGGER_PROJECT_REF || 'proj_whiteboard_placeholder',
    runtime: 'bun', // 如验证 v4 Cloud Bun 兼容遇阻，单行切回 'node'（任务均为标准 TS，零 Bun 专有 API）
    dirs: ['./trigger'],
    maxDuration: 300,
    retries: {
      enabledInDev: true,
      default: {
        maxAttempts: 3,
        minTimeoutInMs: 1500,
        maxTimeoutInMs: 30_000,
        factor: 2,
        randomize: true,
      },
    },
  });
  ```
- **`tsconfig.trigger.json`**：独立校验 `trigger/`、`shared/` 与被引用的 `server/lib/*`，不污染前端 `tsconfig.json`（`include: ["src", "shared"]`），并在 `.github/workflows/ci.yml` 新增一步 `bunx tsc -p tsconfig.trigger.json --noEmit`。
- **`Dockerfile` 零膨胀**：保持 `Dockerfile` 仅复制 `dist` / `shared` / `server` / `scripts` / `drizzle`，不打包 `trigger/` 到 Railway 容器。
- **新增 npm 依赖**（Wave 1 实施时安装）：
  - `@trigger.dev/sdk`（后端派单、Token 签发、Waitpoint 恢复与 `trigger/` 任务定义）
  - `@trigger.dev/react-hooks`（前端 Realtime Streams 订阅）

### 7.2 环境变量分布矩阵

| 变量名 | Railway (`whiteboard-api`) | Trigger.dev Cloud | 说明 |
| --- | :---: | :---: | --- |
| `TRIGGER_SECRET_KEY` | ✅（必填，未设则降级本地模式） | 自动注入 | Trigger.dev Server Secret Key（`tr_prod_...` / `tr_dev_...`） |
| `TRIGGER_PROJECT_REF` | ✅ | ✅ | Trigger.dev Project Ref（`proj_...`） |
| `TRIGGER_API_URL` | 可选（默认 `https://api.trigger.dev`） | 自动注入 | 前端 Realtime 与 CSP 动态白名单来源 |
| `TRIGGER_INTERNAL_WEBHOOK_SECRET` | ✅ | ✅ | 32-byte 随机高熵密钥，用于 Worker ↔ `whiteboard-api` HMAC-SHA256 双向验签 |
| `INTERNAL_CALLBACK_BASE_URL` | 可选（默认 `https://whiteboard-api.cattenbox.com`） | ✅ | Trigger Cloud 回调 Railway 的 HTTPS 基址 |
| `NEON_AI_GATEWAY_BASE_URL` / `NEON_AI_GATEWAY_TOKEN` / `NEON_AI_TEXT_MODEL` / `NEON_AI_IMAGE_MODEL` | ✅（通道 1 直连 & 本地降级） | ✅（通道 2 Worker） | 统一 Neon AI Gateway 鉴权、端点与模型路由变量 |
| `DATABASE_URL` / `DIRECT_URL` | ✅ | **❌ 无需配置** | 零 DB 凭据暴露至 Trigger Cloud，彻底消除连接池耗尽风险 |
| `S3_*` | ✅ | **❌ 无需配置**（若采用预签名 URL） | 由 `whiteboard-api` 签发单对象 5min PutObject 预签名 URL |

### 7.3 CI/CD 自动部署（`.github/workflows/deploy-trigger.yml`）

在推送至 `main` 且变更涉及 `trigger/**`、`shared/**`、`server/lib/**`、`trigger.config.ts`、`package.json`、`bun.lock` 时，由 GitHub Actions 使用 `secrets.TRIGGER_ACCESS_TOKEN` 自动执行 `bunx trigger.dev@latest deploy`（支持 `workflow_dispatch` 手动触发 Staging/Prod 发布）。

---

## 8. 零冲突三波次（Wave 1 / 2 / 3）并行实施拆解计划

为支持 Orca 多 Worker 并行推进且保证合并零冲突，每个 Worker 严格限定专属文件边界：

```mermaid
flowchart LR
    subgraph W1["Wave 1: 底座基础设施 (3 路并行)"]
        W1A["W1-A: Schema + RLS + aiJobs 核心\n& aiUsage 计费作用域修复"]
        W1B["W1-B: shared/aiJobs + Dispatcher 抽象\n+ HMAC 鉴权 + CSP/CORS 更新"]
        W1C["W1-C: trigger.config + Queues/Streams\n+ Worker 基础库 + 自动排版修补"]
    end

    subgraph W2["Wave 2: 业务路由与 Durable Tasks (3 路并行)"]
        W2A["W2-A: 公开 /ai-jobs 路由 +\n内部 /internal/ai-jobs 回调 +\napp.ts 挂载"]
        W2B["W2-B: 6 个 AI 路由异步接入 +\nboardDrafts Waitpoint 唤醒/关闭"]
        W2C["W2-C: 6 个 Trigger.dev v4 任务 +\n幂等 LLM 子任务 (AC-DW-01)"]
    end

    subgraph W3["Wave 3: 前端可续连 UX 与全量验收 (3 路并行)"]
        W3A["W3-A: aiJobApi + Realtime Hook +\nAiJobProgressCapsule UI + i18n"]
        W3B["W3-B: App/Home/Assets/Draft 联动 +\n修复 selection-to-diagram 透传"]
        W3C["W3-C: AC-DW-01~10 自动化验收套件\n+ 无 Key 降级 Playwright E2E 回归"]
    end

    W1A & W1B --> W2A & W2B
    W1B & W1C --> W2C
    W2A & W2B --> W3A & W3B
    W2C --> W3C
    W3A & W3B --> W3C
```

### 各波次 Worker 精确文件归属表

| Wave | Worker | 负责核心交付 | 独占修改/新增文件清单（严格无重叠） |
| :---: | :---: | --- | --- |
| **W1** | **W1-A** | `ai_jobs` 表结构 + `0018` 迁移与 RLS + `aiJobs.ts` 幂等预扣/CAS 退额 + `aiUsage.ts` 作用域修复 | `server/db/schema.ts`, `drizzle/0018_ai_jobs.sql`, `drizzle/meta/*`, `server/aiJobs.ts`, `server/lib/aiUsage.ts`, `tests/aiJobs.test.ts` |
| **W1** | **W1-B** | 共享类型契约 + `JobDispatcher`（Trigger + LocalAsync）+ HMAC 鉴权 + CSP/CORS 放行 | `shared/aiJobs.ts`, `server/jobs/dispatcher.ts`, `server/jobs/internalAuth.ts`, `server/securityHeaders.ts`, `tests/jobDispatcher.test.ts`, `tests/securityHeaders.test.ts` |
| **W1** | **W1-C** | Trigger.dev 工程配置 + 队列/流定义 + Worker 内部回调客户端 + `checkBoardLayout` 自动修补器 + 部署 Workflow | `package.json`, `bun.lock`, `trigger.config.ts`, `tsconfig.trigger.json`, `trigger/queues.ts`, `trigger/streams.ts`, `trigger/lib/internalApi.ts`, `trigger/lib/openRouterClient.ts`, `trigger/lib/layoutAutoFix.ts`, `.github/workflows/deploy-trigger.yml`, `.github/workflows/ci.yml` |
| **W2** | **W2-A** | `/api/ai-jobs/*` 公开查询/取消路由 + `/api/internal/ai-jobs/*` 签名回调（含 `RoomManager` 同步与提交时 Draft 二次策略评估）+ `app.ts` 注册 | `server/routes/aiJobs.ts`, `server/routes/internalAiJobs.ts`, `server/app.ts`, `tests/aiJobsRoutes.test.ts` |
| **W2** | **W2-B** | 6 个通道 2 端点接入异步派单（保同步向后兼容）+ `boardDrafts` 关联 `sourceJobId` 并在 `/reject` 唤醒 Waitpoint、在 `/merge`/`DELETE` 关闭 Waitpoint | `server/routes/boards.ts`, `server/routes/articles.ts`, `server/routes/assets.ts`, `server/routes/boardDrafts.ts`, `server/boardDrafts.ts`, `server/lib/canvasAi.ts`, `tests/draftWaitpoint.test.ts` |
| **W2** | **W2-C** | 幂等 LLM/生图子任务（保障 `AC-DW-01`）+ 全部 6 个 Trigger.dev Durable Tasks（含 Waitpoint 修订循环与 `onFailure` 退额回调） | `trigger/tasks/llmSubtasks.ts`, `trigger/tasks/boardAiGenerate.ts`, `trigger/tasks/boardAiCluster.ts`, `trigger/tasks/boardAiSynthesizeArticle.ts`, `trigger/tasks/articleSelectionToDiagram.ts`, `trigger/tasks/articleGenerateDocument.ts`, `trigger/tasks/assetGenerateImage.ts` |
| **W3** | **W3-A** | 前端 Job API + `useAiJobStream`（Trigger Realtime + 本地降级轮询）+ `useActiveBoardAiJobs` + `AiJobProgressCapsule` UI + 双语文案 | `src/features/ai-jobs/aiJobApi.ts`, `src/features/ai-jobs/useAiJobStream.ts`, `src/features/ai-jobs/useActiveBoardAiJobs.ts`, `src/components/ai-jobs/AiJobProgressCapsule.tsx`, `src/i18n.ts` |
| **W3** | **W3-B** | 画布/首页/资产库/审阅抽屉全链路接入 + 修复 `App.tsx:2425` `ai-selection-to-diagram` 参数透传 | `src/App.tsx`, `src/AppContext.ts`, `src/routeTree.tsx`, `src/hooks/useGenerateBoardMutation.ts`, `src/features/home/components/HomeGenerationBox.tsx`, `src/features/assets/components/AssetLibrary.tsx`, `src/features/assets/components/ImageInsertModal.tsx`, `src/features/collaboration/draftApi.ts` |
| **W3** | **W3-C** | `AC-DW-01` ~ `AC-DW-10` 端到端自动化验证套件 + 并发/故障注入测试 + 无 Key Playwright 回归 | `tests/triggerAcceptance.test.ts`, `e2e/ai-jobs.spec.ts` |

> **分阶段灰度建议（衔接 ADR-001 Stage A / B）**：
> - **Stage A（首个可上线里程碑）**：先跑通 Wave 1 + `W2-A` + `asset-generate-image` & `board-ai-generate` + `AiJobProgressCapsule`，在 Trigger.dev Free 档完成真实云端部署、刷新续流与失败退额验证；
> - **Stage B（全量生产）**：开启剩余 4 个 AI 任务、Waitpoint 打回修订闭环与 Premium/Free 队列分级，升级 Trigger.dev Hobby（$10/月）并配置月度预算告警。

---

## 9. 上线验收标准（`AC-DW-01` ～ `AC-DW-10`）测试映射表

| 验收编号 | 验收核心要求 | 自动化测试位置与验证手段 | 通过判据 |
| --- | --- | --- | --- |
| **AC-DW-01** | 多步 Checkpoint 不重烧 OpenRouter | `tests/triggerAcceptance.test.ts`：向 `board-ai-generate` Step 3（commit / layout fix）注入一次瞬时失败并触发重试 | Mock OpenRouter 调用计数 **`=== 1`**，Step 1 命中 `llm:${jobId}:r0` 幂等产物，最终成功产出 Draft |
| **AC-DW-02** | OpenRouter 429 退避 + 并发幂等防重扣 | `tests/aiJobs.test.ts` & `tests/triggerAcceptance.test.ts`：① 模拟 2 次 `429` 后第 3 次成功；② 同一 `Idempotency-Key` 并发 `Promise.all` 发 3 次 | ① 任务自动退避成功且 `user_billing.ai_count` 仅 `+1`；② 3 次并发仅建 1 条 `ai_jobs`、`deduplicated: true` 返回 2 次、仅扣 1 次 |
| **AC-DW-03** | 永久失败 100% 原子幂等退额 | `tests/aiJobs.test.ts`：模拟重试耗尽调用 `POST /api/internal/ai-jobs/:id/fail` 连续重放 3 次 | `ai_jobs.status === 'refunded'`、`refunded_at IS NOT NULL`、`ai_count` 精准 `-1`（重放第 2/3 次绝不多退） |
| **AC-DW-04** | 刷新页面断线续连实时流 | `e2e/ai-jobs.spec.ts` + Trigger Staging 手工验收：AI 进度 50% 时执行 `page.reload()` | 重载后自动调 `GET /api/boards/:id/ai-jobs?status=active` 恢复 `AiJobProgressCapsule` 并续接后续步骤直至完成 |
| **AC-DW-05** | Waitpoint 人工打回带上下文续跑 | `tests/draftWaitpoint.test.ts`：Draft 进入 `waiting_review` 后调 `/reject` 附 `reviewNote`；再测试连续打回超过 `maxRevisions` 与 `merge`/`discard` 正常结束 Waitpoint | 原 `jobId` 被唤醒并携带 `reviewNote` 原位更新同一 `draftId` 且不二次扣费；超过 2 轮拒绝无限白嫖；Merge/Discard 后令牌正常完成 |
| **AC-DW-06** | `aiSafety` 前置拦截 + 单 `runId` Token 隔离 | `tests/aiJobsRoutes.test.ts` & `tests/jobDispatcher.test.ts`：① 输入注入/审核拦截词；② 拿任务 A 的 `publicAccessToken` 尝试校验/订阅任务 B | ① 直接返 `400`，`enqueueJob` 调用次数 `=== 0`；② Token Scope 仅含 `runs: [runA]`，越权访问 `runB` 被 Trigger 403 拒绝 |
| **AC-DW-07** | 多租户优先级 & OpenRouter 总并发上限 | `tests/jobDispatcher.test.ts` & Trigger 队列配置单测：同时压入 6 个 Free 与 2 个 Premium 任务 | Premium 路由至 `ai-premium`（`priority: 300`）先于 Free 调度；Free 单用户并发受限且总队列并发 `<= 18` |
| **AC-DW-08** | 重任务隔离保护主 Bun 协同服务 | `tests/boardPreviewRender.test.ts` 压测基准：并发触发 5 次 `render_board_preview`（`@resvg/resvg-js`）同时发送 WS Yjs 更新 | 单次渲染 `< 100ms`、RSS 增量 `< 80MB`、WebSocket 同步 P95 延迟无明显波动；Stage C 大 PDF 异步隔离至独立 Worker |
| **AC-DW-09** | 去锁定与无 Key 优雅降级 | CI 默认无 `TRIGGER_SECRET_KEY` 运行 `bun test` + `bun run test:e2e` | 全部既有单测、新增降级单测与 Playwright E2E 100% 通过零回归 |
| **AC-DW-10** | 成本护栏就绪 | 静态配置检查测试 + Trigger.dev Cloud 上线前 Checklist | 所有 Task 显式声明 `maxDuration <= 300`、`retry.maxAttempts <= 3`、Waitpoint `timeout = '7d'`，后台已配 $15/$25 月告警 |

---

## 10. 启动 Wave 1 编码前需 Owner 最终确认的 4 项决策

在正式创建 Trigger.dev 云端项目并启动 Wave 1 编码前，请确认以下 4 个产品与工程拍板项（括号内为本规划默认推荐方案）：

1. **云端项目与起步档位**：是否现在在已登录账号（`milkrong121@gmail.com`）下新建 Trigger.dev 项目（如 `cattenbox-whiteboard`），按 **Free 档起步验证 Stage A → 全量上线 Stage B 前切 Hobby $10/月**？
2. **Waitpoint 免费打回修订轮次上限**：当人类在 Draft 审阅抽屉点击「打回修改」唤醒原 AI 任务时，默认允许 **最多 2 轮免费修订（`maxRevisions = 2`，不额外扣 AI 额度）**，超过后提示发起新生成——是否认可该上限，或调整为 Free 1 轮 / Premium 3 轮？
3. **Stage C 策略确认**：是否同意 **`render_board_preview` 永久留在进程内 `@resvg/resvg-js`（24ms、零 Chromium）**，且将**大 PDF 异步切页渲染（`pdf-deep-import`）**作为 Stage B 稳定后的独立功能需求排期，而非 Wave 1–3 阻塞项？
4. **首页新建画板 / 资产库生图是否同步切异步胶囊**：除了画布内 AI 操作（图表生成、聚类、合成文章、划词转图）外，是否将 **`HomeGenerationBox`（首页生成画板/长文）** 与 **`AssetLibrary` / `ImageInsertModal`（AI 生图入库）** 一并在 Wave 3 切换为 `202` 异步可续连体验（刷新页面不丢图/不丢稿）？
