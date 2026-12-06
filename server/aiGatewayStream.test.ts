import { describe, expect, test } from 'bun:test';
import { createAiGatewayTextStream } from './aiGatewayStream';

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

describe('Neon AI Gateway streaming text proxy', () => {
  test('extracts plain string text deltas from SSE events', async () => {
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

    await expect(readText(createAiGatewayTextStream(upstream))).resolves.toBe('你是一个助手');
  });

  test('extracts only text blocks from array-block deltas and drops reasoning blocks', async () => {
    const encoder = new TextEncoder();
    const upstream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            [
              'data: {"choices":[{"delta":{"content":[{"type":"reasoning","summary":[{"type":"summary_text","text":"internal thoughts"}]}]}}]}',
              '',
              'data: {"choices":[{"delta":{"content":[{"type":"text","text":"Hello ","thoughtSignature":"sig-1"}]}}]}',
              '',
              'data: {"choices":[{"delta":{"content":[{"type":"reasoning","text":"should not leak"},{"type":"text","text":"world!"}]}}]}',
              '',
              'data: [DONE]',
              '',
            ].join('\n'),
          ),
        );
        controller.close();
      },
    });

    await expect(readText(createAiGatewayTextStream(upstream))).resolves.toBe('Hello world!');
  });
});
