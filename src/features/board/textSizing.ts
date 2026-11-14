import type { BoardShape } from '@/types';
import type { MarkdownBlock } from './types';

export function stripInlineMarkdown(text: string) {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
}

export function parseMarkdown(text: string, baseFontSize: number, fill: string): MarkdownBlock[] {
  return text.split('\n').map((line) => {
    const raw = line.trimEnd();
    const bold = /\*\*[^*]+\*\*|__[^_]+__/.test(raw);
    const italic = /(^|[^*])\*[^*]+\*|(^|[^_])_[^_]+_/.test(raw);
    const code = /`[^`]+`/.test(raw);
    const heading = raw.match(/^(#{1,3})\s+(.+)$/);
    const task = raw.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    const unordered = raw.match(/^[-*+]\s+(.+)$/);
    const ordered = raw.match(/^(\d+\.)\s+(.+)$/);
    const quote = raw.match(/^>\s*(.+)$/);

    if (!raw.trim()) {
      return { text: ' ', fontSize: baseFontSize, fontStyle: 'normal', fill, indent: 0, lineHeight: 1.15 };
    }

    if (heading) {
      const level = heading[1].length;
      return {
        text: stripInlineMarkdown(heading[2]),
        fontSize: Math.round(baseFontSize * (level === 1 ? 1.42 : level === 2 ? 1.22 : 1.08)),
        fontStyle: 'bold',
        fill,
        indent: 0,
        lineHeight: 1.15,
      };
    }

    if (task) {
      return {
        text: `${task[1].toLowerCase() === 'x' ? '☑' : '☐'} ${stripInlineMarkdown(task[2])}`,
        fontSize: baseFontSize,
        fontStyle: bold ? 'bold' : italic ? 'italic' : 'normal',
        fill,
        indent: 8,
        lineHeight: 1.22,
      };
    }

    if (unordered) {
      return {
        text: `• ${stripInlineMarkdown(unordered[1])}`,
        fontSize: baseFontSize,
        fontStyle: bold ? 'bold' : italic ? 'italic' : 'normal',
        fill,
        indent: 8,
        lineHeight: 1.22,
      };
    }

    if (ordered) {
      return {
        text: `${ordered[1]} ${stripInlineMarkdown(ordered[2])}`,
        fontSize: baseFontSize,
        fontStyle: bold ? 'bold' : italic ? 'italic' : 'normal',
        fill,
        indent: 8,
        lineHeight: 1.22,
      };
    }

    if (quote) {
      return {
        text: stripInlineMarkdown(quote[1]),
        fontSize: baseFontSize,
        fontStyle: italic ? 'italic' : 'normal',
        fill: '#64748b',
        indent: 12,
        lineHeight: 1.22,
        quote: true,
      };
    }

    return {
      text: stripInlineMarkdown(raw),
      fontSize: baseFontSize,
      fontStyle: code ? 'normal' : bold ? 'bold' : italic ? 'italic' : 'normal',
      fill,
      indent: 0,
      lineHeight: 1.2,
      code,
    };
  });
}

// CJK characters render close to a full em wide, unlike latin glyphs.
const CJK_CHAR_PATTERN = new RegExp(
  '[\\u1100-\\u11ff\\u2e80-\\u303f\\u3040-\\u30ff\\u3130-\\u318f\\u31c0-\\u9fff\\ua960-\\ua97f\\uac00-\\ud7ff\\uf900-\\ufaff\\ufe30-\\ufe4f\\uff00-\\uff60\\uffe0-\\uffe6]',
  'g',
);

export function estimateBlockHeight(block: MarkdownBlock, width: number) {
  const cjkCount = (block.text.match(CJK_CHAR_PATTERN) ?? []).length;
  const otherCount = block.text.length - cjkCount;
  const otherCharWidth = block.fontSize * (block.code ? 0.62 : 0.54);
  const estimatedTextWidth = cjkCount * block.fontSize + otherCount * otherCharWidth;
  const availableWidth = Math.max(40, width - block.indent);
  const estimatedLines = Math.max(1, Math.ceil(estimatedTextWidth / availableWidth));
  return estimatedLines * block.fontSize * block.lineHeight + 4;
}

export function estimateMarkdownTextHeight(text: string, width: number, baseFontSize: number, fill = '#334155') {
  return parseMarkdown(text, baseFontSize, fill)
    .map((block) => estimateBlockHeight(block, width))
    .reduce((sum, value) => sum + value, 0);
}

function getTextContentWidth(shape: Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' | 'sticky' }>) {
  // A diamond's text sits in the middle half of its width.
  if (shape.type === 'diamond') return Math.max(40, Math.abs(shape.width) / 2);
  const horizontalPadding = shape.type === 'ellipse' ? 44 : shape.type === 'sticky' ? 36 : 32;
  return Math.max(40, Math.abs(shape.width) - horizontalPadding);
}

function getTextVerticalPadding(shape: Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' | 'sticky' }>) {
  return shape.type === 'sticky' ? 36 : 32;
}

function expandSignedDimension(current: number, required: number) {
  const sign = current < 0 ? -1 : 1;
  return sign * Math.max(Math.abs(current), required);
}

export function getAutoExpandedTextHeight(shape: Extract<BoardShape, { type: 'rectangle' | 'ellipse' | 'diamond' | 'sticky' }>, text: string) {
  const fontSize = shape.fontSize ?? 18;
  const textColor = shape.textColor ?? '#334155';
  const contentHeight = estimateMarkdownTextHeight(text, getTextContentWidth(shape), fontSize, textColor);
  // ...and in the middle half of its height.
  if (shape.type === 'diamond') return Math.ceil(contentHeight * 2);
  return Math.ceil(contentHeight + getTextVerticalPadding(shape));
}

export function updateShapeTextAndAutoHeight(shape: BoardShape, text: string, minHeight?: number): BoardShape {
  if (shape.type === 'text') {
    return { ...shape, text };
  }

  if (shape.type === 'rectangle' || shape.type === 'ellipse' || shape.type === 'diamond' || shape.type === 'sticky') {
    const requiredHeight = getAutoExpandedTextHeight(shape, text);
    const resolvedMin = minHeight !== undefined ? Math.abs(minHeight) : Math.abs(shape.height);
    const sign = shape.height < 0 ? -1 : 1;
    return {
      ...shape,
      text,
      height: sign * Math.max(resolvedMin, requiredHeight),
    };
  }

  return shape;
}
