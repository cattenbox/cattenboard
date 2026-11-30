import 'dotenv/config';
import * as Sentry from '@sentry/bun';

if (process.env.SENTRY_DSN) {
  // Preserve the SDK 10 server-side collection policy across the SDK 11 defaults.
  const sensitiveKeys = { deny: ['forwarded', '-ip', 'remote-', 'via', '-user'] };
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: sensitiveKeys,
      httpBodies: [],
      urlQueryParams: sensitiveKeys,
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      graphQL: { document: false, variables: false },
      databaseQueryData: false,
      queues: false,
      frameContextLines: 7,
    },
    tracesSampleRate: 0.1,
  });
}

import { app } from './app';
import { logger } from './logger';

const port = Number(process.env.PORT || process.env.SERVER_PORT || 8787);

Bun.serve({
  fetch: app.fetch,
  hostname: '0.0.0.0',
  port,
});

logger.info(`Whiteboard server listening on http://0.0.0.0:${port}`);
