import { createCreem } from 'creem_io';

let creemInstance: ReturnType<typeof createCreem> | null = null;

export function getCreem() {
  if (!process.env.CREEM_API_KEY) return null;
  if (!creemInstance) {
    creemInstance = createCreem({
      apiKey: process.env.CREEM_API_KEY,
      testMode: process.env.CREEM_TEST_MODE !== 'false',
      webhookSecret: process.env.CREEM_WEBHOOK_SECRET,
    });
  }
  return creemInstance;
}

export function isCreemEnabled(): boolean {
  return Boolean(process.env.CREEM_API_KEY);
}

export function getCreemProducts() {
  return {
    premium: process.env.CREEM_PRODUCT_PREMIUM || '',
    credits: process.env.CREEM_PRODUCT_CREDITS || '',
  };
}

export function getCreemApiBase(): string {
  return process.env.CREEM_TEST_MODE !== 'false'
    ? 'https://test-api.creem.io'
    : 'https://api.creem.io';
}

/**
 * Check a prompt against Creem's Moderation API.
 * Returns 'allow' if moderation is not configured or the prompt passes.
 * Returns 'deny' if the prompt is flagged or denied.
 * Fails closed: returns 'deny' on network errors.
 */
export async function moderatePrompt(prompt: string): Promise<'allow' | 'deny'> {
  if (!process.env.CREEM_API_KEY) return 'allow';

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const response = await fetch(`${getCreemApiBase()}/v1/moderation/prompt`, {
      method: 'POST',
      headers: {
        'x-api-key': process.env.CREEM_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt }),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) return 'deny';

    const result = (await response.json()) as { decision?: string };
    return result.decision === 'allow' ? 'allow' : 'deny';
  } catch {
    // Fail closed — never fall back to generation
    return 'deny';
  }
}
