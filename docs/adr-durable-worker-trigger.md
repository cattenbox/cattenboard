# Cattenbox AI 调用优化 Durable Worker 选型定案与落地规划（ADR-001）

| 项目 | 内容 |
| --- | --- |
| **文档版本** | **v1.0（已确认选型定案）** |
| **选型结论** | **主选：`Trigger.dev v4 Cloud`**（Free 起步验证 → Hobby **$10/月** 生产） · 边缘轻编排补充：`Cloudflare Workflows`（$5/月） |
| **首要落地项目** | **Cattenbox Whiteboard**（衔接既有 PRD Phase 2/3：长耗时 AI 生成、Draft 审批循环、MCP 排版自检与无头渲染预览），同步沉淀为 Cattenbox 跨项目通用 AI 编排基线 |
| **前置调研报告** | [research-durable-worker-ai.md](research-durable-worker-ai.md) |
| **归档路径** | `docs/adr-durable-worker-trigger.md` |
| **定案日期** | 2026-12-01 |

---

## 1. 选型定案与决策依据（ADR-001）

### 1.1 已锁定的 4 项核心约束
1. **落地载体**：优先作为 **Whiteboard（AI 生成 / Draft 审批 / 无头预览）** 的后台 AI 编排底座，同时作为 Cattenbox 全系产品通用标准。
2. **托管与成本**：接受 **$5～$20/月** 低成本云托管，换取零基础设施运维、开箱即用可观测性与最佳 AI 开发体验。
3. **核心痛点全覆盖**：长耗时多步 Agent + 失败单步重试防重复扣费 + 前端可续连流式进度 + 人工审批暂停（Human-in-the-loop）+ 重型任务隔离（Chromium 无头截图 / PDF 解析）。
4. **技术栈**：纯 **TypeScript / Bun / Node** 为主。

### 1.2 为什么最终锁定 `Trigger.dev v4 Cloud`？

| 评估维度 | `Trigger.dev v4 Cloud` 胜出原因 | 其他候选淘汰原因 |
| --- | --- | --- |
| **Bun/TS 原生 + AI DX** | v4 原生支持 Bun 与 Node 22，纯 TS 任务代码，内置 Vercel AI SDK / OpenRouter Span 追踪（Token、耗时、成本一目了然） | Temporal 强确定性心智负担极高且运维重 |
| **前端可续连流式体验** | 原生 **Realtime Streams + React Hook**，刷新浏览器自动续连正在跑的 AI 步骤与打字机流 | DBOS / Hatchet / Restate / CF Workflows 均需应用层自建流式续传通道 |
| **Draft 人工审批暂停** | 原生 **Waitpoints**，挂起等人类审阅/打回期间 **$0 算力费且不占并发** | 传统队列（BullMQ / pg-boss）无原生步骤挂起与状态恢复 |
| **重任务隔离（Chromium/PDF）** | 原生 **Build Extensions** 直接在独立 Worker 容器运行 Playwright/Chromium 与 PDF 工具，绝不拖垮主 Bun WebSocket 协同服务 | **Cloudflare Workflows** 受限 V8 Isolate 无法跑无头浏览器或重二进制 |
| **成本梯度最平滑** | Free（$5 算力额度 + 20 并发）足够研发验证；生产 **Hobby 仅 $10/月**（50 并发 + $10 额度），按需弹性付费 | **Inngest** Pro 起步直接跳至 **$99/月** 且多步 Agent 按 Step 计费消耗过快；Trigger.dev 自托管版则缺失 Warm Starts / Checkpoints / 自动扩缩 |

> **跨项目补充约定**：对于未来**纯部署在 Cloudflare Workers**、无重原生二进制依赖的轻量边缘定时/Webhook AI 编排服务，选用 **`Cloudflare Workflows`（$5/月）** 作为次选补充；所有项目统一遵循同一套「双通道分层 + 去锁定抽象层」规范。

---

## 2. 双通道执行架构与 Whiteboard 融合拓扑

**核心产品原则：绝不把所有 AI 都硬塞进后台队列拖慢首字响应！** 按任务耗时与形态划分为「低延迟直连通道」与「Durable Worker 编排通道」：

```mermaid
flowchart LR
    subgraph Client["前端 (React 19 + Konva + TipTap)"]
        UI["画布 / 分屏文章 / 资产库 / Draft 审阅栏"]
        HOOK["Trigger Realtime Hook\n(步骤进度 + Token 流 + 刷新自动续连)"]
    end

    subgraph Hono["现有 Bun + Hono 主服务 (Railway / Dokploy)"]
        FAST["通道 1: 极短交互直连 (<3s)\n例: 文章划词改写 / 提示词优化\n(直接 OpenRouter SSE)"]
        GATE["入口前置守卫\n- Clerk 鉴权 & RBAC\n- aiSafety 注入/审核拦截\n- ai_jobs 幂等建单 + 预扣额度\n- 签发单 runId 只读 Realtime Token"]
        DISP["去锁定抽象层\nserver/jobs/dispatcher.ts"]
        DB[("Neon PostgreSQL\nboards / board_drafts / ai_jobs / billing")]
    end

    subgraph Trigger["Trigger.dev v4 Cloud (Hobby $10/月)"]
        Q_PRO["高优先级队列: ai-premium\n(Premium 用户插队)"]
        Q_FREE["标准队列: ai-free\n(单用户并发限 1~2, OpenRouter 防 429)"]
        W_AI["AI 编排 Worker (micro / small-1x)\n- 多步 OpenRouter 调用 + 单步 Checkpoint\n- 写入 Draft + 排版自检 + 自动修图\n- Waitpoint 挂起等人类审阅/打回\n- 最终失败自动回调幂等退额"]
        W_HEAVY["重任务隔离 Worker (medium-1x)\n- Chromium 无头渲染 render_board_preview\n- 大体量 PDF 解析与切页"]
    end

    UI -->|极短交互| FAST
    UI -->|长耗时 / 多步 / 重任务| GATE --> DISP --> Q_PRO & Q_FREE
    GATE --> DB
    Q_PRO & Q_FREE --> W_AI & W_HEAVY
    W_AI & W_HEAVY -->|Realtime Streams| HOOK --> UI
    W_AI & W_HEAVY -->|写 Draft / 更新 ai_jobs / 失败退额| DB
```

### 2.1 Whiteboard 具体任务分流清单

| 业务能力 | 执行通道 | 推荐 Machine 规格 | Durable 收益亮点 |
| --- | --- | --- | --- |
| **划词改写**（`optimize-selection`）、**提示词优化** | 通道 1（Hono 直连 SSE） | 主服务 | < 3 秒即时交互，零排队延迟 |
| **AI 生成画板图表**（`board-ai-generate`）、**便签聚类**（`board-ai-cluster`）、**画布合成长文**（`board-ai-synthesize`）、**整篇文档生成** | **通道 2（Trigger.dev）** | `small-1x`（I/O 密集型，极低成本） | 拆分为「生成 → 写 Draft → 排版自检 → 必要时自修 1 轮」多步 Checkpoint；429 自动指数退避重试不重扣；前端实时显示阶段进度且刷新不丢 |
| **AI Draft 审阅与打回迭代循环**（`ai-draft-review-loop`） | **通道 2（Trigger.dev Waitpoint）** | 挂起期间 **$0** | 写入 Draft 后进入 Waitpoint 休眠；若人类在画布点击「打回并附修改意见」，**直接唤醒同一任务带着上下文修正**，彻底省掉从头重跑 |
| **AI 生图入库**（`asset-generate-image`） | **通道 2（Trigger.dev）** | `small-1x` | 生图（15～30s）→ 压缩 → 上传 S3 → 写资产表全程持久化，关页不丢图 |
| **MCP 无头渲染预览**（`render_board_preview`）与 **大 PDF 导入解析** | **通道 2（Trigger.dev Build Extension）** | `medium-1x`（按秒按需启停） | 与主 Bun/Yjs 实时协同服务彻底进程隔离，防止 Chromium/PDF 内存尖峰导致多人 WebSocket 断连 |

---

## 3. 核心工程与产品护栏（上线必守 6 条规范）

### 3.1 幂等扣费与失败必退闭环（升级既有 `aiUsageRefund`）
- 新增业务表 **`ai_jobs`**（字段：`id`, `idempotencyKey`, `ownerId`, `userId`, `boardId`, `taskType`, `triggerRunId`, `status` [`queued` / `running` / `waiting_review` / `completed` / `failed` / `refunded` / `canceled`], `creditCost`, `refundedAt`, `errorCode`, `resultRef`, `createdAt`, `updatedAt`）。
- **状态机铁律**：
  1. 入口层先过 `aiSafety.ts` 注入与内容审核（不合规直接拒绝，**零 Worker 启动费**）；
  2. 凭 `idempotencyKey` 原子预扣额度并建单，防止前端连点重复扣费；
  3. 任务执行中遇 OpenRouter `429` / `5xx` 网络波动，由 Trigger.dev **单步自动指数退避重试**（不重扣、不退额）；
  4. 任务彻底失败或用户取消时，在 `onFailure` 钩子中按 `WHERE refunded_at IS NULL` 原子幂等退还额度并将状态置为 `refunded`。

### 3.2 多租户流控与优先级队列（服务 Creem 商业化）
- **上游总闸**：按 OpenRouter / 模型通道设置共享队列总并发上限，消灭雪崩式 `429`。
- **权益分层**：
  - **Premium 用户**路由至高优先级队列（`priority` 更高、单用户并发更高），高峰期优先调度；
  - **Free 用户**路由至标准队列（单用户并发限 1～2），保护整体服务稳定性并形成自然付费体验差异。

### 3.3 前端可续连流式 UX（Resumable Streaming）
- 请求触发后，Hono 在 100ms 内返回 `{ jobId, runId, publicAccessToken }`（该 Token 严格限定 **仅可读单次 `runId`**，有效期短，杜绝越权窥探他人任务）。
- 前端统一提供「AI 任务进度胶囊」（展示步骤如：`1/3 理解画布结构 → 2/3 生成节点草稿 → 3/3 排版自检通过 · 点击审阅 Draft`），并将进行中的 `jobId` 关联至当前画板；用户刷新页面、切换标签页甚至换设备打开同一画板，均自动拉回进行中任务并续接实时流。

### 3.4 去锁定抽象层（Thin Facade）与本地无 Key 降级
- 在业务后端建立 `server/jobs/dispatcher.ts` 统一抽象接口（`enqueueJob` / `resumeWaitpoint` / `cancelJob` / `getJobStatus`），Hono 路由与 MCP 工具仅依赖该抽象，不直接散落调用 Trigger SDK——未来如需迁移至自托管 Hatchet/DBOS 或 Cloudflare Workflows 只需替换底层适配器。
- **零门槛本地开发**：未配置 `TRIGGER_SECRET_KEY` 时，自动优雅降级为本地进程内同步/异步执行器（保留既有无登录模式与 Playwright E2E 零回归）。

### 3.5 成本控制与预算护栏
- **选型分级**：I/O 等待型 LLM 任务严禁使用大内存 Machine（默认 `micro` 或 `small-1x`）；仅无头浏览器截图与大 PDF 解析使用 `medium-1x`。
- **超时与重试上限**：每类 AI Task 显式声明 `maxDuration`（如生成任务 5 分钟、Waitpoint 审批最长保留 7 天超时自动关闭并清理临时状态）与 `retry.maxAttempts`（如 3 次），防止异常死循环烧干算力或 OpenRouter 余额。
- **月度告警**：在 Trigger.dev Cloud 后台配置月消费预警阈值（如 $15 / $25）。

---

## 4. 与 Whiteboard 既定 3 阶段路线的衔接排期

**核心原则：零打断当前正在推进的 Whiteboard Phase 1（Yjs 实时协同 + RBAC）！**

| 阶段 | 衔接时机 | 核心交付内容 |
| --- | --- | --- |
| **Stage A · 底座 PoC 与单任务验证** | Phase 1 收尾 / Phase 2 启动前（1～2 天） | 开通 Trigger.dev v4 Free 账号；落地 `ai_jobs` 表、`dispatcher.ts` 抽象层、单 `runId` Token 签发；先迁移 `asset-generate-image` 与 `board-ai-generate` 跑通 Bun 兼容、刷新续流与失败幂等退额 |
| **Stage B · 全量 AI 编排 + Draft 审批闭环** | 与 Whiteboard **Phase 2（AI Draft & 视觉 Diff）** 同步 | 迁移全部长耗时画布/文章 AI 任务；上线 **Waitpoint 驱动的 Draft 审阅→打回自动再改闭环**；上线 Free/Premium 优先级队列与 OpenRouter 并发总闸；切入 Hobby $10/月生产档 |
| **Stage C · 重任务剥离（无头预览 + PDF）** | 与 Whiteboard **Phase 3（MCP 排版自检）** 同步 | 基于 Build Extensions 部署无头 Chromium 预览（`render_board_preview`）与大 PDF 异步解析 Worker，将主 Bun 协同服务彻底轻量化 |

---

## 5. 上线验收标准（Acceptance Criteria，共 10 项）

- [ ] **AC-DW-01（多步 Checkpoint 不重烧）**：在多步 AI 生成任务（生成 → 写 Draft → 排版自检）的第 3 步人为注入失败并重试，验证**不会重新调用第 1 步的 OpenRouter LLM 接口**。
- [ ] **AC-DW-02（429 退避与幂等防重扣）**：模拟 OpenRouter 连续返回 2 次 `429` 后第 3 次成功，任务自动指数退避并最终成功，用户仅被扣除 **1 次**额度；同一 `idempotencyKey` 并发提交 3 次仅执行 1 次。
- [ ] **AC-DW-03（最终失败 100% 幂等退额）**：模拟 AI 任务重试耗尽彻底失败，验证 `ai_jobs` 状态准确流转为 `refunded` 且额度精准退回 1 次（重放失败钩子不重复退还）。
- [ ] **AC-DW-04（刷新断线续连实时流）**：长耗时 AI 生成进行至 50% 时强制刷新浏览器页面，页面重载后自动恢复进度胶囊并继续接收剩余 Realtime Stream 输出直至完成。
- [ ] **AC-DW-05（Waitpoint 人工打回续跑）**：AI 生成 Draft 后进入 `waiting_review` 挂起状态（零算力计费）；人类填写修改意见点「打回」，验证原 Workflow 被成功唤醒并基于原上下文产出修订版 Draft。
- [ ] **AC-DW-06（安全与权限隔离）**：前置 `aiSafety` 拦截违规输入时不触发 Trigger.dev 任务；拿 A 任务的 `publicAccessToken` 尝试订阅 B 任务的 Realtime Stream 被严格拒绝。
- [ ] **AC-DW-07（多租户优先级）**：高峰并发压测下，Premium 用户任务在队列中优先于 Free 用户获得调度，且上游 OpenRouter 总并发不超过预设上限。
- [ ] **AC-DW-08（重任务隔离保护）**：并发触发 5 次无头预览截图（`render_board_preview`）或大 PDF 导入时，主 Bun 实时协同服务的 WebSocket 延迟与内存占用无明显波动。
- [ ] **AC-DW-09（去锁定与无 Key 降级）**：在未设置 `TRIGGER_SECRET_KEY` 的本地环境启动项目并运行既有单测与 Playwright E2E，全部通过零回归。
- [ ] **AC-DW-10（成本护栏就绪）**：Trigger.dev 后台已配置月度预算告警，所有 Task 均显式设置了 `maxDuration` 与最大重试次数，Waitpoint 超时可自动清理。
