import 'dotenv/config';
import * as Sentry from '@sentry/bun';

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    tracesSampleRate: 0.1,
  });
}

import { app, isAllowedWsOrigin } from './app';
import { defaultCollaborationRoomManager } from './collaboration/roomManager';
import { createCollabBunServer } from './collaboration/wsServer';
import { logger } from './logger';

export { createCollabBunServer };

const port = Number(process.env.PORT || process.env.SERVER_PORT || 8787);

const server = createCollabBunServer({
  hostname: '0.0.0.0',
  port,
  fetchApp: (req) => app.fetch(req),
  roomManager: defaultCollaborationRoomManager,
  isAllowedOrigin: (origin, reqUrl) => isAllowedWsOrigin(origin, reqUrl),
  startHeartbeat: true,
});

logger.info(`Whiteboard server listening on http://0.0.0.0:${server.port} (HTTP + WebSocket)`);

let shuttingDown = false;
async function handleGracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down whiteboard server and flushing collaboration rooms...');
  try {
    await defaultCollaborationRoomManager.shutdown();
  } catch (err) {
    logger.error({ err }, 'Error while flushing collaboration rooms during shutdown');
  } finally {
    server.stop(true);
    process.exit(0);
  }
}

process.on('SIGINT', () => {
  void handleGracefulShutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void handleGracefulShutdown('SIGTERM');
});
