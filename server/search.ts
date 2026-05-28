export type SearchKind = 'board' | 'article' | 'image' | 'agent';

export type SearchCandidate = {
  kind: SearchKind;
  id: string;
  title: string;
  description?: string;
  fields?: string[];
  updatedAt?: string | Date;
  url?: string;
  meta?: Record<string, unknown>;
};

export type SearchResult = {
  kind: SearchKind;
  id: string;
  title: string;
  description: string;
  updatedAt?: string;
  url?: string;
  meta?: Record<string, unknown>;
};

export function normalizeSearchQuery(query: string) {
  return query.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 120);
}

function stringifyUpdatedAt(updatedAt: string | Date | undefined) {
  if (!updatedAt) return undefined;
  return updatedAt instanceof Date ? updatedAt.toISOString() : updatedAt;
}

function scoreCandidate(candidate: SearchCandidate, terms: string[]) {
  const title = normalizeSearchQuery(candidate.title);
  const description = normalizeSearchQuery(candidate.description ?? '');
  let score = 0;

  for (const term of terms) {
    if (title === term) score += 80;
    else if (title.startsWith(term)) score += 50;
    else if (title.includes(term)) score += 30;

    if (description.includes(term)) score += 12;
  }

  return score;
}

export function filterSearchCandidates(candidates: SearchCandidate[], query: string, limit = 12): SearchResult[] {
  const normalizedQuery = normalizeSearchQuery(query);
  if (!normalizedQuery) return [];

  const terms = normalizedQuery.split(' ').filter(Boolean);
  return candidates
    .map((candidate) => {
      const searchableText = normalizeSearchQuery([
        candidate.title,
        candidate.description,
        ...(candidate.fields ?? []),
      ].filter(Boolean).join(' '));

      if (!terms.every((term) => searchableText.includes(term))) return undefined;

      return {
        candidate,
        score: scoreCandidate(candidate, terms),
      };
    })
    .filter((entry): entry is { candidate: SearchCandidate; score: number } => Boolean(entry))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (stringifyUpdatedAt(b.candidate.updatedAt) ?? '').localeCompare(stringifyUpdatedAt(a.candidate.updatedAt) ?? '');
    })
    .slice(0, limit)
    .map(({ candidate }) => ({
      kind: candidate.kind,
      id: candidate.id,
      title: candidate.title,
      description: candidate.description ?? '',
      updatedAt: stringifyUpdatedAt(candidate.updatedAt),
      url: candidate.url,
      meta: candidate.meta,
    }));
}
