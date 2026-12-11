# Cattenbox Whiteboard 移动端与 Pad 端能力规划 PRD v1.0

| 项目 | 内容 |
| --- | --- |
| **文档版本** | **v1.0**（已定案，待 UI 设计与研发排期） |
| **产品名称** | Cattenbox Whiteboard（`whiteboard.cattenbox.com`） |
| **需求来源** | 现网只读代码审计 + Grill Me 两轮 8 项核心决策对齐（Whiteboard 移动端与 Pad 端能力规划） |
| **目标读者** | 产品 / UI 设计 / 前端与全栈研发 / QA 测试 / 安全审计 |
| **归档路径** | `docs/prd-mobile-pad-capabilities.md` |
| **编写日期** | 2026-12-11 |

---

## 1. 背景与核心目标

### 1.1 现网痛点（基于代码实测）
`cattenbox/whiteboard` 已完成桌面端核心闭环（React 19 + Konva 无限画布 + TipTap 长文分屏 + Yjs 实时协同 + Trigger.dev v4 异步 AI 编排 + 隔离草稿三向 Visual Diff），官网 `/` 与工作台首页 `/app` 已具备响应式能力并通过 `390×844` 零溢出 E2E。但在移动端（手机）与 Pad 端打开核心画板页 `/boards/:id`、分享页与协作/AI 流程时存在系统性断点：

1. **中小屏（`<=1050px`）布局大面积碰撞**：`Topbar` 折叠为 ~170px 三行孤岛，与固定定位的 `Toolbar`（`top-[88px]`）、`BoardArticleSplitPane`（`top-[72px]`）、`DraftReviewBanner/Drawer`、`ReadonlySeatBanner` 严重重叠；`SelectionFloatingBar` 硬编码 `rightInset=290` 在手机端向左裁切；`AiJobProgressCapsule` 在分屏开启时 `right: calc(480px + 16px)` 被推至手机屏外；`CollaboratorsPopoverList` 在滚动顶栏内被裁剪；`CanvasMinimap` 默认展开挡住底部状态条。
2. **触控与手写笔核心能力不可达**：删除、副本、复制/粘贴、全选、解锁锁定图元、快捷连线均仅靠键盘快捷键或桌面右键菜单触发；无 `pointerType === 'pen'` 与手掌防误触；`pointer: coarse` 仅在挂载时检测一次，无法响应 iPad 妙控键盘/触控板热插拔；画布内联文本框字号下限 `14px` 触发 iOS Safari 自动放大且忽略虚拟键盘遮挡。
3. **分屏长文（TipTap）与三向 Visual Diff 无法使用**：`ArticleBubbleMenu` 单行 ~700px 无换行无滚动，溢出屏幕且与 iOS 原生复制粘贴菜单冲突；`ArticleBlockHandle` 纯 hover 驱动；`ArticleOutlinePanel` 仅 `>=1280px` 可见；`DraftReviewDrawer`（352px 不可折叠）+ `BoardArticleSplitPane`（380px+）在手机和 Pad 竖屏几乎 100% 重叠，`CanvasDiffOverlay` 阻断触控平移。
4. **移动系统稳定性与 PWA 缺失**：缺 `manifest.json`、`viewport-fit=cover`、`100dvh`、safe-area 与 Service Worker；`BunWebSocketProvider` 无 `visibilitychange`/`pageshow` 前台重连；`y-indexeddb` 已安装且 `enableIndexedDbPersistence` 已实现但从未接线；Konva 未封顶 `3x` DPR 且 8000px 双画布 PNG 导出（峰值 ~512MB RAM）易触发 iOS Safari OOM 杀页；`BillingModal` 异步 `fetch` 后 `window.open` 被 iOS 弹窗拦截；不支持 HEIC 相册原图与 Web Share API。

### 1.2 Grill Me 8 项核心定案总表

| 决策项 | 最终拍板结论 | 架构与范围约束 |
| :--- | :--- | :--- |
| **Q1 产品载体形态** | **响应式 Web + 可安装 PWA** | 补齐 `manifest.json`、安全区 `100dvh`、轻量 App Shell SW 与 iOS 稳定性修复；免审核、100% 复用代码。 |
| **Q2 手机端定位（375–430px）** | **轻量伴侣 + 审阅与随手采集** | 做透浏览缩放、图钉评论、发起 AI 与三向 Diff 审阅、长文阅读与轻量编辑、随手贴便签/拍图；保留基础单选移动/改字/删除，不做重度多选连线精排。 |
| **Q3 Pad 端定位与 Apple Pencil（768–1194px）** | **完整主力创作端 + Apple Pencil 实用级** | 横/竖屏完整画布、长文与 Diff 创作；支持笔/手分流（笔直绘、单指平移/选）、手掌防误触、妙控键盘热插拔自适应；一期不做压感变宽墨水（不改 `PenShape` Schema）。 |
| **Q4 后台挂起与弱网防丢** | **前台秒级重连 + `y-indexeddb` 轻量防丢缓冲** | 补 `visibilitychange`/`pageshow` 自动重连；启用 `y-indexeddb` 仅防切后台杀页/短时断网丢字，上线自动 Yjs 合并，不承诺完整离线模式。 |
| **Q5 画布默认单指手势** | **手机单指平移+点击选中；Pad 笔直绘/单指平移+框选工具多选** | 贴合 iOS/iPadOS（Freeform/FigJam）肌肉记忆；Pad 工具栏提供显式框选工具，外接鼠标/触控板时自动恢复桌面态左键框选。 |
| **Q6 中小屏分屏与三向 Diff 布局** | **手机与 Pad 竖屏（`<1024px`）互斥全屏 Tab + 底部可折叠 Diff 抽屉；仅 Pad 横屏（`>=1024px`）保留左右分屏** | `<1024px` 彻底消除左右面板碰撞；点击文章 Diff 自动切入全屏长文 Diff；`CanvasDiffOverlay` 透传触控手势。 |
| **Q7 TipTap 触控写作、HEIC 与导出闭环** | **一次补齐完整体验** | 键盘顶部贴合横向格式栏 + 块点击菜单替代 hover 手柄；拍照/相册 HEIC 兼容；iOS 导出安全封顶 + Web Share API + 修复支付弹窗拦截。 |
| **Q8 研发交付分期** | **两阶段交付（Phase 1 → Phase 2）** | Phase 1 先交付响应式底座、手机伴侣完整闭环、iOS 止血与 WebKit/触控 E2E 门禁；Phase 2 紧接交付 Pad Pencil/横屏分屏、PWA、`y-indexeddb` 缓冲与 HEIC/Web Share。 |

### 1.3 明确 Non-Goals（一期与二期均不做）
- **不做原生 App / Capacitor / Tauri 打包与 App Store 上架**。
- **不做 Apple Pencil 压感/倾角变宽墨水**（不修改 `PenShape` 数据结构与 Yjs 编解码协议，留作 Phase 3 演进）。
- **不做手机端重度画布排版**（不放手机端多选框选、批量对齐分布、复杂连线编辑与完整矢量绘图工具箱）。
- **不做完整离线模式**（不支持无网环境下新建画板或离线浏览未缓存过的历史画板全库）。

---

## 2. 响应式断点体系与设备能力模型

### 2.1 四档标准断点（替换现网 10+ 散落任意断点）

| 档位标识 | 视口宽度范围 | 代表设备（E2E 必测） | 核心形态 |
| :--- | :--- | :--- | :--- |
| **`phone`** | `< 640px` | iPhone SE (`375×667`)、iPhone 14/15 (`390×844`)、Pro Max (`430×932`) | 轻量伴侣：单行顶栏 + 底部 5 入口 Dock + 互斥画布/长文 Tab + 底部抽屉 |
| **`pad-portrait`** | `640px – 1023px` | iPad mini (`744×1133`)、iPad 10/Air (`768×1024` / `820×1180`)、iPad Pro 11" (`834×1194`) | 主力创作（竖屏）：单行顶栏 + 紧凑创作工具栏 + 互斥画布/长文 Tab + Bottom Sheet 属性/Diff |
| **`pad-landscape`** | `1024px – 1279px` | iPad 横屏 (`1024×768` / `1180×820` / `1194×834`) | 主力创作（横屏）：保留左右分屏（画布 + 长文）、可折叠侧栏/大纲抽屉与完整创作工具栏 |
| **`desktop`** | `>= 1280px` | MacBook / 桌面显示器 (`1280×800` / `1440×900`+) | 保持现网完整桌面工作台零退化 |

### 2.2 动态输入源与安全区底座
1. **统一响应式 Hook（`useWorkspaceViewport`）**：取代未实际生效的 `useIsMobile()` 与零散 `max-[1050px]`，实时输出：
   - `tier`: `'phone' | 'pad-portrait' | 'pad-landscape' | 'desktop'`
   - `inputMode`: 动态监听 `window.matchMedia('(pointer: coarse)')` 与 `(any-pointer: fine)` 的 `change` 事件，支持 iPad 插拔妙控键盘/触控板时实时在 `touch` 与 `precision` 模式间切换（无需刷新页面）。
   - `visualViewport`: 监听 `window.visualViewport` 的 `resize` 与 `scroll`，输出键盘抬起高度 `keyboardInset`，驱动画布文本框、TipTap 键盘工具栏和评论输入框避让。
2. **视口与安全区 CSS 底座**：
   - `index.html` 升级 `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />`。
   - 全局根容器与所有全屏视图（`LandingPage`、`BoardHome`、`EditorPage`、`PublicBoardView`、`PublicArticleView` 及各 Modal）从 `100vh`/`h-screen` 统一迁移为 `100dvh`/`h-dvh`。
   - 为顶部栏、底部 Dock、底部抽屉预留 `env(safe-area-inset-top / bottom / left / right)`，全画板容器启用 `overscroll-behavior: none` 阻止 iOS 橡皮筋下拉误刷页面。
   - 移除 `src/tailwind.css` 中 `body` 的 `background-attachment: fixed`，防止 iOS Safari 缩放/滚动时整页重绘抖动。
3. **触控人体工学规范（覆盖 `DESIGN.md` 触控态）**：
   - 桌面键鼠态维持 `32px` 紧凑控件；
   - `inputMode === 'touch'` 或 `tier` 为 `phone`/`pad-*` 时，所有可点击按钮、工具图标、Tab 项与关闭手柄最小命中热区 **`>= 44×44px`**（可通过外扩 padding 实现，保持视觉精致），相邻核心按钮间距 `>= 8px`。

---

## 3. 工作台 Chrome 与空间预算体系（零碰撞架构）

### 3.1 统一布局骨架（废除盲目 `fixed top-[72px]` 叠罗汉）

```mermaid
flowchart TB
  subgraph Phone_PadPortrait["Phone (<640px) & Pad Portrait (640-1023px)"]
    T1["顶部单行 Topbar (52px + safe-top): 返回 | 标题 | 画布/长文切换 | 协作者/AI/更多"]
    B1["流式状态条插槽 (仅激活时占高): 只读席位 / 视口跟随 / Draft 审阅 Banner"]
    M1["主工作区 (flex-1, min-h-0): 全屏画布 OR 全屏 TipTap 长文 (互斥)"]
    C1["AI 进度条 (贴底栏上方 8px, 全宽紧凑条 44px)"]
    D1["底部 Dock / Bottom Sheet (56px + safe-bottom): 伴侣入口 OR 选中图元操作条 OR 可折叠 Diff 抽屉"]
    T1 --> B1 --> M1 --> C1 --> D1
  end
```

### 3.2 各核心 Chrome 模块多端规格

| 模块 | Phone (`<640px`) | Pad Portrait (`640–1023px`) | Pad Landscape (`1024–1279px`) | Desktop (`>=1280px`) |
| :--- | :--- | :--- | :--- | :--- |
| **Topbar** | 单行 `52px + safe-top`：返回、截断标题、画布/长文切换、`⋯` 溢出菜单（分享/协作列表/导出/版本/设置） | 单行 `56px + safe-top`：返回、标题、画布/长文切换、协作头像栈（Portal 弹出防裁切）、分享、`⋯` | 桌面紧凑单行（单排不折行，隐藏次要文字标签仅留图标+Tooltip） | 保持现网 |
| **Toolbar（创作工具栏）** | **不显示左侧竖栏**；收敛为底部 5 入口伴侣 Dock：`浏览/选中` · `便签` · `拍图/相册` · `评论` · `AI` | 左侧或底部悬浮单排创作条（含显式 `框选` 工具 + `画笔` + `基础图形/连线/便签/文本/图片/评论/AI`） | 左侧 `56px` 竖排工具栏（触控热区 44px，显式含 `框选` 与 `Apple Pencil` 状态指示） | 保持现网 |
| **Inspector（属性面板）** | **Bottom Sheet**（选中图元点击操作栏「样式」打开，或顶栏 `⋯` 打开画板设置） | **Bottom Sheet**（三档可拖高度：收起/半屏/全屏，空选态亦可调出画板默认设置） | 右侧可折叠浮层（默认在打开分屏长文时自动收起，零重叠） | 保持现网右侧常驻 |
| **SelectionFloatingBar** | 废弃 `rightInset=290`；改为**底部贴靠操作条**（覆盖 Dock，含全部触控可达命令） | 底部居中或图元上方视口夹紧浮条（补齐全部触控命令，移除硬编码偏移） | 图元上方智能夹紧浮条（动态感知右侧面板/分屏真实宽度） | 保持现网并改用动态 inset |
| **CanvasMinimap & 状态条** | **默认隐藏**；合并为画布右下角单颗轻量缩放胶囊（如 `100%`，点击弹出「适配全屏 / 重置 100% / 开关小地图」） | 默认收起为右下角缩放胶囊（不遮挡内容） | 默认可开关（不与 AI 胶囊重叠） | 保持现网 |
| **CollaboratorsPopover** | 通过 Radix Portal 渲染至 `document.body` 或 Bottom Sheet，彻底根治顶栏 `overflow-x-auto` 裁切 | 同左（Portal 渲染） | 同左 | 保持现网 |

### 3.3 触控态必补的「零键盘依赖」核心操作清单
现网以下 6 项高频动作仅能靠键盘快捷键或右键菜单触发，Phase 1 必须在触控 `SelectionFloatingBar` / 长按上下文菜单中全部暴露：
1. **删除（Delete）**
2. **创建副本（Duplicate）**
3. **复制 / 剪切 / 粘贴（Copy / Cut / Paste）**（利用内存剪贴板 + `navigator.clipboard` 优雅降级，长按画布空白处可触发「粘贴」）
4. **解锁锁定图元（Unlock）**：触控点选已锁定图元时，不再在 `onSelectShape` 直接静默吞掉点击，而是显示虚线锁定外框 + 底部单一动作条「已锁定 · 点击解锁」
5. **层级与更多（置于顶层/底层、锁定、AI 局部改写/拓展）**
6. **撤销 / 重做（Undo / Redo）**：在 Phone 顶栏与 Pad 工具栏提供常驻一键撤销/重做按钮（触控端无 `Cmd+Z`）。

---

## 4. 画布触控手势、Apple Pencil 与内联文本输入

### 4.1 多端画布手势矩阵

| 操作 | Phone (`<640px`, Touch) | Pad (`Touch + Apple Pencil`) | Pad（外接鼠标/触控板 `pointer: fine`） |
| :--- | :--- | :--- | :--- |
| **单指拖拽空白处** | **平移画布** | **平移画布**（切换至显式 `框选工具` 时为矩形框选） | 左键拖拽框选 / 空格+拖拽平移 |
| **双指捏合 / 双指拖** | **缩放 + 平移画布**（已支持，保持平滑） | **缩放 + 平移画布** | 双指触控板缩放/平移 |
| **单击图元** | 选中该图元（唤起底部操作条；锁定图元弹解锁条） | 选中该图元；支持点击「多选开关」追加点选 | 左键选中 / `Shift` 多选 |
| **双击画布 / 图元** | 双击图元进入文本编辑（双指容差从 `6px` 放宽至 `24px`）；双击空白不误建乱飞文本框（通过底栏新建便签） | 双击图元编辑文字；双击空白新建文本（容差 `24px`） | 保持现网桌面行为 |
| **长按（450ms）** | 长按空白唤起轻量操作菜单（粘贴 / 新建便签 / 拍图）；长按图元唤起上下文操作 | 同左（无右键菜单时的触控替代） | 右键上下文菜单 |
| **Apple Pencil 触碰** | 不适用 | **直接落墨绘制**（即使当前处于平移/选中态，落笔即画笔；支持顶栏/工具栏一键切换「笔可点选」模式） | 不适用 |
| **拖拽缩放/旋转手柄** | 粗锚点 `18px` + `44px` 隐形命中区；单指拖图元移动 | 同左；动态随 `pointer: coarse/fine` 切换 `18px`/`9px` | 桌面 `9px` 锚点 |

### 4.2 Apple Pencil 实用级架构规范（Phase 2）
- **零 Schema 变更原则**：继续沿用现有 `PenShape` 的 `points: number[]` 折线渲染与 Yjs 同步协议，不引入压感数组或服务端校验改动。
- **指针分流与手掌防误触（Palm Rejection）状态机**：
  1. 在 `CanvasBoard` 的 `pointerdown` 中首先读取 `nativeEvent.pointerType`（`'pen' | 'touch' | 'mouse'`）。
  2. 当检测到 `pointerType === 'pen'`：
     - 标记 `activePenPointerId` 与 `penActiveUntil = now + 250ms`；
     - 自动取消任何正在进行的 `touch` 平移或未提交的误触手势；
     - 在「笔/手分流」开启（Pad 默认开启）时，直接以自由画笔（或上次使用的笔类工具：画笔/荧光笔/橡皮擦）开始落墨；
     - 笔触结束后保留 `250ms` 手掌冷却期，屏蔽紧随其后误落的手掌 `touch` 事件，彻底杜绝写字时手掌把画布缩飞或打断线条。
  3. 仅当无活跃 `pen` 指针且过冷却期时，响应 `touch` 单指平移与双指 Pinch。
  4. **Pencil 工具快捷条**：检测到本会话首次出现 `pointerType === 'pen'` 时，Pad 工具栏自动浮现轻巧的「笔/手分流」切换开关与常用 4 色/3 粗细快捷点，减少换笔路径。

### 4.3 画布内联文本编辑 iOS 修复（Phase 1）
1. **消除 iOS Safari 自动放大**：`CanvasBoard` 中编辑态 `<Textarea>` 的计算 CSS `font-size` 严禁低于 `16px`。若当前画布缩放导致目标视觉字号 `<16px`，使用 `fontSize: 16px` 配合 `transform: scale(targetPx / 16)` + `transformOrigin: 'top left'` 视觉还原，防止 Safari 强制缩放整页。
2. **同步聚焦拉起软键盘**：移除 `setTimeout(() => openTextEditor(...), 0)`，将编辑态 DOM 挂载与 `.focus()` 保持在用户 `tap/dbltap` 同步事件栈内（或预先挂载隐藏只读桥接焦点），确保 iOS Safari 100% 稳定拉起软键盘。
3. **`visualViewport` 防遮挡**：键盘弹出导致 `visualViewport.height` 收缩时，检测 `<Textarea>` 底部是否被遮挡；若被遮挡，临时平移画布 Stage `y` 偏移，将正在输入的行保持在键盘上方至少 `32px` 处，收起键盘后恢复自然操作。

---

## 5. 分屏长文（TipTap）与 AI 异步 / 三向 Visual Diff 体验

### 5.1 画布 / 长文多端视图切换
- **Phone & Pad Portrait（`<1024px`）**：
  - 顶部单行栏提供清晰的 **「画布 | 长文」Segmented Control**（若当前画板尚无关联文章，点击「长文」提供一键新建或关联已有文章）；
  - 在画布中点击文章卡片，平滑切入全屏长文视图；长文视图左上角提供「返回画布」并精准保持返回前的缩放与视口位置。
- **Pad Landscape（`>=1024px`）**：
  - 保留左右分屏（`BoardArticleSplitPane`），支持预设比例快速切换（`40%` / `50%` / `全屏长文` / `收起`）；
  - 分屏拖拽手柄从 `w-2.5 opacity-0` 升级为 **显性居中胶囊手柄 + `24px` 触控热区**；
  - `ArticleOutlinePanel` 解除 `hidden xl:flex` 限制，改为通过长文顶栏「大纲」图标滑出右侧轻量抽屉（Pad 竖屏/横屏均可一键查看与跳转标题）。

### 5.2 TipTap 触控写作体验（Phase 1）
1. **键盘顶部格式工具栏（Keyboard Accessory Bar）**：
   - 在触控态（`inputMode === 'touch'` 或 `<1024px`），隐藏原桌面浮动 `ArticleBubbleMenu`（根治 700px 溢出及与 iOS 原生拷贝/粘贴栏打架）；
   - 当 TipTap 编辑器聚焦时，在 `visualViewport` 底部（紧贴虚拟键盘正上方，高度 `44px`）渲染单行横向可滚动格式条（两侧带渐隐滚动提示）：
     - 左固定区：`+` 插入块（唤起 Slash 菜单） · `AI 改写`
     - 中间滚动区：`H1/H2/H3` · `加粗` · `斜体` · `删除线` · `行内代码` · `无序/有序/待办列表` · `引用` · `代码块` · `插入图片/拍照` · `链接`
     - 右固定区：`撤销` · `重做` · `收起键盘`
2. **替代 Hover 块手柄（`ArticleBlockHandle`）**：
   - 触控态下当前光标所在块左侧常驻显示 `⋮⋮` 轻量锚点（点击热区 `44×44px`），点按唤起底部轻量块操作 Sheet（上移一层、下移一层、转换块类型、复制块、删除块、AI 改写此段）。
3. **弹层键盘避让**：Slash 菜单与 `ArticleRewritePreview` 在 `<1024px` 不再依赖原始光标 `x/y` 绝对定位，统一以贴合键盘上方的固定卡片或底部 Sheet 呈现，确保 390px 宽屏下按钮完整可点、文字清晰可读。

### 5.3 AI 异步进度胶囊与三向 Visual Diff（Harness）
1. **`AiJobProgressCapsule` 定位重塑（Phase 1）**：
   - 删除 `right: calc(var(--split-pane-w, 480px) + 16px)` 的越界逻辑；
   - `<1024px`：全宽紧凑横条（`left-3 right-3`，贴于底部 Dock 上方 `8px`，高 `44px`），显示实时阶段、进度点与「查看/取消」；点击展开详情 Bottom Sheet（查看流式日志、轮次修订输入或跳转成品）。
   - `>=1024px`：锚定于画布区右下角（计算容器可用宽度而非固定 `480px`），若分屏开启则自动避让分屏左边缘 `16px` 且保证不越出左边界。
2. **三向 Visual Diff 移动端/Pad 审阅闭环（Phase 1）**：
   - **审阅 Banner**：融入顶栏下方流式槽位，零遮挡。
   - **可折叠三档底部抽屉（`<1024px` 替代左侧 352px 不可折叠 `DraftReviewDrawer`）**：
     - **Peek 态（~68px，默认进入态）**：左侧显示 `绿增 / 黄改 / 红删` 计数徽标，右侧常驻「全部合并」主按钮与「丢弃」次按钮，上拉手柄展开列表——进入审阅时第一眼直接看清画布 Diff！
     - **Half 态（45% 屏高）**：可滚动变更项列表，点击某项自动将画布视口平滑居中至该图元并高亮脉冲；支持单项勾选/取消合并。
     - **Full 态（90% 屏高）**：长列表筛选或全屏查看修订说明。
   - **长文 Diff 无碰撞联动**：在 `<1024px` 点击变更列表中的「文章修改项」时，自动收起抽屉并切入全屏 `ArticleDiffView`，顶部提供「返回 Diff 列表」与「保留/拒绝本段修改」。
   - **画布 Diff 透传手势**：`CanvasDiffOverlay` 的高亮外框设为 `pointer-events-none`，仅右上角小状态徽标（`+` / `~` / `-`）保持 `pointer-events-auto`；点击徽标弹出底部紧凑对比卡片（Phone）或视口边界夹紧的 Popover（Pad），绝不阻断在 Diff 区域上方进行双指缩放或单指平移。
   - **Pad 横屏（`>=1024px`）**：保留左侧 `DraftReviewDrawer` 并增加一键折叠按钮；打开右侧 `BoardArticleSplitPane` 查看文章 Diff 时，自动将左侧抽屉收折为窄栏，确保画布与文章均有充裕空间。

---

## 6. 协同、评论、媒体采集、导出与 PWA / 稳定性工程规范

### 6.1 实时协同与防丢缓冲
1. **前台秒级重连（Phase 1）**：
   - `BunWebSocketProvider` 新增 `document.addEventListener('visibilitychange')`、`window.addEventListener('pageshow')` 与 `focus` 监听。
   - 当页面从隐藏切回 `visible` 时，若 WebSocket 非 `OPEN` 或距上次心跳响应超 `8s`，立即关闭僵死连接并触发零退避首轮重连（目标切回前台 `< 1.5s` 恢复绿色协同态）；同时重置后台期间被挂起的 `setInterval` 心跳计时器。
   - 触控用户在 `pointerup` / `pointercancel` 后自动清理远端光标坐标，避免其他协作者屏幕上残留悬空手指光标。
2. **`y-indexeddb` 轻量防丢缓冲（Phase 2）**：
   - 正式接线现有 `BoardCollaborationStore.enableIndexedDbPersistence(dbName)`，DB 命名严格包含作用域：`cbx-yjs:${userId}:${boardId}`（访客/只读分享态不落盘）。
   - **交互预期**：仅作为「切后台被 Safari 杀页 / 电梯地铁短时断网」的本地防丢缓冲；断网编辑时顶部状态条提示「当前离线，已暂存本机，恢复网络后自动合并」，恢复在线后走 Yjs CRDT 自动同步。
   - **安全与容量强约束**：
     - 退出登录（Clerk `signOut`）、切换账号/组织、或同步接口返回 `401/403`（画板权限被撤销或被移出组织）时，**立即同步调用删除/清空对应 `IndexedDB` 数据库**，杜绝残留越权内容；
     - 维护本地索引元信息，执行 LRU 淘汰（最多保留最近 `20` 个画板或总占用 `<= 50MB`）。

### 6.2 图钉评论（`CommentPinsLayer`）修复（Phase 1）
- Phone 端点击图钉或「新建评论」时，直接以 **Bottom Sheet** 展示完整评论线程与回复框（输入框 `font-size: 16px`），彻底解决 304px 弹窗在画布边缘被裁切和键盘遮挡问题。
- Pad 端保留图钉旁弹出气泡，但增加基于 `stageSize` 与 `visualViewport` 的四向边界夹紧算法，确保任何象限的图钉弹窗 100% 落在可视区内。
- 「已解决评论」入口收纳至顶栏评论筛选器内，移除 `bottom-5 right-5` 与 Minimap/AI 胶囊冲突的孤立按钮。

### 6.3 媒体采集（HEIC）、导出（Web Share）与分享/支付修复
1. **支付弹窗与分享路由止血（Phase 1）**：
   - `BillingModal.tsx`：移除 `await fetch()` 之后调用 `window.open()` 的异步弹窗模式；改为点击后同步预开窗口再赋值 `location.href` 或在当前标签页直接跳转到 Creem Checkout（含完整回跳 URL），100% 规避 iOS Safari 弹窗拦截。
   - `/public/boards/$shareId`：48px 顶栏在 `<=640px` 收敛为紧凑布局（标题省略 + 评论/导出图标化，不挤换行）；`/public/articles/$shareId` 修复 `[data-col-count="3"|"4"]` 在 `<=680px` 覆盖回多栏的 CSS 优先级问题（全部强制降为单栏）。
2. **导出防 OOM 与 iOS 兼容（Phase 1）**：
   - 移动端（`isMobileOrTouch` 或 iOS/iPadOS UA）将 PNG 导出最大边从 `8000px` 安全封顶为 **`4096px`**（且限制总像素面积 `<= 16,777,216 px`，将双画布内存峰值压至 `<= 128MB`），同时提供清晰导出进度提示；
   - 修复 `App.tsx:2079` 同步 `URL.revokeObjectURL(url)` 竞态，改为延迟 `60s` 后释放，防止 iOS Safari 尚未开始读取 Blob 就报错。
3. **拍照/相册采集、HEIC 兼容与 Web Share API（Phase 2）**：
   - 手机端底栏「拍图/相册」按钮绑定 `<input type="file" accept="image/*" />`，在 iOS 上原生弹出「照片图库 / 拍照 / 选取文件」三选一系统菜单；
   - `fileValidation.ts` 放行 `image/heic` / `image/heif` 与 `.heic`/`.heif` 后缀；若浏览器无法原生 `createImageBitmap` 解码，动态按需懒加载客户端 HEIC 解码模块（零首屏体积增加），转码并压缩为 `<= 2048px` WebP/JPEG 后走既有上传链路；
   - 导出 PNG / Markdown / JSON 时，检测 `navigator.canShare?.({ files: [file] })`，支持则优先调用原生 **Web Share API**（直达「存储图像」至相册、微信、AirDrop、文件 App），不支持时无缝回退传统下载。

### 6.4 PWA 壳与 iOS Safari 性能护栏
1. **PWA 可安装闭环（Phase 2）**：
   - 新增 `public/manifest.json`（`name: "Cattenbox Whiteboard"`, `short_name: "Whiteboard"`, `start_url: "/app"`, `display: "standalone"`, `theme_color` 与 `background_color` 匹配品牌色，提供 `192×192`、`512×512` 及 `maskable` 图标）；
   - `index.html` 补充 `apple-mobile-web-app-capable="yes"`、`apple-mobile-web-app-status-bar-style="default"`、`apple-mobile-web-app-title="Whiteboard"`、`theme-color`；
   - 轻量 Service Worker（仅做静态构建产物 App Shell 缓存与版本更新提示 Toast；**严格排除 `/api/*`、Clerk Auth、Yjs WebSocket、Creem 与私有媒体 URL**，永不缓存用户隐私数据）。
2. **性能与显存护栏（Phase 1）**：
   - 移动端显式设置 `Konva.pixelRatio = Math.min(window.devicePixelRatio || 1, 2)`（相比 3x iPhone 降低约 55% Backing-Store 显存）；
   - `loadedImages` 改造为带最大容量（例如移动端 60 张）的 LRU 缓存，离屏且超限时释放旧纹理；
   - `routeTree.tsx` 将 `CanvasBoard`、`ArticleEditor` 等重模块改为路由/视图级 `React.lazy` 拆分，缩短手机端打开 `/app` 首屏解析耗时；
   - 画布持续双指缩放/拖拽手势期间，临时暂停非必要大面积 `backdrop-filter: blur(18px)` 合成重绘，保障 60fps 流畅度与续航。

---

## 7. 两阶段交付路线图与验收门禁

### Phase 1：响应式底座 + 手机伴侣闭环 + iOS 稳定性止血 + 触控/WebKit E2E（优先上线）

**交付范围**：
1. **基础设施与断点收敛**：`useWorkspaceViewport`（4 档断点 + 动态 `pointer` + `visualViewport`）、`100dvh` + `viewport-fit=cover` + `safe-area` + 移除 `background: fixed`。
2. **画板工作台零碰撞重构**：单行紧凑 `Topbar`（Portal 协作列表）、手机底部 5 入口伴侣 Dock、去除 `rightInset=290` 的底部贴靠 `SelectionFloatingBar`（补齐删除/副本/复制粘贴/解锁/撤销重做）、`Inspector` Bottom Sheet、缩放胶囊收纳 Minimap。
3. **触控手势与内联文本修复**：手机默认单指平移+点选、双指容差放宽、长按上下文菜单、内联 `<Textarea>` 16px 防放大 + 同步聚焦 + 键盘避让。
4. **互斥长文与 TipTap 触控工具栏**：`<1024px` 画布/长文全屏 Tab、键盘顶部贴合格式条、块点击操作菜单替代 hover 手柄、Slash/改写预览键盘避让。
5. **AI 进度与三向 Diff 移动端闭环**：`AiJobProgressCapsule` 防越界、`DraftReviewDrawer` 三档底部抽屉、`CanvasDiffOverlay` 透传触控手势与底部对比卡片、长文 Diff 自动全屏联动。
6. **评论、分享、支付与 iOS 止血**：评论 Bottom Sheet / 边界夹紧、分享页 390px 与多栏修复、`BillingModal` 防弹窗拦截、`BunWebSocketProvider` 前台 `visibilitychange` 秒级重连、Konva DPR 封顶 2x、PNG 导出 4096px 封顶 + `revokeObjectURL` 修复、LRU 图片纹理缓存与路由懒加载。
7. **Playwright 自动化测试门禁**：扩展 `playwright.config.ts` 增加触控与 WebKit 矩阵：
   - `phone-390x844-touch`（WebKit + Chromium，`hasTouch: true`）
   - `pad-portrait-768x1024-touch`（WebKit，`hasTouch: true`）
   - `pad-landscape-1180x820-touch`（WebKit，`hasTouch: true`）
   - 必测用例：`/boards/:id` 零横向溢出、Topbar 与悬浮层零重叠碰撞断言、单指平移/点选/删除/解锁锁定图元、开启分屏长文与键盘格式栏零溢出、AI 进度条与三向 Diff 抽屉三档切换不遮挡画布、分享页 390px 渲染校验。

**Phase 1 验收通过标准（Definition of Done）**：
- `tsc --noEmit`、全量 `bun test`、桌面 + 手机/Pad 触控 & WebKit Playwright E2E 全部绿灯；
- 真机 iPhone Safari 打开 `whiteboard.cattenbox.com` 完成端到端旅程：**登录 → `/app` 进入画板 → 单指逛画板 & 双指缩放 → 点图钉评论 → 新建便签改字（无页面自动放大、无键盘遮挡）→ 切长文用键盘栏排版 → 发起 AI 生成并展开/收起底部抽屉审阅合并 Diff → 导出 PNG 无闪退 → 切后台 1 分钟回来 1.5s 内自动重连**。

---

### Phase 2：Pad 深度创作（Apple Pencil + 横屏分屏）+ 可安装 PWA + `y-indexeddb` 防丢缓冲 + HEIC & Web Share

**交付范围**：
1. **Pad 主力创作与 Apple Pencil 实用级**：`pointerType === 'pen'` 笔/手分流、250ms 手掌防误触冷却、显式框选多选工具、妙控键盘/触控板热插拔动态热区与锚点切换、Pad 横屏显性分屏拖拽手柄 + 预设分屏比例 + 可滑出 `ArticleOutlinePanel` + Diff 抽屉与分屏智能互斥折叠。
2. **可安装 PWA 壳**：`manifest.json`、全套图标、Apple Web App meta、轻量 App Shell Service Worker（严禁缓存业务 API/私有数据）+ 版本更新刷新提示。
3. **`y-indexeddb` 轻量防丢缓冲**：接线 `enableIndexedDbPersistence`（`cbx-yjs:${userId}:${boardId}`）、离线暂存状态提示、恢复在线 CRDT 自动合并、**登出/切号/401/403 强制清空本地 DB** 及 20 板 / 50MB LRU 淘汰策略。
4. **媒体采集与原生分享闭环**：客户端懒加载 HEIC/HEIF 兼容转码上传、导出接入 Web Share API（支持直存相册/微信/AirDrop，优雅降级下载）。

**Phase 2 验收通过标准（Definition of Done）**：
- iPadOS Safari + Apple Pencil 实测：手掌贴屏书写 30 秒零误缩放/零断线、单指顺畅平移画布、插拔妙控键盘锚点与热区实时切换、横屏画布+长文+大纲+Diff 全流程无拥挤；
- iOS / iPadOS「添加到主屏幕」以独立全屏无浏览器地址栏模式运行，安全区零裁切，发版后出现更新提示；
- 断网编辑后强杀标签页重新打开，本地缓冲内容无损恢复并在联网后成功合并至远端；撤销权限或登出后 `IndexedDB` 对应画板记录验证清空为 `0`；
- iPhone 相册直接选取 `.heic` 原图上传成功，导出 PNG 可直接调起系统分享菜单保存至相册。

---

## 8. 风险清单与缓解措施

| 风险 | 影响 | 缓解策略 |
| :--- | :--- | :--- |
| **iOS Safari 软键盘 `visualViewport` 偏移在不同 iOS 版本表现差异** | 键盘格式条或内联文本框偶发跳动/错位 | 采用 `visualViewport.offsetTop + visualViewport.height` 精确计算底边，并在 Phase 1 WebKit 自动化 + 真机 iOS 17/18 上双端实测兜底。 |
| **`y-indexeddb` 引发旧数据回放覆盖或越权缓存残留** | 数据冲突或安全风险 | 严格按 `userId:boardId` 分库、只读访客不启用、在登出与 `401/403` 响应拦截器中强制 `deleteDatabase`，并补专项单测覆盖。 |
| **Service Worker 错误缓存鉴权页或旧版前端入口导致白屏** | 线上更新后用户卡死旧版本 | SW 仅缓存带哈希的静态资源与离线壳，`index.html` 走 Network-First，API/Auth/WS 全量直通不拦截，提供一键跳过等待刷新。 |
| **HEIC 客户端解码库体积过大拖慢首屏** | 手机首屏变慢 | 仅当用户选中 `.heic/.heif` 且浏览器原生无法解码时，通过动态 `import()` 按需加载，不影响非 HEIC 用户首屏 Bundle。 |
