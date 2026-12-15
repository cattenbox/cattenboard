import type { BoardShape } from '@/types';

type BoardItem = {
  id: string;
  title: string;
  normalizedTitle: string;
  text: string;
};

// Only index displayed text. A serialized shape can contain entire files and signed URLs.
function visibleText(shape: BoardShape): [string?, string?] {
  switch (shape.type) {
    case 'article':
    case 'boardRef': return [shape.title, shape.excerpt];
    case 'resource':
    case 'frame': return [shape.title];
    case 'bookmark': return [shape.title || shape.siteName, shape.description];
    case 'connector': return [shape.label];
    case 'image':
    case 'video': return [shape.name];
    case 'pdfPage': return [shape.fileName, shape.excerptText];
    case 'pen': return [];
    default: return [shape.text];
  }
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export function buildBoardIndex(shapes: readonly BoardShape[]): BoardItem[] {
  const index: BoardItem[] = [];
  for (const shape of shapes) {
    const [rawLabel, rawDetail] = visibleText(shape);
    const label = typeof rawLabel === 'string' ? rawLabel.trim() : '';
    const detail = typeof rawDetail === 'string' ? rawDetail.trim() : '';
    const title = label || detail;
    if (!title) continue;
    const normalizedTitle = normalize(title);
    index.push({
      id: shape.id, title: title.slice(0, 160), normalizedTitle,
      text: detail && label ? normalizedTitle + ' ' + normalize(detail) : normalizedTitle,
    });
  }
  return index;
}

export function searchBoardItems(index: readonly BoardItem[], query: string, limit = 12) {
  const q = normalize(query);
  if (!q || limit <= 0) return [];
  const words = q.split(' ');
  // Keep board order within each priority without sorting or rendering thousands of matches.
  const exact: BoardItem[] = [];
  const prefixes: BoardItem[] = [];
  const matches: BoardItem[] = [];
  for (const item of index) {
    if (item.normalizedTitle === q) {
      exact.push(item);
      if (exact.length === limit) break;
    } else if (prefixes.length < limit && item.normalizedTitle.startsWith(q)) {
      prefixes.push(item);
    } else if (matches.length < limit && words.every(word => item.text.includes(word))) {
      matches.push(item);
    }
  }
  return [...exact, ...prefixes, ...matches].slice(0, limit);
}
