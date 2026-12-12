import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { fileURLToPath } from 'node:url';

export function dependencyChunkName(id: string) {
  if (!id.includes('/node_modules/')) return null;

  const dependencyPath = id.split('/node_modules/')[1] ?? id;

  if (dependencyPath.startsWith('@clerk/')) return 'auth';
  if (dependencyPath.startsWith('@tiptap/') || dependencyPath.startsWith('prosemirror-')) return 'editor';
  if (dependencyPath.startsWith('konva') || dependencyPath.startsWith('react-konva')) return 'canvas';
  if (dependencyPath.startsWith('react/') || dependencyPath.startsWith('react-dom/') || dependencyPath.startsWith('react-router-dom') || dependencyPath.startsWith('scheduler')) return 'react';
  if (dependencyPath.startsWith('@tanstack/')) return 'query';
  // Group icons, but keep Radix primitives scoped to the routes that need them.
  if (dependencyPath.startsWith('lucide-react/')) return 'icons';

  return null;
}

function analyticsPlugin() {
  return {
    name: 'analytics',
    transformIndexHtml(html: string) {
      const script = process.env.VITE_ANALYTICS_SCRIPT;
      if (!script) return html;
      return html.replace('</head>', `${script}\n</head>`);
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    analyticsPlugin(),
    sentryVitePlugin({
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  dev: { sourcemap: { css: true } },
  build: {
    sourcemap: 'hidden',
    rolldownOptions: {
      treeshake: {
        // No-login builds use Clerk only on lazy routes. Drop unused imports of its React entry.
        moduleSideEffects: [{ test: /\/node_modules\/@clerk\/clerk-react\/dist\/index\.mjs$/, sideEffects: false }],
      },
      output: {
        codeSplitting: {
          groups: [
            {
              debugName: 'initial dependencies',
              name: (id) => `initial-${dependencyChunkName(id) ?? 'vendor'}`,
              test: /node_modules/,
              tags: ['$initial'],
              includeDependenciesRecursively: false,
              priority: 2,
            },
            // Tooltips and board collaboration need these even without the article editor.
            { name: 'positioning', test: /node_modules\/@floating-ui\//, priority: 1 },
            { name: 'collaboration', test: /node_modules\/yjs\//, priority: 1 },
            { debugName: 'shared dependencies', name: dependencyChunkName },
          ],
        },
      },
    },
  },
});
