# SEO 优化与推广 — 设计文档

**日期**: 2026-06-20
**项目**: Cattenbox(Infinite Whiteboard)
**范围**: 技术 SEO + 推广策略
**目标市场**: 海外 / 英文为主(Google SEO + 海外渠道)

---

## 背景与现状

Cattenbox 是 React 19 + Vite 的纯 SPA,由 Hono/Bun 用 catch-all 返回同一个 `index.html`。当前 SEO 现状:

- 爬虫拿到的是空壳 `index.html`,看不到任何客户端渲染的内容。
- `index.html` 有基础 meta(description / OG / twitter),但全站共用一套 "Cattenbox" 文案,`lang="en"` 写死。
- **无 `robots.txt`,无 `sitemap.xml`。**
- 公开文章(`GET /public/articles/:shareId`)已通过 `server/seo.ts` 的 `renderPublicArticleHtml` 注入动态 OG 标签(标题 + 摘要),但**正文仍是客户端渲染**,Google 抓不到。
- `og:image` 指向图标,而非分享大图。
- 部署:Dokploy(Docker),带 Cloudflare `_headers` / `_redirects`。

**已有可复用资产**:
- `articles` 表已存渲染好的 `html` 字段(无需服务端重跑 TipTap)。
- `server/seo.ts` 已有"向 `</head>` 注入"的模式与 `escapeHtml`。
- 文章已有 `title` / `excerpt` / `publicShareId` / `publishedAt` 等字段。

---

## 关键决策

| 决策点 | 选择 | 理由 |
|--------|------|------|
| 范围 | SEO + 推广策略一起,拆成子项目分批做 | 体量大,需解耦推进 |
| 目标市场 | 海外 / 英文,聚焦 Google | 不做百度/微信/hreflang,简化 |
| 内容杠杆 | 官方博客 / 教程 | 工具落地页只能排品牌词,需可收录内容 |
| 博客实现 | 复用现有 TipTap 文章 + 公开分享系统 | 最少重复建设,产品内写作即发布 |
| SPA 可收录方案 | **方案 A:服务端内容注入**(非 SSR 框架迁移) | 工具 SEO 面窄(落地页+博客),最小改动覆盖全部需求 |

**被否决的方案**:
- 迁移到 SSR 元框架(TanStack Start / Next):大规模重写,Konva 画布迁移成本高,对"主体在登录后"的工具是杀鸡用牛刀。
- 构建期预渲染:文章是动态 DB 内容,发布即收录的需求不适配。

---

## 子项目拆分

| # | 子项目 | 性质 | 依赖 | 本轮 |
|---|--------|------|------|------|
| **S1** | 技术 SEO 地基 | 代码 | 无 | ✅ 完整设计 |
| **S2** | 博客系统(复用文章) | 代码 | S1 | 概要 |
| **S3** | 落地页 SEO 优化 | 代码 | S1 | 概要 |
| **S4** | 推广策略与执行 | 文档 | S2/S3 上线后 | 概要 |

每个子项目独立成一份 spec → plan → 实现。本设计完整覆盖 **S1**,S2–S4 给出范围概要供后续各自展开。

---

## S1:技术 SEO 地基(完整设计)

### 交付能力

1. **服务端渲染注入(方案 A)** — 公开内容页返回的 HTML 带真实正文 + 正确 meta。
2. **`sitemap.xml`** — 动态生成,列出落地页 + 所有已发布文章。
3. **`robots.txt`** — 允许抓取公开页,屏蔽 app 内部路由,指向 sitemap。
4. **结构化数据(JSON-LD)** — 文章页 `Article` schema,首页 `WebSite` / `SoftwareApplication` schema。
5. **统一 SEO meta 工具** — 把散落的 meta 收口成可复用模块(title、description、canonical、og:image、hreflang 预留)。

### 架构原则

SPA 主体不动,只在 Hono 层做服务端渲染注入。核心扩展 `server/seo.ts`(纯函数,无副作用,易测),`server/index.ts` 负责接线。

```
server/
  seo.ts      ← 扩展:meta 注入 + JSON-LD + sitemap/robots 生成器(纯函数)
  index.ts    ← 接线:新增 /sitemap.xml、/robots.txt 路由,改造文章页与首页注入
```

### 组件(`server/seo.ts` 纯函数)

| 函数 | 职责 | 输入 → 输出 |
|------|------|------------|
| `injectMeta(html, meta)` | 注入 title/description/canonical/og/twitter 到 `<head>` | baseHtml + meta → html |
| `injectArticleContent(html, article)` | 注入 `articles.html` 正文到 `#root`,加 `Article` JSON-LD | baseHtml + article → html |
| `renderLandingMeta(html)` | 首页专属 meta + `SoftwareApplication` JSON-LD | baseHtml → html |
| `buildSitemap(baseUrl, articles)` | 生成 sitemap.xml | url + 文章列表 → xml |
| `buildRobots(baseUrl)` | 生成 robots.txt | url → text |

> `renderPublicArticleHtml`(现有)被 `injectMeta` + `injectArticleContent` 取代/重构。

**关键复用点**:正文直接用 `articles.html`,服务端无需重跑 TipTap。

### 接线(`server/index.ts`)

- `GET /public/articles/:shareId` → `injectMeta` + `injectArticleContent`(替换现有仅注入 OG 的逻辑)。
- `GET /sitemap.xml` → 查已发布文章(`publishedAt IS NOT NULL`)→ `buildSitemap`。
- `GET /robots.txt` → `buildRobots`。
- `GET /` 及 catch-all 命中首页 → `renderLandingMeta`。

### 数据流(文章页)

```
爬虫/用户 GET /public/articles/article_xxx
  │
  Hono 路由(index.ts):查 DB → title, excerpt, html, publicShareId, publishedAt, updatedAt
  ├─ 未找到 / 未发布 → 返回原始 index.html(SPA 自行显示 404 文案)
  └─ 命中:
       injectMeta(html, { title, description=excerpt, canonical, og:image, type:article })
       injectArticleContent(html, article)   // 注入 <article> 正文 + Article JSON-LD
       → 返回带真实正文的 HTML
  │
  浏览器:SPA 启动 → PublicArticleView 正常 fetch/接管,交互不变
```

### 防 cloaking(合规)

服务端注入的正文 **= 用户最终看到的内容**,对爬虫和真人返回同一份 HTML。注入正文放进 `#root`,React 挂载时用自身渲染覆盖——这是 Google 明确允许的渐进增强,不是 cloaking。

### 边界与错误处理

- 文章未发布 / 取消公开 → 不注入正文,sitemap 不含它。
- `articles.html` 为空(老数据)→ 回退用 `excerpt` 纯文本,不阻断。
- HTML 注入安全 → `title` / `excerpt` 走现有 `escapeHtml`;正文 `html` 是产品内 TipTap 受控输出,沿用现有信任边界(与现状一致,不额外清洗)。
- canonical / baseUrl → 从环境变量取(新增 `PUBLIC_SITE_URL`,默认回退到现有 `OPENROUTER_SITE_URL`),不硬编码域名。
- sitemap 体量 → >5 万条才需分页,本轮不做,留 TODO 注释。

### 测试策略(Bun 原生 test,`tests/seo.test.ts`)

纯函数为主,不碰 DB:
- `injectMeta` → 输出含正确 `<title>`、`og:*`、`canonical`。
- `injectArticleContent` → 正文 HTML 出现在输出、含合法 `Article` JSON-LD。
- `buildSitemap` → XML 结构正确、每篇文章一个 `<url>`、已发布过滤生效。
- `buildRobots` → 含 `Sitemap:` 行与屏蔽规则。
- 注入安全 → `<script>` 等被 `escapeHtml` 转义。
- 路由层:1–2 个集成 smoke(发布文章 → GET 页面含正文)。

### YAGNI(本轮不做)

- 整站 SSR / 框架迁移
- hreflang 多语言(英文为主,留接口不实现)
- sitemap 分页
- 预渲染构建管线

### 验收标准

- `curl /public/articles/<已发布>` 的响应 HTML 含文章正文文本与 `Article` JSON-LD。
- `curl /sitemap.xml` 返回合法 XML,含首页与所有已发布文章。
- `curl /robots.txt` 返回含 `Sitemap:` 指向与屏蔽规则。
- 首页 HTML 含 `SoftwareApplication` JSON-LD 与完整 OG meta。
- `bun test tests/seo.test.ts` 全绿;`bunx tsc --noEmit` 无错。
- 浏览器访问文章页交互与现状一致(SPA 正常接管,无可见闪烁/错配)。

---

## S2:博客系统(范围概要)

复用 S1 的注入能力,把现有公开文章升级为可收录博客。

- `/blog` 列表页:服务端渲染已发布文章列表(标题、摘要、日期、链接)。
- 文章 URL 改造:slug 友好(`/blog/:slug` 或在现有 shareId 基础上加可读 slug)。
- 博客导航入口:落地页/页脚加 Blog 链接。
- RSS feed(可选)。
- 与 S1 的 `injectArticleContent` / sitemap 对接。

## S3:落地页 SEO 优化(范围概要)

- `<h1>` 与语义结构优化,关键词文案。
- 专门的 `og:image` 分享大图(替换当前图标)。
- 首屏性能(LCP)优化。
- `lang` 动态化(根据用户语言)。
- FAQ / 功能页结构化数据(可选 `FAQPage` schema)。

## S4:推广策略与执行(范围概要,文档)

- Google Search Console 接入与 sitemap 提交。
- Product Hunt 发布清单。
- Twitter / Reddit / Hacker News 渠道打法。
- 内容日历(围绕博客关键词)。
- 分享增长循环:公开文章页加"用 Cattenbox 创建"水印 / CTA。

---

## 实现顺序

1. **S1**(本轮)→ 地基,其余三项的前提。
2. S2 → 在地基上长出博客。
3. S3 → 落地页优化(可与 S2 并行)。
4. S4 → S2/S3 上线后执行推广。
