import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type WorkspaceViewportTier = 'phone' | 'pad-portrait' | 'pad-landscape' | 'desktop';
export type WorkspaceInputMode = 'touch' | 'precision';

export type VisualViewportLike = {
  height: number;
  offsetTop: number;
};

export type WorkspaceViewportState = {
  width: number;
  height: number;
  tier: WorkspaceViewportTier;
  inputMode: WorkspaceInputMode;
  keyboardInset: number;
  visualViewportHeight: number;
  isKeyboardOpen: boolean;
  isPhone: boolean;
  isPadPortrait: boolean;
  isPadLandscape: boolean;
  isDesktop: boolean;
  isCompactWorkspace: boolean;
  isTouch: boolean;
  hitSizePx: number;
};

export const KEYBOARD_OPEN_THRESHOLD_PX = 80;
export const TOUCH_HIT_SIZE_PX = 44;
export const PRECISION_HIT_SIZE_PX = 32;

export function resolveViewportTier(width: number): WorkspaceViewportTier {
  if (width < 640) return 'phone';
  if (width < 1024) return 'pad-portrait';
  if (width < 1280) return 'pad-landscape';
  return 'desktop';
}

export function resolveInitialInputMode(
  matchesCoarse: boolean,
  matchesNoHover: boolean,
  hasTouchPointsOnCompactViewport = false,
): WorkspaceInputMode {
  return matchesCoarse || matchesNoHover || hasTouchPointsOnCompactViewport ? 'touch' : 'precision';
}

export function resolveInputModeFromPointerType(
  pointerType: string,
  fallback: WorkspaceInputMode,
): WorkspaceInputMode {
  if (pointerType === 'touch' || pointerType === 'pen') return 'touch';
  if (pointerType === 'mouse') return 'precision';
  return fallback;
}

export function computeVisualViewportMetrics(
  windowInnerHeight: number,
  vv?: VisualViewportLike | null,
): {
  keyboardInset: number;
  visualViewportHeight: number;
  isKeyboardOpen: boolean;
} {
  if (!vv || !Number.isFinite(vv.height)) {
    const safeHeight = Math.max(0, Math.round(windowInnerHeight));
    return {
      keyboardInset: 0,
      visualViewportHeight: safeHeight,
      isKeyboardOpen: false,
    };
  }
  const offsetTop = Number.isFinite(vv.offsetTop) ? vv.offsetTop : 0;
  const keyboardInset = Math.max(0, Math.round(windowInnerHeight - (offsetTop + vv.height)));
  const visualViewportHeight = Math.max(0, Math.round(vv.height));
  return {
    keyboardInset,
    visualViewportHeight,
    isKeyboardOpen: keyboardInset > KEYBOARD_OPEN_THRESHOLD_PX,
  };
}

export function buildWorkspaceViewportState(params: {
  width: number;
  height: number;
  inputMode: WorkspaceInputMode;
  visualViewport?: VisualViewportLike | null;
}): WorkspaceViewportState {
  const width = Math.max(0, Math.round(params.width));
  const height = Math.max(0, Math.round(params.height));
  const tier = resolveViewportTier(width);
  const { keyboardInset, visualViewportHeight, isKeyboardOpen } = computeVisualViewportMetrics(
    height,
    params.visualViewport,
  );
  const isTouch = params.inputMode === 'touch';

  return {
    width,
    height,
    tier,
    inputMode: params.inputMode,
    keyboardInset,
    visualViewportHeight,
    isKeyboardOpen,
    isPhone: tier === 'phone',
    isPadPortrait: tier === 'pad-portrait',
    isPadLandscape: tier === 'pad-landscape',
    isDesktop: tier === 'desktop',
    isCompactWorkspace: tier === 'phone' || tier === 'pad-portrait',
    isTouch,
    hitSizePx: isTouch ? TOUCH_HIT_SIZE_PX : PRECISION_HIT_SIZE_PX,
  };
}

const DEFAULT_DESKTOP_VIEWPORT_STATE: WorkspaceViewportState = buildWorkspaceViewportState({
  width: 1440,
  height: 900,
  inputMode: 'precision',
});

function readBrowserViewportState(inputModeOverride?: WorkspaceInputMode): WorkspaceViewportState {
  if (typeof window === 'undefined') {
    return DEFAULT_DESKTOP_VIEWPORT_STATE;
  }
  const matchesCoarse =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  const matchesNoHover =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: none)').matches
      : false;
  const hasTouchPointsOnCompactViewport =
    window.innerWidth < 1280 &&
    typeof navigator !== 'undefined' &&
    typeof navigator.maxTouchPoints === 'number' &&
    navigator.maxTouchPoints > 0;
  const inputMode =
    inputModeOverride ??
    resolveInitialInputMode(matchesCoarse, matchesNoHover, hasTouchPointsOnCompactViewport);
  const vv = window.visualViewport
    ? { height: window.visualViewport.height, offsetTop: window.visualViewport.offsetTop }
    : null;
  return buildWorkspaceViewportState({
    width: window.innerWidth,
    height: window.innerHeight,
    inputMode,
    visualViewport: vv,
  });
}

function writeViewportCssVariables(state: WorkspaceViewportState) {
  if (typeof document === 'undefined' || !document.documentElement?.style) return;
  document.documentElement.style.setProperty('--keyboard-inset', `${state.keyboardInset}px`);
  document.documentElement.style.setProperty(
    '--visual-viewport-h',
    `${state.visualViewportHeight}px`,
  );
}

function useWorkspaceViewportInternal(): WorkspaceViewportState {
  const [state, setState] = useState<WorkspaceViewportState>(() => readBrowserViewportState());
  const inputModeRef = useRef<WorkspaceInputMode>(state.inputMode);
  inputModeRef.current = state.inputMode;

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    let rafId: number | null = null;
    const syncViewport = (nextInputMode?: WorkspaceInputMode) => {
      if (nextInputMode) {
        inputModeRef.current = nextInputMode;
      }
      const next = readBrowserViewportState(inputModeRef.current);
      writeViewportCssVariables(next);
      setState((prev) => {
        if (
          prev.width === next.width &&
          prev.height === next.height &&
          prev.tier === next.tier &&
          prev.inputMode === next.inputMode &&
          prev.keyboardInset === next.keyboardInset &&
          prev.visualViewportHeight === next.visualViewportHeight &&
          prev.isKeyboardOpen === next.isKeyboardOpen
        ) {
          return prev;
        }
        return next;
      });
    };

    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncViewport();
      });
    };

    syncViewport();

    const coarseMql =
      typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
    const noHoverMql =
      typeof window.matchMedia === 'function' ? window.matchMedia('(hover: none)') : null;

    const handleMediaChange = () => {
      const hasTouchPointsOnCompactViewport =
        window.innerWidth < 1280 &&
        typeof navigator !== 'undefined' &&
        typeof navigator.maxTouchPoints === 'number' &&
        navigator.maxTouchPoints > 0;
      const nextMode = resolveInitialInputMode(
        Boolean(coarseMql?.matches),
        Boolean(noHoverMql?.matches),
        hasTouchPointsOnCompactViewport,
      );
      syncViewport(nextMode);
    };

    const handlePointerDown = (event: PointerEvent) => {
      const nextMode = resolveInputModeFromPointerType(event.pointerType, inputModeRef.current);
      if (nextMode !== inputModeRef.current) {
        syncViewport(nextMode);
      }
    };

    window.addEventListener('resize', scheduleSync, { passive: true });
    window.addEventListener('pointerdown', handlePointerDown, { passive: true, capture: true });

    coarseMql?.addEventListener?.('change', handleMediaChange);
    noHoverMql?.addEventListener?.('change', handleMediaChange);

    const vv = window.visualViewport;
    vv?.addEventListener?.('resize', scheduleSync);
    vv?.addEventListener?.('scroll', scheduleSync);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('pointerdown', handlePointerDown, true);
      coarseMql?.removeEventListener?.('change', handleMediaChange);
      noHoverMql?.removeEventListener?.('change', handleMediaChange);
      vv?.removeEventListener?.('resize', scheduleSync);
      vv?.removeEventListener?.('scroll', scheduleSync);
    };
  }, []);

  return state;
}

const WorkspaceViewportContext = createContext<WorkspaceViewportState | null>(null);

export function WorkspaceViewportProvider({
  children,
  overrideState,
}: {
  children: ReactNode;
  overrideState?: WorkspaceViewportState;
}) {
  const detected = useWorkspaceViewportInternal();
  const value = overrideState ?? detected;
  return createElement(WorkspaceViewportContext.Provider, { value }, children);
}

export function useWorkspaceViewport(): WorkspaceViewportState {
  const ctx = useContext(WorkspaceViewportContext);
  if (ctx) return ctx;
  return readBrowserViewportState();
}
