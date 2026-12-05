import { task } from '@trigger.dev/sdk';
import type { BoardAiSynthesizeArticleJobPayload } from '../../shared/aiJobs';
import {
  createTriggerWorkflowRuntime,
  executeBoardAiSynthesizeArticleWorkflow,
  handleTriggerTaskFailure,
  resolveTriggerRunIsPremium,
  type WorkflowExecutionResult,
} from '../lib/workflowCore';
import { DEFAULT_AI_RETRY_POLICY } from './llmSubtasks';

export const BOARD_AI_SYNTHESIZE_ARTICLE_TASK_CONFIG = {
  id: 'board-ai-synthesize-article' as const,
  machine: 'small-1x' as const,
  maxDuration: 240,
  retry: DEFAULT_AI_RETRY_POLICY,
} as const;

export const boardAiSynthesizeArticleTask = task({
  ...BOARD_AI_SYNTHESIZE_ARTICLE_TASK_CONFIG,
  run: async (
    payload: BoardAiSynthesizeArticleJobPayload,
    { ctx },
  ): Promise<WorkflowExecutionResult> => {
    return executeBoardAiSynthesizeArticleWorkflow(
      payload,
      createTriggerWorkflowRuntime({ isPremium: resolveTriggerRunIsPremium(payload, ctx) }),
    );
  },
  onFailure: async ({ payload, error }) => {
    await handleTriggerTaskFailure(payload.jobId, error);
  },
});
