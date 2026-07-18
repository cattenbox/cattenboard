import { verifyToken } from '@clerk/backend';

/**
 * Raised when Clerk itself could not be reached or answered too slowly.
 *
 * A degraded Railway instance once made every JWKS fetch hang for ~11 minutes;
 * because the auth path swallowed the failure as "invalid token", the outage
 * looked like a wall of 401s. Keeping the two cases distinct means an outage
 * reads as an outage.
 */
export class AuthUpstreamError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AuthUpstreamError';
  }
}

// Clerk reasons that mean "we could not load/resolve the signing keys",
// as opposed to "this token is not valid".
const UPSTREAM_REASONS = new Set([
  'jwk-remote-failed-to-load',
  'jwk-remote-invalid',
  'jwk-remote-missing',
  'jwk-failed-to-resolve',
]);

const DEFAULT_TIMEOUT_MS = Number(process.env.CLERK_VERIFY_TIMEOUT_MS ?? 5_000);

type VerifyFn = (token: string) => Promise<unknown>;

function isUpstreamFailure(error: unknown) {
  if (error instanceof AuthUpstreamError) return true;

  const reason = (error as { reason?: unknown })?.reason;
  if (typeof reason === 'string' && UPSTREAM_REASONS.has(reason)) return true;

  // Bun/undici surface connection problems as `TypeError: fetch failed`.
  return error instanceof TypeError && /fetch failed/i.test(error.message);
}

export async function verifyClerkToken(
  token: string,
  options: { verify?: VerifyFn; timeoutMs?: number } = {},
): Promise<Record<string, unknown>> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const verify =
    options.verify ??
    ((value: string) =>
      verifyToken(value, {
        secretKey: process.env.CLERK_SECRET_KEY,
        // When set, Clerk verifies the signature locally and never hits the
        // network — the auth path stops depending on outbound connectivity.
        ...(process.env.CLERK_JWT_KEY ? { jwtKey: process.env.CLERK_JWT_KEY } : {}),
      }));

  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const payload = await Promise.race([
      verify(token),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new AuthUpstreamError(`Clerk token verification timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);

    return payload as Record<string, unknown>;
  } catch (error) {
    if (isUpstreamFailure(error)) {
      if (error instanceof AuthUpstreamError) throw error;
      throw new AuthUpstreamError('Clerk token verification could not reach Clerk', { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
