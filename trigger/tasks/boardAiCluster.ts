import { task } from '@trigger.dev/sdk';
import type { BoardAiClusterJobPayload } from '../../shared/aiJobs';
import {
  createTriggerWorkflowRuntime,
  executeBoardAiClusterWorkflow,
  handleTriggerTaskFailure,
  resolveTriggerRunIsPremium,
  type WorkflowExecutionResult,
} from '../lib/workflowCore';
import { DEFAULT_AI_RETRY_POLICY } from './llmSubtasks';

export const BOARD_AI_CLUSTER_TASK_CONFIG = {
  id: 'board-ai-cluster' as const,
  machine: 'small-1x' as const,
  maxDuration: 180,
  retry: DEFAULT_AI_RETRY_POLICY,
} as const;

export const boardAiClusterTask = task({
  ...BOARD_AI_CLUSTER_TASK_CONFIG,
  run: async (payload: BoardAiClusterJobPayload, { ctx }): Promise<WorkflowExecutionResult> => {
    return executeBoardAiClusterWorkflow(
      payload,
      createTriggerWorkflowRuntime({ isPremium: resolveTriggerRunIsPremium(payload, ctx) }),
    );
  },
  onFailure: async ({ payload, error }) => {
    await handleTriggerTaskFailure(payload.jobId, error);
  },
});
