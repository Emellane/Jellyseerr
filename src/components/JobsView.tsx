import React, { useState, useEffect, useMemo } from 'react';
import { ListRowsSkeleton } from './Skeleton';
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

const PRESETS = [
  { label: '5 min', fullLabel: 'Toutes les 5 minutes', value: '5min', cron: '*/5 * * * *' },
  { label: '15 min', fullLabel: 'Toutes les 15 minutes', value: '15min', cron: '*/15 * * * *' },
  { label: '30 min', fullLabel: 'Toutes les 30 minutes', value: '30min', cron: '*/30 * * * *' },
  { label: '1 heure', fullLabel: 'Une fois par heure', value: '1hour', cron: '0 * * * *' },
  { label: 'Quotidien', fullLabel: 'Une fois par jour', value: 'daily', cron: '0 4 * * *' },
  { label: 'Hebdo', fullLabel: 'Une fois par semaine', value: 'weekly', cron: '0 0 * * 0' },
  { label: 'Personnalisé', fullLabel: 'Expression Cron personnalisée', value: 'custom', cron: '' },
];

const DAYS_OF_WEEK = [
  { label: 'Dimanche', value: 0 },
  { label: 'Lundi', value: 1 },
  { label: 'Mardi', value: 2 },
  { label: 'Mercredi', value: 3 },
  { label: 'Jeudi', value: 4 },
  { label: 'Vendredi', value: 5 },
  { label: 'Samedi', value: 6 },
];

type JobFilter = 'all' | 'running' | 'process' | 'command';

const JOB_DESCRIPTIONS: Record<string, string> = {
  scan_recent_jellyfin: 'Indexe rapidement les derniers films et séries ajoutés dans Jellyfin.',
  scan_full_jellyfin: 'Analyse complète de toutes les bibliothèques Jellyfin actives dans SQLite.',
  scan_radarr: 'Synchronise le catalogue de films et leur état de téléchargement depuis Radarr.',
  scan_sonarr: 'Synchronise les séries, saisons et épisodes disponibles depuis Sonarr.',
  sync_media_availability: 'Croise Jellyfin, Radarr et Sonarr pour passer les demandes en Disponible.',
  sync_downloads: 'Met à jour la progression de la file d’attente active (Radarr / Sonarr / qBittorrent).',
  reset_download_sync: 'Réinitialise le suivi de synchronisation de la file de téléchargements.',
  clean_image_cache: 'Vide le cache mémoire des jaquettes et images proxy Jellyfin.',
};

export function JobsView() {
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
        const hay = `${job.name} ${job.humanCron || ''} ${job.cron} ${job.type}`.toLowerCase();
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
          message: `Disponibilités synchronisées : ${data.availableCount}/${data.totalRequests} disponibles (${data.updatedCount} mise${data.updatedCount > 1 ? 's' : ''} à jour).`,
        });
      } else {
        setToast({ type: 'error', message: data.error || 'Échec de la synchronisation des disponibilités.' });
      }
    } catch {
      setToast({ type: 'error', message: 'Erreur réseau lors de la synchronisation.' });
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
        setToast({ type: 'success', message: data.message || `Tâche "${job.name}" lancée avec succès.` });
        fetchJobs(true);
      } else {
        setToast({ type: 'error', message: data.error || "Erreur lors de l'exécution de la tâche." });
      }
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || "Erreur de connexion lors de l'exécution de la tâche." });
    } finally {
      setRunningJobId(null);
    }
  };

  // Open Edit Modal
  const handleOpenEditModal = (job: JobItem) => {
    setEditingJob(job);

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
      setToast({ type: 'error', message: 'Veuillez saisir une expression cron valide.' });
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
        setToast({ type: 'success', message: `Planification de "${editingJob.name}" mise à jour.` });
        setEditingJob(null);
        fetchJobs(true);
      } else {
        setToast({ type: 'error', message: data.error || 'Expression cron invalide.' });
      }
    } catch (err: any) {
      setToast({ type: 'error', message: err.message || 'Échec de la sauvegarde.' });
    } finally {
      setIsSaving(false);
    }
  };

  const formatLastRun = (iso?: string) => {
    if (!iso) return null;
    try {
      return new Date(iso).toLocaleString('fr-FR', {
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
              <h1 className="text-xl font-bold text-white tracking-tight">Tâches</h1>
              <span className="px-2 py-0.5 rounded-md bg-[#09090b] border border-zinc-800 text-[10px] font-mono font-bold text-zinc-400 uppercase tracking-wider">
                CRON · PLANIFICATEUR
              </span>
            </div>
            <p className="text-xs text-zinc-400 max-w-2xl">
              Maintenance automatisée, synchronisation des bibliothèques et vérifications planifiées. L'exécution manuelle ne modifie pas la fréquence.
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
              title="Synchroniser immédiatement les statuts Disponible (Jellyfin / Radarr / Sonarr)"
            >
              {isSyncingAvailability ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} className="text-emerald-400" />}
              <span>Sync disponibilités</span>
            </button>
            <button
              onClick={() => fetchJobs(true)}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-bold text-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw size={13} className={isRefreshing ? 'animate-spin' : ''} />
              <span>Rafraîchir</span>
            </button>
          </div>
        </div>

        {/* 4-Column KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">Total tâches</p>
              <p className="text-xl font-bold text-white mt-0.5 font-mono">{stats.total}</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Calendar size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">En cours</p>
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
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">Processus</p>
              <p className="text-xl font-bold text-white mt-0.5 font-mono">{stats.processes}</p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-[#111113] border border-zinc-800 flex items-center justify-center text-zinc-400">
              <Layers size={16} />
            </div>
          </div>

          <div className="bg-[#09090b] border border-zinc-800/90 rounded-xl px-4 py-3 flex items-center justify-between">
            <div>
              <p className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">Commandes</p>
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
                { id: 'all', label: 'Toutes', count: stats.total },
                { id: 'running', label: 'En cours', count: stats.running },
                { id: 'process', label: 'Processus', count: stats.processes },
                { id: 'command', label: 'Commandes', count: stats.commands },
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
              placeholder="Filtrer une tâche..."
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
          <Clock size={28} className="mx-auto text-zinc-600" />
          <p className="text-sm font-semibold text-zinc-300">Aucune tâche trouvée</p>
          <p className="text-xs text-zinc-500">
            Essayez de modifier votre filtre ou votre recherche.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredJobs.map((job) => {
            const isProcess = job.type === 'process';
            const isRunningThis = runningJobId === job.id || Boolean(job.isRunning);
            const lastRunStr = formatLastRun(job.lastRun);
            const nextRunStr =
              job.nextRunFormatted ||
              (job.nextRun
                ? new Date(job.nextRun).toLocaleString('fr-FR', {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'Inconnue');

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
                        <h3 className="text-sm font-bold text-white truncate">{job.name}</h3>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider border ${
                            isProcess
                              ? 'bg-[#09090b] text-zinc-300 border-zinc-800'
                              : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                          }`}
                        >
                          {isProcess ? 'Processus' : 'Commande'}
                        </span>
                        {job.isRunning ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            En cours
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-mono text-zinc-400 bg-[#09090b] border border-zinc-800/80">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500/70" />
                            Planifiée
                          </span>
                        )}
                      </div>

                      {JOB_DESCRIPTIONS[job.handler] && (
                        <p className="text-[11px] text-zinc-500 leading-snug">
                          {JOB_DESCRIPTIONS[job.handler]}
                        </p>
                      )}

                      <div className="flex items-center gap-2.5 flex-wrap text-[11px] text-zinc-400">
                        {job.humanCron && (
                          <span className="inline-flex items-center gap-1.5">
                            <Clock size={12} className="text-zinc-500" />
                            <span className="text-zinc-300">{job.humanCron}</span>
                          </span>
                        )}
                        <code className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#09090b] border border-zinc-800 text-zinc-400">
                          {job.cron}
                        </code>
                        {lastRunStr && (
                          <span className="text-[11px] text-zinc-500 font-mono">
                            Dernière : <span className="text-zinc-400">{lastRunStr}</span>
                          </span>
                        )}
                      </div>

                      {/* Live Progress Bar when running */}
                      {job.isRunning && (
                        <div className="pt-2 space-y-1.5 max-w-xl">
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="text-zinc-300 truncate pr-3" title={job.currentStep}>
                              {job.currentStep || 'Analyse / Synchronisation en cours...'}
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
                        Prochaine exécution
                      </p>
                      <p className="text-xs font-mono font-semibold text-zinc-200 mt-0.5">
                        {nextRunStr}
                      </p>
                      {job.nextRunRelative && job.nextRunRelative !== 'Inconnue' && (
                        <p className="text-[11px] text-zinc-400">{job.nextRunRelative}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleOpenEditModal(job)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 hover:border-zinc-600 text-zinc-200 font-semibold text-xs transition-colors cursor-pointer"
                      >
                        <Pencil size={12} />
                        <span>Modifier</span>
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
                        <span>{isRunningThis ? 'En cours...' : 'Exécuter'}</span>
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
                  <h3 className="text-sm font-bold text-white">Planification de la tâche</h3>
                  <p className="text-[11px] text-zinc-400 truncate max-w-[320px]">{editingJob.name}</p>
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
                    Fréquence actuelle
                  </p>
                  <p className="text-xs font-semibold text-zinc-200">{editingJob.humanCron || 'Personnalisée'}</p>
                </div>
                <code className="text-xs font-mono bg-[#111113] border border-zinc-800 text-zinc-300 px-2.5 py-1 rounded-lg">
                  {editingJob.cron}
                </code>
              </div>

              {/* Preset Selector Pills */}
              <div className="space-y-2">
                <label className="text-[11px] font-mono uppercase tracking-wider font-bold text-zinc-400 block">
                  Nouvelle fréquence
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {PRESETS.map((p) => {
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
                  <label className="text-xs font-semibold text-zinc-300 block">
                    Heure d'exécution quotidienne
                  </label>
                  <select
                    value={dailyHour}
                    onChange={(e) => setDailyHour(parseInt(e.target.value, 10))}
                    className="w-full bg-[#111113] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500 font-mono"
                  >
                    {Array.from({ length: 24 }).map((_, h) => (
                      <option key={h} value={h}>
                        À {h.toString().padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {selectedPreset === 'weekly' && (
                <div className="p-3.5 bg-[#09090b] border border-zinc-800 rounded-xl grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-300 block">Jour</label>
                    <select
                      value={weeklyDay}
                      onChange={(e) => setWeeklyDay(parseInt(e.target.value, 10))}
                      className="w-full bg-[#111113] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500"
                    >
                      {DAYS_OF_WEEK.map((d) => (
                        <option key={d.value} value={d.value}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-semibold text-zinc-300 block">Heure</label>
                    <select
                      value={weeklyHour}
                      onChange={(e) => setWeeklyHour(parseInt(e.target.value, 10))}
                      className="w-full bg-[#111113] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-zinc-500 font-mono"
                    >
                      {Array.from({ length: 24 }).map((_, h) => (
                        <option key={h} value={h}>
                          À {h.toString().padStart(2, '0')}:00
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {selectedPreset === 'custom' && (
                <div className="p-3.5 bg-[#09090b] border border-zinc-800 rounded-xl space-y-2">
                  <label className="text-xs font-semibold text-zinc-300 block">
                    Expression Cron personnalisée
                  </label>
                  <input
                    type="text"
                    value={customCron}
                    placeholder="Ex: 0 4 * * *"
                    onChange={(e) => setCustomCron(e.target.value)}
                    className="w-full bg-[#111113] border border-zinc-800 rounded-lg px-3 py-2 text-xs text-white font-mono focus:outline-none focus:border-zinc-500 tracking-wider"
                  />
                  <p className="text-[10px] text-zinc-500 font-mono">
                    Format : minute heure jour-du-mois mois jour-de-semaine
                  </p>
                </div>
              )}

              {/* Preview computed expression */}
              <div className="p-3 bg-[#09090b] border border-zinc-800 rounded-xl flex items-center justify-between text-xs font-mono">
                <span className="text-[11px] text-zinc-400">Expression appliquée :</span>
                <code className="font-bold text-white bg-[#111113] px-2.5 py-0.5 rounded border border-zinc-700">
                  {getComputedCron() || 'Invalide'}
                </code>
              </div>

              {/* Modal Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setEditingJob(null)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-zinc-300 hover:text-white bg-[#09090b] hover:bg-zinc-900 border border-zinc-800 transition-colors cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-white hover:bg-zinc-200 text-zinc-950 transition-colors flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSaving && <Loader2 size={13} className="animate-spin" />}
                  <span>Enregistrer</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
