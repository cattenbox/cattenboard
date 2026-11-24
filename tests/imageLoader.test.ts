import { describe, expect, test } from 'bun:test';
import { loadBoardImage, shouldRequestImageCors } from '../src/features/board/imageLoader';

type FakeOptions = {
  mode: 'load' | 'cors-fails' | 'fails';
};
function fakeFactory(options: FakeOptions, created: HTMLImageElement[]) {
  return (src: string): HTMLImageElement => {
    const fake = { src: '', crossOrigin: null } as unknown as HTMLImageElement;
    created.push(fake);
    queueMicrotask(() => {
      if (options.mode === 'load' || (options.mode === 'cors-fails' && !fake.crossOrigin)) fake.onload?.(new Event('load'));
      else fake.onerror?.(new Event('error'), 'source', 1, 1, new Error('load error'));
    });
    void src;
    return fake;
  };
}

describe('shouldRequestImageCors', () => {
  test('only absolute HTTP URLs need anonymous CORS requests', () => {
    expect(shouldRequestImageCors('https://cdn.test/file.webp')).toBe(true);
    expect(shouldRequestImageCors('http://localhost:8787/board-files/user/id')).toBe(true);
    expect(shouldRequestImageCors('HTTP://CDN.TEST/IMAGE.PNG')).toBe(true);
    expect(shouldRequestImageCors('data:image/png;base64,AAAA')).toBe(false);
    expect(shouldRequestImageCors('blob:https://app.test/id')).toBe(false);
    expect(shouldRequestImageCors('/board-files/user/id')).toBe(false);
    expect(shouldRequestImageCors('//cdn.test/file.webp')).toBe(false);
  });
});

describe('loadBoardImage', () => {
  test('uses anonymous CORS first for remote board files', async () => {
    const created: HTMLImageElement[] = [];
    const image = await loadBoardImage('https://cdn.test/file.webp', fakeFactory({ mode: 'load' }, created));
    expect(image.crossOrigin).toBe('anonymous');
    expect(created).toHaveLength(1);
  });

  test('retries without CORS so uncorsed hosts still display', async () => {
    const created: HTMLImageElement[] = [];
    const image = await loadBoardImage('https://cdn.test/file.webp', fakeFactory({ mode: 'cors-fails' }, created));
    expect(created).toHaveLength(2);
    expect(created[0].crossOrigin).toBe('anonymous');
    expect(image.crossOrigin).toBeNull();
  });

  test('does not request CORS for embedded or blob images', async () => {
    const created: HTMLImageElement[] = [];
    const image = await loadBoardImage('data:image/png;base64,AAAA', fakeFactory({ mode: 'load' }, created));
    expect(image.crossOrigin).toBeNull();
    await loadBoardImage('blob:https://app.test/id', fakeFactory({ mode: 'load' }, created));
    expect(created[1].crossOrigin).toBeNull();
    expect(created).toHaveLength(2);
  });

  test('rejects when the anonymous and fallback loads both fail', async () => {
    const created: HTMLImageElement[] = [];
    expect(loadBoardImage('https://cdn.test/file.webp', fakeFactory({ mode: 'fails' }, created))).rejects.toThrow('Unable to load image');
    await Promise.resolve();
    expect(created).toHaveLength(2);
  });
});
