import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { createAiJobService } from '../server/aiJobs';
import { pool } from '../server/db/client';
import { signInternalRequest } from '../server/jobs/internalAuth';
import { createInternalAiJobsRoutes } from '../server/routes/internalAiJobs';

const outputs = [
  { mode: 'draft', task: 'board-ai-generate', payload: { draftShapes: [{ id: 'queue', type: 'rectangle', x: 4 }] } },
  { mode: 'direct', task: 'board-ai-generate', payload: { draftShapes: [{ id: 'queue', type: 'rectangle', x: 4 }] } },
  { mode: 'new_board', task: 'board-ai-generate', payload: { board: { name: 'Generated', shapes: [] } } },
  { mode: 'article', task: 'article-generate-document', payload: { article: { title: 'Generated', markdown: 'Test' } } },
  { mode: 'asset', task: 'asset-generate-image', payload: { asset: { storageKey: 'fixture', url: 'https://example.invalid/image' } } },
] as const;

// Opt in with a migrated, disposable database. No uploads, model or dispatcher calls.
if (process.env.TEST_AI_JOBS === '1') {
  for (const mode of ['trigger', 'local_async'] as const) {
    for (const output of outputs) {
      test(`${mode} commits one ${output.mode} output and charge after a transaction failure and parallel retries`, async () => {
        const ownerId = 'job-test-' + randomUUID();
        const secret = randomUUID();
        const jobs = createAiJobService();
        const boardId = output.mode === 'direct' || output.mode === 'draft' ? 'board' : null;
        const snapshot = { version: 1, boardId: 'board', name: 'Test', shapes: [] };
        const router = createInternalAiJobsRoutes({
          aiJobService: jobs,
          getSecret: () => secret,
          loadBoard: async () => ({ name: 'Test', workspaceId: 'default', projectId: 'default', revision: 1, snapshot }),
        });
        const reserve = (key: string) => jobs.reserveAndChargeAiJob({
          ownerId, userId: ownerId, boardId, boardOwnerId: boardId ? ownerId : null,
          idempotencyKey: key, taskType: output.task, executionMode: mode, isPremium: false,
        });
        const ledger = async () => (await pool.query(
          `SELECT ai_count,
            (SELECT count(*)::int FROM board_drafts WHERE board_owner_id = $1) AS draft,
            (SELECT count(*)::int FROM boards WHERE user_id = $1 AND board_id <> 'board') AS new_board,
            (SELECT coalesce(max(revision) - 1, 0)::int FROM boards WHERE user_id = $1 AND board_id = 'board') AS direct,
            (SELECT count(*)::int FROM articles WHERE user_id = $1) AS article,
            (SELECT count(*)::int FROM assets WHERE user_id = $1) AS asset
          FROM user_billing WHERE user_id = $1`, [ownerId],
        )).rows[0];
        const empty = { ai_count: 1, draft: 0, direct: 0, new_board: 0, article: 0, asset: 0 };
        try {
          if (boardId) {
            await pool.query(
              'INSERT INTO boards (user_id,workspace_id,project_id,board_id,name,snapshot,revision) VALUES ($1,$2,$2,$3,$4,$5,1)',
              [ownerId, 'default', boardId, 'Test', snapshot],
            );
          }
          const reserved = await reserve('first');
          if (!reserved.ok) throw new Error(reserved.code);
          const { jobId } = reserved.job;
          const path = `/internal/ai-jobs/${jobId}/commit`;
          const commit = (commitKey: string) => {
            const rawBody = JSON.stringify({
              commitKey, round: 0, preferDraft: output.mode === 'draft', waitpointTokenId: 'review',
              kind: output.task, payload: output.payload,
            });
            const signed = signInternalRequest({ secret, method: 'POST', pathWithQuery: path, rawBody });
            return router.request(path, { method: 'POST', headers: signed.headers, body: rawBody });
          };

          // PostgreSQL rejects a NUL in a text column when last_commit_key is written.
          expect((await commit('interrupted\u0000write')).status).toBe(500);
          expect((await jobs.getJobById(jobId))?.status).toBe('queued');
          expect(await ledger()).toEqual(empty);

          const retries = await Promise.all([commit('ok'), commit('ok')]);
          expect(retries.map(r => r.status)).toEqual([200, 200]);
          const result = await jobs.getJobById(jobId);
          expect(result?.status).toBe(output.mode === 'draft' ? 'waiting_review' : 'completed');
          expect(result?.resultRef?.committedMode).toBe(output.mode);
          if (output.mode === 'draft') expect(result?.resultRef?.draftId).toBe(result?.draftId);
          const replay = await reserve('first');
          expect(replay.ok && replay.deduplicated && replay.job.jobId === jobId).toBe(true);
          expect(await ledger()).toEqual({ ...empty, [output.mode]: 1 });

          const other = await reserve('second');
          if (!other.ok) throw new Error(other.code);
          const runId = randomUUID();
          const active = await jobs.attachDispatchMetadata(other.job.jobId, { triggerRunId: runId });
          if (!active) throw new Error('Missing dispatched job');
          const expectedRun = {
            runId, status: active.status, revisionCount: active.revisionCount, updatedAt: active.updatedAt,
          };
          const stale = await jobs.refundJobOnce(active.jobId, {
            errorCode: 'worker_failed',
            expectedRun: { ...expectedRun, updatedAt: new Date(active.updatedAt.getTime() - 1) },
          });
          expect(stale.refunded).toBe(false);
          expect(stale.job?.status).toBe(active.status);
          expect((await ledger()).ai_count).toBe(2);
          const refunds = await Promise.all([1, 2, 3].map(() =>
            jobs.refundJobOnce(active.jobId, { errorCode: 'worker_failed', expectedRun }),
          ));
          expect(refunds.filter(r => r.refunded)).toHaveLength(1);
          expect(await ledger()).toEqual({ ...empty, [output.mode]: 1 });
        } finally {
          await pool.query('DELETE FROM board_drafts WHERE board_owner_id = $1', [ownerId]);
          await pool.query('DELETE FROM ai_jobs WHERE owner_id = $1', [ownerId]);
          await pool.query('DELETE FROM board_versions WHERE user_id = $1', [ownerId]);
          await pool.query('DELETE FROM boards WHERE user_id = $1', [ownerId]);
          await pool.query('DELETE FROM articles WHERE user_id = $1', [ownerId]);
          await pool.query('DELETE FROM assets WHERE user_id = $1', [ownerId]);
          await pool.query('DELETE FROM projects WHERE user_id = $1', [ownerId]);
          await pool.query('DELETE FROM user_billing WHERE user_id = $1', [ownerId]);
        }
      });
    }
  }
}
