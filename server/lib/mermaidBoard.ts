import { randomUUID } from 'node:crypto';
import type {
  GeneratedDiagramContent,
  GeneratedDiagramEdge,
  GeneratedDiagramNode,
  GeneratedMindmapNode,
} from './diagram';
import { normalizeArticleId } from './validation';

export type BoardShapesSummary = {
  totalShapes: number;
  countsByType: Record<string, number>;
  nodes: Array<{
    id: string;
    type: string;
    label: string;
    frameId?: string;
  }>;
  connectors: Array<{
    id: string;
    from?: string;
    to?: string;
    label?: string;
  }>;
};

const BOUNDED_SHAPE_TYPES = new Set([
  'rectangle',
  'ellipse',
  'diamond',
  'sticky',
  'frame',
  'text',
  'article',
  'bookmark',
  'boardRef',
  'pdfPage',
  'image',
  'video',
]);

function escapeMermaidLabel(raw: string): string {
  const cleaned = raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[\r\n]+/g, ' / ')
    .replace(/"/g, "'")
    .replace(/[[\]{}|<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || 'Untitled';
}

function readShapeLabel(shape: Record<string, unknown>): string {
  const candidates = [shape.title, shape.text, shape.name, shape.label, shape.url, shape.fileName];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return typeof shape.type === 'string' ? shape.type : 'shape';
}

function renderMermaidShapeNode(mermaidId: string, type: string, rawLabel: string): string {
  const label = escapeMermaidLabel(rawLabel);
  if (type === 'ellipse') return `${mermaidId}(["${label}"])`;
  if (type === 'diamond') return `${mermaidId}{"${label}"}`;
  return `${mermaidId}["${label}"]`;
}

export function serializeBoardToMermaid(snapshot: unknown): {
  summary: BoardShapesSummary;
  mermaid: string;
} {
  const rawShapes =
    snapshot && typeof snapshot === 'object' && Array.isArray((snapshot as { shapes?: unknown }).shapes)
      ? ((snapshot as { shapes: unknown[] }).shapes)
      : [];

  const countsByType: Record<string, number> = {};
  const frames = new Map<string, { id: string; mermaidId: string; title: string; childIds: string[] }>();
  const nodes: BoardShapesSummary['nodes'] = [];
  const connectors: BoardShapesSummary['connectors'] = [];
  const shapeToMermaidId = new Map<string, string>();
  const nodeRenderedLine = new Map<string, string>();

  let nodeCounter = 0;

  for (const raw of rawShapes) {
    if (!raw || typeof raw !== 'object') continue;
    const shape = raw as Record<string, unknown>;
    const type = typeof shape.type === 'string' ? shape.type : 'unknown';
    const id = typeof shape.id === 'string' && shape.id.trim() ? shape.id.trim() : `shape-${nodeCounter}`;
    countsByType[type] = (countsByType[type] ?? 0) + 1;

    if (type === 'frame') {
      const mermaidId = `f_${nodeCounter++}`;
      const title = readShapeLabel(shape);
      frames.set(id, { id, mermaidId, title, childIds: [] });
      shapeToMermaidId.set(id, mermaidId);
      nodes.push({ id, type, label: title });
      continue;
    }

    if (type === 'connector') {
      connectors.push({
        id,
        ...(typeof shape.startBindingId === 'string' && shape.startBindingId
          ? { from: shape.startBindingId }
          : {}),
        ...(typeof shape.endBindingId === 'string' && shape.endBindingId
          ? { to: shape.endBindingId }
          : {}),
        ...(typeof shape.label === 'string' && shape.label.trim()
          ? { label: shape.label.trim() }
          : {}),
      });
      continue;
    }

    if (BOUNDED_SHAPE_TYPES.has(type)) {
      const mermaidId = `n_${nodeCounter++}`;
      const label = readShapeLabel(shape);
      const frameId = typeof shape.frameId === 'string' && shape.frameId ? shape.frameId : undefined;
      shapeToMermaidId.set(id, mermaidId);
      nodeRenderedLine.set(id, renderMermaidShapeNode(mermaidId, type, label));
      nodes.push({ id, type, label, ...(frameId ? { frameId } : {}) });
    }
  }

  // Group child nodes into frames when frame exists
  const framedNodeIds = new Set<string>();
  for (const node of nodes) {
    if (node.type === 'frame') continue;
    if (node.frameId && frames.has(node.frameId)) {
      frames.get(node.frameId)!.childIds.push(node.id);
      framedNodeIds.add(node.id);
    }
  }

  const lines: string[] = ['flowchart TD'];

  if (nodes.length === 0 && connectors.length === 0) {
    lines.push('  %% Empty board');
    return {
      summary: { totalShapes: rawShapes.length, countsByType, nodes, connectors },
      mermaid: lines.join('\n'),
    };
  }

  for (const frame of frames.values()) {
    lines.push(`  subgraph ${frame.mermaidId}["${escapeMermaidLabel(frame.title)}"]`);
    for (const childId of frame.childIds) {
      const line = nodeRenderedLine.get(childId);
      if (line) lines.push(`    ${line}`);
    }
    lines.push('  end');
  }

  for (const node of nodes) {
    if (node.type === 'frame' || framedNodeIds.has(node.id)) continue;
    const line = nodeRenderedLine.get(node.id);
    if (line) lines.push(`  ${line}`);
  }

  for (const conn of connectors) {
    if (!conn.from || !conn.to) continue;
    const fromId = shapeToMermaidId.get(conn.from);
    const toId = shapeToMermaidId.get(conn.to);
    if (!fromId || !toId) continue;
    if (conn.label) {
      lines.push(`  ${fromId} -->|"${escapeMermaidLabel(conn.label)}"| ${toId}`);
    } else {
      lines.push(`  ${fromId} --> ${toId}`);
    }
  }

  return {
    summary: {
      totalShapes: rawShapes.length,
      countsByType,
      nodes,
      connectors,
    },
    mermaid: lines.join('\n'),
  };
}

const KIND_STYLES: Record<string, { fill: string; stroke: string; text: string }> = {
  client: { fill: '#eff6ff', stroke: '#2563eb', text: '#172554' },
  gateway: { fill: '#fff7ed', stroke: '#ea580c', text: '#431407' },
  service: { fill: '#f8fafc', stroke: '#475569', text: '#0f172a' },
  database: { fill: '#ecfdf5', stroke: '#059669', text: '#064e3b' },
  cache: { fill: '#fefce8', stroke: '#ca8a04', text: '#422006' },
  queue: { fill: '#f0fdfa', stroke: '#0f766e', text: '#042f2e' },
  external: { fill: '#f5f3ff', stroke: '#7c3aed', text: '#2e1065' },
  risk: { fill: '#fff1f2', stroke: '#e11d48', text: '#4c0519' },
};

const MINDMAP_BRANCH_STYLES = [
  { fill: '#eff6ff', stroke: '#2563eb', text: '#172554' },
  { fill: '#ecfdf5', stroke: '#059669', text: '#064e3b' },
  { fill: '#fff7ed', stroke: '#ea580c', text: '#431407' },
  { fill: '#f5f3ff', stroke: '#7c3aed', text: '#2e1065' },
  { fill: '#fefce8', stroke: '#ca8a04', text: '#422006' },
  { fill: '#fff1f2', stroke: '#e11d48', text: '#4c0519' },
];

function getKindStyle(kind?: string) {
  const key = kind?.toLowerCase().trim() || 'service';
  return KIND_STYLES[key] || KIND_STYLES.service;
}

function groupFlowNodesByLevel(nodes: GeneratedDiagramNode[], edges: GeneratedDiagramEdge[]) {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const levels = new Map(nodes.map((n) => [n.id, 0]));
  const incoming = new Map(nodes.map((n) => [n.id, 0]));
  const outgoing = new Map(nodes.map((n) => [n.id, [] as string[]]));

  for (const edge of edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    outgoing.get(edge.from)?.push(edge.to);
  }

  const queue = nodes.filter((n) => (incoming.get(n.id) ?? 0) === 0).map((n) => n.id);
  const visited = new Set<string>();

  while (queue.length > 0) {
    const id = queue.shift()!;
    visited.add(id);
    const nextLevel = (levels.get(id) ?? 0) + 1;
    for (const to of outgoing.get(id) ?? []) {
      levels.set(to, Math.max(levels.get(to) ?? 0, nextLevel));
      incoming.set(to, Math.max(0, (incoming.get(to) ?? 0) - 1));
      if ((incoming.get(to) ?? 0) === 0) queue.push(to);
    }
  }

  if (visited.size < nodes.length) {
    nodes.forEach((n, idx) => {
      if (!visited.has(n.id)) levels.set(n.id, Math.floor(idx / 3));
    });
  }

  const grouped = new Map<number, GeneratedDiagramNode[]>();
  for (const node of nodes) {
    const lvl = Math.min(5, levels.get(node.id) ?? 0);
    grouped.set(lvl, [...(grouped.get(lvl) ?? []), node]);
  }

  return Array.from(grouped.entries())
    .sort(([a], [b]) => a - b)
    .map(([, list]) => list);
}

function buildMindmapBoardShapes(root: GeneratedMindmapNode, boardName: string): Record<string, unknown>[] {
  const shapes: Record<string, unknown>[] = [];
  const ROOT_W = 280;
  const ROOT_H = 110;
  const NODE_W = 240;
  const NODE_H = 92;
  const LEVEL_GAP_X = 340;
  const LEAF_GAP_Y = 120;

  const rootShapeId = `mindmap-node-${root.id}`;

  const countLeaves = (node: GeneratedMindmapNode): number => {
    if (!node.children || node.children.length === 0) return 1;
    return node.children.reduce((acc, child) => acc + countLeaves(child), 0);
  };

  const totalLeaves = countLeaves(root);
  const totalHeight = Math.max(ROOT_H, totalLeaves * LEAF_GAP_Y);
  let currentLeafCursor = -totalHeight / 2;

  shapes.push({
    id: `generated-title-${Date.now()}`,
    type: 'text',
    x: -ROOT_W / 2,
    y: -totalHeight / 2 - 96,
    text: boardName,
    fill: '#0f172a',
    textColor: '#0f172a',
    fontFamily: 'Inter, ui-sans-serif, system-ui',
    fontSize: 36,
  });

  shapes.push({
    id: rootShapeId,
    type: 'rectangle',
    x: -ROOT_W / 2,
    y: -ROOT_H / 2,
    width: ROOT_W,
    height: ROOT_H,
    fill: '#0f172a',
    stroke: '#0f172a',
    strokeWidth: 2,
    opacity: 1,
    text: `**${root.title}**${root.description ? `\n${root.description}` : ''}`,
    textColor: '#f8fafc',
    fontFamily: 'Inter, ui-sans-serif, system-ui',
    fontSize: 20,
    textAlign: 'center',
    verticalAlign: 'middle',
  });

  let edgeIdx = 0;

  const placeChildren = (
    parent: GeneratedMindmapNode,
    parentShapeId: string,
    parentCenterX: number,
    parentCenterY: number,
    depth: number,
    branchStyleIdx: number,
  ) => {
    const children = parent.children ?? [];
    children.forEach((child, idx) => {
      const styleIdx = depth === 1 ? idx % MINDMAP_BRANCH_STYLES.length : branchStyleIdx;
      const style = MINDMAP_BRANCH_STYLES[styleIdx];
      const subtreeLeaves = countLeaves(child);
      const subtreeSpan = subtreeLeaves * LEAF_GAP_Y;
      const centerY = currentLeafCursor + subtreeSpan / 2;
      const savedCursor = currentLeafCursor;

      const x = -ROOT_W / 2 + depth * LEVEL_GAP_X;
      const y = centerY - NODE_H / 2;
      const childCenterX = x + NODE_W / 2;
      const childShapeId = `mindmap-node-${child.id}`;

      shapes.push({
        id: childShapeId,
        type: 'rectangle',
        x,
        y,
        width: NODE_W,
        height: NODE_H,
        fill: style.fill,
        stroke: style.stroke,
        strokeWidth: 2,
        opacity: 1,
        text: `**${child.title}**${child.description ? `\n${child.description}` : ''}`,
        textColor: style.text,
        fontFamily: 'Inter, ui-sans-serif, system-ui',
        fontSize: 17,
        textAlign: 'left',
        verticalAlign: 'middle',
      });

      shapes.push({
        id: `mindmap-edge-${edgeIdx++}`,
        type: 'connector',
        points: [parentCenterX, parentCenterY, childCenterX, centerY],
        stroke: style.stroke,
        strokeWidth: 2.5,
        routing: 'curve',
        lineStyle: 'solid',
        startBindingId: parentShapeId,
        endBindingId: childShapeId,
      });

      if (child.children && child.children.length > 0) {
        currentLeafCursor = savedCursor;
        placeChildren(child, childShapeId, childCenterX, centerY, depth + 1, styleIdx);
      } else {
        currentLeafCursor = savedCursor + subtreeSpan;
      }
    });
  };

  placeChildren(root, rootShapeId, 0, 0, 1, 0);
  return shapes;
}

export function buildDiagramShapesForBoard(diagram: GeneratedDiagramContent): Record<string, unknown>[] {
  if (diagram.type === 'mindmap' && diagram.root) {
    return buildMindmapBoardShapes(diagram.root, diagram.name);
  }

  if (diagram.type === 'sequence' && diagram.participants?.length && diagram.messages?.length) {
    const PARTICIPANT_W = 220;
    const PARTICIPANT_H = 74;
    const PARTICIPANT_GAP = 110;
    const MESSAGE_GAP_Y = 74;
    const participants = diagram.participants.slice(0, 8);
    const messages = diagram.messages.slice(0, 24);
    const totalW = participants.length * PARTICIPANT_W + (participants.length - 1) * PARTICIPANT_GAP;
    const startX = -totalW / 2;
    const headerY = -260;
    const lifelineTopY = headerY + PARTICIPANT_H + 26;
    const messageStartY = lifelineTopY + 56;
    const lifelineBottomY = messageStartY + Math.max(1, messages.length - 1) * MESSAGE_GAP_Y + 100;
    const centers = new Map<string, number>();

    const shapes: Record<string, unknown>[] = [
      {
        id: `generated-title-${Date.now()}`,
        type: 'text',
        x: startX,
        y: headerY - 112,
        text: diagram.name,
        fill: '#0f172a',
        textColor: '#0f172a',
        fontFamily: 'Inter, ui-sans-serif, system-ui',
        fontSize: 38,
      },
    ];

    participants.forEach((p, idx) => {
      const x = startX + idx * (PARTICIPANT_W + PARTICIPANT_GAP);
      const cx = x + PARTICIPANT_W / 2;
      centers.set(p.id, cx);
      const style = getKindStyle(p.kind);
      shapes.push({
        id: `sequence-participant-${p.id}`,
        type: 'rectangle',
        x,
        y: headerY,
        width: PARTICIPANT_W,
        height: PARTICIPANT_H,
        fill: style.fill,
        stroke: style.stroke,
        strokeWidth: 2,
        opacity: 1,
        text: `**${p.name}**${p.description ? `\n${p.description}` : ''}`,
        textColor: style.text,
        fontFamily: 'Inter, ui-sans-serif, system-ui',
        fontSize: 17,
        textAlign: 'center',
        verticalAlign: 'middle',
      });
      shapes.push({
        id: `sequence-lifeline-${p.id}`,
        type: 'connector',
        points: [cx, lifelineTopY, cx, lifelineBottomY],
        stroke: '#94a3b8',
        strokeWidth: 2,
        routing: 'straight',
        lineStyle: 'dashed',
        arrowHead: 'none',
      });
    });

    messages.forEach((m, idx) => {
      const fromX = centers.get(m.from) ?? 0;
      const toX = centers.get(m.to) ?? 0;
      const y = messageStartY + idx * MESSAGE_GAP_Y;
      const isResponse = Boolean(m.type?.toLowerCase().includes('response'));
      shapes.push({
        id: `sequence-message-${idx}`,
        type: 'connector',
        points: fromX === toX ? [fromX, y, fromX + 92, y, fromX + 92, y + 34, fromX, y + 34] : [fromX, y, toX, y],
        stroke: isResponse ? '#64748b' : '#0f766e',
        strokeWidth: 2.5,
        routing: fromX === toX ? 'curve' : 'straight',
        lineStyle: isResponse ? 'dashed' : 'solid',
      });
      shapes.push({
        id: `sequence-message-label-${idx}`,
        type: 'text',
        x: fromX === toX ? fromX + 22 : Math.min(fromX, toX) + 14,
        y: y - 32,
        text: m.label,
        fill: '#334155',
        textColor: '#334155',
        fontFamily: 'Inter, ui-sans-serif, system-ui',
        fontSize: 15,
      });
    });

    return shapes;
  }

  // Flowchart
  const NODE_W = 300;
  const NODE_H = 128;
  const GAP_X = 130;
  const GAP_Y = 72;
  const nodes = diagram.nodes.slice(0, 12);
  if (!nodes.length) return [];

  const levels = groupFlowNodesByLevel(nodes, diagram.edges);
  const totalW = levels.length * NODE_W + (levels.length - 1) * GAP_X;
  const startX = -totalW / 2;
  const positions = new Map<string, { x: number; y: number }>();

  levels.forEach((lvlNodes, lvlIdx) => {
    const lvlH = lvlNodes.length * NODE_H + (lvlNodes.length - 1) * GAP_Y;
    const startY = -lvlH / 2;
    lvlNodes.forEach((n, nIdx) => {
      positions.set(n.id, {
        x: startX + lvlIdx * (NODE_W + GAP_X),
        y: startY + nIdx * (NODE_H + GAP_Y),
      });
    });
  });

  const topY = Math.min(...Array.from(positions.values()).map((p) => p.y));
  const shapes: Record<string, unknown>[] = [
    {
      id: `generated-title-${Date.now()}`,
      type: 'text',
      x: startX,
      y: topY - 92,
      text: diagram.name,
      fill: '#0f172a',
      textColor: '#0f172a',
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 38,
    },
  ];

  nodes.forEach((n) => {
    const pos = positions.get(n.id) ?? { x: 0, y: 0 };
    const style = getKindStyle(n.kind);
    shapes.push({
      id: `diagram-node-${n.id}`,
      type: 'rectangle',
      x: pos.x,
      y: pos.y,
      width: NODE_W,
      height: NODE_H,
      fill: style.fill,
      stroke: style.stroke,
      strokeWidth: 2,
      opacity: 1,
      text: `**${n.title}**${n.description ? `\n${n.description}` : ''}`,
      textColor: style.text,
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 18,
      textAlign: 'left',
      verticalAlign: 'middle',
    });
  });

  diagram.edges.forEach((e, idx) => {
    const from = positions.get(e.from) ?? { x: 0, y: 0 };
    const to = positions.get(e.to) ?? { x: 0, y: 0 };
    shapes.push({
      id: `diagram-edge-${idx}`,
      type: 'connector',
      points: [from.x + NODE_W / 2, from.y + NODE_H / 2, to.x + NODE_W / 2, to.y + NODE_H / 2],
      stroke: '#0f766e',
      strokeWidth: 3,
      routing: 'curve',
      lineStyle: 'solid',
      startBindingId: `diagram-node-${e.from}`,
      endBindingId: `diagram-node-${e.to}`,
      ...(e.label ? { label: e.label, fontSize: 15, textColor: '#334155', fontFamily: 'Inter, ui-sans-serif, system-ui' } : {}),
    });
  });

  return shapes;
}

const ALLOWED_APPEND_TYPES = new Set([
  'sticky',
  'rectangle',
  'frame',
  'text',
  'connector',
  'bookmark',
]);

export function validateAndNormalizeAppendedShapes(
  rawShapes: unknown,
  existingShapes: unknown[],
): { ok: true; shapes: Record<string, unknown>[] } | { ok: false; error: string } {
  if (!Array.isArray(rawShapes) || rawShapes.length === 0) {
    return { ok: false, error: 'shapes must be a non-empty array' };
  }
  if (rawShapes.length > 200) {
    return { ok: false, error: 'Cannot append more than 200 shapes in one call' };
  }

  const usedIds = new Set<string>();
  let maxBottomY = 0;

  for (const existing of existingShapes) {
    if (!existing || typeof existing !== 'object') continue;
    const s = existing as { id?: unknown; y?: unknown; height?: unknown };
    if (typeof s.id === 'string') usedIds.add(s.id);
    if (typeof s.y === 'number' && Number.isFinite(s.y)) {
      const h = typeof s.height === 'number' && Number.isFinite(s.height) ? s.height : 120;
      maxBottomY = Math.max(maxBottomY, s.y + h);
    }
  }

  const startY = existingShapes.length > 0 ? maxBottomY + 80 : 0;
  const normalized: Record<string, unknown>[] = [];

  for (let i = 0; i < rawShapes.length; i += 1) {
    const raw = rawShapes[i];
    if (!raw || typeof raw !== 'object') {
      return { ok: false, error: `Shape at index ${i} must be an object` };
    }
    const candidate = raw as Record<string, unknown>;
    const type = typeof candidate.type === 'string' ? candidate.type.trim() : '';
    if (!ALLOWED_APPEND_TYPES.has(type)) {
      return {
        ok: false,
        error: `Unsupported shape type "${type}" at index ${i}. Allowed types: sticky, rectangle, frame, text, connector, bookmark`,
      };
    }

    let id =
      typeof candidate.id === 'string' && candidate.id.trim()
        ? normalizeArticleId(candidate.id.trim())
        : `${type}-${randomUUID().slice(0, 8)}`;
    while (usedIds.has(id)) {
      id = `${id}-${i + 1}`;
    }
    usedIds.add(id);

    const defaultCol = i % 4;
    const defaultRow = Math.floor(i / 4);
    const x =
      typeof candidate.x === 'number' && Number.isFinite(candidate.x)
        ? candidate.x
        : defaultCol * 280;
    const y =
      typeof candidate.y === 'number' && Number.isFinite(candidate.y)
        ? candidate.y
        : startY + defaultRow * 220;

    const frameMeta =
      typeof candidate.frameId === 'string' && candidate.frameId.trim()
        ? { frameId: candidate.frameId.trim() }
        : {};

    if (type === 'sticky') {
      normalized.push({
        id,
        type: 'sticky',
        x,
        y,
        width: typeof candidate.width === 'number' && candidate.width > 0 ? candidate.width : 220,
        height: typeof candidate.height === 'number' && candidate.height > 0 ? candidate.height : 180,
        fill: typeof candidate.fill === 'string' && candidate.fill.trim() ? candidate.fill.trim() : '#fef08a',
        opacity: 1,
        text: typeof candidate.text === 'string' ? candidate.text.slice(0, 2000) : '',
        textColor: typeof candidate.textColor === 'string' ? candidate.textColor : '#1e293b',
        fontSize: typeof candidate.fontSize === 'number' && candidate.fontSize > 0 ? candidate.fontSize : 18,
        ...frameMeta,
      });
      continue;
    }

    if (type === 'rectangle') {
      normalized.push({
        id,
        type: 'rectangle',
        x,
        y,
        width: typeof candidate.width === 'number' && candidate.width > 0 ? candidate.width : 240,
        height: typeof candidate.height === 'number' && candidate.height > 0 ? candidate.height : 120,
        fill: typeof candidate.fill === 'string' && candidate.fill.trim() ? candidate.fill.trim() : '#f8fafc',
        stroke: typeof candidate.stroke === 'string' && candidate.stroke.trim() ? candidate.stroke.trim() : '#475569',
        strokeWidth: typeof candidate.strokeWidth === 'number' && candidate.strokeWidth >= 0 ? candidate.strokeWidth : 2,
        opacity: 1,
        ...(typeof candidate.text === 'string' && candidate.text.trim()
          ? {
              text: candidate.text.slice(0, 2000),
              textColor: typeof candidate.textColor === 'string' ? candidate.textColor : '#0f172a',
              fontSize: typeof candidate.fontSize === 'number' && candidate.fontSize > 0 ? candidate.fontSize : 18,
            }
          : {}),
        ...frameMeta,
      });
      continue;
    }

    if (type === 'frame') {
      normalized.push({
        id,
        type: 'frame',
        x,
        y,
        width: typeof candidate.width === 'number' && candidate.width > 0 ? candidate.width : 640,
        height: typeof candidate.height === 'number' && candidate.height > 0 ? candidate.height : 420,
        title:
          typeof candidate.title === 'string' && candidate.title.trim()
            ? candidate.title.trim().slice(0, 120)
            : typeof candidate.text === 'string' && candidate.text.trim()
              ? candidate.text.trim().slice(0, 120)
              : 'Frame',
        fill: typeof candidate.fill === 'string' && candidate.fill.trim() ? candidate.fill.trim() : '#f8fafc',
        stroke: typeof candidate.stroke === 'string' && candidate.stroke.trim() ? candidate.stroke.trim() : '#cbd5e1',
        opacity: 1,
      });
      continue;
    }

    if (type === 'text') {
      normalized.push({
        id,
        type: 'text',
        x,
        y,
        text: typeof candidate.text === 'string' ? candidate.text.slice(0, 4000) : '',
        fill: typeof candidate.fill === 'string' && candidate.fill.trim() ? candidate.fill.trim() : '#0f172a',
        textColor: typeof candidate.textColor === 'string' ? candidate.textColor : '#0f172a',
        fontSize: typeof candidate.fontSize === 'number' && candidate.fontSize > 0 ? candidate.fontSize : 22,
        ...frameMeta,
      });
      continue;
    }

    if (type === 'connector') {
      const rawPoints = Array.isArray(candidate.points)
        ? candidate.points.filter((p): p is number => typeof p === 'number' && Number.isFinite(p))
        : [];
      const points = rawPoints.length >= 4 && rawPoints.length % 2 === 0 ? rawPoints : [x, y, x + 160, y];
      normalized.push({
        id,
        type: 'connector',
        points,
        stroke: typeof candidate.stroke === 'string' && candidate.stroke.trim() ? candidate.stroke.trim() : '#475569',
        strokeWidth: typeof candidate.strokeWidth === 'number' && candidate.strokeWidth > 0 ? candidate.strokeWidth : 2,
        routing:
          candidate.routing === 'straight' || candidate.routing === 'elbow' || candidate.routing === 'curve'
            ? candidate.routing
            : 'curve',
        lineStyle:
          candidate.lineStyle === 'dashed' || candidate.lineStyle === 'dotted' || candidate.lineStyle === 'solid'
            ? candidate.lineStyle
            : 'solid',
        ...(typeof candidate.startBindingId === 'string' && candidate.startBindingId.trim()
          ? { startBindingId: candidate.startBindingId.trim() }
          : {}),
        ...(typeof candidate.endBindingId === 'string' && candidate.endBindingId.trim()
          ? { endBindingId: candidate.endBindingId.trim() }
          : {}),
        ...(typeof candidate.label === 'string' && candidate.label.trim()
          ? { label: candidate.label.trim().slice(0, 120) }
          : {}),
      });
      continue;
    }

    if (type === 'bookmark') {
      const rawUrl = typeof candidate.url === 'string' ? candidate.url.trim() : '';
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        return { ok: false, error: `Invalid bookmark URL at index ${i}` };
      }
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        return { ok: false, error: `Bookmark URL at index ${i} must use http or https` };
      }

      normalized.push({
        id,
        type: 'bookmark',
        x,
        y,
        width: typeof candidate.width === 'number' && candidate.width > 0 ? candidate.width : 320,
        height: typeof candidate.height === 'number' && candidate.height > 0 ? candidate.height : 140,
        url: parsedUrl.toString(),
        title:
          typeof candidate.title === 'string' && candidate.title.trim()
            ? candidate.title.trim().slice(0, 300)
            : parsedUrl.hostname,
        description:
          typeof candidate.description === 'string' ? candidate.description.trim().slice(0, 600) : '',
        ...(typeof candidate.siteName === 'string' && candidate.siteName.trim()
          ? { siteName: candidate.siteName.trim().slice(0, 120) }
          : {}),
        ...(typeof candidate.faviconUrl === 'string' && candidate.faviconUrl.trim()
          ? { faviconUrl: candidate.faviconUrl.trim() }
          : {}),
        ...(typeof candidate.imageUrl === 'string' && candidate.imageUrl.trim()
          ? { imageUrl: candidate.imageUrl.trim() }
          : {}),
        ...frameMeta,
      });
    }
  }

  return { ok: true, shapes: normalized };
}
