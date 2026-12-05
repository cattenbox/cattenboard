import { afterEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Client, Pool } from 'pg';
import {
  DEFAULT_AI_JOB_MAX_REVISIONS,
  FREE_MAX_CONCURRENT_AI_JOBS,
  createAiJobService,
  createInMemoryAiJobRepository,
  createPostgresAiJobRepository,
  scopeAiJobIdempotencyKey,
  withAiJobLock,
} from '../server/aiJobs';
import { LocalAsyncJobDispatcher } from '../server/jobs/dispatcher';
import * as dbSchema from '../server/db/schema';
import { createAiJobsRoutes } from '../server/routes/aiJobs';
import {
  clearClerkWorkspacePremiumCacheForTests,
  hasCachedClerkWorkspacePremium,
  recordClerkWorkspacePremium,
} from '../server/billing';
import {
  createBoardDraftService,
  createInMemoryBoardDraftRepository,
  serializeBoardDraftDetail,
  serializeBoardDraftSummary,
} from '../server/boardDrafts';
import type { AuthScope } from '../server/lib/auth';
import { resolveCallerPremiumStatus } from '../server/lib/aiUsage';

const MIGRATION_0018_PATH = resolve(import.meta.dir, '../drizzle/0018_ai_jobs.sql');
const JOURNAL_PATH = resolve(import.meta.dir, '../drizzle/meta/_journal.json');
const DRIZZLE_DIR = resolve(import.meta.dir, '../drizzle');

function makeScope(overrides: Partial<AuthScope> = {}): AuthScope {
  return {
    actorUserId: 'user_alice',
    dataOwnerId: 'user_alice',
    workspaceId: 'default',
    authType: 'clerk',
    claims: {},
    ...overrides,
  };
}

describe('0018_ai_jobs migration & journal contract', () => {
  test('0018_ai_jobs.sql defines ai_jobs, board_drafts.source_job_id, indexes, CHECK, and non-FORCE RLS policies', () => {
    const sqlText = readFileSync(MIGRATION_0018_PATH, 'utf8');
    expect(sqlText).not.toMatch(/FORCE\s+ROW\s+LEVEL\s+SECURITY/i);
    expect(sqlText).toContain('CREATE TABLE IF NOT EXISTS "ai_jobs"');
    expect(sqlText).toContain('CONSTRAINT "ai_jobs_status_check" CHECK');
    expect(sqlText).toContain('ai_jobs_owner_idempotency_unique');
    expect(sqlText).toContain('ai_jobs_board_active_idx');
    expect(sqlText).toContain('ai_jobs_owner_active_idx');
    expect(sqlText).toContain('ai_jobs_draft_idx');
    expect(sqlText).toContain('ai_jobs_trigger_run_unique');
    expect(sqlText).toContain('ALTER TABLE "board_drafts" ADD COLUMN IF NOT EXISTS "source_job_id" text');
    expect(sqlText).toContain('board_drafts_source_job_idx');
    expect(sqlText).toContain('ALTER TABLE "ai_jobs" ENABLE ROW LEVEL SECURITY');
    expect(sqlText).not.toMatch(/ON\s+"ai_jobs"\s+FOR\s+ALL/i);
    expect(sqlText).toContain('ON "ai_jobs" FOR SELECT');
    expect(sqlText).toContain('ON "ai_jobs" FOR INSERT');
    expect(sqlText).toContain('ON "ai_jobs" FOR UPDATE');
    expect(sqlText).toContain('ON "ai_jobs" FOR DELETE');
    expect(sqlText).toContain('public.can_access_workspace(owner_id, \'view\')');
    expect(sqlText).toContain('public.can_access_board(board_owner_id, board_id, \'view\')');
    expect(sqlText).toContain('public.can_access_workspace(owner_id, \'edit\')');
    expect(sqlText).toContain('public.can_access_board(board_owner_id, board_id, \'edit\')');
    expect(sqlText).toContain('public.can_access_workspace(owner_id, \'owner\')');
  });

  test('drizzle/meta/_journal.json registers 0018_ai_jobs at idx 18', () => {
    const journal = JSON.parse(readFileSync(JOURNAL_PATH, 'utf8')) as {
      entries: Array<{ idx: number; tag: string; breakpoints: boolean }>;
    };
    const entry = journal.entries.find((item) => item.tag === '0018_ai_jobs');
    expect(entry).toBeDefined();
    expect(entry?.idx).toBe(18);
    expect(entry?.breakpoints).toBe(true);
  });
});

describe('AC-DW-02: idempotent reservation & atomic quota pre-charge', () => {
  test('3 concurrent Promise.all reservations with identical (ownerId, idempotencyKey) create 1 job and charge aiCount once', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'user_free', aiCount: 0, aiLimit: 10, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    const results = await Promise.all([
      service.reserveAndChargeAiJob({
        idempotencyKey: 'idem-concurrent-1',
        ownerId: 'user_free',
        userId: 'user_free',
        boardOwnerId: 'user_free',
        boardId: 'board-1',
        taskType: 'board-ai-generate',
        isPremium: false,
      }),
      service.reserveAndChargeAiJob({
        idempotencyKey: 'idem-concurrent-1',
        ownerId: 'user_free',
        userId: 'user_free',
        boardOwnerId: 'user_free',
        boardId: 'board-1',
        taskType: 'board-ai-generate',
        isPremium: false,
      }),
      service.reserveAndChargeAiJob({
        idempotencyKey: 'idem-concurrent-1',
        ownerId: 'user_free',
        userId: 'user_free',
        boardOwnerId: 'user_free',
        boardId: 'board-1',
        taskType: 'board-ai-generate',
        isPremium: false,
      }),
    ]);

    expect(results.every((r) => r.ok)).toBe(true);
    const okResults = results.filter((r) => r.ok);
    const fresh = okResults.filter((r) => !r.deduplicated);
    const deduped = okResults.filter((r) => r.deduplicated);

    expect(fresh).toHaveLength(1);
    expect(deduped).toHaveLength(2);
    expect(new Set(okResults.map((r) => r.job.jobId)).size).toBe(1);
    expect(okResults[0].job.charged).toBe(true);
    expect(repo.all()).toHaveLength(1);
    expect(repo.getBilling('user_free').aiCount).toBe(1);
  });

  test('identical idempotencyKey across different owners stays tenant-isolated', async () => {
    const repo = createInMemoryAiJobRepository();
    const service = createAiJobService(repo);

    const [a, b] = await Promise.all([
      service.reserveAndChargeAiJob({
        idempotencyKey: 'shared-key',
        ownerId: 'user_a',
        userId: 'user_a',
        taskType: 'board-ai-generate',
        isPremium: false,
      }),
      service.reserveAndChargeAiJob({
        idempotencyKey: 'shared-key',
        ownerId: 'user_b',
        userId: 'user_b',
        taskType: 'board-ai-generate',
        isPremium: false,
      }),
    ]);

    expect(a.ok && !a.deduplicated).toBe(true);
    expect(b.ok && !b.deduplicated).toBe(true);
    if (a.ok && b.ok) {
      expect(a.job.jobId).not.toBe(b.job.jobId);
    }
    expect(repo.getBilling('user_a').aiCount).toBe(1);
    expect(repo.getBilling('user_b').aiCount).toBe(1);
  });

  test('quota exhaustion rolls back cleanly so retrying with same idempotencyKey after adding credits succeeds', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'user_empty', aiCount: 10, aiLimit: 10, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    const rejected = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-retry-after-credits',
      ownerId: 'user_empty',
      userId: 'user_empty',
      taskType: 'asset-generate-image',
      isPremium: false,
    });

    expect(rejected).toEqual({
      ok: false,
      code: 'usage_limit_exceeded',
      status: 403,
    });
    expect(repo.all()).toHaveLength(0);
    expect(repo.getBilling('user_empty').aiCount).toBe(10);

    // Purchase extra credits and retry with the exact same idempotency key.
    repo.addCredits('user_empty', 5);
    const retried = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-retry-after-credits',
      ownerId: 'user_empty',
      userId: 'user_empty',
      taskType: 'asset-generate-image',
      isPremium: false,
    });

    expect(retried.ok).toBe(true);
    if (retried.ok) {
      expect(retried.deduplicated).toBe(false);
      expect(retried.job.charged).toBe(true);
    }
    expect(repo.getBilling('user_empty').aiCount).toBe(11);
  });

  test('Free concurrency cap blocks >2 queued/running jobs while waiting_review jobs do NOT consume concurrency slots', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'user_free', aiCount: 0, aiLimit: 20, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    // Create 2 jobs and move them into waiting_review (Waitpoint sleep = 0 concurrency).
    for (let i = 0; i < 2; i += 1) {
      const res = await service.reserveAndChargeAiJob({
        idempotencyKey: `idem-wait-${i}`,
        ownerId: 'user_free',
        userId: 'user_free',
        boardOwnerId: 'user_free',
        boardId: 'board-1',
        taskType: 'board-ai-generate',
        isPremium: false,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        await service.recordJobCommit(res.job.jobId, {
          commitKey: `commit-wait-${i}`,
          status: 'waiting_review',
          draftId: `drf_${i}`,
          waitpointTokenId: `wpt_${i}`,
          resultRef: { committedMode: 'draft', draftId: `drf_${i}` },
        });
      }
    }

    // Now reserve 2 active in-flight (queued / running) jobs -> both MUST succeed!
    const active1 = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-active-1',
      ownerId: 'user_free',
      userId: 'user_free',
      taskType: 'board-ai-cluster',
      isPremium: false,
    });
    const active2 = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-active-2',
      ownerId: 'user_free',
      userId: 'user_free',
      taskType: 'board-ai-synthesize-article',
      isPremium: false,
    });
    expect(active1.ok).toBe(true);
    expect(active2.ok).toBe(true);
    if (active1.ok) {
      await service.updateJobProgress(active1.job.jobId, { status: 'running', currentStep: 1 });
    }

    // 3rd concurrent in-flight Free job MUST be rejected with 429 and rolled back cleanly.
    const active3 = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-active-3',
      ownerId: 'user_free',
      userId: 'user_free',
      taskType: 'board-ai-generate',
      isPremium: false,
    });
    expect(active3).toEqual({
      ok: false,
      code: 'ai_concurrency_limit_exceeded',
      status: 429,
      activeCount: FREE_MAX_CONCURRENT_AI_JOBS,
      limit: FREE_MAX_CONCURRENT_AI_JOBS,
    });
    expect(repo.getBilling('user_free').aiCount).toBe(4); // only the 4 accepted jobs charged

    // Completing active1 frees a concurrency slot; retrying idem-active-3 now succeeds!
    if (active1.ok) {
      await service.recordJobCommit(active1.job.jobId, {
        commitKey: 'commit-active-1',
        status: 'completed',
        resultRef: { committedMode: 'direct' },
      });
    }
    const active3Retry = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-active-3',
      ownerId: 'user_free',
      userId: 'user_free',
      taskType: 'board-ai-generate',
      isPremium: false,
    });
    expect(active3Retry.ok).toBe(true);
    expect(repo.getBilling('user_free').aiCount).toBe(5);
  });

  test('Premium users (via claim OR DB isPremium) are not charged and bypass Free concurrency cap', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [
        { userId: 'org_db_premium', isPremium: true, aiCount: 0, aiLimit: 10, extraCredits: 0 },
      ],
    });
    const service = createAiJobService(repo);

    for (let i = 0; i < 4; i += 1) {
      const claimPrem = await service.reserveAndChargeAiJob({
        idempotencyKey: `prem-claim-${i}`,
        ownerId: 'user_claim_prem',
        userId: 'user_claim_prem',
        taskType: 'board-ai-generate',
        isPremium: true,
      });
      expect(claimPrem.ok).toBe(true);
      if (claimPrem.ok) {
        expect(claimPrem.job.charged).toBe(false);
        expect(claimPrem.job.queueName).toBe('ai-premium');
      }

      const dbPrem = await service.reserveAndChargeAiJob({
        idempotencyKey: `prem-db-${i}`,
        ownerId: 'org_db_premium',
        userId: 'user_member',
        taskType: 'board-ai-generate',
        isPremium: false,
      });
      expect(dbPrem.ok).toBe(true);
      if (dbPrem.ok) {
        expect(dbPrem.job.charged).toBe(false);
        expect(dbPrem.effectiveIsPremium).toBe(true);
        expect(dbPrem.job.queueName).toBe('ai-premium');
      }
    }

    expect(repo.getBilling('user_claim_prem').aiCount).toBe(0);
    expect(repo.getBilling('org_db_premium').aiCount).toBe(0);
  });

  test('isolates idempotency keys by actor userId & taskType inside the same org and releases key on dispatch_failed', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'org_shared', aiCount: 0, aiLimit: 10, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    // Member A and Member B in the same org send identical Idempotency-Key -> distinct jobs
    const [memA, memB] = await Promise.all([
      service.reserveAndChargeAiJob({
        idempotencyKey: 'same-client-key',
        ownerId: 'org_shared',
        userId: 'user_alice',
        taskType: 'board-ai-generate',
        isPremium: false,
      }),
      service.reserveAndChargeAiJob({
        idempotencyKey: 'same-client-key',
        ownerId: 'org_shared',
        userId: 'user_bob',
        taskType: 'board-ai-generate',
        isPremium: false,
      }),
    ]);

    expect(memA.ok && !memA.deduplicated).toBe(true);
    expect(memB.ok && !memB.deduplicated).toBe(true);
    if (memA.ok && memB.ok) {
      expect(memA.job.jobId).not.toBe(memB.job.jobId);
      expect(memA.job.idempotencyKey).toBe(
        scopeAiJobIdempotencyKey('user_alice', 'board-ai-generate', 'same-client-key'),
      );
      expect(memB.job.idempotencyKey).toBe(
        scopeAiJobIdempotencyKey('user_bob', 'board-ai-generate', 'same-client-key'),
      );
    }

    // Same member sending same Idempotency-Key for a different taskType -> distinct job
    const diffTask = await service.reserveAndChargeAiJob({
      idempotencyKey: 'same-client-key',
      ownerId: 'org_shared',
      userId: 'user_alice',
      taskType: 'board-ai-cluster',
      isPremium: false,
      maxFreeConcurrentJobs: 5,
    });
    expect(diffTask.ok && !diffTask.deduplicated).toBe(true);
    if (memA.ok && diffTask.ok) {
      expect(diffTask.job.jobId).not.toBe(memA.job.jobId);
    }

    // dispatch_failed renames idempotency_key so retrying with identical client key creates a fresh job
    if (memA.ok) {
      const refunded = await service.refundJobOnce(memA.job.jobId, {
        errorCode: 'dispatch_failed',
        errorMessage: 'Trigger Cloud 503',
      });
      expect(refunded.refunded).toBe(true);
      expect(refunded.job?.idempotencyKey).toContain(':dispatch_failed:');

      const retry = await service.reserveAndChargeAiJob({
        idempotencyKey: 'same-client-key',
        ownerId: 'org_shared',
        userId: 'user_alice',
        taskType: 'board-ai-generate',
        isPremium: false,
        maxFreeConcurrentJobs: 5,
      });
      expect(retry.ok && !retry.deduplicated).toBe(true);
      if (retry.ok) {
        expect(retry.job.jobId).not.toBe(memA.job.jobId);
        expect(retry.job.status).toBe('queued');
      }
    }
  });
});

describe('AC-DW-03: atomic CAS refundJobOnce', () => {
  test('replaying refundJobOnce 3 times in parallel and sequentially refunds aiCount exactly once', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'user_free', aiCount: 2, aiLimit: 10, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    const reserved = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-fail-1',
      ownerId: 'user_free',
      userId: 'user_free',
      taskType: 'board-ai-generate',
      isPremium: false,
    });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) return;
    expect(repo.getBilling('user_free').aiCount).toBe(3);

    // Parallel replay 3x
    const parallelRefunds = await Promise.all([
      service.refundJobOnce(reserved.job.jobId, {
        errorCode: 'openrouter_503',
        errorMessage: 'Upstream exhausted retries',
      }),
      service.refundJobOnce(reserved.job.jobId, {
        errorCode: 'openrouter_503',
        errorMessage: 'Upstream exhausted retries',
      }),
      service.refundJobOnce(reserved.job.jobId, {
        errorCode: 'openrouter_503',
        errorMessage: 'Upstream exhausted retries',
      }),
    ]);

    expect(parallelRefunds.filter((r) => r.refunded)).toHaveLength(1);
    expect(parallelRefunds.filter((r) => !r.refunded)).toHaveLength(2);
    expect(repo.getBilling('user_free').aiCount).toBe(2);

    // Sequential replay after already refunded -> still no-op
    const fourth = await service.refundJobOnce(reserved.job.jobId, {
      errorCode: 'openrouter_503',
    });
    expect(fourth.refunded).toBe(false);
    expect(fourth.job?.status).toBe('refunded');
    expect(fourth.job?.refundedAt).not.toBeNull();
    expect(repo.getBilling('user_free').aiCount).toBe(2);
  });

  test('canceling a charged job sets status=canceled, refunds once, and subsequent replays do not double-refund', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'user_free', aiCount: 0, aiLimit: 10, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    const reserved = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-cancel-1',
      ownerId: 'user_free',
      userId: 'user_free',
      taskType: 'asset-generate-image',
      isPremium: false,
    });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) return;
    expect(repo.getBilling('user_free').aiCount).toBe(1);

    const first = await service.refundJobOnce(reserved.job.jobId, {
      errorCode: 'user_canceled',
      targetStatus: 'canceled',
    });
    expect(first.refunded).toBe(true);
    expect(first.job?.status).toBe('canceled');
    expect(first.job?.refundedAt).not.toBeNull();
    expect(repo.getBilling('user_free').aiCount).toBe(0);

    const second = await service.refundJobOnce(reserved.job.jobId, {
      errorCode: 'late_on_failure',
    });
    expect(second.refunded).toBe(false);
    expect(second.job?.status).toBe('canceled');
    expect(repo.getBilling('user_free').aiCount).toBe(0);
  });

  test('Premium (charged=false) failure transitions to failed without modifying aiCount', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'user_prem', aiCount: 5, aiLimit: 10, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    const reserved = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-prem-fail',
      ownerId: 'user_prem',
      userId: 'user_prem',
      taskType: 'board-ai-generate',
      isPremium: true,
    });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) return;

    const failed = await service.refundJobOnce(reserved.job.jobId, {
      errorCode: 'provider_timeout',
      errorMessage: 'OpenRouter timed out',
    });
    expect(failed.refunded).toBe(false);
    expect(failed.job?.status).toBe('failed');
    expect(failed.job?.refundedAt).toBeNull();
    expect(repo.getBilling('user_prem').aiCount).toBe(5);
  });

  test('completed jobs can NEVER be refunded', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'user_free', aiCount: 0, aiLimit: 10, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    const reserved = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-completed-1',
      ownerId: 'user_free',
      userId: 'user_free',
      taskType: 'board-ai-generate',
      isPremium: false,
    });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) return;

    await service.recordJobCommit(reserved.job.jobId, {
      commitKey: 'commit-done',
      status: 'completed',
      resultRef: { committedMode: 'direct' },
    });

    const attemptedRefund = await service.refundJobOnce(reserved.job.jobId, {
      errorCode: 'spurious_failure',
    });
    expect(attemptedRefund.refunded).toBe(false);
    expect(attemptedRefund.job?.status).toBe('completed');
    expect(attemptedRefund.job?.refundedAt).toBeNull();
    expect(repo.getBilling('user_free').aiCount).toBe(1);
  });

  test('P0 billing exploit guard: NEVER refunds once output was committed (waiting_review OR Round 1 running)', async () => {
    const repo = createInMemoryAiJobRepository({
      initialBilling: [{ userId: 'user_free', aiCount: 0, aiLimit: 10, extraCredits: 0 }],
    });
    const service = createAiJobService(repo);

    // Case 1: waiting_review job canceled -> NO credit refund, transitions cleanly to canceled
    const j1 = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-exploit-wait',
      ownerId: 'user_free',
      userId: 'user_free',
      boardOwnerId: 'user_free',
      boardId: 'board-1',
      taskType: 'board-ai-generate',
      isPremium: false,
    });
    expect(j1.ok).toBe(true);
    if (!j1.ok) return;
    expect(repo.getBilling('user_free').aiCount).toBe(1);

    await service.recordJobCommit(j1.job.jobId, {
      commitKey: 'commit-r0',
      status: 'waiting_review',
      draftId: 'drf_paid_1',
      waitpointTokenId: 'wpt_paid_1',
      resultRef: { committedMode: 'draft', draftId: 'drf_paid_1' },
    });

    const cancelWaiting = await service.refundJobOnce(j1.job.jobId, {
      errorCode: 'user_canceled',
      targetStatus: 'canceled',
    });
    expect(cancelWaiting.refunded).toBe(false);
    expect(cancelWaiting.job?.status).toBe('canceled');
    expect(cancelWaiting.job?.refundedAt).toBeNull();
    expect(repo.getBilling('user_free').aiCount).toBe(1);

    // Case 2: Round 1 revision running (status='running', draftId != null, revisionCount=1) -> NO credit refund!
    const j2 = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-exploit-rev1',
      ownerId: 'user_free',
      userId: 'user_free',
      boardOwnerId: 'user_free',
      boardId: 'board-1',
      taskType: 'board-ai-generate',
      isPremium: false,
    });
    expect(j2.ok).toBe(true);
    if (!j2.ok) return;
    expect(repo.getBilling('user_free').aiCount).toBe(2);

    await service.recordJobCommit(j2.job.jobId, {
      commitKey: 'commit-j2-r0',
      status: 'waiting_review',
      draftId: 'drf_paid_2',
      waitpointTokenId: 'wpt_paid_2',
      resultRef: { committedMode: 'draft', draftId: 'drf_paid_2' },
    });
    const consumed = await service.consumeWaitpointForRevision(j2.job.jobId, 'wpt_paid_2');
    expect(consumed.ok).toBe(true);

    const failRev1 = await service.refundJobOnce(j2.job.jobId, {
      errorCode: 'openrouter_503',
      errorMessage: 'Revision failed',
    });
    expect(failRev1.refunded).toBe(false);
    expect(failRev1.job?.status).toBe('failed');
    expect(failRev1.job?.refundedAt).toBeNull();
    expect(repo.getBilling('user_free').aiCount).toBe(2);
  });

  test('rollbackWaitpointConsumption restores waiting_review state and withAiJobLock serializes concurrent ops', async () => {
    const repo = createInMemoryAiJobRepository();
    const service = createAiJobService(repo);
    const res = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-rb-1',
      ownerId: 'org_a',
      userId: 'user_a',
      taskType: 'board-ai-generate',
      isPremium: true,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    await service.recordJobCommit(res.job.jobId, {
      commitKey: 'ck-r0',
      status: 'waiting_review',
      draftId: 'drf_rb',
      waitpointTokenId: 'wpt_rb_0',
      resultRef: { committedMode: 'draft', draftId: 'drf_rb' },
    });
    const consumed = await service.consumeWaitpointForRevision(res.job.jobId, 'wpt_rb_0');
    expect(consumed.ok).toBe(true);

    const rolledBack = await service.rollbackWaitpointConsumption(res.job.jobId, 'wpt_rb_0');
    expect(rolledBack?.status).toBe('waiting_review');
    expect(rolledBack?.waitpointTokenId).toBe('wpt_rb_0');
    expect(rolledBack?.revisionCount).toBe(0);

    // Per-jobId mutex serializes concurrent work strictly in FIFO order
    const order: string[] = [];
    await Promise.all([
      withAiJobLock('job_mutex_test', async () => {
        order.push('start-1');
        await new Promise((r) => setTimeout(r, 15));
        order.push('end-1');
      }),
      withAiJobLock('job_mutex_test', async () => {
        order.push('start-2');
        order.push('end-2');
      }),
    ]);
    expect(order).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
  });
});

describe('Waitpoint atomic token consumption, maxRevisions & commit idempotency', () => {
  test('enforces atomic waitpoint token consumption, maxRevisions=2, and terminal completion', async () => {
    const repo = createInMemoryAiJobRepository();
    const service = createAiJobService(repo);

    const reserved = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-wp-1',
      ownerId: 'org_acme',
      userId: 'user_alice',
      boardOwnerId: 'org_acme',
      boardId: 'board-1',
      taskType: 'board-ai-generate',
      isPremium: true,
    });
    expect(reserved.ok).toBe(true);
    if (!reserved.ok) return;
    const jobId = reserved.job.jobId;
    expect(reserved.job.maxRevisions).toBe(DEFAULT_AI_JOB_MAX_REVISIONS);

    // Round 0 commit enters waiting_review
    const commit0 = await service.recordJobCommit(jobId, {
      commitKey: 'commit-r0',
      status: 'waiting_review',
      draftId: 'drf_wp_1',
      waitpointTokenId: 'wpt_r0',
      resultRef: { committedMode: 'draft', draftId: 'drf_wp_1' },
      stepLabel: 'Waiting for review',
    });
    expect(commit0.deduplicated).toBe(false);
    expect(commit0.job?.status).toBe('waiting_review');
    expect(commit0.job?.waitpointTokenId).toBe('wpt_r0');

    // Network retry with same commitKey is idempotent
    const commit0Retry = await service.recordJobCommit(jobId, {
      commitKey: 'commit-r0',
      status: 'waiting_review',
      draftId: 'drf_wp_1',
      waitpointTokenId: 'wpt_r0_different_ignored',
      resultRef: { committedMode: 'draft', draftId: 'drf_wp_1' },
    });
    expect(commit0Retry.deduplicated).toBe(true);
    expect(commit0Retry.job?.waitpointTokenId).toBe('wpt_r0');

    // Active lookup by draftId works while waiting_review
    const foundByDraft = await service.findActiveJobByDraftId('drf_wp_1');
    expect(foundByDraft?.jobId).toBe(jobId);

    // Concurrent double-click on Round 0 reject -> only 1 succeeds, 1 gets already_consumed
    const [click1, click2] = await Promise.all([
      service.consumeWaitpointForRevision(jobId, 'wpt_r0'),
      service.consumeWaitpointForRevision(jobId, 'wpt_r0'),
    ]);
    const wins = [click1, click2].filter((r) => r.ok);
    const losses = [click1, click2].filter((r) => !r.ok);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);
    if (wins[0]?.ok) {
      expect(wins[0].job.revisionCount).toBe(1);
      expect(wins[0].job.waitpointTokenId).toBeNull();
      expect(wins[0].job.status).toBe('running');
    }
    if (!losses[0]?.ok) {
      expect(losses[0].reason).toBe('already_consumed');
    }

    // Round 1 commit & revision #2 succeeds (reaches maxRevisions = 2)
    await service.recordJobCommit(jobId, {
      commitKey: 'commit-r1',
      status: 'waiting_review',
      waitpointTokenId: 'wpt_r1',
      resultRef: { committedMode: 'draft', draftId: 'drf_wp_1', round: 1 },
    });
    const rev2 = await service.consumeWaitpointForRevision(jobId, 'wpt_r1');
    expect(rev2.ok).toBe(true);
    if (rev2.ok) {
      expect(rev2.job.revisionCount).toBe(2);
      expect(rev2.job.status).toBe('running');
    }

    // Round 2 commit -> 3rd revision attempt MUST fail with max_revisions_exceeded
    await service.recordJobCommit(jobId, {
      commitKey: 'commit-r2',
      status: 'waiting_review',
      waitpointTokenId: 'wpt_r2',
      resultRef: { committedMode: 'draft', draftId: 'drf_wp_1', round: 2 },
    });
    const rev3 = await service.consumeWaitpointForRevision(jobId, 'wpt_r2');
    expect(rev3.ok).toBe(false);
    if (!rev3.ok) {
      expect(rev3.reason).toBe('max_revisions_exceeded');
      expect(rev3.job?.waitpointTokenId).toBe('wpt_r2');
    }

    // Wrong token on same job reports already_consumed (not max_revisions_exceeded)
    const wrongTok = await service.consumeWaitpointForRevision(jobId, 'wpt_stale');
    expect(wrongTok.ok).toBe(false);
    if (!wrongTok.ok) {
      expect(wrongTok.reason).toBe('already_consumed');
    }

    // Merge closes waitpoint cleanly and merges reviewOutcome into resultRef
    const merged = await service.completeWaitpointTerminal(jobId, 'merged');
    expect(merged?.status).toBe('completed');
    expect(merged?.waitpointTokenId).toBeNull();
    expect(merged?.completedAt).not.toBeNull();
    expect(merged?.resultRef).toEqual({
      committedMode: 'draft',
      draftId: 'drf_wp_1',
      round: 2,
      reviewOutcome: 'merged',
    });

    // No longer returned as active job for draft
    expect(await service.findActiveJobByDraftId('drf_wp_1')).toBeNull();
  });

  test('attachDispatchMetadata, updateJobProgress artifact merging, and board/owner listings work cleanly', async () => {
    let clock = new Date('2026-12-05T07:00:00.000Z');
    const repo = createInMemoryAiJobRepository();
    const service = createAiJobService(repo, { now: () => clock });

    const res = await service.reserveAndChargeAiJob({
      idempotencyKey: 'idem-meta-1',
      ownerId: 'org_acme',
      userId: 'user_alice',
      boardOwnerId: 'org_acme',
      boardId: 'board-42',
      taskType: 'board-ai-generate',
      isPremium: true,
      inputSummary: 'Draw microservices architecture',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const attached = await service.attachDispatchMetadata(res.job.jobId, {
      executionMode: 'trigger',
      triggerRunId: 'run_abc123',
      queueName: 'ai-premium',
    });
    expect(attached?.triggerRunId).toBe('run_abc123');
    expect(attached?.executionMode).toBe('trigger');

    clock = new Date('2026-12-05T07:00:05.000Z');
    const step1 = await service.updateJobProgress(res.job.jobId, {
      status: 'running',
      currentStep: 1,
      stepLabel: 'Generating layout',
      stepArtifactsPatch: { llmOutput_r0: { nodes: 4 } },
    });
    expect(step1?.startedAt?.toISOString()).toBe('2026-12-05T07:00:05.000Z');
    expect(step1?.stepArtifacts).toEqual({ llmOutput_r0: { nodes: 4 } });

    const step2 = await service.updateJobProgress(res.job.jobId, {
      currentStep: 2,
      stepLabel: 'Checking layout',
      stepArtifactsPatch: { layoutReport_r0: { issueCount: 0 } },
    });
    expect(step2?.stepArtifacts).toEqual({
      llmOutput_r0: { nodes: 4 },
      layoutReport_r0: { issueCount: 0 },
    });

    expect(await service.listActiveJobsForBoard('org_acme', 'board-42')).toHaveLength(1);
    expect(await service.listActiveJobsForOwner('org_acme')).toHaveLength(1);

    clock = new Date('2026-12-05T07:00:15.000Z');
    await service.recordJobCommit(res.job.jobId, {
      commitKey: 'commit-final',
      status: 'completed',
      resultRef: { committedMode: 'direct' },
    });

    // Stale progress update must not resurrect a completed job
    const stale = await service.updateJobProgress(res.job.jobId, {
      status: 'running',
      currentStep: 2,
    });
    expect(stale?.status).toBe('completed');

    // Active-only excludes completed; recentCompletedWindowMs includes it within 2 minutes
    expect(await service.listActiveJobsForBoard('org_acme', 'board-42')).toHaveLength(0);
    clock = new Date('2026-12-05T07:01:00.000Z');
    expect(
      await service.listActiveJobsForBoard('org_acme', 'board-42', undefined, {
        recentCompletedWindowMs: 120_000,
      }),
    ).toHaveLength(1);
  });
});

describe('boardDrafts sourceJobId integration', () => {
  test('persists, serializes, and queries sourceJobId without breaking legacy drafts', async () => {
    const draftService = createBoardDraftService(createInMemoryBoardDraftRepository());

    const withJob = await draftService.createDraft({
      boardOwnerId: 'org_acme',
      boardId: 'board-1',
      baseRevision: 1,
      baseSnapshot: { shapes: [] },
      draftSnapshot: { shapes: [{ id: 's1', type: 'rect' }] },
      title: 'AI diagram draft',
      status: 'ready_for_review',
      actorType: 'ai_builtin',
      actorUserId: 'user_alice',
      actorName: 'Alice',
      sourceJobId: 'job_12345',
      maxActiveDrafts: null,
    });
    expect(withJob.ok).toBe(true);
    if (!withJob.ok) return;

    expect(withJob.record.sourceJobId).toBe('job_12345');
    expect(withJob.summary.sourceJobId).toBe('job_12345');
    expect(withJob.detail.sourceJobId).toBe('job_12345');
    expect(serializeBoardDraftSummary(withJob.record).sourceJobId).toBe('job_12345');
    expect(serializeBoardDraftDetail(withJob.record).sourceJobId).toBe('job_12345');

    const lookedUp = await draftService.findBySourceJobId('job_12345');
    expect(lookedUp?.draftId).toBe(withJob.record.draftId);

    const legacy = await draftService.createDraft({
      boardOwnerId: 'org_acme',
      boardId: 'board-1',
      baseRevision: 1,
      baseSnapshot: { shapes: [] },
      draftSnapshot: { shapes: [] },
      actorType: 'human',
      actorUserId: 'user_bob',
      actorName: 'Bob',
      maxActiveDrafts: null,
    });
    expect(legacy.ok).toBe(true);
    if (legacy.ok) {
      expect(legacy.record.sourceJobId).toBeNull();
      expect(legacy.summary.sourceJobId).toBeNull();
    }
  });
});

describe('resolveCallerPremiumStatus (server/lib/aiUsage.ts)', () => {
  afterEach(() => {
    clearClerkWorkspacePremiumCacheForTests();
  });

  test('strictly isolates org (o:premium) vs personal (u:premium) plans', () => {
    // Personal user with u:premium -> premium for self, NOT for a Free org
    const personalPrem = makeScope({
      actorUserId: 'user_alice',
      dataOwnerId: 'user_alice',
      claims: { pla: 'u:premium,o:free' },
    });
    expect(resolveCallerPremiumStatus(personalPrem, 'user_alice')).toBe(true);
    expect(hasCachedClerkWorkspacePremium('user_alice')).toBe(true);
    expect(resolveCallerPremiumStatus(personalPrem, 'org_free')).toBe(false);

    // Same user inside a Free organization with u:premium,o:free -> MUST NOT unlock org_free
    const orgFreeScope = makeScope({
      actorUserId: 'user_alice',
      dataOwnerId: 'org_free',
      orgId: 'org_free',
      workspaceId: 'org_free',
      claims: { pla: 'u:premium,o:free' },
    });
    expect(resolveCallerPremiumStatus(orgFreeScope, 'org_free')).toBe(false);

    // Org member inside a Premium organization with u:free,o:premium -> unlocks org_pro, NOT personal
    const orgProScope = makeScope({
      actorUserId: 'user_bob',
      dataOwnerId: 'org_pro',
      orgId: 'org_pro',
      workspaceId: 'org_pro',
      claims: { pla: 'u:free,o:premium' },
    });
    expect(resolveCallerPremiumStatus(orgProScope, 'org_pro')).toBe(true);
    expect(hasCachedClerkWorkspacePremium('org_pro')).toBe(true);
    expect(resolveCallerPremiumStatus(orgProScope, 'org_other')).toBe(false);

    const personalWithOrgClaim = makeScope({
      actorUserId: 'user_bob',
      dataOwnerId: 'user_bob',
      claims: { pla: 'u:free,o:premium' },
    });
    expect(resolveCallerPremiumStatus(personalWithOrgClaim, 'user_bob')).toBe(false);
  });

  test('honors cached Clerk workspace premium (e.g. for API tokens with empty claims) and denies null scope', () => {
    expect(resolveCallerPremiumStatus(null, 'org_cached')).toBe(false);

    recordClerkWorkspacePremium('org_cached');
    expect(resolveCallerPremiumStatus(null, 'org_cached')).toBe(false);

    const apiTokenScope = makeScope({
      actorUserId: 'user_bot',
      dataOwnerId: 'org_cached',
      orgId: 'org_cached',
      workspaceId: 'org_cached',
      authType: 'api_token',
      claims: {},
    });
    expect(resolveCallerPremiumStatus(apiTokenScope, 'org_cached')).toBe(true);
  });
});

const LIVE_DB_URL = process.env.TEST_RLS_DATABASE_URL?.trim();

if (LIVE_DB_URL) {
  describe('0018_ai_jobs Live PostgreSQL RLS Enforcement', () => {
    test('enforces owner/board-viewer read and owner/board-editor write RLS on ai_jobs', async () => {
      const admin = new Client({ connectionString: LIVE_DB_URL });
      await admin.connect();
      const rlsRoleName = 'app_rls_verify_user';
      const rlsRolePass = 'rls_verify_pass_123';
      let rlsClient: Client | null = null;

      try {
        const sqlFiles = readdirSync(DRIZZLE_DIR)
          .filter((f) => f.endsWith('.sql'))
          .sort();
        for (const file of sqlFiles) {
          const content = readFileSync(resolve(DRIZZLE_DIR, file), 'utf8');
          const statements = content
            .split('--> statement-breakpoint')
            .map((s) => s.trim())
            .filter(Boolean);
          for (const stmt of statements) {
            await admin.query(stmt);
          }
        }

        await admin.query(`
          DO $$
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${rlsRoleName}') THEN
              CREATE ROLE ${rlsRoleName} LOGIN PASSWORD '${rlsRolePass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
            END IF;
          END
          $$;
        `);
        await admin.query(`GRANT USAGE ON SCHEMA public TO ${rlsRoleName}`);
        await admin.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${rlsRoleName}`);
        await admin.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO ${rlsRoleName}`);

        await admin.query(`
          INSERT INTO boards (user_id, workspace_id, project_id, board_id, name, snapshot, revision)
          VALUES ('org_rls_ai', 'org_rls_ai', 'default', 'board_ai_1', 'AI Board', '{"shapes":[]}'::jsonb, 1)
          ON CONFLICT DO NOTHING;
        `);
        await admin.query(`
          INSERT INTO board_members (member_id, board_owner_id, board_id, member_user_id, invited_email, role, status, invited_by)
          VALUES
            ('mem_ai_viewer', 'org_rls_ai', 'board_ai_1', 'user_ai_viewer', 'v@co.com', 'viewer', 'active', 'user_admin'),
            ('mem_ai_editor', 'org_rls_ai', 'board_ai_1', 'user_ai_editor', 'e@co.com', 'editor', 'active', 'user_admin'),
            ('mem_org_downgraded_viewer', 'org_rls_ai', 'board_ai_1', 'user_org_downgraded_v', 'dv@co.com', 'viewer', 'active', 'user_admin'),
            ('mem_org_downgraded_commenter', 'org_rls_ai', 'board_ai_1', 'user_org_downgraded_c', 'dc@co.com', 'commenter', 'active', 'user_admin')
          ON CONFLICT DO NOTHING;
        `);
        await admin.query(`
          INSERT INTO ai_jobs (job_id, idempotency_key, owner_id, user_id, board_owner_id, board_id, task_type, status)
          VALUES ('job_rls_1', 'idem_rls_1', 'org_rls_ai', 'user_admin', 'org_rls_ai', 'board_ai_1', 'board-ai-generate', 'running')
          ON CONFLICT DO NOTHING;
        `);

        const parsedUrl = new URL(LIVE_DB_URL);
        parsedUrl.username = rlsRoleName;
        parsedUrl.password = rlsRolePass;
        const rlsConnectionString = parsedUrl.toString();
        rlsClient = new Client({ connectionString: rlsConnectionString });
        await rlsClient.connect();

        const runAs = async <T>(
          settings: {
            actorUserId: string;
            orgId?: string;
            orgRole?: string;
            systemBypass?: boolean;
          },
          fn: () => Promise<T>,
        ) => {
          await rlsClient!.query('BEGIN');
          try {
            await rlsClient!.query(
              `SELECT
                 set_config('app.user_id', $1, true),
                 set_config('app.actor_user_id', $1, true),
                 set_config('app.org_id', $2, true),
                 set_config('app.actor_org_id', $2, true),
                 set_config('app.org_role', $3, true),
                 set_config('app.system_bypass', $4, true)`,
              [
                settings.actorUserId,
                settings.orgId ?? '',
                settings.orgRole ?? '',
                settings.systemBypass ? 'true' : 'false',
              ],
            );
            const result = await fn();
            await rlsClient!.query('COMMIT');
            return result;
          } catch (err) {
            await rlsClient!.query('ROLLBACK');
            throw err;
          }
        };

        // 1. Outsider sees 0 rows
        const outsider = await runAs({ actorUserId: 'user_outsider' }, async () => {
          const res = await rlsClient!.query("SELECT job_id FROM ai_jobs WHERE job_id = 'job_rls_1'");
          return res.rows;
        });
        expect(outsider).toHaveLength(0);

        // 2. Clerk organization member (orgId + orgRole) reads org's ai_jobs via GET /api/ai-jobs (non-empty!)
        const rlsPool = new Pool({ connectionString: rlsConnectionString });
        try {
          const rlsDb = drizzle(rlsPool, { schema: dbSchema });
          const pgJobService = createAiJobService(createPostgresAiJobRepository(rlsDb as never));
          const aiRoutes = createAiJobsRoutes({
            aiJobService: pgJobService,
            jobDispatcher: new LocalAsyncJobDispatcher({ useGlobalRegistry: false }),
            authenticate: async () => ({
              ok: true,
              scope: {
                actorUserId: 'user_org_member',
                dataOwnerId: 'org_rls_ai',
                workspaceId: 'org_rls_ai',
                orgId: 'org_rls_ai',
                orgRole: 'org:member',
                authType: 'clerk',
                claims: { sub: 'user_org_member', org_id: 'org_rls_ai', org_role: 'org:member' },
              },
            }),
            findWorkspaceDefaultMemberRole: async () => 'editor',
          });
          const listRes = await aiRoutes.fetch(
            new Request('http://localhost/ai-jobs?status=active', {
              headers: { Authorization: 'Bearer clerk-org-member' },
            }),
          );
          expect(listRes.status).toBe(200);
          const listJson = (await listRes.json()) as { jobs: Array<{ jobId: string }> };
          expect(listJson.jobs.map((j) => j.jobId)).toContain('job_rls_1');
        } finally {
          await rlsPool.end();
        }

        // 3. Board viewer can SELECT, cannot UPDATE, cannot DELETE, cannot INSERT
        const viewer = await runAs({ actorUserId: 'user_ai_viewer' }, async () => {
          const sel = await rlsClient!.query("SELECT job_id FROM ai_jobs WHERE job_id = 'job_rls_1'");
          const upd = await rlsClient!.query(
            "UPDATE ai_jobs SET step_label = 'hacked' WHERE job_id = 'job_rls_1' RETURNING job_id",
          );
          const del = await rlsClient!.query(
            "DELETE FROM ai_jobs WHERE job_id = 'job_rls_1' RETURNING job_id",
          );
          return { sel: sel.rows.length, upd: upd.rowCount, del: del.rowCount };
        });
        expect(viewer).toEqual({ sel: 1, upd: 0, del: 0 });

        // 4. Shared board editor can SELECT board ai_jobs AND INSERT a job under THEIR OWN owner_id
        const editorAllowed = await runAs({ actorUserId: 'user_ai_editor' }, async () => {
          const sel = await rlsClient!.query("SELECT job_id FROM ai_jobs WHERE job_id = 'job_rls_1'");
          const ins = await rlsClient!.query(
            `INSERT INTO ai_jobs (job_id, idempotency_key, owner_id, user_id, board_owner_id, board_id, task_type, status)
             VALUES ('job_rls_editor_own', 'idem_editor_own', 'user_ai_editor', 'user_ai_editor', 'org_rls_ai', 'board_ai_1', 'board-ai-generate', 'queued')
             RETURNING job_id`,
          );
          return { sel: sel.rows.length, ins: ins.rowCount };
        });
        expect(editorAllowed).toEqual({ sel: 1, ins: 1 });

        // 5. Shared board editor CANNOT forge another tenant's owner_id on INSERT
        let forgeErrCode = '';
        try {
          await runAs({ actorUserId: 'user_ai_editor' }, async () => {
            await rlsClient!.query(
              `INSERT INTO ai_jobs (job_id, idempotency_key, owner_id, user_id, board_owner_id, board_id, task_type, status)
               VALUES ('job_rls_forged', 'idem_forged', 'org_rls_ai', 'user_ai_editor', 'org_rls_ai', 'board_ai_1', 'board-ai-generate', 'queued')`,
            );
          });
        } catch (err) {
          forgeErrCode = String((err as { code?: string }).code ?? '');
        }
        expect(forgeErrCode).toBe('42501');

        // 6. External board editor CANNOT UPDATE or DELETE another owner_id's ai_jobs billing row!
        const editorTamper = await runAs({ actorUserId: 'user_ai_editor' }, async () => {
          const upd = await rlsClient!.query(
            "UPDATE ai_jobs SET step_label = 'hacked', charged = false WHERE job_id = 'job_rls_1' RETURNING job_id",
          );
          const del = await rlsClient!.query(
            "DELETE FROM ai_jobs WHERE job_id = 'job_rls_1' RETURNING job_id",
          );
          return { upd: upd.rowCount, del: del.rowCount };
        });
        expect(editorTamper).toEqual({ upd: 0, del: 0 });

        // 7. Org member downgraded to single-board viewer/commenter CANNOT bypass single-board downgrade on INSERT!
        for (const downgradedUser of ['user_org_downgraded_v', 'user_org_downgraded_c']) {
          let downgradeErrCode = '';
          try {
            await runAs(
              { actorUserId: downgradedUser, orgId: 'org_rls_ai', orgRole: 'editor' },
              async () => {
                await rlsClient!.query(
                  `INSERT INTO ai_jobs (job_id, idempotency_key, owner_id, user_id, board_owner_id, board_id, task_type, status)
                   VALUES ($1, $2, 'org_rls_ai', $3, 'org_rls_ai', 'board_ai_1', 'board-ai-generate', 'queued')`,
                  [`job_bypass_${downgradedUser}`, `idem_bypass_${downgradedUser}`, downgradedUser],
                );
              },
            );
          } catch (err) {
            downgradeErrCode = String((err as { code?: string }).code ?? '');
          }
          expect(downgradeErrCode).toBe('42501');
        }
      } finally {
        if (rlsClient) await rlsClient.end().catch(() => {});
        await admin.end().catch(() => {});
      }
    });
  });
}
