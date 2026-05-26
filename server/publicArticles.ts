import { randomUUID } from 'node:crypto';

export function createPublicShareId() {
  return `article_${randomUUID().replace(/-/g, '')}`;
}

export function buildPublicArticlePath(publicShareId: string) {
  return `/public/articles/${encodeURIComponent(publicShareId)}`;
}
