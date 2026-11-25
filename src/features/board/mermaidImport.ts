import {
  buildGeneratedDiagramShapes,
  offsetGeneratedShapesToPoint,
  type GeneratedSequenceMessage,
  type GeneratedSequenceParticipant,
} from '@/diagramGeneration';
import type { BoardShape, ConnectorArrowHead, LineStyle, Point } from '@/types';
import { buildMindmapShapes, type GeneratedMindmapNode } from './mindmapLayout';

function stripMermaidFence(raw: string): { fenced: boolean; body: string } {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:mermaid)?\s*\r?\n([\s\S]*?)\r?\n?```$/i);
  if (fenceMatch) {
    return { fenced: true, body: fenceMatch[1].trim() };
  }
  return { fenced: false, body: trimmed };
}

function getCleanLines(source: string): string[] {
  // Strip optional YAML frontmatter
  const withoutFrontmatter = source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
  return withoutFrontmatter
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith('%%');
    });
}

/**
 * Detects whether a pasted/selected string looks like Mermaid diagram syntax
 * (`flowchart`, `graph TD/LR/TB/RL/BT`, `sequenceDiagram`, or `mindmap`), with or without code fences.
 */
export function looksLikeMermaid(text: string): boolean {
  if (!text || !text.trim()) return false;
  const { fenced, body } = stripMermaidFence(text);
  const lines = getCleanLines(body);
  if (!lines.length) return false;

  const first = lines[0].trim();
  const isFlowchart = /^(?:flowchart|graph)(?:\s+(?:TD|TB|BT|RL|LR))?(?:\s*;.*|\s*)$/i.test(first);
  const isSequence = /^sequenceDiagram(?:\s*;.*|\s*)$/i.test(first);
  const isMindmap = /^mindmap(?:\s*;.*|\s*)$/i.test(first);

  if (!isFlowchart && !isSequence && !isMindmap) {
    return false;
  }

  return fenced || lines.length >= 2 || first.includes(';');
}

type ParsedNodeKind = 'rectangle' | 'rounded' | 'diamond' | 'ellipse';

type ParsedFlowNode = {
  id: string;
  label: string;
  kind: ParsedNodeKind;
  explicit: boolean;
  subgraphId?: string;
};

type ParsedFlowEdge = {
  from: string;
  to: string;
  label?: string;
  lineStyle: LineStyle;
  arrowHead: ConnectorArrowHead;
};

type ParsedSubgraph = {
  id: string;
  title: string;
  nodeIds: string[];
};

function cleanMermaidLabel(raw: string): string {
  return raw
    .trim()
    .replace(/^"(.*)"$/, '$1')
    .replace(/^'(.*)'$/, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/&quot;/g, '"')
    .trim();
}

function parseNodeToken(token: string): { id: string; label?: string; kind?: ParsedNodeKind } | null {
  const trimmed = token.trim().replace(/:::[\w-]+$/, '').trim();
  if (!trimmed) return null;

  const patterns: Array<{ regex: RegExp; kind: ParsedNodeKind }> = [
    { regex: /^([A-Za-z0-9_.-]+)\s*\(\(([\s\S]+)\)\)$/, kind: 'ellipse' },
    { regex: /^([A-Za-z0-9_.-]+)\s*\(\[([\s\S]+)\]\)$/, kind: 'rounded' },
    { regex: /^([A-Za-z0-9_.-]+)\s*\[\[([\s\S]+)\]\]$/, kind: 'rectangle' },
    { regex: /^([A-Za-z0-9_.-]+)\s*\[\(([\s\S]+)\)\]$/, kind: 'rectangle' },
    { regex: /^([A-Za-z0-9_.-]+)\s*\{\{([\s\S]+)\}\}$/, kind: 'diamond' },
    { regex: /^([A-Za-z0-9_.-]+)\s*\{([\s\S]+)\}$/, kind: 'diamond' },
    { regex: /^([A-Za-z0-9_.-]+)\s*\[([\s\S]+)\]$/, kind: 'rectangle' },
    { regex: /^([A-Za-z0-9_.-]+)\s*\(([\s\S]+)\)$/, kind: 'rounded' },
  ];

  for (const { regex, kind } of patterns) {
    const match = trimmed.match(regex);
    if (match) {
      return {
        id: match[1],
        label: cleanMermaidLabel(match[2]),
        kind,
      };
    }
  }

  const bareMatch = trimmed.match(/^([A-Za-z0-9_.-]+)$/);
  if (bareMatch) {
    return { id: bareMatch[1] };
  }

  return null;
}

type EdgeMatch = {
  index: number;
  length: number;
  lineStyle: LineStyle;
  arrowHead: ConnectorArrowHead;
  label?: string;
};

function findFirstEdgeOperator(statement: string): EdgeMatch | null {
  // Scan outside brackets/quotes/parens so arrows inside labels never split tokens
  let depthSquare = 0;
  let depthParen = 0;
  let depthCurly = 0;
  let inQuote: '"' | "'" | null = null;

  for (let i = 0; i < statement.length; i += 1) {
    const ch = statement[i];
    if (inQuote) {
      if (ch === inQuote && statement[i - 1] !== '\\') inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      continue;
    }
    if (ch === '[') { depthSquare += 1; continue; }
    if (ch === ']') { depthSquare = Math.max(0, depthSquare - 1); continue; }
    if (ch === '(') { depthParen += 1; continue; }
    if (ch === ')') { depthParen = Math.max(0, depthParen - 1); continue; }
    if (ch === '{') { depthCurly += 1; continue; }
    if (ch === '}') { depthCurly = Math.max(0, depthCurly - 1); continue; }

    if (depthSquare > 0 || depthParen > 0 || depthCurly > 0) continue;

    const rest = statement.slice(i);

    const inlinePatterns: Array<{
      regex: RegExp;
      lineStyle: LineStyle;
      arrowHead: ConnectorArrowHead;
      hasInlineLabel?: boolean;
    }> = [
      { regex: /^<-->\|([^|]*)\|/, lineStyle: 'solid', arrowHead: 'both', hasInlineLabel: true },
      { regex: /^<-->/, lineStyle: 'solid', arrowHead: 'both' },
      { regex: /^-\.->\|([^|]*)\|/, lineStyle: 'dashed', arrowHead: 'end', hasInlineLabel: true },
      { regex: /^-\.->/, lineStyle: 'dashed', arrowHead: 'end' },
      { regex: /^-\.-\|([^|]*)\|/, lineStyle: 'dashed', arrowHead: 'none', hasInlineLabel: true },
      { regex: /^-\.-/, lineStyle: 'dashed', arrowHead: 'none' },
      { regex: /^-\.\s+(.+?)\s+\.->/, lineStyle: 'dashed', arrowHead: 'end', hasInlineLabel: true },
      { regex: /^==>\s*\|([^|]*)\|/, lineStyle: 'solid', arrowHead: 'end', hasInlineLabel: true },
      { regex: /^==\s+(.+?)\s+==>/, lineStyle: 'solid', arrowHead: 'end', hasInlineLabel: true },
      { regex: /^==>/, lineStyle: 'solid', arrowHead: 'end' },
      { regex: /^-->\s*\|([^|]*)\|/, lineStyle: 'solid', arrowHead: 'end', hasInlineLabel: true },
      { regex: /^---\s*\|([^|]*)\|/, lineStyle: 'solid', arrowHead: 'none', hasInlineLabel: true },
      { regex: /^--\s+([^->]+?)\s+-->/, lineStyle: 'solid', arrowHead: 'end', hasInlineLabel: true },
      { regex: /^--\s+([^-]+?)\s+---/, lineStyle: 'solid', arrowHead: 'none', hasInlineLabel: true },
      { regex: /^-->/, lineStyle: 'solid', arrowHead: 'end' },
      { regex: /^---/, lineStyle: 'solid', arrowHead: 'none' },
    ];

    for (const pattern of inlinePatterns) {
      const m = rest.match(pattern.regex);
      if (m) {
        return {
          index: i,
          length: m[0].length,
          lineStyle: pattern.lineStyle,
          arrowHead: pattern.arrowHead,
          label: pattern.hasInlineLabel ? cleanMermaidLabel(m[1] ?? '') : undefined,
        };
      }
    }
  }

  return null;
}

function parseFlowchartShapes(lines: string[]): { name: string; shapes: BoardShape[] } | null {
  const headerMatch = lines[0].trim().match(/^(?:flowchart|graph)(?:\s+(TD|TB|BT|RL|LR))?/i);
  if (!headerMatch) return null;
  const direction = (headerMatch[1] ?? 'TD').toUpperCase();
  const isHorizontal = direction === 'LR' || direction === 'RL';

  const nodes = new Map<string, ParsedFlowNode>();
  const edges: ParsedFlowEdge[] = [];
  const subgraphs: ParsedSubgraph[] = [];
  const subgraphStack: ParsedSubgraph[] = [];

  const registerNode = (token: string): string[] => {
    const parts = token.split(/\s*&\s*/).filter(Boolean);
    const ids: string[] = [];

    for (const part of parts) {
      const parsed = parseNodeToken(part);
      if (!parsed) continue;
      const activeSubgraph = subgraphStack[subgraphStack.length - 1];
      const existing = nodes.get(parsed.id);

      if (!existing) {
        const created: ParsedFlowNode = {
          id: parsed.id,
          label: parsed.label ?? parsed.id,
          kind: parsed.kind ?? 'rectangle',
          explicit: Boolean(parsed.label),
          subgraphId: activeSubgraph?.id,
        };
        nodes.set(parsed.id, created);
      } else {
        if (parsed.label) {
          existing.label = parsed.label;
          existing.explicit = true;
        }
        if (parsed.kind) {
          existing.kind = parsed.kind;
        }
        if (!existing.subgraphId && activeSubgraph) {
          existing.subgraphId = activeSubgraph.id;
        }
      }

      if (activeSubgraph && !activeSubgraph.nodeIds.includes(parsed.id)) {
        activeSubgraph.nodeIds.push(parsed.id);
      }
      ids.push(parsed.id);
    }

    return ids;
  };

  const rawStatements = lines
    .slice(1)
    .flatMap((line) => line.split(';'))
    .map((s) => s.trim())
    .filter(Boolean);

  for (const stmt of rawStatements) {
    if (/^(?:classDef|class|style|linkStyle|click|direction)\b/i.test(stmt)) {
      continue;
    }

    const subgraphMatch = stmt.match(/^subgraph\s+(.+)$/i);
    if (subgraphMatch) {
      const rawHeader = subgraphMatch[1].trim();
      const bracketMatch = rawHeader.match(/^([A-Za-z0-9_.-]+)\s*\[([\s\S]+)\]$/);
      const id = bracketMatch ? bracketMatch[1] : `sg-${subgraphs.length + 1}`;
      const title = cleanMermaidLabel(bracketMatch ? bracketMatch[2] : rawHeader) || `Group ${subgraphs.length + 1}`;
      const sg: ParsedSubgraph = { id, title, nodeIds: [] };
      subgraphs.push(sg);
      subgraphStack.push(sg);
      continue;
    }

    if (/^end$/i.test(stmt)) {
      subgraphStack.pop();
      continue;
    }

    // Parse chained edges: A --> B --> C
    let cursor = stmt;
    let firstEdge = findFirstEdgeOperator(cursor);
    if (!firstEdge) {
      registerNode(cursor);
      continue;
    }

    let leftIds = registerNode(cursor.slice(0, firstEdge.index));
    while (firstEdge) {
      const afterOp = cursor.slice(firstEdge.index + firstEdge.length).trim();
      const nextEdge = findFirstEdgeOperator(afterOp);
      const rightToken = nextEdge ? afterOp.slice(0, nextEdge.index).trim() : afterOp;
      const rightIds = registerNode(rightToken);

      for (const fromId of leftIds) {
        for (const toId of rightIds) {
          edges.push({
            from: fromId,
            to: toId,
            label: firstEdge.label || undefined,
            lineStyle: firstEdge.lineStyle,
            arrowHead: firstEdge.arrowHead,
          });
        }
      }

      leftIds = rightIds;
      cursor = afterOp;
      firstEdge = nextEdge;
    }
  }

  const nodeList = Array.from(nodes.values());
  if (!nodeList.length) return null;

  // Compute topological levels
  const levels = new Map<string, number>(nodeList.map((n) => [n.id, 0]));
  const indegree = new Map<string, number>(nodeList.map((n) => [n.id, 0]));
  const adj = new Map<string, string[]>(nodeList.map((n) => [n.id, []]));

  for (const edge of edges) {
    if (edge.from === edge.to || !nodes.has(edge.from) || !nodes.has(edge.to)) continue;
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
    adj.get(edge.from)?.push(edge.to);
  }

  const queue = nodeList.filter((n) => (indegree.get(n.id) ?? 0) === 0).map((n) => n.id);
  const visited = new Set<string>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    visited.add(id);
    const nextLvl = (levels.get(id) ?? 0) + 1;
    for (const to of adj.get(id) ?? []) {
      levels.set(to, Math.max(levels.get(to) ?? 0, nextLvl));
      indegree.set(to, Math.max(0, (indegree.get(to) ?? 0) - 1));
      if ((indegree.get(to) ?? 0) === 0) queue.push(to);
    }
  }

  nodeList.forEach((n, idx) => {
    if (!visited.has(n.id)) levels.set(n.id, Math.floor(idx / 3));
  });

  const NODE_W = 240;
  const NODE_H = 112;
  const STEP_MAIN = isHorizontal ? 360 : 210;
  const STEP_CROSS = isHorizontal ? 176 : 310;

  const positions = new Map<string, { x: number; y: number; width: number; height: number }>();
  const frameShapes: BoardShape[] = [];
  const nodeShapeIdMap = new Map<string, string>();
  const activeSubgraphs = subgraphs.filter((sg) => sg.nodeIds.length > 0);

  if (activeSubgraphs.length > 0) {
    // Lay out each subgraph in its own non-overlapping band so subgraph frames never collide!
    const sgMemberSet = new Set(activeSubgraphs.flatMap((sg) => sg.nodeIds));
    const ungroupedNodes = nodeList.filter((n) => !sgMemberSet.has(n.id));

    type ClusterGroup = { subgraph?: ParsedSubgraph; members: ParsedFlowNode[] };
    const clusters: ClusterGroup[] = [
      ...activeSubgraphs.map((sg) => ({
        subgraph: sg,
        members: sg.nodeIds.map((id) => nodes.get(id)!).filter(Boolean),
      })),
      ...(ungroupedNodes.length ? [{ members: ungroupedNodes }] : []),
    ];

    let cursorMain = 0;
    clusters.forEach((cluster, clusterIdx) => {
      const byLevel = new Map<number, ParsedFlowNode[]>();
      for (const m of cluster.members) {
        const lvl = levels.get(m.id) ?? 0;
        byLevel.set(lvl, [...(byLevel.get(lvl) ?? []), m]);
      }
      const sortedLevels = Array.from(byLevel.entries()).sort(([a], [b]) => a - b);

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      sortedLevels.forEach(([, levelMembers], localLvlIdx) => {
        const spanCross = levelMembers.length * (isHorizontal ? NODE_H : NODE_W) + (levelMembers.length - 1) * 56;
        const startCross = -spanCross / 2;

        levelMembers.forEach((member, memberIdx) => {
          const w = member.kind === 'ellipse' ? 200 : NODE_W;
          const h = member.kind === 'diamond' ? 132 : NODE_H;
          const mainCoord = cursorMain + localLvlIdx * STEP_MAIN;
          const crossCoord = startCross + memberIdx * ((isHorizontal ? NODE_H : NODE_W) + 56);

          const x = isHorizontal ? mainCoord : crossCoord;
          const y = isHorizontal ? crossCoord : mainCoord;
          positions.set(member.id, { x, y, width: w, height: h });

          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x + w);
          maxY = Math.max(maxY, y + h);
        });
      });

      if (cluster.subgraph && Number.isFinite(minX)) {
        const frameId = `mermaid-frame-${cluster.subgraph.id}`;
        const padX = 40;
        const padTop = 58;
        const padBottom = 36;
        frameShapes.push({
          id: frameId,
          type: 'frame',
          x: minX - padX,
          y: minY - padTop,
          width: maxX - minX + padX * 2,
          height: maxY - minY + padTop + padBottom,
          title: cluster.subgraph.title,
          fill: 'rgba(241, 245, 249, 0.72)',
          stroke: '#94a3b8',
          opacity: 1,
          order: clusterIdx,
        });
      }

      cursorMain = (isHorizontal ? maxX : maxY) + 140;
    });
  } else {
    const byLevel = new Map<number, ParsedFlowNode[]>();
    for (const n of nodeList) {
      const lvl = levels.get(n.id) ?? 0;
      byLevel.set(lvl, [...(byLevel.get(lvl) ?? []), n]);
    }
    const sortedLevels = Array.from(byLevel.entries()).sort(([a], [b]) => a - b);

    sortedLevels.forEach(([, levelMembers], lvlIdx) => {
      const totalCross = (levelMembers.length - 1) * STEP_CROSS;
      const startCross = -totalCross / 2;
      levelMembers.forEach((member, memberIdx) => {
        const w = member.kind === 'ellipse' ? 200 : NODE_W;
        const h = member.kind === 'diamond' ? 132 : NODE_H;
        const mainPos = lvlIdx * STEP_MAIN;
        const crossPos = startCross + memberIdx * STEP_CROSS;
        positions.set(member.id, {
          x: isHorizontal ? mainPos : crossPos,
          y: isHorizontal ? crossPos : mainPos,
          width: w,
          height: h,
        });
      });
    });
  }

  const nodeShapes: BoardShape[] = nodeList.map((node) => {
    const rect = positions.get(node.id) ?? { x: 0, y: 0, width: NODE_W, height: NODE_H };
    const shapeId = `mermaid-node-${node.id}`;
    nodeShapeIdMap.set(node.id, shapeId);
    const frameId = node.subgraphId ? `mermaid-frame-${node.subgraphId}` : undefined;

    const shapeType: 'rectangle' | 'diamond' | 'ellipse' =
      node.kind === 'diamond' ? 'diamond' : node.kind === 'ellipse' ? 'ellipse' : 'rectangle';

    const style =
      shapeType === 'diamond'
        ? { fill: '#fefce8', stroke: '#ca8a04', text: '#422006' }
        : shapeType === 'ellipse'
          ? { fill: '#ecfdf5', stroke: '#059669', text: '#064e3b' }
          : { fill: '#eff6ff', stroke: '#2563eb', text: '#172554' };

    return {
      id: shapeId,
      type: shapeType,
      ...(frameId ? { frameId } : {}),
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      fill: style.fill,
      stroke: style.stroke,
      strokeWidth: 2,
      opacity: 1,
      ...(node.kind === 'rectangle' ? { sharpCorners: false } : {}),
      text: node.label,
      textColor: style.text,
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 17,
      textAlign: 'center',
      verticalAlign: 'middle',
    };
  });

  const edgeShapes: BoardShape[] = edges
    .filter((edge) => nodeShapeIdMap.has(edge.from) && nodeShapeIdMap.has(edge.to))
    .map((edge, idx) => {
      const fromRect = positions.get(edge.from)!;
      const toRect = positions.get(edge.to)!;
      return {
        id: `mermaid-edge-${idx}`,
        type: 'connector',
        points: [
          fromRect.x + fromRect.width / 2,
          fromRect.y + fromRect.height / 2,
          toRect.x + toRect.width / 2,
          toRect.y + toRect.height / 2,
        ],
        stroke: '#475569',
        strokeWidth: 2.5,
        routing: 'curve',
        lineStyle: edge.lineStyle,
        arrowHead: edge.arrowHead,
        ...(edge.label
          ? {
              label: edge.label.slice(0, 60),
              fontSize: 15,
              textColor: '#334155',
              fontFamily: 'Inter, ui-sans-serif, system-ui',
            }
          : {}),
        startBindingId: nodeShapeIdMap.get(edge.from),
        endBindingId: nodeShapeIdMap.get(edge.to),
      };
    });

  const name = activeSubgraphs[0]?.title || nodeList[0]?.label.split('\n')[0] || 'Mermaid Flowchart';
  return {
    name,
    shapes: [...frameShapes, ...nodeShapes, ...edgeShapes],
  };
}

function parseSequenceMermaid(lines: string[]): { name: string; shapes: BoardShape[] } | null {
  if (!/^sequenceDiagram\b/i.test(lines[0].trim())) return null;

  let title = 'Sequence Diagram';
  const participants = new Map<string, GeneratedSequenceParticipant>();
  const messages: GeneratedSequenceMessage[] = [];

  const ensureParticipant = (id: string, alias?: string) => {
    const cleanId = id.trim();
    if (!cleanId) return;
    const existing = participants.get(cleanId);
    if (!existing) {
      participants.set(cleanId, {
        id: cleanId,
        name: cleanMermaidLabel(alias ?? cleanId),
      });
    } else if (alias) {
      existing.name = cleanMermaidLabel(alias);
    }
  };

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.trim();
    const titleMatch = line.match(/^title\s*:?\s*(.+)$/i);
    if (titleMatch) {
      title = cleanMermaidLabel(titleMatch[1]) || title;
      continue;
    }

    const partMatch = line.match(/^(?:participant|actor)\s+([^\s]+?)(?:\s+as\s+(.+))?$/i);
    if (partMatch) {
      ensureParticipant(partMatch[1], partMatch[2]);
      continue;
    }

    const msgMatch = line.match(
      /^([A-Za-z0-9_.-]+?)\s*(-->>|->>|-->|->|--\)|-\)|--x|-x)\s*[+-]?([A-Za-z0-9_.-]+)\s*:\s*(.+)$/,
    );
    if (msgMatch) {
      const [, from, arrow, to, rawMsg] = msgMatch;
      ensureParticipant(from);
      ensureParticipant(to);
      const isReply = arrow.startsWith('--');
      messages.push({
        from,
        to,
        label: cleanMermaidLabel(rawMsg),
        type: isReply ? 'response' : arrow.endsWith(')') ? 'async' : 'request',
      });
    }
  }

  if (participants.size < 2 || messages.length === 0) return null;

  const shapes = buildGeneratedDiagramShapes(
    {
      type: 'sequence',
      nodes: [],
      edges: [],
      participants: Array.from(participants.values()),
      messages,
    },
    title,
    'architecture',
  );

  return shapes.length ? { name: title, shapes } : null;
}

function cleanMindmapLineLabel(raw: string): string {
  const trimmed = raw.trim();
  const wrappedPatterns = [
    /^[A-Za-z0-9_.-]*\(\(([\s\S]+)\)\)$/,
    /^[A-Za-z0-9_.-]*\(\[([\s\S]+)\]\)$/,
    /^[A-Za-z0-9_.-]*\{\{([\s\S]+)\}\}$/,
    /^[A-Za-z0-9_.-]*\[([\s\S]+)\]$/,
    /^[A-Za-z0-9_.-]*\(([\s\S]+)\)$/,
    /^\)([\s\S]+)\($/,
  ];
  for (const regex of wrappedPatterns) {
    const match = trimmed.match(regex);
    if (match) return cleanMermaidLabel(match[1]);
  }
  return cleanMermaidLabel(trimmed);
}

function parseMindmapMermaid(lines: string[]): { name: string; shapes: BoardShape[] } | null {
  if (!/^mindmap\b/i.test(lines[0].trim())) return null;

  const bodyLines = lines.slice(1).filter((line) => !/^\s*::icon\b/i.test(line));
  if (!bodyLines.length) return null;

  const stack: Array<{ indent: number; node: GeneratedMindmapNode }> = [];
  const roots: GeneratedMindmapNode[] = [];
  let seq = 0;

  for (const rawLine of bodyLines) {
    const expanded = rawLine.replace(/\t/g, '  ');
    const indent = expanded.match(/^\s*/)?.[0].length ?? 0;
    const title = cleanMindmapLineLabel(expanded);
    if (!title) continue;

    seq += 1;
    const node: GeneratedMindmapNode = {
      id: `mm-${seq}`,
      title,
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }

    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].node.children!.push(node);
    }

    stack.push({ indent, node });
  }

  if (!roots.length) return null;

  const root: GeneratedMindmapNode =
    roots.length === 1
      ? roots[0]
      : { id: 'mm-root', title: 'Mindmap', children: roots };

  const shapes = buildMindmapShapes(root);
  return shapes.length ? { name: root.title, shapes } : null;
}

/**
 * Parses Mermaid `flowchart` / `graph`, `sequenceDiagram`, or `mindmap` text into positioned `BoardShape[]`.
 */
export function parseMermaidToShapes(
  text: string,
  center: Point = { x: 0, y: 0 },
): { name: string; shapes: BoardShape[] } | null {
  if (!looksLikeMermaid(text)) return null;

  const { body } = stripMermaidFence(text);
  const lines = getCleanLines(body);
  if (!lines.length) return null;

  const header = lines[0].trim();
  let parsed: { name: string; shapes: BoardShape[] } | null = null;

  if (/^(?:flowchart|graph)\b/i.test(header)) {
    parsed = parseFlowchartShapes(lines);
  } else if (/^sequenceDiagram\b/i.test(header)) {
    parsed = parseSequenceMermaid(lines);
  } else if (/^mindmap\b/i.test(header)) {
    parsed = parseMindmapMermaid(lines);
  }

  if (!parsed || !parsed.shapes.length) return null;

  return {
    name: parsed.name,
    shapes: offsetGeneratedShapesToPoint(parsed.shapes, center),
  };
}
