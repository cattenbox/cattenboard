import { memo, useMemo } from 'react';
import { Group, Rect, Text } from 'react-konva';
import type { TextHorizontalAlign, TextVerticalAlign } from '@/types';
import { estimateBlockHeight, parseMarkdown } from '../textSizing';

export const MarkdownText = memo(function MarkdownText({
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
  const blocks = useMemo(() => parseMarkdown(text, baseFontSize, fill), [text, baseFontSize, fill]);
  const blockHeights = useMemo(() => blocks.map((block) => estimateBlockHeight(block, width)), [blocks, width]);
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
});
