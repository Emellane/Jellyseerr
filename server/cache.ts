/**
 * Cache Store & Statistics Manager for AI Studio Seerr
 */

function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

export interface CacheEntry<T = any> {
  data: T;
  expiry: number;
  keySize: number;
  valueSize: number;
}

export class CacheStore {
  public id: string;
  public name: string;
  public hits: number = 0;
  public misses: number = 0;
  private map = new Map<string, CacheEntry>();
  private maxEntries: number;
  private maxBytes: number;
  private currentBytes: number = 0;

  constructor(id: string, name: string, maxEntries: number = 500, maxBytes: number = 64 * 1024 * 1024) {
    this.id = id;
    this.name = name;
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  private estimateSize(data: any): number {
    if (!data) return 0;
    if (Buffer.isBuffer(data)) return data.length;
    if (typeof data === "object" && Buffer.isBuffer(data.buffer)) {
      return data.buffer.length + 64;
    }
    try {
      return Buffer.byteLength(JSON.stringify(data), 'utf8');
    } catch {
      return 128;
    }
  }

  private pruneExpired(now: number = Date.now()) {
    for (const [key, entry] of this.map.entries()) {
      if (entry.expiry <= now) {
        this.currentBytes = Math.max(0, this.currentBytes - entry.keySize - entry.valueSize);
        this.map.delete(key);
      }
    }
  }

  get(key: string): any | null {
    const entry = this.map.get(key);
    if (entry) {
      if (entry.expiry > Date.now()) {
        this.hits++;
        // Refresh LRU recency
        this.map.delete(key);
        this.map.set(key, entry);
        return entry.data;
      }
      this.currentBytes = Math.max(0, this.currentBytes - entry.keySize - entry.valueSize);
      this.map.delete(key);
    }
    this.misses++;
    return null;
  }

  set(key: string, data: any, ttlMs: number = 3600000) {
    const keySize = Buffer.byteLength(key, 'utf8');
    const valueSize = this.estimateSize(data);
    const entryBytes = keySize + valueSize;

    // Never allow a single oversized payload to wipe the cache
    if (entryBytes > this.maxBytes / 4) {
      return;
    }

    const existing = this.map.get(key);
    if (existing) {
      this.currentBytes = Math.max(0, this.currentBytes - existing.keySize - existing.valueSize);
      this.map.delete(key);
    }

    if (this.map.size >= this.maxEntries || this.currentBytes + entryBytes > this.maxBytes) {
      this.pruneExpired();
    }

    while (
      this.map.size > 0 &&
      (this.map.size >= this.maxEntries || this.currentBytes + entryBytes > this.maxBytes)
    ) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      if (oldest) {
        this.currentBytes = Math.max(0, this.currentBytes - oldest.keySize - oldest.valueSize);
      }
      this.map.delete(oldestKey);
    }

    this.map.set(key, {
      data,
      expiry: Date.now() + ttlMs,
      keySize,
      valueSize
    });
    this.currentBytes += entryBytes;
  }

  delete(key: string) {
    const existing = this.map.get(key);
    if (existing) {
      this.currentBytes = Math.max(0, this.currentBytes - existing.keySize - existing.valueSize);
      this.map.delete(key);
    }
  }

  clear() {
    this.map.clear();
    this.currentBytes = 0;
  }

  getStats() {
    const now = Date.now();
    let totalKeys = 0;
    let totalKeyBytes = 0;
    let totalValueBytes = 0;

    for (const [key, entry] of this.map.entries()) {
      if (entry.expiry <= now) {
        continue;
      }
      totalKeys++;
      totalKeyBytes += entry.keySize;
      totalValueBytes += entry.valueSize;
    }

    const avgKeyBytes = totalKeys > 0 ? Math.round(totalKeyBytes / totalKeys) : 0;

    return {
      id: this.id,
      name: this.name,
      hits: this.hits,
      misses: this.misses,
      totalKeys,
      keySizeFormatted: formatBytes(avgKeyBytes),
      valueSizeFormatted: formatBytes(totalValueBytes),
      rawKeySize: avgKeyBytes,
      rawValueSize: totalValueBytes
    };
  }
}

export const tmdbCacheStore = new CacheStore("tmdb", "The Movie Database API");
export const radarrCacheStore = new CacheStore("radarr", "Radarr API");
export const sonarrCacheStore = new CacheStore("sonarr", "Sonarr API");
export const jellyfinCacheStore = new CacheStore("jellyfin", "Jellyfin (Intégrations)");
export const tvdbCacheStore = new CacheStore("tvdb", "The TVDB API");

export const ALL_CACHES: Record<string, CacheStore> = {
  tmdb: tmdbCacheStore,
  radarr: radarrCacheStore,
  sonarr: sonarrCacheStore,
  jellyfin: jellyfinCacheStore,
  tvdb: tvdbCacheStore
};

export function getAllCacheStats() {
  return Object.values(ALL_CACHES).map(cache => cache.getStats());
}

export function clearCacheById(id: string): boolean {
  if (id === 'all') {
    Object.values(ALL_CACHES).forEach(c => c.clear());
    return true;
  }
  const cache = ALL_CACHES[id];
  if (cache) {
    cache.clear();
    return true;
  }
  return false;
}
