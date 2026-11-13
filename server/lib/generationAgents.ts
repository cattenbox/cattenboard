import { and, eq } from 'drizzle-orm';
import { db } from '../db/client';
import { agents } from '../db/schema';
import { normalizeAgentId } from './validation';

export type AgentLayout = 'travel' | 'architecture' | 'generic';

export type GenerationAgentDefinition = {
  agentId: string;
  name: string;
  description: string;
  prompt: string;
  boardPrompt?: string;
  articlePrompt?: string;
  layout: AgentLayout;
  builtin?: boolean;
};

export function readRequestedAgentId(body: { agentId?: unknown; agent?: unknown }) {
  const candidate = typeof body.agentId === 'string' ? body.agentId : typeof body.agent === 'string' ? body.agent : '';
  return candidate.trim() ? normalizeAgentId(candidate) : undefined;
}

export async function resolveGenerationAgent(userId: string, agentId: string | undefined, workspaceId: string, projectId: string): Promise<GenerationAgentDefinition> {
  const defaultAgent: GenerationAgentDefinition = {
    agentId: 'default',
    name: 'AI Assistant',
    description: 'Generic AI assistant',
    prompt: 'You are a helpful assistant that designs and structures content.',
    layout: 'generic',
  };

  if (!agentId) return defaultAgent;

  const [agent] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.userId, userId), eq(agents.agentId, agentId), eq(agents.workspaceId, workspaceId), eq(agents.projectId, projectId)))
    .limit(1);

  if (!agent) return defaultAgent;

  return {
    agentId: agent.agentId,
    name: agent.name,
    description: agent.description,
    prompt: agent.prompt,
    layout: 'generic',
  };
}

export function getGenerationInstruction(agent: GenerationAgentDefinition, target: 'article' | 'board') {
  if (target === 'board') return agent.boardPrompt || agent.prompt;
  return agent.articlePrompt || agent.prompt;
}
