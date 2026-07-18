import { describe, expect, test } from 'bun:test';
import { AuthUpstreamError, verifyClerkToken } from '../server/clerkAuth';

const payload = { sub: 'user_1' };

describe('verifyClerkToken', () => {
  test('returns the token payload when verification succeeds', async () => {
    const result = await verifyClerkToken('token', { verify: async () => payload });
    expect(result).toEqual(payload);
  });

  test('rethrows invalid-token errors so callers answer 401', async () => {
    const invalid = Object.assign(new Error('token invalid'), { reason: 'token-invalid' });
    const promise = verifyClerkToken('token', {
      verify: async () => {
        throw invalid;
      },
    });
    await expect(promise).rejects.toThrow('token invalid');
    await expect(promise).rejects.not.toBeInstanceOf(AuthUpstreamError);
  });

  test('flags a failed JWKS fetch as an upstream error, not a bad token', async () => {
    const jwksDown = Object.assign(new Error('jwks unreachable'), {
      reason: 'jwk-remote-failed-to-load',
    });
    const promise = verifyClerkToken('token', {
      verify: async () => {
        throw jwksDown;
      },
    });
    await expect(promise).rejects.toBeInstanceOf(AuthUpstreamError);
  });

  test('flags a network failure as an upstream error', async () => {
    const promise = verifyClerkToken('token', {
      verify: async () => {
        throw new TypeError('fetch failed');
      },
    });
    await expect(promise).rejects.toBeInstanceOf(AuthUpstreamError);
  });

  test('gives up on a hanging verification instead of blocking the request', async () => {
    const started = Date.now();
    const promise = verifyClerkToken('token', {
      timeoutMs: 50,
      verify: () => new Promise(() => {}),
    });
    await expect(promise).rejects.toBeInstanceOf(AuthUpstreamError);
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});
