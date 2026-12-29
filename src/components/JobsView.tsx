import React, { useState, useEffect, useMemo } from 'react';
import { getApiErrorMessage } from '../lib/apiError';
import { ListRowsSkeleton } from './Skeleton';
import { useI18n } from '../i18n';
import {
  Play,
  Pencil,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  Calendar,
  RefreshCw,
  Search,
  Activity,
  Terminal,
  Layers,
} from 'lucide-react';

export interface JobItem {
  id: string;
  name: string;
  type: 'process' | 'command';
  cron: string;
  handler: string;
  lastRun?: string;
  updatedAt?: string;
  nextRun?: string | null;
  nextRunFormatted?: string;
  nextRunRelative?: string;
  humanCron?: string;
  isRunning?: boolean;
  progress?: number;
  currentStep?: string;
}

type JobFilter = 'all' | 'running' | 'process' | 'command';

function formatHumanCron(cron: string, lang: 'fr' | 'en', days: string[]): string {
  const c = (cron || '').trim();
  if (c === '* * * * *') return lang === 'en' ? 'Every minute' : 'Toutes les minutes';
  const minMatch = c.match(/^\*\/(\d+)\s+\*\s+\*\s+\*\s+\*$/);
  if (minMatch) {
    const n = minMatch[1];
    return lang === 'en' ? `Every ${n} minutes` : `Toutes les ${n} minutes`;
  }
  const hourMatch = c.match(/^0\s+\*\/(\d+)\s+\*\s+\*\s+\*$/);
  if (hourMatch) {
    const n = hourMatch[1];
    return lang === 'en' ? `Every ${n} hours` : `Toutes les ${n} heures`;
  }
  if (c === '0 * * * *') return lang === 'en' ? 'Every hour' : 'Toutes les heures';
  const dailyMatch = c.match(/^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/);
  if (dailyMatch) {
    const hh = dailyMatch[2].padStart(2, '0');
    const mm = dailyMatch[1].padStart(2, '0');
    return lang === 'en' ? `Daily at ${hh}:${mm}` : `Tous les jours à ${hh}h${mm}`;
  }
  const weeklyMatch = c.match(/^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+(\d)$/);
  if (weeklyMatch) {
    const hh = weeklyMatch[2].padStart(2, '0');
    const mm = weeklyMatch[1].padStart(2, '0');
    const dayName = days[parseInt(weeklyMatch[3], 10)] || days[0];
    return lang === 'en' ? `Every ${dayName} at ${hh}:${mm}` : `Chaque ${dayName.toLowerCase()} à ${hh}h${mm}`;
  }
  return c;
}

function formatRelativeNextRun(iso: string | null | undefined, lang: 'fr' | 'en'): string | null {
  if (!iso) return null;
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return null;
  const diffSec = Math.max(0, Math.round((target - Date.now()) / 1000));
  if (diffSec < 60) return lang === 'en' ? `in ${diffSec}s` : `dans ${diffSec}s`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) {
    return lang === 'en'
      ? `in ${diffMin} minute${diffMin > 1 ? 's' : ''}`
      : `dans ${diffMin} minute${diffMin > 1 ? 's' : ''}`;
  }
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) {
    return lang === 'en'
      ? `in ${diffHours} hour${diffHours > 1 ? 's' : ''}`
      : `dans ${diffHours} heure${diffHours > 1 ? 's' : ''}`;
  }
  const diffDays = Math.round(diffHours / 24);
  return lang === 'en'
    ? `in ${diffDays} day${diffDays > 1 ? 's' : ''}`
    : `dans ${diffDays} jour${diffDays > 1 ? 's' : ''}`;
}

export function JobsView() {
  const { t, lang } = useI18n();
  const presets = useMemo(
    () => [
      { label: t('jobs.preset5min'), value: '5min', cron: '*/5 * * * *' },
      { label: t('jobs.preset15min'), value: '15min', cron: '*/15 * * * *' },
      { label: t('jobs.preset30min'), value: '30min', cron: '*/30 * * * *' },
      { label: t('jobs.preset1hour'), value: '1hour', cron: '0 * * * *' },
      { label: t('jobs.presetDaily'), value: 'daily', cron: '0 4 * * *' },
      { label: t('jobs.presetWeekly'), value: 'weekly', cron: '0 0 * * 0' },
      { label: t('jobs.presetCustom'), value: 'custom', cron: '' },
    ],
    [t]
  );
  const daysOfWeek = useMemo(
    () => [
      { label: t('jobs.day0'), value: 0 },
      { label: t('jobs.day1'), value: 1 },
      { label: t('jobs.day2'), value: 2 },
      { label: t('jobs.day3'), value: 3 },
      { label: t('jobs.day4'), value: 4 },
      { label: t('jobs.day5'), value: 5 },
      { label: t('jobs.day6'), value: 6 },
    ],
    [t]
  );
  const dayLabels = useMemo(() => daysOfWeek.map((d) => d.label), [daysOfWeek]);
  const getJobDisplayName = (job: JobItem) => t(`jobs.names.${job.handler}`, { defaultValue: job.name });
  const getJobDescription = (job: JobItem) => t(`jobs.descriptions.${job.handler}`, { defaultValue: '' });
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSyncingAvailability, setIsSyncingAvailability] = useState(false);
  const [runningJobId, setRunningJobId] = useState<string | null>(null);
  const [editingJob, setEditingJob] = useState<JobItem | null>(null);
  const [filter, setFilter] = useState<JobFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Notification toast
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Edit Modal form state
  const [selectedPreset, setSelectedPreset] = useState<string>('5min');
  const [dailyHour, setDailyHour] = useState<number>(4);
  const [weeklyDay, setWeeklyDay] = useState<number>(0);
  const [weeklyHour, setWeeklyHour] = useState<number>(0);
  const [customCron, setCustomCron] = useState<string>('');
  const [isSaving, setIsSaving] = useState(false);

  // Auto-dismiss toast
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // Fetch jobs from backend
  const fetchJobs = async (silent = false) => {
    if (!silent) setIsLoading(true);
    else setIsRefreshing(true);
    try {
      const res = await fetch('/api/jobs');
      const data = await res.json();
      if (data.jobs) {
        setJobs(data.jobs);
      }
    } catch (err) {
      console.error('Erreur lors du chargement des tâches:', err);
    } finally {
      if (!silent) setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  const hasRunningJob = jobs.some((j) => j.isRunning);

  useEffect(() => {
    fetchJobs();
  }, []);

  useEffect(() => {
    const intervalTime = hasRunningJob ? 2000 : 5000;
    const interval = setInterval(() => {
      if (!document.hidden) {
        fetchJobs(true);
      }
    }, intervalTime);
    return () => clearInterval(interval);
  }, [hasRunningJob]);

  // Stats
  const stats = useMemo(() => {
    const total = jobs.length;
    const running = jobs.filter((j) => j.isRunning).length;
    const processes = jobs.filter((j) => j.type === 'process').length;
    const commands = jobs.filter((j) => j.type === 'command').length;
    return { total, running, processes, commands };
  }, [jobs]);

  // Filtered jobs
  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobs.filter((job) => {
      if (filter === 'running' && !job.isRunning) return false;
      if (filter === 'process' && job.type !== 'process') return false;
      if (filter === 'command' && job.type !== 'command') return false;
      if (q) {
        const displayName = getJobDisplayName(job);
        const hay = `${displayName} ${job.name} ${formatHumanCron(job.cron, lang, dayLabels)} ${job.cron} ${job.type}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [jobs, filter, searchQuery]);

  // Force instant availability sync (Jellyfin SQLite + Radarr + Sonarr)
  const handleSyncAvailability = async () => {
    setIsSyncingAvailability(true);
    try {
      const res = await fetch('/api/requests/sync', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        setToast({
          type: 'success',
          message:
            lang === 'en'
              ? `Availability synced: ${data.availableCount}/${data.totalRequests} available (${data.updatedCount} updated).`
              : `Disponibilités synchronisées : ${data.availableCount}/${data.totalRequests} disponibles (${data.updatedCount} mise${data.updatedCount > 1 ? 's' : ''} à jour).`,
        });
      } else {
        setToast({ type: 'error', message: getApiErrorMessage(data, t('jobs.toastSyncError')) });
      }
    } catch {
      setToast({ type: 'error', message: t('jobs.toastNetworkError') });
    } finally {
      setIsSyncingAvailability(false);
    }
  };

  // Execute job immediately
  const handleRunJob = async (job: JobItem) => {
    setRunningJobId(job.id);
    try {
      const res = await fetch(`/api/jobs/${job.id}/run`, { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        setToast({ type: 'success', message: t('jobs.toastRunSuccess', { name: getJobDisplayName(job) }) });
        fetchJobs(true);
      } else {
        setToast({ type: 'error', message: getApiErrorMessage(data, t('jobs.toastRunError')) });
      }
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || t('jobs.toastRunError') });
    } finally {
      setRunningJobId(null);
    }
  };

  // Open Edit Modal
  const handleOpenEditModal = (job: JobItem) => {
    setEditingJob(job);

    // Reset every schedule field so values from the previously edited job never
    // leak into this one (e.g. opening a custom job then a daily preset).
    setDailyHour(4);
    setWeeklyDay(0);
    setWeeklyHour(0);
    setCustomCron('');

    const currentCron = job.cron.trim();

    if (currentCron === '*/5 * * * *') {
      setSelectedPreset('5min');
    } else if (currentCron === '*/15 * * * *') {
      setSelectedPreset('15min');
    } else if (currentCron === '*/30 * * * *') {
      setSelectedPreset('30min');
    } else if (currentCron === '0 * * * *') {
      setSelectedPreset('1hour');
    } else {
      const matchDaily = currentCron.match(/^0\s+(\d{1,2})\s+\*\s+\*\s+\*$/);
      if (matchDaily) {
        setSelectedPreset('daily');
        setDailyHour(parseInt(matchDaily[1], 10));
      } else {
        const matchWeekly = currentCron.match(/^0\s+(\d{1,2})\s+\*\s+\*\s+(\d)$/);
        if (matchWeekly) {
          setSelectedPreset('weekly');
          setWeeklyHour(parseInt(matchWeekly[1], 10));
          setWeeklyDay(parseInt(matchWeekly[2], 10));
        } else {
          setSelectedPreset('custom');
          setCustomCron(currentCron);
        }
      }
    }
  };

  // Calculate computed cron expression from form state
  const getComputedCron = (): string => {
    if (selectedPreset === '5min') return '*/5 * * * *';
    if (selectedPreset === '15min') return '*/15 * * * *';
    if (selectedPreset === '30min') return '*/30 * * * *';
    if (selectedPreset === '1hour') return '0 * * * *';
    if (selectedPreset === 'daily') return `0 ${dailyHour} * * *`;
    if (selectedPreset === 'weekly') return `0 ${weeklyHour} * * ${weeklyDay}`;
    return customCron;
  };

  // Save new cron schedule
  const handleSaveCron = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingJob) return;

    const finalCron = getComputedCron().trim();
    if (!finalCron) {
      setToast({ type: 'error', message: t('jobs.toastCronRequired') });
      return;
    }

    setIsSaving(true);
    try {
      const res = await fetch(`/api/jobs/${editingJob.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cron: finalCron }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setToast({ type: 'success', message: t('jobs.toastCronUpdated', { name: getJobDisplayName(editingJob) }) });
        setEditingJob(null);
        fetchJobs(true);
      } else {
        setToast({ type: 'error', message: getApiErrorMessage(data, t('jobs.toastCronInvalid')) });
      }
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || t('jobs.toastSaveError') });
    } finally {
      setIsSaving(false);
    }
  };

  const formatLastRun = (iso?: string) => {
    if (!iso) return null;
    try {
      return new Date(iso).toLocaleString(lang === 'en' ? 'en-US' : 'fr-FR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return null;
    }
  };

  return (
    <div className="space-y-5 text-left">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-2xl border flex items-center gap-3 backdrop-blur-md transition-all ${
            toast.type === 'success'
              ? 'bg-[#111113]/95 text-emerald-300 border-emerald-500/40'
              : 'bg-[#111113]/95 text-rose-300 border-rose-500/40'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
          ) : (
            <AlertCircle size={16} className="text-rose-400 shrink-0" />
          )}
          <span className="text-xs font-medium text-zinc-100">{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="ml-1 text-zinc-500 hover:text-white transition-colors cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Unified Header + KPI + Filters Panel */}
      <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-5 space-y-5">
        {/* Top Row */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-white tracking-tight">{t('nav.jobs')}</h1>
              <span className="px-2 py-0.5 rounded-md bg-[#09090b] border border-zinc-800 text-[10px] font-mono font-bold text-zinc-400 uppercase tracking-wider">
                {t('jobs.badge')}
              </span>
            </div>
            <p className="text-xs text-zinc-400 max-w-2xl">
              {t('jobs.subtitle')}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap md:flex-nowrap shrink-0 self-start md:self-auto">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#09090b] border border-zinc-800 text-[11px] font-mono text-emerald-400">
              <span className={`w-1.5 h-1.5 rounded-full bg-emerald-400 ${hasRunningJob ? 'animate-ping' : 'animate-pulse'}`} />
              <span>SYNC {hasRunningJob ? '2S' : '5S'}</span>
            </div>
            <button
              onClick={handleSyncAvailability}
              disabled={isSyncingAvailability}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer disabled:opacity-60"
              title={t('jobs.syncAvailabilityTitle')}
            >
              {isSyncingAvailability ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} className="text-emerald-400" />}
              <span>{t('jobs.syncAvailability')}</span>
            </button>
            <button
              onClick={() => fetchJobs(true)}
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
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('jobs.totalJobs')}</p>
              <p className="text-xl font-bold text-white mt-0.5 font-mono">{stats.total}</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Calendar size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('jobs.running')}</p>
              <div className="flex items-center gap-2 mt-0.5">
                <span className={`w-2 h-2 rounded-full ${stats.running > 0 ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-600'}`} />
                <p className={`text-xl font-bold font-mono ${stats.running > 0 ? 'text-emerald-400' : 'text-zinc-300'}`}>
                  {stats.running}
                </p>
              </div>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Activity size={16} className={stats.running > 0 ? 'text-emerald-400' : 'text-zinc-400'} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('jobs.processes')}</p>
              <p className="text-xl font-bold text-white mt-0.5 font-mono">{stats.processes}</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Layers size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">{t('jobs.commands')}</p>
              <p className="text-xl font-bold text-white mt-0.5 font-mono">{stats.commands}</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Terminal size={16} />
            </div>
          </div>
        </div>

        {/* Filter Bar & Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-zinc-800/80">
          <div className="flex items-center gap-1.5 flex-wrap pt-2 sm:pt-2">
            {(
              [
                { id: 'all', label: t('jobs.filterAll'), count: stats.total },
                { id: 'running', label: t('jobs.filterRunning'), count: stats.running },
                { id: 'process', label: t('jobs.filterProcess'), count: stats.processes },
                { id: 'command', label: t('jobs.filterCommand'), count: stats.commands },
              ] as const
            ).map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setFilter(tab.id)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer border ${
                    active
                      ? 'bg-white text-zinc-950 border-white'
                      : 'bg-[#09090b] text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-bold ${
                      active ? 'bg-zinc-950/15 text-zinc-950' : 'bg-zinc-900 text-zinc-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-64 pt-0 sm:pt-2">
            <Search size={14} className="absolute left-3 top-1/2 sm:top-[calc(50%+4px)] -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('jobs.searchPlaceholder')}
              className="w-full bg-[#09090b] border border-zinc-800 rounded-lg pl-8 pr-8 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-zinc-500 transition-colors"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 sm:top-[calc(50%+4px)] -translate-y-1/2 text-zinc-500 hover:text-white cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Jobs Cards List */}
      {isLoading ? (
        <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-4">
          <ListRowsSkeleton count={6} />
        </div>
      ) : filteredJobs.length === 0 ? (
        <div className="bg-[#111113] border border-zinc-800 rounded-2xl p-12 text-center space-y-2">
          <Clock size={28} className="mx-auto text-zinc-400" />
          <p className="text-sm font-semibold text-zinc-300">{t('jobs.emptyTitle')}</p>
          <p className="text-xs text-zinc-500">
            {t('jobs.emptyDesc')}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredJobs.map((job) => {
            const isProcess = job.type === 'process';
            const isRunningThis = runningJobId === job.id || Boolean(job.isRunning);
            const lastRunStr = formatLastRun(job.lastRun);
            const nextRunStr = job.nextRun
              ? new Date(job.nextRun).toLocaleString(lang === 'en' ? 'en-US' : 'fr-FR', {
                  day: '2-digit',
                  month: '2-digit',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : t('jobs.unknown');
            const nextRunRel = formatRelativeNextRun(job.nextRun, lang);
            const humanCronStr = formatHumanCron(job.cron, lang, dayLabels);
            const jobDisplayName = getJobDisplayName(job);
            const jobDescription = getJobDescription(job);

            return (
              <div
                key={job.id}
                className={`bg-[#111113] border rounded-xl p-4 transition-colors ${
                  job.isRunning
                    ? 'border-zinc-600'
                    : 'border-zinc-800 hover:border-zinc-600'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  {/* Left: Icon + Title + Schedule Meta */}
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <div
                      className={`w-10 h-10 rounded-xl bg-[#09090b] border flex items-center justify-center shrink-0 mt-0.5 ${
                        job.isRunning ? 'border-emerald-500/40 text-emerald-400' : 'border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {job.isRunning ? (
                        <Loader2 size={17} className="animate-spin" />
                      ) : isProcess ? (
                        <Layers size={16} />
                      ) : (
                        <Terminal size={16} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-bold text-white truncate">{jobDisplayName}</h3>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider border ${
                            isProcess
                              ? 'bg-[#09090b] text-zinc-300 border-zinc-800'
                              : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                          }`}
                        >
                          {isProcess ? t('jobs.typeProcess') : t('jobs.typeCommand')}
                        </span>
                        {job.isRunning ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            {t('jobs.statusRunning')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-mono text-zinc-400 bg-[#09090b] border border-zinc-800/80">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500/70" />
                            {t('jobs.statusScheduled')}
                          </span>
                        )}
                      </div>

                      {jobDescription && (
                        <p className="text-[11px] text-zinc-500 leading-snug">
                          {jobDescription}
                        </p>
                      )}

                      <div className="flex items-center gap-2.5 flex-wrap text-[11px] text-zinc-400">
                        {humanCronStr && (
                          <span className="inline-flex items-center gap-1.5">
                            <Clock size={12} className="text-zinc-500" />
                            <span className="text-zinc-300">{humanCronStr}</span>
                          </span>
                        )}
                        <code className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#09090b] border border-zinc-800 text-zinc-400">
                          {job.cron}
                        </code>
                        {lastRunStr && (
                          <span className="text-[11px] text-zinc-500 font-mono">
                            {t('jobs.lastRun')} <span className="text-zinc-400">{lastRunStr}</span>
                          </span>
                        )}
                      </div>

                      {/* Live Progress Bar when running */}
                      {job.isRunning && (
                        <div className="pt-2 space-y-1.5 max-w-xl">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="text-zinc-300 truncate pr-3" title={job.currentStep}>
                              {job.currentStep || t('jobs.runningFallback')}
                            </span>
                            <span className="text-white font-bold shrink-0">{job.progress ?? 0}%</span>
                          </div>
                          <div className="w-full h-1.5 bg-[#09090b] rounded-full overflow-hidden border border-zinc-800">
                            <div
                              className="h-full bg-white rounded-full transition-all duration-300"
                              style={{ width: `${Math.max(4, job.progress ?? 0)}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Right: Next Run + Action Buttons */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between lg:justify-end gap-3.5 pt-3 lg:pt-0 border-t lg:border-t-0 border-zinc-800/80 shrink-0">
                    <div className="text-left lg:text-right min-w-[155px]">
                      <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                        {t('jobs.nextRun')}
                      </p>
                      <p className="text-xs font-mono font-semibold text-zinc-200 mt-0.5">
                        {nextRunStr}
                      </p>
                      {nextRunRel && (
                        <p className="text-[11px] text-zinc-400">{nextRunRel}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleOpenEditModal(job)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer"
                      >
                        <Pencil size={12} />
                        <span>{t('jobs.edit')}</span>
                      </button>

                      <button
                        onClick={() => handleRunJob(job)}
                        disabled={isRunningThis}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 active:scale-[0.98] text-zinc-950 font-bold text-xs transition-all cursor-pointer disabled:opacity-50"
                      >
                        {isRunningThis ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Play size={12} className="fill-current" />
                        )}
                        <span>{isRunningThis ? t('jobs.runningBtn') : t('jobs.run')}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Cron Schedule Modal */}
      {editingJob && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingJob(null);
          }}
        >
          <div className="bg-[#111113] border border-zinc-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl text-left">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between bg-[#09090b]/60">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-[#09090b] border border-zinc-800 flex items-center justify-center text-zinc-300">
                  <Clock size={15} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">{t('jobs.modalTitle')}</h3>
                  <p className="text-[11px] text-zinc-400 truncate max-w-[320px]">{getJobDisplayName(editingJob)}</p>
                </div>
              </div>
              <button
                onClick={() => setEditingJob(null)}
                className="text-zinc-500 hover:text-white p-1.5 rounded-lg hover:bg-zinc-900 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <form onSubmit={handleSaveCron} className="p-5 space-y-4">
              {/* Current Schedule Summary */}
              <div className="bg-[#09090b] p-3.5 rounded-xl border border-zinc-800 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                    {t('jobs.currentFrequency')}
                  </p>
                  <p className="text-xs font-semibold text-zinc-200">{formatHumanCron(editingJob.cron, lang, dayLabels) || t('jobs.custom')}</p>
                </div>
                <code className="text-xs font-mono bg-[#111113] border border-zinc-800 text-zinc-300 px-2.5 py-1 rounded-lg">
                  {editingJob.cron}
                </code>
              </div>

              {/* Preset Selector Pills */}
              <div className="space-y-2">
                <label className="text-[11px] font-mono uppercase tracking-wider font-bold text-zinc-400 block">
                  {t('jobs.newFrequency')}
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {presets.map((p) => {
                    const active = selectedPreset === p.value;
                    return (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setSelectedPreset(p.value)}
                        className={`px-2.5 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-zinc-950 border-white'
                            : 'bg-[#09090b] text-zinc-300 border-zinc-800 hover:border-zinc-600 hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dynamic Preset Inputs */}
              {selectedPreset === 'daily' && (
                <div className="p-3.5 bg-[#09090b] border border-zinc-800 rounded-xl space-y-2">
                  <label htmlFor="jobs-daily-hour" className="text-xs font-semibold text-zinc-300 block">
                    {t('jobs.dailyHourLabel')}
                  </label>
                  <select
                    id="jobs-daily-hour"
                    value={dailyHour}
                    onChange={(e) => setDailyHour(parseInt(e.target.value, 10))}
                    className="w-full bg-[#111113] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500 font-mono"
                  >
                    {Array.from({ length: 24 }).map((_, h) => (
                      <option key={h} value={h}>
                        {t('jobs.atHour', { hour: h.toString().padStart(2, '0') })}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedPreset === 'weekly' && (
                <div className="p-3.5 bg-[#09090b] border border-zinc-800 rounded-xl grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="jobs-weekly-day" className="text-xs font-semibold text-zinc-300 block">{t('jobs.day')}</label>
                    <select
                      id="jobs-weekly-day"
                      value={weeklyDay}
                      onChange={(e) => setWeeklyDay(parseInt(e.target.value, 10))}
                      className="w-full bg-[#111113] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500"
                    >
                      {daysOfWeek.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="jobs-weekly-hour" className="text-xs font-semibold text-zinc-300 block">{t('jobs.hour')}</label>
                    <select
                      id="jobs-weekly-hour"
                      value={weeklyHour}
                      onChange={(e) => setWeeklyHour(parseInt(e.target.value, 10))}
                      className="w-full bg-[#111113] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500 font-mono"
                    >
                      {Array.from({ length: 24 }).map((_, h) => (
                        <option key={h} value={h}>
                          {t('jobs.atHour', { hour: h.toString().padStart(2, '0') })}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {selectedPreset === 'custom' && (
                <div className="p-3.5 bg-[#09090b] border border-zinc-800 rounded-xl space-y-2">
                  <label htmlFor="jobs-custom-cron" className="text-xs font-semibold text-zinc-300 block">
                    {t('jobs.customCronLabel')}
                  </label>
                  <input
                    id="jobs-custom-cron"
                    type="text"
                    value={customCron}
                    placeholder="Ex: 0 4 * * *"
                    onChange={(e) => setCustomCron(e.target.value)}
                    className="w-full bg-[#111113] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-zinc-500 tracking-wider"
                  />
                  <p className="text-[10px] text-zinc-500 font-mono">
                    {t('jobs.cronFormatHint')}
                  </p>
                </div>
              )}

              {/* Preview computed expression */}
              <div className="p-3 bg-[#09090b] border border-zinc-800 rounded-xl flex items-center justify-between text-xs font-mono">
                <span className="text-[11px] text-zinc-400">{t('jobs.appliedExpression')}</span>
                <code className="font-bold text-white bg-[#111113] px-2.5 py-0.5 rounded border border-zinc-700">
                  {getComputedCron() || t('jobs.invalid')}
                </code>
              </div>

              {/* Modal Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setEditingJob(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-zinc-300 hover:text-white bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 transition-colors cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-white hover:bg-zinc-200 text-zinc-950 transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSaving && <Loader2 size={13} className="animate-spin" />}
                  <span>{t('common.save')}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
