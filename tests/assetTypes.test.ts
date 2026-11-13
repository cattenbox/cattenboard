import { describe, expect, test } from 'bun:test';
import { resolveAssetType } from '../server/assetTypes';
import { ALLOWED_IMAGE_MIME_TYPES, ALLOWED_VIDEO_MIME_TYPES } from '../src/lib/fileValidation';

const dataUrl = (mime: string, body = 'AAAA') => `data:${mime};base64,${body}`;

describe('resolveAssetType', () => {
  test('accepts allowlisted images and videos with a canonical type and extension', () => {
    expect(resolveAssetType(dataUrl('image/png'))).toEqual({ kind: 'image', mimeType: 'image/png', extension: 'png' });
    expect(resolveAssetType(dataUrl('image/webp'))?.extension).toBe('webp');
    expect(resolveAssetType(dataUrl('video/mp4'))).toEqual({ kind: 'video', mimeType: 'video/mp4', extension: 'mp4' });
    expect(resolveAssetType(dataUrl('video/quicktime'))?.extension).toBe('mov');
  });

  test('normalizes case and the image/jpg alias', () => {
    expect(resolveAssetType(dataUrl('IMAGE/JPG'))).toEqual({ kind: 'image', mimeType: 'image/jpeg', extension: 'jpg' });
    expect(resolveAssetType(dataUrl('image/jpeg'), { mimeType: 'image/jpg' })?.mimeType).toBe('image/jpeg');
  });

  test('rejects SVG and anything else a browser would execute', () => {
    for (const mime of ['image/svg+xml', 'text/html', 'application/xhtml+xml', 'text/xml', 'image/x-icon', 'application/pdf']) {
      expect(resolveAssetType(dataUrl(mime))).toBeUndefined();
    }
  });

  test('the declared MIME type cannot differ from the uploaded data', () => {
    expect(resolveAssetType(dataUrl('image/png'), { kind: 'image', mimeType: 'text/html' })).toBeUndefined();
    expect(resolveAssetType(dataUrl('image/png'), { kind: 'image', mimeType: 'image/gif' })).toBeUndefined();
    expect(resolveAssetType(dataUrl('image/svg+xml'), { kind: 'image', mimeType: 'image/png' })).toBeUndefined();
  });

  test('the declared kind has to match', () => {
    expect(resolveAssetType(dataUrl('video/mp4'), { kind: 'image' })).toBeUndefined();
    expect(resolveAssetType(dataUrl('image/png'), { kind: 'video' })).toBeUndefined();
    expect(resolveAssetType(dataUrl('image/png'), { kind: 'image' })?.kind).toBe('image');
  });

  test('rejects malformed data URLs', () => {
    for (const value of ['', 'image/png', 'data:image/png,AAAA', 'data:image/png;charset=utf-8;base64,AAAA', 'data:;base64,AAAA', ' data:image/png;base64,AAAA', 'data:image/png;base64']) {
      expect(resolveAssetType(value)).toBeUndefined();
    }
  });

  test('prototype keys are not treated as types', () => {
    expect(resolveAssetType(dataUrl('constructor/x'))).toBeUndefined();
    expect(resolveAssetType(dataUrl('image/png'), { mimeType: '__proto__' })).toBeUndefined();
  });

  test('everything the upload dialog offers is accepted by the server', () => {
    for (const mime of ALLOWED_IMAGE_MIME_TYPES) expect(resolveAssetType(dataUrl(mime), { kind: 'image', mimeType: mime })).toBeDefined();
    for (const mime of ALLOWED_VIDEO_MIME_TYPES) expect(resolveAssetType(dataUrl(mime), { kind: 'video', mimeType: mime })).toBeDefined();
    expect(ALLOWED_IMAGE_MIME_TYPES).not.toContain('image/svg+xml');
  });
});
