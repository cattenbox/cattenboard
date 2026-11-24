import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';

const MB = 1024 * 1024;

/** Prompts, settings and other small JSON payloads. */
export const DEFAULT_BODY_LIMIT = 1 * MB;
/** One uploaded file (asset or board file): the client caps files at 10MB, base64 adds ~33%. */
export const ASSET_BODY_LIMIT = 16 * MB;
/** Board snapshots and articles, which may embed images as data URLs. */
export const DOCUMENT_BODY_LIMIT = 32 * MB;

export function maxBodyBytesFor(method: string, path: string): number {
  const verb = method.toUpperCase();
  if (verb === 'POST' && (path === '/assets' || path === '/board-files')) return ASSET_BODY_LIMIT;
  if (verb === 'PUT' && /^\/(boards|articles)\/[^/]+$/.test(path)) return DOCUMENT_BODY_LIMIT;
  return DEFAULT_BODY_LIMIT;
}

function limiter(maxSize: number): MiddlewareHandler {
  return bodyLimit({
    maxSize,
    onError: (c) => c.json({ error: 'payload_too_large', maxBytes: maxSize }, 413),
  });
}

const limiters = new Map<number, MiddlewareHandler>(
  [DEFAULT_BODY_LIMIT, ASSET_BODY_LIMIT, DOCUMENT_BODY_LIMIT].map((size) => [size, limiter(size)]),
);

/** Rejects oversized request bodies with 413 before a handler buffers them. */
export const requestBodyLimit: MiddlewareHandler = (c, next) =>
  limiters.get(maxBodyBytesFor(c.req.method, c.req.path))!(c, next);
