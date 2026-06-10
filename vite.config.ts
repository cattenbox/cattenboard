import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export function manualChunks(id: string) {
  if (!id.includes('/node_modules/')) return undefined;

  const dependencyPath = id.split('/node_modules/')[1] ?? id;

  if (dependencyPath.startsWith('@clerk/')) return 'auth';
  if (dependencyPath.startsWith('@tiptap/') || dependencyPath.startsWith('prosemirror-')) return 'editor';
  if (dependencyPath.startsWith('konva') || dependencyPath.startsWith('react-konva')) return 'canvas';
  if (dependencyPath.startsWith('react/') || dependencyPath.startsWith('react-dom/') || dependencyPath.startsWith('react-router-dom') || dependencyPath.startsWith('scheduler')) return 'react';
  if (dependencyPath.startsWith('@tanstack/')) return 'query';
  if (dependencyPath.startsWith('@radix-ui/') || dependencyPath.startsWith('radix-ui') || dependencyPath.startsWith('lucide-react') || dependencyPath.startsWith('sonner')) return 'ui';

  return 'vendor';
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
  plugins: [react(), tailwindcss(), analyticsPlugin()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks,
      },
    },
  },
});
