import { describe, expect, test } from 'bun:test';
import {
  cardContentClassName,
  cardDescriptionClassName,
  cardMetaClassName,
  cardStrongClassName,
  cardTitleClassName,
  generationResultsEmptyClassName,
  generationResultsGridClassName,
  generationResultsSectionClassName,
  listGridClassName,
} from '../src/features/home/components/homeStyles';

describe('home card typography', () => {
  test('keeps list card copy left-aligned and able to fill the row', () => {
    expect(cardContentClassName).toContain('text-left');
    expect(cardContentClassName).toContain('w-full');
    expect(cardContentClassName).toContain('flex-1');
  });

  test('uses restrained card title and description contrast', () => {
    expect(cardTitleClassName).toContain('font-semibold');
    expect(cardTitleClassName).toContain('text-slate-800');
    expect(cardTitleClassName).not.toContain('font-bold');
    expect(cardTitleClassName).not.toContain('text-slate-950');

    expect(cardStrongClassName).toContain('font-semibold');
    expect(cardStrongClassName).toContain('text-slate-800');
    expect(cardMetaClassName).toContain('text-slate-600');
    expect(cardDescriptionClassName).toContain('text-slate-600');
  });

  test('keeps list rows sized to their content instead of stretching the page', () => {
    expect(listGridClassName).toContain('auto-rows-max');
    expect(listGridClassName).toContain('content-start');
  });

  test('lets generated results size to content without a minimum height', () => {
    expect(generationResultsSectionClassName).not.toContain('min-h');
    expect(generationResultsGridClassName).not.toContain('min-h');
    expect(generationResultsEmptyClassName).not.toContain('min-h');
    expect(generationResultsGridClassName).toContain('auto-rows-max');
    expect(generationResultsGridClassName).toContain('content-start');
  });
});
