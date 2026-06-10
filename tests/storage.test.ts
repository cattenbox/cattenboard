import { describe, expect, test } from 'bun:test';

describe('storage key generation', () => {
  test('generates key with userId prefix', () => {
    const userId = 'user_123';
    const assetId = 'asset-abc';
    const mimeType = 'image/png';
    const ext = mimeType.split('/')[1] || 'bin';
    const key = `${userId}/${assetId}.${ext}`;
    expect(key).toBe('user_123/asset-abc.png');
  });

  test('handles jpeg mime type', () => {
    const ext = 'image/jpeg'.split('/')[1] || 'bin';
    expect(ext).toBe('jpeg');
  });
});

describe('asset URL construction', () => {
  test('builds public URL from base and key', () => {
    const publicUrlBase = 'https://cdn.example.com';
    const key = 'user_123/asset-abc.png';
    const url = `${publicUrlBase}/${key}`;
    expect(url).toBe('https://cdn.example.com/user_123/asset-abc.png');
  });
});
