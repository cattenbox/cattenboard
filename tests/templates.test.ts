import { describe, expect, test } from 'bun:test';
import { getShapeBounds, hasBounds } from '../src/features/board/canvasGeometry';
import { getBoardTemplates } from '../src/features/templates/templateCatalog';
import type { BoardShape, Language } from '../src/types';

const EXPECTED_IDS = [
  'prd-flow',
  'paper-reading',
  'arch-review',
  'cornell-notes',
  'affinity-brainstorm',
  'travel-itinerary',
];

function shapesOverlap(a: BoardShape, b: BoardShape): boolean {
  if (!hasBounds(a) || !hasBounds(b)) return false;
  const ba = getShapeBounds(a);
  const bb = getShapeBounds(b);
  return ba.left < bb.right && ba.right > bb.left && ba.top < bb.bottom && ba.bottom > bb.top;
}

describe('bilingual template catalog', () => {
  for (const language of ['en', 'zh'] as Language[]) {
    test(`provides all 6 valid non-overlapping templates with paired articles (${language})`, () => {
      const templates = getBoardTemplates(language);
      expect(templates.map((t) => t.id)).toEqual(EXPECTED_IDS);

      for (const template of templates) {
        expect(template.title.trim().length).toBeGreaterThan(0);
        expect(template.description.trim().length).toBeGreaterThan(0);
        expect(template.boardName.trim().length).toBeGreaterThan(0);
        expect(template.pairedArticle.title.trim().length).toBeGreaterThan(0);
        expect(template.pairedArticle.markdown.trim().length).toBeGreaterThan(60);

        // Unique shape IDs inside each template
        const shapeIds = template.shapes.map((s) => s.id);
        expect(new Set(shapeIds).size).toBe(shapeIds.length);

        const frames = template.shapes.filter((s) => s.type === 'frame');
        const nodes = template.shapes.filter((s) => s.type !== 'frame' && hasBounds(s));
        const connectors = template.shapes.filter(
          (s): s is Extract<BoardShape, { type: 'connector' }> => s.type === 'connector',
        );

        expect(frames.length).toBeGreaterThanOrEqual(2);
        expect(nodes.length).toBeGreaterThanOrEqual(4);
        expect(connectors.length).toBeGreaterThanOrEqual(2);

        // Zero frame-to-frame overlaps
        for (let i = 0; i < frames.length; i += 1) {
          for (let j = i + 1; j < frames.length; j += 1) {
            expect(shapesOverlap(frames[i], frames[j])).toBe(false);
          }
        }

        // Zero node-to-node overlaps
        for (let i = 0; i < nodes.length; i += 1) {
          for (let j = i + 1; j < nodes.length; j += 1) {
            expect(shapesOverlap(nodes[i], nodes[j])).toBe(false);
          }
        }

        // Every node with frameId sits strictly inside its parent frame
        const frameMap = new Map(frames.map((f) => [f.id, f]));
        for (const node of nodes) {
          if (node.frameId) {
            const parent = frameMap.get(node.frameId);
            expect(parent).toBeDefined();
            if (parent && hasBounds(parent) && hasBounds(node)) {
              const nb = getShapeBounds(node);
              const pb = getShapeBounds(parent);
              expect(nb.left).toBeGreaterThanOrEqual(pb.left);
              expect(nb.right).toBeLessThanOrEqual(pb.right);
              expect(nb.top).toBeGreaterThanOrEqual(pb.top);
              expect(nb.bottom).toBeLessThanOrEqual(pb.bottom);
            }
          }
        }

        // Valid connector bindings
        const boundedIdSet = new Set(nodes.map((n) => n.id));
        for (const conn of connectors) {
          expect(conn.startBindingId && boundedIdSet.has(conn.startBindingId)).toBe(true);
          expect(conn.endBindingId && boundedIdSet.has(conn.endBindingId)).toBe(true);
        }
      }
    });
  }

  test('localizes titles and paired articles distinctly across en and zh', () => {
    const en = getBoardTemplates('en');
    const zh = getBoardTemplates('zh');
    en.forEach((enTemplate, idx) => {
      expect(enTemplate.title).not.toBe(zh[idx].title);
      expect(enTemplate.pairedArticle.markdown).not.toBe(zh[idx].pairedArticle.markdown);
    });
  });
});
