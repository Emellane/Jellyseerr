import { Router, type RequestHandler } from "express";
import type { AppSettings, MediaRequest } from "../../src/types";
import { createRadarrClient, createSonarrClient } from "../clients/index.js";
import {
  createQBittorrentClient,
  formatQBitEta,
  formatQBitSpeed,
  mapQBitState,
  type QBitTorrent,
} from "../qbittorrent.js";
import {
  nextEntityId,
  pruneExpiringMap,
  qbitActionBodySchema,
  releaseGrabSchema,
  releaseValidateSchema,
  sendApiError,
  validateBody,
} from "../api.js";

export interface DownloadsRouterDeps {
  getDB: () => any;
  saveDB: (db: any) => void;
  requireAdmin: RequestHandler;
  fetchRadarrQueue: (settings: AppSettings) => Promise<any[]>;
  fetchSonarrQueue: (settings: AppSettings) => Promise<any[]>;
  parseQueueRecord: (q: any, type: "movie" | "tv") => any;
  formatBytes: (bytes: number) => string;
  parseAndValidateReleaseVideo: (releaseName: string, files: any[]) => any;
  forwardRequestToAgent: (request: MediaRequest, settings: AppSettings) => Promise<any>;
}

const RELEASES_CACHE_TTL_MS = 180_000; // 3 minutes
const RELEASES_CACHE_MAX_ENTRIES = 100;

export function createDownloadsRouter({
  getDB,
  saveDB,
  requireAdmin,
  fetchRadarrQueue,
  fetchSonarrQueue,
  parseQueueRecord,
  formatBytes,
  parseAndValidateReleaseVideo,
  forwardRequestToAgent,
}: DownloadsRouterDeps): Router {
  const router = Router();
  let lastQbitConnectedState: boolean | null = null;
  const releasesSearchCache = new Map<string, { ts: number; releases: any[] }>();

  // Get Active Downloads Queue (Radarr + Sonarr + qBittorrent live enrichment)
  router.get("/api/downloads", requireAdmin, async (_req, res) => {
    const db = getDB();
    try {
      const qbitClient = createQBittorrentClient(db.settings);

      const [radarrQueue, sonarrQueue, qbitTorrents, qbitTransfer] = await Promise.all([
        fetchRadarrQueue(db.settings),
        fetchSonarrQueue(db.settings),
        qbitClient ? qbitClient.getTorrents().catch(() => null) : Promise.resolve(null),
        qbitClient ? qbitClient.getTransferInfo().catch(() => null) : Promise.resolve(null),
      ]);

      const qbitConnected = Array.isArray(qbitTorrents);
      if (qbitClient && lastQbitConnectedState !== qbitConnected) {
        lastQbitConnectedState = qbitConnected;
        const liveDb = getDB();
        liveDb.logs.unshift({
          id: nextEntityId("log_qbit_conn_"),
          timestamp: new Date().toISOString(),
          service: "qBittorrent",
          level: qbitConnected ? "info" : "warn",
          message: qbitConnected
            ? `qBittorrent connecté (${qbitTorrents!.length} torrent(s) suivi(s)).`
            : `Impossible de joindre qBittorrent (${liveDb.settings?.qbittorrentUrl || "URL non définie"}).`,
        });
        if (liveDb.logs.length > 150) liveDb.logs = liveDb.logs.slice(0, 150);
        saveDB(liveDb);
      }

      const qbitByHash = new Map<string, QBitTorrent>();
      const qbitByName = new Map<string, QBitTorrent>();
      const matchedHashes = new Set<string>();

      if (qbitTorrents) {
        for (const t of qbitTorrents) {
          if (t.hash) qbitByHash.set(t.hash.toLowerCase(), t);
          if (t.name) qbitByName.set(t.name.toLowerCase().trim(), t);
        }
      }

      const enrichWithQbit = (item: any) => {
        if (!qbitConnected) return item;
        let match: QBitTorrent | undefined;
        if (item.hash) {
          match = qbitByHash.get(String(item.hash).toLowerCase());
        }
        if (!match && item.releaseTitle) {
          match = qbitByName.get(String(item.releaseTitle).toLowerCase().trim());
        }
        if (!match) return item;

        matchedHashes.add(match.hash.toLowerCase());
        const mapped = mapQBitState(match.state);
        const qbitProgress = Math.min(100, Math.max(0, Math.round((match.progress || 0) * 100)));

        let stateCategory = item.stateCategory;
        let stateLabel = item.stateLabel;
        if (mapped.category === "error") {
          stateCategory = "error";
          stateLabel = mapped.label;
        } else if (
          mapped.category === "blocked_queued" &&
          stateCategory !== "error" &&
          stateCategory !== "completed_importing"
        ) {
          stateCategory = "blocked_queued";
          stateLabel = mapped.label;
        } else if (mapped.category === "downloading" && stateCategory === "downloading") {
          stateLabel = mapped.label;
        }

        return {
          ...item,
          hash: match.hash,
          progress: qbitProgress > 0 || item.progress === 0 ? qbitProgress : item.progress,
          sizeleft: typeof match.amount_left === "number" ? match.amount_left : item.sizeleft,
          sizeleftFormatted:
            typeof match.amount_left === "number"
              ? formatBytes(match.amount_left)
              : item.sizeleftFormatted,
          stateCategory,
          stateLabel,
          status: mapped.isPaused ? "paused" : item.status,
          timeleft: mapped.isPaused
            ? "En pause"
            : match.dlspeed > 0
            ? formatQBitEta(match.eta)
            : item.timeleft,
          dlspeed: match.dlspeed || 0,
          upspeed: match.upspeed || 0,
          dlspeedFormatted: formatQBitSpeed(match.dlspeed || 0),
          upspeedFormatted: formatQBitSpeed(match.upspeed || 0),
          seeds: match.num_seeds ?? 0,
          totalSeeds: match.num_complete ?? 0,
          peers: match.num_leechs ?? 0,
          totalPeers: match.num_incomplete ?? 0,
          ratio: typeof match.ratio === "number" ? Number(match.ratio.toFixed(2)) : undefined,
          qbitState: match.state,
          qbitPaused: mapped.isPaused,
          source: "arr+qbit",
        };
      };

      const radarrDownloads = radarrQueue
        .map((q: any) => parseQueueRecord(q, "movie"))
        .filter((item): item is NonNullable<ReturnType<typeof parseQueueRecord>> => item !== null)
        .map(enrichWithQbit);

      const sonarrDownloads = sonarrQueue
        .map((q: any) => parseQueueRecord(q, "tv"))
        .filter((item): item is NonNullable<ReturnType<typeof parseQueueRecord>> => item !== null)
        .map(enrichWithQbit);

      // Include standalone active (non-completed/non-seeding) qBittorrent torrents not tracked by Radarr/Sonarr
      const standaloneQbitDownloads: any[] = [];
      if (qbitTorrents) {
        for (const t of qbitTorrents) {
          const h = t.hash.toLowerCase();
          if (matchedHashes.has(h)) continue;
          const mapped = mapQBitState(t.state);
          if (mapped.category === "completed_importing" && (t.progress || 0) >= 1) continue;
          const isTv =
            /S\d{1,2}E\d{1,2}|S\d{1,2}\b|saison\s*\d/i.test(t.name) ||
            /sonarr|tv|serie/i.test(t.category || "");
          const pct = Math.min(100, Math.max(0, Math.round((t.progress || 0) * 100)));
          standaloneQbitDownloads.push({
            id: `qbit_${t.hash}`,
            hash: t.hash,
            title: t.name,
            subtitle: t.category ? `Catégorie : ${t.category}` : "Torrent qBittorrent",
            type: isTv ? "tv" : "movie",
            posterUrl: "",
            size: t.size || 0,
            sizeleft: t.amount_left || 0,
            progress: pct,
            status: mapped.isPaused ? "paused" : t.state,
            stateCategory: mapped.category,
            stateLabel: mapped.label,
            trackedDownloadStatus:
              mapped.category === "error"
                ? "error"
                : mapped.category === "blocked_queued"
                ? "warning"
                : "ok",
            errorMessage:
              mapped.category === "blocked_queued" && t.state.toLowerCase() === "stalleddl"
                ? "Aucune source connectée (stagnant dans qBittorrent)"
                : null,
            timeleft: mapped.isPaused ? "En pause" : formatQBitEta(t.eta),
            downloadClient: "qBittorrent",
            protocol: "torrent",
            quality: /2160p|4K/i.test(t.name)
              ? "2160p"
              : /1080p/i.test(t.name)
              ? "1080p"
              : /720p/i.test(t.name)
              ? "720p"
              : "Torrent",
            sizeFormatted: formatBytes(t.size || 0),
            sizeleftFormatted: formatBytes(t.amount_left || 0),
            dlspeed: t.dlspeed || 0,
            upspeed: t.upspeed || 0,
            dlspeedFormatted: formatQBitSpeed(t.dlspeed || 0),
            upspeedFormatted: formatQBitSpeed(t.upspeed || 0),
            seeds: t.num_seeds ?? 0,
            totalSeeds: t.num_complete ?? 0,
            peers: t.num_leechs ?? 0,
            totalPeers: t.num_incomplete ?? 0,
            ratio: typeof t.ratio === "number" ? Number(t.ratio.toFixed(2)) : undefined,
            qbitState: t.state,
            qbitPaused: mapped.isPaused,
            source: "qbit",
          });
        }
      }

      const combined = [...radarrDownloads, ...sonarrDownloads, ...standaloneQbitDownloads];

      res.json({
        count: combined.length,
        downloads: combined,
        qbittorrent: {
          enabled: Boolean(db.settings?.qbittorrentEnabled),
          connected: qbitConnected,
          globalDlSpeed: qbitTransfer?.dl_info_speed || 0,
          globalUpSpeed: qbitTransfer?.up_info_speed || 0,
          globalDlSpeedFormatted: formatQBitSpeed(qbitTransfer?.dl_info_speed || 0),
          globalUpSpeedFormatted: formatQBitSpeed(qbitTransfer?.up_info_speed || 0),
          totalTorrents: qbitTorrents ? qbitTorrents.length : 0,
        },
      });
    } catch (err: any) {
      console.error("Error fetching downloads queue:", err);
      res
        .status(500)
        .json({ error: "Impossible de récupérer la file de téléchargement.", downloads: [] });
    }
  });

  // qBittorrent Direct Torrent Controls (Admin only)
  router.post("/api/downloads/qbit/:action", requireAdmin, async (req, res) => {
    const { action } = req.params;
    const body = validateBody(qbitActionBodySchema, req.body, res);
    if (!body) return;
    const { hash, deleteFiles } = body;
    const db = getDB();
    const qbitClient = createQBittorrentClient(db.settings);
    if (!qbitClient) {
      return sendApiError(
        res,
        400,
        "SERVICE_NOT_CONFIGURED",
        "qBittorrent n'est pas activé ou configuré."
      );
    }

    try {
      let ok = false;
      if (action === "pause") {
        ok = await qbitClient.pauseTorrents([hash]);
      } else if (action === "resume") {
        ok = await qbitClient.resumeTorrents([hash]);
      } else if (action === "delete") {
        ok = await qbitClient.deleteTorrents([hash], Boolean(deleteFiles));
      } else {
        return sendApiError(res, 400, "VALIDATION_ERROR", "Action qBittorrent inconnue.");
      }

      if (!ok) {
        const liveDb = getDB();
        liveDb.logs.unshift({
          id: nextEntityId("log_qbit_err_"),
          timestamp: new Date().toISOString(),
          service: "qBittorrent",
          level: "error",
          message: `qBittorrent a refusé la commande "${action}" pour le torrent ${hash.slice(0, 8)}...`,
        });
        if (liveDb.logs.length > 150) liveDb.logs = liveDb.logs.slice(0, 150);
        saveDB(liveDb);
        return sendApiError(res, 502, "UPSTREAM_ERROR", "qBittorrent a refusé la commande.");
      }
      const actionLabel =
        action === "pause"
          ? "mis en pause"
          : action === "resume"
          ? "repris"
          : deleteFiles
          ? "supprimé (+ fichiers)"
          : "supprimé";
      const liveDb = getDB();
      liveDb.logs.unshift({
        id: nextEntityId("log_qbit_act_"),
        timestamp: new Date().toISOString(),
        service: "qBittorrent",
        level: "info",
        message: `Torrent ${hash.slice(0, 8)}... ${actionLabel} via qBittorrent.`,
      });
      if (liveDb.logs.length > 150) liveDb.logs = liveDb.logs.slice(0, 150);
      saveDB(liveDb);
      return res.json({ success: true });
    } catch (err: any) {
      const liveDb = getDB();
      liveDb.logs.unshift({
        id: nextEntityId("log_qbit_exc_"),
        timestamp: new Date().toISOString(),
        service: "qBittorrent",
        level: "error",
        message: `Erreur qBittorrent (${action}) : ${err?.message || "Erreur de communication"}`,
      });
      if (liveDb.logs.length > 150) liveDb.logs = liveDb.logs.slice(0, 150);
      saveDB(liveDb);
      return sendApiError(
        res,
        500,
        "INTERNAL_ERROR",
        err?.message || "Erreur de communication avec qBittorrent."
      );
    }
  });

  // Endpoint to validate & resolve release video files (handling release folder names without explicit extensions)
  router.post("/api/releases/validate", requireAdmin, (req, res) => {
    const body = validateBody(releaseValidateSchema, req.body, res);
    if (!body) return;
    const { releaseName, files } = body;

    const result = parseAndValidateReleaseVideo(releaseName, Array.isArray(files) ? files : []);
    res.json({
      releaseName,
      ...result,
    });
  });

  // Endpoint for Interactive Search of Releases (Sonarr/Radarr)
  router.get("/api/releases/search", requireAdmin, async (req, res) => {
    const startedAt = Date.now();
    const db = getDB();
    const service = (
      (req.query.service as string) || (req.query.type === "movie" ? "radarr" : "sonarr")
    ).toLowerCase();
    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
    let movieId = req.query.movieId ? parseInt(req.query.movieId as string) : null;
    let episodeId = req.query.episodeId ? parseInt(req.query.episodeId as string) : null;
    let seriesId = req.query.seriesId ? parseInt(req.query.seriesId as string) : null;
    if (movieId && (isNaN(movieId) || movieId > 2147483647)) movieId = null;
    if (episodeId && (isNaN(episodeId) || episodeId > 2147483647)) episodeId = null;
    if (seriesId && (isNaN(seriesId) || seriesId > 2147483647)) seriesId = null;

    let tmdbId = req.query.tmdbId
      ? parseInt(req.query.tmdbId as string)
      : req.query.id
      ? parseInt(String(req.query.id).replace(/[^0-9]/g, ""))
      : null;
    if (tmdbId && (isNaN(tmdbId) || tmdbId > 2147483647)) tmdbId = null;
    const title = (req.query.title as string) || "";
    const seasonNumber = req.query.seasonNumber ? parseInt(req.query.seasonNumber as string) : null;
    const episodeNumber = req.query.episodeNumber
      ? parseInt(req.query.episodeNumber as string)
      : null;

    const cacheKey = `${service}|${movieId || ""}|${seriesId || ""}|${episodeId || ""}|${tmdbId || ""}|${title.toLowerCase()}|${seasonNumber ?? ""}|${episodeNumber ?? ""}`;
    pruneExpiringMap(releasesSearchCache, RELEASES_CACHE_TTL_MS, RELEASES_CACHE_MAX_ENTRIES);
    if (!forceRefresh) {
      const cached = releasesSearchCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < RELEASES_CACHE_TTL_MS) {
        return res.json({
          success: true,
          releases: cached.releases,
          cached: true,
          elapsedMs: Date.now() - startedAt,
        });
      }
    }

    try {
      let releases: any[] = [];

      if (service === "radarr") {
        const client = createRadarrClient(db.settings);
        if (!client) {
          return res
            .status(400)
            .json({ error: "L'intégration Radarr n'est pas activée ou configurée." });
        }

        if (!movieId) {
          const findInRadarr = async () => {
            const moviesRes = await client.getMovies();
            if (moviesRes.ok && Array.isArray(moviesRes.data)) {
              const matched = moviesRes.data.find(
                (m: any) =>
                  (tmdbId && m.tmdbId === tmdbId) ||
                  (title && m.title && m.title.toLowerCase() === title.toLowerCase()) ||
                  (title &&
                    m.originalTitle &&
                    m.originalTitle.toLowerCase() === title.toLowerCase())
              );
              if (matched) return matched.id;
            }
            return null;
          };

          movieId = await findInRadarr();

          if (!movieId) {
            const matchingReq = (db.requests || []).find(
              (r: MediaRequest) =>
                r.type === "movie" &&
                ((tmdbId && Number(String(r.tmdbId).replace(/[^0-9]/g, "")) === tmdbId) ||
                  (title && r.title && r.title.toLowerCase() === title.toLowerCase()))
            );
            if (matchingReq) {
              await forwardRequestToAgent(matchingReq, db.settings).catch(() => null);
              movieId = await findInRadarr();
            }
          }
        }

        if (!movieId) {
          return res.status(404).json({
            error:
              "Ce film n'est pas encore présent dans Radarr. Veuillez d'abord l'ajouter ou le demander.",
          });
        }

        const relRes = await client.fetchReleases(movieId);
        if (relRes.ok && Array.isArray(relRes.data)) {
          releases = relRes.data;
        } else {
          throw new Error(relRes.error || `Erreur HTTP ${relRes.status} de Radarr`);
        }
      } else {
        const client = createSonarrClient(db.settings);
        if (!client) {
          return res
            .status(400)
            .json({ error: "L'intégration Sonarr n'est pas activée ou configurée." });
        }

        if (!episodeId && !seriesId) {
          const findInSonarr = async () => {
            const seriesRes = await client.getSeries();
            if (seriesRes.ok && Array.isArray(seriesRes.data)) {
              const matchedSeries = seriesRes.data.find(
                (s: any) =>
                  (tmdbId && (s.tvdbId === tmdbId || s.tmdbId === tmdbId)) ||
                  (title && s.title && s.title.toLowerCase() === title.toLowerCase())
              );
              if (matchedSeries) return matchedSeries.id;
            }
            return null;
          };

          seriesId = await findInSonarr();

          if (!seriesId) {
            const matchingReq = (db.requests || []).find(
              (r: MediaRequest) =>
                r.type === "tv" &&
                ((tmdbId && Number(String(r.tmdbId).replace(/[^0-9]/g, "")) === tmdbId) ||
                  (title && r.title && r.title.toLowerCase() === title.toLowerCase()))
            );
            if (matchingReq) {
              await forwardRequestToAgent(matchingReq, db.settings).catch(() => null);
              seriesId = await findInSonarr();
            }
          }
        }

        if (seriesId && seasonNumber !== null && episodeNumber !== null && !episodeId) {
          try {
            const epRes = await client.getEpisodes(seriesId);
            if (epRes.ok && Array.isArray(epRes.data)) {
              const matchedEp = epRes.data.find(
                (e: any) => e.seasonNumber === seasonNumber && e.episodeNumber === episodeNumber
              );
              if (matchedEp) episodeId = matchedEp.id;
            }
          } catch {
            console.warn("Could not fetch episodes for seriesId:", seriesId);
          }
        }

        if (!episodeId && !seriesId) {
          return res.status(404).json({
            error:
              "Cette série n'est pas encore présente dans Sonarr. Veuillez d'abord l'ajouter ou la demander.",
          });
        }

        const relRes = await client.fetchReleases({
          episodeId: episodeId || undefined,
          seriesId: seriesId || undefined,
        });
        if (relRes.ok && Array.isArray(relRes.data)) {
          releases = relRes.data;
        } else {
          throw new Error(relRes.error || `Erreur HTTP ${relRes.status} de Sonarr`);
        }
      }

      releasesSearchCache.set(cacheKey, { ts: Date.now(), releases });
      pruneExpiringMap(releasesSearchCache, RELEASES_CACHE_TTL_MS, RELEASES_CACHE_MAX_ENTRIES);
      return res.json({
        success: true,
        releases,
        cached: false,
        elapsedMs: Date.now() - startedAt,
      });
    } catch (err: any) {
      console.error("Error performing interactive search:", err);
      return res
        .status(500)
        .json({ error: err.message || "Erreur lors de la recherche des releases." });
    }
  });

  // Endpoint for Grabbing/Downloading a Release
  router.post("/api/releases/grab", requireAdmin, async (req, res) => {
    const db = getDB();
    const body = validateBody(releaseGrabSchema, req.body, res);
    if (!body) return;
    const { service, release } = body;

    try {
      if (service === "radarr") {
        const client = createRadarrClient(db.settings);
        if (!client) {
          return sendApiError(
            res,
            400,
            "SERVICE_NOT_CONFIGURED",
            "Radarr n'est pas activé ou configuré."
          );
        }
        const grabRes = await client.grabRelease(release);
        if (!grabRes.ok) {
          throw new Error(grabRes.error || "Échec de l'envoi de la release à Radarr.");
        }
      } else {
        const client = createSonarrClient(db.settings);
        if (!client) {
          return sendApiError(
            res,
            400,
            "SERVICE_NOT_CONFIGURED",
            "Sonarr n'est pas activé ou configuré."
          );
        }
        const grabRes = await client.grabRelease(release);
        if (!grabRes.ok) {
          throw new Error(grabRes.error || "Échec de l'envoi de la release à Sonarr.");
        }
      }

      const liveDb = getDB();
      liveDb.logs.unshift({
        id: nextEntityId("log_grab_"),
        timestamp: new Date().toISOString(),
        service: service === "radarr" ? "Radarr" : "Sonarr",
        level: "info",
        message: `Release "${release.title || "inconnue"}" envoyée au téléchargement.`,
      });
      if (liveDb.logs.length > 150) liveDb.logs = liveDb.logs.slice(0, 150);
      saveDB(liveDb);

      return res.json({
        success: true,
        message: "Release envoyée au téléchargement avec succès !",
      });
    } catch (err: any) {
      console.error("Error grabbing release:", err);
      return sendApiError(
        res,
        502,
        "UPSTREAM_ERROR",
        err.message || "Erreur lors du téléchargement de la release."
      );
    }
  });

  return router;
}
