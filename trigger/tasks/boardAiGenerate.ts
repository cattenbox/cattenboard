import { task } from '@trigger.dev/sdk';
import type { BoardAiGenerateJobPayload } from '../../shared/aiJobs';
import {
  createTriggerWorkflowRuntime,
  executeBoardAiGenerateWorkflow,
  handleTriggerTaskFailure,
  resolveTriggerRunIsPremium,
  type WorkflowExecutionResult,
} from '../lib/workflowCore';
import { DEFAULT_AI_RETRY_POLICY } from './llmSubtasks';

export const BOARD_AI_GENERATE_TASK_CONFIG = {
  id: 'board-ai-generate' as const,
  machine: 'small-1x' as const,
  maxDuration: 180,
  retry: DEFAULT_AI_RETRY_POLICY,
} as const;

export const boardAiGenerateTask = task({
  ...BOARD_AI_GENERATE_TASK_CONFIG,
  run: async (payload: BoardAiGenerateJobPayload, { ctx }): Promise<WorkflowExecutionResult> => {
    return executeBoardAiGenerateWorkflow(
      payload,
      createTriggerWorkflowRuntime({ isPremium: resolveTriggerRunIsPremium(payload, ctx) }),
    );
  },
  onFailure: async ({ payload, error }) => {
    await handleTriggerTaskFailure(payload.jobId, error);
  },
});
