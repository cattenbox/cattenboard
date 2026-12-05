import {
  ARTICLE_GENERATE_DOCUMENT_TASK_CONFIG,
  articleGenerateDocumentTask,
} from './tasks/articleGenerateDocument';
import {
  ARTICLE_SELECTION_TO_DIAGRAM_TASK_CONFIG,
  articleSelectionToDiagramTask,
} from './tasks/articleSelectionToDiagram';
import {
  ASSET_GENERATE_IMAGE_TASK_CONFIG,
  assetGenerateImageTask,
} from './tasks/assetGenerateImage';
import {
  BOARD_AI_CLUSTER_TASK_CONFIG,
  boardAiClusterTask,
} from './tasks/boardAiCluster';
import {
  BOARD_AI_GENERATE_TASK_CONFIG,
  boardAiGenerateTask,
} from './tasks/boardAiGenerate';
import {
  BOARD_AI_SYNTHESIZE_ARTICLE_TASK_CONFIG,
  boardAiSynthesizeArticleTask,
} from './tasks/boardAiSynthesizeArticle';
import {
  DEFAULT_AI_RETRY_POLICY,
  LLM_COMPLETE_TASK_CONFIG,
  LLM_GENERATE_IMAGE_TASK_CONFIG,
  llmCompleteSubtask,
  llmGenerateImageSubtask,
} from './tasks/llmSubtasks';

export {
  aiFreeQueue,
  aiImageQueue,
  aiPremiumQueue,
  AI_QUEUE_CONCURRENCY_LIMITS,
  llmFreeQueue,
  llmPremiumQueue,
  LLM_QUEUE_CONCURRENCY_LIMITS,
  TOTAL_AI_QUEUE_CONCURRENCY,
} from './queues';
export { aiTextStream, updateRunProgress } from './streams';

export {
  DEFAULT_AI_RETRY_POLICY,
  LLM_COMPLETE_TASK_CONFIG,
  LLM_GENERATE_IMAGE_TASK_CONFIG,
  llmCompleteSubtask,
  llmGenerateImageSubtask,
} from './tasks/llmSubtasks';
export {
  BOARD_AI_GENERATE_TASK_CONFIG,
  boardAiGenerateTask,
} from './tasks/boardAiGenerate';
export {
  BOARD_AI_CLUSTER_TASK_CONFIG,
  boardAiClusterTask,
} from './tasks/boardAiCluster';
export {
  BOARD_AI_SYNTHESIZE_ARTICLE_TASK_CONFIG,
  boardAiSynthesizeArticleTask,
} from './tasks/boardAiSynthesizeArticle';
export {
  ARTICLE_SELECTION_TO_DIAGRAM_TASK_CONFIG,
  articleSelectionToDiagramTask,
} from './tasks/articleSelectionToDiagram';
export {
  ARTICLE_GENERATE_DOCUMENT_TASK_CONFIG,
  articleGenerateDocumentTask,
} from './tasks/articleGenerateDocument';
export {
  ASSET_GENERATE_IMAGE_TASK_CONFIG,
  assetGenerateImageTask,
} from './tasks/assetGenerateImage';

export const ALL_TRIGGER_TASKS = [
  llmCompleteSubtask,
  llmGenerateImageSubtask,
  boardAiGenerateTask,
  boardAiClusterTask,
  boardAiSynthesizeArticleTask,
  articleSelectionToDiagramTask,
  articleGenerateDocumentTask,
  assetGenerateImageTask,
] as const;

export const TRIGGER_TASK_GUARDRAILS = [
  LLM_COMPLETE_TASK_CONFIG,
  LLM_GENERATE_IMAGE_TASK_CONFIG,
  BOARD_AI_GENERATE_TASK_CONFIG,
  BOARD_AI_CLUSTER_TASK_CONFIG,
  BOARD_AI_SYNTHESIZE_ARTICLE_TASK_CONFIG,
  ARTICLE_SELECTION_TO_DIAGRAM_TASK_CONFIG,
  ARTICLE_GENERATE_DOCUMENT_TASK_CONFIG,
  ASSET_GENERATE_IMAGE_TASK_CONFIG,
] as const;
