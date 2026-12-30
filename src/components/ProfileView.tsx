import React, { useState, useMemo, useEffect } from 'react';
import {
  User as UserIcon,
  Shield,
  CheckCircle,
  Clock,
  Bookmark,
  Layers,
  Globe,
  Sliders,
  LogOut,
  Check,
  X,
  Film,
  Tv,
  Download,
  AlertTriangle,
  Trash2,
  ChevronRight,
  Star,
  Bell,
  Building2,
  Tv2,
  Tag,
  Plus
} from 'lucide-react';
import { FollowedFeedItem, FollowType, MediaItem, MediaRequest, User as UserType, UserFollow } from '../types';
import { useI18n } from '../i18n';
import { getTmdbPosterSrc, getTmdbPosterSrcSet, POSTER_SIZES } from '../utils/imagePerf';
import { cachedFetchJson } from '../utils/clientCache';
import {
  WATCHLIST_UPDATED_EVENT,
  readCachedWatchlist,
  fetchUserWatchlist,
  removeFromUserWatchlist,
  clearUserWatchlist,
} from '../utils/watchlist';
import {
  FOLLOWS_UPDATED_EVENT,
  readCachedFollows,
  fetchUserFollows,
  fetchFollowsFeed,
  removeUserFollow,
} from '../utils/follows';
import { StatusPill, StatusDot } from './StatusBadge';

interface ProfileViewProps {
  currentUser: UserType;
  requests: MediaRequest[];
  defaultQuality: string;
  initialSubTab?: ProfileTab;
  onChangeDefaultQuality: (quality: string) => void;
  onSelectMedia: (media: MediaItem) => void;
  onSelectPerson?: (personId: number) => void;
  onOpenGenreView?: (
    filterType: 'genre' | 'studio' | 'network',
    filterId: number | string,
    filterName: string,
    mediaType?: 'movie' | 'tv'
  ) => void;
  onOpenCollection?: (collectionId: number) => void;
  onNavigateToRequests: () => void;
  onLogout: () => void;
}

type ProfileTab = 'overview' | 'watchlist' | 'preferences';
type WatchlistViewMode = 'media' | 'follows';
type WatchlistFilter = 'all' | 'movie' | 'tv' | 'available' | 'missing';
type WatchlistSort = 'recent' | 'rating' | 'year' | 'title';
type OverviewReqFilter = 'all' | 'in_progress' | 'available' | 'error';

const QUALITY_PRESETS = ['HD-1080p', 'Ultra-HD 4K', 'HD-720p', 'Any'];

export const ProfileView: React.FC<ProfileViewProps> = ({
  currentUser,
  requests,
  defaultQuality,
  initialSubTab = 'overview',
  onChangeDefaultQuality,
  onSelectMedia,
  onSelectPerson,
  onOpenGenreView,
  onOpenCollection,
  onNavigateToRequests,
  onLogout,
}) => {
  const { t, lang, setLang, locale } = useI18n();
  const [subTab, setSubTab] = useState<ProfileTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [watchlist, setWatchlist] = useState<MediaItem[]>([]);
  const [follows, setFollows] = useState<UserFollow[]>([]);
  const [followsFeed, setFollowsFeed] = useState<FollowedFeedItem[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [watchlistViewMode, setWatchlistViewMode] = useState<WatchlistViewMode>('media');
  const [watchlistFilter, setWatchlistFilter] = useState<WatchlistFilter>('all');
  const [watchlistSort, setWatchlistSort] = useState<WatchlistSort>('recent');
  const [overviewReqFilter, setOverviewReqFilter] = useState<OverviewReqFilter>('all');
  const [savedNotice, setSavedNotice] = useState(false);
  const [confirmClearWatchlist, setConfirmClearWatchlist] = useState(false);

  useEffect(() => {
    if (!confirmClearWatchlist) return;
    const timer = setTimeout(() => setConfirmClearWatchlist(false), 4000);
    return () => clearTimeout(timer);
  }, [confirmClearWatchlist]);
  const [detectedProfiles, setDetectedProfiles] = useState<Array<{ name: string; services: Array<'Radarr' | 'Sonarr'> }>>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(false);

  // Fetch real Radarr & Sonarr quality profiles
  useEffect(() => {
    let cancelled = false;
    setLoadingProfiles(true);
    cachedFetchJson<{ combined?: Array<{ name: string; services: Array<'Radarr' | 'Sonarr'> }> }>('/api/media/qualityprofiles', 300_000)
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.combined)) {
          setDetectedProfiles(data.combined);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingProfiles(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load and localize user Watchlist from SQLite backend (with offline cache)
  useEffect(() => {
    let cancelled = false;
    const userId = currentUser.id;
    setWatchlist(readCachedWatchlist(userId));

    fetchUserWatchlist(lang, userId).then((items) => {
      if (!cancelled) setWatchlist(items);
    });

    const onLocalUpdate = () => {
      if (!cancelled) setWatchlist(readCachedWatchlist(userId));
    };
    window.addEventListener(WATCHLIST_UPDATED_EVENT, onLocalUpdate);

    return () => {
      cancelled = true;
      window.removeEventListener(WATCHLIST_UPDATED_EVENT, onLocalUpdate);
    };
  }, [currentUser.id, lang]);

  // Load user entity follows (actors, studios, networks, sagas, genres) from SQLite backend
  useEffect(() => {
    let cancelled = false;
    const userId = currentUser.id;
    setFollows(readCachedFollows(userId));

    fetchUserFollows(userId).then((items) => {
      if (!cancelled) setFollows(items);
    });

    const onFollowsUpdate = () => {
      if (!cancelled) setFollows(readCachedFollows(userId));
    };
    window.addEventListener(FOLLOWS_UPDATED_EVENT, onFollowsUpdate);

    return () => {
      cancelled = true;
      window.removeEventListener(FOLLOWS_UPDATED_EVENT, onFollowsUpdate);
    };
  }, [currentUser.id]);

  // Load personalized feed when viewing Subscriptions tab and user has follows
  useEffect(() => {
    if (subTab !== 'watchlist' || watchlistViewMode !== 'follows' || follows.length === 0) {
      return;
    }
    let cancelled = false;
    setLoadingFeed(true);
    fetchFollowsFeed(lang)
      .then((res) => {
        if (!cancelled) setFollowsFeed(res.items);
      })
      .finally(() => {
        if (!cancelled) setLoadingFeed(false);
      });
    return () => {
      cancelled = true;
    };
  }, [subTab, watchlistViewMode, follows.length, lang]);

  const filteredWatchlist = useMemo(() => {
    const filtered = watchlist.filter((item) => {
      if (watchlistFilter === 'movie') return item.type === 'movie';
      if (watchlistFilter === 'tv') return item.type === 'tv';
      if (watchlistFilter === 'available') return item.status === 'available' || item.status === 'partially_available';
      if (watchlistFilter === 'missing') return !item.status || item.status === 'none' || item.status === 'declined';
      return true;
    });
    if (watchlistSort === 'recent') return filtered;
    return [...filtered].sort((a, b) => {
      if (watchlistSort === 'rating') return (b.rating || 0) - (a.rating || 0);
      if (watchlistSort === 'year') {
        const ya = a.releaseDate ? Number(a.releaseDate.slice(0, 4)) : 0;
        const yb = b.releaseDate ? Number(b.releaseDate.slice(0, 4)) : 0;
        return yb - ya;
      }
      return (a.title || '').localeCompare(b.title || '');
    });
  }, [watchlist, watchlistFilter, watchlistSort]);

  const groupedFollows = useMemo(() => {
    const groups: Record<FollowType, UserFollow[]> = {
      person: [],
      studio: [],
      network: [],
      collection: [],
      genre: [],
    };
    for (const f of follows) {
      if (groups[f.followType]) groups[f.followType].push(f);
    }
    return groups;
  }, [follows]);

  const handleUnfollow = async (e: React.MouseEvent, follow: UserFollow) => {
    e.stopPropagation();
    const res = await removeUserFollow(follow.followType, follow.targetId, currentUser.id);
    if (res.ok) setFollows(res.items);
  };

  const handleOpenFollow = (follow: UserFollow) => {
    if (follow.followType === 'person' && onSelectPerson) {
      const idNum = Number(follow.targetId);
      if (Number.isFinite(idNum)) onSelectPerson(idNum);
      return;
    }
    if (follow.followType === 'collection' && onOpenCollection) {
      const idNum = Number(follow.targetId);
      if (Number.isFinite(idNum)) onOpenCollection(idNum);
      return;
    }
    if ((follow.followType === 'studio' || follow.followType === 'network' || follow.followType === 'genre') && onOpenGenreView) {
      const rawMediaType = follow.meta?.mediaType;
      const mediaType = rawMediaType === 'tv' ? 'tv' : 'movie';
      onOpenGenreView(follow.followType, follow.targetId, follow.name, follow.followType === 'network' ? 'tv' : mediaType);
    }
  };

  const myRequests = useMemo(() => {
    const me = [currentUser.id, currentUser.username, currentUser.email]
      .filter(Boolean)
      .map((v) => String(v).toLowerCase());

    return requests
      .filter((req) => {
        if (typeof req.requestedBy === 'object' && req.requestedBy) {
          const rb = req.requestedBy as any;
          const candidates = [rb.userId, rb.userName, rb.username, rb.email]
            .filter(Boolean)
            .map((v) => String(v).toLowerCase());
          return candidates.some((c) => me.includes(c));
        }
        if (typeof req.requestedBy === 'string') {
          return me.includes(req.requestedBy.toLowerCase());
        }
        return false;
      })
      .sort((a, b) => new Date(b.requestedAt || 0).getTime() - new Date(a.requestedAt || 0).getTime());
  }, [requests, currentUser]);

  const myStats = useMemo(() => {
    const available = myRequests.filter(
      (r) => r.status === 'available' || r.status === 'partially_available'
    ).length;
    const inProgress = myRequests.filter((r) =>
      ['pending', 'approved', 'requested', 'downloading'].includes(r.status)
    ).length;
    const errors = myRequests.filter((r) => r.status === 'error').length;
    const availablePct = myRequests.length > 0 ? Math.round((available / myRequests.length) * 100) : 0;
    return {
      total: myRequests.length,
      available,
      inProgress,
      errors,
      availablePct,
      watchlist: watchlist.length,
    };
  }, [myRequests, watchlist]);

  const overviewFilteredRequests = useMemo(() => {
    if (overviewReqFilter === 'all') return myRequests;
    if (overviewReqFilter === 'available') {
      return myRequests.filter((r) => r.status === 'available' || r.status === 'partially_available');
    }
    if (overviewReqFilter === 'in_progress') {
      return myRequests.filter((r) => ['pending', 'approved', 'requested', 'downloading'].includes(r.status));
    }
    return myRequests.filter((r) => r.status === 'error');
  }, [myRequests, overviewReqFilter]);

  const handleRemoveWatchlistItem = (e: React.MouseEvent, item: MediaItem) => {
    e.stopPropagation();
    removeFromUserWatchlist(item, currentUser.id).then(setWatchlist);
  };

  const handleClearWatchlist = async () => {
    if (!confirmClearWatchlist) {
      setConfirmClearWatchlist(true);
      return;
    }
    setConfirmClearWatchlist(false);
    await clearUserWatchlist(currentUser.id);
  };

  const handleQualityChange = (q: string) => {
    onChangeDefaultQuality(q);
    try {
      localStorage.setItem('jellyseerr_default_quality', q);
    } catch {
      // ignore
    }
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  const renderStatusPill = (status: string, progress?: number) => (
    <StatusPill status={status} progress={progress} />
  );

  const permissionsList = [
    { key: 'canRequest', label: t('profile.permRequest'), active: Boolean(currentUser.permissions?.canRequest) },
    { key: 'canApprove', label: t('profile.permApprove'), active: Boolean(currentUser.permissions?.canApprove) },
    { key: 'canReject', label: t('profile.permReject'), active: Boolean(currentUser.permissions?.canReject) },
    { key: 'canManageSettings', label: t('profile.permManageSettings'), active: Boolean(currentUser.permissions?.canManageSettings) },
  ];

  return (
    <div className="space-y-5 text-left pb-12">
      {/* Sleek Obsidian Hero Banner */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#141417] via-[#111113] to-[#0b0b0d] border border-zinc-800/90 rounded-2xl p-5 sm:p-6 shadow-xl">
        <div className="pointer-events-none absolute -top-24 -right-24 w-64 h-64 rounded-full bg-emerald-500/5 blur-3xl" />
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative h-14 w-14 sm:h-16 sm:w-16 rounded-2xl bg-gradient-to-br from-zinc-800 to-zinc-900 border border-zinc-700/80 text-white flex items-center justify-center font-black text-2xl uppercase shrink-0 shadow-lg">
              {currentUser.username?.[0] || 'U'}
              <span
                className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-[#111113]"
                title="Jellyfin"
              />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight truncate">
                  {currentUser.username}
                </h1>
                <span className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase border ${
                  currentUser.role === 'admin'
                    ? 'bg-white text-zinc-950 border-white'
                    : 'bg-zinc-900 text-zinc-300 border-zinc-700'
                }`}>
                  {currentUser.role === 'admin' ? t('nav.admin') : t('nav.member')}
                </span>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-emerald-500/10 text-emerald-400 border border-emerald-500/25">
                  Jellyfin
                </span>
              </div>
              <p className="text-xs text-zinc-400 font-mono truncate">
                {currentUser.email || t('profile.subtitle')}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="px-3.5 py-2 rounded-xl bg-[#09090b]/80 hover:bg-rose-500/15 border border-zinc-800 hover:border-rose-500/40 text-zinc-300 hover:text-rose-300 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 w-fit"
          >
            <LogOut size={13} />
            <span>{t('nav.logout')}</span>
          </button>
        </div>
      </div>

      {/* Standalone 4-Column Personal KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setSubTab('overview');
            setOverviewReqFilter('all');
          }}
          className="text-left bg-[#111113] border border-zinc-800/90 hover:border-zinc-600 p-4 rounded-2xl flex flex-col justify-between gap-2.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] text-zinc-400 font-mono font-bold uppercase tracking-wider">{t('profile.myRequests')}</p>
            <Layers size={14} className="text-zinc-500 shrink-0" />
          </div>
          <p className="text-2xl font-bold text-white font-mono leading-none">{myStats.total}</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('overview');
            setOverviewReqFilter('available');
          }}
          className="text-left bg-[#111113] border border-zinc-800/90 hover:border-emerald-500/40 p-4 rounded-2xl flex flex-col justify-between gap-2 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] text-zinc-400 font-mono font-bold uppercase tracking-wider">{t('profile.availableRequests')}</p>
            <CheckCircle size={14} className="text-emerald-400 shrink-0" />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-2xl font-bold text-emerald-400 font-mono leading-none">{myStats.available}</p>
              <span className="text-[10px] font-mono text-zinc-400">{myStats.availablePct}%</span>
            </div>
            <div className="w-full h-1 rounded-full bg-zinc-800/90 overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-500"
                style={{ width: `${myStats.availablePct}%` }}
              />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('overview');
            setOverviewReqFilter(myStats.errors > 0 ? 'error' : 'in_progress');
          }}
          className="text-left bg-[#111113] border border-zinc-800/90 hover:border-amber-500/40 p-4 rounded-2xl flex flex-col justify-between gap-2.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] text-zinc-400 font-mono font-bold uppercase tracking-wider">{t('profile.inProgressRequests')}</p>
            <Clock size={14} className="text-amber-400 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-2xl font-bold text-amber-400 font-mono leading-none">{myStats.inProgress}</p>
            {myStats.errors > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[9.5px] font-mono font-bold">
                {myStats.errors} {lang === 'en' ? 'err.' : 'err.'}
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubTab('watchlist');
            setWatchlistViewMode('media');
          }}
          className="text-left bg-[#111113] border border-zinc-800/90 hover:border-zinc-600 p-4 rounded-2xl flex flex-col justify-between gap-2.5 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] text-zinc-400 font-mono font-bold uppercase tracking-wider">
              {lang === 'en' ? 'Saved & Follows' : 'Suivis & Abos'}
            </p>
            <Bookmark size={14} className="text-zinc-400 shrink-0" />
          </div>
          <div className="flex items-baseline gap-2 flex-wrap">
            <p className="text-2xl font-bold text-white font-mono leading-none">{myStats.watchlist}</p>
            <span className="text-[10px] font-mono text-zinc-400">
              {follows.length} {lang === 'en' ? 'follows' : follows.length > 1 ? 'abos' : 'abo'}
            </span>
          </div>
        </button>
      </div>

      {/* Standalone Segmented Tab Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 bg-[#111113] border border-zinc-800/90 rounded-xl p-1.5 w-fit">
        {[
          {
            id: 'overview',
            active: subTab === 'overview',
            label: t('profile.tabOverview'),
            icon: UserIcon,
            onClick: () => setSubTab('overview'),
          },
          {
            id: 'watchlist-media',
            active: subTab === 'watchlist' && watchlistViewMode === 'media',
            label: `${t('profile.tabWatchlist')} (${watchlist.length})`,
            icon: Bookmark,
            onClick: () => {
              setSubTab('watchlist');
              setWatchlistViewMode('media');
            },
          },
          {
            id: 'watchlist-follows',
            active: subTab === 'watchlist' && watchlistViewMode === 'follows',
            label: `${lang === 'en' ? 'Subscriptions' : 'Abonnements'} (${follows.length})`,
            icon: Bell,
            onClick: () => {
              setSubTab('watchlist');
              setWatchlistViewMode('follows');
            },
          },
          {
            id: 'preferences',
            active: subTab === 'preferences',
            label: t('profile.tabPreferences'),
            icon: Sliders,
            onClick: () => setSubTab('preferences'),
          },
        ].map(({ id, active, label, icon: Icon, onClick }) => (
          <button
            key={id}
            type="button"
            onClick={onClick}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              active
                ? 'bg-white text-zinc-950 shadow-sm'
                : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
            }`}
          >
            <Icon size={13} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
          {/* Left 2 cols: My Recent Requests with inline mini-filter */}
          <div className="lg:col-span-2 bg-[#111113] border border-zinc-800/90 rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Layers size={15} className="text-zinc-400" />
                <span>{t('profile.recentMyRequests')}</span>
                <span className="text-[11px] font-mono text-zinc-500">({overviewFilteredRequests.length})</span>
              </h2>
              {myRequests.length > 0 && (
                <button
                  type="button"
                  onClick={onNavigateToRequests}
                  className="text-xs font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer w-fit"
                >
                  <span>{t('profile.viewAllRequests')}</span>
                  <ChevronRight size={13} />
                </button>
              )}
            </div>

            {myRequests.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { id: 'all', label: lang === 'en' ? 'All' : 'Toutes' },
                  { id: 'in_progress', label: lang === 'en' ? 'In progress' : 'En cours' },
                  { id: 'available', label: lang === 'en' ? 'Available' : 'Disponibles' },
                  ...(myStats.errors > 0
                    ? [{ id: 'error' as OverviewReqFilter, label: lang === 'en' ? `Errors (${myStats.errors})` : `Erreurs (${myStats.errors})` }]
                    : []),
                ] as Array<{ id: OverviewReqFilter; label: string }>).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOverviewReqFilter(f.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                      overviewReqFilter === f.id
                        ? f.id === 'error'
                          ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                          : 'bg-zinc-200 text-zinc-950 border-zinc-200'
                        : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}

            {myRequests.length === 0 ? (
              <div className="py-10 text-center space-y-1.5 border border-dashed border-zinc-800 rounded-xl bg-[#09090b]/50">
                <p className="text-sm font-semibold text-zinc-200">{t('profile.noRequests')}</p>
                <p className="text-xs text-zinc-400">{t('profile.noRequestsHint')}</p>
              </div>
            ) : overviewFilteredRequests.length === 0 ? (
              <div className="py-8 text-center space-y-1.5 border border-dashed border-zinc-800 rounded-xl bg-[#09090b]/50">
                <p className="text-xs font-semibold text-zinc-300">
                  {lang === 'en' ? 'No requests in this category.' : 'Aucune demande dans cette catégorie.'}
                </p>
                <button
                  type="button"
                  onClick={() => setOverviewReqFilter('all')}
                  className="text-xs font-semibold text-zinc-400 hover:text-white underline cursor-pointer"
                >
                  {lang === 'en' ? 'Show all' : 'Tout afficher'}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                {overviewFilteredRequests.slice(0, 8).map((req) => (
                  <div
                    key={req.id}
                    onClick={() =>
                      onSelectMedia({
                        id: req.tmdbId ? `${req.type}_${req.tmdbId}` : (req.mediaId || req.id),
                        tmdbId: req.tmdbId,
                        title: req.title,
                        type: req.type,
                        overview: req.overview || '',
                        releaseDate: req.releaseDate || '',
                        rating: 8.0,
                        genres: [],
                        posterUrl: req.posterUrl || '',
                        backdropUrl: req.posterUrl || '',
                        cast: [],
                        creator: '',
                        status: req.status,
                        progress: req.progress,
                      })
                    }
                    className="group flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#09090b] border border-zinc-800/80 hover:border-zinc-600 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-[54px] rounded-lg overflow-hidden skeleton-shimmer border border-zinc-800 shrink-0">
                        {req.posterUrl ? (
                          <img
                            src={getTmdbPosterSrc(req.posterUrl, 'w154')}
                            alt={req.title}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-zinc-500">
                            {req.type === 'movie' ? <Film size={13} /> : <Tv size={13} />}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-zinc-100 group-hover:text-white truncate">{req.title}</p>
                        <p className="text-[10px] font-mono text-zinc-400 mt-0.5">
                          {req.type === 'movie' ? t('common.movie') : t('common.series')}
                          {req.requestedAt ? ` · ${new Date(req.requestedAt).toLocaleDateString(locale)}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {renderStatusPill(req.status, req.progress)}
                      <ChevronRight size={14} className="text-zinc-600 group-hover:text-zinc-300 transition-colors hidden sm:block" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right col: Useful Sidebar (Follows preview + Quick prefs + Compact Permissions) */}
          <div className="space-y-4">
            {/* Recent Subscriptions Preview */}
            <div className="bg-[#111113] border border-zinc-800/90 rounded-2xl p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Bell size={14} className="text-zinc-400" />
                  <span>{lang === 'en' ? 'My subscriptions' : 'Mes abonnements'}</span>
                  <span className="text-[11px] font-mono text-zinc-500">({follows.length})</span>
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setSubTab('watchlist');
                    setWatchlistViewMode('follows');
                  }}
                  className="text-[11px] font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <span>{lang === 'en' ? 'See all' : 'Tout voir'}</span>
                  <ChevronRight size={12} />
                </button>
              </div>

              {follows.length === 0 ? (
                <p className="text-xs text-zinc-400 py-2">
                  {lang === 'en'
                    ? 'Follow actors, studios, broadcasters or sagas to find them here.'
                    : 'Suivez des acteurs, studios, diffuseurs ou sagas pour les retrouver ici.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {follows.slice(0, 5).map((follow) => {
                    const Icon =
                      follow.followType === 'person'
                        ? UserIcon
                        : follow.followType === 'studio'
                        ? Building2
                        : follow.followType === 'network'
                        ? Tv2
                        : follow.followType === 'collection'
                        ? Layers
                        : Tag;
                    return (
                      <button
                        key={`${follow.followType}:${follow.targetId}`}
                        type="button"
                        onClick={() => handleOpenFollow(follow)}
                        className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-xl bg-[#09090b] border border-zinc-800/80 hover:border-zinc-600 transition-colors cursor-pointer text-left group"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className={`w-7 h-7 shrink-0 overflow-hidden bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-500 ${
                            follow.followType === 'person' ? 'rounded-full' : 'rounded-lg'
                          }`}>
                            {follow.imageUrl ? (
                              <img
                                src={follow.imageUrl}
                                alt={follow.name}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Icon size={13} />
                            )}
                          </div>
                          <span className="text-xs font-semibold text-zinc-200 group-hover:text-white truncate">
                            {follow.name}
                          </span>
                        </div>
                        <ChevronRight size={13} className="text-zinc-600 group-hover:text-zinc-300 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Quick Preferences Card */}
            <div className="bg-[#111113] border border-zinc-800/90 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Sliders size={14} className="text-zinc-400" />
                  <span>{t('profile.tabPreferences')}</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setSubTab('preferences')}
                  className="text-[11px] font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-0.5 cursor-pointer"
                >
                  <span>{lang === 'en' ? 'Edit' : 'Modifier'}</span>
                  <ChevronRight size={12} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="px-3 py-2.5 rounded-xl bg-[#09090b] border border-zinc-800/80">
                  <p className="text-[9.5px] font-mono font-bold uppercase text-zinc-500">
                    {lang === 'en' ? 'Language' : 'Langue'}
                  </p>
                  <p className="text-xs font-bold text-white font-mono mt-0.5 uppercase">{lang}</p>
                </div>
                <div className="px-3 py-2.5 rounded-xl bg-[#09090b] border border-zinc-800/80 min-w-0">
                  <p className="text-[9.5px] font-mono font-bold uppercase text-zinc-500">
                    {lang === 'en' ? 'Quality' : 'Qualité'}
                  </p>
                  <p className="text-xs font-bold text-white font-mono mt-0.5 truncate" title={defaultQuality}>
                    {defaultQuality}
                  </p>
                </div>
              </div>
            </div>

            {/* Compact Permissions 2x2 Grid */}
            <div className="bg-[#111113] border border-zinc-800/90 rounded-2xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Shield size={14} className="text-zinc-400" />
                <span>{t('profile.permissionsTitle')}</span>
              </h2>
              <div className="grid grid-cols-2 gap-2">
                {permissionsList.map((perm) => (
                  <div
                    key={perm.key}
                    className={`flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-[11px] font-medium ${
                      perm.active
                        ? 'bg-emerald-500/5 border-emerald-500/25 text-emerald-300'
                        : 'bg-[#09090b] border-zinc-800/80 text-zinc-500'
                    }`}
                  >
                    {perm.active ? (
                      <Check size={12} className="text-emerald-400 shrink-0" />
                    ) : (
                      <X size={12} className="text-zinc-600 shrink-0" />
                    )}
                    <span className="truncate" title={perm.label}>
                      {perm.key === 'canRequest'
                        ? lang === 'en' ? 'Request' : 'Demander'
                        : perm.key === 'canApprove'
                        ? lang === 'en' ? 'Approve' : 'Approuver'
                        : perm.key === 'canReject'
                        ? lang === 'en' ? 'Decline' : 'Refuser'
                        : lang === 'en' ? 'Admin' : 'Admin'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: WATCHLIST & FOLLOWS (no duplicate inner tab bar!) */}
      {subTab === 'watchlist' && (
        <div className="bg-[#111113] border border-zinc-800/90 rounded-2xl p-5 space-y-5">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              {watchlistViewMode === 'media' ? (
                <>
                  <Bookmark size={15} className="text-zinc-400" />
                  <span>{t('profile.watchlistTitle')}</span>
                  <span className="text-[11px] font-mono text-zinc-500">({watchlist.length})</span>
                </>
              ) : (
                <>
                  <Bell size={15} className="text-zinc-400" />
                  <span>{lang === 'en' ? 'My subscriptions' : 'Mes abonnements'}</span>
                  <span className="text-[11px] font-mono text-zinc-500">({follows.length})</span>
                </>
              )}
            </h2>

            {watchlistViewMode === 'media' && watchlist.length > 0 && (
              <button
                type="button"
                onClick={handleClearWatchlist}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer w-fit ${
                  confirmClearWatchlist
                    ? 'bg-rose-500/20 border-rose-500/60 text-rose-200 hover:bg-rose-500/30'
                    : 'bg-[#09090b] hover:bg-rose-500/15 border-zinc-800 hover:border-rose-500/40 text-zinc-400 hover:text-rose-300'
                }`}
              >
                <Trash2 size={12} />
                <span>{confirmClearWatchlist ? t('requests.confirmDelete') : t('profile.clearWatchlist')}</span>
              </button>
            )}
          </div>

          {/* VIEW 2A: MEDIA WATCHLIST */}
          {watchlistViewMode === 'media' && (
            <div className="space-y-4">
              {watchlist.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {([
                      { id: 'all', label: lang === 'en' ? 'All' : 'Tous' },
                      { id: 'movie', label: lang === 'en' ? 'Movies' : 'Films' },
                      { id: 'tv', label: lang === 'en' ? 'Series' : 'Séries' },
                      { id: 'available', label: lang === 'en' ? 'Available' : 'Disponibles' },
                      { id: 'missing', label: lang === 'en' ? 'To request' : 'À demander' },
                    ] as Array<{ id: WatchlistFilter; label: string }>).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setWatchlistFilter(f.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                          watchlistFilter === f.id
                            ? 'bg-zinc-200 text-zinc-950 border-zinc-200'
                            : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>

                  <select
                    value={watchlistSort}
                    onChange={(e) => setWatchlistSort(e.target.value as WatchlistSort)}
                    aria-label={lang === 'en' ? 'Sort watchlist' : 'Trier les suivis'}
                    className="bg-[#09090b] border border-zinc-800 rounded-lg px-2.5 py-1 text-[11px] font-semibold text-zinc-200 focus:outline-none focus:border-zinc-500 cursor-pointer"
                  >
                    <option value="recent">{lang === 'en' ? 'Recently added' : 'Ajout récent'}</option>
                    <option value="rating">{lang === 'en' ? 'Rating' : 'Note'}</option>
                    <option value="year">{lang === 'en' ? 'Year' : 'Année'}</option>
                    <option value="title">{lang === 'en' ? 'Title' : 'Titre'}</option>
                  </select>
                </div>
              )}

              {watchlist.length === 0 ? (
                <div className="py-12 text-center space-y-1.5 border border-dashed border-zinc-800 rounded-xl bg-[#09090b]/50">
                  <p className="text-sm font-semibold text-zinc-200">{t('profile.watchlistEmpty')}</p>
                  <p className="text-xs text-zinc-400">{t('profile.watchlistEmptyHint')}</p>
                </div>
              ) : filteredWatchlist.length === 0 ? (
                <div className="py-10 text-center space-y-1.5 border border-dashed border-zinc-800 rounded-xl bg-[#09090b]/50">
                  <p className="text-sm font-semibold text-zinc-200">
                    {lang === 'en' ? 'No items match this filter.' : 'Aucun titre ne correspond à ce filtre.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setWatchlistFilter('all')}
                    className="text-xs font-semibold text-zinc-400 hover:text-white underline cursor-pointer"
                  >
                    {lang === 'en' ? 'Reset filter' : 'Réinitialiser le filtre'}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                  {filteredWatchlist.map((item) => {
                    const canQuickRequest = !item.status || item.status === 'none' || item.status === 'declined';
                    return (
                      <div
                        key={item.id}
                        onClick={() => onSelectMedia(item)}
                        className="group flex flex-col gap-1.5 cursor-pointer"
                      >
                        <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-[#09090b] border border-zinc-800 group-hover:border-zinc-500 transition-colors">
                          {item.posterUrl ? (
                            <img
                              src={getTmdbPosterSrc(item.posterUrl, 'w342')}
                              srcSet={getTmdbPosterSrcSet(item.posterUrl)}
                              sizes={POSTER_SIZES}
                              alt={item.title}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-zinc-600 gap-1.5 p-2 text-center">
                              {item.type === 'movie' ? <Film size={24} /> : <Tv size={24} />}
                              <span className="text-[10px] font-mono">
                                {lang === 'en' ? 'No poster' : 'Affiche indisponible'}
                              </span>
                            </div>
                          )}

                          <span className="absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded text-[9px] uppercase font-mono font-bold bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700">
                            {item.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                          </span>

                          {/* Unified Status Badge (top-right, matching all catalog pages) */}
                          <StatusDot status={item.status} className="absolute top-2 right-2 z-20" />

                          {/* Remove button (always accessible on touchscreens) */}
                          <button
                            type="button"
                            onClick={(e) => handleRemoveWatchlistItem(e, item)}
                            title={t('profile.removeFromWatchlist')}
                            aria-label={t('profile.removeFromWatchlist')}
                            className="absolute bottom-2 right-2 z-30 p-1.5 rounded-lg bg-black/85 hover:bg-rose-500/90 border border-zinc-700 text-zinc-200 hover:text-white opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
                          >
                            <X size={11} />
                          </button>

                          {canQuickRequest && (
                            <div className="absolute inset-x-0 bottom-0 p-2 pr-10 bg-gradient-to-t from-black/95 via-black/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity z-20">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectMedia(item);
                                }}
                                className="w-full py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <Plus size={12} strokeWidth={2.5} />
                                <span>{lang === 'en' ? 'Request' : 'Demander'}</span>
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="px-0.5 space-y-0.5">
                          <p className="text-xs font-semibold text-zinc-100 line-clamp-2 leading-tight group-hover:text-white">
                            {item.title}
                          </p>
                          <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono">
                            <span>{item.releaseDate ? item.releaseDate.substring(0, 4) : '—'}</span>
                            {item.rating > 0 && (
                              <span className="text-amber-400 inline-flex items-center gap-0.5">
                                <Star size={9} className="fill-amber-400 text-amber-400" />
                                {item.rating.toFixed(1)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* VIEW 2B: ENTITY SUBSCRIPTIONS + PERSONALIZED FEED */}
          {watchlistViewMode === 'follows' && (
            <div className="space-y-6">
              {follows.length > 0 && (loadingFeed || followsFeed.length > 0) && (
                <div className="space-y-3 pb-5 border-b border-zinc-800/80">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-zinc-300 flex items-center gap-2">
                      <Bell size={13} className="text-emerald-400" />
                      <span>{lang === 'en' ? 'From your subscriptions' : 'Nouveautés de vos abonnements'}</span>
                      {!loadingFeed && (
                        <span className="text-zinc-500">({Math.min(12, followsFeed.length)})</span>
                      )}
                    </h3>
                  </div>

                  {loadingFeed ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <div key={idx} className="aspect-[2/3] rounded-xl skeleton-shimmer border border-zinc-800/80" />
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                      {followsFeed.slice(0, 12).map((item) => (
                        <div
                          key={`${item.type}:${item.id}`}
                          onClick={() => onSelectMedia(item)}
                          className="group flex flex-col gap-1.5 cursor-pointer"
                        >
                          <div className="relative aspect-[2/3] rounded-xl overflow-hidden bg-[#09090b] border border-zinc-800 group-hover:border-zinc-500 transition-colors">
                            {item.posterUrl ? (
                              <img
                                src={getTmdbPosterSrc(item.posterUrl, 'w342')}
                                srcSet={getTmdbPosterSrcSet(item.posterUrl)}
                                sizes={POSTER_SIZES}
                                alt={item.title}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex flex-col items-center justify-center text-zinc-600 gap-1 p-2 text-center">
                                {item.type === 'movie' ? <Film size={20} /> : <Tv size={20} />}
                              </div>
                            )}
                            <StatusDot status={item.status} className="absolute top-2 right-2 z-20" />
                            {item.followedSource?.name && (
                              <span className="absolute bottom-2 left-2 right-2 z-20 px-1.5 py-0.5 rounded bg-black/85 backdrop-blur-md border border-zinc-700 text-[9.5px] font-mono font-semibold text-zinc-200 truncate w-fit max-w-[calc(100%-16px)]">
                                {item.followedSource.name}
                              </span>
                            )}
                          </div>
                          <div className="px-0.5 space-y-0.5">
                            <p className="text-xs font-semibold text-zinc-100 group-hover:text-white line-clamp-2 leading-tight">
                              {item.title}
                            </p>
                            <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono">
                              <span>{item.releaseDate ? item.releaseDate.slice(0, 4) : '—'}</span>
                              {item.rating > 0 && (
                                <span className="text-amber-400 inline-flex items-center gap-0.5">
                                  <Star size={9} className="fill-amber-400 text-amber-400" />
                                  {item.rating.toFixed(1)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {follows.length === 0 ? (
                <div className="py-12 px-4 text-center space-y-2 border border-dashed border-zinc-800 rounded-xl bg-[#09090b]/50">
                  <div className="w-10 h-10 rounded-xl bg-[#111113] border border-zinc-800 text-zinc-400 flex items-center justify-center mx-auto">
                    <Bell size={18} />
                  </div>
                  <p className="text-sm font-semibold text-zinc-200">
                    {lang === 'en' ? 'No subscriptions yet' : 'Aucun abonnement pour le moment'}
                  </p>
                  <p className="text-xs text-zinc-400 max-w-md mx-auto">
                    {lang === 'en'
                      ? 'Click Follow on an actor, studio, broadcaster, saga or genre page to find them here.'
                      : 'Cliquez sur « Suivre » sur la page d’un acteur, studio, diffuseur, saga ou genre pour les retrouver ici.'}
                  </p>
                </div>
              ) : (
                ([
                  { type: 'person' as FollowType, title: lang === 'en' ? 'Actors & Directors' : 'Acteurs & Réalisateurs', icon: UserIcon },
                  { type: 'studio' as FollowType, title: lang === 'en' ? 'Studios' : 'Studios', icon: Building2 },
                  { type: 'network' as FollowType, title: lang === 'en' ? 'Broadcasters' : 'Diffuseurs', icon: Tv2 },
                  { type: 'collection' as FollowType, title: lang === 'en' ? 'Sagas' : 'Sagas', icon: Layers },
                  { type: 'genre' as FollowType, title: lang === 'en' ? 'Genres' : 'Genres', icon: Tag },
                ] as Array<{ type: FollowType; title: string; icon: any }>)
                  .filter((group) => groupedFollows[group.type].length > 0)
                  .map(({ type, title, icon: Icon }) => (
                    <div key={type} className="space-y-2.5">
                      <h3 className="text-xs font-mono font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
                        <Icon size={13} className="text-zinc-500" />
                        <span>{title}</span>
                        <span className="text-zinc-500">({groupedFollows[type].length})</span>
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {groupedFollows[type].map((follow) => (
                          <div
                            key={`${follow.followType}:${follow.targetId}`}
                            onClick={() => handleOpenFollow(follow)}
                            className="group flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#09090b] border border-zinc-800/90 hover:border-zinc-600 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`shrink-0 overflow-hidden bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-500 ${
                                type === 'person' ? 'w-10 h-10 rounded-full' : type === 'collection' ? 'w-8 h-11 rounded-md' : 'w-10 h-10 rounded-lg'
                              }`}>
                                {follow.imageUrl ? (
                                  <img
                                    src={follow.imageUrl}
                                    alt={follow.name}
                                    loading="lazy"
                                    decoding="async"
                                    referrerPolicy="no-referrer"
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Icon size={16} />
                                )}
                              </div>
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-zinc-100 group-hover:text-white truncate">
                                  {follow.name}
                                </p>
                                <p className="text-[10px] font-mono text-zinc-500 mt-0.5">
                                  {follow.addedAt ? new Date(follow.addedAt).toLocaleDateString(locale) : ''}
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={(e) => handleUnfollow(e, follow)}
                              title={lang === 'en' ? `Unfollow ${follow.name}` : `Ne plus suivre ${follow.name}`}
                              className="p-1.5 rounded-lg bg-[#111113] hover:bg-rose-500/20 border border-zinc-800 hover:border-rose-500/40 text-zinc-400 hover:text-rose-300 transition-colors cursor-pointer shrink-0"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PREFERENCES */}
      {subTab === 'preferences' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Language & Quality Preferences */}
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5">
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Globe size={15} className="text-zinc-400" />
                <h2 className="text-sm font-bold text-white">{t('profile.languagePrefTitle')}</h2>
              </div>
              <p className="text-xs text-zinc-400">{t('profile.languagePrefDesc')}</p>
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                {(['fr', 'en'] as const).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLang(code)}
                    className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                      lang === code
                        ? 'bg-white text-zinc-950 border-white'
                        : 'bg-[#09090b] text-zinc-300 border-zinc-800 hover:border-zinc-600'
                    }`}
                  >
                    <span>{code === 'fr' ? t('profile.french') : t('profile.english')}</span>
                    <span className={`font-mono text-[10px] uppercase px-1.5 py-0.5 rounded ${
                      lang === code ? 'bg-zinc-900 text-white' : 'bg-zinc-800 text-zinc-400'
                    }`}>
                      {code}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t border-zinc-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sliders size={15} className="text-zinc-400" />
                  <h2 className="text-sm font-bold text-white">{t('profile.defaultQualityTitle')}</h2>
                </div>
                {savedNotice && (
                  <span className="text-[11px] font-mono text-emerald-400 flex items-center gap-1">
                    <Check size={12} /> {t('profile.saved')}
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">{t('profile.defaultQualityDesc')}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                {loadingProfiles && detectedProfiles.length === 0 ? (
                  <span className="text-xs font-mono text-zinc-400">Radarr / Sonarr…</span>
                ) : (
                  (detectedProfiles.length > 0
                    ? detectedProfiles
                    : QUALITY_PRESETS.map((name) => ({ name, services: [] as Array<'Radarr' | 'Sonarr'> }))
                  ).map((profile) => (
                    <button
                      key={profile.name}
                      type="button"
                      onClick={() => handleQualityChange(profile.name)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-mono font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                        defaultQuality === profile.name
                          ? 'bg-white text-zinc-950 border-white'
                          : 'bg-[#09090b] text-zinc-300 border-zinc-800 hover:border-zinc-600'
                      }`}
                    >
                      <span>{profile.name}</span>
                      {profile.services.length > 0 && (
                        <span className={`text-[9px] px-1 py-0.2 rounded ${
                          defaultQuality === profile.name
                            ? 'bg-zinc-900/15 text-zinc-700'
                            : 'bg-zinc-800 text-zinc-400'
                        }`}>
                          {profile.services.join(' · ')}
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Account Info Card */}
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <UserIcon size={15} className="text-zinc-400" />
              <span>{t('profile.accountInfoTitle')}</span>
            </h2>
            <div className="divide-y divide-zinc-800/70 text-xs">
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-zinc-400 font-mono uppercase text-[10px] font-bold">{t('profile.accountUsername')}</span>
                <span className="text-white font-semibold">{currentUser.username}</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-zinc-400 font-mono uppercase text-[10px] font-bold">{t('profile.accountEmail')}</span>
                <span className="text-zinc-200 font-mono">{currentUser.email || '—'}</span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-zinc-400 font-mono uppercase text-[10px] font-bold">{t('profile.accountRole')}</span>
                <span className="text-zinc-200 font-semibold">
                  {currentUser.role === 'admin' ? t('nav.admin') : t('nav.member')}
                </span>
              </div>
              <div className="py-2.5 flex items-center justify-between">
                <span className="text-zinc-400 font-mono uppercase text-[10px] font-bold">{t('profile.accountAuth')}</span>
                <span className="text-emerald-400 font-mono">{t('profile.jellyfinAuth')}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
