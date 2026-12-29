import React, { useState, useMemo, useEffect } from 'react';
import {
  Layers,
  Clock,
  Database,
  CheckCircle,
  Search,
  ListRestart,
  User,
  Check,
  X,
  ThumbsUp,
  RefreshCw,
  Trash2,
  Film,
  Tv,
  HardDrive,
  Download,
  ChevronDown,
  ChevronUp,
  Folder,
  AlertTriangle,
  ArrowUpDown,
  RotateCcw
} from 'lucide-react';
import { MediaItem, MediaRequest, DashboardStats, User as UserType } from '../types';
import { DiskSpaceStatsCard } from './DiskSpaceStatsCard';
import { useI18n } from '../i18n';
import { getTmdbPosterSrc } from '../utils/imagePerf';

interface RequestsViewProps {
  requests: MediaRequest[];
  stats: DashboardStats;
  currentUser: UserType | null;
  syncingId: string | null;
  downloadsCount: number;
  onApprove: (id: string) => void;
  onDelete: (id: string) => void;
  onSync: (id: string) => void;
  onUpdateSeasonStatus: (reqId: string, seasonNumber: number, status: 'approved' | 'declined') => void;
  movieFolders?: Array<{ id?: number | string; path: string; freeSpace?: number }>;
  tvFolders?: Array<{ id?: number | string; path: string; freeSpace?: number }>;
  onUpdateRootFolder?: (id: string, newRootFolder: string) => Promise<void> | void;
  onSelectMedia: (media: MediaItem) => void;
  onNavigateToDownloads?: () => void;
}

type StatusFilter = 'all' | 'pending' | 'approved' | 'downloading' | 'error' | 'available' | 'declined';
type SortMode = 'newest' | 'oldest' | 'title' | 'status';

const STATUS_SORT_WEIGHT: Record<string, number> = {
  error: 0,
  pending: 1,
  downloading: 2,
  approved: 3,
  requested: 3,
  partially_available: 4,
  available: 5,
  declined: 6,
};

const PAGE_SIZE = 20;

export const RequestsView: React.FC<RequestsViewProps> = ({
  requests,
  stats,
  currentUser,
  syncingId,
  downloadsCount,
  onApprove,
  onDelete,
  onSync,
  onUpdateSeasonStatus,
  movieFolders = [],
  tvFolders = [],
  onUpdateRootFolder,
  onSelectMedia,
  onNavigateToDownloads
}) => {
  const { t, lang, locale } = useI18n();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'movie' | 'tv'>('all');
  const [mineOnly, setMineOnly] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [searchQuery, setSearchQuery] = useState('');
  const [showDiskSpace, setShowDiskSpace] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [updatingFolderId, setUpdatingFolderId] = useState<string | null>(null);

  const isAdmin = Boolean(
    currentUser && (currentUser.role === 'admin' || currentUser.permissions?.canManageSettings)
  );
  const canApprove = Boolean(isAdmin || currentUser?.permissions?.canApprove);

  // Auto-clear delete confirmation after 3.5s
  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = setTimeout(() => setConfirmDeleteId(null), 3500);
    return () => clearTimeout(timer);
  }, [confirmDeleteId]);

  // Reset visible pagination when filters change
  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [statusFilter, typeFilter, mineOnly, sortMode, searchQuery]);

  const counts = useMemo(() => ({
    all: requests.length,
    pending: requests.filter(r => r.status === 'pending').length,
    approved: requests.filter(r => r.status === 'approved' || r.status === 'requested').length,
    downloading: requests.filter(r => r.status === 'downloading').length,
    error: requests.filter(r => r.status === 'error').length,
    available: requests.filter(r => r.status === 'available' || r.status === 'partially_available').length,
    declined: requests.filter(r => r.status === 'declined').length,
  }), [requests]);

  const getRequesterName = (req: MediaRequest) => {
    if (typeof req.requestedBy === 'object' && req.requestedBy) {
      const rb = req.requestedBy as any;
      return rb.userName || rb.username || (rb.email ? String(rb.email).split('@')[0] : 'Admin');
    }
    return typeof req.requestedBy === 'string' ? (req.requestedBy.split('@')[0] || req.requestedBy) : 'Admin';
  };

  const isMyRequest = (req: MediaRequest) => {
    if (!currentUser) return false;
    const me = [currentUser.id, currentUser.username, currentUser.email]
      .filter(Boolean)
      .map((v) => String(v).toLowerCase());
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
  };

  const filteredRequests = useMemo(() => {
    const list = requests.filter((req) => {
      if (statusFilter !== 'all') {
        if (statusFilter === 'available') {
          if (req.status !== 'available' && req.status !== 'partially_available') return false;
        } else if (statusFilter === 'approved') {
          if (req.status !== 'approved' && req.status !== 'requested') return false;
        } else if (req.status !== statusFilter) {
          return false;
        }
      }
      if (typeFilter !== 'all' && req.type !== typeFilter) return false;
      if (mineOnly && !isMyRequest(req)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const reqUserStr = getRequesterName(req);
        const matchTitle = (req.title || '').toLowerCase().includes(q);
        const matchUser = reqUserStr.toLowerCase().includes(q);
        if (!matchTitle && !matchUser) return false;
      }
      return true;
    });

    return list.slice().sort((a, b) => {
      if (sortMode === 'oldest') {
        return new Date(a.requestedAt || 0).getTime() - new Date(b.requestedAt || 0).getTime();
      }
      if (sortMode === 'title') {
        return (a.title || '').localeCompare(b.title || '', locale);
      }
      if (sortMode === 'status') {
        const diff = (STATUS_SORT_WEIGHT[a.status] ?? 9) - (STATUS_SORT_WEIGHT[b.status] ?? 9);
        if (diff !== 0) return diff;
      }
      return new Date(b.requestedAt || 0).getTime() - new Date(a.requestedAt || 0).getTime();
    });
  }, [requests, statusFilter, typeFilter, mineOnly, sortMode, searchQuery, locale, currentUser]);

  const visibleRequests = filteredRequests.slice(0, visibleLimit);
  const hasActiveFilters = statusFilter !== 'all' || typeFilter !== 'all' || mineOnly || searchQuery.trim().length > 0;

  const resetFilters = () => {
    setStatusFilter('all');
    setTypeFilter('all');
    setMineOnly(false);
    setSearchQuery('');
  };

  const formatRelativeTime = (isoDate?: string) => {
    if (!isoDate) return '';
    const date = new Date(isoDate);
    if (isNaN(date.getTime())) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (diffSec < 60) return lang === 'en' ? 'Just now' : "À l'instant";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return lang === 'en' ? `${diffMin}m ago` : `il y a ${diffMin} min`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return lang === 'en' ? `${diffHr}h ago` : `il y a ${diffHr} h`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays === 1) return lang === 'en' ? 'Yesterday' : 'Hier';
    if (diffDays < 30) return lang === 'en' ? `${diffDays}d ago` : `il y a ${diffDays} j`;
    return date.toLocaleDateString(locale);
  };

  const getStatusAccentBorder = (status: string) => {
    switch (status) {
      case 'available':
      case 'partially_available':
        return 'border-l-emerald-500';
      case 'downloading':
        return 'border-l-blue-500';
      case 'pending':
      case 'error':
        return 'border-l-amber-500';
      case 'declined':
        return 'border-l-rose-500';
      default:
        return 'border-l-zinc-500';
    }
  };

  const renderStatusBadge = (status: string, progress?: number) => {
    switch (status) {
      case 'available':
        return (
          <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <CheckCircle size={12} className="text-emerald-400 shrink-0" />
            <span>{t('status.available')}</span>
          </span>
        );
      case 'partially_available':
        return (
          <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <CheckCircle size={12} className="text-emerald-400 shrink-0" />
            <span>{t('status.partial')}</span>
          </span>
        );
      case 'error':
        return (
          <span className="px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <AlertTriangle size={12} className="text-amber-400 shrink-0" />
            <span>{t('status.error')} {progress ? `${progress}%` : ''}</span>
          </span>
        );
      case 'pending':
        return (
          <span className="px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <Clock size={12} className="text-amber-400 shrink-0" />
            <span>{t('status.pending')}</span>
          </span>
        );
      case 'requested':
      case 'approved':
        return (
          <span className="px-2.5 py-1 rounded-md bg-zinc-800 border border-zinc-700 text-zinc-100 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <Check size={12} className="text-white shrink-0" />
            <span>{t('status.approved')}</span>
          </span>
        );
      case 'downloading':
        return (
          <span className="px-2.5 py-1 rounded-md bg-blue-500/15 border border-blue-500/35 text-blue-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <Download size={12} className="text-blue-400 animate-bounce shrink-0" />
            <span>{t('status.downloading')} {progress ? `${progress}%` : ''}</span>
          </span>
        );
      case 'declined':
        return (
          <span className="px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <X size={12} className="text-rose-400 shrink-0" />
            <span>{t('status.declined')}</span>
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 font-mono font-bold text-[11px]">
            {status}
          </span>
        );
    }
  };

  return (
    <div className="space-y-5 text-left">
      {/* Unified Header, Interactive KPIs & Filter Toolbar Panel */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5 shadow-xl">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                {t('requests.title')}
              </h2>
              <span className="text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                Jellyfin · Radarr · Sonarr
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {t('requests.subtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              onClick={() => setShowDiskSpace(!showDiskSpace)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-all cursor-pointer ${
                showDiskSpace
                  ? 'bg-zinc-800 text-white border-zinc-600'
                  : 'bg-[#09090b] hover:bg-zinc-900 text-zinc-300 border-zinc-800'
              }`}
            >
              <HardDrive size={13} />
              <span>{t('requests.diskSpace')}</span>
              {showDiskSpace ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>

            {onNavigateToDownloads && (
              <button
                onClick={onNavigateToDownloads}
                className="px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 text-zinc-200 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <Download size={13} />
                <span>{t('nav.downloads')}</span>
                {downloadsCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-white text-zinc-950 font-mono text-[10px] font-bold">
                    {downloadsCount}
                  </span>
                )}
              </button>
            )}

            <div className="flex items-center gap-1.5 text-[10px] text-emerald-400 font-mono bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1.5 rounded-lg">
              <span className="relative flex h-1.5 w-1.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500"></span>
              </span>
              <span>{t('requests.autoSync')}</span>
            </div>
          </div>
        </div>

        {/* 4-Column Interactive KPI Strip (click to filter) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          {[
            {
              key: 'all' as StatusFilter,
              label: t('requests.total'),
              value: stats.totalRequests || counts.all,
              valueColor: 'text-white',
              iconBg: 'bg-[#111113] border-zinc-800 text-zinc-300',
              Icon: Layers,
            },
            {
              key: 'pending' as StatusFilter,
              label: t('requests.pending'),
              value: stats.pendingRequests ?? counts.pending,
              valueColor: 'text-amber-400',
              iconBg: 'bg-amber-500/10 border-amber-500/20 text-amber-400',
              Icon: Clock,
            },
            {
              key: 'approved' as StatusFilter,
              label: t('requests.approvedInProgress'),
              value: counts.approved + counts.downloading,
              valueColor: 'text-white',
              iconBg: 'bg-[#111113] border-zinc-800 text-zinc-300',
              Icon: Database,
            },
            {
              key: 'available' as StatusFilter,
              label: t('requests.importedAvailable'),
              value: counts.available,
              valueColor: 'text-emerald-400',
              iconBg: 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400',
              Icon: CheckCircle,
            },
          ].map(({ key, label, value, valueColor, iconBg, Icon }) => {
            const active = statusFilter === key && key !== 'all';
            return (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(statusFilter === key ? 'all' : key)}
                className={`text-left bg-[#09090b] border p-3.5 rounded-xl flex items-center justify-between transition-all cursor-pointer ${
                  active
                    ? 'border-zinc-500 ring-1 ring-zinc-500/40 bg-zinc-900/50'
                    : 'border-zinc-800/90 hover:border-zinc-700'
                }`}
              >
                <div>
                  <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{label}</p>
                  <p className={`text-xl font-bold font-mono mt-0.5 ${valueColor}`}>{value}</p>
                </div>
                <div className={`h-8 w-8 rounded-lg border flex items-center justify-center shrink-0 ${iconBg}`}>
                  <Icon size={15} />
                </div>
              </button>
            );
          })}
        </div>

        {/* Filter, Sort & Search Toolbar */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { key: 'all', label: t('requests.filterAll'), count: counts.all },
              { key: 'pending', label: t('requests.filterPending'), count: counts.pending },
              { key: 'approved', label: t('requests.filterApproved'), count: counts.approved },
              ...(counts.downloading > 0 ? [{ key: 'downloading', label: t('requests.filterDownloading'), count: counts.downloading }] : []),
              ...(counts.error > 0 ? [{ key: 'error', label: t('requests.filterError'), count: counts.error }] : []),
              { key: 'available', label: t('requests.filterAvailable'), count: counts.available },
              ...(counts.declined > 0 ? [{ key: 'declined', label: t('requests.filterDeclined'), count: counts.declined }] : []),
            ].map((tab) => (
              <button
                key={tab.key}
                onClick={() => setStatusFilter(tab.key as StatusFilter)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer border ${
                  statusFilter === tab.key
                    ? 'bg-white text-zinc-950 border-white'
                    : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold ${
                  statusFilter === tab.key ? 'bg-zinc-900 text-white' : 'bg-zinc-800 text-zinc-300'
                }`}>
                  {tab.count}
                </span>
              </button>
            ))}

            <div className="h-4 w-px bg-zinc-800 mx-1 hidden sm:block" />

            {[
              { key: 'all', label: t('common.allNeutral') },
              { key: 'movie', label: t('common.movies'), icon: Film },
              { key: 'tv', label: t('common.seriesPlural'), icon: Tv },
            ].map((typeTab) => {
              const Icon = typeTab.icon;
              return (
                <button
                  key={typeTab.key}
                  onClick={() => setTypeFilter(typeTab.key as any)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer border ${
                    typeFilter === typeTab.key
                      ? 'bg-zinc-800 text-white border-zinc-600'
                      : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
                  }`}
                >
                  {Icon && <Icon size={12} />}
                  <span>{typeTab.label}</span>
                </button>
              );
            })}

            {currentUser && (
              <button
                type="button"
                onClick={() => setMineOnly((prev) => !prev)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer border ${
                  mineOnly
                    ? 'bg-zinc-800 text-white border-zinc-500'
                    : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
                }`}
              >
                <User size={12} />
                <span>{t('requests.mineOnly')}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 w-full xl:w-auto">
            {/* Sort Select */}
            <div className="relative shrink-0">
              <ArrowUpDown size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" />
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="bg-[#09090b] border border-zinc-800 hover:border-zinc-700 focus:border-zinc-500 rounded-lg pl-7 pr-6 py-1.5 text-xs text-zinc-200 focus:outline-none cursor-pointer"
              >
                <option value="newest">{t('requests.sortNewest')}</option>
                <option value="oldest">{t('requests.sortOldest')}</option>
                <option value="title">{t('requests.sortTitle')}</option>
                <option value="status">{t('requests.sortStatus')}</option>
              </select>
            </div>

            {/* Search Input */}
            <div className="relative flex-1 xl:w-56">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('requests.searchPlaceholder')}
                className="w-full bg-[#09090b] border border-zinc-800 focus:border-zinc-500 rounded-lg pl-8 pr-7 py-1.5 text-xs text-zinc-100 focus:outline-none"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Collapsible Disk Space Stats Card */}
      {showDiskSpace && <DiskSpaceStatsCard />}

      {/* Requests Cards List */}
      {filteredRequests.length === 0 ? (
        <div className="py-14 bg-[#111113] border border-zinc-800 rounded-2xl text-center text-zinc-400 flex flex-col items-center justify-center gap-3 p-6">
          <div className="h-11 w-11 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300 flex items-center justify-center">
            <ListRestart size={20} />
          </div>
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-bold text-white">
              {requests.length === 0 ? t('requests.emptyActive') : t('requests.emptyFiltered')}
            </p>
            <p className="text-xs text-zinc-500 leading-relaxed">
              {requests.length === 0
                ? t('requests.emptyActiveHint')
                : t('requests.emptyFilteredHint')}
            </p>
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-1 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw size={12} />
              <span>{t('requests.resetFilters')}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleRequests.map((req) => {
            const displayName = getRequesterName(req);
            const fullDateStr = req.requestedAt
              ? `${new Date(req.requestedAt).toLocaleDateString(locale)} ${new Date(req.requestedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`
              : '';
            const relTime = formatRelativeTime(req.requestedAt);
            const isConfirmingDelete = confirmDeleteId === req.id;

            const handleOpenDetails = () => {
              onSelectMedia({
                id: req.tmdbId ? `${req.type}_${req.tmdbId}` : (req.mediaId || req.id),
                tmdbId: req.tmdbId,
                title: req.title,
                type: req.type,
                overview: req.overview || '',
                releaseDate: req.releaseDate || '',
                rating: 8.0,
                genres: [req.type === 'movie' ? t('common.movie') : t('common.series')],
                posterUrl: req.posterUrl || 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=340&q=75&auto=format',
                backdropUrl: req.posterUrl || '',
                cast: [],
                creator: '',
                status: req.status,
                progress: req.progress
              });
            };

            return (
              <div
                key={req.id}
                className={`bg-[#111113] border border-zinc-800 border-l-2 ${getStatusAccentBorder(req.status)} hover:border-zinc-600 rounded-xl p-3.5 transition-colors`}
              >
                <div className="flex flex-col md:flex-row items-start md:items-center gap-3.5">
                  {/* Crisp Compact Poster (no hover scale blur) */}
                  <div
                    onClick={handleOpenDetails}
                    className="w-12 h-[72px] sm:w-14 sm:h-[84px] rounded-lg overflow-hidden skeleton-shimmer border border-zinc-800 shrink-0 cursor-pointer hover:border-zinc-500 transition-colors relative"
                    title={t('requests.viewDetailsTitle')}
                  >
                    {req.posterUrl ? (
                      <img
                        src={getTmdbPosterSrc(req.posterUrl, 'w185')}
                        alt={req.title}
                        width={185}
                        height={278}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-400">
                        {req.type === 'movie' ? <Film size={16} /> : <Tv size={16} />}
                      </div>
                    )}
                    <span className="absolute top-1 left-1 px-1 py-0.2 rounded text-[8px] font-mono font-bold uppercase bg-black/85 text-zinc-200 border border-zinc-700/80">
                      {req.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                    </span>
                  </div>

                  {/* Main Metadata */}
                  <div className="flex-1 min-w-0 w-full space-y-1.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <h4
                            onClick={handleOpenDetails}
                            className="text-sm font-bold text-white hover:underline cursor-pointer truncate max-w-full"
                            title={req.title}
                          >
                            {req.title}
                          </h4>
                          {req.releaseDate && (
                            <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                              {req.releaseDate.split('-')[0]}
                            </span>
                          )}
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 shrink-0">
                            {req.qualityProfile && req.qualityProfile !== 'Inconnu' ? req.qualityProfile : 'HD-1080p'}
                          </span>
                          {req.type === 'tv' && req.autoRequestNewSeasons && (
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-zinc-300 shrink-0">
                              {t('requests.futureSeasons')}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-mono text-zinc-400">
                          <span className="flex items-center gap-1">
                            <User size={11} className="text-zinc-500" />
                            <strong className="text-zinc-300">{displayName}</strong>
                          </span>
                          {relTime && (
                            <>
                              <span className="text-zinc-400">·</span>
                              <span title={fullDateStr} className="text-zinc-400">
                                {relTime}
                              </span>
                            </>
                          )}
                          {(() => {
                            const folderOptions = req.type === 'movie' ? movieFolders : tvFolders;
                            const canEditFolder = Boolean(
                              canApprove && req.status === 'pending' && onUpdateRootFolder && folderOptions.length > 0
                            );
                            const currentFolder = req.rootFolder && req.rootFolder !== 'Inconnu' ? req.rootFolder : '';

                            if (canEditFolder) {
                              const hasCurrent = folderOptions.some((f) => f.path === currentFolder);
                              return (
                                <>
                                  <span className="text-zinc-400">·</span>
                                  <label
                                    className="inline-flex items-center gap-1 bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 focus-within:border-zinc-400 rounded-md px-1.5 py-0.5 text-[11px] font-mono text-zinc-300 transition-colors max-w-[280px]"
                                    title={t('requests.changeRootFolder')}
                                  >
                                    <Folder size={10} className="text-zinc-400 shrink-0" />
                                    <select
                                      value={currentFolder || folderOptions[0]?.path || ''}
                                      disabled={updatingFolderId === req.id}
                                      aria-label={t('requests.changeRootFolder')}
                                      onChange={async (e) => {
                                        const nextFolder = e.target.value;
                                        setUpdatingFolderId(req.id);
                                        try {
                                          await onUpdateRootFolder(req.id, nextFolder);
                                        } finally {
                                          setUpdatingFolderId(null);
                                        }
                                      }}
                                      className="bg-transparent text-zinc-200 focus:outline-none cursor-pointer truncate max-w-[240px] pr-1 disabled:opacity-50"
                                    >
                                      {!hasCurrent && currentFolder && (
                                        <option value={currentFolder} className="bg-[#111113] text-zinc-200">
                                          {currentFolder}
                                        </option>
                                      )}
                                      {folderOptions.map((f) => (
                                        <option key={f.path} value={f.path} className="bg-[#111113] text-zinc-200">
                                          {f.path}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                </>
                              );
                            }

                            if (!currentFolder) return null;
                            return (
                              <>
                                <span className="text-zinc-400 hidden sm:inline">·</span>
                                <span className="hidden sm:flex items-center gap-1 text-zinc-500 truncate max-w-[240px]" title={currentFolder}>
                                  <Folder size={10} />
                                  <span className="truncate">{currentFolder}</span>
                                </span>
                              </>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Right Status & Actions */}
                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {renderStatusBadge(req.status, req.progress)}

                        {canApprove && req.status === 'pending' && (
                          <button
                            id={`approve-btn-${req.id}`}
                            onClick={() => onApprove(req.id)}
                            className="px-2.5 py-1 rounded-md bg-white hover:bg-zinc-200 text-zinc-950 text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer"
                            title={t('requests.approveTitle')}
                          >
                            <ThumbsUp size={11} />
                            <span>{t('requests.approve')}</span>
                          </button>
                        )}

                        {isAdmin && (
                          <button
                            id={`sync-btn-${req.id}`}
                            onClick={() => onSync(req.id)}
                            disabled={syncingId === req.id}
                            className="px-2.5 py-1 rounded-md bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50"
                            title={t('requests.syncTitle')}
                          >
                            <RefreshCw size={11} className={syncingId === req.id ? 'animate-spin' : ''} />
                            <span className="hidden sm:inline">Sync</span>
                          </button>
                        )}

                        {(isAdmin || isMyRequest(req)) && (
                          <button
                            id={`delete-btn-${req.id}`}
                            onClick={() => {
                              if (isConfirmingDelete) {
                                setConfirmDeleteId(null);
                                onDelete(req.id);
                              } else {
                                setConfirmDeleteId(req.id);
                              }
                            }}
                            className={`rounded-md border transition-all cursor-pointer flex items-center gap-1 text-[11px] font-semibold ${
                              isConfirmingDelete
                                ? 'px-2.5 py-1 bg-rose-500/20 border-rose-500/50 text-rose-300 hover:bg-rose-500/30'
                                : 'p-1.5 bg-[#09090b] hover:bg-rose-500/20 border-zinc-800 hover:border-rose-500/40 text-zinc-400 hover:text-rose-400'
                            }`}
                            title={t('requests.deleteTitle')}
                          >
                            <Trash2 size={12} />
                            {isConfirmingDelete && <span>{t('requests.confirmDelete')}</span>}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Inline Downloading Progress Bar */}
                    {req.status === 'downloading' && typeof req.progress === 'number' && req.progress > 0 && (
                      <div className="pt-1">
                        <div className="w-full h-1.5 rounded-full bg-[#09090b] border border-zinc-800 overflow-hidden">
                          <div
                            className="h-full bg-blue-500 rounded-full transition-all duration-500"
                            style={{ width: `${Math.min(100, Math.max(2, req.progress))}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* TV Seasons Chips */}
                    {req.type === 'tv' && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(req.seasons || req.seasonsSelected?.map((sNum: number) => ({ seasonNumber: sNum, status: req.status, episodeCount: 0 })) || []).map((s: any) => (
                          <div
                            key={s.seasonNumber}
                            className="flex items-center gap-1.5 bg-[#09090b] border border-zinc-800 rounded-md px-2 py-0.5 text-[10px] font-mono"
                          >
                            <span className="text-zinc-300 font-bold">S{s.seasonNumber}</span>
                            <span className={`w-1.5 h-1.5 rounded-full ${
                              s.status === 'available' ? 'bg-emerald-400' :
                              s.status === 'approved' ? 'bg-white' :
                              s.status === 'declined' ? 'bg-rose-400' : 'bg-amber-400 animate-pulse'
                            }`} />
                            {canApprove && s.status === 'pending' && (
                              <div className="flex items-center gap-0.5 ml-1 border-l border-zinc-800 pl-1">
                                <button
                                  onClick={() => onUpdateSeasonStatus(req.id, s.seasonNumber, 'approved')}
                                  className="text-emerald-400 hover:text-emerald-300 cursor-pointer"
                                  title={t('requests.approveSeasonTitle')}
                                >
                                  <Check size={10} />
                                </button>
                                <button
                                  onClick={() => onUpdateSeasonStatus(req.id, s.seasonNumber, 'declined')}
                                  className="text-rose-400 hover:text-rose-300 cursor-pointer"
                                  title={t('requests.declineSeasonTitle')}
                                >
                                  <X size={10} />
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Footer Pagination / Count */}
          {filteredRequests.length > PAGE_SIZE && (
            <div className="flex items-center justify-between pt-2 text-xs font-mono text-zinc-500">
              <span>
                {t('requests.showingCount', { shown: visibleRequests.length, total: filteredRequests.length })}
              </span>
              {visibleRequests.length < filteredRequests.length && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#111113] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 hover:text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {t('requests.loadMore')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
