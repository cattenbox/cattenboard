import { queue } from '@trigger.dev/sdk';

/**
 * Concurrency limits across all Durable AI queues.
 * Total max concurrency is 10 + 4 + 4 = 18 (<= 20 Trigger.dev Free tier cap,
 * and caps peak upstream Neon AI Gateway pressure to avoid cascading 429s).
 */
export const AI_QUEUE_CONCURRENCY_LIMITS = {
  'ai-premium': 10,
  'ai-free': 4,
  'ai-image': 4,
} as const;

export const LLM_QUEUE_CONCURRENCY_LIMITS = {
  'llm-premium': 10,
  'llm-free': 4,
} as const;

export const TOTAL_AI_QUEUE_CONCURRENCY =
  AI_QUEUE_CONCURRENCY_LIMITS['ai-premium'] +
  AI_QUEUE_CONCURRENCY_LIMITS['ai-free'] +
  AI_QUEUE_CONCURRENCY_LIMITS['ai-image'];

/** Premium-only high-priority queue: Free bursts can never starve Premium slots. */
export const aiPremiumQueue = queue({
  name: 'ai-premium',
  concurrencyLimit: AI_QUEUE_CONCURRENCY_LIMITS['ai-premium'],
});

/** Free-tier text/diagram queue: bounded total concurrency + per-owner concurrencyKey throttling. */
export const aiFreeQueue = queue({
  name: 'ai-free',
  concurrencyLimit: AI_QUEUE_CONCURRENCY_LIMITS['ai-free'],
});

/** Dedicated image generation queue so 15–30s image calls never block text/diagram tasks. */
export const aiImageQueue = queue({
  name: 'ai-image',
  concurrencyLimit: AI_QUEUE_CONCURRENCY_LIMITS['ai-image'],
});

/**
 * Shared global Neon AI Gateway LLM concurrency gate for Premium subtasks.
 * Intentionally invoked WITHOUT per-user `concurrencyKey` so Trigger.dev enforces
 * a true global cap across all Premium runs even while parent runs are paused.
 */
export const llmPremiumQueue = queue({
  name: 'llm-premium',
  concurrencyLimit: LLM_QUEUE_CONCURRENCY_LIMITS['llm-premium'],
});

/**
 * Shared global Neon AI Gateway LLM concurrency gate for Free subtasks.
 * Intentionally invoked WITHOUT per-user `concurrencyKey` so Free bursts can never
 * bypass `ai-free` when parent runs pause on `triggerAndWait`.
 */
export const llmFreeQueue = queue({
  name: 'llm-free',
  concurrencyLimit: LLM_QUEUE_CONCURRENCY_LIMITS['llm-free'],
});
