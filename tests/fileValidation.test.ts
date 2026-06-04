import { describe, expect, test } from 'bun:test';
import { validateFile } from '../src/lib/fileValidation';

describe('file validation safety checks', () => {
  test('validates image with correct size, mime type, and extension', () => {
    const file = new File(['a'.repeat(100)], 'test.png', { type: 'image/png' });
    const result = validateFile(file, ['image']);
    expect(result.isValid).toBe(true);
  });

  test('fails if file size exceeds max size limit', () => {
    const hugeFile = new File(['a'.repeat(10 * 1024 * 1024 + 1)], 'test.png', { type: 'image/png' });
    const result = validateFile(hugeFile, ['image']);
    expect(result.isValid).toBe(false);
    expect(result.errorKey).toBe('fileTooLarge');
  });

  test('fails if file type is unsupported', () => {
    const exeFile = new File(['a'.repeat(100)], 'test.exe', { type: 'application/octet-stream' });
    const result = validateFile(exeFile, ['image']);
    expect(result.isValid).toBe(false);
    expect(result.errorKey).toBe('unsupportedAssetType');
  });

  test('fails if extension does not match mime type', () => {
    const invalidExtFile = new File(['a'.repeat(100)], 'test.jpg', { type: 'image/png' });
    const result = validateFile(invalidExtFile, ['image']);
    expect(result.isValid).toBe(false);
    expect(result.errorKey).toBe('invalidFileExtension');
  });

  test('verifies allowed kind constraints', () => {
    const videoFile = new File(['a'.repeat(100)], 'test.mp4', { type: 'video/mp4' });
    // Should fail if only image kind is allowed
    const imageOnlyResult = validateFile(videoFile, ['image']);
    expect(imageOnlyResult.isValid).toBe(false);
    expect(imageOnlyResult.errorKey).toBe('unsupportedAssetType');

    // Should pass if video is allowed
    const videoAllowedResult = validateFile(videoFile, ['image', 'video']);
    expect(videoAllowedResult.isValid).toBe(true);
  });
});
