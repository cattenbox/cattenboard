// A single wire contract for browser edits, server projections and MCP drafts.
export const STUDIO_REFERENCES = ['topicRoot', 'topicParent', 'sourceId'] as const;
export const STUDIO_INDICES = ['topicIndex', 'pageRank', 'pageSlot'] as const;
export const STUDIO_KEYS = [...STUDIO_REFERENCES, ...STUDIO_INDICES] as const;

type IndexKey = (typeof STUDIO_INDICES)[number];
export type StudioMetadata = Partial<Record<(typeof STUDIO_REFERENCES)[number], string> & Record<IndexKey, number>>;

export function validStudioIndex(key: IndexKey, value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && (key !== 'pageSlot' || value <= 3);
}

export function readStudioMetadata(map: { get(key: string): unknown }): StudioMetadata {
  const fields: StudioMetadata = {};
  for (const key of STUDIO_REFERENCES) {
    const value = map.get(key);
    if (typeof value === 'string' && value) fields[key] = value;
  }
  for (const key of STUDIO_INDICES) {
    const value = map.get(key);
    if (validStudioIndex(key, value)) fields[key] = value;
  }
  return fields;
}
