# Connectors and Diagramming Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add connector labels, automatic orthogonal (“elbow”) routing, exact outline attachment anchors, and Cmd/Ctrl+Arrow linked-node creation, bringing the whiteboard closer to Excalidraw’s diagramming workflow.

**Architecture:** Keep routing, path measurement, outline projection, linked-node placement, label text patches and viewport reveal in pure modules under `src/features/board/`. `CanvasBoard.tsx` only wires gestures, selection and the existing textarea editor; `ShapeNode.tsx` delegates label measurement/rendering to a small `ConnectorLabel` component. Public sharing and PNG export keep using the same shape renderer, while culling/export bounds explicitly include labels.

**Tech Stack:** React 19, TypeScript, Konva / react-konva, Bun / `bun:test`, Playwright, existing Hono/Bun backend (no backend changes).

## Global Constraints

- 开始本计划前，计划 1（editor E2E foundation）和计划 2（image files）必须已经合并进 `origin/main`；从该最新 `origin/main` 新建独立分支，不叠 PR。
- 本计划不修改数据库、服务端 API 或 `BoardSnapshot.version`；版本保持 `1`。
- 所有新增 `BoardShape` 字段均可选；旧画板无需迁移即可打开，未使用新功能的图形外观保持不变。
- `CanvasBoard.tsx` 已 2279 行：新算法放独立模块，组件里只接线。测试使用 `bun:test`，位置为 `tests/*.test.ts`。
- 新界面文案同时加入 `src/i18n.ts` 的 `en` 和 `zh`，键名完全一致。
- 修改已有文件时按函数名/符号名定位；文中的“截至 4ce8951”行号仅供阅读能力本前参考，计划 1、2 的改动优先。
- 计划 2 之后，图片插入 API 是 `onInsertImageFiles(files, point)`，image 图形可能有 `fileId?`；本计划不得撤销或改写这些改动。
- 提交信息使用仓库风格，例如 `feat(board): add connector labels`，**不加** `Co-Authored-By`。
- 不在范围内：避过第三方图形的通用避障布线、手动拖折线/控制点编辑 elbow、画笔或连接线旋转、图形旋转后的自动换边拔线、更多箭头样式、时序图标签改造。
- 设计细节：标签使用 `fontSize?` / `textColor?` / `fontFamily?`；位于路径弧长中点，最大宽度 180，圆角画布底色底；直线按折线长中点，曲线按三次贝塞尔采样弧长中点。
- 设计细节：anchor 优先级为 `anchor > bindingPoint > 自动朝向`；归一化坐标在绑定图形自身、旋转前包围盒内。
- 设计细节：elbow 只自动布线，保留 3–5 段；没有手动线段拖动目标（现有 `ConnectorSegmentDragState` / `moveConnectorSegment` 没有 UI 调用），所以必须在 `renderConnectorHandles` 中禁用控制点手柄。
- 行为变化：无 Shift/Alt 的 Cmd/Ctrl+方向键在恰好选中一个未锁定 `rectangle / ellipse / diamond / sticky` 时，从原来的微调 1px 改为创建相连节点；其余选择状态返回 `false`，不再微调。无修饰方向键微调 1px，Shift+方向键微调 10px，Shift+Cmd/Ctrl+方向键仍走原微调分支。
- E2E 必须使用计划 1 的 `openEditor` / `exportBoardJson` / `readObjectCount` 辅助函数，不访问其内部存储实现。

## Deviations and decisions

1. **图形内部深处的按下保留“自动朝向”绑定。** 需求文字说“在图形上或附近都投影到轮廓”。若中心按下也用射线投影，宽矩形的中心会退化到顶/底中点，常见“从节点中心拖到另一节点中心”的操作反而变差。因此：距侧边中点 14 屏幕像素内仍绑定中点；图形外或距轮廓 16 像素内存精确 anchor；内部深处保留已有自动朝向朝向对端中心。边线与任意点吸附才是精确绑定，中心拖拽体验不退化。
2. **快速生成的箭头默认指向前进方向。** `arrowHead` 使用当前 `style.connectorArrowHead === 'both' ? 'both' : 'end'`，避免默认 `none` 时与“箭头指向新图形”矛盾。routing/stroke/lineStyle 仍完全继承当前样式。
3. **相同图形锚定方向的旋转处理尽量保守。** 新节点不继承 rotation/group/locked/text；按源图形实际 AABB 定位。方向映射取源边法线最接近目标方向的边，不重新交换已有连接线的边。
4. **标签测量使用 Konva 同源的 canvas measurement。** 不用字符宽度估算来真正排版，避免中英文混排时背景尺寸和换行不一致；`ConnectorLabel` 用离屏 `Konva.Text` 探针测量，缓存于 `useMemo`。裁剪反而使用偏大的保守估算，不依赖 DOM。
5. **矩形外部按下投影用 clamp，内部用归一化射线。** 这样外部点确实落在最近边，而不会同时误改另一个坐标；椭圆/菱形使用中心射线。
6. **连接线双击自跟踪，不依赖 Konva dblclick 目标一致性。** 首次点击后出现的控制手柄可能成为第二次点击目标，使 Konva 原生 dblclick 不触发；自定义 400ms/6px 判定覆盖线、标签和直线中点手柄。
7. **PNG export bounds 合并 label node。** `shapeRefs` 目前注册的是连接线自身的可视 Line/Arrow；不能改成整个 Group（会影响框选/对齐），导出时只额外合并命名为 `connector-label` 的兄弟节点。

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `src/types.ts` | Modify | `ConnectorSide` / `ConnectorAnchor`、elbow routing、connector label/style/anchor 可选字段 |
| `src/features/board/canvasShortcuts.ts` | Modify | 四个 linked-node `BoardCommand` 与 Cmd/Ctrl+Arrow 映射 |
| `src/i18n.ts` | Modify | routing、linked-node、label 快捷键和命令双语 |
| `src/features/board/components/ShortcutsDialog.tsx` | Modify | 新快捷键帮助行 |
| `src/features/board/connectorPath.ts` | Create | 折线/贝塞尔路径采样与弧长中点 |
| `src/features/board/connectorLabel.ts` | Create | 标签默认值、文字 patch、编辑器矩形、裁剪 extent |
| `src/features/board/components/ConnectorLabel.tsx` | Create | Konva 文本测量、底色背景、点击标签等同点击连接线 |
| `src/features/board/components/ShapeNode.tsx` | Modify | 渲染 label，双击/选择回调 |
| `src/features/board/components/CanvasBoard.tsx` | Modify | 标签编辑与双击、导出 bounds、elbow 禁用控制点、anchor 手势、linked-node 命令 |
| `src/features/board/boardVisibility.ts` | Modify | label 超出路径 rect 时仍参与裁剪 |
| `src/diagramGeneration.ts` | Modify | AI flowchart 的 `edge.label` 写入 connector.label |
| `src/features/board/elbowRouting.ts` | Create | 正交候选路径、合法性检查、耗分与简化 |
| `src/features/board/canvasGeometry.ts` | Modify | anchor 反算、旋转 side heading、elbow 接入 |
| `src/components/Inspector.tsx` | Modify | routing 增加“直角/Elbow” |
| `src/features/board/shapeStyle.ts` | Modify | connector 支持 textColor/fontFamily/fontSize；非 curve 丢弃旧控制点 |
| `src/features/board/connectorAnchors.ts` | Create | 矩形/椭圆/菱形轮廓投影、中点/边缘/内部 snap 决策 |
| `src/features/board/shapeClipboard.ts` | Modify | copy/translate 断开绑定时同步清 anchor |
| `src/features/board/linkedNode.ts` | Create | 新节点放置、避让、绑定连接线和 viewport reveal |
| `src/features/board/drawGesture.ts` | Modify | connector 自定义双击判定 |
| `tests/*.test.ts` | Create/Modify | 上述所有纯函数与 AI label、样式映射测试 |
| `e2e/connectors.e2e.ts` | Create | 真实编辑器完整流程 |

---

### Task 1: Connector 数据模型、快捷键枚举与双语文案

**Files:**
- Modify: `src/types.ts`（`ConnectorRouting` 与 connector variant，截至 4ce8951 约 22、103–117 行）
- Modify: `src/features/board/canvasShortcuts.ts`（`BoardCommand`、`commandForKey`）
- Modify: `src/i18n.ts`（en/zh 的 `routingCurve`、`commandLabels`、`shortcutLabels`、`shortcutKeys`）
- Modify: `src/features/board/components/ShortcutsDialog.tsx`（edit/gestures rows）
- Test: `tests/canvasShortcuts.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type ConnectorSide = 'top' | 'bottom' | 'left' | 'right';
  export type ConnectorAnchor = { x: number; y: number };
  export type ConnectorRouting = 'straight' | 'curve' | 'elbow';
  export type BoardCommand = /* existing */ | 'addLinkedNodeUp' | 'addLinkedNodeDown' | 'addLinkedNodeLeft' | 'addLinkedNodeRight';
  ```
- connector 新字段：`label?: string; textColor?: string; fontFamily?: string; fontSize?: number; startAnchor?: ConnectorAnchor; endAnchor?: ConnectorAnchor`。

- [ ] **Step 1: 先添加会失败的快捷键映射测试**

在 `tests/canvasShortcuts.test.ts` 的 `describe('commandForKey')` 末尾前加入：

```ts
  test('Cmd/Ctrl+Arrow creates linked nodes; Shift keeps the legacy nudge path', () => {
    expect(commandForKey(key('ArrowUp', { metaKey: true }))).toBe('addLinkedNodeUp');
    expect(commandForKey(key('ArrowDown', { ctrlKey: true }))).toBe('addLinkedNodeDown');
    expect(commandForKey(key('ArrowLeft', { metaKey: true }))).toBe('addLinkedNodeLeft');
    expect(commandForKey(key('ArrowRight', { ctrlKey: true }))).toBe('addLinkedNodeRight');
    expect(commandForKey(key('ArrowRight', { metaKey: true, shiftKey: true }))).toBeUndefined();
    expect(commandForKey(key('ArrowRight'))).toBeUndefined();
    expect(commandForKey(key('ArrowRight', { ctrlKey: true, altKey: true }))).toBeUndefined();
  });
```

Run: `bun test tests/canvasShortcuts.test.ts`
Expected: FAIL，arrow 命令目前返回 undefined。

- [ ] **Step 2: 扩展 `src/types.ts`**

替换原文：

```ts
export type ConnectorRouting = 'straight' | 'curve';
```

替换为：

```ts
export type ConnectorSide = 'top' | 'bottom' | 'left' | 'right';
export type ConnectorAnchor = {
  /** Position in the bound shape's own (unrotated) bounding box, normalised to 0–1. */
  x: number;
  y: number;
};
export type ConnectorRouting = 'straight' | 'curve' | 'elbow';
```

在 connector variant 中，替换：

```ts
      startBindingPoint?: 'top' | 'bottom' | 'left' | 'right';
      endBindingPoint?: 'top' | 'bottom' | 'left' | 'right';
```

替换为：

```ts
      startBindingPoint?: ConnectorSide;
      endBindingPoint?: ConnectorSide;
      /** Exact outline attachment; takes priority over the side midpoint. */
      startAnchor?: ConnectorAnchor;
      endAnchor?: ConnectorAnchor;
      label?: string;
      textColor?: string;
      fontFamily?: string;
      fontSize?: number;
```

在 `src/features/board/canvasGeometry.ts` 中，把 `makeConnectorPoints` 的签名：

```ts
export function makeConnectorPoints(start: Point, end: Point, routing: 'straight' | 'curve' = 'straight') {
```

改为（函数体不变）：

```ts
export function makeConnectorPoints(start: Point, end: Point, routing: ConnectorRouting = 'straight') {
```

并将该文件顶部原有类型 import 扩展为：

```ts
import type { BoardShape, ConnectorRouting, Point } from '@/types';
```

- [ ] **Step 3: 扩展 `BoardCommand` 和 `commandForKey`**

将 `BoardCommand` union 末尾的原文：

```ts
  | 'distributeHorizontal'
  | 'distributeVertical';
```

替换为：

```ts
  | 'distributeHorizontal'
  | 'distributeVertical'
  | 'addLinkedNodeUp'
  | 'addLinkedNodeDown'
  | 'addLinkedNodeLeft'
  | 'addLinkedNodeRight';
```

在 `commandForKey` 的：

```ts
  if (event.shiftKey) return undefined;
```

之后、其他字母映射之前加入：

```ts
  if (key === 'arrowup') return 'addLinkedNodeUp';
  if (key === 'arrowdown') return 'addLinkedNodeDown';
  if (key === 'arrowleft') return 'addLinkedNodeLeft';
  if (key === 'arrowright') return 'addLinkedNodeRight';
```

Run: `bun test tests/canvasShortcuts.test.ts`
Expected: PASS。

- [ ] **Step 4: 加双语键**

在 en 的 `routingCurve: 'Curved',` 后加入：

```ts
    routingElbow: 'Elbow',
```

在 zh 的 `routingCurve: '曲线',` 后加入：

```ts
    routingElbow: '直角折线',
```

在两边 `commandLabels` 的 `distributeVertical` 后分别加入：

```ts
    // en
    addLinkedNodeUp: 'Add connected shape above',
    addLinkedNodeDown: 'Add connected shape below',
    addLinkedNodeLeft: 'Add connected shape to the left',
    addLinkedNodeRight: 'Add connected shape to the right',
    // zh
    addLinkedNodeUp: '在上方添加相连图形',
    addLinkedNodeDown: '在下方添加相连图形',
    addLinkedNodeLeft: '在左侧添加相连图形',
    addLinkedNodeRight: '在右侧添加相连图形',
```

在两边 `shortcutLabels` 的 `newText` 后分别加入：

```ts
    // en
    addLinkedNode: 'Add a connected shape in that direction',
    editConnectorLabel: 'Add or edit a connector label',
    // zh
    addLinkedNode: '在该方向添加相连图形',
    editConnectorLabel: '添加或编辑连接线标签',
```

在两边 `shortcutKeys` 的 `dblClickCanvas` 后分别加入：

```ts
    // en
    dblClickConnector: 'Double-click a connector',
    // zh
    dblClickConnector: '双击连接线',
```

- [ ] **Step 5: ShortcutsDialog 增加帮助行**

在 edit group 的 `{ label: labels.nudge, keys: keys.arrows },` 后加：

```tsx
        { label: labels.addLinkedNode, keys: `${MOD} + ${keys.arrows}` },
```

在 gestures group 的 `{ label: labels.newText, keys: keys.dblClickCanvas },` 后加：

```tsx
        { label: labels.editConnectorLabel, keys: keys.dblClickConnector },
```

- [ ] **Step 6: 验证并提交**

Run: `bun test tests/canvasShortcuts.test.ts && bunx tsc --noEmit`
Expected: PASS / no errors。

```bash
git add src/types.ts src/features/board/canvasGeometry.ts src/features/board/canvasShortcuts.ts src/i18n.ts src/features/board/components/ShortcutsDialog.tsx tests/canvasShortcuts.test.ts
git commit -m "feat(board): extend connector model and linked-node shortcuts"
```

---

### Task 2: 路径中点与标签纯逻辑

**Files:**
- Create: `src/features/board/connectorPath.ts`
- Create: `src/features/board/connectorLabel.ts`
- Test: `tests/connectorPath.test.ts`
- Test: `tests/connectorLabel.test.ts`

**Interfaces:**
- Produces（Task 3 使用）：
  ```ts
  export function getPathMidpoint(points: number[], routing?: ConnectorRouting): Point;
  export function sampleConnectorPath(points: number[], routing?: ConnectorRouting): Point[];
  export const CONNECTOR_LABEL_MAX_WIDTH = 180;
  export const CONNECTOR_LABEL_BACKGROUND = '#f7f8fa';
  export function withConnectorLabel(target: ConnectorTextTarget, text: string, defaults: ConnectorLabelStyle): ConnectorTextTarget;
  export function getConnectorLabelEditorStyle(shape: ConnectorShape, defaults: BoardStyle): ConnectorLabelStyle;
  export function getConnectorLabelEditorRect(center: Point, options: { scale: number; stagePosition: Point; fontSize: number }): { x: number; y: number; width: number; height: number };
  export function getConnectorLabelExtent(shape: ConnectorShape): { x: number; y: number } | null;
  ```

- [ ] **Step 1: 写失败测试**

创建 `tests/connectorPath.test.ts`：

```ts
import { describe, expect, test } from 'bun:test';
import { getPathMidpoint, sampleConnectorPath } from '../src/features/board/connectorPath';

describe('getPathMidpoint', () => {
  test('straight line uses its middle', () => {
    expect(getPathMidpoint([0, 0, 400, 100], 'straight')).toEqual({ x: 200, y: 50 });
    expect(getPathMidpoint([0, 0, 400, 100])).toEqual({ x: 200, y: 50 });
  });

  test('polyline uses arc length, not vertex count', () => {
    expect(getPathMidpoint([0, 0, 300, 0, 300, 100], 'elbow')).toEqual({ x: 200, y: 0 });
    expect(getPathMidpoint([0, 0, 100, 0, 100, 300, 300, 300], 'elbow')).toEqual({ x: 100, y: 200 });
  });

  test('symmetric cubic curve midpoint matches t=0.5', () => {
    const midpoint = getPathMidpoint([0, 0, 0, 100, 200, 100, 200, 0], 'curve');
    expect(midpoint.x).toBeCloseTo(100, 1);
    expect(midpoint.y).toBeCloseTo(75, 1);
  });

  test('curve control points are not vertices of the path', () => {
    const sampled = sampleConnectorPath([0, 0, 0, 100, 200, 100, 200, 0], 'curve');
    expect(sampled.length).toBeGreaterThan(30);
    expect(sampled[0]).toEqual({ x: 0, y: 0 });
    expect(sampled[sampled.length - 1]).toEqual({ x: 200, y: 0 });
  });

  test('degenerate input is safe', () => {
    expect(getPathMidpoint([], 'straight')).toEqual({ x: 0, y: 0 });
    expect(getPathMidpoint([10, 20], 'straight')).toEqual({ x: 10, y: 20 });
    expect(getPathMidpoint([5, 5, 5, 5], 'straight')).toEqual({ x: 5, y: 5 });
  });
});
```

创建 `tests/connectorLabel.test.ts`：

```ts
import { describe, expect, test } from 'bun:test';
import { applyTextToConnectorOrShape, getConnectorLabelEditorRect, getConnectorLabelExtent, withConnectorLabel } from '../src/features/board/connectorLabel';
import type { BoardShape } from '../src/types';

const defaults = { fontSize: 26, textColor: '#334155', fontFamily: 'Inter, ui-sans-serif, system-ui' };
const connector: BoardShape = { id: 'c', type: 'connector', points: [0, 0, 100, 0], stroke: '#000', strokeWidth: 2 };

describe('connector labels', () => {
  test('new text stores a trimmed label and stamps typography', () => {
    expect(withConnectorLabel({}, '  Approved  ', defaults)).toEqual({ label: 'Approved', ...defaults });
  });
  test('blank text removes only the label and preserves custom typography', () => {
    expect(withConnectorLabel({ label: 'Old', fontSize: 13, textColor: '#123', fontFamily: 'Georgia' }, ' \n', defaults)).toEqual({ fontSize: 13, textColor: '#123', fontFamily: 'Georgia' });
  });
  test('existing custom typography is not overwritten', () => {
    expect(withConnectorLabel({ fontSize: 14 }, 'Next', defaults).fontSize).toBe(14);
  });
  test('non-connectors are left to the existing text pipeline', () => {
    const rectangle: BoardShape = { id: 'r', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, fill: '#fff', stroke: '#000', strokeWidth: 1, opacity: 1 };
    expect(applyTextToConnectorOrShape(rectangle, 'x', defaults)).toBeUndefined();
    expect(applyTextToConnectorOrShape(connector, 'Yes', defaults)).toMatchObject({ label: 'Yes' });
  });
  test('editor rect is scaled and centred on the label midpoint', () => {
    expect(getConnectorLabelEditorRect({ x: 100, y: 50 }, { scale: 2, stagePosition: { x: 10, y: 20 }, fontSize: 16 })).toEqual({ x: 18, y: 48, width: 384, height: 144 });
  });
  test('culling extent is absent without a label and generous with one', () => {
    expect(getConnectorLabelExtent(connector)).toBeNull();
    const extent = getConnectorLabelExtent({ ...connector, label: 'A rather long label'.repeat(30) })!;
    expect(extent.x).toBeGreaterThan(90);
    expect(extent.y).toBeGreaterThan(100);
  });
});
```

Run: `bun test tests/connectorPath.test.ts tests/connectorLabel.test.ts`
Expected: FAIL — modules not found。

- [ ] **Step 2: 创建 `src/features/board/connectorPath.ts` 全文**

```ts
import type { ConnectorRouting, Point } from '@/types';

/** How densely cubic curves are sampled to find the arc-length midpoint. */
const CURVE_SAMPLES_PER_SEGMENT = 32;

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  };
}

/** Flattens the routed path into a polyline: curves are sampled, other routings are already polylines. */
export function sampleConnectorPath(points: number[], routing?: ConnectorRouting): Point[] {
  if (routing !== 'curve' || points.length < 8) {
    const list: Point[] = [];
    for (let index = 0; index + 1 < points.length; index += 2) list.push({ x: points[index], y: points[index + 1] });
    return list;
  }
  const sampled: Point[] = [];
  let index = 0;
  while (index + 7 < points.length) {
    const p0 = { x: points[index], y: points[index + 1] };
    const p1 = { x: points[index + 2], y: points[index + 3] };
    const p2 = { x: points[index + 4],	y: points[index + 5] };
    const p3 = { x: points[index + 6], y: points[index + 7] };
    for (let step = 0; step <= CURVE_SAMPLES_PER_SEGMENT; step += 1) {
      if (step === 0 && sampled.length > 0) continue;
      sampled.push(cubicPoint(p0, p1, p2, p3, step / CURVE_SAMPLES_PER_SEGMENT));
    }
    index += 6;
  }
  if (index + 1 < points.length) sampled.push({ x: points[points.length - 2], y: points[points.length - 1] });
  return sampled;
}

/** Point halfway along the path's length (not halfway through its vertices or its bezier parameter). */
export function getPathMidpoint(points: number[], routing?: ConnectorRouting): Point {
  const sampled = sampleConnectorPath(points, routing);
  if (sampled.length === 0) return { x: 0, y: 0 };
  if (sampled.length === 1) return sampled[0];
  const lengths: number[] = [];
  let total = 0;
  for (let index = 1; index < sampled.length; index += 1) {
    const length = Math.hypot(sampled[index].x - sampled[index - 1].x, sampled[index].y - sampled[index - 1].y);
    lengths.push(length);
    total += length;
  }
  if (total < 0.001) return sampled[0];
  let remaining = total / 2;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = lengths[index];
    if (remaining > length && index < lengths.length - 1) {
      remaining -= length;
      continue;
    }
    const from = sampled[index];
    const to = sampled[index + 1];
    const ratio = length < 0.001 ? 0 : Math.min(1, remaining / length);
    return { x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio };
  }
  return sampled[sampled.length - 1];
}
```

- [ ] **Step 3: 创建 `src/features/board/connectorLabel.ts` 全文**

```ts
import type { BoardShape, BoardStyle, ConnectorRouting, Point } from '@/types';
import type { ConnectorShape } from './canvasGeometry';
import { getPathMidpoint } from './connectorPath';

export const CONNECTOR_LABEL_MAX_WIDTH = 180;
export const CONNECTOR_LABEL_PADDING = 6;
export const CONNECTOR_LABEL_LINE_HEIGHT = 1.25;
export const CONNECTOR_LABEL_CORNER_RADIUS = 6;
// Matches the canvas CSS `--surface-subtle: #f7f8fa`; Konva cannot read CSS vars.
export const CONNECTOR_LABEL_BACKGROUND = '#f7f8fa';
export const DEFAULT_CONNECTOR_LABEL_FONT_SIZE = 16;
export const DEFAULT_CONNECTOR_LABEL_COLOR = '#334155';
export const DEFAULT_CONNECTOR_FONT_FAMILY = 'Inter, ui-sans-serif, system-ui';
/** Name used by PNG export to include the label in the connector's bounds. */
export const CONNECTOR_LABEL_NODE_NAME = 'connector-label';

export type ConnectorLabelStyle = { textColor: string; fontFamily: string; fontSize: number };

export function getConnectorLabelStyle(shape: ConnectorShape, defaults: BoardStyle): ConnectorLabelStyle {
  return {
    textColor: shape.textColor ?? defaults.textColor,
    fontFamily: shape.fontFamily ?? defaults.fontFamily,
    fontSize: shape.fontSize ?? defaults.fontSize,
  };
}

/** Text styling at creation time; existing labels keep their own typography, unlabelled imports use fixed fallbacks. */
export function getConnectorLabelEditorStyle(shape: ConnectorShape, defaults: BoardStyle): ConnectorLabelStyle {
  if (shape.fontSize !== undefined && shape.textColor !== undefined && shape.fontFamily !== undefined) {
    return { fontSize: shape.fontSize, textColor: shape.textColor, fontFamily: shape.fontFamily };
  }
  if ((shape.label ?? '').trim()) {
    return { fontSize: shape.fontSize ?? DEFAULT_CONNECTOR_LABEL_FONT_SIZE, textColor: shape.textColor ?? DEFAULT_CONNECTOR_LABEL_COLOR, fontFamily: shape.fontFamily ?? DEFAULT_CONNECTOR_FONT_FAMILY };
  }
  return getConnectorLabelStyle(shape, defaults);
}

export type ConnectorTextTarget = Pick<ConnectorShape, 'label' | 'fontSize' | 'textColor' | 'fontFamily'>;

export function withConnectorLabel(target: ConnectorTextTarget, text: string, defaults: ConnectorLabelStyle): ConnectorTextTarget {
  const label = text.trim();
  if (label) {
    return { ...target, label, fontSize: target.fontSize ?? defaults.fontSize, textColor: target.textColor ?? defaults.textColor, fontFamily: target.fontFamily ?? defaults.fontFamily };
  }
  const { label: _label, ...rest } = target;
  return rest;
}

export function applyTextToConnectorOrShape(shape: BoardShape, text: string, defaults: ConnectorLabelStyle): BoardShape | undefined {
  return shape.type === 'connector' ? (withConnectorLabel(shape, text, defaults) as ConnectorShape) : undefined;
}

export function getConnectorLabelEditorRect(
  center: Point,
  options: { scale: number; stagePosition: Point; fontSize: number },
): { x: number; y: number; width: number; height: number } {
  const width = Math.min(CONNECTOR_LABEL_MAX_WIDTH + CONNECTOR_LABEL_PADDING * 2, 560) * options.scale;
  const height = Math.max(72, options.fontSize * CONNECTOR_LABEL_LINE_HEIGHT + CONNECTOR_LABEL_PADDING * 2) * options.scale;
  return {
    x: center.x * options.scale + options.stagePosition.x - width / 2,
    y: center.y * options.scale + options.stagePosition.y - height / 2,
    width,
    height,
  };
}

export function getConnectorLabelCenter(points: number[], routing?: ConnectorRouting): Point {
  return getPathMidpoint(points, routing);
}

/** Conservative half-width/height around any possible label centre, for viewport culling only. */
export function getConnectorLabelExtent(shape: ConnectorShape): { x: number; y: number } | null {
  const label = shape.label?.trim();
  if (!label) return null;
  const fontSize = shape.fontSize ?? DEFAULT_CONNECTOR_LABEL_FONT_SIZE;
  const estimatedLines = label.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length * fontSize / CONNECTOR_LABEL_MAX_WIDTH)), 0);
  return {
    x: (CONNECTOR_LABEL_MAX_WIDTH + CONNECTOR_LABEL_PADDING * 2) / 2,
    y: (estimatedLines * fontSize * CONNECTOR_LABEL_LINE_HEIGHT + CONNECTOR_LABEL_PADDING * 2) / 2,
  };
}
```

- [ ] **Step 4: 验证并提交**

Run: `bun test tests/connectorPath.test.ts tests/connectorLabel.test.ts && bunx tsc --noEmit`
Expected: 11 tests PASS，typecheck no errors。

```bash
git add src/features/board/connectorPath.ts src/features/board/connectorLabel.ts tests/connectorPath.test.ts tests/connectorLabel.test.ts
git commit -m "feat(board): add connector label geometry and text helpers"
```

---

### Task 3: 标签渲染、双击编辑、裁剪/导出与 AI 边标签

**Files:**
- Create: `src/features/board/components/ConnectorLabel.tsx`
- Modify: `src/features/board/components/ShapeNode.tsx`（`ShapeNodeCallbacks`、connector 分支）
- Modify: `src/features/board/components/CanvasBoard.tsx`（imports、refs、`openTextEditor`、`applyTextToShapes`、`exportPng`、textarea、callbacks）
- Modify: `src/features/board/drawGesture.ts`
- Modify: `src/features/board/boardVisibility.ts` / `tests/boardVisibility.test.ts`
- Modify: `src/diagramGeneration.ts` / Create `tests/diagramGeneration.test.ts`

**Interfaces:**
- Produces `ShapeNodeCallbacks.onConnectorClick(id: string): void`。所有 connector 内容点击/标签点击和直线中点手柄点击都走它，负责 select 和双击编辑。
- 标签编辑复用 `TextEditorState`，不增加新的 editor 状态；空白的 `label` 删除但保留字体样式。

- [ ] **Step 1: 添加裁剪与 AI label 失败测试**

在 `tests/boardVisibility.test.ts` 的 `describe('filterVisibleShapes')` 中加入：

```ts
  test('keeps a connector whose label extends into the viewport even when its path rect is outside', () => {
    const labelled: BoardShape = { id: 'labelled', type: 'connector', points: [0, 0, 120, 0], stroke: '#111', strokeWidth: 2, label: 'A visible label' };
    const viewport = { x: 0, y: 12, width: 120, height: 100 };
    expect(filterVisibleShapes([labelled], viewport, new Set())).toEqual([labelled]);
    expect(filterVisibleShapes([{ ...labelled, label: undefined }], viewport, new Set())).toEqual([]);
  });
```

创建 `tests/diagramGeneration.test.ts`：

```ts
import { describe, expect, test } from 'bun:test';
import { buildGeneratedDiagramShapes } from '../src/diagramGeneration';

describe('generated flowchart edge labels', () => {
  test('keeps a non-empty edge label on its connector', () => {
    const shapes = buildGeneratedDiagramShapes({ nodes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], edges: [{ from: 'a', to: 'b', label: ' Approved ' }] }, 'Flow', 'generic');
    expect(shapes.find((shape) => shape.id === 'diagram-edge-0')).toMatchObject({ type: 'connector', label: 'Approved', fontSize: 15, textColor: '#334155' });
  });

  test('does not create empty labels', () => {
    const shapes = buildGeneratedDiagramShapes({ nodes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], edges: [{ from: 'a', to: 'b', label: '  ' }] }, 'Flow', 'generic');
    expect(shapes.find((shape) => shape.id === 'diagram-edge-0')).not.toHaveProperty('label');
  });
});
```

Run: `bun test tests/boardVisibility.test.ts tests/diagramGeneration.test.ts`
Expected: 新测试 FAIL。

- [ ] **Step 2: `drawGesture.ts` 添加 connector 双击判定**

在文件末尾加入：

```ts
export const CONNECTOR_DOUBLE_CLICK_MS = 400;
export const CONNECTOR_DOUBLE_CLICK_DISTANCE = 6;

export type ClickSample = { time: number; screen: Point; shapeId: string };

/** Own double-click tracking for connectors: selection chrome can appear between the two clicks. */
export function isSecondConnectorClick(previous: ClickSample | null, next: ClickSample): boolean {
  return Boolean(previous && previous.shapeId === next.shapeId && next.time - previous.time < CONNECTOR_DOUBLE_CLICK_MS && Math.hypot(next.screen.x - previous.screen.x, next.screen.y - previous.screen.y) < CONNECTOR_DOUBLE_CLICK_DISTANCE);
}
```

- [ ] **Step 3: 新建 `ConnectorLabel.tsx` 全文**

```tsx
import { memo, useMemo } from 'react';
import { Group, Rect, Text } from 'react-konva';
import Konva from 'konva';
import {
  CONNECTOR_LABEL_BACKGROUND,
  CONNECTOR_LABEL_CORNER_RADIUS,
  CONNECTOR_LABEL_LINE_HEIGHT,
  CONNECTOR_LABEL_MAX_WIDTH,
  CONNECTOR_LABEL_NODE_NAME,
  CONNECTOR_LABEL_PADDING,
  DEFAULT_CONNECTOR_FONT_FAMILY,
  DEFAULT_CONNECTOR_LABEL_COLOR,
  DEFAULT_CONNECTOR_LABEL_FONT_SIZE,
} from '../connectorLabel';

type ConnectorLabelProps = {
  connectorId: string;
  text: string;
  center: { x: number; y: number };
  fontSize?: number;
  textColor?: string;
  fontFamily?: string;
  onSelect: (id: string, additive?: boolean) => void;
  onHover: (id: string | undefined) => void;
};

function isAdditive(event: Konva.KonvaEventObject<MouseEvent | TouchEvent>) {
  const native = event.evt as Partial<MouseEvent> | undefined;
  return Boolean(native?.shiftKey || native?.metaKey || native?.ctrlKey);
}

/** Measures exactly as Konva wraps, keeping a tight background without estimating glyph widths. */
export const ConnectorLabel = memo(function ConnectorLabel({ connectorId, text, center, fontSize, textColor, fontFamily, onSelect, onHover }: ConnectorLabelProps) {
  const resolvedFontSize = fontSize ?? DEFAULT_CONNECTOR_LABEL_FONT_SIZE;
  const resolvedFontFamily = fontFamily ?? DEFAULT_CONNECTOR_FONT_FAMILY;
  const layout = useMemo(() => {
    const probe = new Konva.Text({ text, fontSize: resolvedFontSize, fontFamily: resolvedFontFamily, lineHeight: CONNECTOR_LABEL_LINE_HEIGHT });
    const naturalWidth = probe.width();
    const width = Math.min(CONNECTOR_LABEL_MAX_WIDTH, Math.max(1, naturalWidth));
    const measuredWidth = naturalWidth > CONNECTOR_LABEL_MAX_WIDTH ? probe.width(CONNECTOR_LABEL_MAX_WIDTH) : naturalWidth;
    return {
      textWidth: width,
      contentWidth: naturalWidth > CONNECTOR_LABEL_MAX_WIDTH ? Math.max(1, Math.min(CONNECTOR_LABEL_MAX_WIDTH, measuredWidth)) : naturalWidth,
      height: probe.height(),
    };
  }, [resolvedFontFamily, resolvedFontSize, text]);

  const boxWidth = layout.contentWidth + CONNECTOR_LABEL_PADDING * 2;
  const boxHeight = layout.height + CONNECTOR_LABEL_PADDING * 2;
  return (
    <Group
      id={`${connectorId}-label`}
      name={CONNECTOR_LABEL_NODE_NAME}
      x={center.x - boxWidth / 2}
      y={center.y - boxHeight / 2}
      onClick={(event) => onSelect(connectorId, isAdditive(event))}
      onTap={(event) => onSelect(connectorId, isAdditive(event))}
      onMouseEnter={() => onHover(connectorId)}
      onMouseLeave={() => onHover(undefined)}
    >
      <Rect width={boxWidth} height={boxHeight} fill={CONNECTOR_LABEL_BACKGROUND} cornerRadius={CONNECTOR_LABEL_CORNER_RADIUS} listening={false} />
      <Text
        x={(boxWidth - layout.textWidth) / 2}
        y={CONNECTOR_LABEL_PADDING}
        width={layout.textWidth}
        height={layout.height}
        text={text}
        fontSize={resolvedFontSize}
        fontFamily={resolvedFontFamily}
        lineHeight={CONNECTOR_LABEL_LINE_HEIGHT}
        align="center"
        fill={textColor ?? DEFAULT_CONNECTOR_LABEL_COLOR}
        wrap="word"
        listening={false}
        perfectDrawEnabled={false}
      />
    </Group>
  );
});
```

- [ ] **Step 4: ShapeNode 接线**

在 `ShapeNodeCallbacks` 中添加：

```ts
  /** A plain click/tap anywhere on a connector or its label; CanvasBoard owns double-click detection. */
  onConnectorClick: (id: string) => void;
```

添加 imports：

```tsx
import { ConnectorLabel } from './ConnectorLabel';
import { getConnectorLabelCenter } from '../connectorLabel';
```

将整个 `if (shape.type === 'connector') { ... }` 分支替换为：

```tsx
  if (shape.type === 'connector') {
    const points = connectorPoints ?? shape.points;
    const connectorDragHandlers = {
      draggable,
      onDragStart: (event: Konva.KonvaEventObject<DragEvent>) => {
        event.cancelBubble = true;
        callbacks.onSelectShape(shape.id);
      },
      onDragMove: (event: Konva.KonvaEventObject<DragEvent>) => {
        event.cancelBubble = true;
      },
      onDragEnd: (event: Konva.KonvaEventObject<DragEvent>) => callbacks.onConnectorTranslateEnd(shape, event),
    };
    const isCurve = shape.routing === 'curve';
    const visualProps = {
      ...common,
      points,
      stroke: shape.stroke,
      fill: shape.stroke,
      strokeWidth: shape.strokeWidth,
      dash: dashForLineStyle(shape.lineStyle, shape.strokeWidth),
      lineCap: 'round' as const,
      lineJoin: 'round' as const,
      bezier: isCurve,
      perfectDrawEnabled: false,
    };
    const labelCenter = shape.label ? getConnectorLabelCenter(points, shape.routing) : null;

    return (
      <Group {...connectorDragHandlers} opacity={(shape.opacity ?? 1) * fade}
        onClick={() => callbacks.onConnectorClick(shape.id)}
        onTap={() => callbacks.onConnectorClick(shape.id)}
      >
        <Line
          id={`${shape.id}-hit`}
          points={points}
          stroke="rgba(0,0,0,0.01)"
          strokeWidth={Math.max(18, shape.strokeWidth + 14)}
          lineCap="round"
          lineJoin="round"
          bezier={isCurve}
          perfectDrawEnabled={false}
        />
        {shape.arrowHead === 'none' ? (
          <Line {...visualProps} />
        ) : (
          <Arrow {...visualProps} pointerAtBeginning={shape.arrowHead === 'both'} pointerAtEnding={shape.arrowHead === 'end' || shape.arrowHead === 'both'} pointerLength={15} pointerWidth={15} />
        )}
        {shape.label && showText && labelCenter ? (
          <ConnectorLabel
            connectorId={shape.id}
            text={shape.label}
            center={labelCenter}
            fontSize={shape.fontSize}
            textColor={shape.textColor}
            fontFamily={shape.fontFamily}
            onSelect={callbacks.onSelectShape}
            onHover={callbacks.onHoverShape}
          />
        ) : null}
      </Group>
    );
  }
```

说明：原 hit Line 的单击已上移 Group，避免 label 与 hit line 重复选择；`common` 仍注册在可视线/箭头上，导出和变换行为不改。

- [ ] **Step 5: CanvasBoard 标签编辑与双击**

新增独立 imports（不改计划 1/2 可能调整的已有 import 行）：

```ts
import { CONNECTOR_LABEL_NODE_NAME, getConnectorLabelCenter, getConnectorLabelEditorRect, getConnectorLabelEditorStyle, withConnectorLabel } from '../connectorLabel';
import { isSecondConnectorClick } from '../drawGesture';
import type { ClickSample } from '../drawGesture';
```

在 `const lastCanvasClickRef = ...` 后加入：

```ts
  const lastConnectorClickRef = useRef<ClickSample | null>(null);
```

在 `openTextEditorRef` 声明之后加入：

```ts
  const openConnectorLabelEditor = (connector: ConnectorShape) => {
    if (readOnlyRef.current || activeToolRef.current !== 'select' || connector.locked) return;
    const currentShapes = latestShapes();
    const byId = new Map(currentShapes.map((shape) => [shape.id, shape]));
    const points = getConnectorPointsForShapes(connector, byId);
    const center = getConnectorLabelCenter(points, connector.routing);
    const labelStyle = getConnectorLabelEditorStyle(connector, style);
    const rect = getConnectorLabelEditorRect(center, { scale, stagePosition: position, fontSize: labelStyle.fontSize });
    originalTextRef.current = connector.label ?? '';
    originalHeightRef.current = null;
    selectPlaceholderRef.current = false;
    setTextEditor({
      shapeId: connector.id,
      value: connector.label ?? '',
      color: labelStyle.textColor,
      fontFamily: labelStyle.fontFamily,
      fontSize: labelStyle.fontSize,
      ...rect,
    });
    onSelect(connector.id);
  };
  const openConnectorLabelEditorRef = useRef(openConnectorLabelEditor);
  openConnectorLabelEditorRef.current = openConnectorLabelEditor;

  const trackConnectorClick = (connectorId: string) => {
    if (readOnlyRef.current || activeToolRef.current !== 'select' || lockedIdsRef.current.has(connectorId)) return;
    const connector = latestShapes().find((shape): shape is ConnectorShape => shape.id === connectorId && shape.type === 'connector');
    if (!connector) return;
    selectSingleRef.current(connectorId);
    const screen = stageRef.current?.getPointerPosition() ?? { x: 0, y: 0 };
    const sample: ClickSample = { time: performance.now(), screen, shapeId: connectorId };
    if (isSecondConnectorClick(lastConnectorClickRef.current, sample)) {
      lastConnectorClickRef.current = null;
      openConnectorLabelEditorRef.current(connector);
    } else {
      lastConnectorClickRef.current = sample;
    }
  };
  const trackConnectorClickRef = useRef(trackConnectorClick);
  trackConnectorClickRef.current = trackConnectorClick;
```

替换 `findShapeIdForNode` 中的：

```ts
      const id = current.id().replace(/-hit$/, '');
```

为：

```ts
      const id = current.id().replace(/-(hit|label)$/, '');
```

在 `shapeCallbacks` 对象中加入：

```ts
    onConnectorClick: (id) => trackConnectorClickRef.current(id),
```

替换整个 `applyTextToShapes` 为：

```ts
  const applyTextToShapes = (shapesList: BoardShape[], shapeId: string, text: string) =>
    shapesList.map((shape) => {
      if (shape.id !== shapeId) return shape;
      if (shape.type === 'connector') {
        return withConnectorLabel(shape, text, getConnectorLabelEditorStyle(shape, style)) as BoardShape;
      }
      return isTextBearingShape(shape) ? updateShapeTextAndAutoHeight(shape, text, originalHeightRef.current ?? undefined) : shape;
    });
```

在 textarea 的 `const dynamicStyle = { ... }` 替换为：

```ts
        const editingConnector = editingShape?.type === 'connector';
        const dynamicStyle = {
          ...getTextEditorTextareaStyle(textEditor, scale),
          height: dynamicHeight,
          ...(editingConnector ? { textAlign: 'center' as const, backgroundColor: '#f7f8fa', borderRadius: 6, padding: 6 } : {}),
        };
```

- [ ] **Step 6: PNG export 包含标签 bounds**

在 `exportPng` 内，将：

```ts
      const rects = latestShapes()
        .map((shape) => shapeRefs.current[shape.id])
        .filter((node): node is Konva.Node => node != null)
        .map((node) => node.getClientRect());
```

替换为：

```ts
      const rects = latestShapes()
        .flatMap((shape) => {
          const node = shapeRefs.current[shape.id];
          if (!node) return [];
          const label = shape.type === 'connector' ? node.getParent()?.findOne(`.${CONNECTOR_LABEL_NODE_NAME}`) : undefined;
          return label ? [node, label] : [node];
        })
        .filter((node): node is Konva.Node => node != null)
        .map((node) => node.getClientRect());
```

这样 `toCanvas` 的 x/y/width/height 包含标签，内容层截图自然包含文字。

- [ ] **Step 7: 裁剪和 AI flowchart label**

`boardVisibility.ts` 添加：

```ts
import { getConnectorLabelExtent } from './connectorLabel';
```

将 `filterVisibleShapes` 的整个 return 替换为：

```ts
  return shapes.filter((shape) => {
    if (alwaysIncludeIds.has(shape.id)) return true;
    const rect = rectsById?.get(shape.id) ?? getBoardShapeRect(shape);
    if (rectsIntersect(viewport, rect)) return true;
    // The geometric rect follows the path, but its label can extend past it.
    if (shape.type !== 'connector') return false;
    const extent = getConnectorLabelExtent(shape);
    return extent ? rectsIntersect(viewport, { x: rect.x - extent.x, y: rect.y - extent.y, width: rect.width + extent.x * 2, height: rect.height + extent.y * 2 }) : false;
  });
```

`diagramGeneration.ts` 的 flowchart `edgeShapes` 对象里，在 `lineStyle: 'solid',` 后加入：

```ts
      ...(edge.label?.trim() ? {
        label: edge.label.trim().slice(0, 60),
        fontSize: 15,
        textColor: '#334155',
        fontFamily: 'Inter, ui-sans-serif, system-ui',
      } : {}),
```

- [ ] **Step 8: 验证与提交**

Run: `bun test tests/boardVisibility.test.ts tests/diagramGeneration.test.ts tests/connectorLabel.test.ts tests/connectorPath.test.ts && bunx tsc --noEmit`
Expected: all PASS；typecheck no errors。

人工烟测（此 Task 必做，完整 UI 回归在 Task 8）：直角/曲线/直线工具普通线都能双击编辑；编辑时空标签删除；标签文字换行、背景、字体颜色与 Inspector 后续 Task 配合；公开页不允许双击编辑。

```bash
git add src/features/board/components/ConnectorLabel.tsx src/features/board/components/ShapeNode.tsx src/features/board/components/CanvasBoard.tsx src/features/board/drawGesture.ts src/features/board/boardVisibility.ts src/diagramGeneration.ts tests/boardVisibility.test.ts tests/diagramGeneration.test.ts
git commit -m "feat(board): add connector labels and AI edge labels"
```

---

### Task 4: Elbow 正交路由与几何接入

**Files:**
- Create: `src/features/board/elbowRouting.ts`
- Modify: `src/features/board/canvasGeometry.ts`（export `getLocalBounds`、`getConnectorPointsForShapes`、anchor helpers）
- Modify: `src/components/Inspector.tsx`
- Modify: `src/features/board/shapeStyle.ts`
- Modify: `src/features/board/components/CanvasBoard.tsx`（控制点显隐）
- Test: `tests/elbowRouting.test.ts`
- Modify: `tests/shapeStyle.test.ts`

**Interfaces:**
- Produces：`routeElbow(start: ElbowEnd, end: ElbowEnd, options?: ElbowOptions): Point[]`，方向 `'up'|'down'|'left'|'right'`；返回至多 6 点（至多 5 段）。
- `getConnectorAnchorPoint(shape, anchor)`、`getSideForConnectorAnchor(anchor)`、`getHeadingForShapeSide(shape, side)` 由 Task 5/6 继续使用。

- [ ] **Step 1: 添加 elbow 测试**

创建 `tests/elbowRouting.test.ts`：

```ts
import { describe, expect, test } from 'bun:test';
import { inferElbowHeading, oppositeHeading, routeElbow, simplifyElbowPath } from '../src/features/board/elbowRouting';
import type { ElbowBox, ElbowEnd } from '../src/features/board/elbowRouting';

const box = (left: number, top: number, width: number, height: number): ElbowBox => ({ left, top, right: left + width, bottom: top + height });
const A = box(0, 0, 200, 100);
const B = box(400, 0, 200, 100);
const end = (x: number, y: number, heading: 'up' | 'down' | 'left' | 'right', shape?: ElbowBox): ElbowEnd => ({ point: { x, y }, heading, box: shape });

describe('opposites and inference', () => {
  test('opposites', () => {
    expect(oppositeHeading('left')).toBe('right');
    expect(oppositeHeading('up')).toBe('down');
  });
  test('inference uses the dominant axis', () => {
    expect(inferElbowHeading({ x: 0, y: 0 }, { x: 100, y: 20 })).toBe('right');
    expect(inferElbowHeading({ x: 0, y: 0 }, { x: 20, y: -100 })).toBe('up');
  });
});

describe('simplifyElbowPath', () => {
  test('drops collinear points and duplicates but keeps reversals', () => {
    expect(simplifyElbowPath([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }]))
      .toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }]);
    expect(simplifyElbowPath([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 20, y: 0 }]).length).toBe(3);
  });
});

describe('routeElbow', () => {
  test('facing, aligned ends become a single straight segment', () => {
    expect(routeElbow(end(200, 50, 'right', A), end(400, 50, 'left', B))).toEqual([{ x: 200, y: 50 }, { x: 400, y: 50 }]);
  });

  test('facing, vertically offset ends cross the gap halfway', () => {
    expect(routeElbow(end(200, 50, 'right', A), end(400, 250, 'left', box(400, 200, 200, 100))))
      .toEqual([{ x: 200, y: 50 }, { x: 300, y: 50 }, { x: 300, y: 250 }, { x: 400, y: 250 }]);
  });

  test('perpendicular ends bend around the target without crossing it', () => {
    expect(routeElbow(end(200, 50, 'right', A), end(500, -100, 'up', box(400, -100, 200, 100))))
      .toEqual([{ x: 200, y: 50 }, { x: 362, y: 50 }, { x: 362, y: -124 }, { x: 500, y: -124 }, { x: 500, y: -100 }]);
  });

  test('same-heading ends form a U around both shapes', () => {
    const path = routeElbow(end(100, 0, 'up', A), end(500, 0, 'up', B));
    expect(path.length).toBe(4);
    expect(path[1]).toEqual({ x: 100, y: -24 });
    expect(path[2]).toEqual({ x: 500, y: -24 });
  });

  test('back-to-back ends never cross the shapes and stay orthogonal', () => {
    const path = routeElbow(end(0, 50, 'left', A), end(600, 50, 'right', B));
    expect(path.length).toBe(6);
    expect(path[1]).toEqual({ x: -24, y: 50 });
    expect(path[path.length - 2]).toEqual({ x: 624, y: 50 });
    for (let index = 1; index < path.length; index += 1) {
      expect(path[index].x === path[index - 1].x || path[index].y === path[index - 1].y).toBe(true);
    }
  });

  test('free ends without shapes produce an orthogonal Z', () => {
    const path = routeElbow(end(0, 0, 'right'), end(400, 200, 'left'));
    expect(path[0]).toEqual({ x: 0, y: 0 });
    expect(path[path.length - 1]).toEqual({ x: 400, y: 200 });
    expect(path.length).toBe(4);
  });

  test('many arrangements keep stubs, orthogonality and segment count', () => {
    const headings = ['up', 'down', 'left', 'right'] as const;
    for (let seed = 1; seed <= 200; seed += 1) {
      const x = ((seed * 37) % 400) - 100;
      const y = ((seed * 53) % 400) - 100;
      const path = routeElbow(end(200, 50, headings[seed % 4], A), end(x, y, headings[(seed + 2) % 4], box(x - 40, y - 40, 80, 80)));
      expect(path.length).toBeLessThanOrEqual(6);
      expect(path[0]).toEqual({ x: 200, y: 50 });
      expect(path[path.length - 1]).toEqual({ x, y });
      for (let index = 1; index < path.length; index += 1) {
        expect(path[index].x === path[index - 1].x || path[index].y === path[index - 1].y).toBe(true);
      }
    }
  });
});
```

在 `tests/shapeStyle.test.ts` 的 `applyStylePatch` 加入：

```ts
  test('elbow routing also drops a stored curve control point', () => {
    expect(applyStylePatch(all, ids('c'), { connectorRouting: 'elbow' })[4]).toMatchObject({ routing: 'elbow', points: [0, 0, 100, 0] });
  });

  test('connector labels use the text colour, font and size controls but not text alignment', () => {
    const next = applyStylePatch(all, ids('c'), { fontSize: 15, textColor: '#123456', fontFamily: 'Georgia', textAlign: 'center', verticalAlign: 'middle' });
    expect(next[4]).toMatchObject({ fontSize: 15, textColor: '#123456', fontFamily: 'Georgia' });
    expect('textAlign' in next[4]).toBe(false);
    expect('verticalAlign' in next[4]).toBe(false);
  });
```

Run: `bun test tests/elbowRouting.test.ts tests/shapeStyle.test.ts`
Expected: 新测试 FAIL。

- [ ] **Step 2: 创建 `src/features/board/elbowRouting.ts` 全文**

```ts
import type { Point } from '@/types';

/** Outward direction an elbow connector leaves a shape by. */
export type ElbowHeading = 'up' | 'down' | 'left' | 'right';
export type ElbowBox = { left: number; right: number; top: number; bottom: number };

export type ElbowEnd = {
  point: Point;
  heading: ElbowHeading;
  /** Shape the end sits on; its interior is avoided when possible. */
  box?: ElbowBox;
};

export type ElbowOptions = {
  /** Board units each end extends outward before turning. */
  stubLength?: number;
  /** Board units of clear space a route leaves around each shape. */
  margin?: number;
};

export const DEFAULT_ELBOW_STUB = 24;
export const DEFAULT_ELBOW_MARGIN = 16;

type Candidate = { path: Point[]; bends: number; length: number; valid: boolean };

const VECTORS: Record<ElbowHeading, Point> = {
  right: { x: 1, y: 0 },
  left: { x: -1, y: 0 },
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
};

export function oppositeHeading(heading: ElbowHeading): ElbowHeading {
  return ({ right: 'left', left: 'right', up: 'down', down: 'up' } as const)[heading];
}

export function headingVector(heading: ElbowHeading): Point {
  return VECTORS[heading];
}

export function inferElbowHeading(from: Point, toward: Point): ElbowHeading {
  return Math.abs(toward.x - from.x) >= Math.abs(toward.y - from.y)
    ? toward.x >= from.x ? 'right' : 'left'
    : toward.y >= from.y ? 'down' : 'up';
}

export function headingFromVector(vector: Point): ElbowHeading {
  return Math.abs(vector.x) >= Math.abs(vector.y)
    ? vector.x >= 0 ? 'right' : 'left'
    : vector.y >= 0 ? 'down' : 'up';
}

function offset(point: Point, heading: ElbowHeading, distance: number): Point {
  const vector = VECTORS[heading];
  return { x: point.x + vector.x * distance, y: point.y + vector.y * distance };
}

function directionOf(from: Point, to: Point): ElbowHeading | 'none' {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return 'none';
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'down' : 'up';
}

/** Drops duplicate and forward-collinear points; reversals and 90° turns are kept. */
export function simplifyElbowPath(points: Point[]): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    if (result.length > 0 && Math.hypot(result[result.length - 1].x - point.x, result[result.length - 1].y - point.y) < 0.001) continue;
    while (result.length >= 2) {
      const previous = result[result.length - 1];
      const beforePrevious = result[result.length - 2];
      const incoming = directionOf(beforePrevious, previous);
      const outgoing = directionOf(previous, point);
      if (incoming !== 'none' && outgoing === incoming) result.pop();
      else break;
    }
    result.push(point);
  }
  return result;
}

function pathLength(path: Point[]): number {
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    total += Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y);
  }
  return total;
}

function segmentCrossesBox(from: Point, to: Point, box: ElbowBox): boolean {
  if (Math.abs(from.x - to.x) < 0.001) {
    if (from.x <= box.left + 0.001 || from.x >= box.right - 0.001) return false;
    const low = Math.min(from.y, to.y);
    const high = Math.max(from.y, to.y);
    return high > box.top + 0.001 && low < box.bottom - 0.001;
  }
  if (Math.abs(from.y - to.y) < 0.001) {
    if (from.y <= box.top + 0.001 || from.y >= box.bottom - 0.001) return false;
    const low = Math.min(from.x, to.x);
    const high = Math.max(from.x, to.x);
    return high > box.left + 0.001 && low < box.right - 0.001;
  }
  return true;
}

export function routeElbow(start: ElbowEnd, end: ElbowEnd, options: ElbowOptions = {}): Point[] {
  const stub = options.stubLength ?? DEFAULT_ELBOW_STUB;
  const margin = options.margin ?? DEFAULT_ELBOW_MARGIN;
  const s = start.point;
  const e = end.point;
  const s1 = offset(s, start.heading, stub);
  const e1 = offset(e, end.heading, stub);
  const arrive = oppositeHeading(end.heading);
  const startBox = start.box ? { left: start.box.left - margin, right: start.box.right + margin, top: start.box.top - margin, bottom: start.box.bottom + margin } : undefined;
  const endBox = end.box ? { left: end.box.left - margin, right: end.box.right + margin, top: end.box.top - margin, bottom: end.box.bottom + margin } : undefined;

  const xs = new Set<number>([(s1.x + e1.x) / 2, s1.x, e1.x]);
  const ys = new Set<number>([(s1.y + e1.y) / 2, s1.y, e1.y]);
  for (const box of [startBox, endBox]) {
    if (!box) continue;
    xs.add(box.left);
    xs.add(box.right);
    ys.add(box.top);
    ys.add(box.bottom);
  }
  if (startBox && endBox) {
    if (startBox.right < endBox.left) xs.add((startBox.right + endBox.left) / 2);
    if (endBox.right < startBox.left) xs.add((endBox.right + startBox.left) / 2);
    if (startBox.bottom < endBox.top) ys.add((startBox.bottom + endBox.top) / 2);
    if (endBox.bottom < startBox.top) ys.add((endBox.bottom + startBox.top) / 2);
  }

  // Prefer symmetric gap-centre routes on equal score; L routes are the final fallback.
  const middles: Point[][] = [];
  for (const x of xs) middles.push([{ x, y: s1.y }, { x, y: e1.y }]);
  for (const y of ys) middles.push([{ x: s1.x, y }, { x: e1.x, y }]);
  middles.push([{ x: e1.x, y: s1.y }], [{ x: s1.x, y: e1.y }]);

  const candidates: Candidate[] = middles.map((middle) => {
    const path = simplifyElbowPath([s, s1, ...middle, e1, e]);
    let valid = true;
    for (let index = 1; index < path.length; index += 1) {
      const from = path[index - 1];
      const to = path[index];
      const direction = directionOf(from, to);
      if (direction === 'none') { valid = false; break; }
      if (index === 1 && direction !== start.heading) { valid = false; break; }
      if (index === path.length - 1 && direction !== arrive) { valid = false; break; }
      if (index > 1 && directionOf(path[index - 2], from) === oppositeHeading(direction)) { valid = false; break; }
      // The outward stub necessarily crosses its own expanded box.
      if (index !== 1 && startBox && segmentCrossesBox(from, to, startBox)) { valid = false; break; }
      if (index !== path.length - 1 && endBox && segmentCrossesBox(from, to, endBox)) { valid = false; break; }
    }
    return { path, bends: Math.max(0, path.length - 2), length: pathLength(path), valid };
  });

  const pool = candidates.filter((candidate) => candidate.valid);
  const best = (pool.length > 0 ? pool : candidates).reduce((current, candidate) =>
    candidate.bends < current.bends || (candidate.bends === current.bends && candidate.length < current.length - 0.001) ? candidate : current,
  );
  return best.path;
}
```

Run: `bun test tests/elbowRouting.test.ts`
Expected: 10 tests PASS。此算法只考虑两端图形，不宣称躲避其他 shape。

- [ ] **Step 3: canvasGeometry anchor 与 elbow 接入**

为 imports 增加：

```ts
import type { BoardShape, ConnectorAnchor, ConnectorRouting, Point } from '@/types';
import { headingFromVector, routeElbow } from './elbowRouting';
```

（保留原 import 中其他内容，把 `ConnectorAnchor, ConnectorRouting` 合入原类型 import；不要重复导入同一符号。）将 `function getLocalBounds` 改为 `export function getLocalBounds`。

在 `getConnectorEndpointsForShapes` 前加入：

```ts
/** Converts a normalised anchor on a bound shape back to the board. */
export function getConnectorAnchorPoint(shape: BoundedShape, anchor: ConnectorAnchor): Point {
  const local = getLocalBounds(shape);
  return shapeLocalToBoard(shape, {
    x: local.left + anchor.x * (local.right - local.left),
    y: local.top + anchor.y * (local.bottom - local.top),
  });
}

/** Heading near an anchor's outline side, in the shape's own frame. */
export function getSideForConnectorAnchor(anchor: ConnectorAnchor): 'top' | 'bottom' | 'left' | 'right' {
  return Math.abs(anchor.y - 0.5) >= Math.abs(anchor.x - 0.5) ? (anchor.y >= 0.5 ? 'bottom' : 'top') : anchor.x >= 0.5 ? 'right' : 'left';
}

/** Board-facing cardinal direction for a side of a possibly rotated shape. */
export function getHeadingForShapeSide(shape: BoundedShape, side: 'top' | 'bottom' | 'left' | 'right') {
  const local = side === 'right' ? { x: 1, y: 0 } : side === 'left' ? { x: -1, y: 0 } : side === 'bottom' ? { x: 0, y: 1 } : { x: 0, y: -1 };
  const center = getShapeCenter(shape);
  const outward = shapeLocalToBoard(shape, { x: local.x * 100, y: local.y * 100 });
  return headingFromVector({ x: outward.x - center.x, y: outward.y - center.y });
}
```

在 start 端，用 `if (connector.startAnchor) ... else if` 包住原来的 `if (connector.startBindingPoint)`：

```ts
    if (connector.startAnchor) {
      start = getConnectorAnchorPoint(startTarget, connector.startAnchor);
    } else if (connector.startBindingPoint) {
      start = getCardinalPointForSide(startTarget, connector.startBindingPoint);
    } else {
      const startToward = endTarget ? getShapeCenter(endTarget) : rawEnd;
      start = getCardinalAnchorPoint(startTarget, startToward);
    }
```

end 对称处理：

```ts
    if (connector.endAnchor) {
      end = getConnectorAnchorPoint(endTarget, connector.endAnchor);
    } else if (connector.endBindingPoint) {
      end = getCardinalPointForSide(endTarget, connector.endBindingPoint);
    } else {
      const endToward = startTarget ? getShapeCenter(startTarget) : rawStart;
      end = getCardinalAnchorPoint(endTarget, endToward);
    }
```

在 curve 自定义控制点分支之前加入：

```ts
  if (connector.routing === 'elbow') {
    const startSide = connector.startAnchor ? getSideForConnectorAnchor(connector.startAnchor) : connector.startBindingPoint ?? (startTarget ? getCardinalSide(startTarget, endTarget ? getShapeCenter(endTarget) : rawEnd) : undefined);
    const endSide = connector.endAnchor ? getSideForConnectorAnchor(connector.endAnchor) : connector.endBindingPoint ?? (endTarget ? getCardinalSide(endTarget, startTarget ? getShapeCenter(startTarget) : rawStart) : undefined);
    return pointListToNumbers(routeElbow(
      { point: start, heading: startTarget && startSide ? getHeadingForShapeSide(startTarget, startSide) : headingFromVector({ x: end.x - start.x, y: end.y - start.y }), box: startTarget ? getShapeBounds(startTarget) : undefined },
      { point: end, heading: endTarget && endSide ? getHeadingForShapeSide(endTarget, endSide) : headingFromVector({ x: start.x - end.x, y: start.y - end.y }), box: endTarget ? getShapeBounds(endTarget) : undefined },
    ));
  }
```

`makeConnectorPoints` 已在 Task 1 改为接收 `ConnectorRouting`；elbow 已提前 return，所以原 straight/curve 函数体不变。

- [ ] **Step 4: shapeStyle 与 Inspector**

`shapeStyle.ts` 替换 font key cases：

```ts
    case 'textColor':
    case 'fontFamily':
    case 'fontSize':
      return TEXT_TYPES.has(type) || type === 'connector' ? key : undefined;
    case 'textAlign':
    case 'verticalAlign':
      return TEXT_TYPES.has(type) ? key : undefined;
```

将丢控制点条件替换为：

```ts
      if (key === 'connectorRouting' && value !== 'curve' && shape.type === 'connector' && shape.points.length > 4) {
```

Inspector 的 lucide import 加 `CornerDownRight`，routing options 替换为：

```tsx
                    {([
                      ['straight', t.routingStraight, Minus],
                      ['curve', t.routingCurve, Spline],
                      ['elbow', t.routingElbow, CornerDownRight],
                    ] as const).map(([routing, label, Icon]) => (
```

其余 Button、`aria-pressed` 与 `patchStyle({ connectorRouting: routing })` 不变。

- [ ] **Step 5: elbow 禁止现有手动控制点**

在 `renderConnectorHandles` 的 fragment，将：

```tsx
        {renderConnectorControlPoint()}
```

替换为：

```tsx
        {/* Elbow is automatically routed; endpoint handles remain available. */}
        {connector.routing === 'elbow' ? null : renderConnectorControlPoint()}
```

在直线中点透明 hit Circle 的 `onClick` / `onTap` 中接入标签双击；替换原 `onClick` / `onTap` 为：

```tsx
          onClick={(event) => {
            event.cancelBubble = true;
            if (connector.routing === 'curve') onSelect(connector.id);
            else trackConnectorClickRef.current(connector.id);
          }}
          onTap={(event) => {
            event.cancelBubble = true;
            if (connector.routing === 'curve') onSelect(connector.id);
            else trackConnectorClickRef.current(connector.id);
          }}
```

将中点 Circle 的两个 reset handler 限定为 curve，避免双击直线时产生无意义 undo：

```tsx
          onDblClick={(event) => {
            event.cancelBubble = true;
            if (isCurve) resetToStraight();
          }}
          onDblTap={(event) => {
            event.cancelBubble = true;
            if (isCurve) resetToStraight();
          }}
```

- [ ] **Step 6: 验证与提交**

Run: `bun test tests/elbowRouting.test.ts tests/shapeStyle.test.ts tests/canvasDragConnectors.test.ts tests/shapeRotation.test.ts && bunx tsc --noEmit`
Expected: all PASS；curve/straight 测试不回归。

```bash
git add src/features/board/elbowRouting.ts src/features/board/canvasGeometry.ts src/components/Inspector.tsx src/features/board/shapeStyle.ts src/features/board/components/CanvasBoard.tsx tests/elbowRouting.test.ts tests/shapeStyle.test.ts
git commit -m "feat(board): add elbow connector routing"
```

---

### Task 5: 任意轮廓点 anchor 与端点吸附接线

**Files:**
- Create: `src/features/board/connectorAnchors.ts`
- Modify: `src/features/board/components/CanvasBoard.tsx`（imports、`addShape` connector 分支、`updateConnectorEndpoint`、`updateSnapPreview`、connector draft pointermove、translate）
- Modify: `src/features/board/shapeClipboard.ts`
- Test: `tests/connectorAnchors.test.ts`
- Modify: `tests/shapeClipboard.test.ts`

**Interfaces:**
- Produces：
  ```ts
  export function projectPointToShapeOutline(shape: BoundedShape, point: Point): { point: Point; anchor: ConnectorAnchor; inside: boolean };
  export function getConnectorSnap(shape: BoardShape, point: Point, scale: number, toward: Point, midpointRadius?: number, edgeBand?: number): ConnectorSnap | undefined;
  export type ConnectorSnap = { shapeId: string; point: Point; bindingPoint?: ConnectorSide; anchor?: ConnectorAnchor };
  ```

- [ ] **Step 1: 写投影、snap 与路由集成测试**

创建 `tests/connectorAnchors.test.ts`：

```ts
import { describe, expect, test } from 'bun:test';
import { getConnectorSnap, projectPointToShapeOutline } from '../src/features/board/connectorAnchors';
import { getConnectorAnchorPoint, getConnectorPointsForShapes } from '../src/features/board/canvasGeometry';
import type { BoardShape } from '../src/types';

const rect = (rotation?: number): BoardShape => ({ id: 'r', type: 'rectangle', x: 0, y: 0, width: 200, height: 100, fill: '#fff', stroke: '#000', strokeWidth: 2, opacity: 1, rotation });
const ellipse: BoardShape = { ...rect(), id: 'e', type: 'ellipse' };
const diamond: BoardShape = { ...rect(), id: 'd', type: 'diamond' };
const close = (actual: { x: number; y: number }, x: number, y: number) => { expect(actual.x).toBeCloseTo(x); expect(actual.y).toBeCloseTo(y); };

describe('outline projection', () => {
  test('rectangle points land on the nearest edge and anchors round-trip', () => {
    const projected = projectPointToShapeOutline(rect(), { x: 150, y: -20 });
    close(projected.point, 150, 0);
    expect(projected.anchor).toEqual({ x: 0.75, y: 0 });
    close(getConnectorAnchorPoint(rect(), projected.anchor), 150, 0);
  });

  test('ellipse uses the centre ray, including rotation', () => {
    const projected = projectPointToShapeOutline(ellipse, { x: 200, y: 50 });
    close(projected.point, 200, 50);
    const turned = projectPointToShapeOutline({ ...ellipse, rotation: 90 }, { x: -50, y: 100 });
    close(getConnectorAnchorPoint({ ...ellipse, rotation: 90 }, turned.anchor), turned.point.x, turned.point.y);
  });

  test('diamond intersects the centre ray with a sloping edge', () => {
    const projected = projectPointToShapeOutline(diamond, { x: 200, y: 0 });
    close(projected.point, 150, 25);
    expect(Math.abs((projected.point.x - 100) / 100) + Math.abs((projected.point.y - 50) / 50)).toBeCloseTo(1);
  });
});

describe('getConnectorSnap', () => {
  test('near a midpoint keeps the legacy side binding and clears anchor', () => {
    const snap = getConnectorSnap(rect(), { x: 204, y: 48 }, 1, { x: 400, y: 50 });
    expect(snap).toMatchObject({ bindingPoint: 'right', point: { x: 200, y: 50 } });
    expect(snap?.anchor).toBeUndefined();
  });

  test('an off-midpoint edge press stores an exact anchor', () => {
    const snap = getConnectorSnap(rect(), { x: 150, y: -5 }, 1, { x: 400, y: 50 });
    expect(snap?.anchor).toEqual({ x: 0.75, y: 0 });
    expect(snap?.bindingPoint).toBe('top');
  });

  test('deep interior presses remain automatic', () => {
    const snap = getConnectorSnap(rect(), { x: 100, y: 50 }, 1, { x: 400, y: 50 });
    expect(snap?.bindingPoint).toBeUndefined();
    expect(snap?.anchor).toBeUndefined();
    expect(snap?.point).toEqual({ x: 200, y: 50 });
  });
});

describe('routed connector geometry', () => {
  const shapes: BoardShape[] = [rect(), { ...rect(), id: 'b', x: 400, y: 0 }];
  test('an explicit anchor wins over the binding side midpoint', () => {
    const connector: BoardShape = { id: 'c', type: 'connector', points: [0, 0, 400, 50], stroke: '#000', strokeWidth: 2, startBindingId: 'r', endBindingId: 'b', startBindingPoint: 'right', endBindingPoint: 'left', endAnchor: { x: 0.25, y: 0 } };
    expect(getConnectorPointsForShapes(connector, shapes).slice(0, 4)).toEqual([200, 50, 450, 0]);
  });
  test('elbow uses the anchor side as its outgoing direction', () => {
    const connector: BoardShape = { id: 'c', type: 'connector', points: [200, 50, 400, 50], stroke: '#000', strokeWidth: 2, routing: 'elbow', startBindingId: 'r', endBindingId: 'b', startBindingPoint: 'right', endBindingPoint: 'left', endAnchor: { x: 0.25, y: 0 } };
    const points = getConnectorPointsForShapes(connector, shapes);
    expect(points.slice(-4)).toEqual([450, -24, 450, 0]);
    for (let index = 2; index < points.length; index += 2) {
      expect(points[index] === points[index - 2] || points[index + 1] === points[index - 1]).toBe(true);
    }
  });
});
```

在 `tests/shapeClipboard.test.ts` 的最后一个 `cloneShapes` test 中加入新例：

```ts
  test('labels survive copy, while anchors are dropped together with lost bindings', () => {
    const source: BoardShape = { id: 'c', type: 'connector', points: [0, 0, 50, 50], stroke: '#000', strokeWidth: 2, startBindingId: 'a', endBindingId: 'b', startAnchor: { x: 1, y: 0.3 }, endAnchor: { x: 0.2, y: 0 }, label: 'Yes' };
    const [copy] = cloneShapes([source], { x: 0, y: 0 }, counter());
    expect(copy).toMatchObject({ label: 'Yes' });
    expect((copy as { startAnchor?: unknown }).startAnchor).toBeUndefined();
    expect((copy as { endAnchor?: unknown }).endAnchor).toBeUndefined();
  });
```

Run: `bun test tests/connectorAnchors.test.ts tests/shapeClipboard.test.ts`
Expected: 新投影/剪贴板测试 FAIL。

- [ ] **Step 2: 创建 `src/features/board/connectorAnchors.ts` 全文**

```ts
import type { BoardShape, ConnectorAnchor, ConnectorSide, Point } from '@/types';
import { boardToShapeLocal, getCardinalAnchorPoint, getCardinalPointForSide, getLocalBounds, hasBounds, shapeLocalToBoard } from './canvasGeometry';
import type { BoundedShape } from './types';

export const CONNECTOR_MIDPOINT_SNAP_SCREEN_PX = 14;
export const CONNECTOR_EDGE_BAND_SCREEN_PX = 16;

export type ConnectorSnap = {
  shapeId: string;
  point: Point;
  bindingPoint?: ConnectorSide;
  anchor?: ConnectorAnchor;
};

type LocalBox = ReturnType<typeof getLocalBounds>;

function projectLocal(shape: BoundedShape, localBox: LocalBox, local: Point) {
  const center = { x: localBox.centerX, y: localBox.centerY };
  const halfWidth = Math.max(0.001, (localBox.right - localBox.left) / 2);
  const halfHeight = Math.max(0.001, (localBox.bottom - localBox.top) / 2);
  const dx = local.x - center.x;
  const dy = local.y - center.y;

  if (shape.type === 'ellipse') {
    const nx = dx / halfWidth;
    const ny = dy / halfHeight;
    const length = Math.hypot(nx, ny);
    if (length < 0.001) return { x: center.x + halfWidth, y: center.y, inside: true };
    return { x: center.x + (nx / length) * halfWidth, y: center.y + (ny / length) * halfHeight, inside: length <= 1 };
  }
  if (shape.type === 'diamond') {
    const nx = dx / halfWidth;
    const ny = dy / halfHeight;
    const metric = Math.abs(nx) + Math.abs(ny);
    if (metric < 0.001) return { x: center.x + halfWidth, y: center.y, inside: true };
    return { x: center.x + (nx / metric) * halfWidth, y: center.y + (ny / metric) * halfHeight, inside: metric <= 1 };
  }

  const insideX = local.x >= localBox.left && local.x <= localBox.right;
  const insideY = local.y >= localBox.top && local.y <= localBox.bottom;
  // Rectangles, stickies, images and article cards share their outline box.
  if (!insideX || !insideY) {
    return { x: Math.min(localBox.right, Math.max(localBox.left, local.x)), y: Math.min(localBox.bottom, Math.max(localBox.top, local.y)), inside: false };
  }
  const metric = Math.max(Math.abs(dx) / halfWidth, Math.abs(dy) / halfHeight);
  if (metric < 0.001) return { x: localBox.right, y: center.y, inside: true };
  return { x: center.x + dx / metric, y: center.y + dy / metric, inside: true };
}

export function projectPointToShapeOutline(shape: BoundedShape, point: Point): { point: Point; anchor: ConnectorAnchor; inside: boolean } {
  const localBox = getLocalBounds(shape);
  const local = boardToShapeLocal(shape, point);
  const projected = projectLocal(shape, localBox, local);
  const width = Math.max(0.001, localBox.right - localBox.left);
  const height = Math.max(0.001, localBox.bottom - localBox.top);
  const anchor = {
    x: Math.round(((projected.x - localBox.left) / width) * 10000) / 10000,
    y: Math.round(((projected.y - localBox.top) / height) * 10000) / 10000,
  };
  return { point: shapeLocalToBoard(shape, projected), anchor, inside: projected.inside };
}

export function getSideForAnchor(anchor: ConnectorAnchor): ConnectorSide {
  return Math.abs(anchor.y - 0.5) >= Math.abs(anchor.x - 0.5) ? (anchor.y >= 0.5 ? 'bottom' : 'top') : anchor.x >= 0.5 ? 'right' : 'left';
}

export function getConnectorSnap(
  shape: BoardShape,
  point: Point,
  scale: number,
  toward: Point,
  midpointRadius = CONNECTOR_MIDPOINT_SNAP_SCREEN_PX,
  edgeBand = CONNECTOR_EDGE_BAND_SCREEN_PX,
): ConnectorSnap | undefined {
  if (!hasBounds(shape)) return undefined;
  let closest: { side: ConnectorSide; point: Point; distance: number } | undefined;
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const candidate = getCardinalPointForSide(shape, side);
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
    if (!closest || distance < closest.distance) closest = { side, point: candidate, distance };
  }
  if (closest && closest.distance * scale <= midpointRadius) {
    return { shapeId: shape.id, point: closest.point, bindingPoint: closest.side };
  }
  const projected = projectPointToShapeOutline(shape, point);
  const nearOutline = !projected.inside || Math.hypot(projected.point.x - point.x, projected.point.y - point.y) * scale <= edgeBand;
  if (!nearOutline) return { shapeId: shape.id, point: getCardinalAnchorPoint(shape, toward) };
  return { shapeId: shape.id, point: projected.point, bindingPoint: getSideForAnchor(projected.anchor), anchor: projected.anchor };
}
```

Run: `bun test tests/connectorAnchors.test.ts`
Expected: all PASS。

- [ ] **Step 3: 创建统一的 CanvasBoard snap helper**

新增 imports：

```ts
import { getConnectorSnap } from '../connectorAnchors';
import type { ConnectorSnap } from '../connectorAnchors';
```

在 `updateConnectorEndpoint` 前加入：

```ts
  const connectorTowardPoint = (connector: ConnectorShape, handle: 'start' | 'end'): Point => {
    if (handle === 'start') {
      const other = latestShapes().find((shape) => shape.id === connector.endBindingId);
      return other && hasBounds(other)
        ? getShapeCenter(other)
        : { x: connector.points[connector.points.length - 2] ?? 0, y: connector.points[connector.points.length - 1] ?? 0 };
    }
    const other = latestShapes().find((shape) => shape.id === connector.startBindingId);
    return other && hasBounds(other)
      ? getShapeCenter(other)
      : { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
  };

  const snapConnectorEnd = (connector: ConnectorShape, handle: 'start' | 'end', point: Point): { target?: BoundedShape; snap?: ConnectorSnap } => {
    const target = findSnapTarget(point, handle === 'start' ? connector.endBindingId : connector.startBindingId);
    if (!target || !hasBounds(target)) return {};
    return { target, snap: getConnectorSnap(target, point, scaleRef.current, connectorTowardPoint(connector, handle)) };
  };
```

同时从文件顶部 types import 中加入 `BoundedShape`：`import type { CanvasBoardProps, EditableShape, SnapPreview, TextEditorState, BoundedShape } from '../types';`（以实际单行格式调整，不重复添加同名 import）。

- [ ] **Step 4: 新画连接线的起止点支持 anchor**

在 `addShape` 的 connector/line 分支中，替换 snap 三行：

```ts
      const snapTarget = free ? undefined : findSnapTarget(point);
      const startBindingId = snapTarget?.id;
      const startBindingPoint = snapTarget && hasBounds(snapTarget) ? getCardinalSide(snapTarget, point) : undefined;
```

为：

```ts
      const snapTarget = free ? undefined : findSnapTarget(point);
      const startSnap = snapTarget ? getConnectorSnap(snapTarget, point, scaleRef.current, { x: point.x + 1, y: point.y + 1 }) : undefined;
      const startBindingId = startSnap?.shapeId;
      const startBindingPoint = startSnap?.bindingPoint;
```

在 shape 字面量的 `startBindingPoint,` 后加入：

```ts
        startAnchor: startSnap?.anchor,
```

在 `handlePointerMove` 的 `if (draft.type === 'connector')` 分支中，保留 Shift 角度处理，将 snap/endPoint 计算替换为：

```ts
      const { target: bounded, snap } = draftFreeRef.current ? {} : snapConnectorEnd({ ...draft, endBindingId: undefined }, 'end', point);
      const freePoint = event.evt?.shiftKey ? snapPointToAngle({ x: draft.points[0], y: draft.points[1] }, point) : point;
      const endPoint = snap?.point ?? freePoint;
```

将该 preview patch 整个替换为：

```ts
      schedulePreview(() => {
        setSnapPreview(bounded && snap ? { targetId: bounded.id, point: snap.point } : null);
        previewShapes(
          latestShapes().map((shape) =>
            shape.id === draftId && shape.type === 'connector'
              ? { ...shape, points: [shape.points[0], shape.points[1], endPoint.x, endPoint.y], endBindingId: snap?.shapeId, endBindingPoint: snap?.bindingPoint, endAnchor: snap?.anchor }
              : shape,
          ),
        );
      });
```

- [ ] **Step 5: 端点拖动、预览、整体移动和复制**

将 `updateConnectorEndpoint` 整个替换为：

```ts
  const updateConnectorEndpoint = (connectorId: string, handle: 'start' | 'end', point: Point, commit = false) => {
    const connector = findConnector(connectorId);
    if (!connector) return;
    const rawStart = { x: connector.points[0] ?? 0, y: connector.points[1] ?? 0 };
    const rawEnd = { x: connector.points[connector.points.length - 2] ?? rawStart.x, y: connector.points[connector.points.length - 1] ?? rawStart.y };
    const { snap } = commit ? snapConnectorEnd(connector, handle, point) : { snap: undefined };
    const nextPoint = snap?.point ?? point;
    const storedInterior = connector.points.length > 4 ? connector.points.slice(2, -2) : [];
    const apply = commit ? updateShapeCommit : updateShapePreview;
    const bindingPatch = handle === 'start'
      ? { startBindingId: snap?.shapeId, startBindingPoint: snap?.bindingPoint, startAnchor: snap?.anchor }
      : { endBindingId: snap?.shapeId, endBindingPoint: snap?.bindingPoint, endAnchor: snap?.anchor };
    apply(connector.id, {
      points: handle === 'start'
        ? [nextPoint.x, nextPoint.y, ...storedInterior, rawEnd.x, rawEnd.y]
        : [rawStart.x, rawStart.y, ...storedInterior, nextPoint.x, nextPoint.y],
      ...bindingPatch,
    } as Partial<BoardShape>);
  };
```

将 `updateSnapPreview` 的整个函数内 snap/side/set 逻辑替换为：

```ts
    if (!connector) return;
    const { target, snap } = snapConnectorEnd(connector, handle, point);
    setSnapPreview(target && snap ? { targetId: target.id, point: snap.point } : null);
```

在 `handleConnectorTranslateEnd` 的 clear binding patch 中，`startBindingPoint: undefined, endBindingPoint: undefined,` 后加：

```ts
              startAnchor: undefined,
              endAnchor: undefined,
```

在 `shapeClipboard.cloneShapes` connector 分支分别加：

```ts
        startAnchor: startBindingId ? shape.startAnchor : undefined,
        endAnchor: endBindingId ? shape.endAnchor : undefined,
```

- [ ] **Step 6: 验证与提交**

Run: `bun test tests/connectorAnchors.test.ts tests/shapeClipboard.test.ts tests/canvasDragConnectors.test.ts tests/shapeRotation.test.ts && bunx tsc --noEmit`
Expected: all PASS。

人工烟测：矩形、便签、图片、文章卡、椭圆和菱形边框的非中点位置都能落点；靠近边中点恢复原吸附；旋转图形的 anchor 随旋转；elbow 从 anchor 所在边出线。

```bash
git add src/features/board/connectorAnchors.ts src/features/board/components/CanvasBoard.tsx src/features/board/shapeClipboard.ts tests/connectorAnchors.test.ts tests/shapeClipboard.test.ts
git commit -m "feat(board): attach connectors to exact outline anchors"
```

---

### Task 6: Cmd/Ctrl+方向键快速生成相连节点

**Files:**
- Create: `src/features/board/linkedNode.ts`
- Modify: `src/features/board/components/CanvasBoard.tsx`（imports、`runBoardCommand`）
- Test: `tests/linkedNode.test.ts`

**Interfaces:**
- Produces：
  ```ts
  export function createLinkedNode(shapes: BoardShape[], sourceId: string, direction: LinkedNodeDirection, style: BoardStyle, options: { gap?: number; createId(prefix: string): string }): LinkedNodeResult | null;
  export function getViewportToReveal(rect: Rect, viewport: Viewport, stageSize: { width: number; height: number }): Point | null;
  ```
- `createLinkedNode` 只返回新 shapes，不 commit；组件只调用一次 `commitShapes`、一次 `onSelectionChange`，撤销一次即删除新节点和连接线。

- [ ] **Step 1: 写失败测试**

创建 `tests/linkedNode.test.ts`：

```ts
import { describe, expect, test } from 'bun:test';
import { createLinkedNode, getViewportToReveal } from '../src/features/board/linkedNode';
import { DEFAULT_BOARD_STYLE } from '../src/features/board/defaultStyle';
import type { BoardShape } from '../src/types';

const rect = (id = 'r', x = 0, y = 0): BoardShape => ({ id, type: 'rectangle', x, y, width: 200, height: 100, fill: '#eef', stroke: '#123456', strokeWidth: 4, opacity: 0.8, text: 'Source', fontSize: 20, sharpCorners: true });
let n = 0;
const createId = (prefix: string) => `${prefix}-${++n}`;

describe('createLinkedNode', () => {
  test('right creates a blank same-style node and a forward-bound connector', () => {
    const result = createLinkedNode([rect()], 'r', 'right', DEFAULT_BOARD_STYLE, { createId })!;
    expect(result.node).toMatchObject({ type: 'rectangle', x: 300, y: 0, width: 200, height: 100, fill: '#eef', stroke: '#123456', strokeWidth: 4, opacity: 0.8, fontSize: 20, sharpCorners: true });
    expect('text' in result.node && result.node.text).toBeFalsy();
    expect(result.connector).toMatchObject({ points: [200, 50, 300, 50], startBindingId: 'r', endBindingId: result.node.id, startBindingPoint: 'right', endBindingPoint: 'left', routing: 'straight', arrowHead: 'end' });
    expect(result.shapes.length).toBe(3);
    expect(result.selectionIds).toEqual([result.node.id]);
  });

  test('repeating in the same direction staggers to avoid the occupied slot', () => {
    const first = createLinkedNode([rect()], 'r', 'right', DEFAULT_BOARD_STYLE, { createId })!;
    const second = createLinkedNode(first.shapes, 'r', 'right', DEFAULT_BOARD_STYLE, { createId })!;
    expect(second.node).toMatchObject({ x: 300, y: 124 });
  });

  test('locked, missing or unsupported sources are rejected', () => {
    expect(createLinkedNode([{ ...rect(), locked: true }], 'r', 'right', DEFAULT_BOARD_STYLE, { createId })).toBeNull();
    expect(createLinkedNode([rect()], 'missing', 'right', DEFAULT_BOARD_STYLE, { createId })).toBeNull();
    const text: BoardShape = { id: 't', type: 'text', x: 0, y: 0, text: 'x', fill: '#000', fontSize: 18 };
    expect(createLinkedNode([text], 't', 'right', DEFAULT_BOARD_STYLE, { createId })).toBeNull();
  });
});

describe('getViewportToReveal', () => {
  test('does nothing when the rect is visible', () => {
    expect(getViewportToReveal({ x: 100, y: 100, width: 100, height: 100 }, { scale: 1, position: { x: 0, y: 0 } }, { width: 800, height: 600 })).toBeNull();
  });
  test('pans the minimal amount for an offscreen rect', () => {
    expect(getViewportToReveal({ x: 900, y: 100, width: 100, height: 100 }, { scale: 1, position: { x: 0, y: 0 } }, { width: 800, height: 600 })).toEqual({ x: -280, y: 0 });
  });
});
```

Run: `bun test tests/linkedNode.test.ts`
Expected: FAIL — module not found。

- [ ] **Step 2: 创建 `src/features/board/linkedNode.ts` 全文**

```ts
import type { BoardShape, BoardStyle, ConnectorSide, Point } from '@/types';
import type { Rect } from './selectionGeometry';
import { getCardinalPointForSide, getShapeBounds, hasBounds } from './canvasGeometry';

export const LINKED_NODE_GAP = 100;
const PLACEMENT_ATTEMPTS = 20;
const REVEAL_MARGIN_SCREEN_PX = 80;

export type LinkedNodeSource = Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' | 'sticky' }>;
export type LinkedNodeDirection = 'up' | 'down' | 'left' | 'right';

export type LinkedNodeOptions = {
  gap?: number;
  createId: (prefix: string) => string;
};

export type LinkedNodeResult = {
  node: LinkedNodeSource;
  connector: Extract<BoardShape, { type: 'connector' }>;
  shapes: BoardShape[];
  selectionIds: string[];
};

const OPPOSITE: Record<LinkedNodeDirection, ConnectorSide> = { right: 'left', left: 'right', up: 'bottom', down: 'top' };

export function getLinkedNodeSourceSide(source: LinkedNodeSource, direction: LinkedNodeDirection): ConnectorSide {
  const target = direction === 'right' ? { x: 1, y: 0 } : direction === 'left' ? { x: -1, y: 0 } : direction === 'down' ? { x: 0, y: 1 } : { x: 0, y: -1 };
  let best: { side: ConnectorSide; dot: number } | undefined;
  const bounds = getShapeBounds(source);
  for (const side of ['top', 'right', 'bottom', 'left'] as const) {
    const point = getCardinalPointForSide(source, side);
    const vector = { x: point.x - bounds.centerX, y: point.y - bounds.centerY };
    const dot = vector.x * target.x + vector.y * target.y;
    if (!best || dot > best.dot) best = { side, dot };
  }
  return best?.side ?? (direction === 'up' ? 'top' : direction === 'down' ? 'bottom' : direction);
}

function blankCopy(source: LinkedNodeSource, x: number, y: number, width: number, height: number, id: string): LinkedNodeSource {
  const { id: _id, text: _text, groupId: _groupId, locked: _locked, rotation: _rotation, ...style } = source;
  return { ...style, id, type: source.type, x, y, width, height, ...(source.type === 'sticky' ? { text: '' } : {}) } as LinkedNodeSource;
}

function candidateRect(candidate: LinkedNodeSource): Rect {
  return { x: candidate.x, y: candidate.y, width: candidate.width, height: candidate.height };
}

export function createLinkedNode(shapes: BoardShape[], sourceId: string, direction: LinkedNodeDirection, style: BoardStyle, options: LinkedNodeOptions): LinkedNodeResult | null {
  const source = shapes.find((shape): shape is LinkedNodeSource => shape.id === sourceId && (shape.type === 'rectangle' || shape.type === 'ellipse' || shape.type === 'diamond' || shape.type === 'sticky'));
  if (!source || source.locked) return null;

  const bounds = getShapeBounds(source);
  const width = Math.abs(source.width);
  const height = Math.abs(source.height);
  const gap = options.gap ?? LINKED_NODE_GAP;
  const horizontal = direction === 'left' || direction === 'right';
  const forward = direction === 'right' || direction === 'down';
  const center = {
    x: horizontal ? (forward ? bounds.right + gap + width / 2 : bounds.left - gap - width / 2) : bounds.centerX,
    y: horizontal ? bounds.centerY : forward ? bounds.bottom + gap + height / 2 : bounds.top - gap - height / 2,
  };
  const others = shapes.filter(hasBounds).map(getShapeBounds);
  const stagger = horizontal ? height + 24 : width + 24;
  const offsets = [0];
  for (let step = 1; step <= PLACEMENT_ATTEMPTS; step += 1) offsets.push(step, -step);

  let node: LinkedNodeSource | undefined;
  for (const step of offsets) {
    const candidate = blankCopy(source, center.x - width / 2 + (horizontal ? 0 : step * stagger), center.y - height / 2 + (horizontal ? step * stagger : 0), width, height, options.createId(source.type));
    const rect = candidateRect(candidate);
    const overlaps = others.some((other) => rect.x < other.right && rect.x + rect.width > other.left && rect.y < other.bottom && rect.y + rect.height > other.top);
    node = candidate;
    if (!overlaps) break;
  }
  if (!node) return null;

  const sourceSide = getLinkedNodeSourceSide(source, direction);
  const endSide = OPPOSITE[direction];
  const start = getCardinalPointForSide(source, sourceSide);
  const end = getCardinalPointForSide(node, endSide);
  const connector: LinkedNodeResult['connector'] = {
    id: options.createId('connector'),
    type: 'connector',
    points: [start.x, start.y, end.x, end.y],
    stroke: style.stroke,
    strokeWidth: style.strokeWidth,
    routing: style.connectorRouting,
    lineStyle: style.lineStyle,
    arrowHead: style.connectorArrowHead === 'both' ? 'both' : 'end',
    startBindingId: source.id,
    endBindingId: node.id,
    startBindingPoint: sourceSide,
    endBindingPoint: endSide,
  };
  return { node, connector, shapes: [...shapes, node, connector], selectionIds: [node.id] };
}

export function getViewportToReveal(rect: Rect, viewport: { scale: number; position: Point }, stageSize: { width: number; height: number }): Point | null {
  const margin = Math.min(REVEAL_MARGIN_SCREEN_PX, stageSize.width / 4, stageSize.height / 4);
  const screen = { x: rect.x * viewport.scale + viewport.position.x, y: rect.y * viewport.scale + viewport.position.y, width: rect.width * viewport.scale, height: rect.height * viewport.scale };
  const tooWide = screen.width + margin * 2 > stageSize.width;
  const tooTall = screen.height + margin * 2 > stageSize.height;
  const dx = screen.x < margin ? margin - screen.x : tooWide ? stageSize.width / 2 - (screen.x + screen.width / 2) : screen.x + screen.width > stageSize.width - margin ? stageSize.width - margin - screen.x - screen.width : 0;
  const dy = screen.y < margin ? margin - screen.y : tooTall ? stageSize.height / 2 - (screen.y + screen.height / 2) : screen.y + screen.height > stageSize.height - margin ? stageSize.height - margin - screen.y - screen.height : 0;
  return dx === 0 && dy === 0 ? null : { x: viewport.position.x + dx, y: viewport.position.y + dy };
}
```

Run: `bun test tests/linkedNode.test.ts`
Expected: 5 tests PASS。

- [ ] **Step 3: 在 `runBoardCommand` 中接入**

新增 import：

```ts
import { createLinkedNode, getViewportToReveal } from '../linkedNode';
import type { LinkedNodeDirection } from '../linkedNode';
```

在 `runBoardCommand` 开始处、`switch (command)` 前加入：

```ts
    const linkedDirection: LinkedNodeDirection | undefined =
      command === 'addLinkedNodeRight' ? 'right' :
      command === 'addLinkedNodeLeft' ? 'left' :
      command === 'addLinkedNodeUp' ? 'up' :
      command === 'addLinkedNodeDown' ? 'down' : undefined;
    if (linkedDirection) {
      // Cmd/Ctrl+Arrow now creates instead of nudging, and only for one editable node.
      if (ids.length !== 1 || editable.size !== 1) return false;
      const result = createLinkedNode(current, ids[0], linkedDirection, style, { createId });
      if (!result) return false;
      commitShapes(result.shapes);
      onSelectionChange(result.selectionIds);
      const rect = { x: result.node.x, y: result.node.y, width: result.node.width, height: result.node.height };
      const nextPosition = getViewportToReveal(rect, pendingViewportRef.current ?? { scale, position }, stageSize);
      if (nextPosition) onViewportChange({ position: nextPosition });
      return true;
    }
```

该路径不调用 `onToolChange`，也不会为 selection 或 viewport 单独创建 undo entry。

- [ ] **Step 4: 验证与提交**

Run: `bun test tests/linkedNode.test.ts tests/canvasShortcuts.test.ts && bunx tsc --noEmit`
Expected: all PASS。手工按 `?`，帮助列表中出现方向创建与连接线标签行；中英文不丢键。

```bash
git add src/features/board/linkedNode.ts src/features/board/components/CanvasBoard.tsx tests/linkedNode.test.ts
git commit -m "feat(board): create linked nodes with modifier arrow keys"
```

---

### Task 7: 真实编辑器 E2E 覆盖四个新增能力

**Files:**
- Create: `e2e/connectors.e2e.ts`
- Consumes: `e2e/helpers/editor.ts`（计划 1，不修改）

**Interfaces (计划 1 固定契约):**
- `openEditor(page, { empty: true }) → { errors }`
- `exportBoardJson(page) → BoardSnapshot`
- `readObjectCount(page) → number`

- [ ] **Step 1: 写完整 E2E**

创建 `e2e/connectors.e2e.ts`：

```ts
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { BoardSnapshot, Point } from '../src/types';
import { exportBoardJson, openEditor, readObjectCount } from './helpers/editor';

function rectangles(snapshot: BoardSnapshot) {
  return snapshot.shapes.filter((shape): shape is Extract<BoardSnapshot['shapes'][number], { type: 'rectangle' }> => shape.type === 'rectangle');
}

function connectors(snapshot: BoardShapeList) {
  return snapshot.shapes.filter((shape): shape is Extract<BoardSnapshot['shapes'][number], { type: 'connector' }> => shape.type === 'connector');
}

type BoardShapeList = { shapes: BoardSnapshot['shapes'] };

async function boardPointToCanvas(page: Page, snapshot: BoardSnapshot, point: Point) {
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error('Canvas has no bounding box');
  return {
    x: point.x * snapshot.viewport.scale + snapshot.viewport.position.x - bounds.x,
    y: point.y * snapshot.viewport.scale + snapshot.viewport.position.y - bounds.y,
  };
}

test('connector labels, elbow routing, exact anchors and linked nodes survive JSON export', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('whiteboard-language', 'en'));
  const { errors } = await openEditor(page, { empty: true });
  const canvas = page.getByRole('region', { name: 'Whiteboard canvas' });
  await expect(canvas).toBeVisible();
  await page.getByRole('button', { name: 'Zoom to 100%' }).click();

  const rectangleTool = page.getByRole('button', { name: 'Rectangle', exact: true });
  await rectangleTool.click();
  await canvas.click({ position: { x: 280, y: 300 } });
  await rectangleTool.click();
  await canvas.click({ position: { x: 600, y: 300 } });
  await expect.poll(() => readObjectCount(page)).toBe(2);

  await page.getByRole('button', { name: 'Connector', exact: true }).click();
  // CDP mouse positions are viewport-relative; the editor canvas is full-screen at 0,0.
  await page.mouse.move(280, 300);
  await page.mouse.down();
  await page.mouse.move(600, 300, { steps: 16 });
  await page.mouse.up();
  await expect.poll(() => readObjectCount(page)).toBe(3);

  let snapshot = await exportBoardJson(page);
  let boxes = rectangles(snapshot);
  let lines = connectors(snapshot);
  expect(boxes).toHaveLength(2);
  expect(lines).toHaveLength(1);
  const firstBox = boxes.find((box) => box.id === lines[0].startBindingId)!;
  const secondBox = boxes.find((box) => box.id === lines[0].endBindingId)!;
  expect(firstBox).toBeDefined();
  expect(secondBox).toBeDefined();

  const lineMidpoint = await boardPointToCanvas(page, snapshot, {
    x: (firstBox.x + firstBox.width + secondBox.x) / 2,
    y: firstBox.y + firstBox.height / 2,
  });
  await canvas.dblclick({ position: lineMidpoint });
  const labelEditor = page.locator('textarea');
  await expect(labelEditor).toBeVisible();
  await expect(labelEditor).toBeFocused();
  await labelEditor.fill('Approved');
  await labelEditor.press('ControlOrMeta+Enter');
  await expect(labelEditor).toHaveCount(0);

  snapshot = await exportBoardJson(page);
  expect(connectors(snapshot)[0].label).toBe('Approved');

  await page.getByRole('button', { name: 'Elbow', exact: true }).click();
  snapshot = await exportBoardJson(page);
  expect(connectors(snapshot)[0].routing).toBe('elbow');

  // Drag the end away from the target's left midpoint to 25% along its top edge.
  const endHandle = await boardPointToCanvas(page, snapshot, {
    x: secondBox.x,
    y: secondBox.y + secondBox.height / 2,
  });
  const offMidpoint = await boardPointToCanvas(page, snapshot, {
    x: secondBox.x + secondBox.width * 0.25,
    y: secondBox.y,
  });
  await page.mouse.move(endHandle.x, endHandle.y);
  await page.mouse.down();
  await page.mouse.move(offMidpoint.x, offMidpoint.y, { steps: 12 });
  await page.mouse.up();

  snapshot = await exportBoardJson(page);
  expect(connectors(snapshot)[0].endBindingId).toBe(secondBox.id);
  expect(connectors(snapshot)[0].endAnchor).toBeDefined();
  expect(connectors(snapshot)[0].endAnchor!.x).toBeCloseTo(0.25, 1);
  expect(connectors(snapshot)[0].endAnchor!.y).toBeCloseTo(0, 1);

  const secondCenter = await boardPointToCanvas(page, snapshot, {
    x: secondBox.x + secondBox.width / 2,
    y: secondBox.y + secondBox.height / 2,
  });
  await canvas.click({ position: secondCenter });
  await page.keyboard.press('ControlOrMeta+ArrowRight');
  await expect.poll(() => readObjectCount(page)).toBe(5);

  snapshot = await exportBoardJson(page);
  boxes = rectangles(snapshot);
  lines = connectors(snapshot);
  expect(boxes).toHaveLength(3);
  expect(lines).toHaveLength(2);
  const linked = lines.find((line) => line.startBindingId === secondBox.id && line.endBindingId !== firstBox.id)!;
  expect(linked).toBeDefined();
  const linkedNode = boxes.find((box) => box.id === linked!.endBindingId)!;
  expect(linkedNode).toBeDefined();
  expect(linkedNode).not.toBe(secondBox);
  expect(linkedNode.width).toBe(secondBox.width);
  expect(linkedNode.height).toBe(secondBox.height);
  expect(linkedNode.fill).toBe(secondBox.fill);
  expect('text' in linkedNode && linkedNode.text).toBeFalsy();
  expect(linked!.startBindingPoint).toBe('right');
  expect(linked!.endBindingPoint).toBe('left');
  expect(linkedNode.x).toBeGreaterThanOrEqual(secondBox.x + secondBox.width + 99);

  // One undo removes both the generated node and its connector.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => readObjectCount(page)).toBe(3);
  expect(errors).toEqual([]);
});
```

- [ ] **Step 2: 运行 E2E 并仅在真实差异时修正断言**

Run: `bun run test:e2e -- e2e/connectors.e2e.ts`
Expected: 1 test PASS，无 pageerror；JSON 断言分别证明 label、elbow、endAnchor 和 linked-node binding。若失败，先截图/读取错误，不得靠放宽 `endAnchor` / object count 断言掩盖问题。

- [ ] **Step 3: 提交**

```bash
git add e2e/connectors.e2e.ts
git commit -m "test(board): cover connector diagramming in the real editor"
```

---

### Task 8: 全量验证、分享/导出回归与 PR 前人工检查

**Files:** none（只验证和必要 fix-forward；不扩大范围）

- [ ] **Step 1: 类型检查与全部单元测试**

Run: `bunx tsc --noEmit`
Expected: no errors。随后 Run: `bun test`
Expected: 全部通过，0 fail；重点检查 `shapeStyle`、`shapeClipboard`、`boardVisibility`、`canvasDragConnectors`、`shapeRotation`、`canvasShortcuts` 无旧行为回归。

- [ ] **Step 2: Production build**

Run: `bun run build`
Expected: TypeScript + Vite build 成功；不出现新增 chunk/circular import 错误。

- [ ] **Step 3: 全部 E2E**

Run: `bun run test:e2e`
Expected: 原有 7 个 harness 测试、计划 1 测试与 `e2e/connectors.e2e.ts` 全通过，workers=1，不跳过任何测试。

- [ ] **Step 4: 人工检查清单（开 PR 前逐项确认）**

- [ ] **旧数据兼容**：打开 4ce8951 导出的 JSON，不迁移；无新字段的 connector、curve 控制点、旧自动绑定外观不变，snapshot version 仍为 1。
- [ ] **标签编辑**：connector 工具画的箭头与 line 工具普通线，双击线、已有标签、直线中点都能编辑；清空即移除 label；Escape 还原；Cmd/Ctrl+Enter 一次 commit/undo。
- [ ] **标签样式**：textColor/fontFamily/fontSize 对连接线生效；textAlign/verticalAlign 不产生未知字段；长中英文标签自然换行，白底/画布底色圆角框不裁字。
- [ ] **公开分享页 PublicBoardView**：旧画板与带 label/elbow/anchor 的画板均正常，标签完整、连接线不改样；readOnly 无双击编辑、无端点拖动手柄、Delete/Cmd+Arrow 无效，pan/zoom 正常。
- [ ] **PNG 导出回归**：分别导出直线带短标签、长换行标签、曲线标签和 elbow；图片 bounds 包含标签最外边，无裁切；不带新功能图形的导出与之前一致，白色导出背景下标签底色可接受且文字清晰。
- [ ] **视口裁剪**：构造 >80 个图形和线外但标签进入视口的 connector，慢速 pan/缩放；标签不闪现/不提前消失；小地图连接线仍按原 path rect 画，不因标签变长。
- [ ] **Elbow**：相向、垂直、同向、背向、未绑定线均正交且端点不反向；不显示 curve 控制点；端点手柄仍可移动；无线段/控制点 commit 混入 undo。
- [ ] **Anchor**：在矩形/椭圆/菱形/便签/图片/文章卡轮廓非中点落锚；靠中点恢复旧行为；移动/缩放/旋转绑定图形后 anchor 跟随；断开的 copy/paste/整线移动不残留 binding/anchor。
- [ ] **快速节点**：单个未锁定 rectangle/ellipse/diamond/sticky 的四个方向均创建空白同型同尺寸同 style 节点 + 两端对应边绑定连接线；选中新节点，出屏时 pan；重复同向错位不重叠；Undo 一次移除两项。
- [ ] **键盘行为回归**：多选/锁定/text/pen/connector 的选择状态 Cmd+Arrow 不创建不微调；普通方向键与 Shift+方向键仍微调；文本编辑器、slider、左侧 minimap 的方向键不被截获。
- [ ] **AI**：生成 flowchart，带 `edge.label` 的边显示标签，空标签不生成；sequence 消息标签仍使用独立 text，不改时序图。
- [ ] **图片基础回归**（计划 2 范围，只检查不被本计划破坏）：图片创建/粘贴/拖放、公开页显示和 PNG 导出正常。

- [ ] **Step 5: 检查 diff 与 PR 范围**

Run: `git status --short && git diff --stat origin/main...HEAD && git diff origin/main...HEAD -- src/types.ts src/features/board/components/CanvasBoard.tsx`
Expected: 只有本计划文件；没有覆盖计划 2 的 `onInsertImageFiles` / `fileId`，没有 schema/server 修改，没有迁移和 Co-Authored-By，没有提交临时副本或计划文档变更。

- [ ] **Step 6: 开 PR**

从当前最新 `origin/main` 的独立功能分支 push 并创建一个 PR。PR body 概述四个用户能力、纯函数测试/E2E、行为变化 Cmd/Ctrl+Arrow、PublicBoardView/PNG 人工检查结果，注明 out-of-scope 列表。不要叠 PR 或合并未审阅代码。

---

## Plan self-review / verification notes

- 规格覆盖：label + AI edge（Task 2/3）、elbow（Task 4）、anchor（Task 5）、linked node（Task 6）、plan-1 E2E（Task 7）、公开页/PNG/裁剪（Task 3 + Task 8）均有独立交付。
- 已核对符号：`ShapeNodeCallbacks`、`shouldRenderEditableShapeText`、`getTextEditorTextareaStyle`、`runBoardCommand`、`renderConnectorHandles`、`findSnapTarget`、`getConnectorPointsForShapes`、`applyStylePatch`、`filterVisibleShapes`、`exportPng`、`commandForKey` 均按现有签名使用。
- `ConnectorSegmentDragState` 与 `moveConnectorSegment` 在本基线没有 UI 调用，因此防手动折线编辑的实际落点是禁用现有 curve 中点控制手柄，而不是引入另一套死代码禁用逻辑。
- 需要的计划 2 兼容：不触碰其 props、图片渲染和文件上传；原文定位必须使用符号而非行号。
