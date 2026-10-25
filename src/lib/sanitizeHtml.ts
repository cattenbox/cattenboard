import DOMPurify from 'dompurify';

export function sanitizeArticleHtml(html: string): string {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}
