import { Group, Rect, Text } from 'react-konva';
import type { TextHorizontalAlign, TextVerticalAlign } from '@/types';
import type { MarkdownBlock } from '../types';

function stripInlineMarkdown(text: string) {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1');
}

function parseMarkdown(text: string, baseFontSize: number, fill: string): MarkdownBlock[] {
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

function estimateBlockHeight(block: MarkdownBlock, width: number) {
  const averageCharWidth = block.fontSize * (block.code ? 0.62 : 0.54);
  const availableWidth = Math.max(40, width - block.indent);
  const estimatedLines = Math.max(1, Math.ceil((block.text.length * averageCharWidth) / availableWidth));
  return estimatedLines * block.fontSize * block.lineHeight + 4;
}

export function MarkdownText({
  text,
  x,
  y,
  width,
  baseFontSize,
  fill,
  fontFamily,
  align = 'left',
  verticalAlign = 'top',
  height,
}: {
  text: string;
  x: number;
  y: number;
  width: number;
  baseFontSize: number;
  fill: string;
  fontFamily?: string;
  align?: TextHorizontalAlign;
  verticalAlign?: TextVerticalAlign;
  height?: number;
}) {
  const blocks = parseMarkdown(text, baseFontSize, fill);
  const blockHeights = blocks.map((block) => estimateBlockHeight(block, width));
  const totalHeight = blockHeights.reduce((sum, value) => sum + value, 0);
  let cursorY = height && verticalAlign === 'middle' ? Math.max(0, (height - totalHeight) / 2) : height && verticalAlign === 'bottom' ? Math.max(0, height - totalHeight) : 0;

  return (
    <Group x={x} y={y}>
      {blocks.map((block, index) => {
        const blockY = cursorY;
        const blockHeight = blockHeights[index];
        cursorY += blockHeight;

        return (
          <Group key={`${index}-${block.text}`} y={blockY}>
            {block.quote ? <Rect x={0} y={2} width={3} height={Math.max(18, blockHeight - 8)} fill="#94a3b8" cornerRadius={2} /> : null}
            {block.code ? <Rect x={block.indent - 2} y={0} width={Math.min(width, block.text.length * block.fontSize * 0.64 + 12)} height={block.fontSize * 1.42} fill="#e2e8f0" cornerRadius={5} /> : null}
            <Text
              x={block.indent + (block.quote ? 8 : 0)}
              y={0}
              width={width - block.indent}
              text={block.text}
              align={align}
              fontFamily={block.code ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : fontFamily ?? 'Inter, ui-sans-serif, system-ui'}
              fontSize={block.fontSize}
              fontStyle={block.fontStyle}
              lineHeight={block.lineHeight}
              fill={block.fill}
              wrap="word"
            />
          </Group>
        );
      })}
    </Group>
  );
}
