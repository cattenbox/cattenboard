import * as Sentry from '@sentry/bun';
import { db } from '../db/client';
import { createAiJobService, createPostgresAiJobRepository } from '../aiJobs';
import { createBillingService } from '../billing';
import { createDefaultJobDispatcher } from '../jobs/dispatcher';
import { logger } from '../logger';
import { createAiUsageRefund } from '../aiUsageRefund';
import { createBoardSaver } from '../boardSave';

export const billingService = createBillingService(db);

export const saveBoardSnapshot = createBoardSaver(db);

export const aiUsageRefund = createAiUsageRefund(billingService.refundAiUsage, (error) => {
  logger.error({ err: error }, 'Failed to refund AI usage');
  Sentry.captureException(error);
});

export const aiJobService = createAiJobService(createPostgresAiJobRepository(db));

export const jobDispatcher = createDefaultJobDispatcher();
