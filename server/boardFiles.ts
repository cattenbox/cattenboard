import { createHash, randomBytes } from 'node:crypto';
import { resolveAssetType } from './assetTypes';

/** Same ceiling as the client's `MAX_FILE_SIZE`: one compressed file fits the 16 MB request limit. */
export const BOARD_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const BOARD_FILE_IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

const FILE_ID_PATTERN = /^[a-f0-9]{32}$/;
const OWNER_ID_PATTERN = /^[A-Za-z0-9_-]{1,80}$/;
const IMAGE_DATA_URL_PATTERN = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i;
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;

export type DecodedBoardFile = {
  bytes: Uint8Array;
  mimeType: string;
  extension: string;
  sha256: string;
};

/** 32 hex chars of CSPRNG output; not enumerable by guessing. */
export function createBoardFileId(): string {
  return randomBytes(16).toString('hex');
}

export function isBoardFileId(value: string): boolean {
  return FILE_ID_PATTERN.test(value);
}

/** Owner ids come from Clerk user/org ids, so only url-safe characters are accepted. */
export function isBoardFileOwnerId(value: string): boolean {
  return OWNER_ID_PATTERN.test(value);
}

export function boardFileStorageKey(ownerId: string, fileId: string, extension: string): string {
  return `${ownerId}/board-files/${fileId}.${extension}`;
}

export function boardFilePath(ownerId: string, fileId: string): string {
  return `/board-files/${encodeURIComponent(ownerId)}/${encodeURIComponent(fileId)}`;
}

/**
 * Magic bytes must match the declared type: a file labelled image/png that is
 * really HTML would otherwise be served publicly as an attempted XSS vector.
 */
export function sniffImageMime(bytes: Uint8Array): string | undefined {
  const startsWith = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith([0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return undefined;
}

export type DecodeBoardFileResult =
  | { ok: true; file: DecodedBoardFile }
  | { ok: false; error: 'unsupported_asset_type' | 'invalid_file_data' | 'file_too_large' };

/**
 * Validates and decodes a client data URL. The declared MIME type only labels
 * the upload; what gets stored and served is decided by the decoded bytes.
 */
export function decodeBoardFileDataUrl(dataUrl: unknown, maxBytes = BOARD_FILE_MAX_BYTES): DecodeBoardFileResult {
  if (typeof dataUrl !== 'string') return { ok: false, error: 'unsupported_asset_type' };
  const header = IMAGE_DATA_URL_PATTERN.exec(dataUrl);
  if (!header) return { ok: false, error: 'unsupported_asset_type' };
  const type = resolveAssetType(dataUrl, { kind: 'image' });
  if (!type) return { ok: false, error: 'unsupported_asset_type' };

  const base64 = dataUrl.slice(header[0].length);
  if (!BASE64_PATTERN.test(base64) || base64.length % 4 !== 0) return { ok: false, error: 'invalid_file_data' };
  // Reject on the base64 length alone so a 13 MB body never has to be decoded.
  if (Math.floor(base64.length / 4) * 3 > maxBytes) return { ok: false, error: 'file_too_large' };

  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0) return { ok: false, error: 'invalid_file_data' };
  if (bytes.length > maxBytes) return { ok: false, error: 'file_too_large' };
  if (sniffImageMime(bytes) !== type.mimeType) return { ok: false, error: 'invalid_file_data' };

  return {
    ok: true,
    file: {
      bytes,
      mimeType: type.mimeType,
      extension: type.extension,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    },
  };
}

export type StoredBoardFile = {
  fileId: string;
  mimeType: string;
  byteSize: number;
  storageKey: string | null;
};

export type BoardFileUploadResponse = {
  fileId: string;
  url: string;
  mimeType: string;
  byteSize: number;
};

/** `publicUrlFor` is `publicUrl` from server/storage.ts. */
export function serializeBoardFile(record: StoredBoardFile, ownerId: string, publicUrlFor: (key: string) => string): BoardFileUploadResponse {
  return {
    fileId: record.fileId,
    url: record.storageKey ? publicUrlFor(record.storageKey) : boardFilePath(ownerId, record.fileId),
    mimeType: record.mimeType,
    byteSize: record.byteSize,
  };
}
