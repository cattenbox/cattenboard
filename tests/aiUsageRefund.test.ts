import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createAiUsageRefund } from '../server/aiUsageRefund';

function createApp(refund: (userId: string) => Promise<void>, onRefundError?: (error: unknown) => void) {
  const tracker = createAiUsageRefund(refund, onRefundError);
  const app = new Hono();
  app.onError((_error, c) => c.json({ error: 'Internal server error' }, 500));
  app.use('/generate', tracker.refundOnFailure);
  app.post('/generate', (c) => {
    const outcome = c.req.query('outcome');
    if (outcome !== 'uncharged') tracker.markCharged(c, 'user-1');

    // The provider failed: nothing was generated.
    if (outcome === 'upstream' || outcome === 'uncharged') {
      tracker.markUpstreamFailed(c);
      return c.json({ error: 'Generation failed' }, 502);
    }
    if (outcome === 'upstream-429') {
      tracker.markUpstreamFailed(c);
      return c.json({ error: 'Rate limited' }, 429);
    }
    if (outcome === 'network') {
      tracker.markUpstreamFailed(c);
      throw new Error('fetch failed');
    }
    // The provider answered; what follows fails on our side.
    if (outcome === 'invalid-output') return c.json({ error: 'Generation returned invalid content' }, 502);
    if (outcome === 'throw-after-generation') throw new Error('storage down');
    if (outcome === 'rejected') return c.json({ error: 'bad request' }, 400);
    return c.json({ ok: true });
  });
  return app;
}

function recorder() {
  const refunded: string[] = [];
  return { refunded, refund: async (userId: string) => void refunded.push(userId) };
}

const post = (app: Hono, outcome = '') => app.request(`/generate?outcome=${outcome}`, { method: 'POST' });

describe('AI usage refund', () => {
  test('keeps the charge when generation succeeds', async () => {
    const { refunded, refund } = recorder();
    const response = await post(createApp(refund));

    expect(response.status).toBe(200);
    expect(refunded).toEqual([]);
  });

  test('refunds when the model provider returns an error', async () => {
    const { refunded, refund } = recorder();
    const response = await post(createApp(refund), 'upstream');

    expect(response.status).toBe(502);
    expect(refunded).toEqual(['user-1']);
  });

  test('refunds when the model provider returns 429 rate-limit error', async () => {
    const { refunded, refund } = recorder();
    const response = await post(createApp(refund), 'upstream-429');

    expect(response.status).toBe(429);
    expect(refunded).toEqual(['user-1']);
  });

  test('refunds when the model provider cannot be reached', async () => {
    const { refunded, refund } = recorder();
    const response = await post(createApp(refund), 'network');

    expect(response.status).toBe(500);
    expect(refunded).toEqual(['user-1']);
  });

  test('does not refund when the provider answered but the output was unusable', async () => {
    const { refunded, refund } = recorder();
    const response = await post(createApp(refund), 'invalid-output');

    expect(response.status).toBe(502);
    expect(refunded).toEqual([]);
  });

  test('does not refund failures that happen after a completed generation', async () => {
    const { refunded, refund } = recorder();
    const response = await post(createApp(refund), 'throw-after-generation');

    expect(response.status).toBe(500);
    expect(refunded).toEqual([]);
  });

  test('does not refund client errors', async () => {
    const { refunded, refund } = recorder();
    await post(createApp(refund), 'rejected');

    expect(refunded).toEqual([]);
  });

  test('does not refund requests that were never charged', async () => {
    const { refunded, refund } = recorder();
    await post(createApp(refund), 'uncharged');

    expect(refunded).toEqual([]);
  });

  test('a failing refund does not change the response', async () => {
    const errors: unknown[] = [];
    const app = createApp(
      async () => {
        throw new Error('db down');
      },
      (error) => errors.push(error),
    );
    const response = await post(app, 'upstream');

    expect(response.status).toBe(502);
    expect(errors).toHaveLength(1);
  });
});
