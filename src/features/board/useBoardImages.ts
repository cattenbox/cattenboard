import { useEffect, useRef } from 'react';
import { createBoardImageIdleQueue, observeBoardImageInteractions } from './boardImageIdleQueue';
import { toast } from 'sonner';
import { createId } from './canvasGeometry';
import { prepareImageFiles, IMAGE_INSERT_MAX_FILES } from './imageInsertion';
import { buildImageShapes } from './imageLayout';
import { loadBoardImage } from './imageLoader';
import { collectEmbeddedImageSources, createImageSourceReplacer, migrateEmbeddedImages } from './boardImageFiles';
import type { ImageFileReference } from './boardImageFiles';
import type { InsertableImage } from './imageLayout';
import type { Messages } from '@/i18n';
import type { BoardShape, Point } from '@/types';

export const BOARD_IMAGE_UPLOAD_TOAST_ID = 'board-image-uploads';

export type BoardImageMessages = Pick<
  Messages,
  'unsupportedAsset' | 'imageUploadingCount' | 'imageUploadFailed' | 'imageTooMany' | 'imageInsertFailed'
>;

type ImageUploader = (source: string) => Promise<ImageFileReference>;

type UseBoardImagesOptions = {
  /** Suppresses opening-board migration until auth is loaded and a saved board can be identified. */
  enabled: boolean;
  signal: AbortSignal;
  boardId: string;
  ownerId: string;
  /** Synchronous board id from App's currentBoardIdRef, checked before every background replacement. */
  getBoardId: () => string;
  getShapes: () => BoardShape[];
  getViewCenter: () => Point;
  t: BoardImageMessages;
  canUpload: boolean;
  notify: (message: string, kind?: 'success' | 'error' | 'info' | 'warning' | 'loading') => void;
  select: (ids: string[]) => void;
  finishTool: () => void;
  commit: (shapes: BoardShape[]) => void;
  rewrite: (transform: (shapes: BoardShape[]) => BoardShape[]) => boolean;
  markDirty: () => void;
  upload?: ImageUploader;
};

/** Decode asynchronously, then wait for canvas previews to commit before inserting
 * or rewriting sources. A batch remains one history operation; uploads rewrite
 * existing history without creating an extra undo step.
 */
export function useBoardImages(options: UseBoardImagesOptions) {
  const latest = useRef(options);
  latest.current = options;
  const pendingUploadCount = useRef(0);

  const lifecycle = useRef({ scope: '', generation: 0, mounted: false });
  const scope = JSON.stringify([options.boardId, options.ownerId]);
  if (lifecycle.current.scope !== scope) {
    lifecycle.current.scope = scope;
    lifecycle.current.generation++;
  }
  const idle = useRef<ReturnType<typeof createBoardImageIdleQueue> | null>(null);
  useEffect(() => {
    lifecycle.current.mounted = true;
    const interactions = observeBoardImageInteractions(document);
    const queue = createBoardImageIdleQueue(interactions.isBusy);
    idle.current = queue;
    return () => {
      lifecycle.current.mounted = false;
      lifecycle.current.generation++;
      queue.dispose();
      interactions.dispose();
      idle.current = null;
      toast.dismiss(BOARD_IMAGE_UPLOAD_TOAST_ID);
    };
  }, []);

  const captureValidity = () => {
    const generation = lifecycle.current.generation;
    const board = latest.current.getBoardId();
    return () => !options.signal.aborted && lifecycle.current.mounted &&
      lifecycle.current.generation === generation && latest.current.getBoardId() === board;
  };
  const whenIdle = (valid: () => boolean, apply: () => void) =>
    idle.current?.run(valid, apply) ?? Promise.resolve(false);
  const applySourceReplacements = (valid: () => boolean, replacements: ReadonlyMap<string, ImageFileReference>) =>
    whenIdle(valid, () => {
      const state = latest.current;
      if (state.rewrite(createImageSourceReplacer(replacements))) state.markDirty();
    });

  const uploadSourcesInBackground = (sources: string[]) => {
    const state = latest.current;
    if (!state.canUpload || !state.upload) return;
    const unique = collectEmbeddedImageSources(state.getShapes()).filter((source) => sources.includes(source));
    if (unique.length === 0) return;
    const valid = captureValidity();

    // Batch progress is ref-counted so two overlapping batches cannot leave a
    // stale upload toast forever, including a batch stopped at a board switch.
    pendingUploadCount.current += unique.length;
    toast.loading(state.t.imageUploadingCount(pendingUploadCount.current), { id: BOARD_IMAGE_UPLOAD_TOAST_ID, duration: Infinity });

    void migrateEmbeddedImages({
      sources: unique,
      upload: state.upload,
      shouldStop: () => !valid(),
      apply: (replacements) => applySourceReplacements(valid, replacements),
    }).then(({ failed }) => {
      pendingUploadCount.current = Math.max(0, pendingUploadCount.current - unique.length);
      if (!lifecycle.current.mounted) return;
      if (pendingUploadCount.current > 0) {
        toast.loading(latest.current.t.imageUploadingCount(pendingUploadCount.current), { id: BOARD_IMAGE_UPLOAD_TOAST_ID, duration: Infinity });
      } else {
        toast.dismiss(BOARD_IMAGE_UPLOAD_TOAST_ID);
      }
      if (failed > 0 && valid()) {
        latest.current.notify(latest.current.t.imageUploadFailed, 'warning');
      }
    });
  };

  const place = (items: InsertableImage[], center: Point) => {
    const state = latest.current;
    const shapes = buildImageShapes(items, center, createId);
    state.commit([...state.getShapes(), ...shapes]);
    state.select(shapes.map((shape) => shape.id));
    state.finishTool();
    uploadSourcesInBackground(shapes.map((shape) => shape.src));
  };

  const insertImageFiles = async (files: File[], at?: Point) => {
    if (files.length === 0) return;
    const valid = captureValidity();
    const { images, rejected, truncated } = await prepareImageFiles(files);
    if (!valid()) return;
    if (truncated > 0) latest.current.notify(latest.current.t.imageTooMany.replace('{count}', String(IMAGE_INSERT_MAX_FILES)), 'warning');
    if (rejected > 0) latest.current.notify(latest.current.t.unsupportedAsset, 'warning');
    if (images.length === 0) return;
    await whenIdle(valid, () => place(images, at ?? latest.current.getViewCenter()));
  };

  const insertImageFromSource = async (src: string, name: string, at?: Point) => {
    const valid = captureValidity();
    let image: HTMLImageElement;
    try {
      image = await loadBoardImage(src);
    } catch {
      if (!valid()) return;
      latest.current.notify(latest.current.t.imageInsertFailed, 'warning');
      return;
    }
    if (!valid()) return;
    await whenIdle(valid, () => place([{ dataUrl: src, width: image.naturalWidth, height: image.naturalHeight, name }], at ?? latest.current.getViewCenter()));
  };

  // Migrate only when a board opens/changes, never on every edit: a failed
  // upload must stay a data URL until the user opens the board again.
  const { enabled, boardId } = options;
  useEffect(() => {
    const state = latest.current;
    if (!enabled || !state.canUpload || !state.upload) return undefined;
    const sources = collectEmbeddedImageSources(state.getShapes());
    if (sources.length === 0) return undefined;
    let cancelled = false;
    const valid = captureValidity();
    void migrateEmbeddedImages({
      sources,
      upload: state.upload,
      shouldStop: () => cancelled || !valid(),
      apply: (replacements) => applySourceReplacements(() => !cancelled && valid(), replacements),
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, boardId, options.ownerId, options.signal]);

  return { insertImageFiles, insertImageFromSource };
}
