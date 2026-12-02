import type { BoardShape, Point } from '@/types';
import { createId } from './canvasGeometry';

export type ExtractedPdfPage = {
  pageNumber: number;
  excerptText: string;
};

export type ExtractedPdfResult = {
  totalPages: number;
  pages: ExtractedPdfPage[];
};

const DEFAULT_MAX_PAGES = 12;
const PDF_CARD_WIDTH = 280;
const PDF_CARD_HEIGHT = 360;
const PDF_GRID_GAP_X = 36;
const PDF_GRID_GAP_Y = 36;

function decodeBytesLatin1(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

function decodePdfStringBytes(bytes: number[]): string {
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return bytes.map((b) => String.fromCharCode(b & 0xff)).join('');
}

function readPdfLiteralString(source: string, startParenIndex: number): { value: string; nextIndex: number } {
  const bytes: number[] = [];
  let depth = 0;
  let i = startParenIndex;

  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 1;
      if (i >= source.length) break;
      const esc = source[i];
      if (esc === 'n') bytes.push(10);
      else if (esc === 'r') bytes.push(13);
      else if (esc === 't') bytes.push(9);
      else if (esc === 'b') bytes.push(8);
      else if (esc === 'f') bytes.push(12);
      else if (esc === '(') bytes.push(40);
      else if (esc === ')') bytes.push(41);
      else if (esc === '\\') bytes.push(92);
      else if (esc === '\r' || esc === '\n') {
        if (esc === '\r' && source[i + 1] === '\n') i += 1;
      } else if (esc >= '0' && esc <= '7') {
        let oct = esc;
        if (source[i + 1] >= '0' && source[i + 1] <= '7') {
          oct += source[++i];
          if (source[i + 1] >= '0' && source[i + 1] <= '7') {
            oct += source[++i];
          }
        }
        bytes.push(parseInt(oct, 8) & 0xff);
      } else {
        bytes.push(esc.charCodeAt(0) & 0xff);
      }
      i += 1;
      continue;
    }

    if (ch === '(') {
      if (depth > 0) bytes.push(40);
      depth += 1;
      i += 1;
      continue;
    }

    if (ch === ')') {
      depth -= 1;
      i += 1;
      if (depth <= 0) break;
      bytes.push(41);
      continue;
    }

    bytes.push(ch.charCodeAt(0) & 0xff);
    i += 1;
  }

  return { value: decodePdfStringBytes(bytes), nextIndex: i };
}

function readPdfHexString(source: string, startAngleIndex: number): { value: string; nextIndex: number } {
  let hex = '';
  let i = startAngleIndex + 1;
  while (i < source.length && source[i] !== '>') {
    const ch = source[i];
    if (/[0-9a-fA-F]/.test(ch)) {
      hex += ch;
    }
    i += 1;
  }
  if (hex.length % 2 === 1) hex += '0';
  const bytes: number[] = [];
  for (let k = 0; k < hex.length; k += 2) {
    bytes.push(parseInt(hex.slice(k, k + 2), 16));
  }
  return {
    value: decodePdfStringBytes(bytes),
    nextIndex: Math.min(source.length, i + 1),
  };
}

function extractTextFromPdfContentStream(content: string): string {
  // Collect BT ... ET blocks; if none exist, scan the whole content stream as fallback
  const btBlocks: string[] = [];
  const btRegex = /\bBT\b([\s\S]*?)\bET\b/g;
  let match: RegExpExecArray | null;
  while ((match = btRegex.exec(content)) !== null) {
    btBlocks.push(match[1]);
  }
  const sections = btBlocks.length > 0 ? btBlocks : [content];
  const chunks: string[] = [];

  for (const section of sections) {
    const pendingStrings: string[] = [];
    let inArray = false;
    let arrayPiece = '';
    let i = 0;

    while (i < section.length) {
      const ch = section[i];

      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }

      if (ch === '%') {
        while (i < section.length && section[i] !== '\n' && section[i] !== '\r') i += 1;
        continue;
      }

      if (ch === '(') {
        const parsed = readPdfLiteralString(section, i);
        if (inArray) arrayPiece += parsed.value;
        else pendingStrings.push(parsed.value);
        i = parsed.nextIndex;
        continue;
      }

      if (ch === '<' && section[i + 1] !== '<') {
        const parsed = readPdfHexString(section, i);
        if (inArray) arrayPiece += parsed.value;
        else pendingStrings.push(parsed.value);
        i = parsed.nextIndex;
        continue;
      }

      if (ch === '[') {
        inArray = true;
        arrayPiece = '';
        i += 1;
        continue;
      }

      if (ch === ']') {
        inArray = false;
        pendingStrings.push(arrayPiece);
        arrayPiece = '';
        i += 1;
        continue;
      }

      // Read numeric or operator token
      let end = i;
      while (end < section.length && !/[\s()<>[\]/%]/.test(section[end])) {
        end += 1;
      }
      if (end === i) {
        i += 1;
        continue;
      }

      const token = section.slice(i, end);
      i = end;

      if (inArray) {
        const num = Number(token);
        if (!Number.isNaN(num) && num < -120 && arrayPiece && !arrayPiece.endsWith(' ')) {
          arrayPiece += ' ';
        }
        continue;
      }

      if (token === 'Tj' || token === 'TJ') {
        const str = pendingStrings.pop();
        if (str) chunks.push(str);
      } else if (token === "'" || token === '"') {
        const str = pendingStrings.pop();
        if (str) chunks.push(`\n${str}`);
      } else if (token === 'T*') {
        chunks.push('\n');
      } else if (token === 'Td' || token === 'TD') {
        chunks.push(' ');
      }
    }

    chunks.push('\n');
  }

  return chunks
    .join('')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 600);
}

const LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

type HuffmanTable = { count: Int32Array; symbols: Int32Array };

function buildHuffmanTable(lengths: readonly number[]): HuffmanTable {
  const count = new Int32Array(16);
  for (const len of lengths) {
    if (len > 0) count[len] += 1;
  }
  const offsets = new Int32Array(16);
  let total = 0;
  for (let len = 1; len <= 15; len += 1) {
    offsets[len] = total;
    total += count[len];
  }
  const symbols = new Int32Array(total);
  for (let sym = 0; sym < lengths.length; sym += 1) {
    const len = lengths[sym];
    if (len > 0) {
      symbols[offsets[len]] = sym;
      offsets[len] += 1;
    }
  }
  return { count, symbols };
}

function inflateRfc1951(data: Uint8Array, startByte = 0, maxOutBytes = 512_000): Uint8Array | null {
  try {
    let bitPos = startByte * 8;
    const totalBits = data.length * 8;
    const out: number[] = [];

    const readBit = (): number => {
      if (bitPos >= totalBits) throw new Error('EOF');
      const bit = (data[bitPos >> 3] >> (bitPos & 7)) & 1;
      bitPos += 1;
      return bit;
    };

    const readBits = (n: number): number => {
      let val = 0;
      for (let i = 0; i < n; i += 1) {
        val |= readBit() << i;
      }
      return val;
    };

    const decodeSymbol = (table: HuffmanTable): number => {
      let code = 0;
      let first = 0;
      let index = 0;
      for (let len = 1; len <= 15; len += 1) {
        code |= readBit();
        const cnt = table.count[len];
        if (code - cnt < first) {
          return table.symbols[index + (code - first)];
        }
        index += cnt;
        first = (first + cnt) << 1;
        code <<= 1;
      }
      throw new Error('Invalid Huffman symbol');
    };

    let bfinal = 0;
    while (!bfinal && out.length < maxOutBytes) {
      bfinal = readBit();
      const btype = readBits(2);

      if (btype === 0) {
        bitPos = (bitPos + 7) & ~7;
        const len = readBits(16);
        readBits(16); // nlen
        const byteStart = bitPos >> 3;
        for (let i = 0; i < len && byteStart + i < data.length && out.length < maxOutBytes; i += 1) {
          out.push(data[byteStart + i]);
        }
        bitPos = (byteStart + len) * 8;
        continue;
      }

      let litLenTable: HuffmanTable;
      let distTable: HuffmanTable;

      if (btype === 1) {
        const litLengths: number[] = [];
        for (let i = 0; i <= 143; i += 1) litLengths.push(8);
        for (let i = 144; i <= 255; i += 1) litLengths.push(9);
        for (let i = 256; i <= 279; i += 1) litLengths.push(7);
        for (let i = 280; i <= 287; i += 1) litLengths.push(8);
        const distLengths = new Array(32).fill(5);
        litLenTable = buildHuffmanTable(litLengths);
        distTable = buildHuffmanTable(distLengths);
      } else if (btype === 2) {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const codeLengths = new Array(19).fill(0);
        for (let i = 0; i < hclen; i += 1) {
          codeLengths[CODE_LEN_ORDER[i]] = readBits(3);
        }
        const codeLenTable = buildHuffmanTable(codeLengths);
        const unpacked: number[] = [];
        while (unpacked.length < hlit + hdist) {
          const sym = decodeSymbol(codeLenTable);
          if (sym < 16) {
            unpacked.push(sym);
          } else if (sym === 16) {
            const prev = unpacked[unpacked.length - 1] ?? 0;
            const repeat = 3 + readBits(2);
            for (let r = 0; r < repeat; r += 1) unpacked.push(prev);
          } else if (sym === 17) {
            const repeat = 3 + readBits(3);
            for (let r = 0; r < repeat; r += 1) unpacked.push(0);
          } else {
            const repeat = 11 + readBits(7);
            for (let r = 0; r < repeat; r += 1) unpacked.push(0);
          }
        }
        litLenTable = buildHuffmanTable(unpacked.slice(0, hlit));
        distTable = buildHuffmanTable(unpacked.slice(hlit, hlit + hdist));
      } else {
        return null;
      }

      while (out.length < maxOutBytes) {
        const sym = decodeSymbol(litLenTable);
        if (sym === 256) break;
        if (sym < 256) {
          out.push(sym);
        } else {
          const lenIdx = sym - 257;
          const length = LEN_BASE[lenIdx] + readBits(LEN_EXTRA[lenIdx]);
          const distSym = decodeSymbol(distTable);
          const distance = DIST_BASE[distSym] + readBits(DIST_EXTRA[distSym]);
          const copyFrom = out.length - distance;
          if (copyFrom < 0) return null;
          for (let c = 0; c < length && out.length < maxOutBytes; c += 1) {
            out.push(out[copyFrom + c]);
          }
        }
      }
    }

    return new Uint8Array(out);
  } catch {
    return null;
  }
}

async function decompressFlateBytes(rawStream: Uint8Array): Promise<string | null> {
  if (typeof DecompressionStream !== 'undefined') {
    for (const format of ['deflate', 'deflate-raw'] as const) {
      try {
        const ds = new DecompressionStream(format);
        const blob = new Blob([rawStream as unknown as BlobPart]);
        const decompressedStream = blob.stream().pipeThrough(ds);
        const ab = await new Response(decompressedStream).arrayBuffer();
        return decodeBytesLatin1(new Uint8Array(ab));
      } catch {
        // Try next format or pure-TS fallback
      }
    }
  }

  // Pure TypeScript RFC 1950 (zlib wrapper) + RFC 1951 (raw deflate) fallback
  if (rawStream.length >= 2) {
    const cmf = rawStream[0];
    const flg = rawStream[1];
    if ((cmf & 0x0f) === 8 && ((cmf << 8) + flg) % 31 === 0) {
      const fdict = (flg >> 5) & 1;
      const inflated = inflateRfc1951(rawStream, fdict ? 6 : 2);
      if (inflated) return decodeBytesLatin1(inflated);
    }
  }
  const rawInflated = inflateRfc1951(rawStream, 0);
  return rawInflated ? decodeBytesLatin1(rawInflated) : null;
}

type ParsedIndirectObject = {
  id: number;
  header: string;
  streamBytes?: Uint8Array;
  isFlate: boolean;
  isNonContentStream: boolean;
};

/**
 * Pure TypeScript zero-dependency PDF inspector: counts `/Type /Page` objects and extracts
 * readable text from uncompressed and `FlateDecode` PDF content streams (`Tj` / `TJ`).
 */
export async function extractPdfPagesFromBytes(
  bytes: Uint8Array,
  fileName: string,
  maxPages = DEFAULT_MAX_PAGES,
): Promise<ExtractedPdfResult> {
  const safeMaxPages = Math.max(1, maxPages);
  if (!bytes.length) {
    return { totalPages: 0, pages: [] };
  }

  const rawText = decodeBytesLatin1(bytes);

  const pageTagMatches = rawText.match(/\/Type\s*\/Page\b(?!s)/g) ?? [];
  const countMatches = Array.from(rawText.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,300}?\/Count\s+(\d+)/g)).map(
    (m) => Number(m[1]) || 0,
  );
  const fallbackCount = countMatches.length > 0 ? Math.max(...countMatches) : 0;

  const objects = new Map<number, ParsedIndirectObject>();
  const pageObjects: ParsedIndirectObject[] = [];

  const objRegex = /(\d+)\s+\d+\s+obj\b([\s\S]*?)endobj/g;
  let objMatch: RegExpExecArray | null;

  while ((objMatch = objRegex.exec(rawText)) !== null) {
    const objId = Number(objMatch[1]);
    const body = objMatch[2];
    const bodyStartInBytes = objMatch.index + objMatch[0].indexOf(body);

    const streamTokenMatch = /\bstream(?:\r\n|\n|\r)/.exec(body);
    const endStreamIndex = streamTokenMatch ? body.indexOf('endstream', streamTokenMatch.index) : -1;

    let streamBytes: Uint8Array | undefined;
    let header = body;

    if (streamTokenMatch && endStreamIndex > streamTokenMatch.index) {
      header = body.slice(0, streamTokenMatch.index);
      const dataStart = bodyStartInBytes + streamTokenMatch.index + streamTokenMatch[0].length;
      let dataEnd = bodyStartInBytes + endStreamIndex;
      if (bytes[dataEnd - 1] === 0x0a) dataEnd -= 1;
      if (bytes[dataEnd - 1] === 0x0d) dataEnd -= 1;
      if (dataEnd >= dataStart) {
        streamBytes = bytes.subarray(dataStart, dataEnd);
      }
    }

    const isFlate = /\/Filter\s*(?:\[\s*)?\/FlateDecode\b/.test(header);
    const isNonContentStream = /\/Subtype\s*\/Image\b|\/Type\s*\/(?:XRef|ObjStm|Metadata)\b|\/Length1\b/.test(header);

    const parsedObj: ParsedIndirectObject = {
      id: objId,
      header,
      streamBytes,
      isFlate,
      isNonContentStream,
    };
    objects.set(objId, parsedObj);

    if (/\/Type\s*\/Page\b(?!s)/.test(header)) {
      pageObjects.push(parsedObj);
    }
  }

  const totalPages = Math.max(pageTagMatches.length, pageObjects.length, fallbackCount, rawText.includes('%PDF') ? 1 : 0);
  if (totalPages === 0) {
    return { totalPages: 0, pages: [] };
  }

  const decodeObjectStreamText = async (obj: ParsedIndirectObject | undefined): Promise<string> => {
    if (!obj?.streamBytes || obj.isNonContentStream) return '';
    let decoded: string | null = null;
    if (obj.isFlate) {
      decoded = await decompressFlateBytes(obj.streamBytes);
    } else {
      decoded = decodeBytesLatin1(obj.streamBytes);
    }
    return decoded ? extractTextFromPdfContentStream(decoded) : '';
  };

  const pagesToExtract = Math.min(totalPages, safeMaxPages);
  const pages: ExtractedPdfPage[] = [];

  if (pageObjects.length > 0) {
    for (let idx = 0; idx < Math.min(pageObjects.length, pagesToExtract); idx += 1) {
      const pageObj = pageObjects[idx];
      const contentIds: number[] = [];

      const arrayRefMatch = pageObj.header.match(/\/Contents\s*\[([\s\S]*?)\]/);
      if (arrayRefMatch) {
        for (const ref of arrayRefMatch[1].matchAll(/(\d+)\s+\d+\s+R\b/g)) {
          contentIds.push(Number(ref[1]));
        }
      } else {
        const singleRefMatch = pageObj.header.match(/\/Contents\s+(\d+)\s+\d+\s+R\b/);
        if (singleRefMatch) {
          contentIds.push(Number(singleRefMatch[1]));
        }
      }

      const streamParts: string[] = [];
      if (contentIds.length > 0) {
        for (const cId of contentIds) {
          const text = await decodeObjectStreamText(objects.get(cId));
          if (text) streamParts.push(text);
        }
      } else if (pageObj.streamBytes) {
        const text = await decodeObjectStreamText(pageObj);
        if (text) streamParts.push(text);
      }

      const excerptText = streamParts.join('\n').trim().slice(0, 600);
      pages.push({
        pageNumber: idx + 1,
        excerptText: excerptText || `${fileName} — Page ${idx + 1}`,
      });
    }
  }

  // Fallback if streams were not linked via indirect /Contents references
  if (pages.length === 0) {
    const candidateStreams = Array.from(objects.values()).filter(
      (obj) => obj.streamBytes && !obj.isNonContentStream,
    );

    if (candidateStreams.length > 0) {
      for (let idx = 0; idx < pagesToExtract; idx += 1) {
        const streamObj = candidateStreams[idx];
        const excerptText = streamObj ? await decodeObjectStreamText(streamObj) : '';
        pages.push({
          pageNumber: idx + 1,
          excerptText: excerptText || `${fileName} — Page ${idx + 1}`,
        });
      }
    } else {
      const inlineExcerpt = extractTextFromPdfContentStream(rawText);
      for (let idx = 0; idx < pagesToExtract; idx += 1) {
        pages.push({
          pageNumber: idx + 1,
          excerptText: idx === 0 && inlineExcerpt ? inlineExcerpt : `${fileName} — Page ${idx + 1}`,
        });
      }
    }
  }

  return { totalPages, pages };
}

/**
 * Builds a clean grid of `pdfPage` `BoardShape` cards centered around `center`.
 */
export function buildPdfPageShapes(
  pages: ReadonlyArray<{ pageNumber: number; excerptText: string }>,
  fileName: string,
  center: Point,
  dataUrl?: string,
  totalPages?: number,
  src?: string,
): Array<Extract<BoardShape, { type: 'pdfPage' }>> {
  if (!pages.length) return [];

  const resolvedTotal = Math.max(
    totalPages ?? pages.length,
    ...pages.map((p) => p.pageNumber),
  );
  const count = pages.length;
  const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
  const rows = Math.ceil(count / cols);
  const actualCols = Math.min(count, cols);

  const totalWidth = actualCols * PDF_CARD_WIDTH + (actualCols - 1) * PDF_GRID_GAP_X;
  const totalHeight = rows * PDF_CARD_HEIGHT + (rows - 1) * PDF_GRID_GAP_Y;
  const startX = center.x - totalWidth / 2;
  const startY = center.y - totalHeight / 2;

  return pages.map((page, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    return {
      id: createId('pdf'),
      type: 'pdfPage',
      x: startX + col * (PDF_CARD_WIDTH + PDF_GRID_GAP_X),
      y: startY + row * (PDF_CARD_HEIGHT + PDF_GRID_GAP_Y),
      width: PDF_CARD_WIDTH,
      height: PDF_CARD_HEIGHT,
      fileName,
      pageNumber: page.pageNumber,
      totalPages: resolvedTotal,
      excerptText: page.excerptText,
      ...(src ? { src } : {}),
      ...(dataUrl ? { dataUrl } : {}),
    };
  });
}

/**
 * Pulls a PDF page card's excerpt out onto an adjacent editable sticky note shape.
 */
export function createStickyFromPdfExcerpt(
  pdfShape: Extract<BoardShape, { type: 'pdfPage' }>,
  excerptText?: string,
): Extract<BoardShape, { type: 'sticky' }> {
  const body = (excerptText ?? pdfShape.excerptText).trim();
  const header = `${pdfShape.fileName} (p. ${pdfShape.pageNumber})`;
  const text = body ? `${body}\n— ${header}` : header;

  return {
    id: createId('sticky'),
    type: 'sticky',
    ...(pdfShape.frameId ? { frameId: pdfShape.frameId } : {}),
    x: pdfShape.x + pdfShape.width + 36,
    y: pdfShape.y,
    width: 240,
    height: 200,
    fill: '#fef08a',
    opacity: 1,
    text,
    textColor: '#1e293b',
    fontFamily: 'Inter, ui-sans-serif, system-ui',
    fontSize: 16,
    textAlign: 'left',
    verticalAlign: 'top',
  };
}
