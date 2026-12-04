import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import type { BoardShape } from '../../src/types';
import {
  DEFAULT_PREVIEW_FONT_FAMILY,
  PreviewTargetNotFoundError,
  renderBoardToSvg,
  type BoardPreviewBBox,
  type BoardPreviewCropMode,
  type BoardPreviewRenderOptions,
  type BoardPreviewTheme,
} from './boardSvgRenderer';

export {
  DEFAULT_PREVIEW_FONT_FAMILY,
  PreviewTargetNotFoundError,
  renderBoardToSvg,
  type BoardPreviewBBox,
  type BoardPreviewCropMode,
  type BoardPreviewRenderOptions,
  type BoardPreviewTheme,
};

export type BoardPreviewResult = {
  pngBuffer: Uint8Array;
  pngBase64: string;
  mimeType: 'image/png';
  width: number;
  height: number;
  shapeCount: number;
  croppedBy: BoardPreviewCropMode;
  svg: string;
};

let cachedFontFiles: string[] | null = null;

export function getBundledPreviewFontFiles(): string[] {
  if (cachedFontFiles) {
    return cachedFontFiles;
  }

  const currentDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(currentDir, '../assets/fonts/NotoSansSC-Subset.otf'),
    resolve(process.cwd(), 'server/assets/fonts/NotoSansSC-Subset.otf'),
  ];

  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(
      `Bundled preview font asset not found. Checked: ${candidates.join(', ')}`,
    );
  }

  cachedFontFiles = [found];
  return cachedFontFiles;
}

/**
 * Renders a whiteboard's shapes into a deterministic PNG preview using
 * pure-TS SVG generation + `@resvg/resvg-js` rasterization.
 *
 * Security invariants:
 * - Zero Chromium / headless browser subprocesses.
 * - Zero network I/O and zero external resource loading (SSRF-immune).
 * - Uses only bundled open-source Latin + CJK font assets (`loadSystemFonts: false`).
 */
export async function renderBoardPreview(
  shapes: BoardShape[],
  options?: BoardPreviewRenderOptions,
): Promise<BoardPreviewResult> {
  const svgResult = renderBoardToSvg(shapes, options);
  const fontFiles = getBundledPreviewFontFiles();

  const resvg = new Resvg(svgResult.svg, {
    fitTo: {
      mode: 'width',
      value: svgResult.width,
    },
    font: {
      fontFiles,
      loadSystemFonts: false,
      defaultFontFamily: DEFAULT_PREVIEW_FONT_FAMILY,
    },
  });

  const rendered = resvg.render();
  const pngNodeBuffer = rendered.asPng();
  const pngBuffer = new Uint8Array(
    pngNodeBuffer.buffer,
    pngNodeBuffer.byteOffset,
    pngNodeBuffer.byteLength,
  );
  const pngBase64 = Buffer.from(pngBuffer).toString('base64');

  return {
    pngBuffer,
    pngBase64,
    mimeType: 'image/png',
    width: rendered.width,
    height: rendered.height,
    shapeCount: svgResult.shapeCount,
    croppedBy: svgResult.croppedBy,
    svg: svgResult.svg,
  };
}
