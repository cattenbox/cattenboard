import { describe, expect, test } from 'bun:test';
import { IMAGE_INSERT_MAX_FILES, prepareImageFiles } from '../src/features/board/imageInsertion';
import type { CompressedImage } from '../src/features/board/imageCodec';

const file = (name = 'a.png', type = 'image/png') => new File(['bytes'], name, { type });
const compressed = (name: string): CompressedImage => ({ dataUrl: `data:image/webp;base64,${name}`, width: 100, height: 80, mimeType: 'image/webp', byteSize: 5 });

describe('prepareImageFiles', () => {
  test('validates, compresses sequentially, and preserves file order', async () => {
    const seen: string[] = [];
    const result = await prepareImageFiles([file('one.png'), file('two.png')], async (next) => {
      seen.push(next.name);
      return { ...compressed(next.name), width: seen.length * 100 };
    });
    expect(seen).toEqual(['one.png', 'two.png']);
    expect(result.images.map((item) => [item.name, item.width])).toEqual([['one.png', 100], ['two.png', 200]]);
    expect(result).toMatchObject({ rejected: 0, truncated: 0 });
  });

  test('applies a shared 10-image cap to paste/drop/modal uploads', async () => {
    expect(IMAGE_INSERT_MAX_FILES).toBe(10);
    const result = await prepareImageFiles(Array.from({ length: 13 }, (_, index) => file(`${index}.png`)), async (next) => compressed(next.name));
    expect(result.images).toHaveLength(10);
    expect(result.truncated).toBe(3);
    expect(result.rejected).toBe(0);
  });

  test('rejects unsupported video, size and wrong extensions before compression', async () => {
    let compressions = 0;
    const files = [
      file('movie.mp4', 'video/mp4'),
      file('wrong.jpg', 'image/png'),
      new File([new Uint8Array(11 * 1024 * 1024)], 'too-big.png', { type: 'image/png' }),
    ];
    const result = await prepareImageFiles(files, async () => {
      compressions += 1;
      return compressed('unexpected');
    });
    expect(result.images).toEqual([]);
    expect(result.rejected).toBe(3);
    expect(compressions).toBe(0);
  });

  test('skipped bad files do not prevent good images from being inserted', async () => {
    const result = await prepareImageFiles([file('bad.exe'), file('good.png')], async () => compressed('good'));
    expect(result.images.map((item) => item.name)).toEqual(['good.png']);
    expect(result.rejected).toBe(1);
  });

  test('a decode failure is a rejection rather than an unhandled promise', async () => {
    const result = await prepareImageFiles([file('broken.png'), file('valid.png')], async (next) => {
      if (next.name === 'broken.png') throw new Error('bad decode');
      return compressed(next.name);
    });
    expect(result.rejected).toBe(1);
    expect(result.images.map((item) => item.name)).toEqual(['valid.png']);
  });

  test('clipboard images with no filename get a non-empty display name', async () => {
    const result = await prepareImageFiles([file('')], async () => compressed('clipboard'));
    expect(result.images[0].name).toBe('image.png');
  });
});
