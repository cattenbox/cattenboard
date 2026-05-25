import { OrganizationSwitcher, useAuth, useOrganizationList } from '@clerk/clerk-react';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import type { BoardHomeProps, Scope } from '../types';

export function OrganizationWorkspaceGate({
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

  useEffect(() => {
    if (!auth.isSignedIn || !isLoaded || auth.orgId || !firstWorkspaceId || !setActive) return;
    void setActive({ organization: firstWorkspaceId });
  }, [auth.isSignedIn, auth.orgId, firstWorkspaceId, isLoaded, setActive]);

  useEffect(() => {
    if (auth.isSignedIn && auth.orgId && scope.workspaceId !== auth.orgId) {
      onScopeChange({ workspaceId: auth.orgId, projectId: 'default' });
    }
  }, [auth.isSignedIn, auth.orgId, onScopeChange, scope.workspaceId]);

  if (!auth.isLoaded || !isLoaded || userMemberships.isLoading) {
    return (
      <section className="auth-config-panel">
        <p className="board-home-status">{t.loading}</p>
      </section>
    );
  }

  if (!auth.orgId) {
    return (
      <section className="auth-config-panel">
        <h2>{t.organizationRequiredTitle}</h2>
        <p className="board-home-status">{t.organizationRequiredSubtitle}</p>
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

export function WorkspaceSwitcher(_props: Pick<BoardHomeProps, 't'> & {
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
}) {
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
