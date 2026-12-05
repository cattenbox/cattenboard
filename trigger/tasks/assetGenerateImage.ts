import { task } from '@trigger.dev/sdk';
import type { AssetGenerateImageJobPayload } from '../../shared/aiJobs';
import {
  createTriggerWorkflowRuntime,
  executeAssetGenerateImageWorkflow,
  handleTriggerTaskFailure,
  resolveTriggerRunIsPremium,
  type WorkflowExecutionResult,
} from '../lib/workflowCore';
import { aiImageQueue } from '../queues';
import { DEFAULT_AI_RETRY_POLICY } from './llmSubtasks';

export const ASSET_GENERATE_IMAGE_TASK_CONFIG = {
  id: 'asset-generate-image' as const,
  queue: aiImageQueue,
  machine: 'small-1x' as const,
  maxDuration: 180,
  retry: DEFAULT_AI_RETRY_POLICY,
} as const;

export const assetGenerateImageTask = task({
  ...ASSET_GENERATE_IMAGE_TASK_CONFIG,
  run: async (payload: AssetGenerateImageJobPayload, { ctx }): Promise<WorkflowExecutionResult> => {
    return executeAssetGenerateImageWorkflow(
      payload,
      createTriggerWorkflowRuntime({ isPremium: resolveTriggerRunIsPremium(payload, ctx) }),
    );
  },
  onFailure: async ({ payload, error }) => {
    await handleTriggerTaskFailure(payload.jobId, error);
  },
});
