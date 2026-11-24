import type { BoardShape } from '@/types';

/** Refuse legacy oversized/URL data sources rather than failing an upload on every board open. */
export const EMBEDDED_IMAGE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

const UPLOADABLE_IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|gif|webp);base64,(.*)$/i;

/** Keep in sync with server/boardFiles.ts and src/lib/fileValidation.ts allowlists. */
export function isUploadableImageDataUrl(src: string, maxBytes = EMBEDDED_IMAGE_UPLOAD_MAX_BYTES): boolean {
  const match = UPLOADABLE_IMAGE_DATA_URL.exec(src);
  if (!match) return false;
  const base64 = match[1];
  return base64.length > 0 && base64.length % 4 === 0 && Math.floor(base64.length / 4) * 3 <= maxBytes;
}

/** Every distinct embedded image on the board; repeated identical sources upload once. */
export function collectEmbeddedImageSources(shapes: BoardShape[]): string[] {
  const sources = new Set<string>();
  for (const shape of shapes) {
    if (shape.type === 'image' && isUploadableImageDataUrl(shape.src)) sources.add(shape.src);
  }
  return [...sources];
}

export type ImageFileReference = { url: string; fileId: string };
export type ImageFileReplacementMap = ReadonlyMap<string, ImageFileReference>;

/**
 * Rewrites sources wherever they are still present, but leaves moved, resized,
 * renamed or deleted images alone. Identity is preserved for a no-op array and
 * for shared shape objects across history entries.
 */
export function createImageSourceReplacer(replacements: ImageFileReplacementMap) {
  const cache = new WeakMap<BoardShape, BoardShape>();
  return (shapes: BoardShape[]): BoardShape[] => {
    let changed = false;
    const next = shapes.map((shape): BoardShape => {
      const cached = cache.get(shape);
      if (cached) {
        changed = true;
        return cached;
      }
      if (shape.type !== 'image') return shape;
      const replacement = replacements.get(shape.src);
      if (!replacement) return shape;
      const replaced: BoardShape = { ...shape, src: replacement.url, fileId: replacement.fileId };
      cache.set(shape, replaced);
      changed = true;
      return replaced;
    });
    return changed ? next : shapes;
  };
}

export type EmbeddedImageMigrationOptions = {
  sources: string[];
  upload: (source: string) => Promise<ImageFileReference>;
  /** Applies one completed upload to live shapes and all history entries. Return true if changed. */
  apply: (replacements: ImageFileReplacementMap) => boolean | Promise<boolean>;
  /** Checked before and after each upload so board switches never touch the new board. */
  shouldStop: () => boolean;
};

/**
 * Sequentially uploads embedded sources, applying progress immediately after
 * each file. A failure leaves that source for the next session; it does not
 * prevent the other images from being migrated. Stopping skips later sources.
 */
export async function migrateEmbeddedImages({
  sources,
  upload,
  apply,
  shouldStop,
}: EmbeddedImageMigrationOptions): Promise<{ uploaded: number; failed: number; stopped: boolean }> {
  let uploaded = 0;
  let failed = 0;
  let stopped = false;

  for (const source of sources) {
    if (shouldStop()) {
      stopped = true;
      break;
    }

    try {
      const file = await upload(source);
      if (shouldStop()) {
        stopped = true;
        break;
      }
      await apply(new Map([[source, file]]));
      uploaded += 1;
    } catch {
      failed += 1;
    }
  }

  return { uploaded, failed, stopped };
}
