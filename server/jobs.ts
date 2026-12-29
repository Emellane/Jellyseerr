import cronParser from 'cron-parser';
import cron, { ScheduledTask } from 'node-cron';
import { 
  getSQLiteDB, 
  dbGetJobs, 
  dbGetJobById, 
  dbUpdateJobCron, 
  dbUpdateJobLastRun, 
  dbAddLog, 
  ScheduledJob 
} from './db.js';
import { runLibraryScan } from './scanner.js';

// Store running cron tasks in memory
const scheduledTasksMap = new Map<string, ScheduledTask>();

// Reference to global settings getter & sync callbacks (injected from server.ts)
let getAppSettings: () => any = () => ({});
let onSyncRequestsAvailability: (() => Promise<number>) | null = null;
let onCleanImageCache: (() => Promise<void> | void) | null = null;

export function setJobSettingsGetter(getter: () => any) {
  getAppSettings = getter;
}

export function setJobActionCallbacks(callbacks: {
  syncRequestsAvailability?: () => Promise<number>;
  cleanImageCache?: () => Promise<void> | void;
}) {
  if (callbacks.syncRequestsAvailability) onSyncRequestsAvailability = callbacks.syncRequestsAvailability;
  if (callbacks.cleanImageCache) onCleanImageCache = callbacks.cleanImageCache;
}

/**
 * Format cron expression into human-readable French text
 */
export function formatCronDescription(cronExpr: string): string {
  const trimmed = cronExpr.trim();
  if (trimmed === "*/5 * * * *") return "Toutes les 5 minutes";
  if (trimmed === "*/15 * * * *") return "Toutes les 15 minutes";
  if (trimmed === "*/30 * * * *") return "Toutes les 30 minutes";
  if (trimmed === "* * * * *") return "Toutes les minutes";
  if (trimmed === "0 * * * *") return "Une fois par heure";

  // Daily once: e.g. "0 4 * * *" -> "À 04:00"
  const matchDay = trimmed.match(/^0\s+(\d{1,2})\s+\*\s+\*\s+\*$/);
  if (matchDay) {
    const hour = matchDay[1].padStart(2, '0');
    return `À ${hour}:00`;
  }

  // Weekly once: e.g. "0 0 * * 0" -> "Une fois par semaine (dimanche à 00:00)"
  const days = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
  const matchWeek = trimmed.match(/^0\s+(\d{1,2})\s+\*\s+\*\s+(\d)$/);
  if (matchWeek) {
    const hour = matchWeek[1].padStart(2, '0');
    const dayName = days[parseInt(matchWeek[2]) % 7] || "jour";
    return `Chaque ${dayName} à ${hour}:00`;
  }

  return `Personnalisé (${trimmed})`;
}

export function parseCron(cronExpr: string) {
  const trimmed = cronExpr.trim();
  if ((cronParser as any).CronExpressionParser?.parse) {
    return (cronParser as any).CronExpressionParser.parse(trimmed);
  }
  if (typeof (cronParser as any).parseExpression === 'function') {
    return (cronParser as any).parseExpression(trimmed);
  }
  if ((cronParser as any).default?.parseExpression) {
    return (cronParser as any).default.parseExpression(trimmed);
  }
  throw new Error("Impossible de parser l'expression cron");
}

/**
 * Calculate next execution Date from cron expression using cron-parser
 */
export function getNextRunDate(cronExpr: string): Date | null {
  try {
    const interval = parseCron(cronExpr);
    return interval.next().toDate();
  } catch (err) {
    console.error(`Error calculating next run date for cron "${cronExpr}":`, err);
    return null;
  }
}

/**
 * Format relative duration in French (e.g. "dans 2 minutes", "dans 10 heures", "dans 36 secondes")
 */
export function formatRelativeNextRun(nextDate: Date | null): string {
  if (!nextDate) return "Inconnue";
  const now = new Date();
  const diffMs = nextDate.getTime() - now.getTime();
  if (diffMs <= 0) return "maintenant";

  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSec < 60) {
    return `dans ${diffSec} seconde${diffSec > 1 ? 's' : ''}`;
  }
  if (diffMin < 60) {
    return `dans ${diffMin} minute${diffMin > 1 ? 's' : ''}`;
  }
  if (diffHours < 24) {
    return `dans ${diffHours} heure${diffHours > 1 ? 's' : ''}`;
  }
  return `dans ${diffDays} jour${diffDays > 1 ? 's' : ''}`;
}

/**
 * Active running jobs map
 */
const activeJobsMap = new Map<string, { startTime: string; progress?: number; currentStep?: string }>();
const runningJobIds = new Set<string>();
let activeScanJobId: string | null = null;

export function setActiveJobState(jobId: string, state: { progress?: number; currentStep?: string } | null) {
  if (state) {
    const existing = activeJobsMap.get(jobId) || { startTime: new Date().toISOString() };
    activeJobsMap.set(jobId, { ...existing, ...state });
  } else {
    activeJobsMap.delete(jobId);
  }
}

/**
 * Decorate job with dynamic properties for API response
 */
export function decorateJob(job: ScheduledJob, scanState?: any) {
  const nextDate = getNextRunDate(job.cron);
  const nextRunIso = nextDate ? nextDate.toISOString() : null;

  let nextRunFormatted = "Inconnue";
  if (nextDate) {
    const day = String(nextDate.getDate()).padStart(2, '0');
    const month = String(nextDate.getMonth() + 1).padStart(2, '0');
    const year = nextDate.getFullYear();
    const hours = String(nextDate.getHours()).padStart(2, '0');
    const minutes = String(nextDate.getMinutes()).padStart(2, '0');
    nextRunFormatted = `${day}/${month}/${year} ${hours}:${minutes}`;
  }

  const activeState = activeJobsMap.get(job.id);
  const isScanHandler = [
    "scan_recent_jellyfin",
    "scan_full_jellyfin",
    "scan_radarr",
    "scan_sonarr",
    "sync_media_availability"
  ].includes(job.handler);

  const isScanRunning =
    isScanHandler &&
    scanState?.status === "Running" &&
    (activeScanJobId ? job.id === activeScanJobId : job.handler === "scan_full_jellyfin");
  const isRunning = !!activeState || isScanRunning;

  let progress = 0;
  let currentStep = "";

  if (isScanRunning) {
    progress = scanState?.progress ?? 0;
    currentStep = scanState?.currentStep || "Analyse des bibliothèques en cours...";
  } else if (activeState) {
    progress = activeState.progress ?? 50;
    currentStep = activeState.currentStep || "Exécution en cours...";
  }

  return {
    ...job,
    nextRun: nextRunIso,
    nextRunFormatted,
    nextRunRelative: isRunning ? "En cours d'exécution" : formatRelativeNextRun(nextDate),
    humanCron: formatCronDescription(job.cron),
    isRunning,
    progress: isRunning ? progress : undefined,
    currentStep: isRunning ? currentStep : undefined
  };
}

/**
 * Execute job action based on handler key
 */
export async function executeJob(jobId: string, isManual = false): Promise<{ success: boolean; message: string }> {
  const sqliteDB = await getSQLiteDB();
  const job = dbGetJobById(sqliteDB, jobId);
  if (!job) {
    throw new Error(`Tâche ${jobId} non trouvée`);
  }

  if (runningJobIds.has(jobId)) {
    return {
      success: false,
      message: `La tâche "${job.name}" est déjà en cours d'exécution.`
    };
  }
  runningJobIds.add(jobId);

  const triggerType = isManual ? "Exécution manuelle" : "Exécution planifiée";
  const logPrefix = `[TÂCHES] ${triggerType} : "${job.name}"`;

  activeJobsMap.set(jobId, { startTime: new Date().toISOString(), progress: 10, currentStep: "Démarrage de la tâche..." });

  try {
    const settings = getAppSettings();

    // Route handler execution
    if (
      job.handler === "scan_recent_jellyfin" ||
      job.handler === "scan_full_jellyfin" ||
      job.handler === "scan_radarr" ||
      job.handler === "scan_sonarr"
    ) {
      const previousScanJobId = activeScanJobId;
      activeScanJobId = jobId;
      activeJobsMap.set(jobId, {
        startTime: new Date().toISOString(),
        progress: 20,
        currentStep:
          job.handler === "scan_recent_jellyfin" || job.handler === "scan_full_jellyfin"
            ? "Démarrage de l'analyse Jellyfin..."
            : "Synchronisation des agents de médias...",
      });
      // Wait for the scan so the job stays marked running, last_run is only updated
      // once the scan really finished, and concurrent triggers are rejected.
      const started = await runLibraryScan(settings);
      activeJobsMap.delete(jobId);
      if (activeScanJobId === jobId) activeScanJobId = previousScanJobId;
      if (!started) {
        return {
          success: false,
          message: `La tâche "${job.name}" n'a pas été exécutée : une analyse est déjà en cours ou a échoué.`,
        };
      }
    } else if (job.handler === "sync_media_availability") {
      const previousScanJobId = activeScanJobId;
      activeScanJobId = jobId;
      activeJobsMap.set(jobId, { startTime: new Date().toISOString(), progress: 30, currentStep: "Synchronisation des disponibilités (Jellyfin / Radarr / Sonarr)..." });
      if (onSyncRequestsAvailability) {
        await onSyncRequestsAvailability().catch(e => console.error("Availability sync callback error:", e));
      }
      const started = await runLibraryScan(settings);
      activeJobsMap.delete(jobId);
      if (activeScanJobId === jobId) activeScanJobId = previousScanJobId;
      if (!started) {
        return {
          success: false,
          message: `La tâche "${job.name}" n'a pas été exécutée : une analyse est déjà en cours ou a échoué.`,
        };
      }
    } else if (job.handler === "sync_downloads" || job.handler === "reset_download_sync") {
      activeJobsMap.set(jobId, { startTime: new Date().toISOString(), progress: 50, currentStep: "Synchronisation de la file d'attente..." });
      if (onSyncRequestsAvailability) {
        await onSyncRequestsAvailability().catch(() => 0);
      }
    } else if (job.handler === "clean_image_cache") {
      activeJobsMap.set(jobId, { startTime: new Date().toISOString(), progress: 60, currentStep: "Nettoyage du cache d'images..." });
      if (onCleanImageCache) {
        await onCleanImageCache();
      }
    }

    // Update last_run date in DB
    dbUpdateJobLastRun(sqliteDB, jobId);

    // Add log entry
    dbAddLog(sqliteDB, {
      id: `log_task_${jobId}_${Date.now()}`,
      timestamp: new Date().toISOString(),
      service: "System",
      level: "info",
      message: `${logPrefix} exécutée avec succès.`
    });

    return {
      success: true,
      message: `La tâche "${job.name}" a été exécutée avec succès.`
    };
  } catch (err: any) {
    dbAddLog(sqliteDB, {
      id: `log_task_err_${jobId}_${Date.now()}`,
      timestamp: new Date().toISOString(),
      service: "System",
      level: "error",
      message: `${logPrefix} a échoué: ${err.message || err}`
    });
    throw err;
  } finally {
    runningJobIds.delete(jobId);
    // Clear active status after a short delay
    setTimeout(() => {
      activeJobsMap.delete(jobId);
    }, 1500);
  }
}

/**
 * Start or update background cron scheduler for a job
 */
function scheduleJobInNodeCron(job: ScheduledJob) {
  // Validate before touching the existing task so an invalid expression
  // can never leave the job without any scheduled runner.
  if (!cron.validate(job.cron)) {
    console.warn(`[JOBS] Expression cron invalide pour ${job.id}: ${job.cron}`);
    return;
  }

  // Schedule the new task first; only replace the previous one on success.
  let task: ScheduledTask;
  try {
    task = cron.schedule(job.cron, async () => {
      console.log(`[JOBS] Déclenchement planifié de la tâche ${job.name} (${job.id})`);
      try {
        await executeJob(job.id, false);
      } catch (err) {
        console.error(`[JOBS] Erreur lors de l'exécution de ${job.id}:`, err);
      }
    });
  } catch (err) {
    console.error(`[JOBS] Échec de la planification node-cron pour ${job.id}:`, err);
    return;
  }

  const previousTask = scheduledTasksMap.get(job.id);
  scheduledTasksMap.set(job.id, task);
  if (previousTask && previousTask !== task) {
    try {
      previousTask.stop();
    } catch (e) {
      console.warn("Error stopping existing cron task:", e);
    }
  }
}

/**
 * Initialize all jobs in scheduler at backend startup
 */
export async function initJobsScheduler() {
  const sqliteDB = await getSQLiteDB();
  const jobs = dbGetJobs(sqliteDB);
  console.log(`[JOBS] Initialisation de ${jobs.length} tâches planifiées...`);
  for (const job of jobs) {
    scheduleJobInNodeCron(job);
  }
}

/**
 * Reschedule job with new cron expression
 */
export async function updateAndRescheduleJob(jobId: string, newCron: string) {
  // Validate cron expression first with both parsers (cron-parser accepts
  // expressions such as "5/10 * * * *" that node-cron later rejects).
  const trimmed = newCron.trim();
  try {
    if (!trimmed || !cron.validate(trimmed)) {
      throw new Error("invalid");
    }
    parseCron(trimmed);
  } catch (e) {
    throw new Error("Expression cron invalide. Format attendu : * * * * *");
  }

  const sqliteDB = await getSQLiteDB();
  const updatedJob = dbUpdateJobCron(sqliteDB, jobId, trimmed);
  if (!updatedJob) {
    throw new Error("Tâche non trouvée");
  }

  // Reschedule node-cron runner
  scheduleJobInNodeCron(updatedJob);

  dbAddLog(sqliteDB, {
    id: `log_task_updated_${jobId}_${Date.now()}`,
    timestamp: new Date().toISOString(),
    service: "System",
    level: "info",
    message: `Planification modifiée pour "${updatedJob.name}" : ${trimmed} (${formatCronDescription(trimmed)})`
  });

  return decorateJob(updatedJob);
}
