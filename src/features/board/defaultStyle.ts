import type { BoardStyle } from '@/types';

export const DEFAULT_BOARD_STYLE: BoardStyle = {
  fill: '#e0f2fe',
  stroke: '#0284c7',
  strokeWidth: 3,
  opacity: 1,
  textColor: '#334155',
  fontFamily: 'Inter, ui-sans-serif, system-ui',
  fontSize: 26,
  connectorRouting: 'straight',
  lineStyle: 'solid',
  connectorArrowHead: 'end',
  textAlign: 'left',
  verticalAlign: 'top',
  sharpCorners: false,
};
