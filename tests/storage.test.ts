import { describe, expect, test } from 'bun:test';
import { resolveAssetType } from '../server/assetTypes';
import { storageKeyForAsset } from '../server/storage';

describe('storage key generation', () => {
  test('generates key with userId prefix and the allowlisted extension', () => {
    const type = resolveAssetType('data:image/png;base64,AAAA')!;
    expect(storageKeyForAsset('user_123', 'asset-abc', type.extension)).toBe('user_123/asset-abc.png');
  });

  test('the extension never comes from a client-declared MIME type', () => {
    expect(resolveAssetType('data:image/png;base64,AAAA', { mimeType: 'image/png/../../x.html' })).toBeUndefined();
    expect(resolveAssetType('data:image/jpeg;base64,AAAA')!.extension).toBe('jpg');
  });
});
