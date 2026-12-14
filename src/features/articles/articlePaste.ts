import { looksLikeMarkdown } from './articleContent';

const SEMANTIC_RICH_HTML_SELECTOR = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'blockquote',
  'hr',
  'img',
  'pre',
  'code',
  'strong',
  'b',
  'em',
  'i',
  'u',
  's',
  'strike',
  'del',
  'mark',
  'a[href]',
  'details',
  'aside[data-callout]',
  'section[data-board-embed]',
].join(',');

const SEMANTIC_RICH_TAG_REGEX =
  /<\s*(?:h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|hr|img|pre|code|strong|b|em|i|u|s|strike|del|mark|a\s+[^>]*href|details)\b/i;

const MONOSPACE_FONT_REGEX = /\b(?:ui-monospace|sfmono-regular|sf\s*mono|menlo|monaco|consolas| liberation\s+mono|courier(?:\s+new)?|monospace)\b/i;

function isBoldFontWeight(weight: string): boolean {
  const normalized = weight.replace(/!important/gi, '').trim().toLowerCase();
  if (!normalized) return false;
  if (normalized === 'bold' || normalized === 'bolder') return true;
  const numeric = Number.parseInt(normalized, 10);
  return Number.isFinite(numeric) && numeric >= 600;
}

function readInlineStyleProperty(styleAttr: string, prop: string): string {
  const escaped = prop.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = styleAttr.match(new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;]+)`, 'i'));
  return match ? match[1].trim() : '';
}

function elementCarriesRichInlineStyle(el: Element): boolean {
  const styleAttr = el.getAttribute('style') ?? '';
  if (!styleAttr) return false;

  const weight = readInlineStyleProperty(styleAttr, 'font-weight');
  if (isBoldFontWeight(weight)) return true;

  const fontStyle = readInlineStyleProperty(styleAttr, 'font-style').toLowerCase();
  if (fontStyle.includes('italic') || fontStyle.includes('oblique')) return true;

  const decoration = `${readInlineStyleProperty(styleAttr, 'text-decoration')} ${readInlineStyleProperty(
    styleAttr,
    'text-decoration-line',
  )}`.toLowerCase();
  if (decoration.includes('line-through') || decoration.includes('underline')) return true;

  const fontFamily = readInlineStyleProperty(styleAttr, 'font-family');
  if (MONOSPACE_FONT_REGEX.test(fontFamily)) return true;

  return false;
}

function htmlContainsSemanticRichFormatting(html: string): boolean {
  const trimmed = html.trim();
  if (!trimmed) return false;

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(trimmed, 'text/html');
    if (doc.body.querySelector(SEMANTIC_RICH_HTML_SELECTOR)) {
      return true;
    }
    const styled = Array.from(doc.body.querySelectorAll('[style]'));
    // If multiple distinct child spans carry rich typography styles (or a non-root child does),
    // treat it as styled rich-text HTML rather than an OS plain-text wrapper span.
    const topElementChildren = Array.from(doc.body.children).filter(
      (child) => child.tagName !== 'META' && child.tagName !== 'STYLE',
    );
    const singleWrapper =
      topElementChildren.length === 1 && topElementChildren[0].children.length === 0
        ? topElementChildren[0]
        : null;

    for (const el of styled) {
      if (el === singleWrapper) continue;
      if (elementCarriesRichInlineStyle(el)) return true;
    }
    return false;
  }

  return SEMANTIC_RICH_TAG_REGEX.test(trimmed);
}

/**
 * Decides whether a paste event should be converted via the Markdown parser.
 *
 * - Pure `text/plain` (such as ChatGPT's "Copy" button) parses as Markdown ONLY
 *   when `looksLikeMarkdown(plainText)` detects structural or strong inline markers,
 *   avoiding false conversions on normal prose.
 * - On iOS / Android / mobile WebViews, plain Markdown text is often accompanied
 *   by a trivial `text/html` wrapper (`<span>`, `<div>`, `<p><br>`). When `text/html`
 *   lacks genuine rich-text tags/styles and `text/plain` is Markdown, we parse the
 *   Markdown instead of letting ProseMirror flatten it into raw `#` / `**` text.
 * - Selection-copied rich text from ChatGPT or web pages carries semantic HTML tags
 *   (`<h3>`, `<h4>`, `<ul>`, `<ol>`, `<strong>`, `<pre>`, `<code>`, styled `<span>`s)
 *   and therefore stays on the normalized HTML paste path.
 */
export function shouldParseClipboardAsMarkdown(plainText: string, htmlText: string): boolean {
  if (!plainText || !looksLikeMarkdown(plainText)) return false;
  if (!htmlText || !htmlText.trim()) return true;
  return !htmlContainsSemanticRichFormatting(htmlText);
}

const KNOWN_CODE_LANG_TOKEN = /^[a-zA-Z0-9_+#.-]{1,24}$/;
const CODE_TOOLBAR_BUTTON_TEXT = /^(?:copy(?:\s+code)?|copied!?|复制(?:代码)?|已复制)$/i;

function extractLanguageFromClassName(className: string): string {
  const match = className.match(/(?:^|\s)(?:language|lang)-([a-zA-Z0-9_+#.-]+)/i);
  return match ? match[1].toLowerCase() : '';
}

/**
 * Normalizes selection-copied rich HTML (especially from ChatGPT / AI chats and
 * mobile Safari WebKit computed-style serialization) before ProseMirror parses it:
 * 1. Strips ChatGPT code-block toolbar chrome ("typescript" header + "Copy code" button)
 *    from `<pre>` and hoists the language onto `<pre data-language="...">`.
 * 2. Promotes WebKit inline-styled bold/italic/monospace `<span>`s to semantic tags
 *    (`<strong>`, `<em>`, `<code>`) so mobile selection paste preserves formatting.
 */
export function normalizePastedRichHtml(html: string): string {
  if (!html || !html.trim() || typeof DOMParser === 'undefined') return html;

  const doc = new DOMParser().parseFromString(html, 'text/html');
  let mutated = false;

  // 1. Clean up ChatGPT / AI chat <pre> code blocks with header toolbars & Copy buttons.
  for (const pre of Array.from(doc.body.querySelectorAll('pre'))) {
    const codeElements = Array.from(pre.querySelectorAll('code'));
    let detectedLang =
      pre.getAttribute('data-language')?.trim().toLowerCase() ||
      extractLanguageFromClassName(pre.className || '');

    for (const codeEl of codeElements) {
      if (!detectedLang) {
        detectedLang = extractLanguageFromClassName(codeEl.className || '');
      }
    }

    // Remove interactive toolbar buttons (e.g., "Copy code" / "复制代码") inside <pre>.
    for (const btn of Array.from(pre.querySelectorAll('button, [role="button"]'))) {
      btn.remove();
      mutated = true;
    }

    if (codeElements.length === 1) {
      const primaryCode = codeElements[0];
      // Look for any non-ancestor sibling/header text before <code> (such as ChatGPT's language label).
      for (const child of Array.from(pre.querySelectorAll('div, span, header'))) {
        if (child.contains(primaryCode) || primaryCode.contains(child)) continue;
        const label = (child.textContent ?? '').trim();
        if (!label || CODE_TOOLBAR_BUTTON_TEXT.test(label)) {
          child.remove();
          mutated = true;
        } else if (KNOWN_CODE_LANG_TOKEN.test(label) && !primaryCode.textContent?.includes(label)) {
          if (!detectedLang) detectedLang = label.toLowerCase();
          child.remove();
          mutated = true;
        } else if (!detectedLang && KNOWN_CODE_LANG_TOKEN.test(label)) {
          detectedLang = label.toLowerCase();
          child.remove();
          mutated = true;
        }
      }

      // Flatten <pre> directly around a clean <code> node so extra wrapper <div>s don't add stray newlines.
      const rawCodeText = primaryCode.textContent ?? '';
      const cleanCode = doc.createElement('code');
      if (detectedLang) {
        cleanCode.className = `language-${detectedLang}`;
        pre.setAttribute('data-language', detectedLang);
      }
      cleanCode.textContent = rawCodeText;
      pre.replaceChildren(cleanCode);
      mutated = true;
    } else if (detectedLang) {
      pre.setAttribute('data-language', detectedLang);
      mutated = true;
    }
  }

  // 2. Promote mobile WebKit inline-styled <span>s (monospace -> <code>, bold -> <strong>, italic -> <em>).
  for (const span of Array.from(doc.body.querySelectorAll('span[style]'))) {
    if (span.closest('pre, code')) continue;
    const styleAttr = span.getAttribute('style') ?? '';
    const fontFamily = readInlineStyleProperty(styleAttr, 'font-family');

    if (MONOSPACE_FONT_REGEX.test(fontFamily) && !(span.textContent ?? '').includes('\n')) {
      const code = doc.createElement('code');
      code.textContent = span.textContent ?? '';
      span.replaceWith(code);
      mutated = true;
      continue;
    }

    const weight = readInlineStyleProperty(styleAttr, 'font-weight');
    const fontStyle = readInlineStyleProperty(styleAttr, 'font-style').toLowerCase();
    const wantBold = isBoldFontWeight(weight) && !span.closest('h1, h2, h3, h4, h5, h6, th, strong, b');
    const wantItalic = (fontStyle.includes('italic') || fontStyle.includes('oblique')) && !span.closest('em, i');

    if (wantBold || wantItalic) {
      let replacement: Element = span;
      if (wantItalic) {
        const em = doc.createElement('em');
        while (span.firstChild) em.appendChild(span.firstChild);
        span.appendChild(em);
        replacement = span;
      }
      if (wantBold) {
        const strong = doc.createElement('strong');
        while (replacement.firstChild) strong.appendChild(replacement.firstChild);
        replacement.appendChild(strong);
      }
      mutated = true;
    }
  }

  return mutated ? doc.body.innerHTML : html;
}
