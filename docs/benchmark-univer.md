# Univer（univer.ai）竞品调研与 Whiteboard 产品对标分析

| 项目 | 内容 |
| --- | --- |
| **分析日期** | 2026-12-01 |
| **对标对象** | **Univer**（`https://univer.ai`，DreamNum 团队出品，GitHub 32.2k+ Stars） |
| **己方产品** | **Cattenbox / Infinite Whiteboard**（详见 [PRODUCT.md](../PRODUCT.md) 与 [prd-multiplayer-ai-harness.md](prd-multiplayer-ai-harness.md)） |
| **核心目的** | 为 Whiteboard 引入**实时多人编辑**做前置规划，并系统拆解 Univer 除多人编辑外值得对标的高杠杆产品能力 |

---

## 1. Univer（univer.ai）产品全景拆解

Univer 已从早期的在线电子表格引擎（Luckysheet 继任者）全面升级为 **「Office SDK + 开源 Univer Workspace + The Office Harness for AI Agents」** 三位一体的协同办公平台：

1. **多形态统一运行时（One Runtime / `.univer`）**：
   - 包含 7 大内容引擎：**Sheets**（电子表格）、**Docs**（现代块级 + 分页文档）、**Slides**（演示文稿）、**Canvases**（无限画布：流程图、思维导图、泳道图、便签、UML/ER 图 + 嵌入活表格/图表）、**Relational Tables**（多维表：表格/看板/日历/甘特/画廊多视图）、**PDF Editor**、**Web App**（与表格单元格双向绑定的交互式应用）。
   - 在同一个 **Space（工作空间）** 里管理多种交付物，支持跨文档活数据引用（如在文档/幻灯片/画布中嵌入仍可计算与编辑的表格）。
2. **核心差异化叙事 ——「The Office Harness for AI Agents」**：
   - **人机同屏共编**：人和外部 AI Agent（Claude Code、Codex、OpenCode 等）通过 **MCP / CLI / Agent Skill** 操作同一运行时与同一份文件。
   - **Git 式 Worktree Draft → Review → Merge**：Agent 在隔离草稿分支（Worktree Draft）里修改，主文件纹丝不动；团队通过 **Before / After 可视化 Diff**（新增/修改/删除高亮）审阅后一键 **Merge / 打回重改 / 丢弃**。
   - **Read → Edit → Read-back → Render/Layout Check 闭环自检**：工具不仅返回修改状态，还回读计算值并执行**渲染与排版检查**（如检测文字溢出边界 `text-off-page`），让 Agent 自动修完再交给人审阅。
3. **协同治理与商业模式**：
   - **实时协同**：基于 OT 的多端并发合并 + 断网本地编辑重连同步 + **操作级版本历史**（明确记录 Human vs 哪个 Agent 改了多少元素并可任意回滚）+ 锚点评论与 Resolve。
   - **权限体系**：Personal Space + Team Space 权限继承，角色矩阵细分 `View / Edit / Copy / Comment`，明确「复制链接不等于放权」。
   - **无头自动化（Headless）与格式兼容**：无 UI 后台批量套模板计算与导出（XLSX/DOCX/PPTX/PDF）。
   - **容量制商业化**：开源内核 Apache-2.0；商业版**不按人头席位收费**，而是**只读访客免费，按并发编辑连接数（如 25 连接 ~$99/月）+ 月导出量计费**。

---

## 2. Whiteboard 现状基线（只读盘点核心结论）

Cattenbox Whiteboard 已经具备非常扎实的产品底座，**绝非空白白板**：

- **已有强项**：
  - **画布 + 长文双核心**：自研 **Konva 10** 无限画布（12 种数据结构：图形、正交避障连线、画框演示、子画板钻取、PDF 页卡、书签卡、媒体卡）+ **TipTap v3** 富文本长文（分屏联动、双向引用、表格/多栏/折叠块/画板嵌入）。
  - **AI 与 MCP 先发优势**：内置 OpenRouter 多场景 AI（生成流程图/时序图/脑图、便签聚类、画布合成长文、文章选区改写/转图、生图、自定义 Agent），且**已上线 `/mcp` Server（8 个工具）+ 自助 API Token**。
  - **异步协作与商业化底座**：Clerk Organization 工作区、`boards.revision` 乐观锁（防静默覆盖）、只读公开分享、图钉评论线程、50 版本快照历史、Creem 支付（Free 10 次 AI / Premium / 加量包）。
- **多人编辑关键缺口**：
  - **零实时引擎**：无 WebSocket、无 CRDT/Yjs/OT、无房间状态同步；`boards.snapshot` 为整包 JSONB 覆盖，并发编辑触发 `409` 阻断；`articles` 甚至缺少乐观锁，并发编辑会静默覆盖。
  - **无在线感知（Presence）**：无在线头像、实时光标、他人选区高亮、视口跟随（Follow）。
  - **无细粒度权限**：Clerk 组织内全员同权，无 Admin/Editor/Commenter/Viewer 区分，无单板协作者邀请与可编辑分享链接。
  - **评论与列表无实时刷新**：依赖手动刷新或重新挂载拉取。

---

## 3. 除多人编辑外，Univer 可对标功能全景评估

```mermaid
flowchart LR
    U["Univer 核心能力池"] --> P0["🔥 强推荐对标 (放大 Whiteboard 现有优势)"]
    U --> P1["⚡ 按需跟进 (丰富协作与内容深度)"]
    U --> NO["🚫 明确不对标 (避免重资产跑偏)"]

    P0 --> F1["1. AI/Agent 隔离草稿分支\n(Worktree Draft + 视觉 Diff + Merge)"]
    P0 --> F2["2. Agent 排版自检闭环\n(重叠/溢出检查 + 截图回传 + CLI/Skill)"]
    P0 --> F3["3. 协同治理升级\n(细粒度 RBAC + Human/Agent 操作级历史)"]

    P1 --> F4["4. 同屏选区 Copilot\n(收口分散 AI 入口为连续对话)"]
    P1 --> F5["5. 画布结构化活卡片\n(迷你表格/看板卡 + 泳道/UML + PDF/SVG 导出)"]
    P1 --> F6["6. 商业化与无头出图\n(只读访客免费 + 并发/权益分级 + 无头导出)"]

    NO --> N1["Excel 级公式/透视表引擎"]
    NO --> N2["Word 分页排版 / PPT / PDF 原生编辑"]
    NO --> N3["B2B 嵌入式 Office SDK 售卖"]
```

### 3.1 逐项对标矩阵（Univer vs Whiteboard 现状 vs 落地价值）

| 优先级 | 对标能力 | Univer 做法 | Whiteboard 现状 | 对标落地价值与改造切入点 |
| --- | --- | --- | --- | --- |
| **P0 · 必做底座** | **实时多人协同 + 在线感知** | OT 实时同编 + 离线重连同步 + 评论实时同步 | 仅有乐观锁 `409` 阻断，无 WebSocket / CRDT / Presence | 引入 Yjs/CRDT + WebSocket 房间，覆盖**画布图元级增量合并 + TipTap 文章原生 Yjs 协同 + 实时光标/选区/Follow + 实时图钉评论** |
| **P0 · 杀手级差异化** | **AI / Agent 隔离草稿（Draft → Diff → Merge）** | Agent 在 Worktree Draft 中修改，人类看 Before/After Diff 后 Merge 或打回 | MCP 与画布 AI 直接修改主画板（仅文章划词改写有局部预览） | **与多人编辑高度互补！**避免 AI 或外部 MCP Agent 直接破坏多人正在编辑的主画布；复用现有 `board_versions` 快照底座，让 AI/MCP 写入提案草稿，用户在画布高亮对比新增/修改/删除元素后一键合并 |
| **P0 · 协同治理** | **细粒度权限（RBAC）与空间继承** | Space 权限继承 + View/Edit/Copy/Comment 矩阵 + 复制链接不自动放权 | Clerk 组织全员同权，公开链接仅只读+评论 | 补齐 `Owner / Editor / Commenter / Viewer` 角色、单画板协作者邀请、以及带权限级别与过期控制的分享链接 |
| **P0 · AI 质量跃升** | **Agent 排版与渲染自检闭环（Verify & Fix）+ CLI/Skill** | Agent 改完自动回读 + `text-off-page` 布局/渲染校验，配套官方 CLI 与 Agent Skill | 已有 8 个 MCP 工具，但无布局冲突检测、无截图回传、无现成 Skill | 为 MCP 新增 `check_board_layout`（检测节点重叠、文本溢出、孤立连线）与 `render_board_preview`（返回缩略图供多模态 Agent 自检修正），并发布官方 `cattenbox-cli` / Agent Skill 一键接入 Claude/Codex/Orca |
| **P1 · 体验升级** | **操作级版本历史（区分 Human vs AI）** | 精确记录谁改了什么、改了多少项，清晰区分 Human 与 Agent 操作 | 已有 50 版本整包快照，但缺少操作人归属、变更摘要与元素级 Diff | 在版本历史抽屉标注编辑者头像/Agent 标识与变更元素摘要，支持视觉对比后再安全恢复 |
| **P1 · AI 体验收口** | **同屏选区感知 Copilot** | 侧边栏 Copilot 实时感知当前选区，连续对话就地改写 | AI 功能分散在 4 个独立弹窗/按钮中，缺少连续多轮对话 | 将「生成图表 / 便签聚类 / 合成文章 / 划词改写」统一收口进可感知画布与文章选区的侧边 Copilot，保留快捷指令作为一键入口 |
| **P1 · 内容与导出** | **画布结构化活卡片 + 丰富导出** | 画布内嵌活表格/图表/多维视图，支持多格式导出 | 画布无表格/看板卡；导出支持 PNG/JSON/Mermaid，缺 PDF/SVG | 在画布新增「迷你数据表/任务看板卡片」（与分屏文章任务/表格联动），补充 **SVG / 高清 PDF / Markdown 打包导出** 与泳道/ER 模板 |
| **P2 · 商业化参考** | **只读访客免费 + 协作权益分层** | 只读查看不占连接，按并发编辑容量/导出计费 | Creem 目前仅按 AI 次数计费（Free 10 次 / Premium / 加量包） | 避免按“只读成员人头”收费阻断病毒传播；可探索「无限只读分享 + 免费版限额协作者 + Premium 解锁无限多人协作/AI Draft/完整历史/高清导出」 |

### 3.2 明确「不对标」清单（保持产品锋利度）

- **不做重型 Excel 公式/透视表引擎**、**不做 Word 分页排版与完整 PPT/PDF 原生编辑器**、**不做自托管 B2B Office SDK 售卖**。
- **战略定位锚定**：Univer 做的是「重 Office 套件的 AI Harness」；Cattenbox Whiteboard 应精准占位 **「轻量化、高审美的无限画布 + 长文双屏 AI 协同工作区（Visual Harness for Humans & AI Agents）」**。

---

## 4. 建议下一步（通过 Grill Me 锁定产品范围）

在输出正式《Whiteboard 多人实时编辑与 AI 协同演进 PRD》前，需围绕以下 4 个核心产品决策完成拍板：

1. **多人编辑一期覆盖范围**：画布 + 分屏文章 + 评论一次全量实时协同 vs 先画布后文章。
2. **协作者与权限边界**：组织内 RBAC + 外部邀请/分级可编辑链接 vs 仅组织内协作 vs 支持免登录匿名同编。
3. **除多人编辑外，优先落地哪组 Univer 对标能力**：AI Draft/Diff/Merge + MCP 排版自检（人机协同 Harness）、同屏选区 Copilot + 操作溯源，还是画布结构化卡片与多格式导出。
4. **多人协作与现有 Creem 计费的关系**：只读免费 + 协作/高级能力分级变现 vs 多人编辑全量免费拉新。
