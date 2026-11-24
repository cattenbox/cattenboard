import type { BoardShape, BoardStyle, ConnectorRouting, Point } from '@/types';
import type { ConnectorShape } from './canvasGeometry';
import { getPathMidpoint } from './connectorPath';

export const CONNECTOR_LABEL_MAX_WIDTH = 180;
export const CONNECTOR_LABEL_PADDING = 6;
export const CONNECTOR_LABEL_LINE_HEIGHT = 1.25;
export const CONNECTOR_LABEL_CORNER_RADIUS = 6;
// Matches the canvas CSS `--surface-subtle: #f7f8fa`; Konva cannot read CSS vars.
export const CONNECTOR_LABEL_BACKGROUND = '#f7f8fa';
export const DEFAULT_CONNECTOR_LABEL_FONT_SIZE = 16;
export const DEFAULT_CONNECTOR_LABEL_COLOR = '#334155';
export const DEFAULT_CONNECTOR_FONT_FAMILY = 'Inter, ui-sans-serif, system-ui';
/** Name used by PNG export to include the label in the connector's bounds. */
export const CONNECTOR_LABEL_NODE_NAME = 'connector-label';

export type ConnectorLabelStyle = { textColor: string; fontFamily: string; fontSize: number };

export function getConnectorLabelStyle(shape: ConnectorShape, defaults: BoardStyle): ConnectorLabelStyle {
  return {
    textColor: shape.textColor ?? defaults.textColor,
    fontFamily: shape.fontFamily ?? defaults.fontFamily,
    fontSize: shape.fontSize ?? defaults.fontSize,
  };
}

/** Text styling at creation time; existing labels keep their own typography, unlabelled imports use fixed fallbacks. */
export function getConnectorLabelEditorStyle(shape: ConnectorShape, defaults: BoardStyle): ConnectorLabelStyle {
  if (shape.fontSize !== undefined && shape.textColor !== undefined && shape.fontFamily !== undefined) {
    return { fontSize: shape.fontSize, textColor: shape.textColor, fontFamily: shape.fontFamily };
  }
  if ((shape.label ?? '').trim()) {
    return { fontSize: shape.fontSize ?? DEFAULT_CONNECTOR_LABEL_FONT_SIZE, textColor: shape.textColor ?? DEFAULT_CONNECTOR_LABEL_COLOR, fontFamily: shape.fontFamily ?? DEFAULT_CONNECTOR_FONT_FAMILY };
  }
  return getConnectorLabelStyle(shape, defaults);
}

export type ConnectorTextTarget = Pick<ConnectorShape, 'label' | 'fontSize' | 'textColor' | 'fontFamily'>;

export function withConnectorLabel(target: ConnectorTextTarget, text: string, defaults: ConnectorLabelStyle): ConnectorTextTarget {
  const label = text.trim();
  if (label) {
    return { ...target, label, fontSize: target.fontSize ?? defaults.fontSize, textColor: target.textColor ?? defaults.textColor, fontFamily: target.fontFamily ?? defaults.fontFamily };
  }
  const { label: _label, ...rest } = target;
  return rest;
}

export function applyTextToConnectorOrShape(shape: BoardShape, text: string, defaults: ConnectorLabelStyle): BoardShape | undefined {
  return shape.type === 'connector' ? (withConnectorLabel(shape, text, defaults) as ConnectorShape) : undefined;
}

export function getConnectorLabelEditorRect(
  center: Point,
  options: { scale: number; stagePosition: Point; fontSize: number },
): { x: number; y: number; width: number; height: number } {
  const width = Math.min(CONNECTOR_LABEL_MAX_WIDTH + CONNECTOR_LABEL_PADDING * 2, 560) * options.scale;
  const height = Math.max(72, options.fontSize * CONNECTOR_LABEL_LINE_HEIGHT + CONNECTOR_LABEL_PADDING * 2) * options.scale;
  return {
    x: center.x * options.scale + options.stagePosition.x - width / 2,
    y: center.y * options.scale + options.stagePosition.y - height / 2,
    width,
    height,
  };
}

export function getConnectorLabelCenter(points: number[], routing?: ConnectorRouting): Point {
  return getPathMidpoint(points, routing);
}

/** Conservative half-width/height around any possible label centre, for viewport culling only. */
export function getConnectorLabelExtent(shape: ConnectorShape): { x: number; y: number } | null {
  const label = shape.label?.trim();
  if (!label) return null;
  const fontSize = shape.fontSize ?? DEFAULT_CONNECTOR_LABEL_FONT_SIZE;
  const estimatedLines = label.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length * fontSize / CONNECTOR_LABEL_MAX_WIDTH)), 0);
  return {
    x: (CONNECTOR_LABEL_MAX_WIDTH + CONNECTOR_LABEL_PADDING * 2) / 2,
    y: (estimatedLines * fontSize * CONNECTOR_LABEL_LINE_HEIGHT + CONNECTOR_LABEL_PADDING * 2) / 2,
  };
}
