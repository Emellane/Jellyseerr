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
  Star
} from 'lucide-react';
import { MediaItem, MediaRequest, User as UserType } from '../types';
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

interface ProfileViewProps {
  currentUser: UserType;
  requests: MediaRequest[];
  defaultQuality: string;
  initialSubTab?: ProfileTab;
  onChangeDefaultQuality: (quality: string) => void;
  onSelectMedia: (media: MediaItem) => void;
  onNavigateToRequests: () => void;
  onLogout: () => void;
}

type ProfileTab = 'overview' | 'watchlist' | 'preferences';

const QUALITY_PRESETS = ['HD-1080p', 'Ultra-HD 4K', 'HD-720p', 'Any'];

export const ProfileView: React.FC<ProfileViewProps> = ({
  currentUser,
  requests,
  defaultQuality,
  initialSubTab = 'overview',
  onChangeDefaultQuality,
  onSelectMedia,
  onNavigateToRequests,
  onLogout,
}) => {
  const { t, lang, setLang, locale } = useI18n();
  const [subTab, setSubTab] = useState<ProfileTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [watchlist, setWatchlist] = useState<MediaItem[]>([]);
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
    return {
      total: myRequests.length,
      available,
      inProgress,
      watchlist: watchlist.length,
    };
  }, [myRequests, watchlist]);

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

  const renderStatusPill = (status: string, progress?: number) => {
    switch (status) {
      case 'available':
        return (
          <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-mono font-bold text-[10px] inline-flex items-center gap-1">
            <CheckCircle size={11} className="text-emerald-400" />
            <span>{t('status.available')}</span>
          </span>
        );
      case 'partially_available':
        return (
          <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300 font-mono font-bold text-[10px] inline-flex items-center gap-1">
            <Clock size={11} className="text-amber-400" />
            <span>{t('status.partial')}</span>
          </span>
        );
      case 'downloading':
        return (
          <span className="px-2 py-0.5 rounded-md bg-blue-500/15 border border-blue-500/35 text-blue-300 font-mono font-bold text-[10px] inline-flex items-center gap-1">
            <Download size={11} className="text-blue-400" />
            <span>{t('status.downloading')} {progress ? `${progress}%` : ''}</span>
          </span>
        );
      case 'error':
        return (
          <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300 font-mono font-bold text-[10px] inline-flex items-center gap-1">
            <AlertTriangle size={11} className="text-amber-400" />
            <span>{t('status.error')}</span>
          </span>
        );
      case 'pending':
        return (
          <span className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300 font-mono font-bold text-[10px] inline-flex items-center gap-1">
            <Clock size={11} className="text-amber-400" />
            <span>{t('status.pending')}</span>
          </span>
        );
      case 'declined':
        return (
          <span className="px-2 py-0.5 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-300 font-mono font-bold text-[10px] inline-flex items-center gap-1">
            <X size={11} className="text-rose-400" />
            <span>{t('status.declined')}</span>
          </span>
        );
      default:
        return (
          <span className="px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700 text-zinc-200 font-mono font-bold text-[10px] inline-flex items-center gap-1">
            <Check size={11} />
            <span>{t('status.approved')}</span>
          </span>
        );
    }
  };

  const permissionsList = [
    { key: 'canRequest', label: t('profile.permRequest'), active: Boolean(currentUser.permissions?.canRequest) },
    { key: 'canApprove', label: t('profile.permApprove'), active: Boolean(currentUser.permissions?.canApprove) },
    { key: 'canReject', label: t('profile.permReject'), active: Boolean(currentUser.permissions?.canReject) },
    { key: 'canManageSettings', label: t('profile.permManageSettings'), active: Boolean(currentUser.permissions?.canManageSettings) },
  ];

  return (
    <div className="space-y-5 text-left pb-12">
      {/* Profile Hero Header */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 sm:p-6 space-y-5 shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className="h-14 w-14 sm:h-16 sm:w-16 rounded-2xl bg-zinc-900 border border-zinc-700 text-white flex items-center justify-center font-black text-2xl uppercase shrink-0 shadow-inner">
              {currentUser.username?.[0] || 'U'}
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2.5 flex-wrap">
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
              <p className="text-xs text-zinc-400 truncate">
                {currentUser.email || t('profile.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onLogout}
              className="px-3.5 py-2 rounded-xl bg-[#09090b] hover:bg-rose-500/15 border border-zinc-800 hover:border-rose-500/40 text-zinc-300 hover:text-rose-300 text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut size={13} />
              <span>{t('nav.logout')}</span>
            </button>
          </div>
        </div>

        {/* 4-Column Personal KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <button
            type="button"
            onClick={() => setSubTab('overview')}
            className="text-left bg-[#09090b] border border-zinc-800/90 hover:border-zinc-700 p-3.5 rounded-xl flex items-center justify-between transition-colors cursor-pointer"
          >
            <div>
              <p className="text-[10px] text-zinc-400 font-mono font-bold uppercase tracking-wider">{t('profile.myRequests')}</p>
              <p className="text-xl font-bold text-white font-mono mt-0.5">{myStats.total}</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-300 flex items-center justify-center">
              <Layers size={15} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('overview')}
            className="text-left bg-[#09090b] border border-zinc-800/90 hover:border-zinc-700 p-3.5 rounded-xl flex items-center justify-between transition-colors cursor-pointer"
          >
            <div>
              <p className="text-[10px] text-zinc-400 font-mono font-bold uppercase tracking-wider">{t('profile.availableRequests')}</p>
              <p className="text-xl font-bold text-emerald-400 font-mono mt-0.5">{myStats.available}</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center">
              <CheckCircle size={15} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('overview')}
            className="text-left bg-[#09090b] border border-zinc-800/90 hover:border-zinc-700 p-3.5 rounded-xl flex items-center justify-between transition-colors cursor-pointer"
          >
            <div>
              <p className="text-[10px] text-zinc-400 font-mono font-bold uppercase tracking-wider">{t('profile.inProgressRequests')}</p>
              <p className="text-xl font-bold text-amber-400 font-mono mt-0.5">{myStats.inProgress}</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center">
              <Clock size={15} />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('watchlist')}
            className="text-left bg-[#09090b] border border-zinc-800/90 hover:border-zinc-700 p-3.5 rounded-xl flex items-center justify-between transition-colors cursor-pointer"
          >
            <div>
              <p className="text-[10px] text-zinc-400 font-mono font-bold uppercase tracking-wider">{t('profile.watchlistCount')}</p>
              <p className="text-xl font-bold text-white font-mono mt-0.5">{myStats.watchlist}</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-300 flex items-center justify-center">
              <Bookmark size={15} />
            </div>
          </button>
        </div>

        {/* Profile Sub-Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-zinc-800/80">
          {[
            { id: 'overview' as ProfileTab, label: t('profile.tabOverview'), icon: UserIcon },
            { id: 'watchlist' as ProfileTab, label: `${t('profile.tabWatchlist')} (${watchlist.length})`, icon: Bookmark },
            { id: 'preferences' as ProfileTab, label: t('profile.tabPreferences'), icon: Sliders },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer border ${
                subTab === id
                  ? 'bg-white text-zinc-950 border-white'
                  : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
              }`}
            >
              <Icon size={13} />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: OVERVIEW */}
      {subTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Left 2 cols: My Recent Requests */}
          <div className="lg:col-span-2 bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Layers size={15} className="text-zinc-400" />
                <span>{t('profile.recentMyRequests')}</span>
              </h2>
              {myRequests.length > 0 && (
                <button
                  type="button"
                  onClick={onNavigateToRequests}
                  className="text-xs font-semibold text-zinc-400 hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <span>{t('profile.viewAllRequests')}</span>
                  <ChevronRight size={13} />
                </button>
              )}
            </div>

            {myRequests.length === 0 ? (
              <div className="py-10 text-center space-y-1.5 border border-dashed border-zinc-800 rounded-xl bg-[#09090b]/50">
                <p className="text-sm font-semibold text-zinc-200">{t('profile.noRequests')}</p>
                <p className="text-xs text-zinc-400">{t('profile.noRequestsHint')}</p>
              </div>
            ) : (
              <div className="space-y-2">
                {myRequests.slice(0, 8).map((req) => (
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
                    className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#09090b] border border-zinc-800/80 hover:border-zinc-600 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-[54px] rounded-md overflow-hidden skeleton-shimmer border border-zinc-800 shrink-0">
                        {req.posterUrl ? (
                          <img
                            src={getTmdbPosterSrc(req.posterUrl, 'w154')}
                            alt={req.title}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-zinc-400">
                            {req.type === 'movie' ? <Film size={13} /> : <Tv size={13} />}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{req.title}</p>
                        <p className="text-[10px] font-mono text-zinc-400 mt-0.5">
                          {req.type === 'movie' ? t('common.movie') : t('common.series')}
                          {req.requestedAt ? ` · ${new Date(req.requestedAt).toLocaleDateString(locale)}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0">
                      {renderStatusPill(req.status, req.progress)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right col: Permissions & Account Summary */}
          <div className="space-y-4">
            <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-3.5">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Shield size={15} className="text-zinc-400" />
                <span>{t('profile.permissionsTitle')}</span>
              </h2>
              <div className="space-y-2">
                {permissionsList.map((perm) => (
                  <div
                    key={perm.key}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#09090b] border border-zinc-800/80 text-xs"
                  >
                    <span className="text-zinc-300 font-medium">{perm.label}</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                      perm.active
                        ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                        : 'bg-zinc-900 text-zinc-400 border border-zinc-800'
                    }`}>
                      {perm.active ? t('profile.allowed') : t('profile.restricted')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: WATCHLIST */}
      {subTab === 'watchlist' && (
        <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Bookmark size={15} className="text-zinc-400" />
              <span>{t('profile.watchlistTitle')}</span>
              <span className="text-[11px] font-mono text-zinc-400">({watchlist.length})</span>
            </h2>
            {watchlist.length > 0 && (
              <button
                type="button"
                onClick={handleClearWatchlist}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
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

          {watchlist.length === 0 ? (
            <div className="py-12 text-center space-y-1.5 border border-dashed border-zinc-800 rounded-xl bg-[#09090b]/50">
              <p className="text-sm font-semibold text-zinc-200">{t('profile.watchlistEmpty')}</p>
              <p className="text-xs text-zinc-400">{t('profile.watchlistEmptyHint')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
              {watchlist.map((item) => (
                <div
                  key={item.id}
                  onClick={() => onSelectMedia(item)}
                  className="group relative aspect-[2/3] rounded-xl overflow-hidden skeleton-shimmer border border-zinc-800 hover:border-zinc-500 cursor-pointer transition-colors"
                >
                  <img
                    src={getTmdbPosterSrc(item.posterUrl, 'w342')}
                    srcSet={getTmdbPosterSrcSet(item.posterUrl)}
                    sizes={POSTER_SIZES}
                    alt={item.title}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded text-[9px] uppercase font-mono font-bold bg-black/80 backdrop-blur-md text-zinc-100 border border-zinc-700">
                    {item.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => handleRemoveWatchlistItem(e, item)}
                    title={t('profile.removeFromWatchlist')}
                    className="absolute top-2 right-2 z-30 p-1.5 rounded-lg bg-black/80 hover:bg-rose-500/80 border border-zinc-700 text-zinc-200 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <X size={11} />
                  </button>

                  <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-2.5 flex flex-col justify-end z-10">
                    <p className="text-xs font-bold text-white line-clamp-2 leading-tight">{item.title}</p>
                    <div className="flex items-center justify-between text-[10px] text-zinc-300 font-mono mt-1">
                      <span>{item.releaseDate ? item.releaseDate.substring(0, 4) : ''}</span>
                      {item.rating > 0 && (
                        <span className="text-amber-400 inline-flex items-center gap-0.5">
                          <Star size={10} className="fill-amber-400 text-amber-400" />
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
