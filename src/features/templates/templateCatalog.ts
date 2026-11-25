import type { BoardShape, Language } from '@/types';

export type TemplateCategory =
  | 'product'
  | 'research'
  | 'engineering'
  | 'education'
  | 'brainstorm'
  | 'lifestyle';

export type BoardTemplate = {
  id: string;
  category: TemplateCategory;
  title: string;
  description: string;
  boardName: string;
  shapes: BoardShape[];
  pairedArticle: {
    title: string;
    markdown: string;
  };
};

function makeFrame(
  id: string,
  title: string,
  x: number,
  y: number,
  width: number,
  height: number,
  order: number,
  fill = 'rgba(248, 250, 252, 0.78)',
  stroke = '#cbd5e1',
): BoardShape {
  return {
    id,
    type: 'frame',
    x,
    y,
    width,
    height,
    title,
    fill,
    stroke,
    opacity: 1,
    order,
  };
}

function makeRect(
  id: string,
  frameId: string,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  palette: 'blue' | 'purple' | 'emerald' | 'amber' | 'slate' = 'blue',
): BoardShape {
  const styles = {
    blue: { fill: '#eff6ff', stroke: '#2563eb', textColor: '#172554' },
    purple: { fill: '#f5f3ff', stroke: '#7c3aed', textColor: '#2e1065' },
    emerald: { fill: '#ecfdf5', stroke: '#059669', textColor: '#064e3b' },
    amber: { fill: '#fff7ed', stroke: '#ea580c', textColor: '#431407' },
    slate: { fill: '#f8fafc', stroke: '#475569', textColor: '#0f172a' },
  }[palette];

  return {
    id,
    type: 'rectangle',
    frameId,
    x,
    y,
    width,
    height,
    fill: styles.fill,
    stroke: styles.stroke,
    strokeWidth: 2,
    opacity: 1,
    text,
    textColor: styles.textColor,
    fontFamily: 'Inter, ui-sans-serif, system-ui',
    fontSize: 16,
    textAlign: 'left',
    verticalAlign: 'middle',
  };
}

function makeDiamond(
  id: string,
  frameId: string,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
): BoardShape {
  return {
    id,
    type: 'diamond',
    frameId,
    x,
    y,
    width,
    height,
    fill: '#fefce8',
    stroke: '#ca8a04',
    strokeWidth: 2,
    opacity: 1,
    text,
    textColor: '#422006',
    fontFamily: 'Inter, ui-sans-serif, system-ui',
    fontSize: 15,
    textAlign: 'center',
    verticalAlign: 'middle',
  };
}

function makeSticky(
  id: string,
  frameId: string,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fill = '#fef08a',
): BoardShape {
  return {
    id,
    type: 'sticky',
    frameId,
    x,
    y,
    width,
    height,
    fill,
    opacity: 1,
    text,
    textColor: '#1e293b',
    fontFamily: 'Inter, ui-sans-serif, system-ui',
    fontSize: 15,
    textAlign: 'left',
    verticalAlign: 'top',
  };
}

function connectNodes(
  id: string,
  shapes: BoardShape[],
  fromId: string,
  toId: string,
  label?: string,
  dashed = false,
): BoardShape {
  const findCenter = (targetId: string) => {
    const found = shapes.find((s) => s.id === targetId);
    if (found && 'x' in found && 'y' in found && 'width' in found && 'height' in found) {
      return { x: found.x + found.width / 2, y: found.y + found.height / 2 };
    }
    return { x: 0, y: 0 };
  };
  const start = findCenter(fromId);
  const end = findCenter(toId);
  return {
    id,
    type: 'connector',
    points: [start.x, start.y, end.x, end.y],
    stroke: dashed ? '#64748b' : '#2563eb',
    strokeWidth: 2.5,
    routing: 'curve',
    lineStyle: dashed ? 'dashed' : 'solid',
    arrowHead: 'end',
    ...(label
      ? {
          label,
          fontSize: 14,
          textColor: '#334155',
          fontFamily: 'Inter, ui-sans-serif, system-ui',
        }
      : {}),
    startBindingId: fromId,
    endBindingId: toId,
  };
}

function buildPrdFlowTemplate(lang: Language): BoardTemplate {
  const zh = lang === 'zh';
  const nodes: BoardShape[] = [
    makeFrame('f-prd-journey', zh ? '1. 核心用户旅程' : '1. Core User Journey', -660, -320, 840, 360, 0),
    makeFrame('f-prd-risks', zh ? '2. 风险与上线指标' : '2. Risks & Launch Metrics', 240, -320, 460, 360, 1),
    makeRect(
      'n-prd-entry',
      'f-prd-journey',
      zh ? '**进入工作台**\n从模板或一句话提示开始' : '**Workspace Entry**\nStart from prompt or template',
      -620,
      -230,
      220,
      100,
      'blue',
    ),
    makeDiamond(
      'n-prd-activate',
      'f-prd-journey',
      zh ? '完成首次连线？' : 'First Diagram Built?',
      -350,
      -240,
      220,
      120,
    ),
    makeRect(
      'n-prd-value',
      'f-prd-journey',
      zh ? '**分屏沉淀长文**\n选区一键同步至右侧文档' : '**Split-View Synthesis**\nSync canvas nodes into PRD doc',
      -80,
      -230,
      220,
      100,
      'emerald',
    ),
    makeRect(
      'n-prd-retain',
      'f-prd-journey',
      zh ? '**团队评审与分享**\n图钉评论 + 历史检查点' : '**Team Review Loop**\nPin comments + checkpoints',
      -80,
      -95,
      220,
      95,
      'purple',
    ),
    makeSticky(
      's-prd-risk-1',
      'f-prd-risks',
      zh ? '风险：冷启动空白页焦虑\n对策：提供 6 套双语模板' : 'Risk: Blank-canvas drop-off\nMitigation: 6 starter templates',
      270,
      -250,
      190,
      130,
      '#fecdd3',
    ),
    makeSticky(
      's-prd-risk-2',
      'f-prd-risks',
      zh ? '风险：画布与文档割裂\n对策：双向选区桥接' : 'Risk: Doc/canvas drift\nMitigation: 2-way block bridge',
      480,
      -250,
      190,
      130,
      '#fef08a',
    ),
    makeSticky(
      's-prd-metric',
      'f-prd-risks',
      zh ? '北极星指标：首周同时保存画板与配对文章的活跃工作区占比 ≥ 40%' : 'North Star: >= 40% of new workspaces save both a board and paired article in Week 1',
      270,
      -100,
      400,
      110,
      '#bbf7d0',
    ),
  ];

  const edges: BoardShape[] = [
    connectNodes('e-prd-1', nodes, 'n-prd-entry', 'n-prd-activate', zh ? '引导' : 'onboard'),
    connectNodes('e-prd-2', nodes, 'n-prd-activate', 'n-prd-value', zh ? '是' : 'Yes'),
    connectNodes('e-prd-3', nodes, 'n-prd-value', 'n-prd-retain', zh ? '发布' : 'share'),
    connectNodes('e-prd-4', nodes, 'n-prd-activate', 's-prd-risk-1', zh ? '流失点' : 'drop-off', true),
  ];

  return {
    id: 'prd-flow',
    category: 'product',
    title: zh ? '产品 PRD 与用户旅程' : 'Product PRD & User Journey',
    description: zh
      ? '包含用户激活流程图、风险对策便签与完整 PRD 提纲长文。'
      : 'End-to-end user journey flow, risk mitigation stickies, and a structured PRD specification.',
    boardName: zh ? '产品需求与用户旅程画板' : 'Product PRD & User Journey',
    shapes: [...nodes, ...edges],
    pairedArticle: {
      title: zh ? '产品需求文档（PRD）：画布与长文协同体验' : 'Product Requirements Document (PRD)',
      markdown: zh
        ? `## 1. 背景与目标\n\n用户在进行早期产品规划时，往往需要在白板发散与结构化文档之间频繁切换。本方案旨在打通画布选区与长文段落的双向流转。\n\n## 2. 核心用户故事\n\n- 作为产品经理，我希望把头脑风暴便签一键转为文档提纲。\n- 作为协作成员，我希望在画布节点旁直接留下图钉评论。\n\n## 3. 验收指标\n\n1. 新用户 3 分钟内完成首个流程图创建。\n2. 分屏模式下画布与文章互转零数据丢失。\n3. 关键风险均配有回滚检查点。`
        : `## 1. Problem & Goal\n\nTeams lose momentum switching between freeform whiteboards and structured specs. This initiative unifies visual journey mapping with live specification drafting.\n\n## 2. Core User Stories\n\n- As a PM, I can convert selected canvas frames directly into structured PRD sections.\n- As a reviewer, I can drop pin comments anchored to specific flow nodes.\n\n## 3. Launch Criteria\n\n1. Time-to-first-diagram under 3 minutes.\n2. Lossless round-trip between canvas stickies and article blocks.\n3. Checkpoints saved before every major scope revision.`,
    },
  };
}

function buildPaperReadingTemplate(lang: Language): BoardTemplate {
  const zh = lang === 'zh';
  const nodes: BoardShape[] = [
    makeFrame('f-paper-question', zh ? '1. 核心问题与假设' : '1. Core Question & Hypothesis', -660, -260, 400, 480, 0),
    makeFrame('f-paper-method', zh ? '2. 方法论与实验设计' : '2. Methodology & Setup', -200, -260, 400, 480, 1),
    makeFrame('f-paper-findings', zh ? '3. 实验结论与启发' : '3. Findings & Takeaways', 260, -260, 400, 480, 2),
    makeRect(
      'n-paper-problem',
      'f-paper-question',
      zh ? '**研究问题**\n长上下文推理中的注意力退化瓶颈' : '**Research Question**\nAttention dilution in long-context reasoning',
      -620,
      -190,
      320,
      110,
      'blue',
    ),
    makeSticky(
      's-paper-gap',
      'f-paper-question',
      zh ? '既有工作局限：固定窗口截断导致跨段落证据丢失' : 'Prior Gap: Sliding windows drop cross-chapter evidence',
      -620,
      -50,
      320,
      110,
      '#fef08a',
    ),
    makeSticky(
      's-paper-hypo',
      'f-paper-question',
      zh ? '核心假设：分层稀疏索引可在同等算力下保留全局锚点' : 'Hypothesis: Hierarchical sparse anchors preserve recall at O(n log n)',
      -620,
      85,
      320,
      105,
      '#bae6fd',
    ),
    makeRect(
      'n-paper-arch',
      'f-paper-method',
      zh ? '**模型架构**\n双阶段检索路由 + 局部精读注意力' : '**Model Architecture**\nTwo-stage landmark router + local dense span',
      -160,
      -190,
      320,
      110,
      'purple',
    ),
    makeRect(
      'n-paper-dataset',
      'f-paper-method',
      zh ? '**基准数据集**\n128k 多文档问答与代码仓库理解基准' : '**Evaluation Suite**\n128k multi-hop QA & repository comprehension',
      -160,
      -50,
      320,
      110,
      'slate',
    ),
    makeSticky(
      's-paper-ablation',
      'f-paper-method',
      zh ? '消融实验：移除全局锚点后准确率下降 14.2%' : 'Ablation: Removing landmark tokens drops F1 by 14.2%',
      -160,
      85,
      320,
      105,
      '#ddd6fe',
    ),
    makeRect(
      'n-paper-result',
      'f-paper-findings',
      zh ? '**关键实验结果**\n吞吐提升 2.4x，长程检索准确率 +9.8%' : '**Key Quantitative Result**\n2.4x throughput gain, +9.8% multi-hop recall',
      300,
      -190,
      320,
      110,
      'emerald',
    ),
    makeSticky(
      's-paper-limit',
      'f-paper-findings',
      zh ? '局限性：极短文本上存在约 6% 路由额外开销' : 'Limitation: ~6% routing overhead on short (<2k) prompts',
      300,
      -50,
      320,
      110,
      '#fecdd3',
    ),
    makeSticky(
      's-paper-reuse',
      'f-paper-findings',
      zh ? '可借鉴点：可用于我们工作区的跨画板语义检索' : 'Application: Adapt landmark indexing for workspace search',
      300,
      85,
      320,
      105,
      '#bbf7d0',
    ),
  ];

  const edges: BoardShape[] = [
    connectNodes('e-paper-1', nodes, 'n-paper-problem', 'n-paper-arch', zh ? '建模' : 'formulate'),
    connectNodes('e-paper-2', nodes, 'n-paper-arch', 'n-paper-dataset', zh ? '验证' : 'evaluate'),
    connectNodes('e-paper-3', nodes, 'n-paper-dataset', 'n-paper-result', zh ? '对比' : 'benchmark'),
  ];

  return {
    id: 'paper-reading',
    category: 'research',
    title: zh ? '学术论文精读图谱' : 'Academic Paper Close-Reading Map',
    description: zh
      ? '按「核心问题 → 方法设计 → 实验结论」三栏拆解论文，附精读笔记模板。'
      : 'Three-frame breakdown of research question, methodology, and findings with a structured reading note.',
    boardName: zh ? '论文精读：问题、方法与结论' : 'Paper Close-Reading Map',
    shapes: [...nodes, ...edges],
    pairedArticle: {
      title: zh ? '论文精读笔记' : 'Paper Reading Note & Critique',
      markdown: zh
        ? `## 论文信息\n\n- **标题**：待填写论文标题\n- **作者 / 年份**：2026\n- **核心贡献一句话总结**：用分层稀疏锚点解决长文本推理的注意力稀释问题。\n\n## 方法拆解\n\n1. 第一阶段通过轻量级路由筛选关键段落。\n2. 第二阶段在候选窗口与全局锚点上执行精确注意力计算。\n\n## 批判性思考与启发\n\n- 哪些假设在真实生产流量下可能失效？\n- 我们可以直接复用的工程技巧有哪些？`
        : `## Citation & Summary\n\n- **Paper**: Title / Venue / Year\n- **One-line Thesis**: Hierarchical landmark routing preserves long-range recall without quadratic memory growth.\n\n## Methodology Breakdown\n\n1. Coarse router selects high-salience spans.\n2. Fine layers attend jointly over local tokens and global landmarks.\n\n## Critical Evaluation & Next Steps\n\n- Where do the authors' assumptions break down?\n- Which design ideas transfer directly to our own architecture?`,
    },
  };
}

function buildArchReviewTemplate(lang: Language): BoardTemplate {
  const zh = lang === 'zh';
  const nodes: BoardShape[] = [
    makeFrame('f-arch-client', zh ? '客户端层 Client' : 'Client Tier', -740, -240, 320, 440, 0),
    makeFrame('f-arch-gateway', zh ? '网关与鉴权层 Gateway' : 'Edge & Auth Gateway', -360, -240, 320, 440, 1),
    makeFrame('f-arch-service', zh ? '领域服务层 Services' : 'Core Domain Services', 20, -240, 340, 440, 2),
    makeFrame('f-arch-db', zh ? '存储与对象层 Data' : 'Persistence & Storage', 420, -240, 320, 440, 3),
    makeRect(
      'n-arch-web',
      'f-arch-client',
      zh ? '**Web 画布与编辑器**\nKonva + TipTap 分屏应用' : '**Web Studio SPA**\nKonva Canvas + TipTap Editor',
      -700,
      -170,
      240,
      110,
      'blue',
    ),
    makeRect(
      'n-arch-mcp',
      'f-arch-client',
      zh ? '**外部 AI 客户端**\nClaude / Cursor MCP 工具调用' : '**External MCP Agents**\nClaude / Cursor Streamable HTTP',
      -700,
      -20,
      240,
      110,
      'purple',
    ),
    makeRect(
      'n-arch-edge',
      'f-arch-gateway',
      zh ? '**统一鉴权中间件**\nClerk JWT + cbx_ API 令牌' : '**Unified Auth Middleware**\nClerk JWT + cbx_ Bearer Token',
      -320,
      -170,
      240,
      110,
      'amber',
    ),
    makeRect(
      'n-arch-ratelimit',
      'f-arch-gateway',
      zh ? '**限流与安全防线**\n滑动窗口限流 + 负载校验' : '**Rate Limiter & Guard**\nSliding window + payload limits',
      -320,
      -20,
      240,
      110,
      'slate',
    ),
    makeRect(
      'n-arch-api',
      'f-arch-service',
      zh ? '**Hono 核心 API**\n画板乐观锁保存与版本快照' : '**Hono Core API**\nOptimistic revision & checkpoints',
      60,
      -170,
      260,
      110,
      'slate',
    ),
    makeRect(
      'n-arch-worker',
      'f-arch-service',
      zh ? '**AI 生成与聚类引擎**\n流程图 / 思维导图 / 便签聚类' : '**AI Generation Engine**\nFlowchart, Mindmap & Clustering',
      60,
      -20,
      260,
      110,
      'purple',
    ),
    makeSticky(
      's-arch-sla',
      'f-arch-service',
      zh ? 'SLO：保存接口 P99 < 180ms' : 'SLO: Board save P99 < 180ms',
      60,
      110,
      260,
      70,
      '#fef08a',
    ),
    makeRect(
      'n-arch-pg',
      'f-arch-db',
      zh ? '**PostgreSQL (Drizzle)**\n工作区隔离、评论与版本表' : '**PostgreSQL (Drizzle)**\nScoped boards, versions, comments',
      460,
      -170,
      240,
      110,
      'emerald',
    ),
    makeRect(
      'n-arch-s3',
      'f-arch-db',
      zh ? '**S3 兼容对象存储**\n画板高清图片与多端资源' : '**S3 Object Storage**\nBoard media & uploaded assets',
      460,
      -20,
      240,
      110,
      'emerald',
    ),
  ];

  const edges: BoardShape[] = [
    connectNodes('e-arch-1', nodes, 'n-arch-web', 'n-arch-edge', 'HTTPS'),
    connectNodes('e-arch-2', nodes, 'n-arch-mcp', 'n-arch-edge', 'Bearer cbx_'),
    connectNodes('e-arch-3', nodes, 'n-arch-edge', 'n-arch-ratelimit', zh ? '校验' : 'verify'),
    connectNodes('e-arch-4', nodes, 'n-arch-ratelimit', 'n-arch-api', 'RPC / REST'),
    connectNodes('e-arch-5', nodes, 'n-arch-api', 'n-arch-pg', 'SQL'),
    connectNodes('e-arch-6', nodes, 'n-arch-api', 'n-arch-s3', 'Presigned PUT', true),
    connectNodes('e-arch-7', nodes, 'n-arch-worker', 'n-arch-pg', zh ? '写入结果' : 'persist'),
  ];

  return {
    id: 'arch-review',
    category: 'engineering',
    title: zh ? '系统架构与调用评审' : 'System Architecture & Sequence Review',
    description: zh
      ? '四层系统边界画框（Client / Gateway / Service / DB）与架构决策记录（ADR）。'
      : 'Four-tier architecture frames (Client, Gateway, Service, Data) paired with an Engineering ADR.',
    boardName: zh ? '系统分层架构评审图' : 'System Architecture Review',
    shapes: [...nodes, ...edges],
    pairedArticle: {
      title: zh ? '架构决策记录（ADR-001）：多工作区同步与外部智能体接入' : 'ADR-001: Scoped Sync & MCP Gateway Architecture',
      markdown: zh
        ? `## 背景（Context）\n\n系统需要同时服务浏览器端交互式画布与外部桌面 AI 客户端（MCP），并严格保证组织工作区数据隔离。\n\n## 核心决策（Decision）\n\n- 采用乐观并发版本号（Revision）防止多端覆盖冲突，并在关键节点自动记录历史检查点。\n- 使用 SHA-256 哈希存储 \`cbx_\` 前缀个人访问令牌，明文仅在创建时展示一次。\n\n## 后果与权衡（Consequences）\n\n- **收益**：无状态水平扩展简单，审计链路清晰。\n- **风险**：需要为高频写接口配置细粒度限流。`
        : `## Context\n\nThe platform serves both interactive browser sessions and headless AI agents over Streamable HTTP MCP while enforcing strict workspace isolation.\n\n## Decision\n\n- Enforce optimistic concurrency revisions on board saves with restorable version checkpoints.\n- Authenticate external MCP clients via SHA-256 hashed \`cbx_\` tokens scoped to a single workspace.\n\n## Consequences\n\n- **Pros**: Stateless horizontal scaling, zero plaintext secret persistence.\n- **Tradeoffs**: Requires explicit conflict resolution UI when concurrent tabs diverge.`,
    },
  };
}

function buildCornellNotesTemplate(lang: Language): BoardTemplate {
  const zh = lang === 'zh';
  const nodes: BoardShape[] = [
    makeFrame('f-cornell-cue', zh ? '线索与提问栏 Cue' : 'Cue & Questions', -560, -320, 340, 440, 0),
    makeFrame('f-cornell-map', zh ? '核心视觉笔记 Visual Map' : 'Visual Concept Map', -170, -320, 730, 440, 1),
    makeFrame('f-cornell-summary', zh ? '总结与复习行动 Summary' : 'Summary & Spaced Recall', -560, 170, 1120, 200, 2),
    makeSticky(
      's-cornell-q1',
      'f-cornell-cue',
      zh ? 'Q1：为什么主动回忆比重复阅读有效？' : 'Q1: Why does active recall beat passive re-reading?',
      -525,
      -250,
      270,
      105,
      '#fef08a',
    ),
    makeSticky(
      's-cornell-q2',
      'f-cornell-cue',
      zh ? 'Q2：如何结合空间排版加深记忆编码？' : 'Q2: How does spatial Dual Coding strengthen memory?',
      -525,
      -125,
      270,
      105,
      '#bae6fd',
    ),
    makeSticky(
      's-cornell-q3',
      'f-cornell-cue',
      zh ? 'Q3：下次复习检查点设在什么时候？' : 'Q3: When is the next spaced-repetition checkpoint?',
      -525,
      0,
      270,
      95,
      '#ddd6fe',
    ),
    makeRect(
      'n-cornell-core',
      'f-cornell-map',
      zh ? '**双重编码理论**\n视觉拓扑 + 语言叙述协同构建心理模型' : '**Dual-Coding Synthesis**\nPair spatial topology with concise prose',
      -120,
      -170,
      240,
      110,
      'blue',
    ),
    makeRect(
      'n-cornell-branch1',
      'f-cornell-map',
      zh ? '**检索练习**\n遮住右侧画框，仅看左侧问题自我复述' : '**Retrieval Practice**\nCover the right frame and answer from cues',
      220,
      -245,
      290,
      110,
      'emerald',
    ),
    makeRect(
      'n-cornell-branch2',
      'f-cornell-map',
      zh ? '**间隔重构**\n在第 1、3、7 天压缩重构导图连接' : '**Spaced Refactoring**\nPrune and tighten links on Day 1, 3, and 7',
      220,
      -95,
      290,
      110,
      'purple',
    ),
    makeRect(
      'n-cornell-takeaway',
      'f-cornell-summary',
      zh ? '**一句话总结**\n真正掌握一个概念的标志，是能用三句话加一张无冗余的关系图把它讲清楚。' : '**Core Takeaway**\nMastery means explaining the topic in three crisp sentences and one clean diagram.',
      -520,
      235,
      660,
      105,
      'slate',
    ),
    makeSticky(
      's-cornell-review',
      'f-cornell-summary',
      zh ? '行动：周五用演示模式自测 3 个画框' : 'Action: Run Frame Presentation self-quiz on Friday',
      180,
      235,
      340,
      105,
      '#bbf7d0',
    ),
  ];

  const edges: BoardShape[] = [
    connectNodes('e-cornell-1', nodes, 'n-cornell-core', 'n-cornell-branch1', zh ? '提取' : 'retrieve'),
    connectNodes('e-cornell-2', nodes, 'n-cornell-core', 'n-cornell-branch2', zh ? '巩固' : 'consolidate'),
    connectNodes('e-cornell-3', nodes, 'n-cornell-core', 'n-cornell-takeaway', zh ? '凝练' : 'distill', true),
  ];

  return {
    id: 'cornell-notes',
    category: 'education',
    title: zh ? '可视化康奈尔笔记' : 'Visual Cornell Notes',
    description: zh
      ? '经典左栏提问线索、右栏视觉概念图、底栏总结提炼，配复习指南长文。'
      : 'Classic Cue column, Visual Concept Map, and Summary bar paired with an active-recall study guide.',
    boardName: zh ? '康奈尔视觉学习笔记' : 'Visual Cornell Study Board',
    shapes: [...nodes, ...edges],
    pairedArticle: {
      title: zh ? '康奈尔深度学习复习指南' : 'Cornell Study Guide & Recall Checklist',
      markdown: zh
        ? `## 核心概念梳理\n\n把课堂或书籍中的核心机制用自己的话重新组织，避免机械摘抄。\n\n## 自测问题清单\n\n- [ ] 不看笔记能否画出核心节点之间的因果链？\n- [ ] 能否举出一个反例说明该理论的适用边界？\n\n## 复习记录\n\n- 第一次回顾：完成视觉卡片归纳\n- 第二次回顾：精简冗余节点并补充案例`
        : `## Key Concepts in Plain Language\n\nRewrite the core mechanism in your own words rather than copying textbook definitions verbatim.\n\n## Active Recall Prompts\n\n- [ ] Can I sketch the causal graph from memory using only the Cue column?\n- [ ] What is one concrete counter-example where this rule fails?\n\n## Review Log\n\n- Pass 1: Initial concept capture\n- Pass 2: Pruned links & verified summary`,
    },
  };
}

function buildAffinityBrainstormTemplate(lang: Language): BoardTemplate {
  const zh = lang === 'zh';
  const nodes: BoardShape[] = [
    makeFrame('f-aff-pains', zh ? '1. 用户痛点原声' : '1. User Pain Signals', -600, -360, 560, 320, 0),
    makeFrame('f-aff-ideas', zh ? '2. 创意机会点' : '2. Opportunity Ideas', 40, -360, 560, 320, 1),
    makeFrame('f-aff-bets', zh ? '3. 高杠杆实验' : '3. High-Leverage Bets', -600, 40, 560, 320, 2),
    makeFrame('f-aff-actions', zh ? '4. 本周落地行动' : '4. Next-Week Action Plan', 40, 40, 560, 320, 3),
    makeSticky(
      's-aff-p1',
      'f-aff-pains',
      zh ? '会议结束后白板便签有 40 张，没人愿意手动整理成周报' : '40+ raw stickies after workshops — nobody wants to transcribe them manually',
      -565,
      -290,
      230,
      190,
      '#fecdd3',
    ),
    makeSticky(
      's-aff-p2',
      'f-aff-pains',
      zh ? '技术方案讨论画在 Mermaid 里，非研发同学改不动' : 'Mermaid diagrams in docs are hard for non-engineers to tweak visually',
      -305,
      -290,
      230,
      190,
      '#fed7aa',
    ),
    makeSticky(
      's-aff-i1',
      'f-aff-ideas',
      zh ? '选中零散便签后，支持 AI 按语义主题自动分组加框' : 'One-click AI affinity clustering that wraps stickies into named frames',
      75,
      -290,
      230,
      190,
      '#fef08a',
    ),
    makeSticky(
      's-aff-i2',
      'f-aff-ideas',
      zh ? '粘贴 Mermaid 代码直接在画布生成可拖拽图形' : 'Paste Mermaid code onto canvas to spawn editable shapes & subgraphs',
      335,
      -290,
      230,
      190,
      '#bae6fd',
    ),
    makeSticky(
      's-aff-b1',
      'f-aff-bets',
      zh ? '优先验证：便签聚类 → AI 合成简报的完整闭环' : 'Bet 1: Validate Sticky Cluster -> AI Brief synthesis loop with 5 teams',
      -565,
      110,
      230,
      190,
      '#ddd6fe',
    ),
    makeSticky(
      's-aff-b2',
      'f-aff-bets',
      zh ? '优先验证：复制画框为 Mermaid 贴回工程规范' : 'Bet 2: Round-trip canvas flows back to Markdown PRs as Mermaid',
      -305,
      110,
      230,
      190,
      '#bbf7d0',
    ),
    makeRect(
      'n-aff-a1',
      'f-aff-actions',
      zh ? '**设计负责人**\n周三前完成选区浮动工具条交互走查' : '**Design Owner**\nFinalize floating selection AI bar by Wednesday',
      75,
      110,
      230,
      190,
      'blue',
    ),
    makeRect(
      'n-aff-a2',
      'f-aff-actions',
      zh ? '**研发负责人**\n周五前上线聚类接口与自动化单测' : '**Engineering Owner**\nShip clustering endpoint & test suite by Friday',
      335,
      110,
      230,
      190,
      'emerald',
    ),
  ];

  const edges: BoardShape[] = [
    connectNodes('e-aff-1', nodes, 's-aff-p1', 's-aff-i1', zh ? '启发' : 'sparks'),
    connectNodes('e-aff-2', nodes, 's-aff-p2', 's-aff-i2', zh ? '启发' : 'sparks'),
    connectNodes('e-aff-3', nodes, 's-aff-i1', 's-aff-b1', zh ? '收敛' : 'prioritize'),
    connectNodes('e-aff-4', nodes, 's-aff-b1', 'n-aff-a1', zh ? '拆解' : 'assign'),
  ];

  return {
    id: 'affinity-brainstorm',
    category: 'brainstorm',
    title: zh ? '亲和图头脑风暴与行动计划' : 'Affinity Brainstorming & Action Plan',
    description: zh
      ? '四大主题象限（痛点、创意、实验、行动）便签聚类与团队执行简报。'
      : 'Four-quadrant sticky clusters (Pains, Ideas, Bets, Actions) paired with a concrete execution brief.',
    boardName: zh ? '亲和图脑暴与执行看板' : 'Affinity Brainstorm & Action Board',
    shapes: [...nodes, ...edges],
    pairedArticle: {
      title: zh ? '头脑风暴收敛简报与行动项' : 'Brainstorm Synthesis & Action Brief',
      markdown: zh
        ? `## 会议共识摘要\n\n本次工作坊围绕「缩短从灵感到结构化文档的路径」收集原声，并按亲和度收敛为两条高优实验。\n\n## 核心优先级排序\n\n1. **AI 选区聚类与长文合成**：解决会后整理耗时问题。\n2. **Mermaid 双向互转**：打通研发与产品的图表协作。\n\n## 下周行动表\n\n- 明确负责人与截止日期，周五演示验收。`
        : `## Workshop Synthesis\n\nWe grouped raw user feedback into four affinity quadrants to eliminate post-meeting transcription toil.\n\n## Prioritized Bets\n\n1. **AI Sticky Clustering & Article Draft**: Turn messy boards into readable briefs in one click.\n2. **Mermaid Round-Trip**: Let engineers and PMs collaborate on the exact same diagram.\n\n## Action Owners\n\n- Design & Engineering leads review milestones during Friday demo.`,
    },
  };
}

function buildTravelItineraryTemplate(lang: Language): BoardTemplate {
  const zh = lang === 'zh';
  const nodes: BoardShape[] = [
    makeFrame('f-trv-day1', zh ? 'Day 1 · 老城漫步与人文地标' : 'Day 1 · Old Town & Heritage Walk', -690, -280, 420, 520, 0),
    makeFrame('f-trv-day2', zh ? 'Day 2 · 山林庭院与在地风味' : 'Day 2 · Gardens, Markets & Dining', -210, -280, 420, 520, 1),
    makeFrame('f-trv-day3', zh ? 'Day 3 · 海岸街区与返程清单' : 'Day 3 · Waterfront & Packing List', 270, -280, 420, 520, 2),
    makeRect(
      'n-trv-d1-am',
      'f-trv-day1',
      zh ? '**09:00 晨间路线**\n历史街区早市咖啡 → 古建筑群导览' : '**09:00 Morning Route**\nMorning espresso -> Heritage temple walk',
      -650,
      -210,
      340,
      110,
      'blue',
    ),
    makeRect(
      'n-trv-d1-pm',
      'f-trv-day1',
      zh ? '**14:30 午后与夜景**\n美术馆特展 → 河畔小酒馆晚餐' : '**14:30 Afternoon & Dusk**\nDesign museum -> Riverside bistro dinner',
      -650,
      -70,
      340,
      110,
      'purple',
    ),
    makeSticky(
      's-trv-d1-tip',
      'f-trv-day1',
      zh ? '交通贴士：购买三日地铁通票，提前预约美术馆时段' : 'Transit Tip: Grab a 72h metro pass & reserve museum slot online',
      -650,
      70,
      340,
      130,
      '#fef08a',
    ),
    makeRect(
      'n-trv-d2-am',
      'f-trv-day2',
      zh ? '**09:30 山麓步道**\n竹林石阶徒步 → 茶屋歇脚品茗' : '**09:30 Hillside Trail**\nBamboo ridge walk -> Matcha teahouse break',
      -170,
      -210,
      340,
      110,
      'emerald',
    ),
    makeRect(
      'n-trv-d2-pm',
      'f-trv-day2',
      zh ? '**13:30 市集寻味**\n传统生鲜市场 → 手作工坊体验' : '**13:30 Local Market**\nStreet-food tasting -> Craft pottery studio',
      -170,
      -70,
      340,
      110,
      'amber',
    ),
    makeSticky(
      's-trv-d2-tip',
      'f-trv-day2',
      zh ? '预算参考：餐饮人均 ¥180，备少量现金用于老店' : 'Budget Note: ~$45/person for market tastings; carry small cash',
      -170,
      70,
      340,
      130,
      '#bae6fd',
    ),
    makeRect(
      'n-trv-d3-am',
      'f-trv-day3',
      zh ? '**10:00 海风慢行**\n独立书店选书 → 海景露台早午餐' : '**10:00 Coastal Stroll**\nIndie bookshop -> Harbor terrace brunch',
      310,
      -210,
      340,
      110,
      'blue',
    ),
    makeRect(
      'n-trv-d3-pm',
      'f-trv-day3',
      zh ? '**15:00 伴手礼与返程**\n车站寄存取行李 → 机场快线直达' : '**15:00 Souvenirs & Express**\nCollect station locker -> Airport express train',
      310,
      -70,
      340,
      110,
      'slate',
    ),
    makeSticky(
      's-trv-d3-pack',
      'f-trv-day3',
      zh ? '必带清单：充电宝、折叠晴雨伞、舒适步行鞋、证件备份' : 'Packing Check: Power bank, compact umbrella, walking shoes, ID copy',
      310,
      70,
      340,
      130,
      '#bbf7d0',
    ),
  ];

  const edges: BoardShape[] = [
    connectNodes('e-trv-1', nodes, 'n-trv-d1-am', 'n-trv-d1-pm', zh ? '步行 15m' : '15m walk'),
    connectNodes('e-trv-2', nodes, 'n-trv-d1-pm', 'n-trv-d2-am', zh ? '次日地铁' : 'Day 2 metro'),
    connectNodes('e-trv-3', nodes, 'n-trv-d2-am', 'n-trv-d2-pm', zh ? '巴士 20m' : '20m bus'),
    connectNodes('e-trv-4', nodes, 'n-trv-d2-pm', 'n-trv-d3-am', zh ? '次日轻轨' : 'Day 3 rail'),
    connectNodes('e-trv-5', nodes, 'n-trv-d3-am', 'n-trv-d3-pm', zh ? '快线返程' : 'express'),
  ];

  return {
    id: 'travel-itinerary',
    category: 'lifestyle',
    title: zh ? '三日视觉旅行路线与行前看板' : '3-Day Visual Route & Packing Board',
    description: zh
      ? '按 Day 1 / Day 2 / Day 3 串联交通动线、美食预算与随行打包清单。'
      : 'Day-by-day visual transit route, food stops, budget notes, and a printable travel guide.',
    boardName: zh ? '三日城市漫游行程画板' : '3-Day City Walk & Packing Board',
    shapes: [...nodes, ...edges],
    pairedArticle: {
      title: zh ? '三日旅行手册与行前清单' : '3-Day Travel Handbook & Packing Checklist',
      markdown: zh
        ? `## 行程总览\n\n每日只安排 2 个核心片区，留足步行探索与咖啡馆休息弹性时间。\n\n## 预订与交通核对\n\n- 往返车票 / 航班值机时间确认\n- 酒店入住凭证与车站行李寄存位置\n\n## 随行装备清单\n\n- [ ] 证件、交通卡与少量零钱\n- [ ] 移动电源与多孔快充头\n- [ ] 防晒与晴雨两用折叠伞`
        : `## Trip Philosophy\n\nAnchor each day around two walkable neighborhoods with generous buffer time for cafés and detours.\n\n## Bookings & Transit\n\n- Confirm rail/flight check-in windows\n- Pin hotel address and station coin-locker exits\n\n## Packing Essentials\n\n- [ ] Passport / ID, transit card, and small bills\n- [ ] USB-C power bank and travel adapter\n- [ ] Broken-in walking shoes and packable rain shell`,
    },
  };
}

/**
 * Returns the 6 curated starter templates localized for `language` (`en` or `zh`).
 */
export function getBoardTemplates(language: Language): BoardTemplate[] {
  return [
    buildPrdFlowTemplate(language),
    buildPaperReadingTemplate(language),
    buildArchReviewTemplate(language),
    buildCornellNotesTemplate(language),
    buildAffinityBrainstormTemplate(language),
    buildTravelItineraryTemplate(language),
  ];
}
