import type { CSSProperties } from 'react';
import type { Point } from '@/types';
import type { TextEditorState } from './types';

export const TOUCH_DOUBLE_TAP_MAX_DISTANCE_PX = 24;
export const TOUCH_DOUBLE_TAP_MAX_INTERVAL_MS = 320;
export const TOUCH_LONG_PRESS_MS = 450;
export const TOUCH_LONG_PRESS_MAX_MOVE_PX = 10;
export const IOS_ANTI_ZOOM_MIN_FONT_PX = 16;
export const KEYBOARD_AVOIDANCE_MIN_GAP_PX = 32;

export type TouchTapSample = {
  time: number;
  screen: Point;
  targetId?: string;
};

/**
 * Recognizes finger double-taps within 24px spatial tolerance and 320ms interval.
 */
export function isTouchDoubleTap(
  prev: TouchTapSample | null | undefined,
  next: TouchTapSample,
): boolean {
  if (!prev) return false;
  if (prev.targetId !== next.targetId) return false;
  const dt = next.time - prev.time;
  if (dt < 0 || dt > TOUCH_DOUBLE_TAP_MAX_INTERVAL_MS) return false;
  const dist = Math.hypot(next.screen.x - prev.screen.x, next.screen.y - prev.screen.y);
  return dist <= TOUCH_DOUBLE_TAP_MAX_DISTANCE_PX;
}

/**
 * Returns true if the touch moved far enough (>= 10px) to cancel a pending long-press menu.
 */
export function shouldCancelLongPress(start: Point, current: Point): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) >= TOUCH_LONG_PRESS_MAX_MOVE_PX;
}

/**
 * Computes the Stage Y offset delta needed so an inline `<textarea>` bottom edge
 * stays at least `minGapPx` (32px) above the soft keyboard top (`visualViewport.offsetTop + visualViewport.height`).
 * Returns a negative number (move stage up) when obstructed, or `0` when already clear.
 */
export function computeKeyboardAvoidanceDeltaY(
  editorBottomPx: number,
  keyboardTopPx: number,
  minGapPx = KEYBOARD_AVOIDANCE_MIN_GAP_PX,
): number {
  const safeBottomLimit = keyboardTopPx - minGapPx;
  if (editorBottomPx <= safeBottomLimit) return 0;
  return Math.round(safeBottomLimit - editorBottomPx);
}

/**
 * Computes inline `<textarea>` CSS styles that align 100% with the canvas shape
 * while enforcing computed `font-size >= 16px` via inverse CSS `transform: scale()`
 * whenever `shapeFontSize * stageScale < 16`, preventing iOS Safari auto-zoom.
 */
export function computeInlineTextareaStyle(
  textEditor: Pick<TextEditorState, 'x' | 'y' | 'width' | 'height' | 'color' | 'fontFamily' | 'fontSize'>,
  scale: number,
): CSSProperties {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const targetFontPx = Math.max(8, textEditor.fontSize * safeScale);

  const base: CSSProperties = {
    left: textEditor.x,
    top: textEditor.y,
    color: textEditor.color,
    fontFamily: textEditor.fontFamily,
    backgroundColor: 'transparent',
    border: 0,
    borderRadius: 0,
    boxShadow: 'none',
  };

  if (targetFontPx < IOS_ANTI_ZOOM_MIN_FONT_PX) {
    const ratio = targetFontPx / IOS_ANTI_ZOOM_MIN_FONT_PX;
    const inverse = IOS_ANTI_ZOOM_MIN_FONT_PX / targetFontPx;
    return {
      ...base,
      width: textEditor.width * inverse,
      height: textEditor.height * inverse,
      fontSize: `${IOS_ANTI_ZOOM_MIN_FONT_PX}px`,
      transform: `scale(${ratio})`,
      transformOrigin: 'top left',
    };
  }

  return {
    ...base,
    width: textEditor.width,
    height: textEditor.height,
    fontSize: `${targetFontPx}px`,
  };
}
