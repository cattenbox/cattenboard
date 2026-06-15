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
