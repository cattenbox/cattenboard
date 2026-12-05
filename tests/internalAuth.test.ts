import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createApp } from '../server/app';
import {
  buildInternalSignaturePayload,
  DEFAULT_CLOCK_SKEW_MS,
  extractPathWithQuery,
  INTERNAL_SIGNATURE_HEADER,
  INTERNAL_TIMESTAMP_HEADER,
  signInternalRequest,
  verifyHonoInternalRequest,
  verifyInternalRequest,
} from '../server/jobs/internalAuth';

const TEST_SECRET = 'tr_internal_webhook_secret_0123456789abcdef';
const FIXED_NOW_MS = 1_764_912_000_123;

describe('server/jobs/internalAuth', () => {
  test('buildInternalSignaturePayload formats exact canonical string', () => {
    expect(
      buildInternalSignaturePayload({
        timestamp: '1764912000123',
        method: 'post',
        pathWithQuery: '/api/internal/ai-jobs/job_1/commit',
        rawBody: '{"ok":true}',
      }),
    ).toBe('1764912000123.POST./api/internal/ai-jobs/job_1/commit{"ok":true}');

    expect(
      buildInternalSignaturePayload({
        timestamp: '1764912000123',
        method: 'get',
        pathWithQuery: '/api/internal/ai-jobs/job_1/context?includeDraft=1',
        rawBody: '',
      }),
    ).toBe('1764912000123.GET./api/internal/ai-jobs/job_1/context?includeDraft=1');
  });

  test('verifies valid POST signature with JSON body and UTF-8 characters', () => {
    const rawBody = JSON.stringify({
      commitKey: 'commit:job_1:r0',
      title: '架构设计草稿 🚀',
      nodes: 12,
    });
    const pathWithQuery = '/api/internal/ai-jobs/job_1/commit';

    const signed = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS,
      method: 'POST',
      pathWithQuery,
      rawBody,
    });

    expect(signed.timestamp).toBe(String(FIXED_NOW_MS));
    expect(signed.signature).toMatch(/^v1=[0-9a-f]{64}$/);
    expect(signed.headers[INTERNAL_TIMESTAMP_HEADER]).toBe(signed.timestamp);
    expect(signed.headers[INTERNAL_SIGNATURE_HEADER]).toBe(signed.signature);

    const verified = verifyInternalRequest({
      secret: TEST_SECRET,
      timestampHeader: signed.timestamp,
      signatureHeader: signed.signature,
      method: 'post',
      pathWithQuery,
      rawBody,
      nowMs: FIXED_NOW_MS + 10_000,
    });

    expect(verified).toEqual({ ok: true });
  });

  test('verifies valid GET signature with query params and empty body', () => {
    const pathWithQuery = '/api/internal/ai-jobs/job_42/context?round=1&format=full';
    const signed = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS,
      method: 'GET',
      pathWithQuery,
    });

    const verified = verifyInternalRequest({
      secret: TEST_SECRET,
      timestampHeader: signed.headers[INTERNAL_TIMESTAMP_HEADER],
      signatureHeader: signed.headers[INTERNAL_SIGNATURE_HEADER],
      method: 'GET',
      pathWithQuery,
      rawBody: '',
      nowMs: FIXED_NOW_MS,
    });

    expect(verified).toEqual({ ok: true });
  });

  test('rejects tampered body, path, query, or HTTP method', () => {
    const pathWithQuery = '/api/internal/ai-jobs/job_1/commit?round=0';
    const rawBody = '{"committedMode":"draft"}';
    const signed = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS,
      method: 'POST',
      pathWithQuery,
      rawBody,
    });

    // Tampered body
    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: signed.timestamp,
        signatureHeader: signed.signature,
        method: 'POST',
        pathWithQuery,
        rawBody: '{"committedMode":"direct"}',
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({ ok: false, status: 401, error: 'Invalid request signature' });

    // Tampered path
    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: signed.timestamp,
        signatureHeader: signed.signature,
        method: 'POST',
        pathWithQuery: '/api/internal/ai-jobs/job_2/commit?round=0',
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({ ok: false, status: 401, error: 'Invalid request signature' });

    // Tampered query string
    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: signed.timestamp,
        signatureHeader: signed.signature,
        method: 'POST',
        pathWithQuery: '/api/internal/ai-jobs/job_1/commit?round=1',
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({ ok: false, status: 401, error: 'Invalid request signature' });

    // Tampered method
    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: signed.timestamp,
        signatureHeader: signed.signature,
        method: 'PUT',
        pathWithQuery,
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({ ok: false, status: 401, error: 'Invalid request signature' });
  });

  test('rejects expired timestamps (> 5m in past or future) and accepts boundary timestamps', () => {
    const pathWithQuery = '/api/internal/ai-jobs/job_1/fail';
    const rawBody = '{"errorCode":"upstream_500"}';

    // Exact boundary (+5m and -5m) passes
    const boundaryPast = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS - DEFAULT_CLOCK_SKEW_MS,
      method: 'POST',
      pathWithQuery,
      rawBody,
    });
    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: boundaryPast.timestamp,
        signatureHeader: boundaryPast.signature,
        method: 'POST',
        pathWithQuery,
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({ ok: true });

    const boundaryFuture = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS + DEFAULT_CLOCK_SKEW_MS,
      method: 'POST',
      pathWithQuery,
      rawBody,
    });
    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: boundaryFuture.timestamp,
        signatureHeader: boundaryFuture.signature,
        method: 'POST',
        pathWithQuery,
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({ ok: true });

    // 1ms beyond 5m in the past fails
    const expiredPast = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS - DEFAULT_CLOCK_SKEW_MS - 1,
      method: 'POST',
      pathWithQuery,
      rawBody,
    });
    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: expiredPast.timestamp,
        signatureHeader: expiredPast.signature,
        method: 'POST',
        pathWithQuery,
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({
      ok: false,
      status: 401,
      error: 'Invalid or expired signature timestamp',
    });

    // 1ms beyond 5m in the future fails
    const expiredFuture = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS + DEFAULT_CLOCK_SKEW_MS + 1,
      method: 'POST',
      pathWithQuery,
      rawBody,
    });
    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: expiredFuture.timestamp,
        signatureHeader: expiredFuture.signature,
        method: 'POST',
        pathWithQuery,
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({
      ok: false,
      status: 401,
      error: 'Invalid or expired signature timestamp',
    });
  });

  test('rejects malformed timestamp headers and malformed signatures safely', () => {
    const pathWithQuery = '/api/internal/ai-jobs/job_1/commit';
    const rawBody = '{}';
    const signed = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS,
      method: 'POST',
      pathWithQuery,
      rawBody,
    });

    for (const badTs of [undefined, null, '', 'not-a-number', '12345', '1764912000123.5', '-1764912000123']) {
      expect(
        verifyInternalRequest({
          secret: TEST_SECRET,
          timestampHeader: badTs,
          signatureHeader: signed.signature,
          method: 'POST',
          pathWithQuery,
          rawBody,
          nowMs: FIXED_NOW_MS,
        }),
      ).toEqual({
        ok: false,
        status: 401,
        error: 'Invalid or expired signature timestamp',
      });
    }

    const wrongPrefix = signed.signature.replace(/^v1=/, 'v2=');
    const shortHex = 'v1=deadbeef';
    const longHex = `${signed.signature}aa`;
    const nonHex = `v1=${'z'.repeat(64)}`;
    const uppercaseHex = `v1=${signed.signature.slice(3).toUpperCase()}`;

    for (const badSig of [undefined, null, '', wrongPrefix, shortHex, longHex, nonHex, uppercaseHex]) {
      expect(
        verifyInternalRequest({
          secret: TEST_SECRET,
          timestampHeader: signed.timestamp,
          signatureHeader: badSig,
          method: 'POST',
          pathWithQuery,
          rawBody,
          nowMs: FIXED_NOW_MS,
        }),
      ).toEqual({
        ok: false,
        status: 401,
        error: 'Invalid request signature',
      });
    }
  });

  test('returns 503 when internal webhook secret is missing or too short', () => {
    const signed = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS,
      method: 'POST',
      pathWithQuery: '/api/internal/ai-jobs/job_1/commit',
      rawBody: '{}',
    });

    for (const badSecret of [undefined, '', '   ', 'too-short-15chr', '   short   ']) {
      expect(
        verifyInternalRequest({
          secret: badSecret,
          timestampHeader: signed.timestamp,
          signatureHeader: signed.signature,
          method: 'POST',
          pathWithQuery: '/api/internal/ai-jobs/job_1/commit',
          rawBody: '{}',
          nowMs: FIXED_NOW_MS,
        }),
      ).toEqual({
        ok: false,
        status: 503,
        error: 'Internal webhook secret not configured',
      });
    }
  });

  test('verifyHonoInternalRequest verifies live Hono requests end-to-end', async () => {
    const app = new Hono();
    app.post('/api/internal/ai-jobs/:jobId/commit', async (c) => {
      const rawBody = await c.req.text();
      const auth = verifyHonoInternalRequest(c, rawBody, {
        secret: TEST_SECRET,
        nowMs: FIXED_NOW_MS,
      });
      if (!auth.ok) {
        return c.json({ error: auth.error }, auth.status);
      }
      return c.json({ ok: true, jobId: c.req.param('jobId') });
    });

    const body = JSON.stringify({ round: 0, committedMode: 'draft' });
    const pathWithQuery = '/api/internal/ai-jobs/job_99/commit?mode=draft';
    expect(extractPathWithQuery(`https://api.example.com${pathWithQuery}`)).toBe(pathWithQuery);

    const signed = signInternalRequest({
      secret: TEST_SECRET,
      timestampMs: FIXED_NOW_MS,
      method: 'POST',
      pathWithQuery,
      rawBody: body,
    });

    const okRes = await app.request(`https://whiteboard-api.cattenbox.com${pathWithQuery}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...signed.headers,
      },
      body,
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ ok: true, jobId: 'job_99' });

    const tamperedRes = await app.request(`https://whiteboard-api.cattenbox.com${pathWithQuery}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...signed.headers,
      },
      body: JSON.stringify({ round: 1, committedMode: 'direct' }),
    });
    expect(tamperedRes.status).toBe(401);
  });

  test('trims leading/trailing whitespace on internal secrets consistently across sign and verify', () => {
    const pathWithQuery = '/api/internal/ai-jobs/job_trim/commit';
    const rawBody = '{"ok":true}';
    const signed = signInternalRequest({
      secret: `  ${TEST_SECRET}\n`,
      timestampMs: FIXED_NOW_MS,
      method: 'POST',
      pathWithQuery,
      rawBody,
    });

    expect(
      verifyInternalRequest({
        secret: TEST_SECRET,
        timestampHeader: signed.timestamp,
        signatureHeader: signed.signature,
        method: 'POST',
        pathWithQuery,
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({ ok: true });

    expect(
      verifyInternalRequest({
        secret: `\t${TEST_SECRET}  `,
        timestampHeader: signed.timestamp,
        signatureHeader: signed.signature,
        method: 'POST',
        pathWithQuery,
        rawBody,
        nowMs: FIXED_NOW_MS,
      }),
    ).toEqual({ ok: true });
  });

  test('app.ts fast-rejects /internal/* missing auth headers (401) and Content-Length > 12MB (413) before buffering', async () => {
    const app = createApp();

    // Missing both headers -> 401
    const noHeaders = await app.request('/api/internal/ai-jobs/job_1/commit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(noHeaders.status).toBe(401);

    // Missing signature header -> 401
    const missingSig = await app.request('/internal/ai-jobs/job_1/context', {
      method: 'GET',
      headers: { [INTERNAL_TIMESTAMP_HEADER]: String(FIXED_NOW_MS) },
    });
    expect(missingSig.status).toBe(401);

    // Declared Content-Length > 12MB with headers present -> 413 before buffering
    const oversized = await app.request('/api/internal/ai-jobs/job_1/commit', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': String(13 * 1024 * 1024),
        [INTERNAL_TIMESTAMP_HEADER]: String(FIXED_NOW_MS),
        [INTERNAL_SIGNATURE_HEADER]: `v1=${'a'.repeat(64)}`,
      },
      body: '{}',
    });
    expect(oversized.status).toBe(413);
    expect((await oversized.json()) as { error: string; maxBytes: number }).toEqual({
      error: 'payload_too_large',
      maxBytes: 12 * 1024 * 1024,
    });
  });
});
