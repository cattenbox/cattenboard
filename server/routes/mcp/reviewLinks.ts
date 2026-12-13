import { HAS_CONTROL_CHAR_PATTERN } from './draftShapes';

const DEFAULT_PUBLIC_APP_URL = 'http://localhost:5173';

function parseHttpBaseUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || HAS_CONTROL_CHAR_PATTERN.test(trimmed) || /\s/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveMcpPublicBaseUrl(): string {
  const fromEnv = parseHttpBaseUrl(process.env.PUBLIC_APP_URL);
  if (fromEnv) return fromEnv;

  const corsRaw = process.env.CORS_ORIGIN || process.env.CORS_ORIGINS;
  if (corsRaw) {
    for (const entry of corsRaw.split(',')) {
      const parsed = parseHttpBaseUrl(entry);
      if (parsed) return parsed;
    }
  }

  return DEFAULT_PUBLIC_APP_URL;
}

export function buildMcpDraftReviewUrl(params: {
  boardId: string;
  draftId: string;
  boardOwnerId: string;
  actorUserId?: string;
}): string {
  const baseUrl = resolveMcpPublicBaseUrl();
  const trimmedOwner = params.boardOwnerId.trim();
  const ownerQuery = trimmedOwner
    ? `&owner=${encodeURIComponent(trimmedOwner)}`
    : '';
  return `${baseUrl}/boards/${encodeURIComponent(params.boardId)}?draft=${encodeURIComponent(params.draftId)}${ownerQuery}`;
}
