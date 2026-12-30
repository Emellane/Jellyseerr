import { FollowedFeedItem, FollowType, UserFollow } from '../types';

export const FOLLOWS_UPDATED_EVENT = 'jellyseerr_follows_updated';

function getCacheKey(userId?: string): string {
  return userId ? `jellyseerr_follows_${userId}` : 'jellyseerr_follows';
}

export function isEntityFollowed(
  list: UserFollow[],
  followType: FollowType,
  targetId: string | number
): boolean {
  const key = String(targetId).trim();
  return list.some((f) => f.followType === followType && String(f.targetId) === key);
}

export function readCachedFollows(userId?: string): UserFollow[] {
  try {
    const raw = localStorage.getItem(getCacheKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCachedFollows(items: UserFollow[], userId?: string): void {
  try {
    localStorage.setItem(getCacheKey(userId), JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}

export async function fetchUserFollows(
  userId?: string,
  followType?: FollowType
): Promise<UserFollow[]> {
  try {
    const query = followType ? `?type=${encodeURIComponent(followType)}` : '';
    const res = await fetch(`/api/follows${query}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      const items: UserFollow[] = Array.isArray(data.items) ? data.items : [];
      if (!followType) {
        writeCachedFollows(items, userId);
      }
      return items;
    }
  } catch {
    // fallback to cache
  }
  const cached = readCachedFollows(userId);
  return followType ? cached.filter((f) => f.followType === followType) : cached;
}

export async function addUserFollow(
  entry: {
    followType: FollowType;
    targetId: string | number;
    name: string;
    imageUrl?: string | null;
    meta?: Record<string, any> | null;
  },
  userId?: string
): Promise<{ ok: boolean; items: UserFollow[] }> {
  const current = readCachedFollows(userId);
  const targetId = String(entry.targetId).trim();
  const optimisticItem: UserFollow = {
    followType: entry.followType,
    targetId,
    name: entry.name,
    imageUrl: entry.imageUrl ?? null,
    meta: entry.meta ?? null,
    addedAt: new Date().toISOString(),
  };
  const optimistic = [
    optimisticItem,
    ...current.filter((f) => !(f.followType === entry.followType && String(f.targetId) === targetId)),
  ];
  writeCachedFollows(optimistic, userId);
  window.dispatchEvent(new Event(FOLLOWS_UPDATED_EVENT));

  try {
    const res = await fetch('/api/follows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        followType: entry.followType,
        targetId,
        name: entry.name,
        imageUrl: entry.imageUrl ?? null,
        meta: entry.meta ?? null,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      const items: UserFollow[] = Array.isArray(data.items) ? data.items : optimistic;
      writeCachedFollows(items, userId);
      window.dispatchEvent(new Event(FOLLOWS_UPDATED_EVENT));
      return { ok: true, items };
    }
  } catch {
    // rollback below
  }

  writeCachedFollows(current, userId);
  window.dispatchEvent(new Event(FOLLOWS_UPDATED_EVENT));
  return { ok: false, items: current };
}

export async function removeUserFollow(
  followType: FollowType,
  targetId: string | number,
  userId?: string
): Promise<{ ok: boolean; items: UserFollow[] }> {
  const current = readCachedFollows(userId);
  const key = String(targetId).trim();
  const optimistic = current.filter(
    (f) => !(f.followType === followType && String(f.targetId) === key)
  );
  writeCachedFollows(optimistic, userId);
  window.dispatchEvent(new Event(FOLLOWS_UPDATED_EVENT));

  try {
    const res = await fetch(
      `/api/follows/${encodeURIComponent(followType)}/${encodeURIComponent(key)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      const data = await res.json();
      const items: UserFollow[] = Array.isArray(data.items) ? data.items : optimistic;
      writeCachedFollows(items, userId);
      window.dispatchEvent(new Event(FOLLOWS_UPDATED_EVENT));
      return { ok: true, items };
    }
  } catch {
    // rollback below
  }

  writeCachedFollows(current, userId);
  window.dispatchEvent(new Event(FOLLOWS_UPDATED_EVENT));
  return { ok: false, items: current };
}

export async function fetchFollowsFeed(lang: string = 'fr'): Promise<{ items: FollowedFeedItem[]; followCount: number }> {
  try {
    const res = await fetch(`/api/follows/feed?lang=${encodeURIComponent(lang)}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      return {
        items: Array.isArray(data.items) ? data.items : [],
        followCount: Number(data.followCount || 0),
      };
    }
  } catch {
    // ignore transient errors
  }
  return { items: [], followCount: 0 };
}
