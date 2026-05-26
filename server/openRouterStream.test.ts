import { describe, expect, test } from 'bun:test';
import { createOpenRouterTextStream } from './openRouterStream';

async function readText(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }

  return text + decoder.decode();
}

describe('openrouter streaming text proxy', () => {
  test('extracts text deltas from SSE events', async () => {
    const encoder = new TextEncoder();
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            [
              'data: {"choices":[{"delta":{"content":"你是"}}]}',
              '',
              'data: {"choices":[{"delta":{"content":"一个助手"}}]}',
              '',
              'data: [DONE]',
              '',
            ].join('\n'),
          ),
        );
        controller.close();
      },
    });

    await expect(readText(createOpenRouterTextStream(upstream))).resolves.toBe('你是一个助手');
  });
});
