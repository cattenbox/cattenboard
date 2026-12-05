import { task } from '@trigger.dev/sdk';
import type { ArticleGenerateDocumentJobPayload } from '../../shared/aiJobs';
import {
  createTriggerWorkflowRuntime,
  executeArticleGenerateDocumentWorkflow,
  handleTriggerTaskFailure,
  resolveTriggerRunIsPremium,
  type WorkflowExecutionResult,
} from '../lib/workflowCore';
import { DEFAULT_AI_RETRY_POLICY } from './llmSubtasks';

export const ARTICLE_GENERATE_DOCUMENT_TASK_CONFIG = {
  id: 'article-generate-document' as const,
  machine: 'small-1x' as const,
  maxDuration: 240,
  retry: DEFAULT_AI_RETRY_POLICY,
} as const;

export const articleGenerateDocumentTask = task({
  ...ARTICLE_GENERATE_DOCUMENT_TASK_CONFIG,
  run: async (
    payload: ArticleGenerateDocumentJobPayload,
    { ctx },
  ): Promise<WorkflowExecutionResult> => {
    return executeArticleGenerateDocumentWorkflow(
      payload,
      createTriggerWorkflowRuntime({ isPremium: resolveTriggerRunIsPremium(payload, ctx) }),
    );
  },
  onFailure: async ({ payload, error }) => {
    await handleTriggerTaskFailure(payload.jobId, error);
  },
});
