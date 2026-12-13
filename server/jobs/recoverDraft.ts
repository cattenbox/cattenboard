import type { AiJobRecord } from '../aiJobs';
import type { BoardDraftService } from '../boardDrafts';
import type { CollaborationRoomManager } from '../collaboration/roomManager';

// A failed revision leaves the previous paid snapshot available for review.
export async function restoreReviewableDraft(
  job: AiJobRecord,
  drafts: BoardDraftService,
  rooms: CollaborationRoomManager,
): Promise<void> {
  if (!job.draftId || !job.boardId || (job.status !== 'failed' && job.status !== 'canceled')) return;
  const ownerId = job.boardOwnerId ?? job.ownerId;
  const draft = await drafts.getDraft(ownerId, job.boardId, job.draftId);
  if (!draft || (draft.status !== 'changes_requested' && draft.status !== 'editing')) return;
  const restored = await drafts.updateDraft(ownerId, job.boardId, job.draftId, { status: 'ready_for_review' });
  if (restored.ok) {
    rooms.broadcastDraftEvent(ownerId, job.boardId, {
      action: 'ready_for_review',
      draft: restored.summary,
      activeDraftCount: restored.activeDraftCount,
    });
  }
}
