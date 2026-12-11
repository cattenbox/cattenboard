import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { messages } from '../src/i18n';
import {
  WorkspaceViewportProvider,
  buildWorkspaceViewportState,
  computeVisualViewportMetrics,
  resolveInitialInputMode,
  resolveInputModeFromPointerType,
  resolveViewportTier,
} from '../src/hooks/useWorkspaceViewport';
import {
  SelectionFloatingBar,
  computeSelectionBarPosition,
} from '../src/features/board/components/SelectionFloatingBar';
import { PhoneCompanionDock } from '../src/features/board/components/PhoneCompanionDock';
import { resolvePhoneBottomSlot } from '../src/features/board/components/BoardWorkspacePage';
import { Topbar } from '../src/components/Topbar';
import { Toolbar } from '../src/components/Toolbar';
import {
  computeInlineTextareaStyle,
  computeKeyboardAvoidanceDeltaY,
  isTouchDoubleTap,
  shouldCancelLongPress,
} from '../src/features/board/touchGestures';
import {
  DEFAULT_BLOB_REVOKE_DELAY_MS,
  PNG_EXPORT_MAX_SIDE,
  computeClampedPngExportPixelRatio,
  scheduleRevokeObjectUrl,
} from '../src/features/board/pngExport';
import { ImageTextureLruCache } from '../src/features/board/imageTextureCache';
import { BoardCollaborationStore } from '../src/features/collaboration/BoardCollaborationStore';
import { BunWebSocketProvider } from '../src/features/collaboration/BunWebSocketProvider';
import { DEFAULT_BOARD_STYLE } from '../src/features/board/defaultStyle';
import type { BoardShape } from '../src/types';

describe('Wave 1: useWorkspaceViewport 4-tier, dynamic inputMode & keyboardInset', () => {
  test('classifies widths into exact 4 tiers: phone, pad-portrait, pad-landscape, desktop', () => {
    expect(resolveViewportTier(375)).toBe('phone');
    expect(resolveViewportTier(390)).toBe('phone');
    expect(resolveViewportTier(639)).toBe('phone');
    expect(resolveViewportTier(640)).toBe('pad-portrait');
    expect(resolveViewportTier(768)).toBe('pad-portrait');
    expect(resolveViewportTier(1023)).toBe('pad-portrait');
    expect(resolveViewportTier(1024)).toBe('pad-landscape');
    expect(resolveViewportTier(1180)).toBe('pad-landscape');
    expect(resolveViewportTier(1279)).toBe('pad-landscape');
    expect(resolveViewportTier(1280)).toBe('desktop');
    expect(resolveViewportTier(1440)).toBe('desktop');
  });

  test('resolves initial inputMode from media queries and updates live from pointerType hot-plug', () => {
    expect(resolveInitialInputMode(true, false)).toBe('touch');
    expect(resolveInitialInputMode(false, true)).toBe('touch');
    expect(resolveInitialInputMode(false, false)).toBe('precision');

    expect(resolveInputModeFromPointerType('touch', 'precision')).toBe('touch');
    expect(resolveInputModeFromPointerType('pen', 'precision')).toBe('touch');
    expect(resolveInputModeFromPointerType('mouse', 'touch')).toBe('precision');
    expect(resolveInputModeFromPointerType('unknown', 'touch')).toBe('touch');
  });

  test('computes keyboardInset, visualViewportHeight, isKeyboardOpen (>80px) and hitSizePx', () => {
    const closed = computeVisualViewportMetrics(844, { height: 844, offsetTop: 0 });
    expect(closed).toEqual({ keyboardInset: 0, visualViewportHeight: 844, isKeyboardOpen: false });

    const smallBar = computeVisualViewportMetrics(844, { height: 780, offsetTop: 0 });
    expect(smallBar).toEqual({ keyboardInset: 64, visualViewportHeight: 780, isKeyboardOpen: false });

    const keyboardOpen = computeVisualViewportMetrics(844, { height: 504, offsetTop: 20 });
    expect(keyboardOpen).toEqual({ keyboardInset: 320, visualViewportHeight: 504, isKeyboardOpen: true });

    const phoneState = buildWorkspaceViewportState({
      width: 390,
      height: 844,
      inputMode: 'touch',
      visualViewport: { height: 524, offsetTop: 0 },
    });
    expect(phoneState.tier).toBe('phone');
    expect(phoneState.isPhone).toBe(true);
    expect(phoneState.isCompactWorkspace).toBe(true);
    expect(phoneState.isTouch).toBe(true);
    expect(phoneState.hitSizePx).toBe(44);
    expect(phoneState.isKeyboardOpen).toBe(true);
    expect(phoneState.keyboardInset).toBe(320);

    const padPrecisionState = buildWorkspaceViewportState({
      width: 1180,
      height: 820,
      inputMode: 'precision',
    });
    expect(padPrecisionState.tier).toBe('pad-landscape');
    expect(padPrecisionState.isCompactWorkspace).toBe(false);
    expect(padPrecisionState.hitSizePx).toBe(32);
  });
});

describe('Wave 1: SelectionFloatingBar dynamic clamping, Phone bar & Locked Unlock Bar', () => {
  test('clamps horizontally using real rightInset and flips below when shape is near topbar', () => {
    // Shape near top-right on a 768px Pad Portrait viewport with zero right panel
    const topRight = computeSelectionBarPosition({
      selectionRect: { minX: 680, minY: 20, maxX: 760, maxY: 110 },
      scale: 1,
      position: { x: 0, y: 0 },
      viewportWidth: 768,
      viewportHeight: 1024,
      barWidth: 360,
      barHeight: 48,
      leftInset: 0,
      rightInset: 0,
      topInset: 64,
      bottomInset: 88,
      gap: 12,
    });
    // Flips 12px below bottom (110 + 12 = 122) because 20 - 48 - 12 < 76
    expect(topRight.flippedBelow).toBe(true);
    expect(topRight.top).toBe(122);
    // Clamped so right edge stays >= 12px from viewport edge: 768 - 12 - 180 = 576
    expect(topRight.left).toBeLessThanOrEqual(768 - 12 - 180);
    expect(topRight.left).toBeGreaterThanOrEqual(12 + 180);

    // Narrow desktop with split pane open (rightInset = 480) clamps cleanly inside canvas region
    const withSplit = computeSelectionBarPosition({
      selectionRect: { minX: 700, minY: 300, maxX: 820, maxY: 420 },
      scale: 1,
      position: { x: 0, y: 0 },
      viewportWidth: 1280,
      viewportHeight: 800,
      barWidth: 340,
      barHeight: 44,
      leftInset: 72,
      rightInset: 504,
      topInset: 68,
      bottomInset: 76,
    });
    expect(withSplit.flippedBelow).toBe(false);
    expect(withSplit.top).toBe(300 - 44 - 12);
    expect(withSplit.left + 170).toBeLessThanOrEqual(1280 - 504 - 12);
    expect(withSplit.left - 170).toBeGreaterThanOrEqual(72 + 12);
  });

  test('renders Phone bottom-docked 6-action SelectionBar and centered Locked Unlock Bar', () => {
    const phoneViewport = buildWorkspaceViewportState({ width: 390, height: 844, inputMode: 'touch' });
    const unlockedSticky: BoardShape = {
      id: 's1',
      type: 'sticky',
      x: 40,
      y: 80,
      width: 178,
      height: 120,
      fill: '#fde68a',
      text: 'Idea',
    };
    const lockedSticky: BoardShape = { ...unlockedSticky, id: 's2', locked: true };

    const phoneBarHtml = renderToStaticMarkup(
      <WorkspaceViewportProvider overrideState={phoneViewport}>
        <SelectionFloatingBar
          selectedShapes={[unlockedSticky]}
          defaultStyle={DEFAULT_BOARD_STYLE}
          scale={1}
          position={{ x: 0, y: 0 }}
          t={messages.zh}
          onStyleChange={() => {}}
          onCommand={() => {}}
          onDeselect={() => {}}
          onOpenMoreStyles={() => {}}
        />
      </WorkspaceViewportProvider>,
    );
    expect(phoneBarHtml).toContain('data-slot="phone-selection-bar"');
    expect(phoneBarHtml).toContain('data-slot="phone-selection-deselect"');
    expect(phoneBarHtml).toContain('data-slot="phone-selection-style"');
    expect(phoneBarHtml).toContain('data-slot="phone-selection-duplicate"');
    expect(phoneBarHtml).toContain('data-slot="phone-selection-copy"');
    expect(phoneBarHtml).toContain('data-slot="phone-selection-ai"');
    expect(phoneBarHtml).toContain('data-slot="phone-selection-more"');
    expect(phoneBarHtml).toContain('data-slot="phone-selection-delete"');

    const unlockBarHtml = renderToStaticMarkup(
      <WorkspaceViewportProvider overrideState={phoneViewport}>
        <SelectionFloatingBar
          selectedShapes={[lockedSticky]}
          defaultStyle={DEFAULT_BOARD_STYLE}
          scale={1}
          position={{ x: 0, y: 0 }}
          t={messages.zh}
          onStyleChange={() => {}}
          onCommand={() => {}}
        />
      </WorkspaceViewportProvider>,
    );
    expect(unlockBarHtml).toContain('data-slot="locked-shape-unlock-bar"');
    expect(unlockBarHtml).toContain(messages.zh.lockedShapeNotice);
    expect(unlockBarHtml).toContain(messages.zh.lockedShapeUnlockAction);
  });

  test('Phone bottom slot state machine guarantees mutually exclusive bottom bar states', () => {
    const unlocked: BoardShape = {
      id: 's1',
      type: 'sticky',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      fill: '#fde68a',
      text: 'x',
    };
    const locked: BoardShape = { ...unlocked, id: 's2', locked: true };

    expect(
      resolvePhoneBottomSlot({
        compactViewMode: 'canvas',
        presenting: false,
        draftReviewOpen: false,
        inspectorOpen: false,
        selectedShapes: [],
        readOnly: false,
      }),
    ).toBe('companion-dock');

    expect(
      resolvePhoneBottomSlot({
        compactViewMode: 'canvas',
        presenting: false,
        draftReviewOpen: false,
        inspectorOpen: false,
        selectedShapes: [unlocked],
        readOnly: false,
      }),
    ).toBe('selection-bar');

    expect(
      resolvePhoneBottomSlot({
        compactViewMode: 'canvas',
        presenting: false,
        draftReviewOpen: false,
        inspectorOpen: true,
        selectedShapes: [unlocked],
        readOnly: false,
      }),
    ).toBe('inspector-sheet');

    expect(
      resolvePhoneBottomSlot({
        compactViewMode: 'canvas',
        presenting: false,
        draftReviewOpen: false,
        inspectorOpen: false,
        selectedShapes: [locked],
        readOnly: false,
      }),
    ).toBe('locked-unlock-bar');

    expect(
      resolvePhoneBottomSlot({
        compactViewMode: 'canvas',
        presenting: false,
        draftReviewOpen: true,
        inspectorOpen: false,
        selectedShapes: [unlocked],
        readOnly: false,
      }),
    ).toBe('diff-sheet');

    expect(
      resolvePhoneBottomSlot({
        compactViewMode: 'article',
        presenting: false,
        draftReviewOpen: false,
        inspectorOpen: false,
        selectedShapes: [],
        readOnly: false,
      }),
    ).toBe('none');
  });

  test('renders Phone 5-entry Companion Dock, compact Topbar, and Pad Portrait marquee toolbar', () => {
    const phoneViewport = buildWorkspaceViewportState({ width: 390, height: 844, inputMode: 'touch' });
    const padPortraitViewport = buildWorkspaceViewportState({ width: 768, height: 1024, inputMode: 'touch' });

    const dockHtml = renderToStaticMarkup(
      <PhoneCompanionDock
        activeTool="select"
        canComment
        unresolvedCommentCount={2}
        t={messages.zh}
        onBrowse={() => {}}
        onQuickSticky={() => {}}
        onQuickPhotoFiles={() => {}}
        onToggleComment={() => {}}
        onOpenAiSheet={() => {}}
      />,
    );
    expect(dockHtml).toContain('data-slot="phone-companion-dock"');
    expect(dockHtml).toContain('data-slot="phone-dock-browse"');
    expect(dockHtml).toContain('data-slot="phone-dock-sticky"');
    expect(dockHtml).toContain('data-slot="phone-dock-photo"');
    expect(dockHtml).toContain('data-slot="phone-dock-comment"');
    expect(dockHtml).toContain('data-slot="phone-dock-comment-dot"');
    expect(dockHtml).toContain('data-slot="phone-dock-ai"');

    const padToolbarHtml = renderToStaticMarkup(
      <WorkspaceViewportProvider overrideState={padPortraitViewport}>
        <Toolbar
          activeTool="select"
          t={messages.zh}
          onToolChange={() => {}}
          toolLocked={false}
          onToolLockChange={() => {}}
          onImageInsert={() => {}}
          onArticleInsert={() => {}}
          canComment
          onTogglePlacingComment={() => {}}
          onAIGenerateBoard={() => {}}
          onUndo={() => {}}
          onRedo={() => {}}
        />
      </WorkspaceViewportProvider>,
    );
    expect(padToolbarHtml).toContain('data-slot="pad-portrait-toolbar"');
    expect(padToolbarHtml).toContain('data-slot="pad-tool-marquee"');
    expect(padToolbarHtml).toContain(messages.zh.tools.marquee);

    const phoneTopbarHtml = renderToStaticMarkup(
      <WorkspaceViewportProvider overrideState={phoneViewport}>
        <Topbar
          zoom={1}
          language="zh"
          boardName="Q4 产品路线图"
          t={messages.zh}
          onZoomIn={() => {}}
          onZoomOut={() => {}}
          onResetView={() => {}}
          onUndo={() => {}}
          onRedo={() => {}}
          onNewBoard={() => {}}
          onOpenHome={() => {}}
          onBoardNameChange={() => {}}
          onLanguageChange={() => {}}
          onExport={() => {}}
          onExportPng={() => {}}
          onImport={() => {}}
          onAIGenerateBoard={() => {}}
          onOpenBilling={() => {}}
          onOpenAssets={() => {}}
          onOpenArticles={() => {}}
          onShare={() => {}}
          canUndo
          canRedo={false}
          compactViewMode="canvas"
        />
      </WorkspaceViewportProvider>,
    );
    expect(phoneTopbarHtml).toContain('data-slot="compact-topbar"');
    expect(phoneTopbarHtml).toContain('data-slot="compact-view-segmented"');
    expect(phoneTopbarHtml).toContain(messages.zh.mobileTabCanvas);
    expect(phoneTopbarHtml).toContain(messages.zh.mobileTabArticle);
  });
});

describe('Wave 1: Inline <textarea> <16px inverse-scale anti-zoom & touch gestures', () => {
  test('uses 16px font-size + inverse CSS scale when targetFontPx < 16 to prevent iOS Safari auto-zoom', () => {
    const style = computeInlineTextareaStyle(
      {
        x: 50,
        y: 80,
        width: 200,
        height: 100,
        color: '#171717',
        fontFamily: 'Inter, sans-serif',
        fontSize: 16,
      },
      0.5, // targetFontPx = 8px (< 16px)
    );

    expect(style.fontSize).toBe('16px');
    expect(style.transform).toBe('scale(0.5)');
    expect(style.transformOrigin).toBe('top left');
    expect(style.width).toBe(400);
    expect(style.height).toBe(200);
    expect(Object.prototype.hasOwnProperty.call(style, 'textAlign')).toBe(false);
  });

  test('keeps direct pixel sizing without transform when targetFontPx >= 16', () => {
    const style = computeInlineTextareaStyle(
      {
        x: 10,
        y: 20,
        width: 240,
        height: 120,
        color: '#171717',
        fontFamily: 'Inter, sans-serif',
        fontSize: 20,
      },
      1,
    );

    expect(style.fontSize).toBe('20px');
    expect(style.transform).toBeUndefined();
    expect(style.width).toBe(240);
    expect(style.height).toBe(120);
  });

  test('enforces touch double-tap tolerance (<=24px, <=320ms), long-press move cancel (>=10px), and 32px keyboard avoidance', () => {
    expect(
      isTouchDoubleTap(
        { time: 1000, screen: { x: 100, y: 100 }, targetId: 's1' },
        { time: 1300, screen: { x: 120, y: 110 }, targetId: 's1' },
      ),
    ).toBe(true);
    // Too far (>24px)
    expect(
      isTouchDoubleTap(
        { time: 1000, screen: { x: 100, y: 100 }, targetId: 's1' },
        { time: 1150, screen: { x: 130, y: 100 }, targetId: 's1' },
      ),
    ).toBe(false);
    // Too slow (>320ms)
    expect(
      isTouchDoubleTap(
        { time: 1000, screen: { x: 100, y: 100 }, targetId: 's1' },
        { time: 1400, screen: { x: 102, y: 102 }, targetId: 's1' },
      ),
    ).toBe(false);

    expect(shouldCancelLongPress({ x: 10, y: 10 }, { x: 15, y: 15 })).toBe(false);
    expect(shouldCancelLongPress({ x: 10, y: 10 }, { x: 20, y: 10 })).toBe(true);

    // Editor bottom 520, keyboard top 500 -> needs -52px delta so bottom sits at 468 (32px above 500)
    expect(computeKeyboardAvoidanceDeltaY(520, 500, 32)).toBe(-52);
    // Already clear
    expect(computeKeyboardAvoidanceDeltaY(400, 500, 32)).toBe(0);
  });
});

describe('Wave 1: 4096px PNG export clamping & delayed revokeObjectURL', () => {
  test('clamps PNG export pixelRatio so max(width, height) * pixelRatio <= 4096px', () => {
    expect(PNG_EXPORT_MAX_SIDE).toBe(4096);

    // Normal board (800x600 at scale 1) gets 2x resolution (1600x1200 <= 4096)
    const normalRatio = computeClampedPngExportPixelRatio(800, 600, 1);
    expect(normalRatio).toBe(2);
    expect(800 * normalRatio).toBeLessThanOrEqual(4096);

    // Huge board (5000x3000 at scale 1) is clamped down so longest edge is <= 4096
    const hugeRatio = computeClampedPngExportPixelRatio(5000, 3000, 1);
    expect(Math.round(5000 * hugeRatio)).toBeLessThanOrEqual(4096);
    expect(hugeRatio).toBeCloseTo(4096 / 5000, 6);

    // Zoomed-out board (1000x800 at scale 0.25 -> desired 8x = 8000px) is capped at 4096px
    const zoomedOutRatio = computeClampedPngExportPixelRatio(1000, 800, 0.25);
    expect(Math.round(1000 * zoomedOutRatio)).toBeLessThanOrEqual(4096);
  });

  test('delays URL.revokeObjectURL by 60_000ms instead of revoking synchronously', () => {
    const revoked: string[] = [];
    const scheduled: Array<{ fn: () => void; ms: number }> = [];

    scheduleRevokeObjectUrl(
      'blob:https://whiteboard.cattenbox.com/abc',
      DEFAULT_BLOB_REVOKE_DELAY_MS,
      (url) => revoked.push(url),
      (fn, ms) => {
        scheduled.push({ fn, ms });
        return 1;
      },
    );

    expect(revoked).toEqual([]);
    expect(scheduled.length).toBe(1);
    expect(scheduled[0].ms).toBe(60_000);

    scheduled[0].fn();
    expect(revoked).toEqual(['blob:https://whiteboard.cattenbox.com/abc']);
  });
});

describe('Wave 1: ImageTextureLruCache bounded eviction & pinning', () => {
  test('evicts oldest unpinned entries beyond capacity while preserving pinned visible shapes', () => {
    const evictedLog: string[] = [];
    const cache = new ImageTextureLruCache<string>(3, {
      onEvict: (key) => evictedLog.push(key),
    });

    cache.set('img-1', 'tex-1');
    cache.set('img-2', 'tex-2');
    cache.set('img-3', 'tex-3');
    // Touch img-1 so img-2 becomes LRU
    expect(cache.get('img-1')).toBe('tex-1');

    // Pin img-2 (currently visible), add img-4 -> img-3 should be evicted instead of pinned img-2
    cache.pin(['img-2']);
    const evicted = cache.set('img-4', 'tex-4');

    expect(evicted).toEqual(['img-3']);
    expect(evictedLog).toEqual(['img-3']);
    expect(cache.has('img-2')).toBe(true);
    expect(cache.has('img-1')).toBe(true);
    expect(cache.has('img-4')).toBe(true);
    expect(cache.has('img-3')).toBe(false);
    expect(cache.size).toBe(3);

    // Unpin img-2 and add img-5 -> img-2 (oldest unpinned) is now evicted cleanly
    cache.pin([]);
    const evicted2 = cache.set('img-5', 'tex-5');
    expect(evicted2).toEqual(['img-2']);
    expect(cache.has('img-2')).toBe(false);
    expect(cache.size).toBe(3);
  });
});

describe('Wave 1: BunWebSocketProvider foreground immediate reconnect (visibilitychange / pageshow / online)', () => {
  test('resets backoff and reconnects immediately on visibilitychange=visible and pageshow', async () => {
    const winListeners = new Map<string, Set<() => void>>();
    const docListeners = new Map<string, Set<() => void>>();
    let visibilityState: 'visible' | 'hidden' = 'hidden';

    const prevWindow = (globalThis as Record<string, unknown>).window;
    const prevDocument = (globalThis as Record<string, unknown>).document;

    (globalThis as Record<string, unknown>).window = {
      location: { origin: 'https://whiteboard.cattenbox.com' },
      addEventListener: (event: string, fn: () => void) => {
        if (!winListeners.has(event)) winListeners.set(event, new Set());
        winListeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        winListeners.get(event)?.delete(fn);
      },
    };
    (globalThis as Record<string, unknown>).document = {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (event: string, fn: () => void) => {
        if (!docListeners.has(event)) docListeners.set(event, new Set());
        docListeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        docListeners.get(event)?.delete(fn);
      },
    };

    let ticketRequests = 0;
    const fakeFetch: typeof fetch = (async () => {
      ticketRequests += 1;
      return new Response('Service Unavailable', { status: 503 });
    }) as unknown as typeof fetch;

    const store = new BoardCollaborationStore();
    const provider = new BunWebSocketProvider({
      boardId: 'board-ios-wake',
      store,
      apiEndpoint: 'https://whiteboard.cattenbox.com/api',
      fetchImpl: fakeFetch,
      // Very long backoff so reconnect ONLY happens immediately when foreground event fires
      initialReconnectDelayMs: 60_000,
      maxReconnectDelayMs: 60_000,
    });

    try {
      provider.connect();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 15));
      expect(ticketRequests).toBe(1);

      // Hidden visibilitychange should NOT reconnect
      visibilityState = 'hidden';
      docListeners.get('visibilitychange')?.forEach((fn) => fn());
      await new Promise((r) => setTimeout(r, 15));
      expect(ticketRequests).toBe(1);

      // Visible visibilitychange resets backoff & immediately reconnects
      visibilityState = 'visible';
      docListeners.get('visibilitychange')?.forEach((fn) => fn());
      await new Promise((r) => setTimeout(r, 15));
      expect(ticketRequests).toBe(2);

      // pageshow (iOS bfcache / app resume) immediately reconnects
      winListeners.get('pageshow')?.forEach((fn) => fn());
      await new Promise((r) => setTimeout(r, 15));
      expect(ticketRequests).toBe(3);

      // online event immediately reconnects
      winListeners.get('online')?.forEach((fn) => fn());
      await new Promise((r) => setTimeout(r, 15));
      expect(ticketRequests).toBe(4);

      // destroy cleans up all listeners
      provider.destroy();
      expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
      expect(winListeners.get('pageshow')?.size ?? 0).toBe(0);
      expect(winListeners.get('online')?.size ?? 0).toBe(0);
    } finally {
      provider.destroy();
      store.destroy();
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
      if (prevDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = prevDocument;
      }
    }
  });
});
