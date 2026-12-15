import { parseReference, type ResourceReference } from '../../../shared/resources';
import type { JSONContent } from '@tiptap/core';
import type { BoardShape, Point } from '@/types';
import { createId as defaultCreateId, getShapeBounds, getShapeCenter } from './canvasGeometry';

const ROW_BAND_TOLERANCE_PX = 60;
const CARD_WIDTH = 240;
const CARD_HEIGHT = 160;
const GRID_GAP_X = 48;
const GRID_GAP_Y = 48;

const STICKY_PALETTE = ['#fef08a', '#bae6fd', '#bbf7d0', '#fecdd3', '#ddd6fe', '#fed7aa'] as const;

type FrameShape = Extract<BoardShape, { type: 'frame' }>;
type ConnectorShape = Extract<BoardShape, { type: 'connector' }>;
type ContentShape = Exclude<BoardShape, { type: 'pen' | 'connector' | 'frame' | 'image' | 'video' }>;

function isFrameShape(shape: BoardShape): shape is FrameShape {
  return shape.type === 'frame';
}

function isConnectorShape(shape: BoardShape): shape is ConnectorShape {
  return shape.type === 'connector';
}

function isConvertibleContentShape(shape: BoardShape): shape is ContentShape {
  return (
    shape.type === 'sticky' ||
    shape.type === 'rectangle' ||
    shape.type === 'ellipse' ||
    shape.type === 'diamond' ||
    shape.type === 'text' ||
    shape.type === 'bookmark' ||
    shape.type === 'pdfPage' ||
    shape.type === 'resource' ||
    shape.type === 'article' ||
    shape.type === 'boardRef'
  );
}

function getShapePosition(shape: BoardShape): Point {
  if ('x' in shape && 'y' in shape) {
    return { x: shape.x, y: shape.y };
  }
  return { x: 0, y: 0 };
}

/**
 * Row-banded spatial reading-order sort:
 * clusters items whose top `y` coordinates fall within `tolerance` px of the band anchor,
 * then sorts each band strictly left-to-right (`x` ascending).
 */
export function sortShapesInReadingOrder<T extends BoardShape>(
  items: readonly T[],
  tolerance = ROW_BAND_TOLERANCE_PX,
): T[] {
  if (items.length <= 1) return [...items];

  const byY = [...items].sort((a, b) => {
    const posA = getShapePosition(a);
    const posB = getShapePosition(b);
    if (posA.y !== posB.y) return posA.y - posB.y;
    return posA.x - posB.x;
  });

  const bands: T[][] = [];
  let currentBand: T[] = [];
  let bandAnchorY = 0;

  for (const item of byY) {
    const { y } = getShapePosition(item);
    if (!currentBand.length) {
      currentBand = [item];
      bandAnchorY = y;
      continue;
    }

    if (Math.abs(y - bandAnchorY) <= tolerance) {
      currentBand.push(item);
    } else {
      bands.push(currentBand);
      currentBand = [item];
      bandAnchorY = y;
    }
  }

  if (currentBand.length) {
    bands.push(currentBand);
  }

  return bands.flatMap((band) =>
    band.sort((a, b) => {
      const posA = getShapePosition(a);
      const posB = getShapePosition(b);
      if (posA.x !== posB.x) return posA.x - posB.x;
      return posA.y - posB.y;
    }),
  );
}

function stripSimpleMarkdown(value: string): string {
  return value
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function getShortShapeLabel(shape: BoardShape): string {
  switch (shape.type) {
    case 'sticky':
    case 'text':
    case 'rectangle':
    case 'ellipse':
    case 'diamond': {
      const raw = (shape.text ?? '').trim();
      const firstLine = raw.split(/\r?\n/).find((line) => line.trim().length > 0) ?? '';
      return stripSimpleMarkdown(firstLine).slice(0, 80);
    }
    case 'bookmark':
      return (shape.title || shape.url).trim().slice(0, 80);
    case 'pdfPage':
      return `${shape.fileName} (p. ${shape.pageNumber})`.slice(0, 80);
    case 'resource':
    case 'article':
    case 'boardRef':
    case 'frame':
      return shape.title.trim().slice(0, 80);
    default:
      return '';
  }
}

type OutgoingEdgeInfo = {
  targetLabel: string;
  edgeLabel?: string;
};

function buildOutgoingEdgeMap(
  contextShapes: readonly BoardShape[],
  shapeById: ReadonlyMap<string, BoardShape>,
): Map<string, OutgoingEdgeInfo[]> {
  const map = new Map<string, OutgoingEdgeInfo[]>();

  for (const shape of contextShapes) {
    if (!isConnectorShape(shape)) continue;
    if (shape.arrowHead === 'none') continue;

    const pairs: Array<[string | undefined, string | undefined]> = [
      [shape.startBindingId, shape.endBindingId],
    ];
    if (shape.arrowHead === 'both') {
      pairs.push([shape.endBindingId, shape.startBindingId]);
    }

    for (const [fromId, toId] of pairs) {
      if (!fromId || !toId || fromId === toId) continue;
      const target = shapeById.get(toId);
      if (!target) continue;
      const targetLabel = getShortShapeLabel(target);
      if (!targetLabel) continue;

      const list = map.get(fromId) ?? [];
      const edgeLabel = shape.label?.trim() || undefined;
      if (!list.some((entry) => entry.targetLabel === targetLabel && entry.edgeLabel === edgeLabel)) {
        list.push({ targetLabel, edgeLabel });
        map.set(fromId, list);
      }
    }
  }

  return map;
}

function formatOutgoingEdgesSuffix(edges: readonly OutgoingEdgeInfo[] | undefined): string {
  if (!edges?.length) return '';
  const parts = edges.map((edge) =>
    edge.edgeLabel ? `-> ${edge.targetLabel} (${edge.edgeLabel})` : `-> ${edge.targetLabel}`,
  );
  return ` ${parts.join(', ')}`;
}

function parseInlineTextNodes(text: string): JSONContent[] {
  if (!text) return [];
  const nodes: JSONContent[] = [];
  const regex = /\*\*([^*]+)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: 'text', text: text.slice(lastIndex, match.index) });
    }
    nodes.push({
      type: 'text',
      text: match[1],
      marks: [{ type: 'bold' }],
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push({ type: 'text', text: text.slice(lastIndex) });
  }

  return nodes.length ? nodes : [{ type: 'text', text }];
}

function isShapeInsideFrame(shape: ContentShape, frame: FrameShape): boolean {
  if (shape.frameId === frame.id) return true;
  if (shape.frameId) return false;
  if ('width' in shape && 'height' in shape) {
    const center = getShapeCenter(shape);
    const bounds = getShapeBounds(frame);
    return (
      center.x >= bounds.left &&
      center.x <= bounds.right &&
      center.y >= bounds.top &&
      center.y <= bounds.bottom
    );
  }
  return (
    shape.x >= frame.x &&
    shape.x <= frame.x + frame.width &&
    shape.y >= frame.y &&
    shape.y <= frame.y + frame.height
  );
}

function convertShapeGroupToBlocks(
  shapes: readonly ContentShape[],
  outgoingEdges: ReadonlyMap<string, OutgoingEdgeInfo[]>,
  insideFrame: boolean,
): JSONContent[] {
  const blocks: JSONContent[] = [];
  let pendingStickyItems: JSONContent[] = [];

  const flushStickies = () => {
    if (!pendingStickyItems.length) return;
    blocks.push({
      type: 'bulletList',
      content: pendingStickyItems,
    });
    pendingStickyItems = [];
  };

  for (const shape of shapes) {
    const edgeSuffix = formatOutgoingEdgesSuffix(outgoingEdges.get(shape.id));

    if (shape.type === 'sticky') {
      const rawLines = shape.text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (!rawLines.length && !edgeSuffix) continue;

      const bulletStripped = rawLines.map((line) => line.replace(/^[-*•]\s+/, '').trim());
      const combined = `${bulletStripped.join(' — ')}${edgeSuffix}`.trim();
      if (combined) {
        pendingStickyItems.push({
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: parseInlineTextNodes(combined),
            },
          ],
        });
      }
      continue;
    }

    flushStickies();

    if (shape.type === 'bookmark') {
      const label = (shape.title || shape.url).trim();
      if (!label) continue;
      const content: JSONContent[] = [
        {
          type: 'text',
          text: label,
          marks: shape.url ? [{ type: 'link', attrs: { href: shape.url } }] : undefined,
        },
      ];
      const extra = [shape.description?.trim(), edgeSuffix.trim()].filter(Boolean).join(' ');
      if (extra) {
        content.push({ type: 'text', text: ` — ${extra}` });
      }
      blocks.push({ type: 'paragraph', content });
      continue;
    }

    if (shape.type === 'pdfPage') {
      const header = `${shape.fileName} (p. ${shape.pageNumber}/${shape.totalPages})`;
      const content: JSONContent[] = [
        { type: 'text', text: header, marks: [{ type: 'bold' }] },
      ];
      const excerpt = shape.excerptText.trim();
      const tail = [excerpt ? `: ${excerpt}` : '', edgeSuffix].join('');
      if (tail) {
        content.push({ type: 'text', text: tail });
      }
      blocks.push({ type: 'paragraph', content });
      continue;
    }

    if (shape.type === 'resource') {
      const ref = parseReference(shape);
      if (ref) blocks.push({ type: 'resourceEmbed', attrs: ref });
      continue;
    }
    if (shape.type === 'article' || shape.type === 'boardRef') {
      const title = shape.title.trim();
      if (!title) continue;
      const desc = shape.excerpt?.trim();
      const content: JSONContent[] = [{ type: 'text', text: title, marks: [{ type: 'bold' }] }];
      const tail = [desc ? ` — ${desc}` : '', edgeSuffix].join('');
      if (tail) content.push({ type: 'text', text: tail });
      blocks.push({ type: 'paragraph', content });
      continue;
    }

    const rawText = (shape.text ?? '').trim();
    if (!rawText && !edgeSuffix) continue;

    if (shape.type === 'text') {
      const headingMatch = rawText.match(/^(#{1,3})\s+(.+)$/);
      if (headingMatch || shape.fontSize >= 28) {
        const headingText = (headingMatch ? headingMatch[2] : rawText.replace(/\r?\n/g, ' ')).trim();
        const level = headingMatch
          ? Math.min(3, Math.max(1, headingMatch[1].length))
          : insideFrame
            ? 3
            : 2;
        blocks.push({
          type: 'heading',
          attrs: { level },
          content: parseInlineTextNodes(`${headingText}${edgeSuffix}`),
        });
        continue;
      }
    }

    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const bulletLines = lines.filter((line) => /^[-*•]\s+/.test(line));

    if (bulletLines.length > 0 && bulletLines.length === lines.length) {
      blocks.push({
        type: 'bulletList',
        content: bulletLines.map((line, idx) => {
          const itemText = line.replace(/^[-*•]\s+/, '').trim();
          const withEdges = idx === bulletLines.length - 1 ? `${itemText}${edgeSuffix}` : itemText;
          return {
            type: 'listItem',
            content: [{ type: 'paragraph', content: parseInlineTextNodes(withEdges) }],
          };
        }),
      });
      continue;
    }

    if (bulletLines.length > 0) {
      const leadLines = lines.filter((line) => !/^[-*•]\s+/.test(line));
      if (leadLines.length) {
        blocks.push({
          type: 'paragraph',
          content: parseInlineTextNodes(`${leadLines.join(' — ')}${edgeSuffix}`),
        });
      }
      blocks.push({
        type: 'bulletList',
        content: bulletLines.map((line) => ({
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: parseInlineTextNodes(line.replace(/^[-*•]\s+/, '').trim()),
            },
          ],
        })),
      });
      continue;
    }

    const paragraphBody = `${lines.join(' — ')}${edgeSuffix}`.trim();
    if (paragraphBody) {
      blocks.push({
        type: 'paragraph',
        content: parseInlineTextNodes(paragraphBody),
      });
    }
  }

  flushStickies();
  return blocks;
}

/**
 * Converts selected canvas shapes into structured TipTap `JSONContent[]` blocks.
 * Groups shapes by parent `frame` (emitting an `h2` per frame), sorts spatially in
 * row-banded reading order (~60px tolerance), and appends outgoing `-> Target` connector edges.
 */
export function shapesToArticleBlocks(
  shapes: BoardShape[],
  allShapes?: BoardShape[],
): JSONContent[] {
  if (!shapes.length) return [];

  const shapeById = new Map<string, BoardShape>();
  for (const shape of allShapes ?? []) {
    shapeById.set(shape.id, shape);
  }
  for (const shape of shapes) {
    shapeById.set(shape.id, shape);
  }
  const contextShapes = Array.from(shapeById.values());
  const outgoingEdges = buildOutgoingEdgeMap(contextShapes, shapeById);

  const selectedFrames = new Map<string, FrameShape>();
  const contentSet = new Map<string, ContentShape>();

  for (const shape of shapes) {
    if (isFrameShape(shape)) {
      selectedFrames.set(shape.id, shape);
    } else if (isConvertibleContentShape(shape)) {
      contentSet.set(shape.id, shape);
    }
  }

  // If a frame was selected directly, pull in its child shapes from contextShapes when not already included.
  if (selectedFrames.size > 0 && allShapes?.length) {
    for (const frame of selectedFrames.values()) {
      for (const candidate of allShapes) {
        if (isConvertibleContentShape(candidate) && isShapeInsideFrame(candidate, frame)) {
          contentSet.set(candidate.id, candidate);
        }
      }
    }
  }

  // Also include parent frames from contextShapes when selected shapes carry a `frameId`.
  for (const contentShape of contentSet.values()) {
    if (contentShape.frameId) {
      const parent = shapeById.get(contentShape.frameId);
      if (parent && isFrameShape(parent)) {
        selectedFrames.set(parent.id, parent);
      }
    }
  }

  const orderedFrames = sortShapesInReadingOrder(Array.from(selectedFrames.values())).sort((a, b) => {
    if (typeof a.order === 'number' && typeof b.order === 'number' && a.order !== b.order) {
      return a.order - b.order;
    }
    return 0;
  });

  const frameBuckets = new Map<string, ContentShape[]>();
  for (const frame of orderedFrames) {
    frameBuckets.set(frame.id, []);
  }
  const unframed: ContentShape[] = [];

  for (const contentShape of contentSet.values()) {
    let matchedFrameId: string | undefined;
    if (contentShape.frameId && frameBuckets.has(contentShape.frameId)) {
      matchedFrameId = contentShape.frameId;
    } else {
      const containing = orderedFrames.find((frame) => isShapeInsideFrame(contentShape, frame));
      matchedFrameId = containing?.id;
    }

    if (matchedFrameId) {
      frameBuckets.get(matchedFrameId)!.push(contentShape);
    } else {
      unframed.push(contentShape);
    }
  }

  const blocks: JSONContent[] = [];

  for (const frame of orderedFrames) {
    const children = sortShapesInReadingOrder(frameBuckets.get(frame.id) ?? []);
    const frameTitle = frame.title.trim() || 'Frame';
    blocks.push({
      type: 'heading',
      attrs: { level: 2 },
      content: [{ type: 'text', text: frameTitle }],
    });
    blocks.push(...convertShapeGroupToBlocks(children, outgoingEdges, true));
  }

  if (unframed.length > 0) {
    const sortedUnframed = sortShapesInReadingOrder(unframed);
    blocks.push(...convertShapeGroupToBlocks(sortedUnframed, outgoingEdges, false));
  }

  return blocks;
}

type CardSeed = { kind: 'resource'; ref: ResourceReference; sequenceGroup?: never } | {
  kind: 'sticky' | 'rectangle';
  text: string;
  sequenceGroup?: number;
  isHeading?: boolean;
};

function extractPlainTextFromNode(node: JSONContent): string {
  if (typeof node.text === 'string') {
    const isBold = node.marks?.some((mark) => mark.type === 'bold');
    return isBold ? `**${node.text}**` : node.text;
  }
  if (node.type === 'hardBreak') return '\n';
  if (!node.content?.length) return '';

  const separator =
    node.type === 'doc' ||
    node.type === 'listItem' ||
    node.type === 'blockquote' ||
    node.type === 'tableRow'
      ? '\n'
      : '';
  return node.content.map(extractPlainTextFromNode).filter(Boolean).join(separator);
}

function collectCardSeeds(blocks: readonly JSONContent[]): CardSeed[] {
  const seeds: CardSeed[] = [];
  let sequenceCounter = 0;

  const visit = (block: JSONContent) => {
    if (!block) return;

    if (block.type === 'resourceEmbed') {
      const ref = parseReference(block.attrs);
      if (ref) seeds.push({ kind: 'resource', ref });
      return;
    }
    if (block.type === 'doc') {
      block.content?.forEach(visit);
      return;
    }

    if (block.type === 'heading') {
      const text = extractPlainTextFromNode(block).trim();
      if (text) {
        const clean = stripSimpleMarkdown(text);
        seeds.push({ kind: 'rectangle', text: `**${clean}**`, isHeading: true });
      }
      return;
    }

    if (block.type === 'bulletList') {
      for (const item of block.content ?? []) {
        const text = extractPlainTextFromNode(item).trim();
        if (text) {
          seeds.push({ kind: 'sticky', text });
        }
      }
      return;
    }

    if (block.type === 'orderedList') {
      sequenceCounter += 1;
      const currentSequence = sequenceCounter;
      const start = typeof block.attrs?.start === 'number' ? block.attrs.start : 1;
      (block.content ?? []).forEach((item, index) => {
        const text = extractPlainTextFromNode(item).trim();
        if (text) {
          seeds.push({
            kind: 'rectangle',
            text: `**${start + index}.** ${text}`,
            sequenceGroup: currentSequence,
          });
        }
      });
      return;
    }

    if (block.type === 'table') {
      for (const row of block.content ?? []) {
        const cells = (row.content ?? [])
          .map((cell) => extractPlainTextFromNode(cell).replace(/\s+/g, ' ').trim())
          .filter(Boolean);
        if (cells.length) {
          seeds.push({ kind: 'rectangle', text: cells.join(' | ') });
        }
      }
      return;
    }

    if (block.type === 'codeBlock') {
      const text = extractPlainTextFromNode(block).trim();
      if (text) {
        seeds.push({ kind: 'rectangle', text });
      }
      return;
    }

    const text = extractPlainTextFromNode(block).trim();
    if (!text) return;

    // If a single plain-text block has multiple distinct non-empty lines, split lines cleanly when >1 line and no markdown block wrapper
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (lines.length > 1 && blocks.length === 1) {
      const allNumbered = lines.every((line) => /^\d+[.)]\s+/.test(line));
      if (allNumbered) {
        sequenceCounter += 1;
        const seq = sequenceCounter;
        lines.forEach((line) => {
          seeds.push({ kind: 'rectangle', text: line, sequenceGroup: seq });
        });
        return;
      }
      for (const line of lines) {
        seeds.push({
          kind: 'sticky',
          text: line.replace(/^[-*•]\s+/, ''),
        });
      }
      return;
    }

    seeds.push({
      kind: block.type === 'blockquote' || block.type === 'callout' || text.length <= 160 ? 'sticky' : 'rectangle',
      text,
    });
  };

  blocks.forEach(visit);
  return seeds;
}

/**
 * Converts selected TipTap blocks (or plain text lines) into a multi-column grid of
 * `sticky` / `rectangle` shapes centered around `center`, connected sequentially if `orderedList`.
 */
export function articleBlocksToBoardShapes(
  blocks: JSONContent[],
  center: Point,
  createId: (prefix: string) => string = defaultCreateId,
): BoardShape[] {
  const seeds = collectCardSeeds(blocks);
  if (!seeds.length) return [];

  const count = seeds.length;
  const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const actualCols = Math.min(count, cols);

  const totalWidth = actualCols * CARD_WIDTH + (actualCols - 1) * GRID_GAP_X;
  const totalHeight = rows * CARD_HEIGHT + (rows - 1) * GRID_GAP_Y;
  const startX = center.x - totalWidth / 2;
  const startY = center.y - totalHeight / 2;

  const nodeShapes: BoardShape[] = [];
  const connectors: BoardShape[] = [];
  let stickyColorIndex = 0;

  const placedItems: Array<{ id: string; centerX: number; centerY: number; sequenceGroup?: number }> = [];

  seeds.forEach((seed, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    const x = startX + col * (CARD_WIDTH + GRID_GAP_X);
    const y = startY + row * (CARD_HEIGHT + GRID_GAP_Y);
    const id = createId(seed.kind);

    placedItems.push({
      id,
      centerX: x + CARD_WIDTH / 2,
      centerY: y + CARD_HEIGHT / 2,
      sequenceGroup: seed.sequenceGroup,
    });

    if (seed.kind === 'resource') {
      nodeShapes.push({ id, type: 'resource', ...seed.ref, x, y, width: CARD_WIDTH, height: CARD_HEIGHT });
    } else if (seed.kind === 'sticky') {
      const fill = STICKY_PALETTE[stickyColorIndex % STICKY_PALETTE.length];
      stickyColorIndex += 1;
      nodeShapes.push({
        id,
        type: 'sticky',
        x,
        y,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        fill,
        opacity: 1,
        text: seed.text,
        textColor: '#1e293b',
        fontFamily: 'Inter, ui-sans-serif, system-ui',
        fontSize: 18,
        textAlign: 'left',
        verticalAlign: 'top',
      });
    } else {
      nodeShapes.push({
        id,
        type: 'rectangle',
        x,
        y,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        fill: seed.isHeading ? '#eff6ff' : '#f8fafc',
        stroke: seed.isHeading ? '#2563eb' : '#475569',
        strokeWidth: 2,
        opacity: 1,
        text: seed.text,
        textColor: seed.isHeading ? '#172554' : '#0f172a',
        fontFamily: 'Inter, ui-sans-serif, system-ui',
        fontSize: seed.isHeading ? 20 : 17,
        textAlign: seed.isHeading ? 'center' : 'left',
        verticalAlign: 'middle',
      });
    }
  });

  for (let i = 0; i < placedItems.length - 1; i += 1) {
    const current = placedItems[i];
    const next = placedItems[i + 1];
    if (
      current.sequenceGroup !== undefined &&
      current.sequenceGroup === next.sequenceGroup
    ) {
      connectors.push({
        id: createId('connector'),
        type: 'connector',
        points: [current.centerX, current.centerY, next.centerX, next.centerY],
        stroke: '#2563eb',
        strokeWidth: 2.5,
        routing: 'curve',
        lineStyle: 'solid',
        arrowHead: 'end',
        startBindingId: current.id,
        endBindingId: next.id,
      });
    }
  }

  return [...nodeShapes, ...connectors];
}
