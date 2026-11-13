export type AssetKind = 'image' | 'video';

export type AssetType = {
  kind: AssetKind;
  /** Canonical MIME type; this is what is stored and served as Content-Type. */
  mimeType: string;
  /** File extension for the storage key, without the dot. */
  extension: string;
};

// The only types an asset may be stored and served as. Anything a browser
// would execute when opened directly (HTML, SVG, XML) must stay off this list:
// uploads are served from a public URL with the stored Content-Type.
const ASSET_TYPES: Record<string, AssetType> = {
  'image/png': { kind: 'image', mimeType: 'image/png', extension: 'png' },
  'image/jpeg': { kind: 'image', mimeType: 'image/jpeg', extension: 'jpg' },
  'image/gif': { kind: 'image', mimeType: 'image/gif', extension: 'gif' },
  'image/webp': { kind: 'image', mimeType: 'image/webp', extension: 'webp' },
  'video/mp4': { kind: 'video', mimeType: 'video/mp4', extension: 'mp4' },
  'video/webm': { kind: 'video', mimeType: 'video/webm', extension: 'webm' },
  'video/ogg': { kind: 'video', mimeType: 'video/ogg', extension: 'ogv' },
  'video/quicktime': { kind: 'video', mimeType: 'video/quicktime', extension: 'mov' },
};

const MIME_ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg',
};

function lookup(mimeType: string): AssetType | undefined {
  const normalized = mimeType.trim().toLowerCase();
  const canonical = MIME_ALIASES[normalized] ?? normalized;
  return Object.hasOwn(ASSET_TYPES, canonical) ? ASSET_TYPES[canonical] : undefined;
}

const DATA_URL_HEADER = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,/i;

/**
 * Decides what an uploaded data URL may be stored as, or undefined to reject it.
 *
 * The type is read from the data URL itself and must be on the allowlist. When
 * the client also declares a kind or MIME type, they have to agree with it, so
 * a request cannot label one thing and upload another.
 */
export function resolveAssetType(
  dataUrl: string,
  declared: { kind?: AssetKind; mimeType?: string } = {},
): AssetType | undefined {
  const header = DATA_URL_HEADER.exec(dataUrl);
  if (!header) return undefined;

  const type = lookup(header[1]);
  if (!type) return undefined;
  if (declared.kind !== undefined && declared.kind !== type.kind) return undefined;
  if (declared.mimeType !== undefined && lookup(declared.mimeType) !== type) return undefined;

  return type;
}
