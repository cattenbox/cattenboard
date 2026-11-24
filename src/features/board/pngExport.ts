export type PngExportResult =
  | { status: 'ok'; dataUrl: string }
  | { status: 'empty' }
  /** Some visible cross-origin image was loaded without a CORS response, tainting the export canvas. */
  | { status: 'blocked' };

/** Throw other canvas errors: those are export failures, not a user-fixable host CORS policy. */
export function isCanvasTaintedError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'SecurityError';
}
