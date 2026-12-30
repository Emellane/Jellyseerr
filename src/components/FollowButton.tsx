import React, { useState, useEffect } from 'react';
import { Bell, BellRing, Loader2 } from 'lucide-react';
import { FollowType } from '../types';
import {
  FOLLOWS_UPDATED_EVENT,
  readCachedFollows,
  fetchUserFollows,
  isEntityFollowed,
  addUserFollow,
  removeUserFollow,
} from '../utils/follows';
import { useI18n } from '../i18n';

interface FollowButtonProps {
  followType: FollowType;
  targetId: string | number;
  name: string;
  imageUrl?: string | null;
  meta?: Record<string, any> | null;
  userId?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export const FollowButton: React.FC<FollowButtonProps> = ({
  followType,
  targetId,
  name,
  imageUrl,
  meta,
  userId,
  size = 'sm',
  className = '',
}) => {
  const { lang } = useI18n();
  const [followed, setFollowed] = useState<boolean>(() =>
    isEntityFollowed(readCachedFollows(userId), followType, targetId)
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFollowed(isEntityFollowed(readCachedFollows(userId), followType, targetId));

    fetchUserFollows(userId).then((items) => {
      if (!cancelled) {
        setFollowed(isEntityFollowed(items, followType, targetId));
      }
    });

    const onUpdated = () => {
      if (!cancelled) {
        setFollowed(isEntityFollowed(readCachedFollows(userId), followType, targetId));
      }
    };
    window.addEventListener(FOLLOWS_UPDATED_EVENT, onUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener(FOLLOWS_UPDATED_EVENT, onUpdated);
    };
  }, [userId, followType, targetId]);

  const handleToggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy || !name) return;
    setBusy(true);
    try {
      if (followed) {
        const res = await removeUserFollow(followType, targetId, userId);
        if (res.ok) setFollowed(false);
      } else {
        const res = await addUserFollow(
          { followType, targetId, name, imageUrl: imageUrl ?? null, meta: meta ?? null },
          userId
        );
        if (res.ok) setFollowed(true);
      }
    } finally {
      setBusy(false);
    }
  };

  const label = followed
    ? lang === 'en'
      ? 'Following'
      : 'Suivi'
    : lang === 'en'
    ? 'Follow'
    : 'Suivre';

  const sizeClass =
    size === 'md'
      ? 'px-4 py-2.5 text-xs gap-2 rounded-xl'
      : 'px-3 py-1.5 text-xs gap-1.5 rounded-lg';

  return (
    <button
      type="button"
      onClick={handleToggle}
      disabled={busy}
      aria-pressed={followed}
      title={
        followed
          ? lang === 'en'
            ? `Unfollow ${name}`
            : `Ne plus suivre ${name}`
          : lang === 'en'
          ? `Follow ${name}`
          : `Suivre ${name}`
      }
      className={`inline-flex items-center justify-center font-bold border transition-colors cursor-pointer disabled:opacity-60 ${sizeClass} ${
        followed
          ? 'bg-emerald-500/15 hover:bg-rose-500/15 text-emerald-300 hover:text-rose-300 border-emerald-500/35 hover:border-rose-500/40'
          : 'bg-[#09090b] hover:bg-zinc-900 text-zinc-200 hover:text-white border-zinc-700 hover:border-zinc-500'
      } ${className}`}
    >
      {busy ? (
        <Loader2 size={size === 'md' ? 14 : 13} className="animate-spin" />
      ) : followed ? (
        <BellRing size={size === 'md' ? 14 : 13} />
      ) : (
        <Bell size={size === 'md' ? 14 : 13} />
      )}
      <span>{label}</span>
    </button>
  );
};
