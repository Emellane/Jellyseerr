import { MediaItem } from '../types';

export const WATCHLIST_UPDATED_EVENT = 'jellyseerr_watchlist_updated';
const LEGACY_KEY = 'jellyseerr_watchlist';

function getUserCacheKey(userId?: string): string {
  return userId ? `jellyseerr_watchlist_${userId}` : LEGACY_KEY;
}

export function isItemInWatchlist(list: MediaItem[], media: MediaItem): boolean {
  const mediaTmdb = String(media.tmdbId || String(media.id).replace(/^(movie_|tv_|jellyfin_)/, ''));
  return list.some(
    (w) =>
      w.id === media.id ||
      (w.tmdbId && /^\d+$/.test(mediaTmdb) && String(w.tmdbId) === mediaTmdb && w.type === media.type)
  );
}

export function readCachedWatchlist(userId?: string): MediaItem[] {
  try {
    const raw = localStorage.getItem(getUserCacheKey(userId)) || localStorage.getItem(LEGACY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCachedWatchlist(items: MediaItem[], userId?: string): void {
  try {
    localStorage.setItem(getUserCacheKey(userId), JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}

/**
 * Fetches the authenticated user's SQLite watchlist (localized to `lang`).
 * Automatically imports any legacy localStorage items on first load so nothing is lost.
 */
export async function fetchUserWatchlist(lang: string, userId?: string): Promise<MediaItem[]> {
  // One-time migration from legacy browser-only localStorage to per-user SQLite
  if (userId) {
    let legacyItems: MediaItem[] = [];
    try {
      const legacyRaw = localStorage.getItem(LEGACY_KEY);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          legacyItems = parsed as MediaItem[];
        } else {
          localStorage.removeItem(LEGACY_KEY);
        }
      }
    } catch {
      // Invalid legacy payload: keep it untouched for manual recovery
    }

    if (legacyItems.length > 0) {
      try {
        // Server schema caps one bulk import at 100 items; upsert is idempotent,
        // so retrying the whole legacy list on the next load is safe.
        for (let i = 0; i < legacyItems.length; i += 100) {
          const res = await fetch(`/api/watchlist?lang=${lang}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: legacyItems.slice(i, i + 100) }),
          });
          if (!res.ok) return legacyItems;
        }
        // Only drop the legacy copy once every batch was persisted server-side.
        localStorage.removeItem(LEGACY_KEY);
      } catch {
        return legacyItems;
      }
    }
  }

  try {
    const res = await fetch(`/api/watchlist?lang=${lang}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      const items: MediaItem[] = Array.isArray(data.items) ? data.items : [];
      writeCachedWatchlist(items, userId);
      return items;
    }
  } catch {
    // fallback to offline cache
  }
  return readCachedWatchlist(userId);
}

export async function addToUserWatchlist(item: MediaItem, lang: string, userId?: string): Promise<MediaItem[]> {
  const current = readCachedWatchlist(userId);
  const optimistic = [item, ...current.filter((w) => !isItemInWatchlist([w], item))];
  writeCachedWatchlist(optimistic, userId);
  window.dispatchEvent(new Event(WATCHLIST_UPDATED_EVENT));

  try {
    const res = await fetch(`/api/watchlist?lang=${lang}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ item }),
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.items)) {
        writeCachedWatchlist(data.items, userId);
        window.dispatchEvent(new Event(WATCHLIST_UPDATED_EVENT));
        return data.items;
      }
    }
  } catch {
    // fall through to rollback
  }
  // Server refused or unreachable: restore the pre-optimistic cache so the UI
  // never shows an item as saved when it is not persisted server-side.
  writeCachedWatchlist(current, userId);
  window.dispatchEvent(new Event(WATCHLIST_UPDATED_EVENT));
  return current;
}

export async function removeFromUserWatchlist(item: MediaItem, userId?: string): Promise<MediaItem[]> {
  const current = readCachedWatchlist(userId);
  const optimistic = current.filter((w) => !isItemInWatchlist([w], item));
  writeCachedWatchlist(optimistic, userId);
  window.dispatchEvent(new Event(WATCHLIST_UPDATED_EVENT));

  const targetId = item.tmdbId ? String(item.tmdbId) : item.id;
  try {
    const res = await fetch(`/api/watchlist/${encodeURIComponent(targetId)}?type=${item.type}`, {
      method: 'DELETE',
    });
    if (res.ok) return optimistic;
  } catch {
    // fall through to rollback
  }
  // Server refused or unreachable: restore the removed item instead of hiding
  // it locally while it stays persisted server-side.
  writeCachedWatchlist(current, userId);
  window.dispatchEvent(new Event(WATCHLIST_UPDATED_EVENT));
  return current;
}

export async function clearUserWatchlist(userId?: string): Promise<boolean> {
  const previous = readCachedWatchlist(userId);
  writeCachedWatchlist([], userId);
  window.dispatchEvent(new Event(WATCHLIST_UPDATED_EVENT));
  try {
    const res = await fetch('/api/watchlist', { method: 'DELETE' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  } catch {
    // Server refused or unreachable: restore the optimistic wipe so items are not silently lost.
    writeCachedWatchlist(previous, userId);
    window.dispatchEvent(new Event(WATCHLIST_UPDATED_EVENT));
    return false;
  }
}
