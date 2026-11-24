import { planImageCompression, shouldUseEncodedImage } from './imageCompression';
import type { ImageCompressionPlan } from './imageCompression';
import { loadBoardImage } from './imageLoader';

export type CompressedImage = {
  dataUrl: string;
  width: number;
  height: number;
  mimeType: string;
  byteSize: number;
};

/** Thin browser boundary; the policy it applies is unit tested in imageCompression.ts. */
export async function compressImageFile(file: File): Promise<CompressedImage> {
  const sourceUrl = URL.createObjectURL(file);
  let image: HTMLImageElement;
  try {
    image = await loadBoardImage(sourceUrl);
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }

  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!width || !height) throw new Error('Unable to decode image');

  const plan = planImageCompression({
    mimeType: file.type.toLowerCase(),
    byteSize: file.size,
    naturalWidth: width,
    naturalHeight: height,
  });
  if (plan.kind === 'keep') {
    return { dataUrl: await readBlobAsDataUrl(file), width, height, mimeType: file.type.toLowerCase(), byteSize: file.size };
  }

  // Draw the original (not a resized preview), then export through a real blob.
  // Its actual MIME type is checked because HTMLCanvasElement falls back to PNG
  // silently when WebP is unsupported; never accept a lie in src's data: header.
  const encoded = await encodeImage(image, plan);
  if (encoded && shouldUseEncodedImage({ originalByteSize: file.size, encodedByteSize: encoded.byteSize, originalMimeType: file.type.toLowerCase(), plan })) {
    return encoded;
  }

  return { dataUrl: await readBlobAsDataUrl(file), width, height, mimeType: file.type.toLowerCase(), byteSize: file.size };
}

async function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Unable to read image'));
    reader.readAsDataURL(blob);
  });
}

async function encodeImage(image: HTMLImageElement, plan: Extract<ImageCompressionPlan, { kind: 'reencode' }>): Promise<CompressedImage | null> {
  const canvas = document.createElement('canvas');
  canvas.width = plan.width;
  canvas.height = plan.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(image, 0, 0, plan.width, plan.height);

  for (const mimeType of [plan.mimeType, plan.fallbackMimeType]) {
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, plan.quality));
      if (!blob) continue;
      // If the browser ignores an unsupported type the blob says what really came out.
      if (blob.type !== mimeType) continue;
      return { dataUrl: await readBlobAsDataUrl(blob), width: plan.width, height: plan.height, mimeType: blob.type, byteSize: blob.size };
    } catch {
      // SecurityError for a tainted canvas, or a browser codec failure: try the fallback.
    }
  }
  return null;
}
