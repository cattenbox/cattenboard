import { describe, expect, test } from 'bun:test';
import { resolveAgentEditorScopeForAuth } from '../src/features/agents/components/AgentLibrary';

describe('agent editor workspace scope', () => {
  test('uses the active Clerk organization instead of a stale route workspace', () => {
    expect(
      resolveAgentEditorScopeForAuth(
        { workspaceId: 'default', projectId: 'old-project' },
        { isSignedIn: true, orgId: 'org_active' },
      ),
    ).toEqual({ workspaceId: 'org_active', projectId: 'default' });
  });

  test('preserves project when the route workspace already matches the active organization', () => {
    expect(
      resolveAgentEditorScopeForAuth(
        { workspaceId: 'org_active', projectId: 'project-a' },
        { isSignedIn: true, orgId: 'org_active' },
      ),
    ).toEqual({ workspaceId: 'org_active', projectId: 'project-a' });
  });
});
