export const DEFAULT_IMAGE_TEXTURE_CACHE_CAPACITY = 48;

/**
 * Bounded LRU texture cache for loaded Konva HTMLImageElement instances.
 * Pinned keys (currently visible / rendered shapes) are protected from eviction
 * while oldest unused offscreen textures are evicted cleanly when capacity is exceeded.
 */
export class ImageTextureLruCache<T = HTMLImageElement> {
  private readonly capacity: number;
  private readonly entries = new Map<string, T>();
  private pinnedKeys = new Set<string>();
  private readonly onEvict?: (key: string, value: T) => void;

  constructor(
    capacity = DEFAULT_IMAGE_TEXTURE_CACHE_CAPACITY,
    options?: { onEvict?: (key: string, value: T) => void },
  ) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.onEvict = options?.onEvict;
  }

  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  keys(): string[] {
    return Array.from(this.entries.keys());
  }

  get(key: string): T | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    // Promote to most-recently-used position
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: T): string[] {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, value);
    return this.evictIfNeeded();
  }

  pin(keys: Iterable<string>): string[] {
    this.pinnedKeys = new Set(keys);
    return this.evictIfNeeded();
  }

  delete(key: string): boolean {
    const value = this.entries.get(key);
    if (value === undefined) return false;
    this.entries.delete(key);
    this.pinnedKeys.delete(key);
    this.onEvict?.(key, value);
    return true;
  }

  clear(): void {
    for (const [key, value] of this.entries.entries()) {
      this.onEvict?.(key, value);
    }
    this.entries.clear();
    this.pinnedKeys.clear();
  }

  private evictIfNeeded(): string[] {
    const evicted: string[] = [];
    if (this.entries.size <= this.capacity) return evicted;

    for (const key of Array.from(this.entries.keys())) {
      if (this.entries.size <= this.capacity) break;
      if (this.pinnedKeys.has(key)) continue;
      const value = this.entries.get(key);
      this.entries.delete(key);
      evicted.push(key);
      if (value !== undefined) {
        this.onEvict?.(key, value);
      }
    }
    return evicted;
  }
}
