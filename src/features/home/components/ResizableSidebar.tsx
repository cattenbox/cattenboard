import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { SidebarMenuButton, SidebarProvider } from '@/components/ui/sidebar';
import {
  DEFAULT_SIDEBAR_WIDTH,
  EXPANDED_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  SIDEBAR_WIDTH_STORAGE_KEY,
  clampSidebarWidth,
  getToggledSidebarWidth,
  shouldShowSidebarLabels,
} from '../sidebarSizing';
import {
  appShellClassName,
  getRailButtonClassName,
  sidebarResizeHandleClassName,
} from './homeStyles';

type ResizableSidebarState = {
  labelsVisible: boolean;
  resizeHandle: ReactNode;
  toggleButton: ReactNode;
  width: number;
};

type ResizableSidebarProviderProps = {
  children: (state: ResizableSidebarState) => ReactNode;
  collapseLabel: string;
  expandLabel: string;
  resizeLabel: string;
};

function readStoredSidebarWidth() {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_WIDTH;

  const storedWidth = Number(window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
  return storedWidth ? clampSidebarWidth(storedWidth) : DEFAULT_SIDEBAR_WIDTH;
}

export function ResizableSidebarProvider({
  children,
  collapseLabel,
  expandLabel,
  resizeLabel,
}: ResizableSidebarProviderProps) {
  const [width, setWidth] = useState(readStoredSidebarWidth);
  const lastExpandedWidthRef = useRef(
    shouldShowSidebarLabels(width) ? width : EXPANDED_SIDEBAR_WIDTH
  );
  const labelsVisible = shouldShowSidebarLabels(width);

  const updateWidth = useCallback((nextWidth: number) => {
    setWidth(clampSidebarWidth(nextWidth));
  }, []);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
  }, [width]);

  useEffect(() => {
    if (shouldShowSidebarLabels(width)) {
      lastExpandedWidthRef.current = width;
    }
  }, [width]);

  const toggleSidebarWidth = useCallback(() => {
    updateWidth(getToggledSidebarWidth(width, lastExpandedWidthRef.current));
  }, [updateWidth, width]);

  const beginResize = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      updateWidth(event.clientX);

      const previousCursor = document.body.style.cursor;
      const previousUserSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const handlePointerMove = (moveEvent: PointerEvent) => {
        updateWidth(moveEvent.clientX);
      };

      const stopResize = () => {
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', stopResize);
        window.removeEventListener('pointercancel', stopResize);
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', stopResize);
      window.addEventListener('pointercancel', stopResize);
    },
    [updateWidth]
  );

  const handleResizeKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        updateWidth(width - 16);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        updateWidth(width + 16);
      } else if (event.key === 'Home') {
        event.preventDefault();
        updateWidth(MIN_SIDEBAR_WIDTH);
      } else if (event.key === 'End') {
        event.preventDefault();
        updateWidth(MAX_SIDEBAR_WIDTH);
      }
    },
    [updateWidth, width]
  );

  const resizeHandle = useMemo(
    () => (
      <button
        type="button"
        role="separator"
        aria-label={resizeLabel}
        aria-orientation="vertical"
        aria-valuemin={MIN_SIDEBAR_WIDTH}
        aria-valuemax={MAX_SIDEBAR_WIDTH}
        aria-valuenow={width}
        className={sidebarResizeHandleClassName}
        onKeyDown={handleResizeKeyDown}
        onPointerDown={beginResize}
      />
    ),
    [beginResize, handleResizeKeyDown, resizeLabel, width]
  );

  const toggleButton = useMemo(() => {
    const ToggleIcon = labelsVisible ? PanelLeftClose : PanelLeftOpen;
    const label = labelsVisible ? collapseLabel : expandLabel;

    return (
      <SidebarMenuButton
        type="button"
        className={getRailButtonClassName(labelsVisible)}
        title={label}
        aria-label={label}
        onClick={toggleSidebarWidth}
      >
        <ToggleIcon size={16} />
        <span>{label}</span>
      </SidebarMenuButton>
    );
  }, [collapseLabel, expandLabel, labelsVisible, toggleSidebarWidth]);

  const providerStyle = useMemo(
    () =>
      ({
        '--sidebar-width': `${width}px`,
      }) as CSSProperties,
    [width]
  );

  return (
    <SidebarProvider className={appShellClassName} style={providerStyle}>
      {children({ labelsVisible, resizeHandle, toggleButton, width })}
    </SidebarProvider>
  );
}
