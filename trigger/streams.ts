import { metadata, streams } from '@trigger.dev/sdk';
import type { AiJobMetadataProgress } from '../shared/aiJobs';

/**
 * Typed Trigger.dev Realtime text preview stream for long-running AI generation tasks
 * (e.g., article synthesis, document generation, diagram progress previews).
 */
export const aiTextStream = streams.define<string>({
  id: 'ai-text-preview',
});

/**
 * Updates the current Trigger.dev run's structured `progress` metadata key so
 * frontend `AiJobProgressCapsule` subscribers receive live step transitions.
 * Safely no-ops when executed outside a Trigger.dev run context (e.g., local tests).
 */
export async function updateRunProgress(
  progress: AiJobMetadataProgress,
  options: { flush?: boolean } = {},
): Promise<void> {
  if (!metadata.current()) {
    return;
  }
  const updater = metadata.set('progress', progress);
  if (options.flush) {
    await updater.flush();
  }
}
