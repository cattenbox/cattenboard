import { describe, expect, test } from 'bun:test';
import { computeAlignmentSnap, type Bounds, translateBounds, unionBounds } from '../src/features/board/alignmentSnap';

const box = (left: number, top: number, width = 100, height = 60): Bounds => ({
  left, top, right: left + width, bottom: top + height, centerX: left + width / 2, centerY: top + height / 2,
});

describe('computeAlignmentSnap', () => {
  test('no other shapes, no snapping', () => {
    expect(computeAlignmentSnap(box(0, 0), [], 6)).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  test('snaps a near-aligned left edge and draws a guide spanning both shapes', () => {
    const snap = computeAlignmentSnap(box(104, 300), [box(100, 0)], 6);

    expect(snap.dx).toBe(-4);
    expect(snap.dy).toBe(0);
    // Same width, so left, center and right all line up.
    expect(snap.guides.filter((guide) => guide.orientation === 'vertical').map((guide) => guide.position)).toEqual([100, 150, 200]);
    expect(snap.guides[0]).toMatchObject({ start: 0, end: 360 });
  });

  test('snaps centers of differently sized shapes', () => {
    // Target center x = 150; moving center x = 153.
    const snap = computeAlignmentSnap(box(133, 300, 40, 40), [box(100, 0)], 6);

    expect(snap.dx).toBe(-3);
    expect(snap.guides).toEqual([{ orientation: 'vertical', position: 150, start: 0, end: 340 }]);
  });

  test('snaps edge to opposite edge', () => {
    // Moving left edge at 203, target right edge at 200.
    const snap = computeAlignmentSnap(box(203, 500, 30, 30), [box(100, 0)], 6);

    expect(snap.dx).toBe(-3);
  });

  test('snaps horizontally and vertically at once', () => {
    const snap = computeAlignmentSnap(box(302, 5), [box(0, 0), box(300, 400)], 6);

    expect(snap.dx).toBe(-2);
    expect(snap.dy).toBe(-5);
    expect(snap.guides.some((guide) => guide.orientation === 'vertical')).toBe(true);
    expect(snap.guides.some((guide) => guide.orientation === 'horizontal')).toBe(true);
  });

  test('picks the nearest candidate', () => {
    const snap = computeAlignmentSnap(box(104, 300), [box(100, 0), box(105, 600)], 6);

    expect(snap.dx).toBe(1);
  });

  test('ties prefer the moving left edge before an earlier target near the right edge', () => {
    const snap = computeAlignmentSnap(box(104, 300), [box(202, 0, 80), box(106, 700, 30)], 6);
    expect(snap.dx).toBe(2);
    expect(snap.guides).toEqual([{ orientation: 'vertical', position: 106, start: 300, end: 760 }]);
  });

  test('ties within a target prefer its left edge, then its center', () => {
    const target = box(100, 0, 8);
    expect(computeAlignmentSnap(box(102, 300), [target], 6).dx).toBe(-2);
    expect(computeAlignmentSnap(box(106, 300), [target], 6).dx).toBe(-2);
  });

  test('coincident edges produce one guide spanning every match within tolerance', () => {
    const snap = computeAlignmentSnap(box(100, 300, 0), [
      box(100, -1000), box(100.009, 700), box(100.02, 2000),
    ], 6);
    expect(snap.guides).toEqual([{ orientation: 'vertical', position: 100, start: -1000, end: 760 }]);
  });

  test('both guides span the final snapped position, including distant matches', () => {
    const snap = computeAlignmentSnap(box(104, 305, 40, 40), [box(100, -9000), box(5000, 300)], 6);
    expect(snap.guides).toEqual([
      { orientation: 'vertical', position: 100, start: -9000, end: 340 },
      { orientation: 'horizontal', position: 300, start: 100, end: 5100 },
    ]);
  });

  test('leaves the shape alone beyond the threshold', () => {
    expect(computeAlignmentSnap(box(110, 300), [box(100, 0, 300)], 6)).toEqual({ dx: 0, dy: 0, guides: [] });
  });

  test('the threshold shrinks as the board is zoomed in', () => {
    // 6 screen px at 300% zoom is 2 board units.
    expect(computeAlignmentSnap(box(104, 300), [box(100, 0, 300)], 6 / 3).dx).toBe(0);
    expect(computeAlignmentSnap(box(101, 300), [box(100, 0, 300)], 6 / 3).dx).toBe(-1);
  });
});

describe('unionBounds and translateBounds', () => {
  const a = { left: 0, right: 10, top: 0, bottom: 10, centerX: 5, centerY: 5 };
  const b = { left: 20, right: 60, top: -10, bottom: 30, centerX: 40, centerY: 10 };

  test('union covers every item and recomputes the center', () => {
    expect(unionBounds([a, b])).toEqual({ left: 0, right: 60, top: -10, bottom: 30, centerX: 30, centerY: 10 });
    expect(unionBounds([])).toBeUndefined();
  });

  test('translate shifts every edge', () => {
    expect(translateBounds(a, 5, -2)).toEqual({ left: 5, right: 15, top: -2, bottom: 8, centerX: 10, centerY: 3 });
  });
});
