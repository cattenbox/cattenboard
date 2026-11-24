import { describe, expect, test } from 'bun:test';
import { buildGeneratedDiagramShapes } from '../src/diagramGeneration';

describe('generated flowchart edge labels', () => {
  test('keeps a non-empty edge label on its connector', () => {
    const shapes = buildGeneratedDiagramShapes({ nodes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], edges: [{ from: 'a', to: 'b', label: ' Approved ' }] }, 'Flow', 'generic');
    expect(shapes.find((shape) => shape.id === 'diagram-edge-0')).toMatchObject({ type: 'connector', label: 'Approved', fontSize: 15, textColor: '#334155' });
  });

  test('does not create empty labels', () => {
    const shapes = buildGeneratedDiagramShapes({ nodes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], edges: [{ from: 'a', to: 'b', label: '  ' }] }, 'Flow', 'generic');
    expect(shapes.find((shape) => shape.id === 'diagram-edge-0')).not.toHaveProperty('label');
  });
});
