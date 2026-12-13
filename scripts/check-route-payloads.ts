// Run after bun run build --manifest. Specify --clerk and/or --sentry to match the build.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Manifest } from 'vite';

const args = process.argv.slice(2);
const dist = args.find(arg => !arg.startsWith('--')) ?? 'dist';
const clerk = args.includes('--clerk');
const sentry = args.includes('--sentry');
const manifest: Manifest = JSON.parse(readFileSync(join(dist, '.vite/manifest.json'), 'utf8'));

// A chunk can run before its imports initialize if a vendor depends back on its consumer.
const checked = new Set<string>();
function checkImports(key: string, path: string[]) {
  if (checked.has(key)) return;
  if (path.includes(key)) {
    fail(`Circular static imports: ${[...path.slice(path.indexOf(key)), key].join(' -> ')}`);
    return;
  }
  for (const next of manifest[key].imports ?? []) checkImports(next, [...path, key]);
  checked.add(key);
}
for (const key of Object.keys(manifest)) checkImports(key, []);

function measure(...roots: string[]) {
  const files = new Set<string>();
  const sources: string[] = [];
  let bytes = 0;

  function visit(key: string) {
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Missing manifest entry: ${key}`);
    if (files.has(chunk.file)) return;
    files.add(chunk.file);
    const path = join(dist, chunk.file);
    bytes += gzipSync(readFileSync(path)).length;
    // Rolldown generates its runtime without a corresponding source map.
    if (chunk.name !== 'rolldown-runtime') {
      const map = JSON.parse(readFileSync(`${path}.map`, 'utf8'));
      sources.push(...map.sources);
    }
    // Only the chosen route roots are dynamic. Follow their static imports once.
    chunk.imports?.forEach(visit);
  }

  visit('index.html');
  roots.forEach(visit);
  return { files: files.size, bytes, sources };
}

const routes = {
  landing: measure('src/components/LandingPage.tsx'),
  publicBoard: measure('src/features/board/components/PublicBoardView.tsx'),
  publicArticle: measure('src/features/articles/components/PublicArticleView.tsx'),
  home: measure('src/App.tsx', 'src/features/home/components/BoardHome.tsx'),
  editor: measure('src/App.tsx', 'src/features/board/components/BoardWorkspacePage.tsx'),
};

function fail(message: string) {
  console.error(message);
  process.exitCode = 1;
}

for (const [name, { files, bytes, sources }] of Object.entries(routes)) {
  console.log(`${name}: ${files} JS files, ${bytes} gzip bytes`);
  const excluded = ['/@tiptap/', '/prosemirror-', '/ArticleEditor.tsx'];
  if (name !== 'publicBoard' && name !== 'editor') excluded.push('/konva/', '/react-konva/');
  if (name !== 'home' && name !== 'editor') {
    excluded.push('/src/App.tsx', '/yjs/');
    if (name !== 'publicArticle') excluded.push('/PublicArticleView.tsx', '/framer-motion/', '/dompurify/');
    if (name !== 'landing') excluded.push('/@radix-ui/react-dropdown-menu/');
    if (!clerk) excluded.push('/@clerk/');
  }
  if (!sentry) excluded.push('/@sentry/');
  for (const path of excluded) {
    const source = sources.find(file => file.includes(path));
    if (source) fail(`${name} unexpectedly loads ${source}`);
  }
}

if (clerk && !routes.landing.sources.some(file => file.includes('/@clerk/clerk-react/'))) {
  fail('Missing Clerk provider in the configured application shell.');
}
if (sentry && !routes.landing.sources.some(file => file.includes('/@sentry/react/'))) {
  fail('Missing Sentry integration in the configured application shell.');
}
if (!clerk && !sentry && routes.landing.bytes >= 250_000) {
  fail('The landing page must stay below 250,000 gzip bytes without Clerk or Sentry.');
}
