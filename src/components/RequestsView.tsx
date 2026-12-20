import React, { useState, useMemo } from 'react';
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
  AlertTriangle
} from 'lucide-react';
import { MediaItem, MediaRequest, DashboardStats, User as UserType } from '../types';
import { DiskSpaceStatsCard } from './DiskSpaceStatsCard';
import { useI18n } from '../i18n';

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
  onSelectMedia: (media: MediaItem) => void;
  onNavigateToDownloads?: () => void;
}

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
  onSelectMedia,
  onNavigateToDownloads
}) => {
  const { t, locale } = useI18n();
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'downloading' | 'error' | 'available' | 'declined'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'movie' | 'tv'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showDiskSpace, setShowDiskSpace] = useState(false);

  const counts = useMemo(() => ({
    all: requests.length,
    pending: requests.filter(r => r.status === 'pending').length,
    approved: requests.filter(r => r.status === 'approved' || r.status === 'requested').length,
    downloading: requests.filter(r => r.status === 'downloading').length,
    error: requests.filter(r => r.status === 'error').length,
    available: requests.filter(r => r.status === 'available' || r.status === 'partially_available').length,
    declined: requests.filter(r => r.status === 'declined').length,
  }), [requests]);

  const filteredRequests = useMemo(() => {
    return requests.filter((req) => {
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
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const reqUserStr = typeof req.requestedBy === 'object'
          ? (req.requestedBy?.userName || req.requestedBy?.username || req.requestedBy?.email || 'Admin')
          : (typeof req.requestedBy === 'string' ? req.requestedBy : 'Admin');
        const matchTitle = (req.title || '').toLowerCase().includes(q);
        const matchUser = reqUserStr.toLowerCase().includes(q);
        if (!matchTitle && !matchUser) return false;
      }
      return true;
    });
  }, [requests, statusFilter, typeFilter, searchQuery]);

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
      {/* Unified Header, KPIs & Filter Toolbar Panel */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5 shadow-xl">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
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
              <span>SYNC 4S</span>
            </div>
          </div>
        </div>

        {/* 4-Column Compact KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="bg-[#09090b] border border-zinc-800/90 p-3.5 rounded-xl flex items-center justify-between">
            <div>
              <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{t('requests.total')}</p>
              <p className="text-xl font-bold text-white font-mono mt-0.5">{stats.totalRequests}</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-300 flex items-center justify-center">
              <Layers size={15} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 p-3.5 rounded-xl flex items-center justify-between">
            <div>
              <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{t('requests.pending')}</p>
              <p className="text-xl font-bold text-amber-400 font-mono mt-0.5">{stats.pendingRequests}</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center">
              <Clock size={15} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 p-3.5 rounded-xl flex items-center justify-between">
            <div>
              <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{t('requests.approvedInProgress')}</p>
              <p className="text-xl font-bold text-white font-mono mt-0.5">
                {counts.approved + counts.downloading}
              </p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-300 flex items-center justify-center">
              <Database size={15} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 p-3.5 rounded-xl flex items-center justify-between">
            <div>
              <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{t('requests.importedAvailable')}</p>
              <p className="text-xl font-bold text-emerald-400 font-mono mt-0.5">{stats.availableRequests}</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center">
              <CheckCircle size={15} />
            </div>
          </div>
        </div>

        {/* Filter & Search Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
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
                onClick={() => setStatusFilter(tab.key as any)}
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
          </div>

          <div className="relative w-full lg:w-64">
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
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredRequests.map((req) => {
            const displayName = typeof req.requestedBy === 'object'
              ? (req.requestedBy?.userName || req.requestedBy?.username || (req.requestedBy?.email ? req.requestedBy.email.split('@')[0] : 'Admin'))
              : (typeof req.requestedBy === 'string' ? (req.requestedBy.split('@')[0] || req.requestedBy) : 'Admin');

            const handleOpenDetails = () => {
              onSelectMedia({
                id: req.tmdbId ? `${req.type}_${req.tmdbId}` : (req.mediaId || req.id),
                tmdbId: req.tmdbId,
                title: req.title,
                type: req.type,
                overview: req.overview || 'Demande active',
                releaseDate: req.releaseDate || '',
                rating: 8.0,
                genres: [req.type === 'movie' ? 'Film' : 'Série'],
                posterUrl: req.posterUrl || 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600',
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
                className="bg-[#111113] border border-zinc-800 hover:border-zinc-600 rounded-xl p-3.5 transition-all"
              >
                <div className="flex flex-col md:flex-row items-start md:items-center gap-3.5">
                  {/* Compact Poster */}
                  <div
                    onClick={handleOpenDetails}
                    className="w-12 h-18 sm:w-14 sm:h-20 rounded-lg overflow-hidden bg-zinc-900 border border-zinc-800 shrink-0 cursor-pointer hover:border-zinc-500 transition-all group relative"
                    title={t('requests.viewDetailsTitle')}
                  >
                    {req.posterUrl ? (
                      <img
                        src={req.posterUrl.replace('/t/p/w500/', '/t/p/w342/')}
                        alt={req.title}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-600">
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

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-zinc-400">
                          <span className="flex items-center gap-1">
                            <User size={11} className="text-zinc-500" />
                            <strong className="text-zinc-300">{displayName}</strong>
                          </span>
                          <span className="text-zinc-600">·</span>
                          <span>
                            {new Date(req.requestedAt).toLocaleDateString(locale)} {new Date(req.requestedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {req.rootFolder && req.rootFolder !== 'Inconnu' && (
                            <>
                              <span className="text-zinc-600 hidden sm:inline">·</span>
                              <span className="hidden sm:flex items-center gap-1 text-zinc-500 truncate max-w-[220px]" title={req.rootFolder}>
                                <Folder size={10} />
                                <span className="truncate">{req.rootFolder}</span>
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Right Status & Admin Actions */}
                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {renderStatusBadge(req.status, req.progress)}

                        {req.status === 'pending' && (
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

                        <button
                          id={`delete-btn-${req.id}`}
                          onClick={() => onDelete(req.id)}
                          className="p-1.5 rounded-md bg-[#09090b] hover:bg-rose-500/20 border border-zinc-800 hover:border-rose-500/40 text-zinc-400 hover:text-rose-400 transition-all cursor-pointer"
                          title={t('requests.deleteTitle')}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>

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
                            {currentUser?.permissions.canApprove && s.status === 'pending' && (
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
        </div>
      )}
    </div>
  );
};
