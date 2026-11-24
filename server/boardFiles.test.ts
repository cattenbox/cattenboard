import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  BOARD_FILE_IMMUTABLE_CACHE,
  BOARD_FILE_MAX_BYTES,
  boardFilePath,
  boardFileStorageKey,
  createBoardFileId,
  decodeBoardFileDataUrl,
  isBoardFileId,
  isBoardFileOwnerId,
  serializeBoardFile,
  sniffImageMime,
} from './boardFiles';

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
describe('board file ids and paths', () => {
  test('file ids are 32 lowercase hex characters', () => {
    const id = createBoardFileId();
    expect(isBoardFileId(id)).toBe(true);
    expect(createBoardFileId()).not.toBe(id);
    expect(isBoardFileId('a'.repeat(32))).toBe(true);
    expect(isBoardFileId('A'.repeat(32))).toBe(false);
    expect(isBoardFileId('abc')).toBe(false);
    expect(isBoardFileId('../etc/passwd')).toBe(false);
    expect(isBoardFileId('')).toBe(false);
  });

  test('owner ids allow Clerk user/org ids only', () => {
    expect(isBoardFileOwnerId('user_2abcXYZ')).toBe(true);
    expect(isBoardFileOwnerId('org_2abc-xyz')).toBe(true);
    expect(isBoardFileOwnerId('')).toBe(false);
    expect(isBoardFileOwnerId('a/b')).toBe(false);
    expect(isBoardFileOwnerId('a'.repeat(81))).toBe(false);
  });

  test('storage keys and paths are derived from the owner and file id', () => {
    expect(boardFileStorageKey('user_1', 'abc', 'webp')).toBe('user_1/board-files/abc.webp');
    expect(boardFilePath('user_1', 'abc')).toBe('/board-files/user_1/abc');
  });
});

describe('sniffImageMime', () => {
  test('recognises png, jpeg, gif and webp signatures', () => {
    expect(sniffImageMime(PNG_BYTES)).toBe('image/png');
    expect(sniffImageMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).toBe('image/jpeg');
    expect(sniffImageMime(Buffer.from('GIF89a...'))).toBe('image/gif');
    expect(sniffImageMime(Buffer.from('GIF87a...'))).toBe('image/gif');
    expect(sniffImageMime(Buffer.from('RIFF....WEBPVP8 '))).toBe('image/webp');
  });

  test('rejects mismatching or undersized data', () => {
    expect(sniffImageMime(Buffer.from('<html><body>hi</body>'))).toBeUndefined();
    expect(sniffImageMime(Buffer.from('RIFF....WAVE....'))).toBeUndefined();
    expect(sniffImageMime(new Uint8Array(0))).toBeUndefined();
    expect(sniffImageMime(Uint8Array.from([0x89]))).toBeUndefined();
  });
});

describe('decodeBoardFileDataUrl', () => {
  const pngDataUrl = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;

  test('decodes a png and hashes the bytes, not the base64 text', () => {
    const result = decodeBoardFileDataUrl(pngDataUrl);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.file.mimeType).toBe('image/png');
    expect(result.file.extension).toBe('png');
    expect(Buffer.from(result.file.bytes).equals(PNG_BYTES)).toBe(true);
    expect(result.file.sha256).toBe(createHash('sha256').update(PNG_BYTES).digest('hex'));
    expect(result.file.bytes.length).toBe(PNG_BYTES.length);
  });

  test('rejects non-images and non-data-urls', () => {
    for (const value of [
      undefined,
      42,
      'https://cdn.example.com/a.png',
      'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
      'data:video/mp4;base64,AAAA',
      'data:image/png,AAAA',
    ]) {
      expect(decodeBoardFileDataUrl(value).ok).toBe(false);
    }
  });

  test('rejects bytes that do not match the declared mime type', () => {
    expect(decodeBoardFileDataUrl(`data:image/webp;base64,${PNG_BYTES.toString('base64')}`)).toEqual({ ok: false, error: 'invalid_file_data' });
    expect(decodeBoardFileDataUrl('data:image/png;base64,PGh0bWw+PGJvZHk+aGk8L2JvZHk+PC9odG1sPg==')).toEqual({ ok: false, error: 'invalid_file_data' });
  });

  test('rejects whitespace and malformed base64', () => {
    expect(decodeBoardFileDataUrl('data:image/png;base64, AA==').ok).toBe(false);
    expect(decodeBoardFileDataUrl(`data:image/png;base64,${PNG_BYTES.toString('base64')}\n`).ok).toBe(false);
    expect(decodeBoardFileDataUrl(`data:image/png;base64,${PNG_BYTES.toString('base64').slice(0, 5)}`).ok).toBe(false);
    expect(decodeBoardFileDataUrl('data:image/png;base64,').ok).toBe(false);
  });

  test('caps decoded size using the base64 length and the byte count', () => {
    expect(decodeBoardFileDataUrl(`data:image/png;base64,${PNG_BYTES.toString('base64')}`, PNG_BYTES.length - 1)).toEqual({ ok: false, error: 'file_too_large' });
    const huge = `data:image/png;base64,${'A'.repeat(4 * 1024)}`;
    expect(decodeBoardFileDataUrl(huge, 1024)).toEqual({ ok: false, error: 'file_too_large' });
    expect(BOARD_FILE_MAX_BYTES).toBe(10 * 1024 * 1024);
  });
});

describe('serializeBoardFile', () => {
  const record = { fileId: 'f1', mimeType: 'image/webp', byteSize: 123, storageKey: null };

  test('database-backed files expose the public read path', () => {
    expect(serializeBoardFile(record, 'user_1', (key) => `https://cdn.example.com/${key}`)).toEqual({
      fileId: 'f1',
      url: '/board-files/user_1/f1',
      mimeType: 'image/webp',
      byteSize: 123,
    });
  });

  test('S3-backed files expose the public object URL', () => {
    expect(serializeBoardFile({ ...record, storageKey: 'user_1/board-files/f1.webp' }, 'user_1', (key) => `https://cdn.example.com/${key}`).url).toBe(
      'https://cdn.example.com/user_1/board-files/f1.webp',
    );
  });

  test('responses are immutable and public-cacheable', () => {
    expect(BOARD_FILE_IMMUTABLE_CACHE).toContain('immutable');
  });
});
