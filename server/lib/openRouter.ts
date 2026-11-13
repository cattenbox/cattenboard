

export function getOpenRouterModalities() {
  const configured = process.env.OPENROUTER_IMAGE_MODALITIES?.split(',')
    .map((modality) => modality.trim())
    .filter(Boolean);

  return configured?.length ? configured : ['image'];
}

export function readMessageContent(content: unknown) {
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

export function extractJsonObject(text: string) {
  const cleaned = text.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  return start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
}
