import { describe, expect, test } from 'bun:test';
import { parseBaseRevision } from '../server/boardSave';

describe('parseBaseRevision', () => {
  test('missing means no expectation, so older clients keep working', () => {
    expect(parseBaseRevision(undefined)).toEqual({ ok: true, baseRevision: undefined });
    expect(parseBaseRevision(null)).toEqual({ ok: true, baseRevision: undefined });
  });

  test('accepts zero (new board) and positive revisions', () => {
    expect(parseBaseRevision(0)).toEqual({ ok: true, baseRevision: 0 });
    expect(parseBaseRevision(12)).toEqual({ ok: true, baseRevision: 12 });
  });

  test('rejects anything that is not a non-negative integer', () => {
    for (const value of [-1, 1.5, '3', Number.NaN, {}, true]) {
      expect(parseBaseRevision(value)).toEqual({ ok: false });
    }
  });
});
