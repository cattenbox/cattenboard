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
    if (outcome === 'throw') throw new Error('boom');
    if (outcome === 'upstream') return c.json({ error: 'Generation failed' }, 502);
    if (outcome === 'rejected') return c.json({ error: 'bad request' }, 400);
    if (outcome === 'uncharged') return c.json({ error: 'Generation failed' }, 502);
    return c.json({ ok: true });
  });
  return app;
}

function recorder() {
  const refunded: string[] = [];
  return { refunded, refund: async (userId: string) => void refunded.push(userId) };
}

describe('AI usage refund', () => {
  test('keeps the charge when generation succeeds', async () => {
    const { refunded, refund } = recorder();
    const response = await createApp(refund).request('/generate', { method: 'POST' });

    expect(response.status).toBe(200);
    expect(refunded).toEqual([]);
  });

  test('refunds when the upstream model call fails', async () => {
    const { refunded, refund } = recorder();
    const response = await createApp(refund).request('/generate?outcome=upstream', { method: 'POST' });

    expect(response.status).toBe(502);
    expect(refunded).toEqual(['user-1']);
  });

  test('refunds when the handler throws', async () => {
    const { refunded, refund } = recorder();
    const response = await createApp(refund).request('/generate?outcome=throw', { method: 'POST' });

    expect(response.status).toBe(500);
    expect(refunded).toEqual(['user-1']);
  });

  test('does not refund client errors', async () => {
    const { refunded, refund } = recorder();
    await createApp(refund).request('/generate?outcome=rejected', { method: 'POST' });

    expect(refunded).toEqual([]);
  });

  test('does not refund requests that were never charged', async () => {
    const { refunded, refund } = recorder();
    await createApp(refund).request('/generate?outcome=uncharged', { method: 'POST' });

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
    const response = await app.request('/generate?outcome=upstream', { method: 'POST' });

    expect(response.status).toBe(502);
    expect(errors).toHaveLength(1);
  });
});
