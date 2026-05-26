import { describe, expect, test } from 'bun:test';
import {
  agentActionsAsideClassName,
  agentEditorDocumentClassName,
  agentEditorLayoutClassName,
  agentNameTextareaClassName,
  agentPromptTextareaClassName,
} from '../src/features/agents/components/AgentLibrary';

describe('agent editor article-style layout', () => {
  test('uses the article editor grid with a right action sidebar', () => {
    expect(agentEditorLayoutClassName).toContain('grid-cols-[minmax(0,860px)_176px]');
    expect(agentEditorDocumentClassName).toContain('rounded-lg');
    expect(agentEditorDocumentClassName).toContain('p-10');
    expect(agentActionsAsideClassName).toContain('sticky');
    expect(agentActionsAsideClassName).toContain('w-44');
  });

  test('keeps the agent prompt as the main document surface', () => {
    expect(agentPromptTextareaClassName).toContain('min-h-[560px]');
    expect(agentPromptTextareaClassName).toContain('leading-7');
    expect(agentPromptTextareaClassName).toContain('focus-visible:ring-0');
  });

  test('gives the agent title a real article-title editing area', () => {
    expect(agentNameTextareaClassName).toContain('min-h-[72px]');
    expect(agentNameTextareaClassName).toContain('md:text-5xl');
    expect(agentNameTextareaClassName).toContain('leading-[1.08]');
  });
});
