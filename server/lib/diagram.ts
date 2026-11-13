import { normalizeArticleId } from './validation';

export type GeneratedDiagramNode = {
  id: string;
  title: string;
  description: string;
  kind?: string;
  group?: string;
};

export type GeneratedDiagramEdge = {
  from: string;
  to: string;
  label?: string;
};

export type GeneratedSequenceParticipant = {
  id: string;
  name: string;
  description?: string;
  kind?: string;
};

export type GeneratedSequenceMessage = {
  from: string;
  to: string;
  label: string;
  type?: string;
};

export type GeneratedDiagramContent = {
  name: string;
  type?: 'flowchart' | 'sequence';
  nodes: GeneratedDiagramNode[];
  edges: GeneratedDiagramEdge[];
  participants?: GeneratedSequenceParticipant[];
  messages?: GeneratedSequenceMessage[];
};

export function normalizeGeneratedDiagramContent(value: unknown): GeneratedDiagramContent | undefined {
  if (!value || typeof value !== 'object') return undefined;

  const diagram = value as { name?: unknown; type?: unknown; nodes?: unknown; edges?: unknown; participants?: unknown; messages?: unknown };
  if (typeof diagram.name !== 'string') return undefined;
  const requestedType = typeof diagram.type === 'string' ? diagram.type.toLowerCase().trim() : '';
  const shouldParseSequence = requestedType === 'sequence' || Array.isArray(diagram.participants) || Array.isArray(diagram.messages);

  if (shouldParseSequence) {
    const rawParticipants = (Array.isArray(diagram.participants) ? diagram.participants : [])
      .map((item, index): GeneratedSequenceParticipant | undefined => {
        if (!item || typeof item !== 'object') return undefined;
        const participant = item as { id?: unknown; name?: unknown; title?: unknown; description?: unknown; kind?: unknown };
        const name =
          typeof participant.name === 'string' && participant.name.trim()
            ? participant.name.trim()
            : typeof participant.title === 'string'
              ? participant.title.trim()
              : '';
        if (!name) return undefined;
        const fallbackId = `participant-${index + 1}`;
        return {
          id: normalizeArticleId(typeof participant.id === 'string' && participant.id.trim() ? participant.id : fallbackId),
          name: name.slice(0, 80),
          description: typeof participant.description === 'string' ? participant.description.trim().slice(0, 120) : undefined,
          kind: typeof participant.kind === 'string' ? participant.kind.trim().slice(0, 40) : undefined,
        };
      })
      .filter((item): item is GeneratedSequenceParticipant => Boolean(item))
      .slice(0, 8);

    const seenParticipantIds = new Set<string>();
    const participants = rawParticipants.map((participant, index) => {
      let id = participant.id;
      if (seenParticipantIds.has(id)) id = `${id}-${index + 1}`;
      seenParticipantIds.add(id);
      return { ...participant, id };
    });

    const participantIds = new Set(participants.map((participant) => participant.id));
    const messages = (Array.isArray(diagram.messages) ? diagram.messages : [])
      .map((item): GeneratedSequenceMessage | undefined => {
        if (!item || typeof item !== 'object') return undefined;
        const message = item as { from?: unknown; to?: unknown; label?: unknown; title?: unknown; type?: unknown };
        const from = typeof message.from === 'string' ? normalizeArticleId(message.from) : '';
        const to = typeof message.to === 'string' ? normalizeArticleId(message.to) : '';
        const label =
          typeof message.label === 'string' && message.label.trim()
            ? message.label.trim()
            : typeof message.title === 'string'
              ? message.title.trim()
              : '';
        if (!participantIds.has(from) || !participantIds.has(to) || !label) return undefined;
        return {
          from,
          to,
          label: label.slice(0, 90),
          type: typeof message.type === 'string' ? message.type.trim().slice(0, 30) : undefined,
        };
      })
      .filter((item): item is GeneratedSequenceMessage => Boolean(item))
      .slice(0, 24);

    if (participants.length >= 2 && messages.length) {
      return {
        name: diagram.name.trim().slice(0, 120) || 'Generated sequence diagram',
        type: 'sequence',
        nodes: [],
        edges: [],
        participants,
        messages,
      };
    }

    if (requestedType === 'sequence') return undefined;
  }

  if (!Array.isArray(diagram.nodes)) return undefined;

  const rawNodes = diagram.nodes
    .map((item, index): GeneratedDiagramNode | undefined => {
      if (!item || typeof item !== 'object') return undefined;
      const node = item as { id?: unknown; title?: unknown; description?: unknown; kind?: unknown; group?: unknown };
      const title = typeof node.title === 'string' ? node.title.trim() : '';
      if (!title) return undefined;
      const fallbackId = `node-${index + 1}`;
      return {
        id: normalizeArticleId(typeof node.id === 'string' && node.id.trim() ? node.id : fallbackId),
        title: title.slice(0, 80),
        description: typeof node.description === 'string' ? node.description.trim().slice(0, 160) : '',
        kind: typeof node.kind === 'string' ? node.kind.trim().slice(0, 40) : undefined,
        group: typeof node.group === 'string' ? node.group.trim().slice(0, 60) : undefined,
      };
    })
    .filter((item): item is GeneratedDiagramNode => Boolean(item))
    .slice(0, 12);

  const seenNodeIds = new Set<string>();
  const nodes = rawNodes.map((node, index) => {
    let id = node.id;
    if (seenNodeIds.has(id)) id = `${id}-${index + 1}`;
    seenNodeIds.add(id);
    return { ...node, id };
  });

  if (!nodes.length) return undefined;

  const nodeIds = new Set(nodes.map((node) => node.id));
  const edges = (Array.isArray(diagram.edges) ? diagram.edges : [])
    .map((item): GeneratedDiagramEdge | undefined => {
      if (!item || typeof item !== 'object') return undefined;
      const edge = item as { from?: unknown; to?: unknown; label?: unknown };
      const from = typeof edge.from === 'string' ? normalizeArticleId(edge.from) : '';
      const to = typeof edge.to === 'string' ? normalizeArticleId(edge.to) : '';
      if (!nodeIds.has(from) || !nodeIds.has(to) || from === to) return undefined;
      return {
        from,
        to,
        label: typeof edge.label === 'string' ? edge.label.trim().slice(0, 60) : undefined,
      };
    })
    .filter((item): item is GeneratedDiagramEdge => Boolean(item))
    .slice(0, 18);

  return {
    name: diagram.name.trim().slice(0, 120) || 'Generated diagram',
    type: 'flowchart',
    nodes,
    edges,
  };
}
