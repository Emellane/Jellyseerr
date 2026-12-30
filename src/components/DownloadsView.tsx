import React, { useState, useMemo, useEffect } from 'react';
import {
  Download,
  RefreshCw,
  Activity,
  Clock,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Pause,
  Play,
  Trash2,
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Users,
  Search,
  Film,
  Tv,
  X,
  ChevronDown,
  ChevronUp,
  ListRestart
} from 'lucide-react';
import { InteractiveReleaseSearch } from './InteractiveReleaseSearch';
import { OpenArrButton } from './OpenArrButton';
import { formatStorageGo } from './StatusBadge';
import { MediaItem } from '../types';
import { useI18n } from '../i18n';
import { getApiErrorMessage } from '../lib/apiError';

export interface DownloadItem {
  id: string;
  title: string;
  subtitle?: string;
  type: 'movie' | 'tv';
  tmdbId?: number;
  tvdbId?: number;
  movieId?: number;
  seriesId?: number;
  titleSlug?: string;
  externalUrl?: string;
  episodeId?: number;
  customFormatScore?: number;
  isCustomFormatBlocked?: boolean;
  posterUrl: string;
  size: number;
  sizeleft: number;
  progress: number; // 0-100
  status: string;
  stateCategory: 'completed_importing' | 'downloading' | 'blocked_queued' | 'error';
  stateLabel: string;
  trackedDownloadStatus?: 'ok' | 'warning' | 'error';
  trackedDownloadState?: string;
  errorMessage?: string | null;
  timeleft: string;
  downloadClient: string;
  protocol: string;
  quality: string;
  sizeFormatted: string;
  sizeleftFormatted: string;
  hash?: string;
  dlspeed?: number;
  upspeed?: number;
  dlspeedFormatted?: string;
  upspeedFormatted?: string;
  seeds?: number;
  totalSeeds?: number;
  peers?: number;
  totalPeers?: number;
  ratio?: number;
  qbitState?: string;
  qbitPaused?: boolean;
  source?: string;
}

export interface QBitGlobalInfo {
  enabled: boolean;
  connected: boolean;
  globalDlSpeed: number;
  globalUpSpeed: number;
  globalDlSpeedFormatted: string;
  globalUpSpeedFormatted: string;
  totalTorrents: number;
}

interface DownloadsViewProps {
  downloads: DownloadItem[];
  qbitInfo?: QBitGlobalInfo | null;
  isLoading: boolean;
  onRefresh: () => void;
  onSelectMedia?: (media: MediaItem) => void;
  requestsCount?: number;
  onNavigateToRequests?: () => void;
  radarrBaseUrl?: string;
  sonarrBaseUrl?: string;
}

export const DownloadsView: React.FC<DownloadsViewProps> = ({
  downloads,
  qbitInfo,
  isLoading,
  onRefresh,
  onSelectMedia,
  requestsCount = 0,
  onNavigateToRequests,
  radarrBaseUrl,
  sonarrBaseUrl,
}) => {
  const { t } = useI18n();
  const [expandedSearchIds, setExpandedSearchIds] = useState<Record<string, boolean>>({});
  const [statusFilter, setStatusFilter] = useState<'all' | 'downloading' | 'blocked_queued' | 'completed_importing' | 'error'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'movie' | 'tv'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyHash, setBusyHash] = useState<string | null>(null);
  const [confirmDeleteHash, setConfirmDeleteHash] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmDeleteHash) return;
    const t = setTimeout(() => setConfirmDeleteHash(null), 4000);
    return () => clearTimeout(t);
  }, [confirmDeleteHash]);

  const handleQbitAction = async (hash: string, action: 'pause' | 'resume' | 'delete', deleteFiles = false) => {
    setBusyHash(hash);
    setActionError(null);
    try {
      const res = await fetch(`/api/downloads/qbit/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hash, deleteFiles }),
      });
      if (res.ok) {
        onRefresh();
      } else {
        const data = await res.json().catch(() => null);
        setActionError(getApiErrorMessage(data, "Échec de l'action sur le torrent."));
      }
    } catch {
      setActionError("Impossible de joindre le serveur pour l'action sur le torrent.");
    } finally {
      setBusyHash(null);
    }
  };

  const toggleInteractiveSearch = (id: string) => {
    setExpandedSearchIds(prev => ({
      ...prev,
      [id]: !prev[id]
    }));
  };

  // Metric counts
  const totalActive = downloads.length;
  const inProgressCount = downloads.filter(d => d.stateCategory === 'downloading').length;
  const completedCount = downloads.filter(d => d.stateCategory === 'completed_importing').length;
  const blockedCount = downloads.filter(d => d.stateCategory === 'blocked_queued').length;
  const errorCount = downloads.filter(d => d.stateCategory === 'error').length;
  const avgProgress = downloads.length > 0
    ? Math.round(downloads.reduce((acc, d) => acc + (d.progress || 0), 0) / downloads.length)
    : 0;

  const filteredDownloads = useMemo(() => {
    return downloads.filter(item => {
      if (statusFilter !== 'all' && item.stateCategory !== statusFilter) return false;
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = (item.title || '').toLowerCase().includes(q);
        const matchSub = (item.subtitle || '').toLowerCase().includes(q);
        const matchClient = (item.downloadClient || '').toLowerCase().includes(q);
        if (!matchTitle && !matchSub && !matchClient) return false;
      }
      return true;
    });
  }, [downloads, statusFilter, typeFilter, searchQuery]);

  const renderStateBadge = (item: DownloadItem) => {
    switch (item.stateCategory) {
      case 'completed_importing':
        return (
          <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <CheckCircle2 size={12} className="text-emerald-400 shrink-0" />
            <span>{item.stateLabel}</span>
          </span>
        );
      case 'downloading':
        return (
          <span className="px-2.5 py-1 rounded-md bg-zinc-800 border border-zinc-700 text-white font-mono font-bold text-[11px] flex items-center gap-1.5">
            <Loader2 size={12} className="animate-spin text-zinc-300 shrink-0" />
            <span>{item.stateLabel}</span>
          </span>
        );
      case 'blocked_queued':
        return (
          <span className="px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/30 text-amber-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            {item.status === 'paused' ? (
              <Pause size={12} className="text-amber-400 shrink-0" />
            ) : (
              <AlertCircle size={12} className="text-amber-400 shrink-0" />
            )}
            <span>{item.stateLabel}</span>
          </span>
        );
      case 'error':
        return (
          <span className="px-2.5 py-1 rounded-md bg-rose-500/10 border border-rose-500/30 text-rose-300 font-mono font-bold text-[11px] flex items-center gap-1.5">
            <AlertTriangle size={12} className="text-rose-400 shrink-0" />
            <span>{item.stateLabel}</span>
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300 text-[11px] font-mono font-bold">
            {item.stateLabel}
          </span>
        );
    }
  };

  const getProgressBarClass = (category: DownloadItem['stateCategory']) => {
    switch (category) {
      case 'completed_importing':
        return 'bg-emerald-400';
      case 'downloading':
        return 'bg-white';
      case 'blocked_queued':
        return 'bg-amber-400';
      case 'error':
        return 'bg-rose-500';
    }
  };

  const handleOpenDetails = (item: DownloadItem) => {
    if (!onSelectMedia) return;
    // Queue items already carry a "<type>_q_<id>" prefix; do not duplicate it (movie_movie_q_...).
    const mediaItemId = item.id.startsWith(`${item.type}_`) ? item.id : `${item.type}_${item.id}`;
    onSelectMedia({
      id: mediaItemId,
      title: item.title,
      type: item.type,
      overview: item.subtitle || '',
      releaseDate: '',
      rating: 8.0,
      genres: [item.type === 'movie' ? 'Film' : 'Série'],
      posterUrl: item.posterUrl,
      backdropUrl: item.posterUrl,
      cast: [],
      creator: '',
      status: 'downloading'
    });
  };

  return (
    <div className="space-y-5 text-left">
      {/* Top Header & Metrics Unified Panel */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5 shadow-xl">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                {t('downloads.title')}
              </h2>
              <span className="text-[10px] font-mono uppercase tracking-widest px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                Radarr & Sonarr
              </span>
              {qbitInfo?.connected && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 flex items-center gap-2">
                  <span>qBittorrent</span>
                  <span className="flex items-center gap-0.5 text-white">
                    <ArrowDown size={10} className="text-emerald-400" />
                    {qbitInfo.globalDlSpeedFormatted}
                  </span>
                  <span className="flex items-center gap-0.5 text-zinc-300">
                    <ArrowUp size={10} className="text-zinc-400" />
                    {qbitInfo.globalUpSpeedFormatted}
                  </span>
                </span>
              )}
            </div>
            <p className="text-xs text-zinc-400">
              {t('downloads.subtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {onNavigateToRequests && (
              <button
                onClick={onNavigateToRequests}
                className="px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 text-zinc-200 text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <ListRestart size={13} />
                <span>{t('nav.requests')}</span>
                {requestsCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-200 font-mono text-[10px] font-bold">
                    {requestsCount}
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
            <button
              onClick={onRefresh}
              disabled={isLoading}
              className="px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
              <span>{t('common.refresh')}</span>
            </button>
          </div>
        </div>

        {actionError && (
          <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <span className="flex items-center gap-2"><AlertCircle size={14} className="flex-shrink-0" />{actionError}</span>
            <button onClick={() => setActionError(null)} aria-label="Fermer" className="text-rose-200 hover:text-white cursor-pointer">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Compact 4-Column KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="bg-[#09090b] border border-zinc-800/90 p-3.5 rounded-xl flex items-center justify-between">
            <div>
              <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{t('downloads.totalQueue')}</p>
              <p className="text-xl font-bold text-white font-mono mt-0.5">{totalActive}</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-300 flex items-center justify-center">
              <Download size={15} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 p-3.5 rounded-xl flex items-center justify-between">
            <div>
              <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{t('downloads.activeBlocked')}</p>
              <div className="flex items-center gap-2 font-mono text-base mt-0.5">
                <span className="text-white font-bold flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-white" />
                  {inProgressCount}
                </span>
                <span className="text-zinc-400">/</span>
                <span className="text-amber-400 font-bold flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                  {blockedCount}
                </span>
              </div>
            </div>
            <div className="h-8 w-8 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-300 flex items-center justify-center">
              <ArrowDown size={15} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 p-3.5 rounded-xl flex items-center justify-between">
            <div>
              <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{t('downloads.errors')}</p>
              <p className={`text-xl font-bold font-mono mt-0.5 ${errorCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                {errorCount}
              </p>
            </div>
            <div className={`h-8 w-8 rounded-lg border flex items-center justify-center ${errorCount > 0 ? 'text-rose-400 bg-rose-500/10 border-rose-500/30' : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'}`}>
              <AlertTriangle size={15} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 p-3.5 rounded-xl flex items-center justify-between">
            <div>
              <p className="text-[10px] text-zinc-500 font-mono font-bold uppercase tracking-wider">{t('downloads.avgProgress')}</p>
              <p className="text-xl font-bold text-white font-mono mt-0.5">{avgProgress}%</p>
            </div>
            <div className="h-8 w-8 rounded-lg bg-[#111113] border border-zinc-800 text-zinc-300 flex items-center justify-center">
              <Activity size={15} />
            </div>
          </div>
        </div>

        {/* Filter & Search Toolbar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { key: 'all', label: t('downloads.filterAll'), count: totalActive },
              { key: 'downloading', label: t('downloads.filterDownloading'), count: inProgressCount },
              { key: 'blocked_queued', label: t('downloads.filterBlocked'), count: blockedCount },
              ...(completedCount > 0 ? [{ key: 'completed_importing', label: t('downloads.filterImporting'), count: completedCount }] : []),
              ...(errorCount > 0 ? [{ key: 'error', label: t('downloads.filterErrors'), count: errorCount }] : []),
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
              placeholder={t('downloads.searchPlaceholder')}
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

      {/* Queue List */}
      {filteredDownloads.length === 0 ? (
        <div className="py-14 bg-[#111113] border border-zinc-800 rounded-2xl text-center text-zinc-400 flex flex-col items-center justify-center gap-3 p-6">
          <div className="h-11 w-11 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300 flex items-center justify-center">
            <Download size={20} />
          </div>
          <div className="space-y-1 max-w-md">
            <p className="text-sm font-bold text-white">
              {downloads.length === 0 ? t('downloads.emptyTitle') : t('search.noResults')}
            </p>
            <p className="text-xs text-zinc-500 leading-relaxed">
              {downloads.length === 0
                ? t('downloads.emptyDesc')
                : t('downloads.emptyDesc')}
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredDownloads.map((item) => {
            const isSearchOpen = !!expandedSearchIds[item.id];
            return (
              <div
                key={item.id}
                className={`bg-[#111113] border rounded-xl p-3.5 transition-all ${
                  item.stateCategory === 'error'
                    ? 'border-rose-500/40 hover:border-rose-500/70'
                    : item.stateCategory === 'blocked_queued'
                    ? 'border-zinc-800 hover:border-zinc-600'
                    : 'border-zinc-800 hover:border-zinc-500'
                }`}
              >
                <div className="flex flex-col md:flex-row items-start md:items-center gap-3.5">
                  {/* Compact Poster */}
                  <div
                    onClick={() => handleOpenDetails(item)}
                    className={`w-12 h-18 sm:w-14 sm:h-20 rounded-lg overflow-hidden bg-zinc-900 border border-zinc-800 shrink-0 relative ${
                      onSelectMedia ? 'cursor-pointer hover:border-zinc-500 transition-all group' : ''
                    }`}
                  >
                    {item.posterUrl ? (
                      <img
                        src={item.posterUrl.replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:original|w\d+)(\/)/, '$1w185$2')}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-zinc-400">
                        <Download size={16} />
                      </div>
                    )}
                    <span className="absolute top-1 left-1 px-1 py-0.2 rounded text-[8px] font-mono font-bold uppercase bg-black/85 text-zinc-200 border border-zinc-700/80">
                      {item.type === 'movie' ? t('common.movieUpper') : t('common.seriesUpper')}
                    </span>
                  </div>

                  {/* Main Info & Progress */}
                  <div className="flex-1 min-w-0 w-full space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap min-w-0">
                          <h4
                            onClick={() => handleOpenDetails(item)}
                            className={`text-sm font-bold text-white truncate max-w-full ${
                              onSelectMedia ? 'cursor-pointer hover:underline' : ''
                            }`}
                            title={item.title}
                          >
                            {item.title}
                          </h4>
                          {item.quality && (
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300 shrink-0">
                              {item.quality}
                            </span>
                          )}
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900/70 border border-zinc-800/80 text-zinc-400 shrink-0">
                            {item.downloadClient} · {item.protocol}
                          </span>
                        </div>
                        {item.subtitle && (
                          <p className="text-[11px] text-zinc-400 font-mono mt-0.5 truncate" title={item.subtitle}>
                            {item.subtitle}
                          </p>
                        )}
                      </div>

                      {/* Right Actions & Status */}
                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        {renderStateBadge(item)}
                        <span className="px-2 py-1 rounded-md bg-[#09090b] border border-zinc-800 text-white font-mono text-xs font-bold min-w-[46px] text-center">
                          {item.progress}%
                        </span>
                        {qbitInfo?.connected && item.hash && (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyHash === item.hash}
                              onClick={() => handleQbitAction(item.hash!, item.qbitPaused ? 'resume' : 'pause')}
                              className="p-1.5 rounded-md bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-300 hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                              title={item.qbitPaused ? 'Reprendre le torrent' : 'Mettre en pause'}
                            >
                              {busyHash === item.hash ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : item.qbitPaused ? (
                                <Play size={12} />
                              ) : (
                                <Pause size={12} />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={busyHash === item.hash}
                              onClick={() => {
                                if (confirmDeleteHash === item.hash) {
                                  setConfirmDeleteHash(null);
                                  handleQbitAction(item.hash!, 'delete', true);
                                } else {
                                  setConfirmDeleteHash(item.hash!);
                                }
                              }}
                              aria-label={confirmDeleteHash === item.hash ? `Confirmer la suppression de ${item.title}` : `Supprimer ${item.title} de qBittorrent`}
                              className={`px-1.5 h-6.5 rounded-md border transition-colors cursor-pointer disabled:opacity-40 flex items-center gap-1 text-[10px] font-mono font-bold ${
                                confirmDeleteHash === item.hash
                                  ? 'bg-rose-600 border-rose-400 text-white'
                                  : 'bg-[#09090b] hover:bg-rose-500/15 border-zinc-800 hover:border-rose-500/40 text-zinc-400 hover:text-rose-400'
                              }`}
                              title={
                                confirmDeleteHash === item.hash
                                  ? 'Cliquez à nouveau pour supprimer le torrent et ses fichiers'
                                  : 'Supprimer le torrent de qBittorrent'
                              }
                            >
                              <Trash2 size={12} />
                              {confirmDeleteHash === item.hash && <span>Confirmer</span>}
                            </button>
                          </div>
                        )}
                        {item.source !== 'qbit' && (
                          <>
                            <OpenArrButton
                              mediaType={item.type}
                              radarrId={item.movieId}
                              sonarrId={item.seriesId}
                              tmdbId={item.tmdbId}
                              titleSlug={item.titleSlug}
                              radarrBaseUrl={radarrBaseUrl}
                              sonarrBaseUrl={sonarrBaseUrl}
                              externalUrl={item.externalUrl}
                              highlight={item.stateCategory === 'blocked_queued' || item.stateCategory === 'error'}
                            />
                            <button
                              type="button"
                              onClick={() => toggleInteractiveSearch(item.id)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer border ${
                              isSearchOpen
                                ? 'bg-white text-zinc-950 border-white'
                                : 'bg-[#09090b] hover:bg-zinc-900 text-zinc-200 border-zinc-800'
                            }`}
                            title="Rechercher et forcer une autre release"
                          >
                            <Search size={11} />
                              <span className="hidden sm:inline">Recherche</span>
                              {isSearchOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {/* Sleek Hairline Progress Bar + Inline Metadata */}
                    <div className="space-y-1.5">
                      <div className="w-full bg-[#09090b] rounded-full h-1.5 overflow-hidden border border-zinc-800/90">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${getProgressBarClass(item.stateCategory)}`}
                          style={{ width: `${item.progress > 0 ? Math.max(2, item.progress) : 0}%` }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-zinc-400">
                        <div className="flex items-center gap-3 flex-wrap">
                          <span>
                            Restant : <strong className="text-zinc-200">{formatStorageGo(item.sizeleft) ?? item.sizeleftFormatted}</strong> / {formatStorageGo(item.size) ?? item.sizeFormatted}
                          </span>
                          {item.dlspeedFormatted && (
                            <span className="flex items-center gap-1 text-zinc-200">
                              <ArrowDown size={11} className="text-emerald-400" />
                              <strong>{item.dlspeedFormatted}</strong>
                            </span>
                          )}
                          {typeof item.upspeed === 'number' && item.upspeed > 0 && item.upspeedFormatted && (
                            <span className="flex items-center gap-1 text-zinc-400">
                              <ArrowUp size={11} className="text-zinc-500" />
                              <span>{item.upspeedFormatted}</span>
                            </span>
                          )}
                          {typeof item.seeds === 'number' && (
                            <span className="flex items-center gap-1 text-zinc-400" title="Sources (Seeds) / Pairs (Peers)">
                              <Users size={11} className="text-zinc-500" />
                              <span>
                                {item.seeds}({item.totalSeeds ?? 0}) / {item.peers ?? 0}({item.totalPeers ?? 0})
                              </span>
                            </span>
                          )}
                          {typeof item.ratio === 'number' && item.ratio > 0 && (
                            <span className="text-zinc-500">Ratio {item.ratio.toFixed(2)}</span>
                          )}
                          {item.errorMessage && (
                            <span className="text-amber-400/90 flex items-center gap-1 truncate max-w-md" title={item.errorMessage}>
                              <AlertTriangle size={11} className="shrink-0" />
                              <span className="truncate">{item.errorMessage}</span>
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 text-zinc-300 shrink-0">
                          <Clock size={11} className="text-zinc-500" />
                          <span>{item.timeleft || 'En attente'}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* On-Demand Interactive Release Search Panel */}
                {isSearchOpen && (
                  <div className="mt-3 pt-3 border-t border-zinc-800">
                    <InteractiveReleaseSearch item={item} onReleaseGrabbed={onRefresh} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
