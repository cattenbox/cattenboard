import { task } from '@trigger.dev/sdk';
import type { ArticleSelectionToDiagramJobPayload } from '../../shared/aiJobs';
import {
  createTriggerWorkflowRuntime,
  executeArticleSelectionToDiagramWorkflow,
  handleTriggerTaskFailure,
  type WorkflowExecutionResult,
} from '../lib/workflowCore';
import { DEFAULT_AI_RETRY_POLICY } from './llmSubtasks';

export const ARTICLE_SELECTION_TO_DIAGRAM_TASK_CONFIG = {
  id: 'article-selection-to-diagram' as const,
  machine: 'small-1x' as const,
  maxDuration: 180,
  retry: DEFAULT_AI_RETRY_POLICY,
} as const;

export const articleSelectionToDiagramTask = task({
  ...ARTICLE_SELECTION_TO_DIAGRAM_TASK_CONFIG,
  run: async (
    payload: ArticleSelectionToDiagramJobPayload,
  ): Promise<WorkflowExecutionResult> => {
    return executeArticleSelectionToDiagramWorkflow(payload, createTriggerWorkflowRuntime());
  },
  onFailure: async ({ payload, error }) => {
    await handleTriggerTaskFailure(payload.jobId, error);
  },
});
