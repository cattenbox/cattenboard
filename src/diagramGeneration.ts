import type { AgentLayout, BoardShape, Point } from './types';
import {
  buildMindmapShapes,
  findFreeCanvasSpot,
  offsetGeneratedShapesToPoint,
  type GeneratedMindmapNode,
} from './features/board/mindmapLayout';

export { findFreeCanvasSpot, offsetGeneratedShapesToPoint, type GeneratedMindmapNode };

export type GeneratedDiagramNode = {
  id: string;
  title: string;
  description?: string;
  kind?: string;
  group?: string;
};

export type GeneratedDiagramEdge = {
  from: string;
  to: string;
  label?: string;
};

export type GeneratedSequenceParticipant = {
  id: string;
  name: string;
  description?: string;
  kind?: string;
};

export type GeneratedSequenceMessage = {
  from: string;
  to: string;
  label: string;
  type?: string;
};

export type GeneratedDiagram = {
  type?: 'flowchart' | 'sequence' | 'mindmap';
  nodes?: GeneratedDiagramNode[];
  edges?: GeneratedDiagramEdge[];
  participants?: GeneratedSequenceParticipant[];
  messages?: GeneratedSequenceMessage[];
  root?: GeneratedMindmapNode;
};

const NODE_WIDTH = 300;
const NODE_HEIGHT = 128;
const GAP_X = 130;
const GAP_Y = 72;
const PARTICIPANT_WIDTH = 220;
const PARTICIPANT_HEIGHT = 74;
const PARTICIPANT_GAP = 110;
const MESSAGE_GAP_Y = 74;

const kindStyles: Record<string, { fill: string; stroke: string; text: string }> = {
  client: { fill: '#eff6ff', stroke: '#2563eb', text: '#172554' },
  gateway: { fill: '#fff7ed', stroke: '#ea580c', text: '#431407' },
  service: { fill: '#f8fafc', stroke: '#475569', text: '#0f172a' },
  database: { fill: '#ecfdf5', stroke: '#059669', text: '#064e3b' },
  cache: { fill: '#fefce8', stroke: '#ca8a04', text: '#422006' },
  queue: { fill: '#f0fdfa', stroke: '#0f766e', text: '#042f2e' },
  external: { fill: '#f5f3ff', stroke: '#7c3aed', text: '#2e1065' },
  risk: { fill: '#fff1f2', stroke: '#e11d48', text: '#4c0519' },
};

function getNodeStyle(kind?: string) {
  const normalized = kind?.toLowerCase().trim() || 'service';
  return kindStyles[normalized] || kindStyles.service;
}

function getConnectorColor(layout: AgentLayout) {
  if (layout === 'travel') return '#0891b2';
  if (layout === 'architecture') return '#7c3aed';
  return '#0f766e';
}

export function hasGeneratedDiagramContent(diagram?: GeneratedDiagram): diagram is GeneratedDiagram {
  if (!diagram) return false;
  if (diagram.type === 'mindmap' || diagram.root?.title) return Boolean(diagram.root?.title);
  if (diagram.nodes?.length) return true;
  return Boolean(diagram.participants?.length && diagram.messages?.length);
}

function groupNodesByGraphLevel(nodes: GeneratedDiagramNode[], edges: GeneratedDiagramEdge[]) {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const levels = new Map(nodes.map((node) => [node.id, 0]));
  const incoming = new Map(nodes.map((node) => [node.id, 0]));
  const outgoing = new Map(nodes.map((node) => [node.id, [] as string[]]));

  for (const edge of edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) continue;
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
    outgoing.get(edge.from)?.push(edge.to);
  }

  const queue = nodes.filter((node) => (incoming.get(node.id) ?? 0) === 0).map((node) => node.id);
  const visited = new Set<string>();

  while (queue.length) {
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
    nodes.forEach((node, index) => {
      if (!visited.has(node.id)) levels.set(node.id, Math.floor(index / 3));
    });
  }

  const grouped = new Map<number, GeneratedDiagramNode[]>();
  for (const node of nodes) {
    const level = Math.min(5, levels.get(node.id) ?? 0);
    grouped.set(level, [...(grouped.get(level) ?? []), node]);
  }

  return Array.from(grouped.entries())
    .sort(([a], [b]) => a - b)
    .map(([, levelNodes]) => levelNodes);
}

export function buildGeneratedDiagramShapes(diagram: GeneratedDiagram, name: string, layout: AgentLayout): BoardShape[] {
  if (diagram.type === 'mindmap' || (diagram.root && !diagram.nodes?.length && !diagram.participants?.length)) {
    if (!diagram.root) return [];
    return buildMindmapShapes(diagram.root, name);
  }

  if (diagram.type === 'sequence' || (diagram.participants?.length && diagram.messages?.length && !diagram.nodes?.length)) {
    return buildGeneratedSequenceShapes(diagram, name);
  }

  const nodes = (diagram.nodes ?? []).slice(0, 12);
  if (!nodes.length) return [];

  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = (diagram.edges ?? []).filter((edge) => nodeIds.has(edge.from) && nodeIds.has(edge.to) && edge.from !== edge.to).slice(0, 18);
  const levels = groupNodesByGraphLevel(nodes, edges);
  const totalWidth = levels.length * NODE_WIDTH + (levels.length - 1) * GAP_X;
  const startX = -totalWidth / 2;
  const positions = new Map<string, { x: number; y: number }>();

  levels.forEach((levelNodes, levelIndex) => {
    const levelHeight = levelNodes.length * NODE_HEIGHT + (levelNodes.length - 1) * GAP_Y;
    const startY = -levelHeight / 2;
    levelNodes.forEach((node, nodeIndex) => {
      positions.set(node.id, {
        x: startX + levelIndex * (NODE_WIDTH + GAP_X),
        y: startY + nodeIndex * (NODE_HEIGHT + GAP_Y),
      });
    });
  });

  const topY = Math.min(...Array.from(positions.values()).map((position) => position.y));
  const nodeShapes: BoardShape[] = nodes.map((node) => {
    const position = positions.get(node.id) ?? { x: 0, y: 0 };
    const style = getNodeStyle(node.kind);
    const text = `**${node.title}**${node.description ? `\n${node.description}` : ''}`;

    return {
      id: `diagram-node-${node.id}`,
      type: 'rectangle',
      x: position.x,
      y: position.y,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      fill: style.fill,
      stroke: style.stroke,
      strokeWidth: 2,
      opacity: 1,
      text,
      textColor: style.text,
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 18,
      textAlign: 'left',
      verticalAlign: 'middle',
    };
  });

  const connectorColor = getConnectorColor(layout);
  const edgeShapes: BoardShape[] = edges.map((edge, index) => {
    const from = positions.get(edge.from) ?? { x: 0, y: 0 };
    const to = positions.get(edge.to) ?? { x: 0, y: 0 };
    return {
      id: `diagram-edge-${index}`,
      type: 'connector',
      points: [from.x + NODE_WIDTH / 2, from.y + NODE_HEIGHT / 2, to.x + NODE_WIDTH / 2, to.y + NODE_HEIGHT / 2],
      stroke: connectorColor,
      strokeWidth: 3,
      routing: 'curve',
      lineStyle: 'solid',
      ...(edge.label?.trim() ? {
        label: edge.label.trim().slice(0, 60),
        fontSize: 15,
        textColor: '#334155',
        fontFamily: 'Inter, ui-sans-serif, system-ui',
      } : {}),

      startBindingId: `diagram-node-${edge.from}`,
      endBindingId: `diagram-node-${edge.to}`,
    };
  });

  return [
    {
      id: `generated-title-${Date.now()}`,
      type: 'text',
      x: startX,
      y: topY - 92,
      text: name,
      fill: '#0f172a',
      textColor: '#0f172a',
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 38,
    },
    ...nodeShapes,
    ...edgeShapes,
  ];
}

function buildGeneratedSequenceShapes(diagram: GeneratedDiagram, name: string): BoardShape[] {
  const participants = (diagram.participants ?? []).slice(0, 8);
  const participantIds = new Set(participants.map((participant) => participant.id));
  const messages = (diagram.messages ?? []).filter((message) => participantIds.has(message.from) && participantIds.has(message.to)).slice(0, 24);
  if (participants.length < 2 || !messages.length) return [];

  const totalWidth = participants.length * PARTICIPANT_WIDTH + (participants.length - 1) * PARTICIPANT_GAP;
  const startX = -totalWidth / 2;
  const headerY = -260;
  const lifelineTopY = headerY + PARTICIPANT_HEIGHT + 26;
  const messageStartY = lifelineTopY + 56;
  const lifelineBottomY = messageStartY + Math.max(1, messages.length - 1) * MESSAGE_GAP_Y + 100;
  const connectorColor = '#0f766e';
  const participantCenters = new Map<string, number>();

  const titleShape: BoardShape = {
    id: `generated-title-${Date.now()}`,
    type: 'text',
    x: startX,
    y: headerY - 112,
    text: name,
    fill: '#0f172a',
    textColor: '#0f172a',
    fontFamily: 'Inter, ui-sans-serif, system-ui',
    fontSize: 38,
  };

  const participantShapes: BoardShape[] = participants.map((participant, index) => {
    const x = startX + index * (PARTICIPANT_WIDTH + PARTICIPANT_GAP);
    const centerX = x + PARTICIPANT_WIDTH / 2;
    const style = getNodeStyle(participant.kind);
    participantCenters.set(participant.id, centerX);

    return {
      id: `sequence-participant-${participant.id}`,
      type: 'rectangle',
      x,
      y: headerY,
      width: PARTICIPANT_WIDTH,
      height: PARTICIPANT_HEIGHT,
      fill: style.fill,
      stroke: style.stroke,
      strokeWidth: 2,
      opacity: 1,
      text: `**${participant.name}**${participant.description ? `\n${participant.description}` : ''}`,
      textColor: style.text,
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 17,
      textAlign: 'center',
      verticalAlign: 'middle',
    };
  });

  const lifelineShapes: BoardShape[] = participants.map((participant) => {
    const x = participantCenters.get(participant.id) ?? 0;
    return {
      id: `sequence-lifeline-${participant.id}`,
      type: 'connector',
      points: [x, lifelineTopY, x, lifelineBottomY],
      stroke: '#94a3b8',
      strokeWidth: 2,
      routing: 'straight',
      lineStyle: 'dashed',
      arrowHead: 'none',
    };
  });

  const messageShapes = messages.flatMap((message, index): BoardShape[] => {
    const fromX = participantCenters.get(message.from) ?? 0;
    const toX = participantCenters.get(message.to) ?? 0;
    const y = messageStartY + index * MESSAGE_GAP_Y;
    const normalizedType = message.type?.toLowerCase().trim() ?? '';
    const isResponse = normalizedType.includes('response') || normalizedType.includes('return');
    const isAsync = normalizedType.includes('async');
    const stroke = isResponse ? '#64748b' : connectorColor;
    const lineStyle = isResponse || isAsync ? 'dashed' : 'solid';
    const labelX = message.from === message.to ? fromX + 22 : Math.min(fromX, toX) + 14;
    const label: BoardShape = {
      id: `sequence-message-label-${index}`,
      type: 'text',
      x: labelX,
      y: y - 32,
      text: message.label,
      fill: '#334155',
      textColor: '#334155',
      fontFamily: 'Inter, ui-sans-serif, system-ui',
      fontSize: 15,
    };

    const connector: BoardShape =
      message.from === message.to
        ? {
            id: `sequence-message-${index}`,
            type: 'connector',
            points: [fromX, y, fromX + 92, y, fromX + 92, y + 34, fromX, y + 34],
            stroke,
            strokeWidth: 2.5,
            routing: 'curve',
            lineStyle,
          }
        : {
            id: `sequence-message-${index}`,
            type: 'connector',
            points: [fromX, y, toX, y],
            stroke,
            strokeWidth: 2.5,
            routing: 'straight',
            lineStyle,
          };

    return [connector, label];
  });

  return [titleShape, ...lifelineShapes, ...participantShapes, ...messageShapes];
}
