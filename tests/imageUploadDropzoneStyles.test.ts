import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const imageInsertModalSource = readFileSync(new URL('../src/features/assets/components/ImageInsertModal.tsx', import.meta.url), 'utf8');
const uploadDropzoneStylesSource = (() => {
  try {
    return readFileSync(new URL('../src/features/assets/components/uploadDropzoneStyles.ts', import.meta.url), 'utf8');
  } catch {
    return imageInsertModalSource;
  }
})();

describe('image upload dropzone styles', () => {
  test('uses a dedicated full-width dropzone instead of the compact button box', () => {
    expect(imageInsertModalSource).toContain('uploadDropzoneButtonClassName');
    expect(uploadDropzoneStylesSource).toContain('h-auto');
    expect(uploadDropzoneStylesSource).toContain('min-h-[148px]');
    expect(uploadDropzoneStylesSource).toContain('w-full');
    expect(uploadDropzoneStylesSource).toContain('whitespace-normal');
    expect(uploadDropzoneStylesSource).toContain('p-0');
  });

  test('keeps icon and copy vertically centered with stable spacing', () => {
    expect(imageInsertModalSource).toContain('uploadDropzoneContentClassName');
    expect(uploadDropzoneStylesSource).toContain('place-items-center');
    expect(uploadDropzoneStylesSource).toContain('gap-3');
    expect(uploadDropzoneStylesSource).toContain('px-6');
    expect(uploadDropzoneStylesSource).toContain('py-7');
    expect(imageInsertModalSource).toContain('uploadDropzoneIconFrameClassName');
    expect(uploadDropzoneStylesSource).toContain('size-10');
    expect(imageInsertModalSource).toContain('uploadDropzoneCopyClassName');
    expect(uploadDropzoneStylesSource).toContain('gap-1');
  });
});
