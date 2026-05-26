function readMessageContent(content: unknown) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';

  return content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const item = part as { text?: unknown; content?: unknown };
      return typeof item.text === 'string' ? item.text : typeof item.content === 'string' ? item.content : '';
    })
    .join('\n')
    .trim();
}

export function readStreamingDelta(payload: unknown) {
  if (!payload || typeof payload !== 'object') return '';

  const choice = (payload as { choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown } }> }).choices?.[0];
  return readMessageContent(choice?.delta?.content ?? choice?.message?.content);
}

export function createOpenRouterTextStream(upstreamBody: ReadableStream<Uint8Array>) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const upstreamReader = upstreamBody.getReader();

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = '';

      const flushEvent = (event: string) => {
        const lines = event
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.replace(/^data:\s*/, ''));

        for (const line of lines) {
          if (!line || line === '[DONE]') continue;

          try {
            const delta = readStreamingDelta(JSON.parse(line));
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
          const events = buffer.split('\n\n');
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
