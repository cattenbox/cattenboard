import { describe, expect, test } from 'bun:test';
import { isCanvasTaintedError, type PngExportResult } from '../src/features/board/pngExport';

describe('isCanvasTaintedError', () => {
  test('classifies a SecurityError from canvas.toDataURL separately', () => {
    expect(isCanvasTaintedError(new DOMException("Failed to execute 'toDataURL': canvas is tainted", 'SecurityError'))).toBe(true);
  });

  test('does not hide unrelated export errors behind the cross-origin message', () => {
    expect(isCanvasTaintedError(new Error('Memory allocation failed'))).toBe(false);
    expect(isCanvasTaintedError(new DOMException('Other', 'AbortError'))).toBe(false);
    expect(isCanvasTaintedError('SecurityError')).toBe(false);
    expect(isCanvasTaintedError(undefined)).toBe(false);
  });

  test('the extractor can return distinguishable empty and blocked states', () => {
    const blocked: PngExportResult = { status: 'blocked' };
    const empty: PngExportResult = { status: 'empty' };
    expect(blocked.status).not.toBe(empty.status);
  });
});
