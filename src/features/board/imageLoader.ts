/** Data/blob URLs and relative same-origin paths never taint the canvas. */
export function shouldRequestImageCors(src: string): boolean {
  return /^https?:\/\//i.test(src);
}

/** Absolute HTTP(S) board files are requested with CORS so PNG export can read them. */
export type BoardImageFactory = (src: string) => HTMLImageElement;

/**
 * Loads cross-origin images anonymously first so the canvas stays untainted.
 * The no-CORS retry keeps visibly rendering hosts without a CORS policy; those
 * images remain unexportable and the PNG exporter reports that distinctly.
 *
 * A cache-busting reader is intentionally not added: rebuilds of the visible
 * renderer must not change board file URLs or introduce duplicate requests.
 */
export async function loadBoardImage(src: string, createImage: BoardImageFactory = () => new window.Image()): Promise<HTMLImageElement> {
  const cors = shouldRequestImageCors(src);

  const attempt = (anonymous: boolean) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const image = createImage(src);
      if (anonymous) image.crossOrigin = 'anonymous';
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Unable to load image: ${src}`));
      image.src = src;
    });

  if (!cors) return attempt(false);
  try {
    return await attempt(true);
  } catch (error) {
    // Keep the original display failure only if the fallback also fails.
    return attempt(false).catch(() => Promise.reject(error));
  }
}
