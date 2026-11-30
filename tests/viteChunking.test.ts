import { describe, expect, test } from 'bun:test';
import { dependencyChunkName } from '../vite.config';

describe('vite manual chunking', () => {
  test('splits the heaviest browser dependencies out of the app entry chunk', () => {
    expect(dependencyChunkName('/repo/node_modules/@clerk/clerk-react/dist/index.js')).toBe('auth');
    expect(dependencyChunkName('/repo/node_modules/@tiptap/react/dist/index.js')).toBe('editor');
    expect(dependencyChunkName('/repo/node_modules/prosemirror-state/dist/index.js')).toBe('editor');
    expect(dependencyChunkName('/repo/node_modules/konva/lib/index.js')).toBe('canvas');
    expect(dependencyChunkName('/repo/node_modules/react-dom/client.js')).toBe('react');
  });

  test('keeps local application modules in default chunks', () => {
    expect(dependencyChunkName('/repo/src/App.tsx')).toBeNull();
  });
});
