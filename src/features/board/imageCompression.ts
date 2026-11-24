export const IMAGE_MAX_DIMENSION = 2048;
export const IMAGE_RECOMPRESS_BYTE_THRESHOLD = Math.floor(1.5 * 1024 * 1024);
export const IMAGE_WEBP_QUALITY = 0.85;

export type ImageCompressionPlan =
  | { kind: 'keep' }
  | {
      kind: 'reencode';
      width: number;
      height: number;
      /** Ask for WebP first; `fallbackMimeType` covers browsers without a WebP encoder. */
      mimeType: 'image/webp';
      fallbackMimeType: 'image/jpeg' | 'image/png';
      quality: typeof IMAGE_WEBP_QUALITY;
    };

/**
 * Compression policy, independent of browser APIs. GIFs are never rasterised:
 * doing so would silently destroy animation. Any sufficiently large source is
 * re-encoded at most once, capped to a 2048-pixel longest side.
 */
export function planImageCompression({
  mimeType,
  byteSize,
  naturalWidth,
  naturalHeight,
}: {
  mimeType: string;
  byteSize: number;
  naturalWidth: number;
  naturalHeight: number;
}): ImageCompressionPlan {
  if (mimeType === 'image/gif') return { kind: 'keep' };
  if (naturalWidth <= 0 || naturalHeight <= 0) return { kind: 'keep' };

  const scale = Math.min(1, IMAGE_MAX_DIMENSION / Math.max(naturalWidth, naturalHeight));
  const tooLargeToKeep = byteSize > IMAGE_RECOMPRESS_BYTE_THRESHOLD;
  if (scale === 1 && !tooLargeToKeep) return { kind: 'keep' };

  const width = Math.round(naturalWidth * scale);
  const height = Math.round(naturalHeight * scale);
  // JPEG cannot represent alpha; keep PNG's lossless transparency if WebP is unavailable.
  const fallbackMimeType = mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  return {
    kind: 'reencode',
    width: Math.max(1, width),
    height: Math.max(1, height),
    mimeType: 'image/webp',
    fallbackMimeType,
    quality: IMAGE_WEBP_QUALITY,
  };
}

/** A source that was genuinely shrunk must not grow through a failed WebP/PNG fallback. */
export function shouldUseEncodedImage({
  originalByteSize,
  encodedByteSize,
  originalMimeType,
  plan,
}: {
  originalByteSize: number;
  encodedByteSize: number;
  originalMimeType: string;
  plan: ImageCompressionPlan;
}): boolean {
  return plan.kind === 'reencode' && (encodedByteSize < originalByteSize || originalMimeType === 'image/jpeg');
}
