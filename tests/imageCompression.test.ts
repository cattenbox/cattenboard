import { describe, expect, test } from 'bun:test';
import {
  IMAGE_MAX_DIMENSION,
  IMAGE_RECOMPRESS_BYTE_THRESHOLD,
  IMAGE_WEBP_QUALITY,
  planImageCompression,
  shouldUseEncodedImage,
} from '../src/features/board/imageCompression';

const size = (width: number, height: number) => ({ naturalWidth: width, naturalHeight: height });

describe('planImageCompression', () => {
  test('keeps ordinary images unchanged', () => {
    expect(planImageCompression({ mimeType: 'image/png', byteSize: 12_345, ...size(800, 600) })).toEqual({ kind: 'keep' });
    expect(planImageCompression({ mimeType: 'image/webp', byteSize: IMAGE_RECOMPRESS_BYTE_THRESHOLD, ...size(2048, 1024) })).toEqual({ kind: 'keep' });
  });

  test('never rasterises a GIF, however large or oversized it is', () => {
    expect(planImageCompression({ mimeType: 'image/gif', byteSize: 10 * 1024 * 1024, ...size(5000, 4000) })).toEqual({ kind: 'keep' });
  });

  test('resizes an oversized PNG to fit 2048px and re-encodes as WebP', () => {
    expect(planImageCompression({ mimeType: 'image/png', byteSize: 20_000, ...size(3000, 2000) })).toEqual({
      kind: 'reencode',
      width: 2048,
      height: Math.round(2000 * (2048 / 3000)),
      mimeType: 'image/webp',
      fallbackMimeType: 'image/png',
      quality: 0.85,
    });
    expect(IMAGE_MAX_DIMENSION).toBe(2048);
    expect(IMAGE_WEBP_QUALITY).toBe(0.85);
  });

  test('does not upscale a smaller image, but still recompresses one over 1.5MB', () => {
    expect(planImageCompression({ mimeType: 'image/jpeg', byteSize: IMAGE_RECOMPRESS_BYTE_THRESHOLD + 1, ...size(800, 600) })).toEqual({
      kind: 'reencode',
      width: 800,
      height: 600,
      mimeType: 'image/webp',
      fallbackMimeType: 'image/jpeg',
      quality: 0.85,
    });
  });

  test('JPEG fallback is only chosen for JPEG sources, preserving alpha for PNG/WebP', () => {
    const jpeg = planImageCompression({ mimeType: 'image/jpeg', byteSize: 3_000_000, ...size(500, 500) });
    const webp = planImageCompression({ mimeType: 'image/webp', byteSize: 3_000_000, ...size(500, 500) });
    expect(jpeg.kind === 'reencode' && jpeg.fallbackMimeType).toBe('image/jpeg');
    expect(webp.kind === 'reencode' && webp.fallbackMimeType).toBe('image/png');
  });

  test('keeps the pixel bounds usable at unusual aspect ratios', () => {
    const plan = planImageCompression({ mimeType: 'image/png', byteSize: 100, ...size(1, 100_000) });
    expect(plan.kind === 'reencode' && plan.width).toBe(1);
    expect(plan.kind === 'reencode' && plan.height).toBe(2048);
    expect(planImageCompression({ mimeType: 'image/png', byteSize: 100, ...size(0, 0) })).toEqual({ kind: 'keep' });
  });
});

describe('shouldUseEncodedImage', () => {
  test('rejects a larger browser PNG fallback when the original was smaller', () => {
    expect(shouldUseEncodedImage({ originalByteSize: 1000, encodedByteSize: 1200, originalMimeType: 'image/png', plan: { kind: 'reencode', width: 100, height: 100, mimeType: 'image/webp', fallbackMimeType: 'image/png', quality: 0.85 } })).toBe(false);
    expect(shouldUseEncodedImage({ originalByteSize: 1000, encodedByteSize: 900, originalMimeType: 'image/png', plan: { kind: 'reencode', width: 100, height: 100, mimeType: 'image/webp', fallbackMimeType: 'image/png', quality: 0.85 } })).toBe(true);
  });

  test('accepts a lossy JPEG reencode even if a pathological file grows', () => {
    expect(shouldUseEncodedImage({ originalByteSize: 1000, encodedByteSize: 1200, originalMimeType: 'image/jpeg', plan: { kind: 'reencode', width: 100, height: 100, mimeType: 'image/webp', fallbackMimeType: 'image/jpeg', quality: 0.85 } })).toBe(true);
    expect(shouldUseEncodedImage({ originalByteSize: 1000, encodedByteSize: 1, originalMimeType: 'image/png', plan: { kind: 'keep' } })).toBe(false);
  });
});
