# Cattenbox（猫抓板 · `cattenboard`）

**一张能边画边写的开源无限画布——画布上想清楚，旁边写成长文，同事和你的 AI Agent 都能一起上手。**

[**免费在线体验 →**](https://cattenbox.com) *(注册送 10 次 AI 生成，无需绑卡)* · [**English**](./README.md) · [**让 Claude Code / Codex / Cursor 上白板 (MCP)**](#让你的-ai-agent-上白板画图mcp) · [**本地开发与自部署**](#本地开发与自部署) · [**问题反馈 (GitHub Issues)**](https://github.com/cattenbox/cattenboard/issues) *(Discord 社区筹备中)*

<!-- 录制好 30 秒演示 GIF 后可在此替换或补充 -->
![Cattenbox — 在无限画布上想清楚，在旁边写成长文](./public/assets/cattenbox-og.png)

---

## 为什么做 Cattenbox？

很多人想事情的习惯是：先在白板上乱画，画清楚了再写成文档，旁边还得开个 AI 对话框。三个工具来回切，一旦开始写字，白板上的结构就废了，文档和画布永远对不上。

**Cattenbox**（官网 [cattenbox.com](https://cattenbox.com)，开源仓库 `cattenbox/cattenboard`，昵称“猫抓板”——*想法总得有个盒子待着，也得有块板子随便抓挠*）把无限画布、类 Notion 长文编辑器、多人实时协作，以及带草稿审阅的 AI Agent 放进了同一个工作台：

- **① 画布和长文是一体的**
  不用在白板和文档之间来回切。画布里可以直接放文章卡片，文章正文里可以直接嵌入画布，两边双向引用（带循环引用保护）。内置 TipTap v3 富文本编辑器，支持斜杠命令、Markdown 导入导出、表格、多栏布局、高亮提示块、折叠块、代码块与 Mermaid 预览。
- **② 你的 AI Agent 也能上白板，但每一笔都要你点头**
  内置 MCP 服务（14 个工具 + 官方可移植 [Agent Skill](./skills/cattenbox-whiteboard/SKILL.md)），**Claude Code**、**Codex**、**Cursor** 等任何 MCP 客户端都能接入。Agent 默认**不会直接改正式画布**，而是先建隔离草稿 → 自动检查排版（`check_board_layout`，检测重叠、文字溢出、悬空连线）→ 渲染 PNG 预览图自检（`render_board_preview`）→ 提交给你。你在画布上看到**绿 / 黄 / 红三色可视化 diff**（新增 / 修改 / 删除），满意再点合并，合并后也能随时一键回滚（版本记录会标明是人、内置 AI 还是外部 Agent 改的）。
- **③ 内置 AI 先出第一版，也帮你整理乱麻**
  基于 Neon AI Gateway：一句话生成画布、长文或配图；画布上便签太乱时让 AI 按主题自动分框整理；选中文章里的一段话转成结构图；或者把整张画布合成为一篇文章初稿。
- **④ 多人实时同屏协作**
  基于 Yjs + Bun 原生 WebSocket，画布与分屏长文都能多人实时同步：多色光标、视角跟随、画布钉评论、断网本地缓冲重连合并、**按个人隔离的撤销栈**（按 `Ctrl/Cmd+Z` 只撤自己的改动，不会误撤同事的活），以及四级分享权限（免费版单画布支持最多 3 人同时编辑）。
- **⑤ MIT 开源，原生中英双语**
  代码完全开源，界面原生支持简体中文与英文、亮色与暗色模式，支持画布 JSON / PNG / Mermaid 导入导出，可通过 Railway、Docker 或 Dokploy 自部署。

---

## 让你的 AI Agent 上白板画图（MCP）

Cattenbox 在 `/mcp`（及 `/api/mcp`）暴露了标准 Streamable HTTP MCP 接口。

### 3 步快速接入

1. 登录 [cattenbox.com](https://cattenbox.com)（或你的自部署实例），打开 **API & MCP 令牌** 弹窗，创建一个工作区令牌（`cbx_...`）。令牌默认开启**草稿保护**，确保外部 Agent 不会直接覆盖正式画布。
2. 将以下 MCP 配置添加到 Claude Code / Codex / Cursor 等客户端：

```json
{
  "mcpServers": {
    "cattenbox": {
      "url": "https://cattenbox.com/mcp",
      "headers": {
        "Authorization": "Bearer cbx_你的令牌"
      }
    }
  }
}
```

*（如为自部署实例，将 `https://cattenbox.com/mcp` 替换为 `https://你的域名/mcp`。）*

3. 将仓库中的官方 Agent Skill [`skills/cattenbox-whiteboard/SKILL.md`](./skills/cattenbox-whiteboard/SKILL.md) 复制到 `.claude/skills/cattenbox-whiteboard/SKILL.md`（或在产品弹窗内一键复制指引），Agent 会自动遵循闭环流程：

   `read_board` → `create_draft` → `update_draft` → `check_board_layout`（几何排版自检）→ `render_board_preview`（渲染 PNG 自检）→ `submit_draft` → 你打开 `/boards/:boardId?draft=:draftId` 查看三色 diff 并点击**合并**。

> 完整的 14 个 MCP 工具参数说明见英文版 [`README.md`](./README.md#available-mcp-tools-14)。

---

## 技术栈

- **前端**：React 19、Vite 8、TanStack Router、TanStack Query、Tailwind CSS 4、shadcn/ui
- **无限画布与实时同步**：Konva + React Konva、Yjs（`yjs`、`y-protocols`、`y-indexeddb`）
- **长文编辑器**：TipTap v3（含多人协同光标与分屏联动）
- **后端与实时通信**：Hono + Bun 原生 WebSocket
- **数据库**：PostgreSQL（Neon / Docker）+ Drizzle ORM（全表启用非强制 RLS 纵深防御）
- **AI 与异步任务**：Neon AI Gateway、Trigger.dev v4（未配置云端密钥时自动回退为进程内本地异步执行器）、`@resvg/resvg-js` 无头预览渲染
- **登录与计费**：Clerk、Creem（可选）

---

## 本地开发与自部署

> **关于自部署门槛的坦白说明：**
> 目前自部署需要配置 **Clerk** 账号（`VITE_CLERK_PUBLISHABLE_KEY` 与 `CLERK_SECRET_KEY`）用于用户与工作区登录鉴权；如需使用内置 AI 生成功能，还需配置 **Neon AI Gateway**（`NEON_AI_GATEWAY_BASE_URL` 与 `NEON_AI_GATEWAY_TOKEN`）。Trigger.dev 云端 Worker、S3 对象存储、Resend 邮件通知、Creem 计费均为**可选项**。可插拔的免 Clerk 轻量鉴权模式已在后续计划中。

### 本地启动步骤

```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/cattenbox/cattenboard.git
cd cattenboard
bun install

# 2. 复制环境变量模板并填入 Clerk（及可选的 Neon AI Gateway）配置
cp .env.example .env

# 3. 启动本地 PostgreSQL 并执行数据库迁移
docker compose up -d postgres
bun run db:migrate

# 4. 分别在两个终端启动后端（:8787）和前端（:5173）
bun run server
bun run dev
```

常用脚本：

```bash
bun run build              # 类型检查并构建前端静态产物到 dist/
bun run start              # 启动生产模式单服务（同时托管前端、API、MCP 与 WebSocket）
bun test                   # 运行单元与集成测试
bun run test:e2e           # 运行 Playwright 端到端测试
bun run stats:attribution  # 查看 ?ref= 渠道访问、注册与激活漏斗统计表
```

Railway 单服务部署、Docker Compose / Dokploy 部署及完整环境变量表请参见 [`README.md`](./README.md#deployment)。

---

## 开源协议

MIT License，详见 [LICENSE](./LICENSE)。
