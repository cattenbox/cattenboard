import { readGatewayStreamingDelta } from './lib/neonAiGateway';

export { readGatewayStreamingDelta };

export function createAiGatewayTextStream(upstreamBody: ReadableStream<Uint8Array>) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const upstreamReader = upstreamBody.getReader();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = '';

      const flushEvent = (event: string) => {
        const lines = event
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.replace(/^data:\s*/, ''));

        for (const line of lines) {
          if (!line || line === '[DONE]') continue;

          try {
            const delta = readGatewayStreamingDelta(JSON.parse(line));
            if (delta) controller.enqueue(encoder.encode(delta));
          } catch (error) {
            console.error(error);
          }
        }
      };

      try {
        while (true) {
          const { done, value } = await upstreamReader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const events = buffer.split(/\r?\n\r?\n/);
          buffer = events.pop() ?? '';
          events.forEach(flushEvent);
        }

        const remaining = buffer + decoder.decode();
        if (remaining.trim()) flushEvent(remaining);
        controller.close();
      } catch (error) {
        console.error(error);
        controller.error(error);
      } finally {
        upstreamReader.releaseLock();
      }
    },
    cancel() {
      void upstreamReader.cancel();
    },
  });
}
