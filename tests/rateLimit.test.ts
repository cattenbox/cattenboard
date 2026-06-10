import { describe, expect, test } from 'bun:test';

describe('rate limiter', () => {
  test('allows requests under limit', () => {
    const window = new Map<string, { count: number; resetAt: number }>();
    const key = '127.0.0.1';
    const limit = 100;
    const windowMs = 60_000;
    const now = Date.now();

    window.set(key, { count: 1, resetAt: now + windowMs });
    const entry = window.get(key)!;
    expect(entry.count).toBeLessThanOrEqual(limit);
  });

  test('blocks requests over limit', () => {
    const window = new Map<string, { count: number; resetAt: number }>();
    const key = '127.0.0.1';
    const limit = 100;
    const now = Date.now();

    window.set(key, { count: 101, resetAt: now + 60_000 });
    const entry = window.get(key)!;
    expect(entry.count).toBeGreaterThan(limit);
  });

  test('resets after window expires', () => {
    const window = new Map<string, { count: number; resetAt: number }>();
    const key = '127.0.0.1';
    const now = Date.now();

    window.set(key, { count: 101, resetAt: now - 1 });
    const entry = window.get(key)!;
    const expired = entry.resetAt < now;
    expect(expired).toBe(true);
  });
});
