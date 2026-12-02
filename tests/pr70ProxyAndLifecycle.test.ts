import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { getConnInfo } from 'hono/bun';
import { createApp, isAllowedWsOrigin } from '../server/app';
import { createCollabBunServer } from '../server/collaboration/wsServer';
import { CollaborationRoomManager } from '../server/collaboration/roomManager';
import {
  createInMemoryYjsPersistenceRepository,
  YjsPersistenceService,
} from '../server/collaboration/yjsPersistence';
import { createWsTicketStore, resolveDefaultWsTicketSecret } from '../server/wsTicket';

describe('PR #70 Proxy Origin, CORS Headers, Socket IP Forwarding, Ticket Secret & Dockerfile', () => {
  test('isAllowedWsOrigin honors X-Forwarded-Proto/Host ONLY when TRUSTED_PROXY_HOPS > 0 and honors PUBLIC_APP_URL', () => {
    const headers = new Headers({
      'x-forwarded-proto': 'https',
      'x-forwarded-host': 'app.cattenbox.com',
    });

    // Behind reverse proxy with TRUSTED_PROXY_HOPS=1 -> ALLOWED
    expect(
      isAllowedWsOrigin(
        'https://app.cattenbox.com',
        'http://internal-service:3001/ws/boards/b1',
        { TRUSTED_PROXY_HOPS: '1' },
        headers,
      ),
    ).toBe(true);

    // Without TRUSTED_PROXY_HOPS (0 / unset) -> X-Forwarded-* MUST NOT be trusted!
    expect(
      isAllowedWsOrigin(
        'https://app.cattenbox.com',
        'http://internal-service:3001/ws/boards/b1',
        { TRUSTED_PROXY_HOPS: '0' },
        headers,
      ),
    ).toBe(false);

    // Evil cross-origin MUST be rejected even with trusted proxy headers
    expect(
      isAllowedWsOrigin(
        'https://evil.attacker.com',
        'http://internal-service:3001/ws/boards/b1',
        { TRUSTED_PROXY_HOPS: '1' },
        headers,
      ),
    ).toBe(false);

    // PUBLIC_APP_URL allowlist works directly
    expect(
      isAllowedWsOrigin(
        'https://whiteboard.example.com',
        'http://localhost:3001/ws/boards/b1',
        { PUBLIC_APP_URL: 'https://whiteboard.example.com/app' },
      ),
    ).toBe(true);
  });

  test('CORS middleware allows X-Share-Token and X-Board-Owner-Id headers', async () => {
    const app = createApp();
    const res = await app.request('/api/health', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Authorization, X-Share-Token, X-Board-Owner-Id, X-Workspace-Id',
      },
    });
    const allowHeaders = (res.headers.get('access-control-allow-headers') ?? '').toLowerCase();
    expect(allowHeaders).toContain('x-share-token');
    expect(allowHeaders).toContain('x-board-owner-id');
    expect(allowHeaders).toContain('x-workspace-id');
  });

  test('createCollabBunServer forwards bunServer to fetchApp (so getConnInfo resolves real socket IP) and returns 503 during shutdown', async () => {
    const miniApp = new Hono();
    miniApp.get('/ip-check', (c) => {
      const info = getConnInfo(c);
      return c.json({ remoteAddress: info.remote.address ?? 'unknown' });
    });

    let shuttingDown = false;
    const roomManager = new CollaborationRoomManager({
      persistence: new YjsPersistenceService({ repo: createInMemoryYjsPersistenceRepository() }),
      autoSubscribePermissionChanges: false,
    });
    const server = createCollabBunServer({
      port: 0,
      hostname: '127.0.0.1',
      fetchApp: (req, srv) => miniApp.fetch(req, srv),
      ticketStore: createWsTicketStore('test-secret-0123456789'),
      roomManager,
      isShuttingDown: () => shuttingDown,
    });

    try {
      // 1. Real socket IP is passed through (NOT 'unknown')
      const ipRes = await fetch(`http://127.0.0.1:${server.port}/ip-check`);
      expect(ipRes.status).toBe(200);
      const ipBody = (await ipRes.json()) as { remoteAddress: string };
      expect(ipBody.remoteAddress).not.toBe('unknown');
      expect(ipBody.remoteAddress.length).toBeGreaterThan(0);

      // 2. When shuttingDown === true, WS upgrade path returns 503 Service Unavailable
      shuttingDown = true;
      const wsRes = await fetch(`http://127.0.0.1:${server.port}/ws/boards/b1?ticket=anything`);
      expect(wsRes.status).toBe(503);
    } finally {
      server.stop(true);
      await roomManager.shutdown();
    }
  });

  test('resolveDefaultWsTicketSecret derives deterministic HMAC key from env secrets with domain separation', () => {
    const fromWs1 = resolveDefaultWsTicketSecret({
      WS_TICKET_SECRET: 'ws_ticket_secret_123456',
      CLERK_SECRET_KEY: 'sk_test_1234567890abcdef',
    });
    const fromWs2 = resolveDefaultWsTicketSecret({
      WS_TICKET_SECRET: 'ws_ticket_secret_123456',
      CLERK_SECRET_KEY: 'sk_test_other_secret_key',
    });
    expect(fromWs1).toBe(fromWs2);
    expect(fromWs1.length).toBe(64);

    const fromClerk1 = resolveDefaultWsTicketSecret({ CLERK_SECRET_KEY: 'sk_test_1234567890abcdef' });
    const fromClerk2 = resolveDefaultWsTicketSecret({ CLERK_SECRET_KEY: 'sk_test_1234567890abcdef' });
    const fromClerkOther = resolveDefaultWsTicketSecret({ CLERK_SECRET_KEY: 'sk_test_other_secret_key' });
    expect(fromClerk1).toBe(fromClerk2);
    expect(fromClerk1).not.toBe('sk_test_1234567890abcdef');
    expect(fromClerk1).not.toBe(fromClerkOther);
    expect(fromClerk1).not.toBe(fromWs1);
    expect(fromClerk1.length).toBe(64);
  });

  test('Dockerfile copies shared/ into both builder and runtime stages', () => {
    const dockerfile = readFileSync(resolve(import.meta.dir, '../Dockerfile'), 'utf8');
    expect(dockerfile).toMatch(/COPY\s+shared\s+\.\/shared/);
    expect(dockerfile).toMatch(/COPY\s+--from=build\s+\/app\/shared\s+\.\/shared/);
  });
});
