import React, { useState, useMemo, useEffect } from 'react';
import {
  Terminal,
  RefreshCw,
  Search,
  X,
  Download,
  Copy,
  Check,
  Pause,
  Play,
  Info,
  AlertTriangle,
  AlertCircle,
  Clock,
} from 'lucide-react';
import { ActivityLog } from '../types';
import { useI18n } from '../i18n';

interface LogsViewProps {
  logs: ActivityLog[];
  onRefresh: () => Promise<void> | void;
}

type LevelFilter = 'all' | 'info' | 'warn' | 'error';
type ServiceFilter = 'all' | 'Jellyfin' | 'Radarr' | 'Sonarr' | 'qBittorrent' | 'Jellyseerr' | 'System';

const SERVICES: ServiceFilter[] = ['all', 'Jellyfin', 'Radarr', 'Sonarr', 'qBittorrent', 'Jellyseerr', 'System'];

export function LogsView({ logs, onRefresh }: LogsViewProps) {
  const { t, locale } = useI18n();
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all');
  const [serviceFilter, setServiceFilter] = useState<ServiceFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLive, setIsLive] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showFullDate, setShowFullDate] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const onRefreshRef = React.useRef(onRefresh);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  // Live polling when active & tab visible
  useEffect(() => {
    if (!isLive) return;
    const interval = setInterval(() => {
      if (!document.hidden) {
        onRefreshRef.current();
      }
    }, 4000);
    return () => clearInterval(interval);
  }, [isLive]);

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setIsRefreshing(false), 250);
    }
  };

  // Stats
  const stats = useMemo(() => {
    const total = logs.length;
    const info = logs.filter((l) => l.level === 'info').length;
    const warn = logs.filter((l) => l.level === 'warn').length;
    const error = logs.filter((l) => l.level === 'error').length;
    return { total, info, warn, error };
  }, [logs]);

  // Filtered logs
  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return logs.filter((log) => {
      if (levelFilter !== 'all' && log.level !== levelFilter) return false;
      if (serviceFilter !== 'all' && log.service !== serviceFilter) return false;
      if (q) {
        const hay = `${log.service} ${log.level} ${log.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [logs, levelFilter, serviceFilter, searchQuery]);

  const formatTimestamp = (iso: string) => {
    try {
      const d = new Date(iso);
      if (showFullDate) {
        return d.toLocaleString(locale, {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
      }
      return d.toLocaleTimeString(locale, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const serializeLogs = (items: ActivityLog[]) =>
    items
      .map((l) => `[${new Date(l.timestamp).toISOString()}] [${l.level.toUpperCase()}] [${l.service}] ${l.message}`)
      .join('\n');

  const handleCopyAll = async () => {
    try {
      await navigator.clipboard.writeText(serializeLogs(filteredLogs));
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyLine = async (log: ActivityLog) => {
    try {
      await navigator.clipboard.writeText(
        `[${formatTimestamp(log.timestamp)}] [${log.level.toUpperCase()}] [${log.service}] ${log.message}`
      );
      setCopiedId(log.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore
    }
  };

  const handleExport = () => {
    const content = serializeLogs(filteredLogs);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jellyseerr-journal-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getServiceBadgeClass = (service: ActivityLog['service']) => {
    switch (service) {
      case 'Jellyfin':
        return 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25';
      case 'Radarr':
        return 'bg-amber-500/10 text-amber-300 border-amber-500/25';
      case 'Sonarr':
        return 'bg-sky-500/10 text-sky-300 border-sky-500/25';
      case 'qBittorrent':
        return 'bg-cyan-500/10 text-cyan-300 border-cyan-500/25';
      case 'Jellyseerr':
        return 'bg-zinc-800 text-zinc-100 border-zinc-700';
      default:
        return 'bg-[#111113] text-zinc-400 border-zinc-800';
    }
  };

  const getLevelBadge = (level: ActivityLog['level']) => {
    if (level === 'error') {
      return {
        label: 'ERR',
        badge: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
        dot: 'bg-rose-500',
        text: 'text-rose-200',
      };
    }
    if (level === 'warn') {
      return {
        label: 'WARN',
        badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        dot: 'bg-amber-400',
        text: 'text-amber-100/90',
      };
    }
    return {
      label: 'INFO',
      badge: 'bg-[#111113] text-zinc-400 border-zinc-800',
      dot: 'bg-emerald-500/70',
      text: 'text-zinc-300',
    };
  };

  return (
    <div className="space-y-5 text-left">
      {/* Unified Header + KPIs + Filters Panel */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5">
        {/* Top Row */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-white tracking-tight">{t('nav.logs')}</h1>
              <span className="px-2 py-0.5 rounded-md bg-[#09090b] border border-zinc-800 text-[10px] font-mono font-bold text-zinc-400 uppercase tracking-wider">
                {t('logs.badge')}
              </span>
            </div>
            <p className="text-xs text-zinc-400 max-w-2xl">
              {t('logs.subtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setIsLive((prev) => !prev)}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                isLive
                  ? 'bg-[#09090b] border-emerald-500/30 text-emerald-400 hover:border-emerald-500/50'
                  : 'bg-[#09090b] border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700'
              }`}
              title={isLive ? t('logs.pauseTitle') : t('logs.resumeTitle')}
            >
              {isLive ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>LIVE</span>
                  <Pause size={11} className="ml-0.5 opacity-80" />
                </>
              ) : (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                  <span>PAUSE</span>
                  <Play size={11} className="ml-0.5 fill-current" />
                </>
              )}
            </button>

            <button
              onClick={handleCopyAll}
              disabled={filteredLogs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-40"
            >
              {copiedAll ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
              <span>{copiedAll ? t('logs.copied') : t('logs.copy')}</span>
            </button>

            <button
              onClick={handleExport}
              disabled={filteredLogs.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-40"
            >
              <Download size={13} />
              <span>{t('logs.export')}</span>
            </button>

            <button
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
              <span>{t('common.refresh')}</span>
            </button>
          </div>
        </div>

        {/* 4-Column KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('logs.totalEntries')}</p>
              <p className="text-xl font-bold text-white mt-0.5 font-mono">{stats.total}</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Terminal size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('logs.infos')}</p>
              <p className="text-xl font-bold text-zinc-200 mt-0.5 font-mono">{stats.info}</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Info size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('logs.warnings')}</p>
              <p className={`text-xl font-bold mt-0.5 font-mono ${stats.warn > 0 ? 'text-amber-400' : 'text-zinc-300'}`}>
                {stats.warn}
              </p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center">
              <AlertTriangle size={16} className={stats.warn > 0 ? 'text-amber-400' : 'text-zinc-500'} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('logs.errors')}</p>
              <p className={`text-xl font-bold mt-0.5 font-mono ${stats.error > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                {stats.error}
              </p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center">
              <AlertCircle size={16} className={stats.error > 0 ? 'text-rose-400' : 'text-emerald-400'} />
            </div>
          </div>
        </div>

        {/* Filters & Search Toolbar */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pt-3 border-t border-zinc-800/80">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Level Filters */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  { id: 'all', label: t('logs.filterAll'), count: stats.total },
                  { id: 'info', label: t('logs.filterInfo'), count: stats.info },
                  { id: 'warn', label: t('logs.filterWarn'), count: stats.warn },
                  { id: 'error', label: t('logs.filterError'), count: stats.error },
                ] as const
              ).map((tab) => {
                const active = levelFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setLevelFilter(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer border ${
                      active
                        ? 'bg-white text-zinc-950 border-white'
                        : 'bg-[#09090b] text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 rounded text-[10px] font-mono font-bold ${
                        active ? 'bg-zinc-950/15 text-zinc-950' : 'bg-zinc-900 text-zinc-400'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="hidden sm:block h-5 w-px bg-zinc-800 mx-0.5" />

            {/* Service Filters */}
            <div className="flex items-center gap-1 flex-wrap">
              {SERVICES.map((svc) => {
                const active = serviceFilter === svc;
                return (
                  <button
                    key={svc}
                    onClick={() => setServiceFilter(svc)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-semibold transition-colors cursor-pointer border ${
                      active
                        ? 'bg-zinc-800 text-white border-zinc-600'
                        : 'bg-[#09090b] text-zinc-400 border-zinc-800/80 hover:text-zinc-200 hover:border-zinc-700'
                    }`}
                  >
                    {svc === 'all' ? t('logs.allServices') : svc}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Search Input */}
          <div className="relative w-full xl:w-64 shrink-0">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('logs.searchPlaceholder')}
              className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-8 pr-8 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-zinc-500 transition-colors"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Console Stream Panel */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl overflow-hidden flex flex-col">
        {/* Console Sub-bar */}
        <div className="px-4 py-2.5 bg-[#09090b] border-b border-zinc-800 flex items-center justify-between gap-3 text-[11px] font-mono text-zinc-500">
          <div className="flex items-center gap-2">
            <Terminal size={13} className="text-zinc-400" />
            <span>
              {t('logs.showing')} <span className="text-zinc-200 font-bold">{filteredLogs.length}</span> / {logs.length} {t('logs.entries')}
            </span>
          </div>

          <button
            onClick={() => setShowFullDate((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border transition-colors cursor-pointer ${
              showFullDate
                ? 'bg-zinc-900 border-zinc-700 text-zinc-200'
                : 'bg-transparent border-zinc-800 text-zinc-500 hover:text-zinc-300'
            }`}
          >
            <Clock size={11} />
            <span>{showFullDate ? t('logs.dateAndTime') : t('logs.timeOnly')}</span>
          </button>
        </div>

        {/* Log Lines */}
        <div className="h-[560px] overflow-y-auto bg-[#09090b] font-mono text-xs divide-y divide-zinc-900/90">
          {filteredLogs.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-10 text-center space-y-2">
              <Terminal size={28} className="text-zinc-700" />
              <p className="text-sm font-sans font-semibold text-zinc-300">{t('logs.emptyTitle')}</p>
              <p className="text-xs font-sans text-zinc-500">
                {logs.length === 0
                  ? t('logs.emptyLog')
                  : t('logs.emptyFiltered')}
              </p>
            </div>
          ) : (
            filteredLogs.map((log) => {
              const lvl = getLevelBadge(log.level);
              return (
                <div
                  key={log.id}
                  className="group px-4 py-2.5 hover:bg-[#111113] transition-colors flex items-start gap-3"
                >
                  {/* Level dot */}
                  <span className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${lvl.dot}`} />

                  {/* Timestamp */}
                  <span className="text-zinc-500 tabular-nums shrink-0 select-none text-[11px] pt-0.5">
                    {formatTimestamp(log.timestamp)}
                  </span>

                  {/* Level badge */}
                  <span
                    className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider border shrink-0 w-[42px] text-center ${lvl.badge}`}
                  >
                    {lvl.label}
                  </span>

                  {/* Service badge */}
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border shrink-0 min-w-[78px] text-center ${getServiceBadgeClass(
                      log.service
                    )}`}
                  >
                    {log.service}
                  </span>

                  {/* Message */}
                  <span className={`flex-1 break-words leading-relaxed ${lvl.text}`}>{log.message}</span>

                  {/* Copy line button */}
                  <button
                    onClick={() => handleCopyLine(log)}
                    title={t('logs.copyLine')}
                    className="opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-white p-1 rounded hover:bg-zinc-800 transition-all shrink-0 cursor-pointer"
                  >
                    {copiedId === log.id ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
