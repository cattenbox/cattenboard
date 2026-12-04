import { describe, expect, test } from 'bun:test';
import type { BoardShape } from '../src/types';
import {
  PreviewTargetNotFoundError,
  getBundledPreviewFontFiles,
  renderBoardPreview,
  renderBoardToSvg,
} from '../server/lib/boardPreviewRender';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function parsePngIhdr(png: Uint8Array): { width: number; height: number } {
  expect(png.length).toBeGreaterThan(24);
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    expect(png[i]).toBe(PNG_SIGNATURE[i]);
  }
  const chunkType = String.fromCharCode(png[12], png[13], png[14], png[15]);
  expect(chunkType).toBe('IHDR');
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function buildAllShapesFixture(): BoardShape[] {
  return [
    {
      id: 'rect-1',
      type: 'rectangle',
      x: 80,
      y: 120,
      width: 220,
      height: 110,
      fill: '#dbeafe',
      stroke: '#2563eb',
      strokeWidth: 2,
      opacity: 1,
      text: 'API Gateway\n网关层',
      textColor: '#1e3a8a',
      fontSize: 18,
      textAlign: 'center',
      verticalAlign: 'middle',
      frameId: 'frame-1',
    },
    // Frame intentionally placed AFTER its child to verify frame-behind-children ordering
    {
      id: 'frame-1',
      type: 'frame',
      x: 40,
      y: 40,
      width: 720,
      height: 440,
      title: 'Architecture Draft · 架构评审草稿',
      fill: '#eff6ff',
      stroke: '#93c5fd',
      opacity: 0.95,
      order: 1,
    },
    {
      id: 'rect-sharp',
      type: 'rectangle',
      x: 360,
      y: 120,
      width: 200,
      height: 100,
      fill: '#f1f5f9',
      stroke: '#475569',
      strokeWidth: 2,
      opacity: 0.9,
      strokeStyle: 'dashed',
      sharpCorners: true,
      rotation: 8,
      text: 'Worker Pool',
      textColor: '#0f172a',
      fontSize: 16,
      frameId: 'frame-1',
    },
    {
      id: 'ellipse-1',
      type: 'ellipse',
      x: 80,
      y: 290,
      width: 190,
      height: 110,
      fill: '#dcfce7',
      stroke: '#16a34a',
      strokeWidth: 2,
      opacity: 1,
      strokeStyle: 'dotted',
      text: 'Postgres DB',
      textColor: '#14532d',
      fontSize: 16,
      frameId: 'frame-1',
    },
    {
      id: 'diamond-1',
      type: 'diamond',
      x: 340,
      y: 280,
      width: 170,
      height: 130,
      fill: '#fef3c7',
      stroke: '#d97706',
      strokeWidth: 2,
      opacity: 1,
      text: 'Cache Hit?',
      textColor: '#78350f',
      fontSize: 15,
      frameId: 'frame-1',
    },
    {
      id: 'sticky-1',
      type: 'sticky',
      x: 540,
      y: 270,
      width: 190,
      height: 150,
      fill: '#fef08a',
      text: 'Review notes:\n- Zero Chromium\n- 天然免疫 SSRF',
      textColor: '#1e293b',
      fontSize: 14,
      frameId: 'frame-1',
    },
    {
      id: 'text-1',
      type: 'text',
      x: 80,
      y: 520,
      text: 'Standalone heading · 独立文本标注',
      fill: '#0f172a',
      fontSize: 22,
    },
    {
      id: 'pen-1',
      type: 'pen',
      points: [80, 580, 140, 560, 200, 600, 270, 575],
      stroke: '#e11d48',
      strokeWidth: 4,
      opacity: 0.9,
    },
    {
      id: 'conn-elbow',
      type: 'connector',
      points: [300, 175, 360, 175],
      stroke: '#2563eb',
      strokeWidth: 2.5,
      routing: 'elbow',
      lineStyle: 'solid',
      arrowHead: 'end',
      startBindingId: 'rect-1',
      endBindingId: 'rect-sharp',
      label: 'gRPC 请求',
    },
    {
      id: 'conn-curve',
      type: 'connector',
      points: [270, 345, 340, 345],
      stroke: '#059669',
      strokeWidth: 2,
      routing: 'curve',
      lineStyle: 'dashed',
      arrowHead: 'both',
      startBindingId: 'ellipse-1',
      endBindingId: 'diamond-1',
      label: 'Sync',
    },
    {
      id: 'conn-straight',
      type: 'connector',
      points: [510, 345, 540, 345],
      stroke: '#64748b',
      strokeWidth: 2,
      routing: 'straight',
      lineStyle: 'dotted',
      arrowHead: 'none',
    },
    {
      id: 'image-1',
      type: 'image',
      x: 800,
      y: 40,
      width: 260,
      height: 160,
      src: '/board-files/owner-1/diagram-shot.png',
      name: 'diagram-shot.png',
      opacity: 1,
    },
    {
      id: 'video-1',
      type: 'video',
      x: 800,
      y: 230,
      width: 260,
      height: 160,
      src: '/board-files/owner-1/demo-walkthrough.mp4',
      name: 'demo-walkthrough.mp4',
      opacity: 1,
    },
    {
      id: 'article-1',
      type: 'article',
      x: 800,
      y: 420,
      width: 280,
      height: 160,
      articleId: 'art-1',
      title: 'RFC: Headless SVG Renderer',
      excerpt: 'Deterministic server-side PNG previews without Chromium.',
    },
    {
      id: 'bookmark-1',
      type: 'bookmark',
      x: 1120,
      y: 40,
      width: 280,
      height: 140,
      url: 'https://docs.cattenbox.com/whiteboard/mcp',
      title: 'Cattenbox MCP Guide',
      description: 'Connect external agents safely via Drafts and previews.',
      siteName: 'docs.cattenbox.com',
    },
    {
      id: 'boardref-1',
      type: 'boardRef',
      x: 1120,
      y: 210,
      width: 260,
      height: 130,
      targetBoardId: 'board-sub-1',
      title: 'Sub-System Topology',
      excerpt: 'Detailed database sharding view',
      shapeCount: 24,
    },
    {
      id: 'pdf-1',
      type: 'pdfPage',
      x: 1120,
      y: 370,
      width: 260,
      height: 190,
      fileName: 'architecture-spec.pdf',
      pageNumber: 3,
      totalPages: 12,
      excerptText: 'Section 5.2.2 specifies zero-Chromium SVG + Resvg rasterization.',
    },
  ];
}

describe('boardPreviewRender (SVG + @resvg/resvg-js)', () => {
  test('bundles an existing open-source Latin+CJK font asset', () => {
    const fonts = getBundledPreviewFontFiles();
    expect(fonts.length).toBeGreaterThanOrEqual(1);
    expect(fonts[0]).toMatch(/\.(otf|ttf)$/i);
  });

  test('produces valid PNG with matching IHDR dimensions, valid base64, and non-blank content', async () => {
    const shapes = buildAllShapesFixture();
    const result = await renderBoardPreview(shapes);

    expect(result.mimeType).toBe('image/png');
    expect(result.shapeCount).toBe(shapes.length);
    expect(result.croppedBy).toBe('full');

    const ihdr = parsePngIhdr(result.pngBuffer);
    expect(ihdr.width).toBe(result.width);
    expect(ihdr.height).toBe(result.height);
    expect(result.width).toBeLessThanOrEqual(1280);
    expect(result.height).toBeLessThanOrEqual(800);
    expect(result.width).toBeGreaterThanOrEqual(320);
    expect(result.height).toBeGreaterThanOrEqual(200);

    // pngBase64 round-trips identically to pngBuffer
    const decoded = new Uint8Array(Buffer.from(result.pngBase64, 'base64'));
    expect(bytesEqual(decoded, result.pngBuffer)).toBe(true);

    // Non-blank variance: must differ significantly from an empty board PNG
    const empty = await renderBoardPreview([]);
    expect(bytesEqual(result.pngBuffer, empty.pngBuffer)).toBe(false);
    expect(result.pngBuffer.length).toBeGreaterThan(2000);
  });

  test('clamps maxWidth/maxHeight strictly to <= 1280 x 800 even if caller passes larger values', async () => {
    const shapes = buildAllShapesFixture();
    const result = await renderBoardPreview(shapes, {
      maxWidth: 4096,
      maxHeight: 2160,
    });
    const ihdr = parsePngIhdr(result.pngBuffer);
    expect(ihdr.width).toBeLessThanOrEqual(1280);
    expect(ihdr.height).toBeLessThanOrEqual(800);
  });

  test('renders real CJK and English glyphs using the bundled font (loadSystemFonts: false)', async () => {
    const baseRect = (text: string): BoardShape[] => [
      {
        id: 'glyph-rect',
        type: 'rectangle',
        x: 0,
        y: 0,
        width: 480,
        height: 160,
        fill: '#ffffff',
        stroke: '#0f172a',
        strokeWidth: 2,
        opacity: 1,
        text,
        textColor: '#0f172a',
        fontSize: 28,
        textAlign: 'center',
        verticalAlign: 'middle',
      },
    ];

    const emptyTextPng = await renderBoardPreview(baseRect(''));
    const cjkPng = await renderBoardPreview(baseRect('多模态排版预览测试 · 架构评审草稿'));
    const englishPng = await renderBoardPreview(baseRect('Multimodal Layout Preview · Architecture Draft'));

    expect(parsePngIhdr(cjkPng.pngBuffer).width).toBe(cjkPng.width);
    expect(parsePngIhdr(englishPng.pngBuffer).width).toBe(englishPng.width);

    // Both CJK and English must produce distinct ink pixels compared to an identical empty shape
    expect(bytesEqual(cjkPng.pngBuffer, emptyTextPng.pngBuffer)).toBe(false);
    expect(bytesEqual(englishPng.pngBuffer, emptyTextPng.pngBuffer)).toBe(false);
    expect(bytesEqual(cjkPng.pngBuffer, englishPng.pngBuffer)).toBe(false);
  });

  test('renders all BoardShape variants in both light and dark themes and orders frames behind children', async () => {
    const shapes = buildAllShapesFixture();

    const light = await renderBoardPreview(shapes, { theme: 'light' });
    const dark = await renderBoardPreview(shapes, { theme: 'dark' });

    expect(parsePngIhdr(light.pngBuffer).width).toBe(light.width);
    expect(parsePngIhdr(dark.pngBuffer).width).toBe(dark.width);
    expect(light.svg).toContain('fill="#F8FAFC"');
    expect(dark.svg).toContain('fill="#0F172A"');
    expect(bytesEqual(light.pngBuffer, dark.pngBuffer)).toBe(false);

    // Frame was supplied AFTER rect-1, yet must be emitted BEFORE rect-1 in SVG paint order
    const frameIndex = light.svg.indexOf('Architecture Draft');
    const childIndex = light.svg.indexOf('API Gateway');
    expect(frameIndex).toBeGreaterThan(-1);
    expect(childIndex).toBeGreaterThan(-1);
    expect(frameIndex).toBeLessThan(childIndex);

    // All vector placeholder card badges are present
    for (const badge of ['IMAGE', 'VIDEO', 'ARTICLE', 'BOOKMARK', 'BOARD', 'PDF']) {
      expect(light.svg).toContain(`>${badge}<`);
    }
  });

  test('supports frameId crop, throws PreviewTargetNotFoundError on unknown frameId, supports bbox crop and empty boards', async () => {
    const shapes = buildAllShapesFixture();

    const frameCrop = await renderBoardPreview(shapes, { frameId: 'frame-1', padding: 24 });
    expect(frameCrop.croppedBy).toBe('frame');
    expect(parsePngIhdr(frameCrop.pngBuffer).width).toBe(frameCrop.width);

    await expect(renderBoardPreview(shapes, { frameId: 'non-existent-frame' })).rejects.toBeInstanceOf(
      PreviewTargetNotFoundError,
    );

    const bboxCrop = await renderBoardPreview(shapes, {
      bbox: { x: 780, y: 20, width: 640, height: 560 },
      padding: 16,
    });
    expect(bboxCrop.croppedBy).toBe('bbox');
    expect(parsePngIhdr(bboxCrop.pngBuffer).width).toBe(bboxCrop.width);
    expect(bytesEqual(frameCrop.pngBuffer, bboxCrop.pngBuffer)).toBe(false);

    const emptyBoard = await renderBoardPreview([], { theme: 'light' });
    expect(emptyBoard.croppedBy).toBe('empty');
    expect(emptyBoard.shapeCount).toBe(0);
    expect(emptyBoard.width).toBe(800);
    expect(emptyBoard.height).toBe(500);
    expect(parsePngIhdr(emptyBoard.pngBuffer)).toEqual({ width: 800, height: 500 });
    expect(emptyBoard.svg).toContain('Empty Board');
    expect(emptyBoard.svg).toContain('空白画板');
  });

  test('AC-18 Security: zero network I/O, zero SSRF URLs, zero <image>/<script>/xlink:href tags in SVG', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      throw new Error('SSRF violation: fetch must never be called by boardPreviewRender');
    }) as unknown as typeof fetch;

    try {
      const hostileShapes: BoardShape[] = [
        {
          id: 'ssrf-img-imds',
          type: 'image',
          x: 0,
          y: 0,
          width: 260,
          height: 160,
          src: 'http://169.254.169.254/latest/meta-data/iam',
          name: '<script>alert(1)</script><image xlink:href="http://evil.local/x.png"/>',
          opacity: 1,
        },
        {
          id: 'ssrf-img-file',
          type: 'image',
          x: 280,
          y: 0,
          width: 260,
          height: 160,
          src: 'file:///etc/passwd',
          name: '',
          opacity: 1,
        },
        {
          id: 'ssrf-video-internal',
          type: 'video',
          x: 0,
          y: 190,
          width: 260,
          height: 160,
          src: 'http://127.0.0.1:8787/internal',
          posterUrl: 'http://169.254.169.254/latest/meta-data/iam',
          name: 'internal-probe.mp4',
          opacity: 1,
        },
        {
          id: 'ssrf-bookmark',
          type: 'bookmark',
          x: 280,
          y: 190,
          width: 280,
          height: 140,
          url: 'http://127.0.0.1:8787/internal',
          title: '<script>alert(1)</script>',
          description: 'file:///etc/passwd',
          imageUrl: 'http://169.254.169.254/latest/meta-data/iam',
          faviconUrl: 'http://evil.local/favicon.ico',
        },
        {
          id: 'xss-rect',
          type: 'rectangle',
          x: 0,
          y: 380,
          width: 340,
          height: 120,
          // Attempt SVG attribute/CSS injection via color fields
          fill: 'url(http://evil.local/bg.svg)',
          stroke: '#000000" onload="alert(1)',
          strokeWidth: 2,
          opacity: 1,
          text: '<script>alert(1)</script><image xlink:href="http://evil.local/x.png"/>\u0000\u0007',
          textColor: 'javascript:alert(1)',
          fontSize: 16,
        },
        {
          id: 'ssrf-pdf',
          type: 'pdfPage',
          x: 360,
          y: 380,
          width: 260,
          height: 180,
          fileName: 'file:///etc/passwd',
          pageNumber: 1,
          totalPages: 1,
          excerptText: 'Safe text \u0001\u0002 only',
          dataUrl: 'data:image/svg+xml,<svg onload=alert(1)/>',
          src: 'http://169.254.169.254/latest/meta-data/',
        },
      ];

      const result = await renderBoardPreview(hostileShapes);
      expect(fetchCalls).toBe(0);
      expect(parsePngIhdr(result.pngBuffer).width).toBe(result.width);

      // Verify zero dangerous SVG elements or external reference attributes
      expect(result.svg).not.toMatch(/<image\b/i);
      expect(result.svg).not.toMatch(/<script\b/i);
      expect(result.svg).not.toMatch(/<foreignObject\b/i);
      expect(result.svg).not.toMatch(/<iframe\b/i);
      expect(result.svg).not.toMatch(/\bxlink:href\s*=\s*["']/i);
      expect(result.svg).not.toMatch(/\bhref\s*=\s*["']/i);
      expect(result.svg).not.toMatch(/@import/i);
      expect(result.svg).not.toMatch(/\burl\s*\(/i);
      expect(result.svg).not.toMatch(/\bonload\s*=/i);
      expect(result.svg).not.toContain('169.254.169.254');
      expect(result.svg).not.toContain('favicon.ico');
      expect(result.svg).not.toContain('data:image/svg+xml');
      // Control characters stripped
      expect(result.svg).not.toContain('\u0000');
      expect(result.svg).not.toContain('\u0007');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('renders a 100-shape board in under 500ms', async () => {
    const shapes: BoardShape[] = [];
    for (let i = 0; i < 100; i += 1) {
      const col = i % 10;
      const row = Math.floor(i / 10);
      if (i % 5 === 4 && i > 0) {
        shapes.push({
          id: `conn-${i}`,
          type: 'connector',
          points: [col * 240 - 40, row * 150 + 50, col * 240, row * 150 + 50],
          stroke: '#64748b',
          strokeWidth: 2,
          routing: 'straight',
          arrowHead: 'end',
          startBindingId: `node-${i - 1}`,
          endBindingId: `node-${i}`,
        });
      }
      shapes.push({
        id: `node-${i}`,
        type: i % 3 === 0 ? 'rectangle' : i % 3 === 1 ? 'sticky' : 'ellipse',
        x: col * 240,
        y: row * 150,
        width: 190,
        height: 100,
        fill: i % 3 === 1 ? '#fef08a' : '#e0f2fe',
        stroke: '#0284c7',
        strokeWidth: 2,
        opacity: 1,
        text: `Node #${i + 1}\n节点 ${i + 1}`,
        textColor: '#0f172a',
        fontSize: 15,
      } as BoardShape);
    }

    // Use exactly 100 shapes
    const hundredShapes = shapes.slice(0, 100);
    const svgCheck = renderBoardToSvg(hundredShapes);
    expect(svgCheck.shapeCount).toBe(100);

    const start = performance.now();
    const result = await renderBoardPreview(hundredShapes);
    const elapsedMs = performance.now() - start;

    expect(parsePngIhdr(result.pngBuffer).width).toBe(result.width);
    expect(result.shapeCount).toBe(100);
    expect(elapsedMs).toBeLessThan(500);
  });

  test('defensively renders corrupted legacy shapes with non-string text/title/label and negative-size rotated frames without throwing TypeError', async () => {
    const corruptedShapes = [
      {
        id: 'neg-rot-frame',
        type: 'frame',
        x: 300,
        y: 240,
        width: -260,
        height: -180,
        rotation: 30,
        title: 42 as unknown as string,
        fill: '#eff6ff',
        stroke: '#93c5fd',
      },
      {
        id: 'bad-rect',
        type: 'rectangle',
        x: 20,
        y: 20,
        width: 200,
        height: 100,
        fill: '#ffffff',
        stroke: '#334155',
        strokeWidth: 2,
        opacity: 1,
        text: { bad: 1 } as unknown as string,
      },
      {
        id: 'bad-sticky',
        type: 'sticky',
        x: 260,
        y: 20,
        width: 180,
        height: 140,
        fill: '#fef08a',
        text: ['not', 'a', 'string'] as unknown as string,
      },
      {
        id: 'bad-text',
        type: 'text',
        x: 20,
        y: 160,
        text: 999 as unknown as string,
        fill: '#0f172a',
        fontSize: 18,
      },
      {
        id: 'bad-conn',
        type: 'connector',
        points: [120, 120, 260, 120],
        stroke: '#475569',
        strokeWidth: 2,
        label: ['bad-label'] as unknown as string,
      },
      {
        id: 'bad-article',
        type: 'article',
        x: 20,
        y: 220,
        width: 260,
        height: 150,
        articleId: 'art-legacy',
        title: 123 as unknown as string,
        excerpt: { nested: true } as unknown as string,
      },
      {
        id: 'bad-bookmark',
        type: 'bookmark',
        x: 300,
        y: 220,
        width: 260,
        height: 130,
        url: 777 as unknown as string,
        title: false as unknown as string,
        description: null as unknown as string,
        siteName: ['evil'] as unknown as string,
      },
      {
        id: 'bad-image',
        type: 'image',
        x: 20,
        y: 400,
        width: 240,
        height: 150,
        src: 123 as unknown as string,
        name: { x: 1 } as unknown as string,
        opacity: 1,
      },
      {
        id: 'bad-video',
        type: 'video',
        x: 280,
        y: 400,
        width: 240,
        height: 150,
        src: ['x'] as unknown as string,
        name: 456 as unknown as string,
        opacity: 1,
      },
      {
        id: 'bad-boardref',
        type: 'boardRef',
        x: 540,
        y: 220,
        width: 250,
        height: 130,
        targetBoardId: 'b-2',
        title: 789 as unknown as string,
        excerpt: ['arr'] as unknown as string,
      },
      {
        id: 'bad-pdf',
        type: 'pdfPage',
        x: 540,
        y: 400,
        width: 260,
        height: 180,
        fileName: 101 as unknown as string,
        pageNumber: 1,
        totalPages: 2,
        excerptText: { bad: true } as unknown as string,
      },
    ] as unknown as BoardShape[];

    const result = await renderBoardPreview(corruptedShapes);
    expect(parsePngIhdr(result.pngBuffer).width).toBe(result.width);
    expect(result.shapeCount).toBe(corruptedShapes.length);
    // Negative-width rotated frame MUST pivot around exact (shape.x=300, shape.y=240)
    // and apply local negative rect offset (-260, -180) inside the rotated group!
    expect(result.svg).toContain('transform="translate(300, 240) rotate(30)"');
    expect(result.svg).toContain('<rect x="-260" y="-180" width="260" height="180"');
  });
});
