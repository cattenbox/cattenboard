import type { BoardShape } from '@/types';
import { getShapeBounds, getShapeCenter, hasBounds } from './canvasGeometry';

type FrameShape = Extract<BoardShape, { type: 'frame' }>;
type ConnectorShape = Extract<BoardShape, { type: 'connector' }>;

function escapeMermaidText(raw: string): string {
  return raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\r?\n/g, '<br/>')
    .replace(/"/g, "'")
    .trim();
}

function escapeEdgeLabel(raw: string): string {
  return raw
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '/')
    .trim();
}

function getNodeLabel(shape: BoardShape): string {
  switch (shape.type) {
    case 'rectangle':
    case 'ellipse':
    case 'diamond':
    case 'sticky':
    case 'text':
      return escapeMermaidText(shape.text ?? '') || shape.type;
    case 'bookmark':
      return escapeMermaidText(shape.title || shape.url) || 'Bookmark';
    case 'pdfPage':
      return escapeMermaidText(`${shape.fileName} p.${shape.pageNumber}`);
    case 'resource':
    case 'article':
    case 'boardRef':
      return escapeMermaidText(shape.title) || shape.type;
    default:
      return '';
  }
}

function formatMermaidNode(mermaidId: string, shape: BoardShape): string {
  const label = getNodeLabel(shape);
  if (shape.type === 'diamond') {
    return `${mermaidId}{"${label}"}`;
  }
  if (shape.type === 'ellipse') {
    return `${mermaidId}(("${label}"))`;
  }
  if (shape.type === 'sticky') {
    return `${mermaidId}("${label}")`;
  }
  return `${mermaidId}["${label}"]`;
}

function formatMermaidConnector(
  fromMermaidId: string,
  toMermaidId: string,
  connector: ConnectorShape,
): string {
  const dashed = connector.lineStyle === 'dashed' || connector.lineStyle === 'dotted';
  const arrowHead = connector.arrowHead ?? 'end';

  let arrowOp: string;
  if (dashed) {
    arrowOp = arrowHead === 'none' ? '-.-' : '-.->';
  } else if (arrowHead === 'none') {
    arrowOp = '---';
  } else if (arrowHead === 'both') {
    arrowOp = '<-->';
  } else {
    arrowOp = '-->';
  }

  const label = connector.label ? escapeEdgeLabel(connector.label) : '';
  if (label) {
    return `${fromMermaidId} ${arrowOp}|${label}| ${toMermaidId}`;
  }
  return `${fromMermaidId} ${arrowOp} ${toMermaidId}`;
}

function isInsideFrame(shape: BoardShape, frame: FrameShape): boolean {
  if (shape.frameId === frame.id) return true;
  if (shape.frameId) return false;
  if (hasBounds(shape)) {
    const c = getShapeCenter(shape);
    const fb = getShapeBounds(frame);
    return c.x >= fb.left && c.x <= fb.right && c.y >= fb.top && c.y <= fb.bottom;
  }
  if ('x' in shape && 'y' in shape) {
    return (
      shape.x >= frame.x &&
      shape.x <= frame.x + frame.width &&
      shape.y >= frame.y &&
      shape.y <= frame.y + frame.height
    );
  }
  return false;
}

/**
 * Exports board frames (`subgraph`), bounded/text nodes, and connectors into clean `flowchart TD` Mermaid syntax.
 */
export function shapesToMermaid(shapes: BoardShape[]): string {
  const frames = shapes.filter((s): s is FrameShape => s.type === 'frame');
  const exportableNodes = shapes.filter(
    (s) =>
      s.type === 'rectangle' ||
      s.type === 'ellipse' ||
      s.type === 'diamond' ||
      s.type === 'sticky' ||
      s.type === 'text' ||
      s.type === 'bookmark' ||
      s.type === 'pdfPage' ||
      s.type === 'resource' ||
      s.type === 'article' ||
      s.type === 'boardRef',
  );
  const connectors = shapes.filter((s): s is ConnectorShape => s.type === 'connector');

  if (!exportableNodes.length && !frames.length) {
    return 'flowchart TD';
  }

  const idMap = new Map<string, string>();
  exportableNodes.forEach((node, idx) => {
    idMap.set(node.id, `N${idx + 1}`);
  });

  const frameBuckets = new Map<string, BoardShape[]>();
  frames.forEach((frame) => frameBuckets.set(frame.id, []));
  const unframedNodes: BoardShape[] = [];

  for (const node of exportableNodes) {
    let targetFrameId: string | undefined;
    if (node.frameId && frameBuckets.has(node.frameId)) {
      targetFrameId = node.frameId;
    } else {
      targetFrameId = frames.find((frame) => isInsideFrame(node, frame))?.id;
    }

    if (targetFrameId) {
      frameBuckets.get(targetFrameId)!.push(node);
    } else {
      unframedNodes.push(node);
    }
  }

  const lines: string[] = ['flowchart TD'];

  frames.forEach((frame, idx) => {
    const sgId = `SG${idx + 1}`;
    const sgTitle = escapeMermaidText(frame.title || `Frame ${idx + 1}`);
    lines.push(`  subgraph ${sgId} ["${sgTitle}"]`);
    const members = frameBuckets.get(frame.id) ?? [];
    for (const member of members) {
      const mId = idMap.get(member.id)!;
      lines.push(`    ${formatMermaidNode(mId, member)}`);
    }
    lines.push('  end');
  });

  for (const node of unframedNodes) {
    const mId = idMap.get(node.id)!;
    lines.push(`  ${formatMermaidNode(mId, node)}`);
  }

  for (const connector of connectors) {
    const fromId = connector.startBindingId ? idMap.get(connector.startBindingId) : undefined;
    const toId = connector.endBindingId ? idMap.get(connector.endBindingId) : undefined;
    if (!fromId || !toId) continue;
    lines.push(`  ${formatMermaidConnector(fromId, toId, connector)}`);
  }

  return lines.join('\n');
}
