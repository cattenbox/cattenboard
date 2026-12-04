import { defineConfig } from '@trigger.dev/sdk';

export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF || 'proj_soxkusdbwzervhwmumtb',
  runtime: 'bun',
  dirs: ['./trigger'],
  maxDuration: 300,
  retries: {
    enabledInDev: true,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1500,
      maxTimeoutInMs: 30_000,
      factor: 2,
      randomize: true,
    },
  },
});
