import { validateFile } from '@/lib/fileValidation';
import { compressImageFile } from './imageCodec';
import type { CompressedImage } from './imageCodec';
import type { InsertableImage } from './imageLayout';

/** Bounded batch CPU, memory and scene growth; the same cap serves paste, drop and upload-modal files. */
export const IMAGE_INSERT_MAX_FILES = 10;

export type PreparedImages = {
  images: InsertableImage[];
  /** Valid files that did not fit IMAGE_INSERT_MAX_FILES. */
  truncated: number;
  /** Unsupported, unreadable or decode-failed files. */
  rejected: number;
};

/**
 * Filters and compresses files sequentially. A giant parallel paste would keep
 * many uncompressed bitmaps alive at once; one-at-a-time bounds decode memory.
 */
export async function prepareImageFiles(
  files: File[],
  compress: (file: File) => Promise<CompressedImage> = compressImageFile,
): Promise<PreparedImages> {
  // Chromium names clipboard images image.png, but some integrations omit a
  // filename entirely. Give those a valid extension before validation.
  const normalized = files.map((file) => (file.name ? file : new File([file], 'image.png', { type: file.type, lastModified: file.lastModified })));
  const valid = normalized.filter((file) => validateFile(file, ['image']).isValid);
  let rejected = normalized.length - valid.length;
  const accepted = valid.slice(0, IMAGE_INSERT_MAX_FILES);
  const truncated = valid.length - accepted.length;
  const images: InsertableImage[] = [];

  for (const file of accepted) {
    try {
      const image = await compress(file);
      images.push({ dataUrl: image.dataUrl, width: image.width, height: image.height, name: file.name || 'image' });
    } catch {
      // A MIME/extension match is not a successful decode: skip this one, not the batch.
      rejected += 1;
    }
  }
  return { images, truncated, rejected };
}
