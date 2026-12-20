import React, { useState, useEffect } from 'react';
import { 
  HardDrive, 
  RefreshCw, 
  Film, 
  Tv, 
  CheckCircle2, 
  AlertTriangle, 
  Loader2, 
  FolderCheck, 
  Sparkles,
  Database,
  Server
} from 'lucide-react';
import { useI18n } from '../i18n';

export interface RootFolderInfo {
  path: string;
  freeSpace?: number;
  totalSpace?: number;
  freeSpaceFormatted: string;
}

export interface RootFoldersData {
  movieFolders?: string[];
  tvFolders?: string[];
  movieRootFolders?: RootFolderInfo[];
  tvRootFolders?: RootFolderInfo[];
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || bytes === null || isNaN(bytes)) return 'Inconnu';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

interface DiskSpaceStatsCardProps {
  className?: string;
  compact?: boolean;
}

export const DiskSpaceStatsCard: React.FC<DiskSpaceStatsCardProps> = ({ 
  className = '',
  compact = false 
}) => {
  const { t, locale } = useI18n();
  const [data, setData] = useState<RootFoldersData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [activeTab, setActiveTab] = useState<'all' | 'radarr' | 'sonarr'>('all');

  const fetchDiskSpace = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/media/rootfolders?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('Erreur HTTP ' + res.status);
      const result = await res.json();
      setData(result);
      setLastUpdated(new Date());
    } catch (err: any) {
      console.error('Erreur lors de la récupération des dossiers racines:', err);
      setError('Impossible de communiquer avec les agents Radarr/Sonarr');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDiskSpace();
    const interval = setInterval(fetchDiskSpace, 20000); // refresh every 20s
    return () => clearInterval(interval);
  }, []);

  const movieFolders = data?.movieRootFolders || [];
  const tvFolders = data?.tvRootFolders || [];

  // Calculate aggregated totals
  const totalMovieFreeBytes = movieFolders.reduce((sum, f) => sum + (f.freeSpace || 0), 0);
  const totalTvFreeBytes = tvFolders.reduce((sum, f) => sum + (f.freeSpace || 0), 0);
  const totalFreeBytes = totalMovieFreeBytes + totalTvFreeBytes;

  const getSpaceHealthColor = (freeBytes?: number) => {
    if (!freeBytes) return { bg: 'bg-zinc-800/80', border: 'border-zinc-700', text: 'text-zinc-300', bar: 'bg-zinc-400' };
    const gb = freeBytes / (1024 * 1024 * 1024);
    if (gb < 50) return { bg: 'bg-rose-500/20', border: 'border-rose-500/40', text: 'text-rose-400', bar: 'bg-rose-500' };
    if (gb < 200) return { bg: 'bg-amber-500/20', border: 'border-amber-500/40', text: 'text-amber-400', bar: 'bg-amber-500' };
    return { bg: 'bg-emerald-500/20', border: 'border-emerald-500/40', text: 'text-emerald-400', bar: 'bg-emerald-500' };
  };

  return (
    <div className={`bg-[#111113] border border-zinc-800 rounded-2xl p-5 shadow-xl space-y-5 text-left transition-all ${className}`}>
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-zinc-800 border border-zinc-700 text-zinc-300 shadow-md">
            <HardDrive size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-white tracking-tight">{t('settings.storageTitle')}</h3>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-mono font-bold flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                <span>{t('settings.storageRealtime')}</span>
              </span>
            </div>
            <p className="text-xs text-gray-400 mt-0.5">
              {t('settings.storageSubtitle')}
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex items-center gap-2">
          {lastUpdated && (
            <span className="text-[11px] font-mono text-gray-500 hidden sm:inline">
              {lastUpdated.toLocaleTimeString(locale)}
            </span>
          )}
          <button
            type="button"
            onClick={fetchDiskSpace}
            disabled={isLoading}
            className="px-3 py-1.5 rounded-xl bg-[#111113] hover:bg-zinc-800 border border-gray-700/80 text-xs font-semibold text-gray-300 flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 active:scale-95 shadow-sm"
            title={t('settings.storageRefreshTitle')}
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin text-zinc-300' : ''} />
            <span className="hidden xs:inline">{t('common.refresh')}</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {/* Total Storage Summary */}
        <div className="bg-[#0e1022] border border-zinc-800/90 rounded-xl p-3.5 space-y-1.5 shadow-md relative overflow-hidden">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-gray-400 font-semibold flex items-center gap-1.5">
              <Server size={13} className="text-zinc-300" />
              <span>{t('settings.storageTotalFree')}</span>
            </span>
            <Sparkles size={14} className="text-zinc-300" />
          </div>
          <p className="text-xl sm:text-2xl font-black font-mono text-white tracking-tight">
            {formatBytes(totalFreeBytes)}
          </p>
          <div className="text-[10px] text-gray-400 font-mono flex items-center gap-1">
            <CheckCircle2 size={12} className="text-emerald-400" />
            <span>{t('settings.storageSynced')}</span>
          </div>
        </div>

        {/* Radarr Movies Storage */}
        <div className="bg-[#0e1022] border border-zinc-800/90 rounded-xl p-3.5 space-y-1.5 shadow-md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-200 font-semibold flex items-center gap-1.5">
              <Film size={13} className="text-zinc-300" />
              <span>{t('settings.kpiRadarr')}</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-200 text-[10px] font-mono border border-zinc-700">
              {movieFolders.length} {movieFolders.length > 1 ? t('settings.storageFolderPlural') : t('settings.storageFolderSingular')}
            </span>
          </div>
          <p className="text-xl sm:text-2xl font-black font-mono text-zinc-200 tracking-tight">
            {formatBytes(totalMovieFreeBytes)}
          </p>
          <p className="text-[10px] text-gray-400 font-mono truncate">
            {movieFolders[0]?.path || t('settings.storageMovies')}
          </p>
        </div>

        {/* Sonarr Series Storage */}
        <div className="bg-[#0e1022] border border-zinc-800/90 rounded-xl p-3.5 space-y-1.5 shadow-md">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-200 font-semibold flex items-center gap-1.5">
              <Tv size={13} className="text-zinc-300" />
              <span>{t('settings.kpiSonarr')}</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-200 text-[10px] font-mono border border-zinc-700">
              {tvFolders.length} {tvFolders.length > 1 ? t('settings.storageFolderPlural') : t('settings.storageFolderSingular')}
            </span>
          </div>
          <p className="text-xl sm:text-2xl font-black font-mono text-zinc-200 tracking-tight">
            {formatBytes(totalTvFreeBytes)}
          </p>
          <p className="text-[10px] text-gray-400 font-mono truncate">
            {tvFolders[0]?.path || t('settings.storageSeries')}
          </p>
        </div>
      </div>

      {/* Filter Tabs & Detailed List */}
      {!compact && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 border-b border-zinc-800 pb-2">
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'bg-[#111113] text-gray-400 hover:text-white border border-zinc-800'
              }`}
            >
              {t('settings.storageAllFolders')} ({movieFolders.length + tvFolders.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('radarr')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'radarr'
                  ? 'bg-white text-zinc-950 shadow-sm'
                  : 'bg-[#111113] text-zinc-200 hover:text-white border border-zinc-800'
              }`}
            >
              <Film size={12} />
              <span>Radarr ({movieFolders.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('sonarr')}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'sonarr'
                  ? 'bg-white text-zinc-950 shadow-md'
                  : 'bg-[#111113] text-zinc-200 hover:text-white border border-zinc-800'
              }`}
            >
              <Tv size={12} />
              <span>Sonarr ({tvFolders.length})</span>
            </button>
          </div>

          {/* List of Folders */}
          {isLoading && !data ? (
            <div className="py-8 text-center text-xs text-zinc-300 font-mono flex items-center justify-center gap-2">
              <Loader2 size={18} className="animate-spin" />
              <span>Chargement des espaces disques...</span>
            </div>
          ) : error && (!movieFolders.length && !tvFolders.length) ? (
            <div className="p-4 rounded-xl bg-rose-950/30 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle size={16} className="text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar pr-1">
              {/* Render Movies Root Folders */}
              {(activeTab === 'all' || activeTab === 'radarr') &&
                movieFolders.map((folder, idx) => {
                  const health = getSpaceHealthColor(folder.freeSpace);
                  return (
                    <div
                      key={`movie-${folder.path}-${idx}`}
                      className="p-3 rounded-xl bg-[#0e1020] border border-zinc-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-zinc-500 transition-all"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-zinc-900 text-zinc-200 border border-zinc-700 flex items-center gap-1">
                            <Film size={11} />
                            <span>{t('settings.kpiRadarr')}</span>
                          </span>
                          <span className="text-xs font-mono font-bold text-white break-all">
                            {folder.path}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <span className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border ${health.bg} ${health.border} ${health.text}`}>
                            {folder.freeSpace !== undefined ? `${formatBytes(folder.freeSpace)} ${t('settings.storageFree')}` : folder.freeSpaceFormatted}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}

              {/* Render TV Root Folders */}
              {(activeTab === 'all' || activeTab === 'sonarr') &&
                tvFolders.map((folder, idx) => {
                  const health = getSpaceHealthColor(folder.freeSpace);
                  return (
                    <div
                      key={`tv-${folder.path}-${idx}`}
                      className="p-3 rounded-xl bg-[#0e1020] border border-zinc-800/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-zinc-500 transition-all"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-zinc-900 text-zinc-200 border border-zinc-700 flex items-center gap-1">
                            <Tv size={11} />
                            <span>{t('settings.kpiSonarr')}</span>
                          </span>
                          <span className="text-xs font-mono font-bold text-white break-all">
                            {folder.path}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <span className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border ${health.bg} ${health.border} ${health.text}`}>
                            {folder.freeSpace !== undefined ? `${formatBytes(folder.freeSpace)} ${t('settings.storageFree')}` : folder.freeSpaceFormatted}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
