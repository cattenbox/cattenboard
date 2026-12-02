export class BoardFileUploadError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'BoardFileUploadError';
  }
}

export type UploadedBoardFile = {
  fileId: string;
  url: string;
  mimeType: string;
  byteSize: number;
};

export type UploadBoardFileRequest = {
  endpoint: string;
  dataUrl: string;
  workspaceId: string;
  /** Stable authenticated user or organisation owner, never the personal 'default' sentinel. */
  ownerId: string;
  getToken: () => Promise<string | null>;
  /** Optional board scope for cross-org / shared board uploads. */
  boardId?: string;
  boardOwnerId?: string;
  shareToken?: string;
};

/** The server may return an API-relative URL in database mode. */
export function resolveBoardFileUrl(url: string, endpoint: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${endpoint.replace(/\/$/, '')}${url.startsWith('/') ? url : `/${url}`}`;
}

async function contentKey(src: string): Promise<string> {
  // Exact strings are used if Web Crypto is unavailable (non-secure LAN dev URLs).
  if (!globalThis.crypto?.subtle) return src;
  const bytes = new TextEncoder().encode(src);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * One session-wide client: repeated images and concurrent migration runs share
 * the request. Cache keys include authenticated owner and workspace scope so accounts
 * never share file ownership; failed requests are evicted so a later open can retry.
 */
export function createBoardFileClient(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  const inFlight = new Map<string, Promise<UploadedBoardFile>>();

  async function send(request: UploadBoardFileRequest): Promise<UploadedBoardFile> {
    const endpoint = request.endpoint.replace(/\/$/, '');
    const token = await request.getToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    if (request.shareToken) {
      headers['X-Share-Token'] = request.shareToken;
    }
    const response = await fetchImpl(`${endpoint}/board-files`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        dataUrl: request.dataUrl,
        workspaceId: request.workspaceId,
        ...(request.boardId ? { boardId: request.boardId } : {}),
        ...(request.boardOwnerId ? { boardOwnerId: request.boardOwnerId } : {}),
        ...(request.shareToken ? { shareToken: request.shareToken } : {}),
      }),
    });
    if (!response.ok) throw new BoardFileUploadError('Failed to upload board image', response.status);

    const data = (await response.json()) as Partial<UploadedBoardFile>;
    if (typeof data.fileId !== 'string' || typeof data.url !== 'string' || typeof data.mimeType !== 'string' || typeof data.byteSize !== 'number') {
      throw new BoardFileUploadError('Invalid board file response');
    }
    return { fileId: data.fileId, url: resolveBoardFileUrl(data.url, endpoint), mimeType: data.mimeType, byteSize: data.byteSize };
  }

  async function upload(request: UploadBoardFileRequest): Promise<UploadedBoardFile> {
    const hash = await contentKey(request.dataUrl);
    const key = `${request.endpoint.replace(/\/$/, '')}\n${request.workspaceId}\n${request.ownerId}\n${request.boardId ?? ''}\n${request.boardOwnerId ?? ''}\n${hash}`;
    const cached = inFlight.get(key);
    if (cached) return cached;

    const result = send(request).catch((error: unknown) => {
      inFlight.delete(key);
      throw error;
    });
    inFlight.set(key, result);
    return result;
  }

  return { upload };
}

export const boardFileClient = createBoardFileClient();
