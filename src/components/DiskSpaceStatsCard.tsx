import React, { useState, useEffect, useMemo } from 'react';
import {
  HardDrive,
  RefreshCw,
  Film,
  Tv,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Server,
  Folder,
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
  if (bytes === undefined || bytes === null || isNaN(bytes)) return '—';
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

/** Extract physical volume identifier (e.g. "D:", "H:") to prevent double-counting.
 *  POSIX paths cannot be mapped to a mount point from the path alone: "/mnt/disk1/movies"
 *  and "/mnt/disk2/tv" are different volumes even though they share "/mnt". Keep the
 *  normalized path as key; POSIX entries are merged later only when their filesystem
 *  reports identical capacity/free bytes. */
function getVolumeKey(folderPath: string): string {
  const trimmed = (folderPath || '').trim();
  const winDrive = trimmed.match(/^([A-Za-z]:)[\\/]/);
  if (winDrive) return winDrive[1].toUpperCase();
  const uncMatch = trimmed.match(/^(\\\\[^\\]+\\[^\\]+)/);
  if (uncMatch) return uncMatch[1].toLowerCase();
  if (trimmed.startsWith('/')) {
    const normalized = trimmed.replace(/\/+/g, '/');
    return normalized.length > 1 ? normalized.replace(/\/+$/, '') : normalized;
  }
  return trimmed || 'default';
}

export interface DiskVolumeEntry {
  key: string;
  freeSpace?: number;
  totalSpace?: number;
  freeSpaceFormatted: string;
  radarrPaths: string[];
  sonarrPaths: string[];
}

export interface DiskVolumeSummary {
  volumes: DiskVolumeEntry[];
  totalUniqueFreeBytes?: number;
  uniqueMovieFreeBytes?: number;
  uniqueTvFreeBytes?: number;
}

export function aggregateDiskVolumes(
  movieFolders: RootFolderInfo[],
  tvFolders: RootFolderInfo[]
): DiskVolumeSummary {
  const map = new Map<string, DiskVolumeEntry>();
  const finiteNumber = (value?: number): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) ? value : undefined;

  // Two POSIX paths share a volume only when the filesystem reports the same free/total bytes.
  const samePosixVolume = (entry: DiskVolumeEntry, folder: RootFolderInfo): boolean => {
    if (!entry.key.startsWith('/')) return false;
    const fs = finiteNumber(folder.freeSpace);
    if (fs === undefined || entry.freeSpace !== fs) return false;
    return entry.totalSpace === finiteNumber(folder.totalSpace);
  };

  const addFolder = (folder: RootFolderInfo, kind: 'radarr' | 'sonarr') => {
    const key = getVolumeKey(folder.path);
    const fs = finiteNumber(folder.freeSpace);
    const ts = finiteNumber(folder.totalSpace);
    let existing = map.get(key);
    if (!existing) {
      for (const candidate of map.values()) {
        if (samePosixVolume(candidate, folder)) {
          existing = candidate;
          break;
        }
      }
    }
    if (!existing) {
      existing = {
        key,
        freeSpace: fs,
        totalSpace: ts,
        freeSpaceFormatted: folder.freeSpaceFormatted || '',
        radarrPaths: [],
        sonarrPaths: [],
      };
      map.set(key, existing);
    } else {
      // Keep the real zero: a full disk (0 B free) is valid data, not "unknown".
      if (existing.freeSpace === undefined) existing.freeSpace = fs;
      else if (fs !== undefined && fs > existing.freeSpace) existing.freeSpace = fs;
      if (existing.totalSpace === undefined && ts !== undefined) existing.totalSpace = ts;
      if (!existing.freeSpaceFormatted && folder.freeSpaceFormatted) {
        existing.freeSpaceFormatted = folder.freeSpaceFormatted;
      }
    }
    if (kind === 'radarr') {
      if (!existing.radarrPaths.includes(folder.path)) existing.radarrPaths.push(folder.path);
    } else {
      if (!existing.sonarrPaths.includes(folder.path)) existing.sonarrPaths.push(folder.path);
    }
  };

  movieFolders.forEach((f) => addFolder(f, 'radarr'));
  tvFolders.forEach((f) => addFolder(f, 'sonarr'));

  const list = Array.from(map.values()).sort(
    (a, b) => (b.freeSpace ?? -1) - (a.freeSpace ?? -1)
  );
  const sumKnown = (entries: DiskVolumeEntry[]): number | undefined => {
    const known = entries.filter((v) => v.freeSpace !== undefined);
    if (known.length === 0) return undefined;
    return known.reduce((acc, v) => acc + (v.freeSpace as number), 0);
  };
  const movieVols = list.filter((v) => v.radarrPaths.length > 0);
  const tvVols = list.filter((v) => v.sonarrPaths.length > 0);

  return {
    volumes: list,
    totalUniqueFreeBytes: sumKnown(list),
    uniqueMovieFreeBytes: sumKnown(movieVols),
    uniqueTvFreeBytes: sumKnown(tvVols),
  };
}

interface DiskSpaceStatsCardProps {
  className?: string;
  compact?: boolean;
}

export const DiskSpaceStatsCard: React.FC<DiskSpaceStatsCardProps> = ({
  className = '',
  compact = false,
}) => {
  const { t, locale, lang } = useI18n();
  const [data, setData] = useState<RootFoldersData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [activeTab, setActiveTab] = useState<'volumes' | 'all' | 'radarr' | 'sonarr'>('volumes');

  const fetchDiskSpace = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/media/rootfolders?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to load disk space');
      const json = await res.json();
      setData(json);
      setLastUpdated(new Date());
    } catch (err: any) {
      setError(err.message || 'Connection error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchDiskSpace();
  }, []);

  const movieFolders = data?.movieRootFolders || [];
  const tvFolders = data?.tvRootFolders || [];

  // Deduplicate by physical volume so shared drives (e.g. multiple folders on D:\\ are never summed twice
  const { volumes, totalUniqueFreeBytes, uniqueMovieFreeBytes, uniqueTvFreeBytes } = useMemo(
    () => aggregateDiskVolumes(movieFolders, tvFolders),
    [movieFolders, tvFolders]
  );

  const getSpaceHealth = (bytes?: number) => {
    if (bytes === undefined || bytes === null || !Number.isFinite(bytes) || bytes < 0) {
      return {
        badge: 'text-zinc-400 bg-[#09090b] border-zinc-800',
        dot: 'bg-zinc-500',
        bar: 'bg-zinc-600',
      };
    }
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb < 50) {
      return {
        badge: 'text-rose-400 bg-rose-500/10 border-rose-500/30',
        dot: 'bg-rose-400',
        bar: 'bg-rose-500',
      };
    }
    if (gb < 200) {
      return {
        badge: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
        dot: 'bg-amber-400',
        bar: 'bg-amber-400',
      };
    }
    return {
      badge: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
      dot: 'bg-emerald-400',
      bar: 'bg-emerald-400',
    };
  };

  return (
    <div className={`bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5 text-left ${className}`}>
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-zinc-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#09090b] border border-zinc-800 text-zinc-300 flex items-center justify-center shrink-0">
            <HardDrive size={18} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-bold text-white tracking-tight">
                {t('settings.storageTitle')}
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-[10px] font-mono font-bold flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>{t('settings.storageRealtime')}</span>
              </span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">{t('settings.storageSubtitle')}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          {lastUpdated && (
            <span className="text-[11px] font-mono text-zinc-500 hidden sm:inline">
              {lastUpdated.toLocaleTimeString(locale)}
            </span>
          )}
          <button
            type="button"
            onClick={fetchDiskSpace}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-xs font-semibold text-zinc-200 transition-colors cursor-pointer disabled:opacity-50"
            title={t('settings.storageRefreshTitle')}
          >
            <RefreshCw size={13} className={isLoading ? 'animate-spin text-zinc-300' : ''} />
            <span>{t('common.refresh')}</span>
          </button>
        </div>
      </div>

      {/* 3-Column Obsidian KPI Strip (Deduplicated real disk capacity) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 font-bold flex items-center gap-1.5">
              <Server size={12} className="text-zinc-400" />
              <span>{t('settings.storageTotalFree')}</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#111113] text-zinc-300 text-[10px] font-mono border border-zinc-800">
              {volumes.length} {volumes.length > 1 ? 'volumes' : 'volume'}
            </span>
          </div>
          <p className="text-2xl font-black font-mono text-white tracking-tight">
            {formatBytes(totalUniqueFreeBytes)}
          </p>
          <div className="text-[10px] text-zinc-500 font-mono flex items-center gap-1.5">
            <CheckCircle2 size={11} className="text-emerald-400 shrink-0" />
            <span>{t('settings.storageSynced')}</span>
          </div>
        </div>

        <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 font-bold flex items-center gap-1.5">
              <Film size={12} className="text-zinc-400" />
              <span>{t('settings.kpiRadarr')}</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#111113] text-zinc-300 text-[10px] font-mono border border-zinc-800">
              {movieFolders.length}{' '}
              {movieFolders.length > 1 ? t('settings.storageFolderPlural') : t('settings.storageFolderSingular')}
            </span>
          </div>
          <p className="text-2xl font-black font-mono text-zinc-100 tracking-tight">
            {formatBytes(uniqueMovieFreeBytes)}
          </p>
          <p className="text-[10px] text-zinc-500 font-mono truncate">
            {movieFolders[0]?.path || t('settings.storageMovies')}
          </p>
        </div>

        <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl p-4 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 font-bold flex items-center gap-1.5">
              <Tv size={12} className="text-zinc-400" />
              <span>{t('settings.kpiSonarr')}</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-[#111113] text-zinc-300 text-[10px] font-mono border border-zinc-800">
              {tvFolders.length}{' '}
              {tvFolders.length > 1 ? t('settings.storageFolderPlural') : t('settings.storageFolderSingular')}
            </span>
          </div>
          <p className="text-2xl font-black font-mono text-zinc-100 tracking-tight">
            {formatBytes(uniqueTvFreeBytes)}
          </p>
          <p className="text-[10px] text-zinc-500 font-mono truncate">
            {tvFolders[0]?.path || t('settings.storageSeries')}
          </p>
        </div>
      </div>

      {/* Filter Tabs & Detailed View */}
      {!compact && (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 flex-wrap border-b border-zinc-800 pb-3">
            <button
              type="button"
              onClick={() => setActiveTab('volumes')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'volumes'
                  ? 'bg-white text-zinc-950 border-white'
                  : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
              }`}
            >
              <HardDrive size={12} />
              <span>{lang === 'en' ? `Drives (${volumes.length})` : `Disques (${volumes.length})`}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-white text-zinc-950 border-white'
                  : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
              }`}
            >
              {t('settings.storageAllFolders')} ({movieFolders.length + tvFolders.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('radarr')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'radarr'
                  ? 'bg-white text-zinc-950 border-white'
                  : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
              }`}
            >
              <Film size={12} />
              <span>Radarr ({movieFolders.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('sonarr')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'sonarr'
                  ? 'bg-white text-zinc-950 border-white'
                  : 'bg-[#09090b] text-zinc-400 hover:text-white border-zinc-800'
              }`}
            >
              <Tv size={12} />
              <span>Sonarr ({tvFolders.length})</span>
            </button>
          </div>

          {isLoading && !data ? (
            <div className="py-10 text-center text-xs text-zinc-400 font-mono flex items-center justify-center gap-2">
              <Loader2 size={16} className="animate-spin" />
              <span>{t('common.loading')}</span>
            </div>
          ) : error && !movieFolders.length && !tvFolders.length ? (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle size={15} className="text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          ) : activeTab === 'volumes' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {volumes.map((vol) => {
                const health = getSpaceHealth(vol.freeSpace);
                const sharePct =
                  vol.freeSpace !== undefined && (totalUniqueFreeBytes ?? 0) > 0
                    ? Math.max(4, Math.min(100, Math.round((vol.freeSpace / (totalUniqueFreeBytes as number)) * 100)))
                    : 0;
                return (
                  <div
                    key={vol.key}
                    className="p-4 rounded-xl bg-[#09090b] border border-zinc-800 hover:border-zinc-700 transition-colors space-y-3"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-300 font-mono font-bold text-xs shrink-0">
                          {/^[A-Z]:$/.test(vol.key) ? vol.key : <HardDrive size={14} />}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white font-mono truncate">{vol.key}</p>
                          <p className="text-[10px] text-zinc-500 font-mono">
                            {vol.radarrPaths.length + vol.sonarrPaths.length}{' '}
                            {vol.radarrPaths.length + vol.sonarrPaths.length > 1
                              ? t('settings.storageFolderPlural')
                              : t('settings.storageFolderSingular')}
                          </p>
                        </div>
                      </div>
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border shrink-0 ${health.badge}`}>
                        {vol.freeSpace !== undefined
                          ? `${formatBytes(vol.freeSpace)} ${t('settings.storageFree')}`
                          : vol.freeSpaceFormatted || '—'}
                      </span>
                    </div>

                    <div className="w-full h-1.5 bg-[#111113] rounded-full overflow-hidden border border-zinc-800/80">
                      <div className={`h-full rounded-full ${health.bar}`} style={{ width: `${sharePct}%` }} />
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {vol.radarrPaths.map((p) => (
                        <span
                          key={`r-${p}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#111113] border border-zinc-800 text-[10px] font-mono text-zinc-300 max-w-full truncate"
                          title={p}
                        >
                          <Film size={9} className="text-amber-400 shrink-0" />
                          <span className="truncate">{p}</span>
                        </span>
                      ))}
                      {vol.sonarrPaths.map((p) => (
                        <span
                          key={`s-${p}`}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#111113] border border-zinc-800 text-[10px] font-mono text-zinc-300 max-w-full truncate"
                          title={p}
                        >
                          <Tv size={9} className="text-sky-400 shrink-0" />
                          <span className="truncate">{p}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {(activeTab === 'all' || activeTab === 'radarr') &&
                movieFolders.map((folder, idx) => {
                  const health = getSpaceHealth(folder.freeSpace);
                  return (
                    <div
                      key={`movie-${folder.path}-${idx}`}
                      className="p-3 rounded-xl bg-[#09090b] border border-zinc-800 hover:border-zinc-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-[#111113] text-amber-300 border border-amber-500/25 flex items-center gap-1 shrink-0">
                          <Film size={10} />
                          <span>{t('settings.kpiRadarr')}</span>
                        </span>
                        <span className="text-xs font-mono text-zinc-200 truncate flex items-center gap-1.5" title={folder.path}>
                          <Folder size={11} className="text-zinc-500 shrink-0" />
                          <span className="truncate">{folder.path}</span>
                        </span>
                      </div>
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border shrink-0 self-start sm:self-auto ${health.badge}`}>
                        {folder.freeSpace !== undefined
                          ? `${formatBytes(folder.freeSpace)} ${t('settings.storageFree')}`
                          : folder.freeSpaceFormatted}
                      </span>
                    </div>
                  );
                })}

              {(activeTab === 'all' || activeTab === 'sonarr') &&
                tvFolders.map((folder, idx) => {
                  const health = getSpaceHealth(folder.freeSpace);
                  return (
                    <div
                      key={`tv-${folder.path}-${idx}`}
                      className="p-3 rounded-xl bg-[#09090b] border border-zinc-800 hover:border-zinc-700 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-[#111113] text-sky-300 border border-sky-500/25 flex items-center gap-1 shrink-0">
                          <Tv size={10} />
                          <span>{t('settings.kpiSonarr')}</span>
                        </span>
                        <span className="text-xs font-mono text-zinc-200 truncate flex items-center gap-1.5" title={folder.path}>
                          <Folder size={11} className="text-zinc-500 shrink-0" />
                          <span className="truncate">{folder.path}</span>
                        </span>
                      </div>
                      <span className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold border shrink-0 self-start sm:self-auto ${health.badge}`}>
                        {folder.freeSpace !== undefined
                          ? `${formatBytes(folder.freeSpace)} ${t('settings.storageFree')}`
                          : folder.freeSpaceFormatted}
                      </span>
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
