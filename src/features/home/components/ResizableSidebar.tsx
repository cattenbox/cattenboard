import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { SidebarMenuButton, SidebarProvider } from '@/components/ui/sidebar';
import {
  DEFAULT_SIDEBAR_STATE,
  SIDEBAR_STATE_STORAGE_KEY,
  getSidebarWidth,
  getToggledSidebarState,
  readSidebarState,
  shouldShowSidebarLabels,
} from '../sidebarSizing';
import { appShellClassName, getRailButtonClassName } from './homeStyles';

type ResizableSidebarState = {
  labelsVisible: boolean;
  toggleButton: ReactNode;
  width: number;
};

type ResizableSidebarProviderProps = {
  children: (state: ResizableSidebarState) => ReactNode;
  collapseLabel: string;
  expandLabel: string;
};

function readStoredSidebarState() {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_STATE;

  return readSidebarState(window.localStorage.getItem(SIDEBAR_STATE_STORAGE_KEY));
}

export function ResizableSidebarProvider({
  children,
  collapseLabel,
  expandLabel,
}: ResizableSidebarProviderProps) {
  const [sidebarState, setSidebarState] = useState(readStoredSidebarState);
  const labelsVisible = shouldShowSidebarLabels(sidebarState);
  const width = getSidebarWidth(sidebarState);

  useEffect(() => {
    window.localStorage.setItem(SIDEBAR_STATE_STORAGE_KEY, sidebarState);
  }, [sidebarState]);

  const toggleSidebarState = useCallback(() => {
    setSidebarState((currentState) => getToggledSidebarState(currentState));
  }, []);

  const toggleButton = useMemo(() => {
    const ToggleIcon = labelsVisible ? PanelLeftClose : PanelLeftOpen;
    const label = labelsVisible ? collapseLabel : expandLabel;

    return (
      <SidebarMenuButton
        type="button"
        className={getRailButtonClassName(labelsVisible)}
        title={label}
        aria-label={label}
        onClick={toggleSidebarState}
      >
        <ToggleIcon size={16} />
        <span>{label}</span>
      </SidebarMenuButton>
    );
  }, [collapseLabel, expandLabel, labelsVisible, toggleSidebarState]);

  const providerStyle = useMemo(
    () =>
      ({
        '--sidebar-width': `${width}px`,
      }) as CSSProperties,
    [width]
  );

  return (
    <SidebarProvider className={appShellClassName} style={providerStyle}>
      {children({ labelsVisible, toggleButton, width })}
    </SidebarProvider>
  );
}
