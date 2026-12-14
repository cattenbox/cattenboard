import { describe, expect, test } from 'bun:test';
import {
  createArticleId,
  looksLikeMarkdown,
  textToArticleBlocks,
} from '../src/features/articles/articleContent';
import {
  buildArticleDraftScopeKey,
  clearLocalArticleDraft,
  clearLocallyCreatedArticle,
  isLocallyCreatedArticle,
  readLocalArticleDraft,
  writeLocalArticleDraft,
} from '../src/features/articles/articleLocalDrafts';
import { articleJsonToMarkdown } from '../src/features/articles/articleMarkdown';
import {
  normalizePastedRichHtml,
  shouldParseClipboardAsMarkdown,
} from '../src/features/articles/articlePaste';

describe('ChatGPT markdown & rich-text paste handling', () => {
  test('parses h1-h6 headings, nested lists inside numbered steps, loose lists, and fenced code blocks', () => {
    const gptReply = [
      '### 核心改造建议',
      '',
      '#### 1. 粘贴格式兼容',
      '',
      '1. **复制按钮路径**：直接解析 `Markdown` 结构',
      '   - 保留四级标题与嵌套列表',
      '   - 兼容 **加粗内嵌 `inline code`** 与 [`createApp()`](https://cattenbox.com)',
      '',
      '2. **选区复制路径**：清理代码块按钮噪音',
      '   - 支持移动端 WebKit 行内样式还原',
      '',
      '~~~python',
      'def check_status():',
      '    return "ok"',
      '~~~',
    ].join('\n');

    expect(looksLikeMarkdown(gptReply)).toBe(true);
    const blocks = textToArticleBlocks(gptReply);

    expect(blocks[0]).toMatchObject({
      type: 'heading',
      attrs: { level: 3 },
    });
    expect(blocks[1]).toMatchObject({
      type: 'heading',
      attrs: { level: 4 },
    });

    const ordered = blocks[2];
    expect(ordered?.type).toBe('orderedList');
    expect(ordered?.content).toHaveLength(2);

    const firstStep = ordered?.content?.[0];
    expect(firstStep?.type).toBe('listItem');
    expect(firstStep?.content?.[0]?.type).toBe('paragraph');
    expect(firstStep?.content?.[1]?.type).toBe('bulletList');
    expect(firstStep?.content?.[1]?.content).toHaveLength(2);

    // Code mark inside bold or link must not carry conflicting marks (`code` excludes `_` in ProseMirror)
    const nestedBulletNodes = firstStep?.content?.[1]?.content?.[1]?.content?.[0]?.content ?? [];
    const codeNodes = nestedBulletNodes.filter((n) => n.marks?.some((m) => m.type === 'code'));
    expect(codeNodes.length).toBe(2);
    for (const node of codeNodes) {
      expect(node.marks).toEqual([{ type: 'code' }]);
    }

    expect(blocks[3]).toMatchObject({
      type: 'codeBlock',
      attrs: { language: 'python' },
    });
  });

  test('round-trips nested lists and multi-paragraph blockquotes cleanly', () => {
    const md = [
      '#### 四级小标题',
      '',
      '- 父级要点',
      '  - 子级要点 A',
      '  - 子级要点 B',
      '- 第二个父级要点',
      '',
      '> 第一段引用说明',
      '>',
      '> 第二段 **重点** 引用',
    ].join('\n');

    const blocks = textToArticleBlocks(md);
    expect(articleJsonToMarkdown({ type: 'doc', content: blocks })).toBe(md);
  });

  test('keeps snake_case identifiers, URLs with underscores, and math expressions untouched as plain text', () => {
    const plainSamples = [
      '今天开会确认了 user_billing_status 和 api_token_id 两个字段命名。',
      '参考地址 https://cattenbox.com/docs_v2/mobile_guide_final 即可。',
      '面积计算公式为 2 * 3 = 6，幂运算示例 2 ** 3 + 4 ** 5。',
      '第一段普通文字说明。\n\n第二段没有任何格式标记的普通备忘。',
    ];

    for (const sample of plainSamples) {
      expect(looksLikeMarkdown(sample)).toBe(false);
      expect(shouldParseClipboardAsMarkdown(sample, '')).toBe(false);
    }

    // Even inside a real markdown document, intraword snake_case must not lose underscores to italic marks.
    const mixed = '## 字段说明\n\n请检查 user_billing_status 与 https://example.com/a_b_c 的返回值。';
    const blocks = textToArticleBlocks(mixed);
    expect(articleJsonToMarkdown({ type: 'doc', content: blocks })).toBe(mixed);
  });

  test('treats mobile OS HTML-wrapped plain markdown as markdown, while keeping real rich HTML on HTML paste path', () => {
    const rawMd = '### 方案总结\n\n1. **第一点**：使用 `44px` 触控区\n2. **第二点**：压缩顶栏';

    // Pure plain text (ChatGPT copy button)
    expect(shouldParseClipboardAsMarkdown(rawMd, '')).toBe(true);

    // Mobile OS / WebView plain-text wrapper span/div
    const mobileSpanWrapped = `<meta charset="utf-8"><span style="white-space: pre-wrap;">${rawMd}</span>`;
    expect(shouldParseClipboardAsMarkdown(rawMd, mobileSpanWrapped)).toBe(true);

    const mobileDivWrapped = '<div>### 方案总结</div><div><br></div><div>1. **第一点**：使用 `44px` 触控区</div>';
    expect(shouldParseClipboardAsMarkdown(rawMd, mobileDivWrapped)).toBe(true);

    // Selection-copied semantic HTML from ChatGPT web reply
    const richHtml = '<h3>方案总结</h3><ol><li><p><strong>第一点</strong>：使用 <code>44px</code> 触控区</p></li></ol>';
    expect(shouldParseClipboardAsMarkdown(rawMd, richHtml)).toBe(false);

    // Code block copied from a code viewer with `# python comment` must stay code, not become H1
    const pythonCode = '# load user config\nuser_id = 42';
    const preHtml = '<pre><code class="language-python"># load user config\nuser_id = 42</code></pre>';
    expect(shouldParseClipboardAsMarkdown(pythonCode, preHtml)).toBe(false);
  });

  test('normalizes ChatGPT code-block toolbar HTML and WebKit inline-styled spans when DOMParser is present', () => {
    if (typeof DOMParser === 'undefined') {
      // Bun unit runner without DOM globals still verifies non-DOM fallback safely returns input
      const raw = '<pre><code class="language-ts">const x = 1;</code></pre>';
      expect(normalizePastedRichHtml(raw)).toBe(raw);
      return;
    }

    const chatGptHtml = [
      '<div>',
      '<p><span style="font-weight: 600;">重点结论</span>：调用 <span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">saveArticle()</span></p>',
      '<pre><div><div><span>typescript</span><button>Copy code</button></div><div><code class="hljs language-typescript">const ok = true;</code></div></div></pre>',
      '</div>',
    ].join('');

    const normalized = normalizePastedRichHtml(chatGptHtml);
    expect(normalized).not.toContain('Copy code');
    expect(normalized).toContain('data-language="typescript"');
    expect(normalized).toContain('<strong>重点结论</strong>');
    expect(normalized).toContain('<code>saveArticle()</code>');
  });
});

describe('Local new-article tracking & weak-network draft store', () => {
  test('marks newly generated article IDs locally created until cleared after first save', () => {
    const id = createArticleId();
    expect(isLocallyCreatedArticle(id)).toBe(true);
    clearLocallyCreatedArticle(id);
    expect(isLocallyCreatedArticle(id)).toBe(false);
  });

  test('builds isolated scope keys and safely handles missing browser storage in headless unit runs', () => {
    const scopeA = buildArticleDraftScopeKey({ userId: 'u1', workspaceId: 'ws1' });
    const scopeB = buildArticleDraftScopeKey({ userId: 'u1', workspaceId: 'ws2' });
    expect(scopeA).toBe('u1:ws1');
    expect(scopeB).toBe('u1:ws2');

    // Safe no-op when window.localStorage is absent in pure node/bun test environment
    writeLocalArticleDraft({
      articleId: 'art-1',
      scopeKey: scopeA,
      title: 'Draft',
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
      updatedAt: Date.now(),
      dirty: true,
    });
    if (typeof window !== 'undefined' && window.localStorage) {
      expect(readLocalArticleDraft(scopeA, 'art-1')?.title).toBe('Draft');
      clearLocalArticleDraft(scopeA, 'art-1');
      expect(readLocalArticleDraft(scopeA, 'art-1')).toBeNull();
    }
  });
});
