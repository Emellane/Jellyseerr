import {
  getSQLiteDB,
  flushSQLiteDB,
  dbGetScanState,
  dbUpdateScanState,
  dbGetLibraries,
  dbUpsertLibrary,
  dbUpsertMovie,
  dbUpsertSeries,
  dbAddLog,
  JellyfinLibrary
} from "./db.js";
import { AppSettings } from "../src/types.js";
import { nextEntityId } from "./api.js";
import {
  createJellyfinClient,
  createRadarrClient,
  createSonarrClient,
  resolveArrImageUrl
} from "./clients/index.js";

/**
 * Synchronize Jellyfin media libraries list (CollectionFolders / MediaFolders)
 */
export async function syncJellyfinLibraries(settings: AppSettings): Promise<JellyfinLibrary[]> {
  const db = await getSQLiteDB();
  const jClient = createJellyfinClient(settings);
  const existingLibs = dbGetLibraries(db);

  if (!jClient) {
    // If Jellyfin is not enabled, return existing libraries in SQLite or standard defaults
    if (existingLibs.length > 0) return existingLibs;
    const defaultLibs: JellyfinLibrary[] = [
      { id: "lib_films", name: "FILMS", type: "movie", enabled: true, itemCount: 0 },
      { id: "lib_series", name: "SERIES", type: "tv", enabled: true, itemCount: 0 },
      { id: "lib_film_anim", name: "FILM-ANIMATION", type: "movie", enabled: true, itemCount: 0 },
      { id: "lib_film_doc", name: "FILM-DOCUMENTAIRE", type: "movie", enabled: true, itemCount: 0 },
      { id: "lib_serie_anim", name: "SERIE-ANIMATION", type: "tv", enabled: true, itemCount: 0 },
      { id: "lib_serie_doc", name: "SERIE-DOCUMENTAIRE", type: "tv", enabled: true, itemCount: 0 },
      { id: "lib_spectacles", name: "SPECTACLES", type: "tv", enabled: true, itemCount: 0 }
    ];
    for (const lib of defaultLibs) {
      dbUpsertLibrary(db, lib);
    }
    return dbGetLibraries(db);
  }

  try {
    const res = await jClient.getLibraries();
    if (res.ok && res.data?.Items && Array.isArray(res.data.Items)) {
      const fetched: JellyfinLibrary[] = [];
      for (const item of res.data.Items) {
        const collectionType = (item.CollectionType || "").toLowerCase();
        let type: "movie" | "tv" | "other" = "other";
        const nameLower = (item.Name || "").toLowerCase();

        if (collectionType === "movies" || nameLower.includes("film") || nameLower.includes("movie")) {
          type = "movie";
        } else if (collectionType === "tvshows" || nameLower.includes("serie") || nameLower.includes("show") || nameLower.includes("spectacle")) {
          type = "tv";
        }

        const existing = existingLibs.find(l => l.id === `jellyfin_lib_${item.Id}` || l.name === item.Name);
        const lib: JellyfinLibrary = {
          id: `jellyfin_lib_${item.Id}`,
          name: item.Name || "Bibliothèque sans nom",
          type,
          enabled: existing ? existing.enabled : true,
          itemCount: existing ? existing.itemCount : 0,
          lastScanned: existing?.lastScanned
        };
        dbUpsertLibrary(db, lib);
        fetched.push(lib);
      }
      const fetchedIds = new Set(fetched.map((l) => l.id));
      for (const oldLib of existingLibs) {
        const isLegacyJellyfinLib = oldLib.id.startsWith("jellyfin_lib_");
        const isPlaceholderLib = oldLib.id.startsWith("lib_");
        if ((isLegacyJellyfinLib || isPlaceholderLib) && !fetchedIds.has(oldLib.id)) {
          db.run("DELETE FROM libraries WHERE id = ?", [oldLib.id]);
        }
      }
      return dbGetLibraries(db);
    }
  } catch (err) {
    console.error("Failed to sync libraries from Jellyfin:", err);
  }

  return dbGetLibraries(db);
}

let isScanInProgress = false;

/**
 * Execute full library scanning & metadata synchronization job
 */
export async function runLibraryScan(settings: AppSettings): Promise<boolean> {
  const db = await getSQLiteDB();

  if (isScanInProgress) {
    console.log("Scan already running, skipping trigger.");
    return false;
  }
  isScanInProgress = true;

  dbUpdateScanState(db, {
    status: "Running",
    progress: 5,
    currentStep: "Initialisation de l'analyse des bibliothèques..."
  });

  const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  await delay(1000);

  const now = new Date().toISOString();
  dbAddLog(db, {
    id: nextEntityId("log_scan_"),
    timestamp: now,
    service: "Jellyfin",
    level: "info",
    message: "Analyse manuelle des bibliothèques synchronisées initiée."
  });

  let totalItemsImported = 0;

  try {
    // 1. Ensure libraries are synced
    dbUpdateScanState(db, { status: "Running", progress: 15, currentStep: "Recensement des bibliothèques activement configurées..." });
    await delay(1200);

    const libraries = await syncJellyfinLibraries(settings);
    const enabledLibraries = libraries.filter(l => l.enabled);

    // 2. Jellyfin Scan
    const jClient = createJellyfinClient(settings);
    if (jClient && settings.jellyfinEnabled) {
      // Track which items were seen per successfully scanned library so a failed
      // or disabled library never gets its existing rows pruned.
      const scannedLibraries = new Map<string, { movies: Set<string>; series: Set<string> }>();

      let libIndex = 0;
      for (const lib of enabledLibraries) {
        libIndex++;
        const stepProgress = Math.floor(15 + (libIndex / Math.max(1, enabledLibraries.length)) * 45);
        dbUpdateScanState(db, {
          status: "Running",
          progress: stepProgress,
          currentStep: `Analyse de "${lib.name}" via Jellyfin...`
        });
        await delay(1000);

        // Clean parentId extraction
        const cleanParentId = lib.id.replace("jellyfin_lib_", "");
        // Jellyfin /Items is paginated: walk every page so libraries larger than 300 items are fully indexed
        const itemQuery: { parentId: string | undefined; type: "movie" | "tv" | undefined } = {
          parentId: cleanParentId.startsWith("lib_") ? undefined : cleanParentId,
          type: lib.type === "movie" ? "movie" : lib.type === "tv" ? "tv" : undefined,
        };
        const JFIN_PAGE_SIZE = 300;
        const JFIN_MAX_ITEMS = 100000;
        const libraryItems: any[] = [];
        let libraryFetchOk = true;
        for (let startIndex = 0; startIndex < JFIN_MAX_ITEMS; startIndex += JFIN_PAGE_SIZE) {
          const itemRes = await jClient.getItems({ ...itemQuery, limit: JFIN_PAGE_SIZE, startIndex });
          if (!itemRes.ok || !Array.isArray(itemRes.data?.Items)) {
            libraryFetchOk = false;
            break;
          }
          const pageItems = itemRes.data.Items;
          libraryItems.push(...pageItems);
          const totalCount = Number(itemRes.data.TotalRecordCount);
          if (pageItems.length < JFIN_PAGE_SIZE) break;
          if (Number.isFinite(totalCount) && totalCount > 0 && libraryItems.length >= totalCount) break;
        }

        if (libraryFetchOk) {
          let itemCount = 0;
          const seenMovies = new Set<string>();
          const seenSeries = new Set<string>();
          for (const item of libraryItems) {
            itemCount++;
            totalItemsImported++;

            const isSeries = item.Type === "Series";
            const posterUrl = item.ImageTags?.Primary ? `/api/jellyfin/image/${item.Id}?type=Primary` : "";
            const backdropUrl = item.BackdropImageTags?.[0] ? `/api/jellyfin/image/${item.Id}?type=Backdrop` : "";

            const cast: string[] = [];
            if (item.People && Array.isArray(item.People)) {
              item.People.slice(0, 5).forEach((p: any) => {
                if (p.Name) cast.push(p.Name);
              });
            }

            let releaseDate = "2024-01-01";
            if (item.PremiereDate) {
              releaseDate = item.PremiereDate.substring(0, 10);
            } else if (item.ProductionYear) {
              releaseDate = `${item.ProductionYear}-01-01`;
            }

            const tmdbId = item.ProviderIds?.Tmdb || undefined;
            const imdbId = item.ProviderIds?.Imdb || undefined;
            const tvdbId = item.ProviderIds?.Tvdb || undefined;

            if (isSeries) {
              seenSeries.add(`jellyfin_${item.Id}`);
              dbUpsertSeries(db, {
                id: `jellyfin_${item.Id}`,
                title: item.Name || "Titre inconnu",
                type: "tv",
                overview: item.Overview || "Aucun synopsis disponible.",
                releaseDate,
                rating: item.CommunityRating || 7.0,
                genres: item.Genres || ["Série"],
                posterUrl,
                backdropUrl,
                cast,
                creator: "Bibliothèque Jellyfin",
                status: "available",
                progress: 100,
                jellyfinId: item.Id,
                tmdbId,
                tvdbId,
                libraryId: lib.id
              });
            } else {
              seenMovies.add(`jellyfin_${item.Id}`);
              dbUpsertMovie(db, {
                id: `jellyfin_${item.Id}`,
                title: item.Name || "Titre inconnu",
                type: "movie",
                overview: item.Overview || "Aucun synopsis disponible.",
                releaseDate,
                rating: item.CommunityRating || 7.0,
                genres: item.Genres || ["Film"],
                posterUrl,
                backdropUrl,
                cast,
                creator: "Bibliothèque Jellyfin",
                status: "available",
                progress: 100,
                jellyfinId: item.Id,
                tmdbId,
                imdbId,
                libraryId: lib.id
              });
            }
          }

          dbUpsertLibrary(db, {
            ...lib,
            itemCount,
            lastScanned: new Date().toISOString()
          });
          scannedLibraries.set(lib.id, { movies: seenMovies, series: seenSeries });
        }
      }

      // Prune stale jellyfin_* entries only inside libraries that were fully fetched
      // during this scan. Items from failed, disabled or skipped libraries are preserved.
      for (const [libraryId, seen] of scannedLibraries) {
        const existingMovies = db.exec(
          "SELECT id FROM movies WHERE id LIKE 'jellyfin_%' AND library_id = ?",
          [libraryId]
        );
        for (const [id] of existingMovies?.[0]?.values || []) {
          if (!seen.movies.has(String(id))) {
            db.run("DELETE FROM movies WHERE id = ?", [id]);
          }
        }
        const existingSeries = db.exec(
          "SELECT id FROM series WHERE id LIKE 'jellyfin_%' AND library_id = ?",
          [libraryId]
        );
        for (const [id] of existingSeries?.[0]?.values || []) {
          if (!seen.series.has(String(id))) {
            db.run("DELETE FROM series WHERE id = ?", [id]);
          }
        }
      }
      flushSQLiteDB(db);
    } else {
      dbUpdateScanState(db, {
        status: "Running",
        progress: 50,
        currentStep: "Vérification des bibliothèques..."
      });
      await delay(1200);
    }

    // 3. Radarr Sync
    const rClient = createRadarrClient(settings);
    if (rClient && settings.radarrEnabled) {
      dbUpdateScanState(db, { status: "Running", progress: 65, currentStep: "Synchronisation des films avec Radarr..." });
      await delay(1200);
      try {
        const radarrRes = await rClient.getMovies();
        if (radarrRes.ok && Array.isArray(radarrRes.data)) {
          const seenRadarrIds = new Set<string>();
          for (const m of radarrRes.data) {
            const hasFile = m.hasFile || m.downloaded;
            const status = hasFile ? "available" : m.monitored ? "approved" : "none";
            const tmdbId = m.tmdbId ? String(m.tmdbId) : undefined;
            const imdbId = m.imdbId || undefined;
            const rowId = `radarr_${m.id}`;
            seenRadarrIds.add(rowId);

            dbUpsertMovie(db, {
              id: rowId,
              title: m.title || "Film Radarr",
              type: "movie",
              overview: m.overview || "",
              releaseDate: m.year ? `${m.year}-01-01` : "2024-01-01",
              rating: m.ratings?.value || 7.0,
              genres: m.genres || ["Film"],
              posterUrl: resolveArrImageUrl(m.images, "poster", "radarr"),
              backdropUrl: resolveArrImageUrl(m.images, "fanart", "radarr"),
              cast: [],
              creator: "Radarr Library",
              status,
              progress: hasFile ? 100 : 0,
              radarrId: String(m.id),
              tmdbId,
              imdbId
            });
            totalItemsImported++;
          }
          // Prune stale radarr_* rows no longer present in Radarr.
          // We only reach this point after a successful, complete movie list fetch, so an empty
          // library is authoritative and must clear previous rows instead of keeping them forever.
          const existingRadarr = db.exec("SELECT id FROM movies WHERE id LIKE 'radarr_%'");
          for (const [id] of existingRadarr?.[0]?.values || []) {
            if (!seenRadarrIds.has(String(id))) {
              db.run("DELETE FROM movies WHERE id = ?", [id]);
            }
          }
          flushSQLiteDB(db);
        }
      } catch (rErr) {
        console.error("Error scanning Radarr:", rErr);
      }
    } else {
      dbUpdateScanState(db, { status: "Running", progress: 75, currentStep: "Vérification du service Radarr..." });
      await delay(1000);
    }

    // 4. Sonarr Sync
    const sClient = createSonarrClient(settings);
    if (sClient && settings.sonarrEnabled) {
      dbUpdateScanState(db, { status: "Running", progress: 85, currentStep: "Synchronisation des séries avec Sonarr..." });
      await delay(1200);
      try {
        const sonarrRes = await sClient.getSeries();
        if (sonarrRes.ok && Array.isArray(sonarrRes.data)) {
          const seenSonarrIds = new Set<string>();
          for (const s of sonarrRes.data) {
            const stats = s.statistics || {};
            const isFullyAvailable = stats.percentOfEpisodes === 100 || (stats.episodeFileCount > 0 && stats.episodeFileCount === stats.totalEpisodeCount);
            const isPartial = stats.episodeFileCount > 0;
            const status = isFullyAvailable ? "available" : isPartial ? "partially_available" : s.monitored ? "approved" : "none";
            const tvdbId = s.tvdbId ? String(s.tvdbId) : undefined;
            const rowId = `sonarr_${s.id}`;
            seenSonarrIds.add(rowId);

            dbUpsertSeries(db, {
              id: rowId,
              title: s.title || "Série Sonarr",
              type: "tv",
              overview: s.overview || "",
              releaseDate: s.year ? `${s.year}-01-01` : "2024-01-01",
              rating: s.ratings?.value || 7.0,
              genres: s.genres || ["Série"],
              posterUrl: resolveArrImageUrl(s.images, "poster", "sonarr"),
              backdropUrl: resolveArrImageUrl(s.images, "fanart", "sonarr"),
              cast: [],
              creator: "Sonarr Library",
              status,
              progress: isFullyAvailable ? 100 : isPartial ? 50 : 0,
              sonarrId: String(s.id),
              tvdbId
            });
            totalItemsImported++;
          }
          // Prune stale sonarr_* rows no longer present in Sonarr.
          // Same as Radarr: an empty successful series list is authoritative; failed fetches
          // are handled by the ok/Array.isArray guard above and never reach this block.
          const existingSonarr = db.exec("SELECT id FROM series WHERE id LIKE 'sonarr_%'");
          for (const [id] of existingSonarr?.[0]?.values || []) {
            if (!seenSonarrIds.has(String(id))) {
              db.run("DELETE FROM series WHERE id = ?", [id]);
            }
          }
          flushSQLiteDB(db);
        }
      } catch (sErr) {
        console.error("Error scanning Sonarr:", sErr);
      }
    } else {
      dbUpdateScanState(db, { status: "Running", progress: 90, currentStep: "Vérification du service Sonarr..." });
      await delay(1000);
    }

    // 5. Complete Scan
    const completedAt = new Date().toISOString();
    dbUpdateScanState(db, {
      status: "Running",
      progress: 100,
      currentStep: `Analyse terminée avec succès (${totalItemsImported} éléments indexés).`,
      lastFullScan: completedAt
    });
    // Keep 100% completed state visible for 6 seconds so user clearly sees the final progress
    await delay(6000);

    dbUpdateScanState(db, {
      status: "Not running",
      progress: 100,
      currentStep: "Analyse terminée avec succès.",
      lastFullScan: completedAt
    });

    dbAddLog(db, {
      id: nextEntityId("log_scan_ok_"),
      timestamp: completedAt,
      service: "System",
      level: "info",
      message: `Analyse des bibliothèques terminée avec succès. ${totalItemsImported} éléments indexés dans SQLite.`
    });
    return true;

  } catch (err: any) {
    console.error("Critical error during library scan:", err);
    dbUpdateScanState(db, {
      status: "Not running",
      progress: 0,
      currentStep: `Erreur lors de l'analyse : ${err.message || err}`
    });
    dbAddLog(db, {
      id: nextEntityId("log_scan_err_"),
      timestamp: new Date().toISOString(),
      service: "System",
      level: "error",
      message: `Échec de l'analyse des bibliothèques : ${err.message || err}`
    });
    return false;
  } finally {
    isScanInProgress = false;
  }
}

/**
 * Start periodic scan scheduler based on scan_interval_hours
 */
export function startScanScheduler(getSettingsFn: () => AppSettings) {
  // Reset stale "Running" state left over from a previous crash/restart
  getSQLiteDB().then((db) => {
    const state = dbGetScanState(db);
    if (state.status === "Running" && !isScanInProgress) {
      dbUpdateScanState(db, {
        status: "Not running",
        progress: 0,
        currentStep: "Prêt"
      });
    }
  }).catch(() => {});

  // Check every 5 minutes if automatic background scan is due
  setInterval(async () => {
    try {
      const db = await getSQLiteDB();
      const state = dbGetScanState(db);

      if (state.status === "Running") return;

      const intervalMs = (state.scanIntervalHours || 24) * 3600 * 1000;
      const lastScanTime = state.lastFullScan ? new Date(state.lastFullScan).getTime() : 0;

      if (Date.now() - lastScanTime >= intervalMs) {
        console.log("Automatic scheduled scan triggered.");
        const settings = getSettingsFn();
        runLibraryScan(settings).catch(err => console.error("Scheduled scan failed:", err));
      }
    } catch (err) {
      console.error("Error in scan scheduler:", err);
    }
  }, 5 * 60 * 1000);
}
