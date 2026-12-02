import { randomUUID } from 'node:crypto';
import type { CollabControlEvent } from '../../shared/collaboration';
import { logger } from '../logger';

export type RoomBusDocType = 'board' | 'article';

export type RoomBusYjsMessage = {
  roomKey: string;
  docType: RoomBusDocType;
  docId: string;
  update: Uint8Array;
  originInstanceId: string;
  originPeerId?: string;
};

export type RoomBusAwarenessMessage = {
  roomKey: string;
  update: Uint8Array;
  originInstanceId: string;
  originPeerId?: string;
};

export type RoomBusControlMessage = {
  roomKey: string;
  event: CollabControlEvent;
  targetUserId?: string;
  targetPeerId?: string;
  excludePeerId?: string;
  originInstanceId: string;
};

export type RoomBusYjsHandler = (message: RoomBusYjsMessage) => void;
export type RoomBusAwarenessHandler = (message: RoomBusAwarenessMessage) => void;
export type RoomBusControlHandler = (message: RoomBusControlMessage) => void;

/**
 * Pub/Sub abstraction for distributing room binary frames (Yjs updates, Awareness)
 * and JSON control events.
 *
 * Phase 1 ships with the zero-dependency `InMemoryRoomBus` for single-container
 * Railway / Dokploy deployments. Scaling horizontally to multiple replicas only
 * requires plugging in a Redis Pub/Sub implementation of this interface.
 */
export interface RoomBus {
  readonly instanceId: string;

  publishYjsUpdate(
    message: Omit<RoomBusYjsMessage, 'originInstanceId'> & { originInstanceId?: string },
  ): Promise<void>;

  subscribeYjsUpdates(roomKey: string, handler: RoomBusYjsHandler): () => void;

  publishAwarenessUpdate(
    message: Omit<RoomBusAwarenessMessage, 'originInstanceId'> & { originInstanceId?: string },
  ): Promise<void>;

  subscribeAwarenessUpdates(roomKey: string, handler: RoomBusAwarenessHandler): () => void;

  publishControlEvent(
    message: Omit<RoomBusControlMessage, 'originInstanceId'> & { originInstanceId?: string },
  ): Promise<void>;

  subscribeControlEvents(roomKey: string, handler: RoomBusControlHandler): () => void;

  close?(): Promise<void>;
}

export function buildRoomKey(boardOwnerId: string, boardId: string): string {
  return `${boardOwnerId}:${boardId}`;
}

/**
 * Zero-dependency in-process `RoomBus` implementation suitable for single-instance
 * Bun containers (Railway / Dokploy) and deterministic integration tests.
 */
export class InMemoryRoomBus implements RoomBus {
  readonly instanceId: string;

  private readonly yjsSubscribers = new Map<string, Set<RoomBusYjsHandler>>();
  private readonly awarenessSubscribers = new Map<string, Set<RoomBusAwarenessHandler>>();
  private readonly controlSubscribers = new Map<string, Set<RoomBusControlHandler>>();

  constructor(options: { instanceId?: string } = {}) {
    this.instanceId = options.instanceId ?? `inst_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }

  async publishYjsUpdate(
    message: Omit<RoomBusYjsMessage, 'originInstanceId'> & { originInstanceId?: string },
  ): Promise<void> {
    const handlers = this.yjsSubscribers.get(message.roomKey);
    if (!handlers || handlers.size === 0) return;

    const payload: RoomBusYjsMessage = {
      ...message,
      originInstanceId: message.originInstanceId ?? this.instanceId,
    };

    for (const handler of Array.from(handlers)) {
      try {
        handler(payload);
      } catch (err) {
        logger.error({ err, roomKey: message.roomKey }, 'InMemoryRoomBus Yjs handler error');
      }
    }
  }

  subscribeYjsUpdates(roomKey: string, handler: RoomBusYjsHandler): () => void {
    let set = this.yjsSubscribers.get(roomKey);
    if (!set) {
      set = new Set();
      this.yjsSubscribers.set(roomKey, set);
    }
    set.add(handler);
    return () => {
      const current = this.yjsSubscribers.get(roomKey);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.yjsSubscribers.delete(roomKey);
      }
    };
  }

  async publishAwarenessUpdate(
    message: Omit<RoomBusAwarenessMessage, 'originInstanceId'> & { originInstanceId?: string },
  ): Promise<void> {
    const handlers = this.awarenessSubscribers.get(message.roomKey);
    if (!handlers || handlers.size === 0) return;

    const payload: RoomBusAwarenessMessage = {
      ...message,
      originInstanceId: message.originInstanceId ?? this.instanceId,
    };

    for (const handler of Array.from(handlers)) {
      try {
        handler(payload);
      } catch (err) {
        logger.error({ err, roomKey: message.roomKey }, 'InMemoryRoomBus awareness handler error');
      }
    }
  }

  subscribeAwarenessUpdates(roomKey: string, handler: RoomBusAwarenessHandler): () => void {
    let set = this.awarenessSubscribers.get(roomKey);
    if (!set) {
      set = new Set();
      this.awarenessSubscribers.set(roomKey, set);
    }
    set.add(handler);
    return () => {
      const current = this.awarenessSubscribers.get(roomKey);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.awarenessSubscribers.delete(roomKey);
      }
    };
  }

  async publishControlEvent(
    message: Omit<RoomBusControlMessage, 'originInstanceId'> & { originInstanceId?: string },
  ): Promise<void> {
    const handlers = this.controlSubscribers.get(message.roomKey);
    if (!handlers || handlers.size === 0) return;

    const payload: RoomBusControlMessage = {
      ...message,
      originInstanceId: message.originInstanceId ?? this.instanceId,
    };

    for (const handler of Array.from(handlers)) {
      try {
        handler(payload);
      } catch (err) {
        logger.error({ err, roomKey: message.roomKey }, 'InMemoryRoomBus control handler error');
      }
    }
  }

  subscribeControlEvents(roomKey: string, handler: RoomBusControlHandler): () => void {
    let set = this.controlSubscribers.get(roomKey);
    if (!set) {
      set = new Set();
      this.controlSubscribers.set(roomKey, set);
    }
    set.add(handler);
    return () => {
      const current = this.controlSubscribers.get(roomKey);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.controlSubscribers.delete(roomKey);
      }
    };
  }

  async close(): Promise<void> {
    this.yjsSubscribers.clear();
    this.awarenessSubscribers.clear();
    this.controlSubscribers.clear();
  }
}

export function createInMemoryRoomBus(options?: { instanceId?: string }): InMemoryRoomBus {
  return new InMemoryRoomBus(options);
}
