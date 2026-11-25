import { deflateSync } from 'node:zlib';
import { describe, expect, test } from 'bun:test';
import {
  buildPdfPageShapes,
  createStickyFromPdfExcerpt,
  extractPdfPagesFromBytes,
} from '../src/features/board/pdfExtractor';

function concatParts(parts: Array<string | Uint8Array>): Uint8Array {
  const encoder = new TextEncoder();
  const chunks = parts.map((part) => (typeof part === 'string' ? encoder.encode(part) : part));
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

describe('pdfExtractor', () => {
  test('extracts page count, literal strings, TJ kerning arrays, hex strings, and FlateDecode streams', async () => {
    const page1Stream = `BT
/F1 18 Tf
72 720 Td
(Hello \\(PDF\\) World!) Tj
0 -24 Td
[(Visual ) -220 (Whiteboard) 10 ( ) -180 <4e6f746573>] TJ
ET`;

    const page2Compressed = new Uint8Array(
      deflateSync(Buffer.from('BT /F1 14 Tf 72 700 Td (Compressed Flate Page Two) Tj ET', 'latin1')),
    );

    const syntheticPdf = concatParts([
      '%PDF-1.4\n',
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n',
      `4 0 obj\n<< /Length ${page1Stream.length} >>\nstream\n${page1Stream}\nendstream\nendobj\n`,
      '5 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>\nendobj\n',
      `6 0 obj\n<< /Filter /FlateDecode /Length ${page2Compressed.length} >>\nstream\n`,
      page2Compressed,
      '\nendstream\nendobj\n%%EOF',
    ]);

    const result = await extractPdfPagesFromBytes(syntheticPdf, 'study.pdf');
    expect(result.totalPages).toBe(2);
    expect(result.pages).toHaveLength(2);
    expect(result.pages[0].pageNumber).toBe(1);
    expect(result.pages[0].excerptText).toContain('Hello (PDF) World!');
    expect(result.pages[0].excerptText).toContain('Visual Whiteboard Notes');
    expect(result.pages[1].pageNumber).toBe(2);
    expect(result.pages[1].excerptText).toContain('Compressed Flate Page Two');
  });

  test('respects maxPages while preserving full totalPages count and builds pdfPage & sticky shapes', async () => {
    const threePagePdf = concatParts([
      '%PDF-1.4\n',
      '1 0 obj << /Type /Page /Contents 2 0 R >> endobj\n',
      '2 0 obj << /Length 31 >>\nstream\nBT (First page insight) Tj ET\nendstream\nendobj\n',
      '3 0 obj << /Type /Page >> endobj\n',
      '4 0 obj << /Type /Page >> endobj\n%%EOF',
    ]);

    const extracted = await extractPdfPagesFromBytes(threePagePdf, 'report.pdf', 2);
    expect(extracted.totalPages).toBe(3);
    expect(extracted.pages).toHaveLength(2);

    const cards = buildPdfPageShapes(
      extracted.pages,
      'report.pdf',
      { x: 100, y: 200 },
      'data:application/pdf;base64,JVBERi0=',
      extracted.totalPages,
    );
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({
      type: 'pdfPage',
      fileName: 'report.pdf',
      pageNumber: 1,
      totalPages: 3,
      dataUrl: 'data:application/pdf;base64,JVBERi0=',
    });

    const sticky = createStickyFromPdfExcerpt(cards[0], cards[0].excerptText);
    expect(sticky.type).toBe('sticky');
    expect(sticky.x).toBeGreaterThan(cards[0].x + cards[0].width);
    expect(sticky.text).toContain('First page insight');
    expect(sticky.text).toContain('report.pdf (p. 1)');
  });
});
