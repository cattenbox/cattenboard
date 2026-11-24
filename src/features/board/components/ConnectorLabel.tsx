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
  onHover: (id: string | undefined) => void;
};

/** Measures exactly as Konva wraps, keeping a tight background without estimating glyph widths. */
export const ConnectorLabel = memo(function ConnectorLabel({ connectorId, text, center, fontSize, textColor, fontFamily, onHover }: ConnectorLabelProps) {
  const resolvedFontSize = fontSize ?? DEFAULT_CONNECTOR_LABEL_FONT_SIZE;
  const resolvedFontFamily = fontFamily ?? DEFAULT_CONNECTOR_FONT_FAMILY;
  const layout = useMemo(() => {
    const probe = new Konva.Text({ text, fontSize: resolvedFontSize, fontFamily: resolvedFontFamily, lineHeight: CONNECTOR_LABEL_LINE_HEIGHT });
    const naturalWidth = probe.width();
    const width = Math.min(CONNECTOR_LABEL_MAX_WIDTH, Math.max(1, naturalWidth));
    probe.width(width);
    const result = { textWidth: width, contentWidth: width, height: probe.height() };
    probe.destroy();
    return result;
  }, [resolvedFontFamily, resolvedFontSize, text]);

  const boxWidth = layout.contentWidth + CONNECTOR_LABEL_PADDING * 2;
  const boxHeight = layout.height + CONNECTOR_LABEL_PADDING * 2;
  return (
    <Group
      id={`${connectorId}-label`}
      name={CONNECTOR_LABEL_NODE_NAME}
      x={center.x - boxWidth / 2}
      y={center.y - boxHeight / 2}


      onMouseEnter={() => onHover(connectorId)}
      onMouseLeave={() => onHover(undefined)}
    >
      <Rect width={boxWidth} height={boxHeight} fill={CONNECTOR_LABEL_BACKGROUND} cornerRadius={CONNECTOR_LABEL_CORNER_RADIUS} />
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
