/**
 * Lightweight, short-TTL in-memory metadata prefetch cache for /api/jellyfin/playback.
 * - Never starts a Jellyfin transcoding session (fetches JSON metadata only).
 * - Never preloads the video stream or HLS manifest.
 * - Strictly scoped by userId, Jellyfin server URL, media identity, and episode.
 */

export interface PlaybackPrefetchTarget {
  userId?: string;
  jellyfinUrl?: string;
  type: 'movie' | 'tv';
  title: string;
  originalTitle?: string;
  tmdbId?: string;
  jellyfinId?: string;
  seasonNumber?: number;
  episodeNumber?: number;
}

interface CacheEntry {
  data: any;
  expiresAt: number;
}

const TTL_MS = 45_000;
const MAX_ENTRIES = 20;

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, { promise: Promise<any>; controller: AbortController }>();

let pendingTimer: ReturnType<typeof setTimeout> | null = null;
let pendingKey: string | null = null;

function pruneCache(now = Date.now()) {
  for (const [k, v] of cache.entries()) {
    if (v.expiresAt <= now) cache.delete(k);
  }
  while (cache.size > MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

export function buildPlaybackCacheKey(t: PlaybackPrefetchTarget): string {
  const user = String(t.userId || 'anon').trim();
  const server = String(t.jellyfinUrl || 'default').trim().replace(/\/+$/, '').toLowerCase();
  const id = String(t.tmdbId || t.jellyfinId || t.title || '').trim();
  const ep = t.type === 'tv' ? `s${t.seasonNumber ?? 'auto'}e${t.episodeNumber ?? 'auto'}` : 'movie';
  return `${user}|${server}|${t.type}|${id}|${ep}`;
}

export function buildPlaybackQueryParams(t: PlaybackPrefetchTarget): URLSearchParams {
  const params = new URLSearchParams();
  params.set('type', t.type);
  params.set('title', t.title);
  if (t.originalTitle && t.originalTitle !== t.title) params.set('originalTitle', t.originalTitle);
  if (t.tmdbId) params.set('tmdbId', t.tmdbId);
  if (t.jellyfinId) params.set('jellyfinId', t.jellyfinId);
  if (t.seasonNumber !== undefined) params.set('season', String(t.seasonNumber));
  if (t.episodeNumber !== undefined) params.set('episode', String(t.episodeNumber));
  return params;
}

export function cancelPendingPlaybackPrefetch(abortInFlight = false) {
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (abortInFlight && pendingKey) {
    const inflightEntry = inFlight.get(pendingKey);
    if (inflightEntry) {
      inflightEntry.controller.abort();
      inFlight.delete(pendingKey);
    }
  }
  pendingKey = null;
}

export function schedulePlaybackPrefetch(target: PlaybackPrefetchTarget, delayMs = 150) {
  const key = buildPlaybackCacheKey(target);
  const now = Date.now();
  pruneCache(now);

  // Skip if fresh entry or already in flight
  const existing = cache.get(key);
  if (existing && existing.expiresAt > now) return;
  if (inFlight.has(key)) return;

  // Cancel previous pending timer if target changed
  cancelPendingPlaybackPrefetch(pendingKey !== null && pendingKey !== key);
  pendingKey = key;

  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    if (pendingKey !== key) return;
    if (cache.has(key) || inFlight.has(key)) return;

    const controller = new AbortController();
    const params = buildPlaybackQueryParams(target);
    const promise = fetch(`/api/jellyfin/playback?${params.toString()}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json();
        if (!controller.signal.aborted && data && data.itemId) {
          pruneCache();
          cache.set(key, { data, expiresAt: Date.now() + TTL_MS });
        }
        return data;
      })
      .catch(() => null)
      .finally(() => {
        if (inFlight.get(key)?.controller === controller) {
          inFlight.delete(key);
        }
        if (pendingKey === key) {
          pendingKey = null;
        }
      });

    inFlight.set(key, { promise, controller });
  }, delayMs);
}

export async function fetchPlaybackWithPrefetch<T = any>(
  target: PlaybackPrefetchTarget
): Promise<{ data: T; apiMs: number; fromCache: boolean }> {
  const key = buildPlaybackCacheKey(target);
  const now = Date.now();
  pruneCache(now);

  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) {
    return { data: cached.data as T, apiMs: 0, fromCache: true };
  }

  const t0 = performance.now();
  const inflightEntry = inFlight.get(key);
  if (inflightEntry) {
    const data = await inflightEntry.promise;
    if (data && data.itemId) {
      return { data: data as T, apiMs: Math.round(performance.now() - t0), fromCache: true };
    }
  }

  const params = buildPlaybackQueryParams(target);
  const res = await fetch(`/api/jellyfin/playback?${params.toString()}`);
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.error || 'Impossible de charger la vidéo.');
    throw err;
  }
  pruneCache();
  cache.set(key, { data, expiresAt: Date.now() + TTL_MS });
  return { data: data as T, apiMs: Math.round(performance.now() - t0), fromCache: false };
}
