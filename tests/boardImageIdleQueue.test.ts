import { expect, test } from 'bun:test';
import { createBoardImageIdleQueue } from '../src/features/board/boardImageIdleQueue';

test('delayed insertion waits for drag commit and appends to its final scene once', async () => {
  let busy = true;
  let scene = ['original'];
  let commits = 0;
  const queue = createBoardImageIdleQueue(() => busy);
  const pending = queue.run(() => true, () => { scene = [...scene, 'image']; commits++; });
  await new Promise((resolve) => setTimeout(resolve, 25));
  expect(scene).toEqual(['original']);
  scene = ['moved'];
  busy = false;
  await pending;
  expect(scene).toEqual(['moved', 'image']);
  expect(commits).toBe(1);
  queue.dispose();
});

test('migration waits for text preview and never resurrects deleted images', async () => {
  let busy = true;
  let scene = [{ src: 'data', text: 'before' }];
  const queue = createBoardImageIdleQueue(() => busy);
  const pending = queue.run(() => true, () => { scene = scene.map(s => ({ ...s, src: 'url' })); });
  scene = [];
  busy = false;
  await pending;
  expect(scene).toEqual([]);
  queue.dispose();
});

test('board/account changes and unmount discard pending work', async () => {
  let generation = 0;
  let applied = 0;
  const queue = createBoardImageIdleQueue(() => false);
  const old = generation;
  const pending = queue.run(() => generation === old, () => { applied++; });
  generation += 2; // A -> B -> A must still invalidate A's old work.
  expect(await pending).toBe(false);
  const unmounted = queue.run(() => true, () => { applied++; });
  queue.dispose();
  expect(await unmounted).toBe(false);
  expect(applied).toBe(0);
});

test('upload completion during drag rewrites the committed scene and undo history only after release', async () => {
  const { migrateEmbeddedImages, createImageSourceReplacer } = await import('../src/features/board/boardImageFiles');
  const source = 'data:image/png;base64,AAAA';
  const initial = { id: 'image', type: 'image' as const, x: 0, y: 0, width: 10, height: 10, src: source, name: 'one', opacity: 1 };
  let history = [[initial]];
  let scene = history[0];
  let busy = true;
  let finishUpload!: (file: { url: string; fileId: string }) => void;
  const queue = createBoardImageIdleQueue(() => busy);
  const migration = migrateEmbeddedImages({
    sources: [source],
    upload: () => new Promise(resolve => { finishUpload = resolve; }),
    shouldStop: () => false,
    apply: replacements => queue.run(() => true, () => {
      const replace = createImageSourceReplacer(replacements);
      history = history.map(shapes => replace(shapes) as typeof scene);
      scene = replace(scene) as typeof scene;
    }),
  });
  finishUpload({ url: 'https://cdn.test/image', fileId: 'file-1' });
  await new Promise(resolve => setTimeout(resolve, 25));
  expect(scene[0].src).toBe(source);
  scene = [{ ...initial, x: 90 }];
  history.push(scene);
  busy = false;
  await migration;
  expect(scene[0].x).toBe(90);
  expect(scene[0].src).toBe('https://cdn.test/image');
  expect(history).toHaveLength(2);
  expect(history[0][0].src).toBe('https://cdn.test/image');
  queue.dispose();
});

test('a throwing apply rejects its caller without stranding later work', async () => {
  const queue = createBoardImageIdleQueue(() => false);
  const failed = queue.run(() => true, () => { throw new Error('apply failed'); });
  let applied = false;
  const next = queue.run(() => true, () => { applied = true; });
  await expect(failed).rejects.toThrow('apply failed');
  expect(await next).toBe(true);
  expect(applied).toBe(true);
  queue.dispose();
});
