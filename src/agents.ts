import type { AgentLayout, AgentSummary } from './types';

const legacyAgentLayouts: Record<string, AgentLayout> = {
  travel: 'travel',
  architecture: 'architecture',
};

export function getAgentLayout(agentId?: string): AgentLayout {
  return (agentId && legacyAgentLayouts[agentId]) || 'generic';
}

export function getGenerationAgents(customAgents: AgentSummary[]) {
  return customAgents;
}
