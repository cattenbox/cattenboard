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

import { app, isAllowedWsOrigin } from './app';
import { defaultCollaborationRoomManager } from './collaboration/roomManager';
import { createCollabBunServer } from './collaboration/wsServer';
import { logger } from './logger';

export { createCollabBunServer };

const port = Number(process.env.PORT || process.env.SERVER_PORT || 8787);

let shuttingDown = false;

const server = createCollabBunServer({
  hostname: '0.0.0.0',
  port,
  fetchApp: (req, bunServer) => app.fetch(req, bunServer),
  roomManager: defaultCollaborationRoomManager,
  isAllowedOrigin: (origin, reqUrl, reqHeaders) =>
    isAllowedWsOrigin(origin, reqUrl, process.env, reqHeaders),
  isShuttingDown: () => shuttingDown,
  startHeartbeat: true,
});

logger.info(`Whiteboard server listening on http://0.0.0.0:${server.port} (HTTP + WebSocket)`);

async function handleGracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down whiteboard server and flushing collaboration rooms...');
  try {
    // Stop accepting new connections / upgrades BEFORE flushing rooms so no edits slip in after flush.
    server.stop(false);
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
