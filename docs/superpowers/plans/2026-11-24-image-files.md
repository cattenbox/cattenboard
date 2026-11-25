# Image Files Implementation Plan

> **For agentic workers:** Use executing-plans to implement this plan task-by-task in the current session. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将画板图片从快照内嵌数据迁移到独立文件，统一上传、粘贴和拖放，并保留无登录本地使用能力。

**Architecture:** 服务端验证图片字节，以 owner + 内容摘要去重，返回不可猜测的文件地址。客户端压缩后上传，在本地模式保留 data URL；旧图片迁移同步替换历史记录，切换画板后停止应用异步结果。

**Tech Stack:** React、Konva、Bun、Hono、Drizzle、PostgreSQL、现有 S3 存储适配器。

## 恢复记录（2026-11-24）

本计划补齐原三项规划中的第 2 项。第 1 项为 editor-e2e-foundation，第 3 项为 connectors-and-diagramming。

发现原任务临时副本已包含 43 个新增或修改文件，却没有交付计划文档。只观察到临时 PostgreSQL 服务仍在运行，没有对应测试进程。原代理中断的准确原因无法从现有进程和文件确定，不能断言是超时或死锁。

数据库日志记录 09:44 的 SQL 错误：`jsonb_path_query_array` 的第三个参数使用了 `[]`，但 vars 必须是对象。副本已改为 `'{}'::jsonb`；本次集成验证通过，故这不是仍然存在的阻塞。

为避免临时目录清理导致成果丢失，完整代码已保存到同目录 `2026-11-24-image-files-prototype.patch`，逐文件清单在 `2026-11-24-image-files-manifest.txt`。补丁是可审查原型，不代表功能已合入主仓库。

## Global Constraints

- 先完成第 1 项，再集成本项，最后执行连接线计划。第 1 项也会修改 App、路由和 E2E 环境，必须逐段协调。
- 保持 BoardSnapshot.version 为 1；图片新增可选 fileId，兼容旧 src。
- 对后续计划保留 `onInsertImageFiles(files, point)` 插入契约。
- 新文案保持中英文一致。不得改动真实凭据或使用生产数据库做验证。
- 浏览器验收使用 Chrome 和 Codex 插件，不以 harness 测试代替真实编辑器验收。
- 当前恢复阶段只保存交付材料，不把临时原型直接当作正式上线代码。

## File Structure

完整文件路径见 manifest，完整实现与测试代码见 patch；两者均随计划保存在仓库内，不依赖临时目录。

| 文件组 | 职责 |
|---|---|
| server/boardFiles.ts、server/routes/boardFiles.ts、server/db/schema.ts、drizzle/0014_* | 图片校验、上传读取、去重与数据库迁移 |
| server/app.ts、server/bodyLimits.ts | 路由挂载和请求体限制 |
| server/boardArticleRefs.ts、server/routes/boards.ts | 列表只投影文章引用，不返回完整图片快照 |
| src/features/board/imageCompression.ts、imageCodec.ts、imageLayout.ts、imageInsertion.ts | 压缩、编码、插入布局与输入管线 |
| src/features/board/boardFileClient.ts、boardImageFiles.ts、useBoardImages.ts | 文件 API、旧图片迁移和异步生命周期 |
| src/features/board/imageLoader.ts、pngExport.ts | 图片加载、跨域和导出失败处理 |
| App、AppContext、CanvasBoard、ImageInsertModal、routeTree、types、i18n、useBoardHistory | 编辑器接线与历史兼容 |
| tests、server/*.test.ts、e2e/boardImages.e2e.ts、scripts/verify-board-files*.ts | 单元、接口与浏览器验证 |

## Task 1: 审查与应用恢复原型

**Interfaces:** 消费现有 BoardShape、认证、数据库和存储接口；产出补丁内图片文件 API、可选 fileId 与图片插入接口。精确签名和实现见补丁对应文件，不能凭计划摘要重写。

- [ ] 检查第 1 项合入后的工作区差异，先预检，避免覆盖已完成的认证修复。

```sh
git apply --stat docs/superpowers/plans/2026-11-24-image-files-prototype.patch
git apply --check docs/superpowers/plans/2026-11-24-image-files-prototype.patch
```

- [ ] 预检通过后应用完整代码；若第 1 项导致上下文冲突，按 manifest 逐文件协调，保留 useAppAuth 与共享 E2E helpers。

```sh
git apply docs/superpowers/plans/2026-11-24-image-files-prototype.patch
bun test
bunx tsc --noEmit
```

本次在未包含第 1 项的原型副本中得到 332 pass、0 fail、852 assertions；集成后数量可能增加，不能通过删除测试保持原数。

## Task 2: 数据库与存储验收

- [ ] 在隔离数据库审查并执行迁移，确认 owner + hash 唯一约束、重复及并发上传返回同一文件。
- [ ] 在明确设置本地 DATABASE_URL、清空 S3_ENDPOINT 的环境执行以下脚本。脚本使用固定测试身份并清理测试行，不得连接生产库。

```sh
bun scripts/verify-board-files.ts
```

预期输出 `VERIFY OK`。本次已在临时 PostgreSQL 的 postgres 库实测通过，覆盖未认证拒绝、上传、并发去重、读取、缓存头、无效文件和列表文章引用。

- [ ] 审查 `scripts/verify-board-files-s3.ts` 后，仅在隔离 S3 环境验证对象写入、读取地址与浏览器跨域。该项本次未执行。
- [ ] 确认公开文件地址、不可变缓存和删除策略符合产品要求；不能仅靠上传单测认定存储生命周期完整。

## Task 3: 接入真实编辑器并验收

- [ ] 将原型的浏览器场景接到第 1 项的共享 editor helpers；保留现有 canvas harness 回归。不要为了浏览器测试增加生产全局状态钩子。
- [ ] 用 Chrome + Codex 插件验证上传、粘贴、多文件拖放、GIF 保留、透明图压缩、切换画板中途上传、撤销重做、重新打开画板和公开页图片。
- [ ] 验证旧 data URL 图片迁移失败时仍可显示，重试不会重复插入；迁移完成不恢复已删除图片、不覆盖用户位置修改。
- [ ] 验证 PNG 导出对正常图片成功、跨域污染有明确提示，画布为空和其他异常不会被误报为跨域错误。
- [ ] 执行最终检查：

```sh
bun test
bunx tsc --noEmit
bun run build
```

本次未执行浏览器验收、完整 build 或真实 S3 验证，不将其标记为通过。

## 本次已完成验证

- [x] 原型单元测试：332 pass，0 fail。
- [x] 原型 TypeScript：`bunx tsc --noEmit` 退出码 0。
- [x] 原型本地 PostgreSQL 接口脚本：`VERIFY OK`。
- [x] 主仓库恢复补丁：`git apply --check` 通过。
- [x] 恢复材料不包含 .env、node_modules、数据库数据目录或临时运行日志。
