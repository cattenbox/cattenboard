import type { BoardShape } from './types';
import type { Messages } from './i18n';

export function createSeedShapes(t: Messages): BoardShape[] {
  return [
    {
      id: 'sticky-1',
      type: 'sticky',
      x: -280,
      y: -140,
      width: 190,
      height: 132,
      fill: '#fde68a',
      text: t.seedSticky,
    },
    {
      id: 'rect-1',
      type: 'rectangle',
      x: 30,
      y: -110,
      width: 210,
      height: 118,
      fill: '#e0f2fe',
      stroke: '#0284c7',
      strokeWidth: 3,
      opacity: 1,
    },
    {
      id: 'ellipse-1',
      type: 'ellipse',
      x: 330,
      y: -80,
      width: 154,
      height: 154,
      fill: '#ecfccb',
      stroke: '#65a30d',
      strokeWidth: 3,
      opacity: 1,
    },
    {
      id: 'connector-1',
      type: 'connector',
      points: [242, -50, 330, -8],
      stroke: '#475569',
      strokeWidth: 3,
    },
    {
      id: 'pen-1',
      type: 'pen',
      points: [-316, 118, -260, 84, -214, 124, -164, 82, -104, 120],
      stroke: '#2563eb',
      strokeWidth: 5,
    },
    {
      id: 'text-1',
      type: 'text',
      x: 18,
      y: 68,
      text: t.seedText,
      fill: '#0f172a',
      fontSize: 28,
    },
  ];
}

export const colors = ['#ffffff', '#fde68a', '#e0f2fe', '#dcfce7', '#fee2e2', '#ede9fe'];
