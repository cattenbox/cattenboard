import { describe, expect, test } from 'bun:test';
import { extractArticleHeadings } from '../src/features/articles/articleHeadings';

const heading = (level: number, ...texts: string[]) => ({
  type: 'heading',
  attrs: { level },
  content: texts.map((text) => ({ type: 'text', text })),
});

describe('extractArticleHeadings', () => {
  test('non-document input yields no headings', () => {
    expect(extractArticleHeadings(null)).toEqual([]);
    expect(extractArticleHeadings('text')).toEqual([]);
    expect(extractArticleHeadings({ type: 'doc' })).toEqual([]);
  });

  test('collects h1-h3 in order with DOM indexes', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Lead' }] },
        heading(1, 'Intro'),
        heading(2, 'De', 'tails'),
        heading(4, 'Too deep'),
        heading(3),
        heading(3, '  End  '),
      ],
    };

    expect(extractArticleHeadings(doc)).toEqual([
      { level: 1, text: 'Intro', index: 0 },
      { level: 2, text: 'Details', index: 1 },
      { level: 3, text: 'End', index: 3 },
    ]);
  });

  test('finds headings nested in other blocks', () => {
    const doc = { type: 'doc', content: [{ type: 'blockquote', content: [heading(2, 'Quoted')] }] };
    expect(extractArticleHeadings(doc)).toEqual([{ level: 2, text: 'Quoted', index: 0 }]);
  });
});
