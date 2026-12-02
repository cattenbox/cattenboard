# Cattenbox Whiteboard 多人实时协同与人机协作 Harness 产品需求文档（PRD）

| 项目 | 内容 |
| --- | --- |
| **文档版本** | **v1.0**（经两轮 Grill Me 确认需求基线） |
| **产品名称** | Cattenbox Whiteboard（仓库：`milkrong/whiteboard`） |
| **战略定位** | 面向知识工作者的**「多人实时协同画布 + 长文双屏 + Visual Harness for AI Agents」** |
| **参考基线** | 竞品调研 [benchmark-univer.md](benchmark-univer.md) · 现状盘点（基于 `whiteboard` 仓库只读盘点，React 19 + Konva 10 + TipTap v3 + Bun/Hono + Neon PostgreSQL + Clerk Org + MCP + Creem） |
| **文档定位** | 落地型 PRD（供技术架构拆解、UI 设计、研发实施与 QA 验收直接使用） |
| **归档路径** | `docs/prd-multiplayer-ai-harness.md` |
| **编写日期** | 2026-12-01 |

---

## 1. 需求确认决策摘要（Decision Log）

以下 8 项核心产品与架构边界已经过两轮需求确认锁定，本文档所有设计均以此为准：

| 维度 | 已确认方案 | 核心理由 |
| --- | --- | --- |
| **协同对象范围（MVP）** | **画布（Konva）+ 分屏文章（TipTap）+ 图钉评论全量实时协同**（含在线头像、实时光标、他人选区高亮、视口跟随） | 画布与长文分屏是 Cattenbox 核心卖点，且当前文章无乐观锁存在静默覆盖风险；TipTap 原生支持 Yjs，一次拉齐体验最完整 |
| **实时底座与离线策略** | **自建 Yjs + Bun 原生 WebSocket** 内嵌于现有 Bun/Hono 单服务 + PostgreSQL 持久化 + 浏览器端**短时断网重连自动合并** | 零新增三方实时 SaaS 账单、数据 100% 留在自有 Neon PostgreSQL，兼容 Railway/Dokploy 单容器部署，接口层预留未来 Redis 水平扩容抽象 |
| **权限与协作者模型** | **组织内 RBAC（`Owner / Editor / Commenter / Viewer`）+ 按画板邀请外部协作者 + 分级分享链接（均需登录校验）** | 既解决当前 Clerk 组织内全员同权问题，又支持跨组织邀请共创，同时规避匿名写入带来的垃圾内容与风控成本 |
| **多人同编体验基线** | **个人作用域 Undo** + **图元属性级合并与选中态高亮** + **超并发编辑上限平滑降级为只读围观（不踢人）** | 避免误撤他人操作、避免整板加锁阻塞并发，并通过无破坏降级保护编辑内容与商业化转化体验 |
| **核心对标 Univer 能力** | **人机协作 Harness**：AI / MCP **隔离草稿分支（Draft → 视觉 Diff → Merge）** + **MCP 排版自检 / 截图回传（Verify & Fix）** + **官方 Agent Skill** | 顺着 Whiteboard 现有 MCP Server（8 工具）+ OpenRouter AI 优势拉出代差，彻底解决 AI 直接写坏多人画布与图表重叠溢出痛点 |
| **Draft 默认触发策略** | **外部 MCP 写操作**与**多人在线时的站内 AI 大改动**默认写入 Draft 审阅合并；**单人独享画板**可选直接写入主画板（附一键撤回） | 兼顾多人协作/外部 Agent 的绝对安全与单人独享时的极致流畅度 |
| **商业化权益分级** | 借鉴 Univer「只读访客免费」：**Free** = 每板最多 **3 名并发实时编辑者** + **无限只读访客** + **1 活跃 Draft**；**Premium** = 无限实时编辑者 + 完整 RBAC/外部邀请 + 无限并行 Draft + 完整操作级历史 | 不以只读人头阻碍分享传播，在真实团队深度协同与高频 AI 提案处自然引导 Creem Premium 转化 |
| **战略边界（不做）** | 不做匿名免登录编辑、不做 Excel/Word/PPT/PDF 原生编辑器、不做长时间全离线 App | 保持轻量高审美的画布+长文产品锋利度，避免陷入 Univer 的重 Office SDK 泥潭 |

---

## 2. 背景、目标与非目标

### 2.1 现有基线与核心痛点

基于对 `whiteboard` 仓库的只读盘点，当前产品已具备成熟的 React 19 + Konva 10 无限画布（12 种数据结构）、TipTap v3 富文本分屏、OpenRouter AI、8 工具 MCP Server、Clerk Organization 工作区、图钉评论、50 版本快照与 Creem 支付；但进入多人团队协同与深度 AI 协作阶段面临 4 个核心瓶颈：

1. **多人同时编辑不可用**：`boards.snapshot` 整包覆盖加 `revision` 乐观锁导致多人同编频繁弹出 `409 Conflict` 阻断；`articles` 无版本锁导致并发编辑静默互相覆盖。
2. **缺少协同感知与权限治理**：同组织成员全员同等读写删权限，无法按画板邀请外部伙伴共同编辑；图钉评论依赖手动刷新，无在线光标与实时动态。
3. **AI / MCP 写操作直接污染主画布**：外部 Claude/Cursor/Codex 通过 MCP 或多人在线时触发站内 AI 生成图表/聚类/改写，缺乏隔离评审机制，容易打乱人类已排好的结构，且 MCP 无法感知节点重叠或文字溢出。
4. **商业化缺少协作维度杠杆**：Creem 计费目前仅绑定 AI 次数，团队协作与高阶权限尚未形成清晰的分层价值阶梯。

### 2.2 产品目标（Goals）

- **G1 · 丝滑的全栈实时多人协同**：实现画布图元、分屏文章与图钉评论的亚秒级（局域网/正常公网 < 150ms）实时同步与在线感知，彻底消除 409 冲突阻断与文章静默覆盖。
- **G2 · 清晰可控的多级权限边界**：在 HTTP API 与 WebSocket 房间双层强制执行 `Owner / Editor / Commenter / Viewer` 权限，支持单板外部邀请与分级链接分享。
- **G3 · 差异化人机协作体验（Visual Harness）**：落地 Git 风格的 **AI Draft → 视觉 Diff → Review & Merge** 工作流与 **MCP 排版自检闭环**，让人与外部 AI Agent 在同一工作区安全共创。
- **G4 · 平滑兼容既有资产与计费**：100% 兼容存量单人画板数据、只读公开分享页、无登录本地试用模式、既有 8 个 MCP 工具及 Creem 支付体系。

### 2.3 非目标（Non-Goals）

- 不支持未登录匿名用户编辑画布或文章（匿名用户仅可浏览已开启公开分享的只读页面）。
- 不构建 Excel 公式引擎、Word 分页排版、原生 PPT/PDF 编辑器或 B2B 嵌入式 Office SDK。
- 一期不做长时间离线工作模式（仅保证短时断网重连合并，不承诺跨天离线多端编辑）。
- 一期不引入 Liveblocks/PartyKit 等三方付费协同托管服务，也不强制引入独立 Redis 集群（代码层预留发布订阅接口抽象，便于未来多实例扩容）。

---

## 3. 核心模块 M1：全量实时多人协同引擎（P0）

### 3.1 系统协同架构

```mermaid
flowchart LR
    subgraph Clients["多端协作者 (React 19 + Konva 10 + TipTap v3)"]
        C1["编辑者 A (Canvas + Split Article + Comments)"]
        C2["编辑者 B (Canvas + Split Article + Comments)"]
        C3["只读访客 / Commenter (不占编辑席位)"]
    end

    subgraph Server["现有 Bun + Hono 单容器服务"]
        AUTH["鉴权与准入层\n(Clerk JWT / WS Ticket + RBAC + 席位配额检查)"]
        ROOM["Yjs Room Manager (Bun 原生 WebSocket)\n- Board Y.Doc (shapes Y.Map + meta)\n- Article Y.Doc (TipTap Y.XmlFragment)\n- Awareness (光标/选区/视口/在线状态)\n- Comment Realtime Broadcast"]
        PERSIST["节流持久化与投影器\n- 增量追加 board_yjs_updates\n- 定时压缩 Yjs State Snapshot\n- 同步回写 boards.snapshot JSONB\n  与 articles.content (保持读路径兼容)"]
    end

    subgraph Storage["Neon PostgreSQL + S3"]
        DB["PostgreSQL (Drizzle)\nboards / articles / board_comments /\nboard_yjs_docs / board_members / board_drafts"]
        S3["S3 / 文件存储 (图片/PDF/视频)"]
    end

    C1 <-->|WSS 二进制 Yjs Update + Awareness| AUTH --> ROOM
    C2 <-->|WSS 二进制 Yjs Update + Awareness| AUTH
    C3 <-->|WSS 只读订阅 / 评论事件| AUTH
    ROOM --> PERSIST --> DB
    C1 -.->|静态媒体上传/读取| S3
```

### 3.2 画布（Konva）实时协同规格

1. **图元级 CRDT 数据模型（告别整包 JSONB 覆盖）**：
   - 将原 `BoardSnapshot.shapes[]` 映射为 `Y.Map<shapeId, Y.Map<propKey, value>>`（配合有序 Z-Order 索引或 Fractional Indexing 排序键），实现**图元级与属性级无冲突并发合并**。
   - 复合动作必须包裹在单次 `ydoc.transact()` 事务中：例如拖动 `Frame` 连带框内子元素移动、成组/解组、删除图形并解绑关联 `connector`、批量粘贴，确保对端不会看到“框动了、字留在原地”的撕裂帧。
2. **高频操作流畅度与冲突规则**：
   - 拖拽位移、缩放、画笔绘制采用客户端本地 60fps 乐观渲染 + **30～50ms 节流广播**；拖拽结束立即刷出最终坐标。
   - 多人同时编辑同一图形不同属性（如 A 改位置、B 改文字或颜色）自动合并；改同一属性采用属性级 LWW，并在该图形外围显示他人彩色选区框与姓名标签，自然减少碰撞。
   - **连线实时重算**：任一协作者移动绑定图形时，所有端的 `connector` 正交避障路径依据最新坐标自动重算。
3. **个人作用域 Undo / Redo**：
   - 使用 Yjs `UndoManager` 仅追踪当前客户端 `origin` 产生的事务——按 `Cmd/Ctrl+Z` **只撤销自己的操作，绝不误撤其他协作者的改动**。
   - 保留现有 `src/App.tsx` 的无登录本地降级路径：未登录本地试用时不连 WebSocket，仍使用内存 `Y.Doc` 保持统一代码路径。

### 3.3 分屏文章（TipTap v3）与图钉评论实时协同

1. **分屏文章（TipTap v3）**：
   - 为每篇关联文章建立对应 `Y.Doc`（`Y.XmlFragment`），接入 `@tiptap/extension-collaboration` 与 `@tiptap/extension-collaboration-cursor`（多色输入光标与姓名气泡）。
   - 彻底解决当前 `articles` 无乐观锁静默覆盖的问题；画布卡片上显示的文章标题/摘要在文章保存投影时同步刷新到所有在线成员的画布。
   - **双向联动原子性**：画布选区发送到文章、文章选区转画布图表均作为标准 Yjs 事务写入，所有在线成员实时可见。
2. **图钉评论（`board_comments`）实时同步**：
   - 评论创建、线程回复、表情反应（`👍 🎯 💡 ❤️`）、Resolve/Reopen、删除仍由 REST API 校验权限落库，成功后通过同一画板 WebSocket Room 广播增量事件，所有在线端毫秒级更新图钉与评论抽屉，不再依赖刷新。

### 3.4 在线感知（Presence）与视口跟随

| 能力 | 交互与产品要求 |
| --- | --- |
| **顶栏在线头像栈** | 顶栏右岛展示当前画板在线成员头像（最多平铺 4 个，超出折叠 `+N` 浮层列表），区分显示「编辑者」「评论者」「只读访客」徽章；当前有 AI Agent 通过 MCP 操作 Draft 时，同样展示专属 **Agent 徽章** |
| **实时彩色光标** | 每位在线编辑者分配稳定且符合深浅色主题对比度的专属色，展示平滑插值光标 + 姓名胶囊；静止 10 秒后淡出减少视觉噪点 |
| **选区高亮与编辑提示** | 他人选中任意图形或正在输入文本/便签时，对应图形外圈显示该成员专属色虚线/实线框 + 右上角姓名小标签 |
| **视口跟随（Follow）** | 点击顶栏任意在线成员头像即可进入「跟随模式」（画布四周显示温和色框与「正在跟随 XXX · 点击退出」胶囊），自动同步对方的平移与缩放；本地一旦拖拽或滚轮缩放即自动退出跟随 |

### 3.5 存量数据懒迁移、持久化投影与短时断网重连

1. **存量画板零停机懒迁移**：老画板首次有用户连接 WebSocket Room 时，服务端从既有 `boards.snapshot` JSONB 自动初始化 `Y.Doc` 基准态并写入 `board_yjs_docs`；无需一次性停服全库刷数。
2. **向后兼容投影回写**：Room Manager 按防抖周期（如 3 秒无新更新，或房间全员离开时立即）将最新 `Y.Doc` 状态投影回写到 `boards.snapshot` 与 `articles.content`（同步维护 `revision` 递增），确保现有只读公开页（`/public/boards/:shareId`）、SEO/OG 注入、全文搜索与现有 REST 读取接口 100% 无缝兼容。
3. **短时断网重连自动合并**：
   - 客户端检测 WebSocket 断开后，顶栏展示温和黄色状态胶囊（「连接暂时中断，本地改动将在重连后自动同步」），本地继续在内存 `Y.Doc`（辅以短时 IndexedDB 缓冲防意外刷新）允许编辑，并执行指数退避自动重连。
   - 重连成功后 Yjs 自动交换 State Vector 完成无损增量合并；若重连时发现权限已被撤销或超出免费并发上限，**保留本地未同步内容并弹窗引导「导出 JSON 备份」或「另存为个人副本」**，绝不静默丢弃用户心血。

---

## 4. 核心模块 M2：权限模型（RBAC）、外部邀请与分级分享（P0）

### 4.1 角色权限矩阵

权限校验**必须在服务端 HTTP 路由与 WebSocket 握手/消息层双端强制执行**，前端 UI 隐藏仅作辅助。

| 能力项 | Owner（所有者/组织管理员） | Editor（编辑者） | Commenter（评论者） | Viewer（只读访客） |
| --- | :---: | :---: | :---: | :---: |
| 查看画布、文章、历史版本列表 | ✅ | ✅ | ✅ | ✅ |
| 实时编辑画布与分屏文章 | ✅ | ✅ | ❌ | ❌ |
| 发起/回复/解决图钉评论 | ✅ | ✅ | ✅ | ❌ |
| 触发站内 AI 能力 | ✅ | ✅ | ❌ | ❌ |
| 创建 AI / MCP 草稿（Draft） | ✅ | ✅ | ❌ | ❌ |
| 审阅并合并 / 打回 Draft | ✅ | ✅（可配置仅 Owner） | ❌ | ❌ |
| 恢复历史版本（Version Restore） | ✅ | ✅ | ❌ | ❌ |
| 邀请外部协作者、管理分级分享链接 | ✅ | ❌ | ❌ | ❌ |
| 删除画板 / 转移所有权 | ✅ | ❌ | ❌ | ❌ |
| **是否占用并发编辑席位** | **占用** | **占用** | **不占用** | **不占用** |

### 4.2 权限来源与优先级（防越权红线）

- **遵循 Univer「复制链接不等于自动放权」原则**：普通画板 URL（`/boards/:id`）仅对已有权限的组织成员或受邀外部协作者开放；外部人员只有通过明确的**单板邀请**或**已启用的分级分享链接**才能获得对应权限。
- **权限解析顺序**：`单板显式协作者权限（board_members）` > `Clerk 组织角色默认权限（org:admin → Owner，org:member → Editor，支持工作区默认角色配置）` > `分级分享链接权限（board_share_links）`。
- **登录强校验**：
  - `Viewer` 公开只读链接：延续现有体验，支持免登录浏览；
  - `Commenter` / `Editor` 分享链接与外部邮箱邀请：**强制要求先完成 Clerk 登录**，登录后再按链接级别授予对应实时房间权限，严禁匿名编辑。
- **实时权限生效**：当 Owner 撤销某人权限、降级为 Viewer 或重置分享链接时，服务端立即向对应 WebSocket 连接下发 `permission_downgraded` / `access_revoked` 指令，前端平滑切换至只读态或退出提示。

### 4.3 并发编辑席位准入与平滑降级规则

- 房间仅对实际持有写权限且处于活跃连接状态的 `Owner / Editor` 计数（同一用户开多个浏览器标签页按 **1 名编辑者** 去重计席位！）。
- `Viewer`、`Commenter` 与 AI Agent（写 Draft）均**不占用并发编辑席位**。
- 当 Free 工作区单板已达 **3 名并发实时编辑者**上限，第 4 位有编辑权限的成员进入时：
  1. 正常进入画板，看到实时光标、实时画布与文章变化；
  2. 自动以**「临时只读围观模式」**运行（不踢出页面），顶栏展示清晰温和横幅：「当前已有 3 位成员正在协同编辑（Free 版上限），你正处于只读围观模式 · [升级 Premium 解锁无限并发]」；
  3. 当任一活跃编辑者离开释放席位后，顶栏自动提示「当前已有空位 · [切换为编辑模式]」，一键无缝恢复编辑。

---

## 5. 核心模块 M3：人机协作 Harness（对标 Univer 核心差异化 · P0）

### 5.1 核心架构：隔离草稿分支（Draft → 视觉 Diff → Merge）

```mermaid
flowchart LR
    subgraph Producers["AI 与 Agent 写入口"]
        MCP["外部 Agent (Claude / Codex / Cursor / Orca)\n经 MCP Server + 官方 Skill"]
        AI_IN["站内 OpenRouter AI\n(生成图表 / 便签聚类 / 合成或改写文章)"]
    end

    subgraph Policy["路由策略判断"]
        RULE{"是否走隔离 Draft?"}
    end

    subgraph DraftFlow["Worktree Draft 审阅工作流"]
        CREATE["创建隔离 Draft (board_drafts)\n克隆当前主画板/文章快照基准"]
        VERIFY["自动排版与渲染自检 (Verify & Fix)\n- check_board_layout (重叠/溢出/孤立连线)\n- render_board_preview (返回预览图)"]
        REVIEW["主画板顶栏实时提示「待审阅提案」\n开启画布/文章视觉 Diff 覆层\n🟢新增 · 🟡修改 · 🔴删除"]
        DECIDE{"人类审阅决策"}
        MERGE["一键 Merge (单次 Yjs 事务合入主分支)\n自动写入带 Agent 署名的版本历史"]
        REJECT["打回补充意见 (返回给 Agent/重新生成)\n或 直接丢弃 Draft"]
    end

    MAIN["主画板 / 主文章 (Y.Doc)"]

    MCP -->|默认强制进 Draft| RULE
    AI_IN -->|多人在线默认进 Draft;\n单人独享可选直写| RULE
    RULE -->|进 Draft| CREATE --> VERIFY --> REVIEW --> DECIDE
    DECIDE -->|通过/部分勾选合并| MERGE --> MAIN
    DECIDE -->|打回或丢弃| REJECT
    RULE -->|单人直写模式| MAIN
```

### 5.2 Draft 默认触发规则与生命周期

| 触发来源 | 单人独享画板（仅 1 人在线） | 多人实时协同（≥ 2 人在线） |
| --- | --- | --- |
| **外部 MCP Agent 写操作**（`create_diagram_board` 除外，新建空板可直接生成；对已有画板/文章修改） | **默认进 Draft**（支持用户在 API Token 级勾选「允许信任的 Agent 直写」） | **强制进 Draft**（防止打断多人实时编辑） |
| **站内 AI 大改动**（AI 生成图表、便签聚类重排、画布合成文章、整篇文档生成） | **默认允许直接写入主画板（附顶部「一键撤回」Toast）**，也支持用户在偏好设置切为「一律先预览 Draft」 | **默认进 Draft**，由发起者或 Owner 审阅后合入主画板 |
| **站内轻量局部 AI**（文章划词改写 `optimize-selection`） | 沿用现有行内对比预览 `ArticleRewritePreview` | 沿用现有行内对比预览 |

**Draft 生命周期状态**：`editing`（Agent 正在编辑与自检）→ `ready_for_review`（提交审阅，实时推送给在线成员）→ `merged` / `changes_requested` / `discarded`。

### 5.3 画布与文章视觉 Diff 审阅体验

1. **画布视觉 Diff 覆层（Canvas Visual Diff）**：
   - 打开某个 Draft 审阅时，画布顶部切换为「Draft 审阅模式条」（显示提案标题、来源 Agent/发起人、变更统计 `+12 新增 · ~4 修改 · -2 删除`、审阅按钮）。
   - **视觉高亮规则**：
     - 🟢 **新增元素**：绿色描边 + 右上角 `+` 微标；
     - 🟡 **修改元素**：琥珀色描边，点击或悬停弹出微型对比卡（显示改动前/后的文案或位置虚影）；
     - 🔴 **删除元素**：红色半透明虚线框保留原位展示，直观看到即将移除的内容；
     - 未改动背景元素略微降低不透明度，焦点瞬间聚焦到差异区域，并支持左侧变更清单逐条点击定位视口。
   - **支持整体 Merge 或按模块/元素取消勾选后部分 Merge**；合并后若不满意，仍可在版本历史中一键回滚。
2. **文章视觉 Diff 视图**：
   - 分屏文章切换为行内红删/绿增 Diff 视图（类似 GitHub Rich Diff），支持逐块接受或整篇合并。
3. **三方合并冲突处理**：
   - 若 Draft 生成后到审阅合并前，主画板其他无关区域已被人类编辑，Merge 时按 `shapeId` 自动三方无冲突合入（以单次 Yjs 事务写入，在线所有人实时看到新内容）；
   - 若**同一个 `shapeId`** 在 Draft 与主画板均被修改，在 Diff 清单标红提示「冲突」，由审阅者二选一「保留主画板版本」或「采用 Draft 提案」。

### 5.4 MCP 排版自检闭环（Verify & Fix）与官方 Agent Skill

向后兼容现有 `server/routes/mcp.ts` 的 8 个工具，扩展以下 **AI Harness 工具集**：

| 新增 MCP 工具 / 能力 | 功能规格 | 解决的核心痛点 |
| --- | --- | --- |
| **`create_draft` / `update_draft` / `list_drafts` / `submit_draft`** | 允许外部 Agent 在隔离 Draft 上执行新增/修改/删除图形与文章段落，填写变更摘要后提交人类审阅 | 替代直接改主画板，让 Claude/Codex/Orca 像提 PR 一样改白板 |
| **`check_board_layout`** | 服务端结构化排版引擎静态检查 Draft 或画板，返回精准问题列表（含 `shapeId` 与修复建议）：<br>1. **节点重叠检测**（AABB 边界相交面积 > 阈值）；<br>2. **文本溢出检测**（估算字符渲染宽高超出图形/便签边界）；<br>3. **画框越界检测**（归属 `frameId` 的子元素超出 Frame 范围）；<br>4. **孤立/断头连线与极端纵横比检测** | 对标 Univer `text-off-page` 校验，让 Agent 改完立刻看到结构问题并自我修正 |
| **`render_board_preview`** | 将指定画板或 Draft 在服务端无头渲染为轻量 PNG 缩略图（或聚焦区域裁剪图）返回给多模态 Agent | 让具备视觉能力的大模型 Agent 真正“睁眼看图”，检查美学与层次后再提交审阅 |
| **官方 `cattenbox-whiteboard` Agent Skill** | 提供标准化 `SKILL.md`（对标 Univer `npx skills add`），教导 Claude Code / Codex / Cursor / Orca 按 **`read_board → create_draft → edit → check_board_layout → render_board_preview → fix → submit_draft`** 标准闭环工作，并在完成时返回可直接点击审阅的 Draft 链接 | 极大降低外部 Agent 接入与调教门槛，形成生态传播飞轮 |

### 5.5 操作级版本溯源（Human vs Agent）

升级现有 `board_versions` 与 `VersionHistoryDrawer.tsx`：
- 每次自动/手动检查点及 **Draft 合并事件**，额外记录 `actorType`（`human` / `ai_builtin` / `mcp_agent`）、`actorName`（成员姓名或 API Token/模型名）、`changeSummary`（如 `+8 节点 · ~2 修改`）。
- 用户在版本历史抽屉中一眼区分“谁（人或哪个 Agent）在何时改了什么”，并支持先触发视觉 Diff 预览再安全恢复。

---

## 6. 核心模块 M4：商业化权益矩阵与 Creem 改造（P0）

借鉴 Univer「**只读访客免费、按协作容量与高阶能力变现**」的增长友好定价原则，无缝扩展现有 Creem 订阅体系（兼容 Clerk Billing）：

| 权益维度 | Free（免费版） | Premium（订阅版） | Extra Credits Pack（既有加量包） |
| --- | --- | --- | --- |
| **每板并发实时编辑者** | 最多 **3 人**（第 4 人自动平滑降级只读围观） | **无限** | 不改变协作席位 |
| **只读访客与公开分享** | **无限**（不占编辑席位） | **无限** | — |
| **分享与权限能力** | 公开只读链接 + 登录态公开评论 | **完整 4 级 RBAC + 单板外部协作者邀请 + 可编辑/限时分享链接** | — |
| **AI / MCP 隔离草稿（Draft）** | 每板最多 **1 个活跃 Draft**（支持审阅合并与排版自检） | **无限并行 Draft**（支持多 Agent 同时提案对比） | — |
| **版本历史与溯源** | 最近 **10 个**检查点恢复 | 完整 **50+ 个**检查点 + Human/Agent 溯源与 Diff 对比 | — |
| **AI 生成额度** | 10 次免费（沿用既有） | 无限（沿用既有） | +20 次（沿用既有） |

**非破坏性升级引导原则**：
- 绝不在用户编辑中途强行中断或丢失数据；
- 仅在 4 处自然高意图节点展示温和升级卡：① 第 4 位编辑者进入 Free 画板（降级只读横幅）；② Free 用户点击「邀请外部编辑者 / 开启可编辑链接」；③ Free 画板已有 1 个未处理 Draft 时尝试新建第 2 个；④ 浏览超过 10 个版本前的历史记录。

---

## 7. UI/UX 交互新增点与设计约束

所有新增界面必须严格遵循现有 `DESIGN.md`（Notion 的清晰度 + FigJam 的亲和力、Geist Variable 字体、毛玻璃浮层、6 套强调色、深浅色双主题、WCAG 2.1 AA 对比度）并同步补全 `src/i18n.ts` 中英双语文案：

1. **顶栏右岛协同区**：新增在线头像栈（含角色微标与 AI Agent 活跃指示）、点击进入「跟随模式」的视口边框提示条、网络断开/重连状态微胶囊。
2. **画布多端感知层**：高辨识度防撞色协作者光标与姓名胶囊、他人选区彩色高亮框与角标、只读围观模式下的顶部柔和横幅（隐藏写入工具栏，保留缩放/抓手/复制/导出/评论能力）。
3. **升级版「分享与协作者」弹窗**：拆分为 2 个清晰 Tab——「协作者管理」（组织默认权限 + 邮箱邀请外部协作者 + 角色下拉切换）与「链接分享」（支持按需开关只读 / 仅评论 / 可编辑链接 + 过期时间 + 一键重置）。
4. **Draft 审阅抽屉与视觉 Diff 顶栏**：顶栏待审阅角标 → 展开 Draft 列表（显示来源 Agent/成员、布局自检通过状态徽章）→ 画布进入绿/黄/红 Diff 覆层与底部浮动审阅操作栏（`一键合并` / `打回修改` / `丢弃`）。
5. **版本历史抽屉升级**：每条版本记录增加 Human / Agent 徽章与变更数量摘要，支持「与当前版本对比 Diff」后再恢复。

---

## 8. 分阶段实施路线与团队拆解建议

按依赖关系与风险收敛原则拆分为 **3 个可独立上线验收的里程碑**：

### Phase 1 · 全量实时多人协同底座 + RBAC 与分级分享（核心上线）
- **后端 & 数据层**：设计并迁移 `board_yjs_docs` / `board_yjs_updates` / `board_members` / `board_share_links`；在现有 `Bun.serve` 挂载原生 WebSocket 协同 Room Manager（含鉴权、RBAC 强校验、Free 3 人席位计数与平滑降级、节流投影回写 `boards.snapshot` 与 `articles.content`、老画板懒迁移、评论实时广播）。
- **前端协同层**：将 Konva 画布状态改造为 Yjs `Y.Map` 驱动（个人 `UndoManager`、原子事务、拖拽节流、连线联动）；接入 TipTap v3 Yjs 协同与多色光标；实现 Presence（头像栈、光标、选区高亮、Follow 模式）与短时断网重连提示。
- **权限与计费**：落地 4 级 RBAC、新版分享与协作者邀请弹窗、Creem 协作权益卡点与平滑降级横幅。

### Phase 2 · AI / MCP 隔离草稿分支（Draft → 视觉 Diff → Merge）与操作溯源
- **Draft 引擎**：新增 `board_drafts` 表与状态机；实现主画板/文章快照克隆、图元级三方合并（冲突检测与单事务合入 Yjs）；接入多人在线站内 AI 默认走 Draft 与单人直写偏好开关。
- **视觉 Diff UI & 版本溯源**：实现画布绿/黄/红视觉 Diff 覆层、文章行内 Diff 对比、Draft 审阅栏、以及 `board_versions` 的 Human vs Agent 溯源标注。

### Phase 3 · MCP 排版自检闭环（Verify & Fix）与官方 Agent Skill
- **MCP Harness 扩展**：新增 Draft MCP 工具集、`check_board_layout`（重叠/文本溢出/画框越界/孤立连线检测）与 `render_board_preview`（无头缩略图渲染回传）。
- **开发者生态**：发布官方 `cattenbox-whiteboard` Agent Skill，更新 `README.md` / `CLAUDE.md` 与 `ApiTokensModal.tsx` 接入指引。

---

## 9. 上线验收标准（Acceptance Criteria，共 20 项）

#### A. 实时多人协同与性能（Phase 1）
- [ ] **AC-01（画布实时同编）**：3 名用户同时打开同一画板并发拖拽图形、修改便签文本、新增正交连线与移动 Frame，彼此同步延迟 **< 150ms**，无图形撕裂、不触发 `409 Conflict`。
- [ ] **AC-02（分屏文章实时同编）**：2 名用户在右侧分屏编辑器同时编辑同一篇文章的不同/相邻段落，均实时可见对方光标与文字变更，无内容丢失或静默覆盖。
- [ ] **AC-03（图钉评论实时推送）**：用户 A 新增图钉评论、回复或点击 Resolve，用户 B 无需刷新页面即可在 1 秒内看到实时更新。
- [ ] **AC-04（个人作用域 Undo）**：用户 A 与 B 交替修改画布后，用户 A 按 `Cmd/Ctrl+Z` 仅撤销 A 自己的最后一步操作，B 的修改完全不受影响。
- [ ] **AC-05（Presence 与 Follow）**：顶栏正确展示在线头像与角色；画布实时显示彩色光标与他人选区框；点击头像进入 Follow 模式同步视口，本地缩放/拖拽立即优雅退出。
- [ ] **AC-06（短时断网重连合并）**：模拟客户端断网 60 秒期间继续编辑画布与文章，恢复联网后本地改动与服务端同时期的他人改动自动无损合并。
- [ ] **AC-07（存量数据与无登录模式兼容）**：历史单人老画板首次打开无损懒迁移至 Yjs，图形/连线/图片/PDF/文章引用完整；未配置 Clerk 的无登录本地编辑器与只读公开分享页零回归。

#### B. 权限治理（RBAC）与商业化准入（Phase 1）
- [ ] **AC-08（前后端双层 RBAC 硬校验）**：`Viewer` 与 `Commenter` 即使直接构造 HTTP 请求或 WebSocket Yjs Update 报文，服务端也必须明确拒绝写入。
- [ ] **AC-09（外部邀请与分级链接）**：Owner 成功通过邮箱邀请非组织成员并指定角色；可编辑/仅评论分享链接未登录访问时强制引导登录；Owner 重置链接或降权后，在线连接立即生效降级。
- [ ] **AC-10（Free 并发席位与平滑降级）**：Free 工作区单板已有 3 名独立账号实时编辑时（同一人多标签不重复计数），第 4 位编辑者进入自动平滑降级为「只读围观」不踢人、不丢数据；第 5 位 `Viewer` 访客可无限加入；前 3 人中任一人离开后第 4 人可一键切回编辑。
- [ ] **AC-11（Premium 权益解锁）**：Creem Premium 订阅用户不受 3 人并发编辑与 1 个活跃 Draft 限制，完整解锁外部协作者邀请、可编辑链接与全部版本历史。

#### C. 人机协作 Harness：Draft → Diff → Merge（Phase 2）
- [ ] **AC-12（隔离保护主画板）**：外部 MCP Agent 修改已有画板或多人在线时触发站内 AI 生成图表/聚类，均自动写入隔离 Draft，主画板内容在人类确认前**纹丝不动**。
- [ ] **AC-13（单人流畅模式）**：单人独享画板开启直写偏好时，站内 AI 可直接写入主画板并提供顶部一键撤回；外部 MCP 写操作仍默认受 Draft 保护。
- [ ] **AC-14（画布与文章视觉 Diff）**：打开 Draft 审阅时，画布清晰高亮 🟢新增 / 🟡修改 / 🔴删除，文章清晰展示行内增删对比；支持逐条定位与打回/丢弃。
- [ ] **AC-15（三方合并与冲突解决）**：Draft 审阅期间人类在主画板编辑了其他区域，点击 Merge 后无冲突项自动以单次 Yjs 事务合入并实时广播给全部在线成员；同一元素冲突时正确提示人工二选一。
- [ ] **AC-16（Human vs Agent 版本溯源）**：Draft 合并后自动在 `board_versions` 生成带 Agent 名称与变更统计的检查点，支持随时一键回滚。

#### D. MCP 排版自检闭环与安全（Phase 3）
- [ ] **AC-17（布局冲突自动检出）**：向 Draft 故意写入重叠矩形、超长溢出文字或超出 Frame 的子元素，调用 `check_board_layout` 准确返回对应 `shapeId` 与问题类型。
- [ ] **AC-18（无头预览图回传）**：调用 `render_board_preview` 成功返回当前 Draft 的清晰 PNG 缩略图，无 SSRF 或敏感跨租户泄露。
- [ ] **AC-19（官方 Agent Skill 端到端闭环）**：在外部 Agent（如 Claude Code / Codex / Orca）加载官方 Skill，完成一次「读取画板 → 创建 Draft → 生成架构图 → 排版自检修复 → 提交审阅链接 → 人类点击 Merge」全链路跑通。
- [ ] **AC-20（深浅色、双语与无障碍）**：所有新增协作与 Diff 组件完整支持深/浅主题、中/英双语切换，且符合 `DESIGN.md` 对比度与键盘可访问规范。

---

## 10. 风险清单与缓解措施

| 风险点 | 潜在影响 | 缓解措施 |
| --- | --- | --- |
| **Yjs 增量日志无限膨胀与 PostgreSQL 写放大** | 房间加载变慢、Neon 计算与存储成本飙升 | 服务端按 3 秒防抖合并写库，每累积 N 条增量或房间关闭时执行 `Y.encodeStateAsUpdate` 定期压缩（Compaction），并异步投影更新 `boards.snapshot` |
| **Konva 画布大对象高频拖拽造成广播风暴** | 多人同拖时帧率下降或客户端卡顿 | 拖拽中坐标广播节流至 30～50ms；大尺寸图片/PDF 资源继续走独立文件 URL（`board_files`/S3），绝不把二进制/Data URL 塞进 `Y.Doc` |
| **Railway / Dokploy 单容器重启或未来水平扩容** | 重启瞬间 WebSocket 断连；多实例部署时房间分裂 | 1. 客户端内置指数退避自动重连 + State Vector 自动补齐，重启对用户几乎无感；<br>2. Room Manager 抽象出 `RoomBus` 接口，单实例走进程内广播，未来扩容零改造接入 Redis Pub/Sub |
| **长连接 WebSocket 中 Clerk JWT 过期** | 编辑 1 分钟后鉴权失效导致静默断连或越权残留 | 握手采用短期一次性 WS Ticket（由已鉴权 HTTP 接口签发）建立会话，会话内通过心跳定期校验权限撤销表与房间成员有效性，而非依赖短寿命 JWT 持续续签 |
| **AI Draft 审阅增加单人操作摩擦** | 单人使用时觉得多点一次 Merge 太繁琐 | 严格落实 5.2 节分流规则：单人独享画板站内 AI 默认直写附一键撤回，仅对外部 MCP 写操作与多人协同场景强制走 Draft 保护 |
