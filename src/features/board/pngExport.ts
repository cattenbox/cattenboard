export type PngExportResult =
  | { status: 'ok'; dataUrl: string }
  | { status: 'empty' }
  /** Some visible cross-origin image was loaded without a CORS response, tainting the export canvas. */
  | { status: 'blocked' };

/** Maximum output raster edge (px) to avoid WebKit / iOS canvas allocation crashes. */
export const PNG_EXPORT_MAX_SIDE = 4096;

/** Delay (ms) before revoking download object URLs so iOS Safari finishes reading the blob. */
export const DEFAULT_BLOB_REVOKE_DELAY_MS = 60_000;

/** Throw other canvas errors: those are export failures, not a user-fixable host CORS policy. */
export function isCanvasTaintedError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'SecurityError';
}

/**
 * Computes the Konva export pixelRatio capped so `max(width, height) * pixelRatio <= maxSide` (default 4096px)
 * while aiming for 2x natural board resolution on normal-sized boards.
 */
export function computeClampedPngExportPixelRatio(
  width: number,
  height: number,
  scale: number,
  maxSide = PNG_EXPORT_MAX_SIDE,
): number {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const maxEdge = Math.max(width, height);
  if (!Number.isFinite(maxEdge) || maxEdge <= 0) return 1;
  const desired = 2 / safeScale;
  const cap = maxSide / maxEdge;
  return Math.max(0.01, Math.min(desired, cap));
}

/**
 * Schedules `URL.revokeObjectURL` after a generous delay (default 60s) so iOS Safari
 * never fails or shows a blank page when opening/downloading blob URLs.
 */
export function scheduleRevokeObjectUrl(
  url: string,
  delayMs = DEFAULT_BLOB_REVOKE_DELAY_MS,
  revokeFn: (objectUrl: string) => void = (objectUrl) => URL.revokeObjectURL(objectUrl),
  scheduleFn: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
): unknown {
  return scheduleFn(() => {
    try {
      revokeFn(url);
    } catch {
      // Ignore already-revoked or unsupported URL errors
    }
  }, Math.max(0, delayMs));
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, payload] = dataUrl.split(',', 2);
  const mimeMatch = /data:([^;]+)/.exec(header ?? '');
  const mime = mimeMatch?.[1] || 'image/png';
  const binary = atob(payload ?? '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function downloadBlobSafely(
  blob: Blob,
  fileName: string,
  delayMs = DEFAULT_BLOB_REVOKE_DELAY_MS,
): string {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  scheduleRevokeObjectUrl(url, delayMs);
  return url;
}
