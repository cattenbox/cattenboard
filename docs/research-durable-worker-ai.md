# 面向 AI 调用优化的 Durable Worker 方案深度调研报告

| 项目 | 内容 |
| --- | --- |
| **调研日期** | 2026-12-01 |
| **调研目标** | 为后续 AI 调用优化（长耗时 Agent、重试防重扣、限流排队、流式进度、人工审批暂停、重任务隔离）筛选最合适的 Durable Execution / Durable Worker 底座 |
| **调研范围** | **Trigger.dev v4**、**Inngest**、**Cloudflare Workflows**、**DBOS**、**Restate**、**Hatchet**、**Vercel / Upstash Workflow**、**Temporal**，以及传统任务队列对照（BullMQ / pg-boss） |
| **己方技术栈背景** | 主力应用（如 `whiteboard`）：**Bun 1.2 + Hono 4 + Neon PostgreSQL (Drizzle) + OpenRouter + Creem + Railway/Dokploy**；边缘站点（`cattenboxhome`）：**Cloudflare Workers** |

---

## 1. 为什么 AI 调用优化需要 Durable Worker（而不是普通 HTTP / 传统队列）？

传统同步 HTTP 接口与普通异步队列（BullMQ / pg-boss）在 AI 时代会集中暴露 6 类结构性痛点，而 **Durable Execution（持久化执行）** 正是为这些场景而生：

| AI 业务痛点 | 传统 HTTP / 队列的缺陷 | Durable Worker 解决机制 |
| --- | --- | --- |
| **1. 长耗时多步推理与超时断连** | 网关/浏览器 60s 超时断开；多步 Agent（规划 → 生图/写草稿 → 排版自检 → 修正）中途崩溃必须全量重跑，白烧前几步 Token | **步骤级 Checkpoint（持久化检查点）**：每完成一步自动落盘；进程重启/网络中断只重试失败的那一步，绝不重复调用已成功的 LLM |
| **2. 幂等扣费与失败精准退额** | 像 `whiteboard` 现有的 `aiUsageRefund` 中间件，若在模型返回后、写库前进程崩溃，极易出现漏退或重复扣费 | **幂等执行键（Idempotency Key）+ 事务级状态回放**（特别是 Postgres 原生方案可将步骤与扣费锁在同一事务） |
| **3. 上游模型 429 限流与多租户争抢** | Free 用户并发刷接口容易打满 OpenRouter/Gemini RPM，拖垮 Premium 付费用户；内存限流在重启或扩容后失效 | **声明式流控（Flow Control）**：支持按全局/模型/租户维度配置并发上限、平滑限速（Throttling）、防抖（Debounce）、指数退避与 **Premium 队列优先插队** |
| **4. Human-in-the-Loop 长周期暂停** | 如 Whiteboard 的「AI 生成 Draft → 等人类审阅 → 收到打回意见继续改」可能跨数小时或数天，不可能一直占着 HTTP 连接或容器线程 | **Waitpoint / `waitForEvent` 原语**：工作流休眠挂起，**挂起期间 $0 算力消耗且不占并发槽位**，收到人类操作或 Webhook 后毫秒级唤醒续跑 |
| **5. 前端流式反馈与刷新续连** | 后台异步跑 AI 后，前端只能轮询查状态；若直接走 SSE，用户一刷新页面或切后台就丢流 | **Resumable Realtime Streams**：Worker 边跑边推步骤状态与 LLM Token 流，前端通过 Hook/订阅随时断线重连、刷新不丢进度 |
| **6. 重型副任务隔离（防拖垮主服务）** | 如 MCP `render_board_preview`（无头 Chromium 截图）、PDF 解析、FFmpeg/Python 脚本，放在主 Web 容器极易 OOM 影响在线协同用户 | **独立 Worker 运行时 / Build Extensions**：将重 CPU/内存任务隔离到独立 Worker 实例或按需容器执行 |

---

## 2. 主流方案全景横评（2026 基线）

按架构哲学与运维负担，业内主流方案可分为 **四大流派**：

```mermaid
flowchart TD
    ROOT["Durable Worker 选型树 (AI 调用优化)"] --> C1["流派 A: TS/AI 原生托管平台\n(开发体验 & AI 原语天花板)"]
    ROOT --> C2["流派 B: Serverless 边缘/框架原生\n(极致低价 & 零基础设施)"]
    ROOT --> C3["流派 C: 轻量自托管 / 嵌入 Postgres\n(零三方账单 & 数据 100% 自控)"]
    ROOT --> C4["流派 D: 企业重型标准 & 传统队列\n(参照基准)"]

    C1 --> T1["Trigger.dev v4\n全能 TS/Bun · Realtime Streams\nWaitpoints · 容器扩展 · $10/月起"]
    C1 --> T2["Inngest\n最强多租户流控 · 零 Worker 运维\n但 Pro $99/月且按 Step 计费"]

    C2 --> T3["Cloudflare Workflows\n$5/月极致低价 · 休眠零成本\n但受限 V8 Isolate 无法跑重二进制"]
    C2 --> T4["Vercel / Upstash Workflow\n'use workflow' 语法优雅 · 续传流\n偏向 Vercel/Next.js 生态"]

    C3 --> T5["DBOS (TS SDK)\n纯 npm 库嵌入 Neon Postgres\n零新增服务 · 事务级幂等扣费"]
    C3 --> T6["Hatchet / Restate\nPostgres DAG 排障 UI (Hatchet)\nRust 单二进制 Actor (Restate)"]

    C4 --> T7["Temporal (企业级重运维)\nBullMQ / pg-boss (缺 Durable Checkpoint)"]
```

### 2.1 核心维度对比矩阵

| 维度 | **Trigger.dev v4** | **Inngest** | **Cloudflare Workflows** | **DBOS (TS)** | **Hatchet** | **Restate** | **Temporal** | **pg-boss / BullMQ** |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **架构形态** | 托管/自托管 Worker 容器 | 控制面 HTTP 回调现有应用 | Cloudflare Workers 原生 | **纯 npm 库（嵌入应用）** | Postgres 编排引擎 + Worker | Rust 单二进制 Daemon | 分布式重型集群 | 传统消息队列 |
| **Bun / TS 适配** | **极佳**（v4 原生支持 Bun） | 极佳（标准 HTTP/Hono） | 仅 Workers V8（非 Bun） | **极佳**（原生 TS/Bun 兼容） | 良好（TS/Python/Go） | 良好（TS/Python/Go） | 良好（强确定性约束陡峭） | 极佳 |
| **多步 Checkpoint** | ✅ 原生无超时 | ✅ `step.run()` | ✅ `step.do()` | ✅ `@Workflow`/`@Step` | ✅ DAG 任务图 | ✅ Journal 回放 | ✅ Event Sourcing | ❌ 需手工拼状态机 |
| **人工审批 Waitpoint** | ✅ 原生 Waitpoints（休眠 $0） | ✅ `step.waitForEvent` | ✅ `waitForEvent`（不占并发） | ✅ 事件等待/休眠 | ✅ 人工暂停/事件 | ✅ Virtual Objects 极强 | ✅ Signals/Updates | ❌ 极难维护 |
| **前端实时流式推送** | ✅ **原生 Realtime Streams + React Hook** | 🟡 Realtime 事件流（偏事件） | 🟡 需配合 Durable Objects/WS | ❌ 需复用应用自身 WS/SSE | 🟡 运行态日志流 | ❌ 需应用层推送 | ❌ 需应用层推送 | ❌ 需应用层推送 |
| **多租户限流 / 优先级** | ✅ 队列并发 + 优先级 | ✅ **业界最强**（并发/限速/防抖/批处理/优先级） | 🟡 账号/工作流级并发上限 | 🟡 基础队列并发 | ✅ 强（多租户限流+优先级） | ✅ Keyed Virtual Object 串行化 | ✅ 强（任务队列级） | ✅ 成熟基础限流 |
| **重依赖（Chromium/PDF/Python）** | ✅ **Build Extensions 原生支持** | 取决于回调目标宿主 | ❌ V8 沙箱不支持 | 取决于宿主机容器 | ✅ 独立 Worker 容器支持 | ✅ 独立服务支持 | ✅ 独立 Worker 支持 | ✅ 独立 Worker 支持 |
| **自托管复杂度** | 🟡 中高（v4 简化，但**自托管缺 Warm Start / 自动扩缩 / Checkpoints**） | 🟡 中（Postgres + Redis + 反代） | ❌ 仅 Cloudflare 云 | 🟢 **极低（零额外服务，直接复用 Neon Postgres）** | 🟡 中低（单引擎 + Postgres，适合 Dokploy） | 🟢 **低（单个 Rust 二进制）** | 🔴 极高（集群+存储+检索） | 🟢 低 |
| **云托管起步成本** | Free $5 额度 / **Hobby $10/月** / Pro $50/月 | Free 50k 步 / **Pro $99/月**（多步 AI 消耗快） | Free / **Paid $5/月**（极低廉） | 开源免费（自带 Postgres） | 开源免费 / 云托管按量 | 开源免费 / 云托管按量 | Cloud 企业级起步偏贵 | 自托管免费 |

---

## 3. 各头部方案深度优劣与「真实踩坑点」

### 3.1 Trigger.dev v4（最贴合 AI 产品开发的“瑞士军刀”）
- **核心优势**：
  - 专为 TypeScript AI 应用打造，**v4 原生支持 Bun**，开发体验极顺滑；
  - **Realtime Streams** 是极大亮点：后台 Worker 流式调用 OpenRouter/AI SDK，前端用 React Hook 直接渲染打字机流与步骤进度，且刷新不断流，省掉大量自研 SSE/状态同步代码；
  - **Waitpoints** 原生解决 Human-in-the-loop（例如等用户在 Whiteboard 上点「Approve Draft」或补充修改意见），暂停期间零费用；
  - **Build Extensions** 可直接在 Worker 镜像里装 Playwright/Chromium、FFmpeg 或 Python——刚好能把 Whiteboard Phase 3 的无头渲染预览（`render_board_preview`）与大 PDF 解析从主 Bun 容器彻底剥离出去！
- **需要注意的坑点**：
  - **不要迷信它的自托管版**：虽然 Apache-2.0 开源且 v4 改为 Supervisor 架构简化了部署，但官方明确注明 **Warm Starts、自动扩缩容和 Checkpoints 仅限 Cloud 版**。如果选 Trigger.dev，**直接用 $10/月 Hobby Cloud 性价比远高于自托管**；若坚决自托管，选 DBOS / Hatchet / Restate 会更干净。
  - 若未来重度依赖 Python Agent 框架（如 LangGraph），Trigger.dev 对 Python 支持弱于 TS（偏副语言）。

### 3.2 Inngest（事件驱动与多租户流控之王）
- **核心优势**：
  - **零新增 Worker 运维**：只需在现有 Hono 应用挂载一个 `/api/inngest` 端点（或用 `Inngest Connect` 主动出站长连，无需暴露公网端口），Inngest 控制面负责持久化状态、重试与编排；
  - **Flow Control 业内最强**：可按 `org_id` 精细设限（如 Free 组织并发 1、Premium 并发 5、全局 OpenRouter 限速 100 req/min、同类事件 5 秒防抖合并），非常适合防刷与多租户隔离。
- **需要注意的坑点**：
  - **计费悬崖明显**：Free 档之后直接跳到 **$99/月 Pro**；而且多步 AI Agent 每次 `step.run()` 都计为一次 execution，一个 10 步 Agent 循环跑 5,000 次就把 50k 免费额度吃干。
  - 自托管版需要额外部署管理 Redis + Postgres 控制面。

### 3.3 Cloudflare Workflows（极致低价的边缘轻编排）
- **核心优势**：
  - **价格无敌**：Workers Paid **$5/月** 起步，休眠/等待外部事件（`step.waitForEvent`）期间 **$0 算力且不计并发数**，非常适合海量长尾等待型 AI 任务（比如数千个挂起的审批流、定时摘要或 Webhook 回调）。
  - 与你现有的 Cloudflare 基础设施（`cattenboxhome`、Tunnel、WAF、R2）高度同源，几乎零运维。
- **需要注意的坑点**：
  - **运行时硬边界**：受限于 V8 Isolate，**不能跑无头浏览器截图、FFmpeg 或重型 Node/Bun 原生依赖**；且与当前跑在 Railway/Dokploy + Neon 上的 `whiteboard` 属于跨云拆分，需要维护跨边界鉴权与数据库连接（Hyperdrive/HTTP）。
  - 执行状态默认仅保留 3 天（Free）/ 7 天（Paid），长周期审计需自行落业务库。

### 3.4 DBOS（极简主义者的 Postgres 原生 Durable Execution）
- **核心优势**：
  - **架构最克制、零新增基础设施**：只是一个 npm 包（`@dbos-inc/dbos-sdk`），直接跑在现有 Bun/Node 进程里，状态直接写入你已有的 **Neon PostgreSQL**！
  - **事务级幂等杀手锏**：AI 额度扣减/退还（Creem Credits）与 Workflow 状态推进可以包在**同一个 PostgreSQL 事务**里，从根本上消灭分布式一致性 Bug。
  - **零外部 SaaS 月费**，100% 开源可控。
- **需要注意的坑点**：
  - 偏向「轻量级代码库」，没有 Trigger.dev 那样自带的炫酷任务观测台、React 实时流 Hook 与开箱即用的容器 Build Extension；前端进度推送需复用应用自身的 WebSocket/SSE（好消息是 Whiteboard Phase 1 刚好要建 Bun 原生 WebSocket！）。
  - 若要跑重 CPU/内存任务（如 Chromium 渲染），仍需把 DBOS Worker 单独拆一个容器实例部署。

### 3.5 Hatchet & Restate（开源自托管进阶双雄）
- **Hatchet**：基于 PostgreSQL 的现代化开源任务编排引擎，擅长 **DAG 扇出/扇入（如并行拆解 20 个 PDF 页做 AI 抽取再汇总）**、原生多租户限流与可视化排障控制台，非常适合在 Dokploy / Docker Compose 上自托管。
- **Restate**：Rust 编写的**单个轻量级二进制守护进程**（无须维护复杂集群），核心抽象 **Virtual Objects（Keyed Actor 模型）** 天然契合「每个白板/每个 AI 会话一个串行有状态 Agent」的场景，多语言（TS/Python/Go）通吃。

### 3.6 为什么暂不推荐 Temporal 与纯传统队列？
- **Temporal**：强在大型企业跨 Go/Java/Python/TS 微服务编排，但自托管运维极重、Cloud 起步门槛高、代码强确定性限制多，对当前独立工作室/敏捷产品线属于过度设计。
- **BullMQ / pg-boss**：若只需“发一封邮件/异步缩略图”，`pg-boss`（直接复用 Postgres）非常轻巧；但一旦涉及**多步 LLM 链条、失败单步续跑、人机等待与流式续连**，纯队列需要手工维护大量状态机和防重逻辑，长期研发成本反超 Durable Worker。

---

## 4. 结合己方产品栈的 TOP 3 落地路线建议

```mermaid
flowchart LR
    Q1{"核心诉求与预算偏好?"} -->|最快上线 + 最佳 AI DX\n接受 $10/月云托管| A["🥇 方案 A: Trigger.dev v4 Cloud\n- 完美覆盖 Whiteboard 长 AI / Draft 审批 / 无头截图\n- 原生 Realtime Streams 直推前端\n- 零运维，支持 Bun"]
    Q1 -->|坚决零三方月费\n强 Postgres 事务与自托管| B["🥈 方案 B: DBOS (嵌入 Bun+Neon)\n或 Hatchet (Dokploy 自托管)\n- 零 SaaS 账单，扣费与步骤同事务\n- 进度推送复用自建 Bun WebSocket"]
    Q1 -->|轻量化边缘 AI 编排\n重度 Cloudflare 生态| C["🥉 方案 C: Cloudflare Workflows\n- $5/月极低成本，海量 Waitpoint $0\n- 适合无重原生依赖的新边缘 AI 服务"]
```

### 结合 `whiteboard` 近期 AI 优化的具体映射
以刚定案的 **Whiteboard Phase 2/3（AI Draft、MCP 排版自检与无头预览、长文生成、批量 PDF 抽取）** 为例：
1. **AI 生成图表 / 聚类 / 合成长文**：拆为 `预扣额度 → 调 OpenRouter 生成 → 写入 Draft → 布局自检 → 自动修图（如需） → 失败精准退额` 多步 Durable Workflow，每步进度通过 Realtime Stream（Trigger.dev）或自建 WS（DBOS）实时推给画布在线成员。
2. **Draft 人工审阅闭环**：提交 Draft 后进入 `Waitpoint` 挂起（零算力费）；若人类点「打回修改并附意见」，直接唤醒同一个 Workflow 带着上下文继续迭代，不再从零重算！
3. **无头渲染 `render_board_preview` & 大 PDF 导入**：从主 Bun 协同服务剥离到独立 Worker 执行，防止 OOM 影响在线多人 WebSocket 连接。

---

## 5. 选型收敛：待确认的 4 个决策问题（Grill Me）

为把这份横向调研进一步收敛为「最终选型定案 + 架构接入方案」，需确认以下 4 个边界：
1. **首要落地载体**：优先作为 **Whiteboard AI 能力升级底座**（兼顾后续通用），还是面向未来**全新独立 AI Agent 产品**，或现阶段仅归档做技术储备？
2. **托管 vs 自托管偏好**：接受低成本云托管（$5～$20/月，换零运维与顶配 AI 体验），还是强偏好零三方月费的自托管路线？
3. **最核心 AI 优化诉求**：全栈组合（长耗时多步 + 流式续连 + 人工审批暂停 + 重任务隔离），还是聚焦多租户限流/防重扣费，或纯离线批处理？
4. **语言栈约束**：纯 TypeScript/Bun/Node 生态为主，还是未来会深度混合 Python AI 生态？
