import type { Messages } from '@/i18n';

export const USAGE_LIMIT_EXCEEDED = 'usage_limit_exceeded';

export async function readAiErrorMessage(
  response: Response,
  fallback: string,
  t: Messages,
  onUsageLimitExceeded?: () => void,
) {
  let errorCode = '';

  try {
    const data = (await response.json()) as { error?: unknown };
    errorCode = typeof data.error === 'string' ? data.error : '';
  } catch {
    return fallback;
  }

  if (errorCode === USAGE_LIMIT_EXCEEDED) {
    onUsageLimitExceeded?.();
    return `${t.usageLimitExceeded} ${t.buyCreditsToContinue}`;
  }

  if (errorCode === 'security_threat' || errorCode === 'prompt_rejected') {
    return t.potentialSecurityThreat;
  }

  return errorCode || fallback;
}
