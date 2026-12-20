/**
 * Lightweight client-side in-memory JSON cache with in-flight request deduplication.
 * Prevents duplicate concurrent API calls (e.g. StrictMode / rapid state transitions)
 * and makes revisiting media details, credits, seasons, and recommendations instant.
 */

interface CacheEntry {
  data: any;
  expiresAt: number;
}

const responseCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<any>>();
const MAX_CACHE_ENTRIES = 200;

export async function cachedFetchJson<T = any>(url: string, ttlMs = 120_000): Promise<T | null> {
  const now = Date.now();
  const cached = responseCache.get(url);
  if (cached && cached.expiresAt > now) {
    return cached.data as T;
  }

  const pending = inFlightRequests.get(url);
  if (pending) {
    return pending as Promise<T | null>;
  }

  const reqPromise = fetch(url)
    .then(async (res) => {
      if (!res.ok) return null;
      const data = await res.json();
      if (responseCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = responseCache.keys().next().value;
        if (oldestKey) responseCache.delete(oldestKey);
      }
      responseCache.set(url, { data, expiresAt: Date.now() + ttlMs });
      return data as T;
    })
    .catch(() => null)
    .finally(() => {
      inFlightRequests.delete(url);
    });

  inFlightRequests.set(url, reqPromise);
  return reqPromise;
}

export function invalidateClientCache(prefix?: string): void {
  if (!prefix) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.includes(prefix)) {
      responseCache.delete(key);
    }
  }
}
