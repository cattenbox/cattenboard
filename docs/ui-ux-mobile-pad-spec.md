# Cattenbox Whiteboard 移动端与 Pad 端 UI/UX 细化设计规格书 v1.0

- **产品**：Cattenbox Whiteboard（`whiteboard.cattenbox.com`）
- **状态**：评审就绪（v1.0，对齐 PRD `docs/prd-mobile-pad-capabilities.md`）
- **日期**：2026-12-11
- **视觉基准**：延续 `DESIGN.md` — **“The Bright Studio”**（清透日光白板、克制单主色、毛玻璃浮层、弹簧微动效）
- **Stitch 高保真资产**：Project `10894739147140250728` · Design System `assets/16836692609726860788`
- **目标读者**：产品 / 前端与全栈研发 / QA 验收

---

## 1. 设计总纲与多端定位

### 1.1 设计原则（承接 `DESIGN.md` 并扩展触控态）
1. **画布优先、浮层隐退（Canvas First, Chrome Recedes）**：在 390px 窄屏与 768px 竖屏平板上，严禁桌面端多行顶栏和固定侧栏叠罗汉；除顶部单行主导航与底部单一主槽位外，所有面板按需以 Bottom Sheet 或紧凑胶囊按需展开。
2. **双模人体工学（Touch ≥ 44px / Precision 32px）**：严格遵循 `useWorkspaceViewport` 输出的 `inputMode`；触控态下所有可点击按钮、拖拽锚点与开关热区均 `>= 44×44px`（外扩隐形热区允许视觉保持轻盈），相邻核心按钮间距 `>= 8px`；iPad 接入妙控键盘/触控板切入 `precision` 态时无缝回切 `32px` 紧凑度。
3. **单一主色克制（One Accent Rule）**：沿用 Studio Blue（`#2563eb`）及 7 套动态主题变量（`--theme` / `--theme-dark` / `--theme-soft`），主色占屏比 `<= 10%`，仅用于主 CTA、当前激活工具、焦点环与 8% 选中浅底；Diff 语义色（新增 Teal、修改 Amber、删除 Rose）保持轻柔低饱和面与高对比图标，避免抢夺画布内容。
4. **透明边框与环境柔影（Transparent Borders & Ambient Shadows）**：所有浮层与卡片采用 `rgba(31, 41, 55, 0.12 / 0.20)` 透明边界与 `blur >= 24px, opacity <= 12%` 漫反射柔影，确保 7 套主题与深色模式零适配断层。

### 1.2 四档统一断点架构（`Phase 1` 底座，`Phase 2` 增强）

| 断点档位 (`tier`) | 视口宽度 | 设计基准 / 验收设备 | 核心定位与布局形态 | 交付阶段 |
| :--- | :--- | :--- | :--- | :--- |
| **`phone`** | `< 640px` | 基准 `390×844`；必测 `375×667`、`430×932` | **轻量伴侣 + 审阅与随手采集**：单行 `52px` 顶栏 + 流式状态条插槽 + 互斥全屏画布/长文 + 底部 5 入口伴侣 Dock / 贴底选中条 / 三档 Bottom Sheet | **Phase 1** |
| **`pad-portrait`** | `640px – 1023px` | 基准 `768×1024`；必测 `744×1133`、`834×1194` | **完整主力创作端（竖屏）**：单行 `56px` 顶栏 + 互斥全屏画布/长文 + 底部悬浮完整创作条（含显式 `框选` 与 `Apple Pencil` 快捷条）+ Bottom Sheet 属性/Diff | **Phase 1 骨架 + Phase 2 Pencil** |
| **`pad-landscape`** | `1024px – 1279px` | 基准 `1180×820`；必测 `1024×768`、`1194×834` | **完整主力创作端（横屏）**：紧凑单行 `52px` 顶栏 + 左侧 `56px` 竖排工具栏 + 左侧可折 Diff 窄轨 + 画布/长文左右分屏（显性 `24px` 拖拽手柄）+ 侧滑大纲抽屉 | **Phase 1 止血 + Phase 2 深度分屏** |
| **`desktop`** | `>= 1280px` | `1280×800` / `1440×900`+ | 保持现网完整桌面工作台零退化（仅升级动态 `rightInset` 与 Portal 协作者弹窗） | **Phase 1 兼容保障** |

### 1.3 Stitch 高保真画板映射索引

| 编号 | Stitch Screen ID | 设备档位 | 覆盖场景 |
| :--- | :--- | :--- | :--- |
| S1 | `9ce7312225e44f7ba45e9957c8d1f88d` | Phone (`MOBILE`, `390×844`) | 伴侣画布工作区 + 缩放胶囊 + 全宽 AI 进度条 + 底部 5 入口 Dock |
| S2 | `c9886c17f3854555a27358cb0d785738` | Phone (`MOBILE`, `390×844`) | 三向 Visual Diff 审阅态（流式 Banner + 非阻断画布角标 + 半展 Bottom Sheet） |
| S3 | `595bdf52f25a44d595fcb7d20a3a654a` | Phone (`MOBILE`, `390×844`) | TipTap 触控长文写作 + 左侧 `⋮⋮` 块锚点 + 贴键盘 `44px` 横向格式栏 |
| S4 | `57405c57cb004a468a719576238e5bfc` | Pad Portrait (`TABLET`, `768×1024`) | 竖屏主力创作画布 + Apple Pencil 笔/手分流提示与 4 色/3 粗细快捷条 + 边界夹紧评论气泡 |
| S5 | `dbc06f7eeb884d02ba28a33a870f992a` | Pad Landscape (`DESKTOP`, `1180×820`) | 横屏左右分屏（左竖栏 + 折叠 Diff 窄轨 + 显性 `24px` 分屏手柄 + TipTap + 侧滑大纲抽屉） |

---

## 2. Design Tokens（`DESIGN.md` 触控与安全区扩展）

### 2.1 色彩与语义 Token（完整继承 `DESIGN.md`）

| Token | 浅色模式值 | 深色模式参考值 | 语义用途 |
| :--- | :--- | :--- | :--- |
| `--theme` | `#2563eb`（默认 Studio Blue，支持 7 色切换） | `#3b82f6` | 主按钮、激活工具、焦点环、当前 Tab |
| `--theme-dark` | `#1d4ed8` | `#2563eb` | 主按钮按压态 / Hover 态 |
| `--theme-soft` | `rgba(37, 99, 235, 0.08)` | `rgba(59, 130, 246, 0.16)` | 激活工具/选中项柔底 |
| `--ink` | `#171717` | `#f8fafc` | 主文案、标题、核心图标 |
| `--surface` | `#ffffff` | `#0f172a` | 卡片、Bottom Sheet、长文编辑底 |
| `--surface-subtle` | `#f7f8fa` | `#0b1120` | 无限点阵画布背景、分段控制器槽底 |
| `--surface-hover` | `#f3f4f6` | `#1e293b` | 列表按压 / 次要胶囊底 |
| `--muted-soft` | `#6b7280` | `#94a3b8` | 次要标签、未激活图标、元信息 |
| `--line` | `rgba(31, 41, 55, 0.12)` | `rgba(248, 250, 252, 0.12)` | 通用 1px 透明边框、分割线 |
| `--line-strong` | `rgba(31, 41, 55, 0.20)` | `rgba(248, 250, 252, 0.22)` | 浮层外轮廓、抽屉顶边 |
| `--glass-bg` | `rgba(255, 255, 255, 0.94)` | `rgba(15, 23, 42, 0.94)` | 顶栏、底栏、工具条毛玻璃底 |
| `--glass-blur` | `blur(12px)` | `blur(12px)` | 静态浮层背景模糊（手势期间降级为 `none` + `0.98` 不透明度） |
| `--diff-added` / `--diff-added-soft` | `#0d9488` / `rgba(13, 148, 136, 0.10)` | `#14b8a6` / `rgba(20, 184, 166, 0.16)` | Diff 新增边框、`+` 角标、计数胶囊 |
| `--diff-modified` / `--diff-modified-soft` | `#d97706` / `rgba(217, 119, 6, 0.10)` | `#f59e0b` / `rgba(245, 158, 11, 0.16)` | Diff 修改边框、`~` 角标、离线暂存提示 |
| `--diff-removed` / `--diff-removed-soft` | `#e11d48` / `rgba(225, 29, 72, 0.10)` | `#f43f5e` / `rgba(244, 63, 94, 0.16)` | Diff 删除边框、`-` 角标、危险删除动作 |

> **可访问性降级规则**：在 `@media (prefers-reduced-transparency: reduce)` 下，`--glass-bg` 强制回退为实心 `#ffffff`（深色 `#0f172a`）并关闭 `backdrop-filter`，边框提升至 `--line-strong`。

### 2.2 视口、安全区与触控尺寸 Token（`Phase 1`）

```css
:root {
  /* 动态视口与安全区 */
  --viewport-h: 100dvh;
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  --safe-left: env(safe-area-inset-left, 0px);
  --safe-right: env(safe-area-inset-right, 0px);
  --keyboard-inset: 0px; /* 由 useWorkspaceViewport 监听 visualViewport 实时写入 */

  /* 触控 vs 键鼠双模尺寸 */
  --hit-min: 44px;          /* inputMode === 'touch' */
  --hit-precision: 32px;    /* inputMode === 'precision' */
  --touch-gap-core: 8px;
  --ios-input-font-min: 16px; /* 杜绝 iOS Safari 聚焦自动缩放 */

  /* 空间预算常量 */
  --topbar-h-phone: 52px;
  --topbar-h-pad-portrait: 56px;
  --topbar-h-pad-landscape: 52px;
  --dock-h-phone: 56px;
  --kb-accessory-h: 44px;
  --ai-bar-h: 44px;
  --ai-bar-offset: 8px;
  --sheet-peek-h: 68px;

  /* 圆角规范（承接 DESIGN.md） */
  --radius-control: 10px;   /* 按钮、输入框、嵌套单元 */
  --radius-panel: 14px;     /* 毛玻璃浮层、卡片 */
  --radius-sheet: 22px;     /* Bottom Sheet 顶部双圆角 */
  --radius-pill: 9999px;    /* 胶囊、分段器、拖拽手柄 */
}
```

### 2.3 严格 Z-Index 层级表（完全遵守 `DESIGN.md` 标尺，禁止 `999` 等任意值）

| Z-Index | 层级命名 | 包含组件（多端统一映射） |
| :--- | :--- | :--- |
| **`0`** | Canvas Stage | Konva 无限画布舞台、图元、连线 |
| **`10`** | Canvas Overlay (Pass-through) | `CanvasDiffOverlay` 虚线/语义外框（`pointer-events: none`）、锁定图元虚线框 |
| **`20`** | Canvas Interactive Pins | `CanvasDiffOverlay` 右上角 `+ / ~ / -` 徽标（`pointer-events: auto`）、`CommentPinsLayer` 图钉、画布内联 `<Textarea>` |
| **`50`** | Workspace Floating Chrome | Phone 底部 5 入口 Dock、Bottom-Docked `SelectionFloatingBar` / 锁定解锁条、Pad 悬浮创作栏 & Apple Pencil 快捷条、Pad 横屏左竖栏（56px）与折叠 Diff 窄轨（44px）、右下角缩放胶囊（`100%`）、流式状态条插槽、分屏面板 `BoardArticleSplitPane` 与 `24px` 拖拽手柄 |
| **`60`** | Persistent Navigation & Progress | 单行 `Topbar`（所有断点）、`AiJobProgressCapsule`（`<1024px` 贴底栏上方 8px 横条 / `>=1024px` 动态避让胶囊） |
| **`110`** | Non-Modal Sheets & Slide Drawers | `DraftReviewDrawer`（`<1024px` 三档 Bottom Sheet / `>=1024px` 左侧可折叠抽屉）、`Inspector` Bottom Sheet / 右侧可折叠浮层、`ArticleOutlinePanel` 侧滑抽屉、`AiJobProgress` 详情 Sheet、画布 Diff 底部对比卡片 |
| **`120`** | Popovers, Context & Keyboard Bar | Radix Portal `CollaboratorsPopover`、`⋯` 溢出操作 Sheet、缩放/Minimap 弹出菜单、Pad 四向夹紧评论气泡、Phone 评论线程 Bottom Sheet、长按上下文菜单、TipTap `44px` 键盘顶部格式栏、块操作 Sheet（`⋮⋮`）、键盘避让 Slash 菜单 & `ArticleRewritePreview` 卡片 |
| **`130`** | Contextual Fullscreen View | `<1024px` 全屏 `ArticleDiffView`、图片/拍照采集预览层 |
| **`140`** | Blocking Modals | 分享设置 Modal、`BillingModal`（同步跳转外链）、导出与 Web Share 确认 Sheet、不可逆删除确认弹窗 |
| **`150`** | System Toasts | Sonner Toast、WebSocket 重连状态提示、Phase 2 PWA「发现新版本 · 刷新」Toast |

---

## 3. 工作台 Chrome 与核心组件设计规格

### 3.1 零碰撞纵向流式骨架（`<1024px` 根治固定定位叠罗汉）[`Phase 1`]

根容器采用 `height: 100dvh; display: flex; flex-direction: column; overflow: hidden; overscroll-behavior: none;`：
1. **Slot 1 — Single-Row Topbar**：高度 `52px + var(--safe-top)`（Phone）或 `56px + var(--safe-top)`（Pad Portrait），内部严格 `flex-nowrap`，禁止折行。
2. **Slot 2 — Flow Banner Slot**：**文档流占位**（非 `position: fixed`），无状态时高度为 `0`；激活时按优先级展示最多 **1 条**紧凑状态条（高度 `36px`），自动推动下方主工作区下移，实现物理级零遮挡：
   - 优先级顺序：`只读席位 ReadonlySeatBanner` > `AI 草稿审阅 DraftReviewBanner` > `视口跟随 FollowBanner` > `Phase 2 离线本地防丢缓冲条`。
3. **Slot 3 — Main Workspace (`flex: 1; min-height: 0; position: relative`)**：互斥渲染「全屏画布」或「全屏 TipTap 长文」。
4. **Slot 4 — Bottom Dock / Contextual Bar**：绝对锚定于主工作区底部（留出 `var(--safe-bottom)`），通过统一底部槽位状态机互斥显示，绝不同时叠放两个底栏。

### 3.2 单行 Topbar 与溢出菜单规格 [`Phase 1`]

| 区域 | Phone (`<640px`, 高 `52px`) | Pad Portrait (`640–1023px`, 高 `56px`) | Pad Landscape (`1024–1279px`, 高 `52px`) |
| :--- | :--- | :--- | :--- |
| **左侧** | 返回箭头（`44×44px`）+ 截断标题（`max-w: 112px`, `14px/700`, `truncate`）+ 6px 同步绿点 | 返回（`44×44px`）+ 标题（`max-w: 220px`, `15px/800`）+ 同步绿点 | 返回 + 可编辑标题 + 同步绿点 |
| **居中** | **「画布 \| 长文」Segmented Control**：高 `36px`（命中热区撑满 `44px`），槽底 `--surface-subtle`，激活项纯白圆角胶囊 + 细影 | 同左（宽 `168px`，增加小图标 + 文字） | 不显示互斥切换（改用右侧分屏切换图标） |
| **右侧** | 撤销（`44×44px`，无历史态 `opacity: 0.35`）+ `⋯` 溢出菜单（`44×44px`） | 协作者头像栈（最多 3 枚叠放，点击通过 Radix Portal 弹出完整列表）+ 分享图标/主按钮 + `⋯` | 撤销/重做 + 协作者头像栈 + Diff 徽标按钮 + 分享按钮 + `⋯` |

- **Phone `⋯` 溢出菜单（Bottom Sheet, `z-120`）**：按高频顺序分组呈现：
  - 快捷操作行（3 列大图标格，高 `64px`）：`重做` · `协作者 (N)` · `分享画板`
  - 功能列表行（每行高 `48px`）：`画板设置（背景/主题/网格）` · `已解决评论 (N)` · `导出 PNG / Markdown` · `版本历史`

### 3.3 Phone 底部 5 入口伴侣 Dock [`Phase 1`]

- **容器**：浮动毛玻璃胶囊，距底部 `max(8px, var(--safe-bottom))`，左右边距 `12px`，总高 `56px`，圆角 `18px`，`--glass-bg` + `backdrop-blur(12px)` + `1px solid var(--line)` + `--shadow-glass`。
- **5 枚均分入口**（每项热区 `>= 56×48px`，图标 `20px` + 标签 `11px/600`，间距 `2px`）：
  1. **浏览**（默认激活：`--theme` 图标 + `--theme-soft` 胶囊底，支持单指平移与点选图元）
  2. **便签**（点击在视口中心创建新便签并同步聚焦进入内联编辑，自动拉起软键盘）
  3. **拍图**（绑定 `<input type="file" accept="image/*" />`，Phase 2 扩展 HEIC 解码）
  4. **评论**（进入点按放图钉模式；顶栏或 Dock 右上角显未解决评论数小圆点）
  5. **AI**（唤起轻量 AI 指令 Bottom Sheet：生成画布结构 / 总结长文 / 局部扩展）

### 3.4 底部贴靠选中操作条（`SelectionFloatingBar`）与锁定解锁条 [`Phase 1`]

> 彻底废弃导致 390px 左裁切的硬编码 `rightInset=290`。

1. **普通图元选中态（Phone `<640px`）**：
   - 位置：平滑替换底部 5 入口 Dock（同位置 `bottom: max(8px, var(--safe-bottom))`，高 `56px`，左右 `12px`），左侧带 1 枚 `×` 取消选中按钮（`44×44px`）。
   - 横向主操作序列（确保全部 6 项零键盘操作一键可达，每项热区 `>= 44×44px`）：
     - `样式`（唤起 `Inspector` Bottom Sheet）
     - `副本`（Duplicate，即时偏置复制）
     - `复制`（Copy 到剪贴板；支持长按画布空白处弹出「粘贴」）
     - `AI`（局部改写/拓展此图元）
     - `更多 ⋯`（弹出轻量菜单：`剪切`、`置于顶层`、`置于底层`、`锁定图元`）
     - `删除`（Rose 语义色 `#e11d48`，右侧末尾防误触，带 4 秒 Sonner 撤销 Toast）
2. **Pad 选中态（`640–1279px`）**：
   - 浮动于图元正上方 `12px` 处，通过动态视口夹紧算法计算 `left/right`（真实读取右侧分屏或 Inspector 宽度，保证距安全区边缘 `>= 12px`）；若图元贴近顶栏则自动翻转至图元下方 `12px`。
3. **锁定图元点选态（所有触控端，[`Phase 1`]）**：
   - 点选已锁定图元时不再静默丢弃事件；图元外围显示 `1.5px dashed var(--muted-soft)` 虚线轮廓 + 右上角 `20px` 锁头角标。
   - 底部槽位弹出紧凑单动作解锁条（高 `48px`，居中胶囊）：锁头图标 + 文案「图元已锁定」 + 主色轮廓按钮「点击解锁」（热区 `>= 44px` 高度）。点击后立即解锁并切换为正常选中态。

### 3.5 画布缩放胶囊与小地图收纳（`CanvasMinimap`）[`Phase 1`]
- `<1024px` 默认彻底隐藏 200px 宽的展开态小地图，改为画布右下角（Dock/AI 条上方 `12px`，距右 `12px`）单颗毛玻璃缩放胶囊：高 `36px`（外扩 `44px` 隐形命中区），圆角 `9999px`，显示当前百分比（如 `100%`）。
- 点击缩放胶囊弹出轻量菜单（`z-120`，锚定于胶囊上方 `8px`）：`适配全屏 (Fit)` · `重置 100%` · `显示/隐藏小地图`（开启后小地图以 `148×100px` 紧贴胶囊上方悬浮，支持单指拖拽定位视口）。

### 3.6 Pad 创作工具栏与 Apple Pencil 实用级 [`Phase 1` 框选 + `Phase 2` Pencil]
- **Pad Portrait（`640–1023px`）**：底部居中悬浮单排毛玻璃创作条（高 `54px`，内含 `44×44px` 触控按钮，横向溢出时支持微距回弹滚动），必须显式包含：
  - `平移/选择` · **`框选`（显式矩形多选工具，解决单指平移与框选冲突）** · `画笔` · `图形` · `连线` · `便签` · `文本` · `图片` · `评论` · `AI` | 分隔线 | `撤销` · `重做`。
- **Pad Landscape（`1024–1279px`）**：左侧 `56px` 宽竖排毛玻璃工具栏（距左 `12px`，垂直居中，按钮 `44×44px`）。
- **Apple Pencil 实用级 UI（`Phase 2`）**：
  - **自动感知浮现**：会话中首次捕获 `pointerType === 'pen'` 时，在 Pad 创作工具栏上方 `8px`（Portrait）或右侧 `8px`（Landscape）滑出轻巧的 **Pencil Quick Strip**（高 `40px`，毛玻璃胶囊）：
    - 左侧：**「笔直绘 / 单指平移」状态切换胶囊**（默认开启，显示笔图标 + 激活态 `--theme-soft` 底；点击可切换为「笔可点选」模式）；
    - 中间：**4 枚常用墨水色点**（Ink `#171717`、Studio Blue `#2563eb`、Rose `#e11d48`、Teal `#0d9488`，点径 `18px`，命中热区 `36×40px`，选中态双环）；
    - 右侧：**3 档笔迹粗细点**（`2px` 细 / `4px` 中 / `7px` 粗，复用现有 `PenShape` 字段，零 Schema 改动）。
  - **250ms 手掌防误触视觉反馈**：落笔绘制期间，若拦截到误触手掌 `touch` 事件，不弹窗打断，仅在 Pencil 状态胶囊左侧以柔和呼吸脉冲提示手掌防护生效。
  - **外接妙控键盘/触控板热插拔**：`inputMode` 由 `touch` 切为 `precision` 时，工具栏按钮高度平滑过渡至 `32px`，Konva 图元缩放/旋转锚点同步从 `18px`（`44px` 命中区）收缩为 `9px` 桌面精控锚点。

---

## 4. 关键复杂交互细化规格

### 4.1 画布内联文本编辑（iOS 防放大与键盘避让）[`Phase 1`]
- **字号防放大规则**：编辑态 `<textarea>` 的计算 `font-size` 强制 `>= 16px`。当 `shapeFontSize * stageScale < 16` 时，设置 `font-size: 16px; transform: scale(targetPx / 16); transform-origin: top left;` 并反向缩放容器 `width / height`，视觉像素 100% 精准对齐画布图元，彻底杜绝 iOS Safari 页面强缩放。
- **同步焦点与键盘避让**：用户双击图元（触控双击位置容差 `24px`）时，在同步事件栈内挂载并调用 `.focus()`；监听 `visualViewport.height`，若 `<textarea>` 底部距离软键盘顶边 `< 32px`，临时平滑平移 Konva Stage `y` 偏移，确保编辑行始终位于键盘上方 `>= 32px` 的呼吸视野内。

### 4.2 TipTap 触控写作体验 [`Phase 1`]

#### A. `visualViewport` 44px 键盘顶部格式工具栏（替代桌面浮动 `ArticleBubbleMenu`）
- **触发条件**：`inputMode === 'touch'` 或 `tier` 为 `phone`/`pad-portrait`，且 TipTap 编辑器处于聚焦态。桌面浮动 `ArticleBubbleMenu` 在此状态下强制禁用，杜绝 700px 溢出及与 iOS 原生拷贝/粘贴菜单打架。
- **精准定位**：`position: fixed; left: 0; right: 0; bottom: var(--keyboard-inset); height: 44px; z-index: 120;`（通过 `window.innerHeight - (visualViewport.offsetTop + visualViewport.height)` 实时计算，无跳动）。
- **三段式结构（高 `44px`，背景 `--glass-bg` + 顶边 `1px solid var(--line)`）**：
  - **左固定区（宽 `112px`，右侧 `1px solid var(--line)`）**：
    - `+` 块插入按钮（`40×40px`，触发键盘避让 Slash 菜单）
    - `AI 改写` 胶囊按钮（宽 `66px`，高 `30px`，`--theme-soft` 底 + `--theme` 文字，支持对当前段落/选区一键改写）
  - **中滚动区（`flex: 1; overflow-x: auto; scrollbar-width: none`，两侧各 `16px` 线性渐隐遮罩提示可横滑）**：
    - 按钮均满足 `min-width: 38px; height: 40px`：`H1` · `H2` · `H3` · `B` · `I` · `S` · `</>` · `无序列表` · `有序列表` · `待办清单` · `引用` · `代码块` · `插图/拍照` · `链接`；当前光标命中的格式以 `--theme-soft` + `--theme` 高亮。
  - **右固定区（宽 `116px`，左侧 `1px solid var(--line)`）**：
    - `撤销`（`36×40px`）· `重做`（`36×40px`）· `收起键盘`（向下箭头 `40×40px`，调用 `editor.commands.blur()`）。

#### B. 块左侧点击锚点（替代 Hover `ArticleBlockHandle`）与块操作 Sheet
- 触控态下，当前光标所在块（或轻触段落）的左侧边栏常驻显示一枚轻量 `⋮⋮` 六点图标（视觉 `16×20px`，隐形热区 `44×44px`，颜色 `--muted-soft`）。
- 点击 `⋮⋮` 唤起轻量 **块操作 Bottom Sheet（`z-120`）**：
  - 顶部双行快转芯片：`正文` · `H1` · `H2` · `清单` · `引用` · `代码块`
  - 纵向动作项（每行 `48px`）：`AI 改写此段落` · `上移一层` · `下移一层` · `复制块` · `删除块`（Rose 语义色）

#### C. 键盘避让 Slash 菜单与 `ArticleRewritePreview` 卡片
- `<1024px` 下废弃绝对光标 `(x, y)` 定位；Slash 命令面板与 `ArticleRewritePreview` 统一贴靠于 `bottom: calc(var(--keyboard-inset) + 44px + 8px)`，左右边距 `12px`，最大高度 `min(280px, calc(visualViewportHeight - 130px))`，内部可纵向滚动，操作按钮（`替换原文` / `插入下方` / `重新生成` / `取消`）固定于卡片底栏（高 `48px`，单行不折行）。

#### D. Pad 横屏左右分屏与侧滑大纲抽屉（`Phase 2` 深化）
- **显性 `24px` 触控分屏手柄**：位于画布与 `BoardArticleSplitPane` 之间，视觉分隔线 `1px solid var(--line)`，居中放置一颗 `6×44px` 胶囊抓手（外扩 `24px` 宽全高命中区，`touch-action: none`）；手柄顶部附悬浮快捷比例胶囊（`40%` · `50%` · `全屏` · `收起`，点击瞬时过渡）。
- **侧滑 `ArticleOutlinePanel` 抽屉**：解除 `hidden xl:flex` 限制；在长文顶栏提供「大纲」图标按钮（`44×44px`），点击从右侧滑出 `260px` 宽毛玻璃抽屉（`z-110`），展示 H1/H2/H3 缩进目录与当前阅读进度高亮，点击目录项平滑滚动至目标标题并自动收起（Phone/Pad Portrait）或保持常驻（Pad Landscape 可选）。

---

### 4.3 AI 异步进度胶囊与三向 Visual Diff 闭环 [`Phase 1`]

#### A. `AiJobProgressCapsule` 定位重塑
- **Phone & Pad Portrait（`<1024px`）**：
  - 废弃 `right: calc(480px + 16px)`；改为全宽紧凑毛玻璃横条：`left: 12px; right: 12px; height: 44px; border-radius: 12px; z-index: 60;`。
  - 垂直锚定：`bottom: calc(var(--dock-active-h) + var(--safe-bottom) + 8px)`（Dock 展示时在 Dock 上方 `8px`；进入 Diff 抽屉时自动让位于抽屉上方或收合至审阅 Banner）。
  - 内部布局：左侧 `8px` 主题色呼吸进度点 + 中间单行状态文案（如 `AI 正在整理架构卡片 · 第 2/3 步`，`13px/600`，`truncate`）+ 右侧进度百分比与主色轻量按钮 `查看`（热区 `44×44px`）。
  - 点击横条展开 **AI 任务详情 Bottom Sheet（`z-110`，高 `60dvh`）**：流式生成步骤日志、轮次补充指令输入框（`16px` 字号）、`取消任务` 或完成后 `进入 Diff 审阅` 主 CTA。
- **Pad Landscape & Desktop（`>=1024px`）**：锚定于画布容器自身右下角（`right: 16px; bottom: 16px` 相对画布容器而非窗口，自动随分屏宽度缩放，绝不越出左边界）。

#### B. 三向 Visual Diff 三档底部抽屉（`DraftReviewDrawer`，`<1024px`）

| 抽屉档位 | 高度定义 | 顶部手柄与核心可见内容 | 交互与设计意图 |
| :--- | :--- | :--- | :--- |
| **Peek 态（默认进入态）** | `68px + var(--safe-bottom)` | 居中 `36×4px` 拖拽手柄 + 单行摘要栏：左侧 3 枚语义计数胶囊（`+4` Teal / `~2` Amber / `-1` Rose），右侧主按钮 `全部合并`（高 `36px`，热区 `44px`）与次按钮 `丢弃` | **进入审阅第一眼 80%+ 屏幕面积完整留给画布**，先看全局空间变化再决定是否展开逐项核对 |
| **Half 态（半展态）** | `45dvh` | 保留摘要头 + 下方可滚动变更项列表（每项高 `56px`：复选框 + 语义类型徽标 + 变更摘要 + 右箭头） | 逐项勾选合并；点击画布变更项时画布上半屏平滑居中聚焦并脉冲高亮；点击长文变更项直接切入全屏 `ArticleDiffView` |
| **Full 态（全展态）** | `90dvh` | 摘要头 + 筛选胶囊（`全部` / `画布` / `长文`）+ 完整滚动列表 + AI 本轮修改说明 | 适用于单次变更超过 10 项的批量核对与精细筛选 |

- **手势吸附规则**：向上/下拖拽速率 `> 500px/s` 直接切换相邻档位；慢速松手吸附至最近阈值点（`22dvh` 区分 Peek/Half，`68dvh` 区分 Half/Full）；点击摘要栏空白区在 Peek 与 Half 间一键切换。

#### C. `CanvasDiffOverlay` 手势透传与底部对比卡片
- 画布上的新增/修改/删除高亮框统一设置 `pointer-events: none`，**100% 透传单指平移与双指捏合缩放手势**。
- 仅图元右上角状态角标（视觉 `24×24px` 圆角胶囊 `+` / `~` / `-`，隐形热区 `44×44px`）保持 `pointer-events: auto`。
- 轻触角标后：
  - **Phone**：底部滑出紧凑 **Diff 对比卡片（`z-110`，高自适应 `max-h: 40dvh`）**，左右或上下对比展示修改前后内容（删除红底划掉、新增绿底高亮），底栏提供 `保留此项` / `拒绝此项` / `关闭`。
  - **Pad**：在角标旁弹出四向边界夹紧对比 Popover（宽 `320px`），超出安全区自动翻转。

#### D. `<1024px` 全屏 `ArticleDiffView` 与 Pad 横屏互斥折叠
- `<1024px` 点击变更列表中的「文章修改项」时，抽屉平滑收至 Peek 并从右侧切入全屏 `ArticleDiffView`（`z-130`）：顶部固定 `52px + safe-top` 导航（左侧 `← 返回 Diff 列表`，居中 `长文变更对比 (N 处)`，右侧 `全部采纳`），正文逐段展示红删绿增 Diff 块，每处修改底部附 `接受本段` / `拒绝本段` 独立操作条（高 `40px`）。
- **Pad Landscape（`>=1024px`）智能互斥**：保留左侧 `320px` `DraftReviewDrawer` 并新增顶部折叠按钮；当用户点击文章 Diff 打开右侧 `BoardArticleSplitPane` 时，左侧 `DraftReviewDrawer` **自动折叠为 `44px` 宽垂直窄轨**（仅展示垂直排列的 `+4 / ~2 / -1` 语义点与展开按钮），防止左右双侧栏夹扁画布。

---

### 4.4 评论、分享页、支付与 Phase 2 离线/PWA/媒体闭环

| 模块 | 阶段 | 核心 UI/UX 细化规范 |
| :--- | :--- | :--- |
| **图钉评论 (`CommentPinsLayer`)** | **Phase 1** | Phone 点击图钉直接唤起 **评论线程 Bottom Sheet（`z-120`，高 `65dvh`）**，底部固定回复框（`font-size: 16px`，随 `visualViewport` 顶起）；Pad 保留图钉旁 `304px` 气泡并启用四向视口夹紧；「已解决评论」收归顶栏筛选器，彻底移除 `bottom-5 right-5` 孤立按钮。 |
| **公开分享页 (`/public/boards` & `/public/articles`)** | **Phase 1** | 分享画板 `48px` 顶栏在 `<640px` 仅保留 Brand 标 + 省略标题 + 评论/导出图标（零折行）；分享长文 `[data-col-count="2"\|"3"\|"4"]` 在 `<=680px` 使用更高优先级选择器强制降为 `grid-template-columns: 1fr` 单栏。 |
| **支付弹窗 (`BillingModal`)** | **Phase 1** | 按钮点击态即时显示加载微旋并同步当前标签页跳转或同步预开窗口跳转至 Checkout，顶部提供清晰返回路径，杜绝 iOS Safari 异步弹窗拦截静默失效。 |
| **离线暂存本地防丢状态条 (`y-indexeddb`)** | **Phase 2** | 断网且处于登录态可编辑画板时，在顶栏下方 **Flow Banner Slot** 展示 `36px` 轻量琥珀色提示条（背景 `rgba(217,119,6,0.09)`，文字 `#92400e`，左云端断开图标）：`当前离线 · 修改已暂存本机，恢复网络后自动合并`。恢复联网时变为 Teal 提示 `已恢复连接，正在合并本地暂存…` 并在同步完成后 `2s` 自动淡出。 |
| **PWA 独立窗口与更新提示** | **Phase 2** | `display: standalone` 下状态栏融合 `--surface-subtle` / `--glass-bg`；新版本 Service Worker 就绪时在 `z-150` 弹出非阻塞更新 Toast：`发现新版 Whiteboard · 立即更新`（带 `刷新` 按钮，点击无缝激活）。 |
| **拍照/相册 HEIC 与 Web Share 导出** | **Phase 2** | 选择 `.heic/.heif` 时在画布插图占位卡内显示轻量转码进度环（`正在优化图片…`），完成后丝滑淡入；点击导出 PNG/Markdown/JSON 时若支持 `navigator.canShare({ files })` 直接拉起系统原生分享面板，底部备选「直接下载文件」。 |

---

## 5. 核心状态机与动效规范

### 5.1 Phone 底部主槽位互斥状态机（严禁双底栏重叠）

```mermaid
stateDiagram-v2
  [*] --> CompanionDock: 默认进入画板
  CompanionDock --> SelectionBar: 单击普通图元
  CompanionDock --> LockedUnlockBar: 单击已锁定图元
  CompanionDock --> DiffSheetPeek: 进入 AI 草稿 Diff 审阅
  CompanionDock --> KeyboardAccessory: 切换长文且聚焦输入框

  SelectionBar --> CompanionDock: 点击空白处 / 取消 / 删除完成
  SelectionBar --> InspectorSheet: 点击「样式」
  InspectorSheet --> SelectionBar: 下滑关闭属性抽屉

  LockedUnlockBar --> SelectionBar: 点击「点击解锁」
  LockedUnlockBar --> CompanionDock: 点击空白处

  DiffSheetPeek --> DiffSheetHalf: 上拉 / 点击摘要栏
  DiffSheetHalf --> DiffSheetFull: 继续上拉
  DiffSheetFull --> DiffSheetHalf: 下拉
  DiffSheetHalf --> DiffSheetPeek: 下拉
  DiffSheetHalf --> ArticleDiffFullscreen: 点击长文变更项
  ArticleDiffFullscreen --> DiffSheetHalf: 点击「返回 Diff 列表」
  DiffSheetPeek --> CompanionDock: 全部合并 / 丢弃 / 退出审阅

  KeyboardAccessory --> CompanionDock: 收起键盘并切回画布
```

### 5.2 Apple Pencil 笔/手分流与手掌防误触状态机（`Phase 2`）

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> PenDrawing: pointerdown(pointerType='pen') 且笔/手分流开启
  Idle --> TouchGesture: pointerdown(pointerType='touch')
  TouchGesture --> PenDrawing: 检测到 pen 落笔（立即取消未提交 touch 平移）
  PenDrawing --> PalmCooldown: pen pointerup / pointercancel (启动 250ms 冷却)
  PalmCooldown --> PenDrawing: 250ms 内再次 pen 落笔
  PalmCooldown --> PalmCooldown: 忽略 250ms 内所有误触 touch 事件
  PalmCooldown --> Idle: 250ms 冷却结束
  TouchGesture --> Idle: 所有 touch 指针抬起
```

### 5.3 弹簧动效与性能护栏
- **按钮与胶囊微弹**：`type: 'spring', stiffness: 450, damping: 30`；按压态 `:active { transform: scale(0.95); }`（禁止动画 `width/height/top/left`）。
- **Bottom Sheet 三档吸附**：`type: 'spring', stiffness: 380, damping: 36`（零过冲回弹，干脆跟手）。
- **视图切换（画布 ↔ 长文）**：水平轻微位移 `12px` + `opacity` 交叉淡入（`180ms cubic-bezier(0.22, 1, 0.36, 1)`），严禁重度 3D 翻转。
- **手势期间模糊降级护栏**：当 Konva 处于持续单指平移或双指 Pinch 过程中（`isCanvasGesturing === true`），临时将大面积浮层从 `backdrop-filter: blur(12px)` 切换为 `backdrop-filter: none; background: rgba(255,255,255,0.97)`，手势结束后恢复毛玻璃，保障 iOS Safari 60fps 与显存稳定。
- **无障碍动效降级**：`@media (prefers-reduced-motion: reduce)` 下所有弹簧与位移动画降级为 `120ms opacity` 淡变或瞬时切换。

---

## 6. 分阶段研发落地与设计 QA 验收清单

### Phase 1 验收门禁（必过）
- [ ] **零横向溢出**：`375×667`、`390×844`、`768×1024`、`1180×820` 全视图 `scrollWidth <= clientWidth`。
- [ ] **零 Chrome 碰撞**：Playwright 断言 `Topbar`、流式 `Banner`、`AiJobProgressCapsule`、底部 `Dock / SelectionBar / DiffSheet` 任意两者包围盒交集面积为 `0`。
- [ ] **触控热区合规**：触控态所有顶栏、底栏、键盘栏、图元角标与关闭按钮命中框 `width >= 44px && height >= 44px`。
- [ ] **零键盘依赖完备性**：Phone 端仅靠触控完成「新建便签 → 改字（无 Safari 放大、无键盘遮挡）→ 选中移动 → 副本/复制粘贴 → 锁定与点击解锁 → 删除 → 撤销」。
- [ ] **长文与 Diff 闭环**：Phone 切入长文可见贴键盘 `44px` 横向格式栏与 `⋮⋮` 块操作 Sheet，无浮动 `ArticleBubbleMenu`；进入 Diff 审阅默认 Peek 态露出画布，三档拖拽顺畅，轻触画布角标弹对比卡，点击文章项切入全屏 `ArticleDiffView`。
- [ ] **Z-Index 零越界**：全站无超出 `50 → 60 → 110 → 120 → 130 → 140 → 150` 标尺的任意值，Portal 协作者列表不被顶栏裁切。

### Phase 2 验收门禁（必过）
- [ ] **Apple Pencil 体验**：Pad 竖/横屏落笔直绘、250ms 手掌防误触期间零误缩放、Pencil 4 色/3 粗细快捷条与「笔/手分流」开关清晰可达；外接妙控键盘热插拔时热区与锚点实时切换 `44px ↔ 32px`。
- [ ] **Pad 横屏分屏**：`24px` 显性拖拽手柄跟手无卡顿、`40% / 50% / 全屏` 切换顺滑、右侧 `ArticleOutlinePanel` 侧滑抽屉不遮挡顶栏、开分屏时左侧 Diff 抽屉自动折为 `44px` 窄轨。
- [ ] **离线暂存与 PWA**：断网出现 Flow Slot 琥珀色暂存提示条且不遮挡画布；PWA 独立模式顶部/底部安全区零裁切；HEIC 选图带转码进度反馈；导出优先拉起 Web Share。
