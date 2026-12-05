import { OrganizationSwitcher, useAuth, useOrganizationList } from '@clerk/clerk-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { readDevE2EAuthBridge, useAppAuth } from '@/lib/appAuth';
import { showToast } from '@/lib/notifications';
import type { BoardHomeProps, Scope } from '../types';
import { HomeLoadingShell } from './HomeSkeletons';
import {
  authConfigPanelClassName,
  statusTextClassName,
} from './homeStyles';

export function OrganizationWorkspaceGate(
  props: Pick<BoardHomeProps, 't'> & {
    scope: Scope;
    onScopeChange: (scope: Scope) => void;
    children: (scope: Scope) => ReactNode;
  },
) {
  if (readDevE2EAuthBridge()) {
    return <DevBridgeOrganizationWorkspaceGate {...props} />;
  }
  return <ClerkOrganizationWorkspaceGate {...props} />;
}

function DevBridgeOrganizationWorkspaceGate({
  children,
  scope,
}: Pick<BoardHomeProps, 't'> & {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  children: (scope: Scope) => ReactNode;
}) {
  const appAuth = useAppAuth();
  const activeScope: Scope = {
    workspaceId: appAuth.orgId || scope.workspaceId || 'default',
    projectId: scope.projectId || 'default',
  };
  return <>{children(activeScope)}</>;
}

function ClerkOrganizationWorkspaceGate({
  children,
  scope,
  t,
  onScopeChange,
}: Pick<BoardHomeProps, 't'> & {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  children: (scope: Scope) => ReactNode;
}) {
  const auth = useAuth();
  const { isLoaded, setActive, userMemberships } = useOrganizationList({ userMemberships: true });
  const memberships = userMemberships.data ?? [];
  const firstWorkspaceId = memberships[0]?.organization.id;
  const [pendingWorkspaceId, setPendingWorkspaceId] = useState<string | null>(null);
  const [activationFailed, setActivationFailed] = useState(false);

  useEffect(() => {
    if (!auth.orgId) return;
    setPendingWorkspaceId(null);
    setActivationFailed(false);
  }, [auth.orgId]);

  useEffect(() => {
    if (!auth.isSignedIn || !isLoaded || auth.orgId || !firstWorkspaceId || !setActive || pendingWorkspaceId === firstWorkspaceId) return;

    let cancelled = false;
    setPendingWorkspaceId(firstWorkspaceId);
    setActivationFailed(false);
    void setActive({ organization: firstWorkspaceId }).catch(() => {
      if (cancelled) return;
      setPendingWorkspaceId(null);
      setActivationFailed(true);
      showToast(t.loadFailed, 'error');
    });

    return () => {
      cancelled = true;
    };
  }, [auth.isSignedIn, auth.orgId, firstWorkspaceId, isLoaded, pendingWorkspaceId, setActive, t.loadFailed]);

  useEffect(() => {
    if (auth.isSignedIn && auth.orgId && scope.workspaceId !== auth.orgId) {
      onScopeChange({ workspaceId: auth.orgId, projectId: 'default' });
    }
  }, [auth.isSignedIn, auth.orgId, onScopeChange, scope.workspaceId]);

  const isResolvingWorkspace = auth.isSignedIn && !auth.orgId && Boolean(firstWorkspaceId) && !activationFailed;
  const hasActiveOrg = Boolean(auth.orgId);
  const shouldShowLoading = !auth.isLoaded ||
    (!hasActiveOrg && (!isLoaded || userMemberships.isLoading || isResolvingWorkspace || pendingWorkspaceId));

  if (shouldShowLoading) {
    return <HomeLoadingShell t={t} />;
  }

  if (!auth.orgId) {
    return (
      <section className={authConfigPanelClassName}>
        <h2>{t.organizationRequiredTitle}</h2>
        <p className={statusTextClassName}>{t.organizationRequiredSubtitle}</p>
        <ClerkWorkspaceSwitcher />
      </section>
    );
  }

  const activeScope = {
    workspaceId: auth.orgId,
    projectId: scope.workspaceId === auth.orgId ? scope.projectId : 'default',
  };

  return <>{children(activeScope)}</>;
}

export function WorkspaceSwitcher(props: Pick<BoardHomeProps, 't'> & {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
}) {
  if (readDevE2EAuthBridge()) {
    return (
      <div className="workspace-switcher text-sm font-bold text-slate-900 dark:text-white">
        {props.scope.workspaceId}
      </div>
    );
  }
  return <ClerkWorkspaceSwitcher />;
}

function ClerkWorkspaceSwitcher() {
  return (
    <div className="workspace-switcher clerk-workspace-switcher">
      <OrganizationSwitcher
        hidePersonal
        appearance={{
          elements: {
            rootBox: 'clerk-workspace-root',
            organizationSwitcherTrigger: 'workspace-title-button clerk-workspace-trigger',
            organizationSwitcherTriggerIcon: 'clerk-workspace-trigger-icon',
            organizationPreviewMainIdentifier: 'clerk-workspace-name',
          },
        }}
      />
    </div>
  );
}
