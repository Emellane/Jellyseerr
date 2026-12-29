import { Router, type RequestHandler } from "express";
import type { ActivityLog, MediaRequest } from "../../src/types";
import { getSQLiteDB, dbGetJobs, dbGetScanState } from "../db.js";
import { executeJob, updateAndRescheduleJob, decorateJob } from "../jobs.js";
import { getAllCacheStats, clearCacheById } from "../cache.js";
import {
  paginateArray,
  sendApiError,
  updateJobSchema,
  validateBody,
} from "../api.js";

export interface AdminOpsRouterDeps {
  getDB: () => any;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createAdminOpsRouter({
  getDB,
  requireAuth,
  requireAdmin,
}: AdminOpsRouterDeps): Router {
  const router = Router();

  // Retrieve system activity logs (supports filtering & optional pagination)
  router.get("/api/logs", requireAdmin, (req, res) => {
    const db = getDB();
    const levelFilter = typeof req.query.level === "string" ? req.query.level.trim().toLowerCase() : "";
    const serviceFilter = typeof req.query.service === "string" ? req.query.service.trim().toLowerCase() : "";
    const qFilter = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";

    let filtered: ActivityLog[] = db.logs || [];
    if (levelFilter && levelFilter !== "all") {
      filtered = filtered.filter((l) => l.level.toLowerCase() === levelFilter);
    }
    if (serviceFilter && serviceFilter !== "all") {
      filtered = filtered.filter((l) => l.service.toLowerCase() === serviceFilter);
    }
    if (qFilter) {
      filtered = filtered.filter((l) => (l.message || "").toLowerCase().includes(qFilter));
    }

    const hasExplicitPagination =
      req.query.page !== undefined ||
      req.query.pageSize !== undefined ||
      req.query.limit !== undefined;
    const paginated = paginateArray(
      filtered,
      req.query,
      hasExplicitPagination ? 50 : Math.max(filtered.length, 1),
      500
    );
    res.json({ logs: paginated.items, ...paginated });
  });

  // Get metrics state (authenticated users only)
  router.get("/api/stats", requireAuth, (_req, res) => {
    const db = getDB();
    const requests = db.requests;

    const stats = {
      totalRequests: requests.length,
      pendingRequests: requests.filter((r: MediaRequest) => r.status === "pending").length,
      approvedRequests: requests.filter(
        (r: MediaRequest) => r.status === "approved" || r.status === "downloading"
      ).length,
      availableRequests: requests.filter((r: MediaRequest) => r.status === "available").length,
    };

    res.json({ stats });
  });

  // --- CRON SCHEDULED TASKS ENDPOINTS ---
  router.get("/api/jobs", requireAdmin, async (_req, res) => {
    try {
      const sqliteDB = await getSQLiteDB();
      const jobs = dbGetJobs(sqliteDB);
      const scanState = dbGetScanState(sqliteDB);
      const decorated = jobs.map((j) => decorateJob(j, scanState));
      return res.json({ jobs: decorated, scanState });
    } catch (err: any) {
      console.error("Error fetching jobs:", err);
      return res.status(500).json({ error: err.message || "Erreur lors de la récupération des tâches." });
    }
  });

  router.post("/api/jobs/:id/run", requireAdmin, async (req, res) => {
    try {
      const { id } = req.params;
      const result = await executeJob(id, true);
      return res.json(result);
    } catch (err: any) {
      console.error(`Error executing job ${req.params.id}:`, err);
      return res.status(500).json({ error: err.message || "Erreur lors de l'exécution de la tâche." });
    }
  });

  router.put("/api/jobs/:id", requireAdmin, async (req, res) => {
    const body = validateBody(updateJobSchema, req.body, res);
    if (!body) return;
    try {
      const { id } = req.params;
      const updatedJob = await updateAndRescheduleJob(id, body.cron);
      return res.json({ success: true, job: updatedJob });
    } catch (err: any) {
      console.error(`Error updating job ${req.params.id}:`, err);
      return sendApiError(res, 400, "VALIDATION_ERROR", err.message || "Échec de la mise à jour de la tâche.");
    }
  });

  // Cache Management API Endpoints
  router.get("/api/cache/stats", requireAdmin, (_req, res) => {
    try {
      return res.json({ caches: getAllCacheStats() });
    } catch (err: any) {
      console.error("Error fetching cache stats:", err);
      return res.status(500).json({ error: "Erreur lors de la récupération des statistiques de cache." });
    }
  });

  router.post("/api/cache/clear/:id?", requireAdmin, (req, res) => {
    try {
      const cacheId = req.params.id || req.body?.id || "all";
      const success = clearCacheById(cacheId);
      return res.json({
        success,
        message:
          cacheId === "all"
            ? "Tous les caches ont été vidés avec succès."
            : `Le cache "${cacheId}" a été vidé avec succès.`,
      });
    } catch (err: any) {
      console.error("Error clearing cache:", err);
      return res.status(500).json({ error: "Erreur lors du vidage du cache." });
    }
  });

  return router;
}
