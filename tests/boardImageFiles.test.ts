import { describe, expect, test } from 'bun:test';
import {
  collectEmbeddedImageSources,
  createImageSourceReplacer,
  isUploadableImageDataUrl,
  migrateEmbeddedImages,
} from '../src/features/board/boardImageFiles';
import type { BoardShape } from '../src/types';

const image = (id: string, src: string): BoardShape => ({ id, type: 'image', x: 0, y: 0, width: 100, height: 80, src, name: id, opacity: 1 });
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

describe('isUploadableImageDataUrl', () => {
  test('accepts the server allowlist and correctly shaped base64', () => {
    expect(isUploadableImageDataUrl(PNG)).toBe(true);
    expect(isUploadableImageDataUrl('data:image/jpeg;base64,AAAA')).toBe(true);
    expect(isUploadableImageDataUrl('data:image/jpg;base64,AAAA')).toBe(true);
    expect(isUploadableImageDataUrl('data:image/gif;base64,AAAA')).toBe(true);
    expect(isUploadableImageDataUrl('data:image/webp;base64,AAAA')).toBe(true);
  });

  test('rejects remote URLs, SVG, video and malformed base64', () => {
    for (const src of [
      'https://cdn.example.com/image.png',
      'data:image/svg+xml;base64,AAAA',
      'data:video/mp4;base64,AAAA',
      'data:image/png;base64,AAA',
      'data:image/png;base64,',
      'data:image/png,AAAA',
      '',
    ]) {
      expect(isUploadableImageDataUrl(src)).toBe(false);
    }
  });

  test('skips oversized legacy snapshots instead of retrying them each open', () => {
    expect(isUploadableImageDataUrl(`data:image/png;base64,${'A'.repeat(4000)}`, 2000)).toBe(false);
    expect(isUploadableImageDataUrl('data:image/png;base64,AAAA', 3)).toBe(true);
    expect(isUploadableImageDataUrl('data:image/png;base64,AAAA', 2)).toBe(false);
  });
});

describe('collectEmbeddedImageSources', () => {
  test('collects uploadable image sources once and ignores every other shape', () => {
    const shapes: BoardShape[] = [
      image('one', PNG),
      image('two', PNG),
      image('remote', 'https://cdn.example.com/image.png'),
      { ...image('webp', 'data:image/webp;base64,AAAA'), fileId: 'existing' },
      { id: 'text', type: 'text', x: 0, y: 0, text: PNG, fill: '#000', fontSize: 16 },
    ];
    expect(collectEmbeddedImageSources(shapes)).toEqual([PNG, 'data:image/webp;base64,AAAA']);
    expect(collectEmbeddedImageSources([])).toEqual([]);
  });
});

describe('createImageSourceReplacer', () => {
  test('updates only the exact source, retaining dimensions and user edits', () => {
    const target = { ...image('target', PNG), x: 99, name: 'renamed', rotation: 30 };
    const other = image('other', 'data:image/png;base64,BBBB');
    const replacements = new Map([[PNG, { url: 'https://cdn.test/file.webp', fileId: 'file-1' }]]);
    const next = createImageSourceReplacer(replacements)([target, other]);

    expect(next).not.toBe([target, other]);
    expect(next[0]).toEqual({ ...target, src: 'https://cdn.test/file.webp', fileId: 'file-1' });
    expect(next[1]).toBe(other);
  });

  test('returns the same array when no source matches', () => {
    const shapes = [image('one', PNG)];
    const replace = createImageSourceReplacer(new Map());
    expect(replace(shapes)).toBe(shapes);
    expect(createImageSourceReplacer(new Map([['other', { url: 'url', fileId: 'id' }]]))(shapes)).toBe(shapes);
  });

  test('shares a replacement object across history entries', () => {
    const target = image('target', PNG);
    const replacement = { url: 'https://cdn.test/file.webp', fileId: 'file-1' };
    const replace = createImageSourceReplacer(new Map([[PNG, replacement]]));
    const first = replace([target])[0];
    const second = replace([target])[0];
    expect(first).toBe(second);
  });
});

describe('migrateEmbeddedImages', () => {
  test('uploads sequentially, applies each success, and continues past failures', async () => {
    const events: string[] = [];
    const result = await migrateEmbeddedImages({
      sources: ['first', 'fails', 'last'],
      upload: async (source) => {
        events.push(`start-${source}`);
        await Promise.resolve();
        if (source === 'fails') throw new Error('offline');
        return { url: `url-${source}`, fileId: source };
      },
      apply: (replacements) => {
        events.push(`apply-${[...replacements.keys()]}`);
        return true;
      },
      shouldStop: () => false,
    });

    expect(events).toEqual(['start-first', 'apply-first', 'start-fails', 'start-last', 'apply-last']);
    expect(result).toEqual({ uploaded: 2, failed: 1, stopped: false });
  });

  test('stops before the next upload after a board switch', async () => {
    let calls = 0;
    const result = await migrateEmbeddedImages({
      sources: ['one', 'two'],
      upload: async () => {
        calls += 1;
        return { url: 'url', fileId: 'id' };
      },
      apply: () => {
        expect(false).toBe(true);
        return true;
      },
      shouldStop: () => true,
    });
    expect(calls).toBe(0);
    expect(result).toEqual({ uploaded: 0, failed: 0, stopped: true });
  });

  test('never applies an upload that resolves after a board switch', async () => {
    let stopped = false;
    let applied = 0;
    const result = await migrateEmbeddedImages({
      sources: ['one', 'two'],
      upload: async () => {
        stopped = true;
        return { url: 'url', fileId: 'id' };
      },
      apply: () => {
        applied += 1;
        return true;
      },
      shouldStop: () => stopped,
    });
    expect(applied).toBe(0);
    expect(result).toEqual({ uploaded: 0, failed: 0, stopped: true });
  });
});
