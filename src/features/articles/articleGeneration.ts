// Each update replaces the previous preview. Cancel a pending read when its editor closes.
export async function readGeneratedArticle(
  response: Response,
  signal: AbortSignal,
  render: (text: string) => void,
) {
  signal.throwIfAborted();
  let text = '';
  if (response.headers.get('content-type')?.includes('application/json')) {
    const data = (await response.json()) as { text?: unknown };
    signal.throwIfAborted();
    if (typeof data.text === 'string') text = data.text;
    if (text.trim()) render(text);
  } else {
    if (!response.body) throw new Error('Missing generated stream');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const cancel = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      while (true) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        const chunk = decoder.decode(value, { stream: !done });
        if (chunk) {
          text += chunk;
          if (text.trim()) render(text);
        }
        if (done) break;
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      reader.releaseLock();
    }
  }
  if (!text.trim()) throw new Error('Missing generated text');
}
