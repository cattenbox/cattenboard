import { describe, expect, test } from 'bun:test';
import { applyTextToConnectorOrShape, getConnectorLabelEditorRect, getConnectorLabelExtent, withConnectorLabel } from '../src/features/board/connectorLabel';
import type { BoardShape } from '../src/types';

const defaults = { fontSize: 26, textColor: '#334155', fontFamily: 'Inter, ui-sans-serif, system-ui' };
const connector: BoardShape = { id: 'c', type: 'connector', points: [0, 0, 100, 0], stroke: '#000', strokeWidth: 2 };

describe('connector labels', () => {
  test('new text stores a trimmed label and stamps typography', () => {
    expect(withConnectorLabel({}, '  Approved  ', defaults)).toEqual({ label: 'Approved', ...defaults });
  });
  test('blank text removes only the label and preserves custom typography', () => {
    expect(withConnectorLabel({ label: 'Old', fontSize: 13, textColor: '#123', fontFamily: 'Georgia' }, ' \n', defaults)).toEqual({ fontSize: 13, textColor: '#123', fontFamily: 'Georgia' });
  });
  test('existing custom typography is not overwritten', () => {
    expect(withConnectorLabel({ fontSize: 14 }, 'Next', defaults).fontSize).toBe(14);
  });
  test('non-connectors are left to the existing text pipeline', () => {
    const rectangle: BoardShape = { id: 'r', type: 'rectangle', x: 0, y: 0, width: 10, height: 10, fill: '#fff', stroke: '#000', strokeWidth: 1, opacity: 1 };
    expect(applyTextToConnectorOrShape(rectangle, 'x', defaults)).toBeUndefined();
    expect(applyTextToConnectorOrShape(connector, 'Yes', defaults)).toMatchObject({ label: 'Yes' });
  });
  test('editor rect is scaled and centred on the label midpoint', () => {
    expect(getConnectorLabelEditorRect({ x: 100, y: 50 }, { scale: 2, stagePosition: { x: 10, y: 20 }, fontSize: 16 })).toEqual({ x: 18, y: 48, width: 384, height: 144 });
  });
  test('culling extent is absent without a label and generous with one', () => {
    expect(getConnectorLabelExtent(connector)).toBeNull();
    const extent = getConnectorLabelExtent({ ...connector, label: 'A rather long label'.repeat(30) })!;
    expect(extent.x).toBeGreaterThan(90);
    expect(extent.y).toBeGreaterThan(100);
  });
});
