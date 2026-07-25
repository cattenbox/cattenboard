import { describe, expect, test } from 'bun:test';
import { looksLikeMarkdown, textToArticleBlocks } from '../src/features/articles/articleContent';
import { articleJsonToMarkdown } from '../src/features/articles/articleMarkdown';

describe('looksLikeMarkdown', () => {
  test('detects block-level markdown', () => {
    expect(looksLikeMarkdown('# Title')).toBe(true);
    expect(looksLikeMarkdown('## Section\n\nbody')).toBe(true);
    expect(looksLikeMarkdown('- one\n- two')).toBe(true);
    expect(looksLikeMarkdown('1. first\n2. second')).toBe(true);
    expect(looksLikeMarkdown('> quoted')).toBe(true);
    expect(looksLikeMarkdown('```\ncode\n```')).toBe(true);
    expect(looksLikeMarkdown('---')).toBe(true);
    expect(looksLikeMarkdown('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(true);
  });

  test('detects strong inline markdown', () => {
    expect(looksLikeMarkdown('this is **bold**')).toBe(true);
    expect(looksLikeMarkdown('run `npm test` first')).toBe(true);
    expect(looksLikeMarkdown('see [docs](https://example.com)')).toBe(true);
    expect(looksLikeMarkdown('that is ~~wrong~~ right')).toBe(true);
  });

  test('ignores plain text and false positives', () => {
    expect(looksLikeMarkdown('')).toBe(false);
    expect(looksLikeMarkdown('just a normal sentence.')).toBe(false);
    expect(looksLikeMarkdown('my_var_name_here')).toBe(false);
    expect(looksLikeMarkdown('a * b * c')).toBe(false);
    expect(looksLikeMarkdown('https://example.com/page')).toBe(false);
    expect(looksLikeMarkdown('a == b')).toBe(false);
  });
});

describe('articleJsonToMarkdown', () => {
  test('serializes headings and paragraphs', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Title' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Body text.' }] },
      ],
    });
    expect(markdown).toBe('## Title\n\nBody text.');
  });

  test('serializes inline marks', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'bold', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'italic', marks: [{ type: 'italic' }] },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'gone', marks: [{ type: 'strike' }] },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'mark', marks: [{ type: 'highlight' }] },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'x=1', marks: [{ type: 'code' }] },
            { type: 'text', text: ' ' },
            { type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
          ],
        },
      ],
    });
    expect(markdown).toBe('**bold** *italic* ~~gone~~ ==mark== `x=1` [site](https://example.com)');
  });

  test('serializes nested bullet lists', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'parent' }] },
                {
                  type: 'bulletList',
                  content: [
                    {
                      type: 'listItem',
                      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'child' }] }],
                    },
                  ],
                },
              ],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'sibling' }] }],
            },
          ],
        },
      ],
    });
    expect(markdown).toBe('- parent\n  - child\n- sibling');
  });

  test('serializes ordered lists sequentially', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          content: ['one', 'two'].map((text) => ({
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          })),
        },
      ],
    });
    expect(markdown).toBe('1. one\n2. two');
  });

  test('serializes blockquote, code block and rule', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'quoted' }] }] },
        { type: 'codeBlock', content: [{ type: 'text', text: 'const a = 1;' }] },
        { type: 'horizontalRule' },
      ],
    });
    expect(markdown).toBe('> quoted\n\n```\nconst a = 1;\n```\n\n---');
  });

  test('serializes tables and escapes pipes', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Name' }] }] },
                { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Expr' }] }] },
              ],
            },
            {
              type: 'tableRow',
              content: [
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }] },
                { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x | y' }] }] },
              ],
            },
          ],
        },
      ],
    });
    expect(markdown).toBe('| Name | Expr |\n| --- | --- |\n| a | x \\| y |');
  });

  test('serializes images, callouts and board embeds', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        { type: 'image', attrs: { src: 'https://example.com/a.png', alt: 'diagram' } },
        { type: 'callout', content: [{ type: 'text', text: 'note this' }] },
        { type: 'boardEmbed', attrs: { boardId: 'b1', name: 'Roadmap' } },
      ],
    });
    expect(markdown).toBe('![diagram](https://example.com/a.png)\n\n> note this\n\n**Board:** Roadmap');
  });

  test('serializes hard breaks as markdown line breaks', () => {
    const markdown = articleJsonToMarkdown({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'line one' }, { type: 'hardBreak' }, { type: 'text', text: 'line two' }],
        },
      ],
    });
    expect(markdown).toBe('line one  \nline two');
  });

  test('returns empty string for an empty doc', () => {
    expect(articleJsonToMarkdown({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe('');
  });
});

describe('markdown round trip', () => {
  const roundTrip = (markdown: string) => articleJsonToMarkdown({ type: 'doc', content: textToArticleBlocks(markdown) });

  test('keeps common structures stable', () => {
    expect(roundTrip('## Title\n\nBody with **bold** and `code`.\n\n- one\n- two\n\n1. first\n2. second\n\n> quote\n\n```\nconst a = 1;\n```\n\n---')).toBe(
      '## Title\n\nBody with **bold** and `code`.\n\n- one\n- two\n\n1. first\n2. second\n\n> quote\n\n```\nconst a = 1;\n```\n\n---',
    );
  });

  test('keeps tables stable', () => {
    const table = '| Name | Value |\n| --- | --- |\n| a | 1 |\n| b | 2 |';
    expect(roundTrip(table)).toBe(table);
  });

  test('keeps links and strike stable', () => {
    expect(roundTrip('see [docs](https://example.com) and ~~old~~ news')).toBe('see [docs](https://example.com) and ~~old~~ news');
  });
});
