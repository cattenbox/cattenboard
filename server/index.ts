import 'dotenv/config';
import * as Sentry from '@sentry/bun';

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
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
