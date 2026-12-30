import initSqlJs from "sql.js";
import fs from "fs";
import path from "path";
import { MediaItem, MediaRequest, ActivityLog, User } from "../src/types.js";
import { sanitizeArrImageUrl } from "./clients/index.js";

const DATA_DIR = path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "jellyseerr.sqlite");

let dbInstance: any = null;
let dbInitPromise: Promise<any> | null = null;

export interface JellyfinLibrary {
  id: string;
  name: string;
  type: "movie" | "tv" | "other";
  enabled: boolean;
  itemCount: number;
  lastScanned?: string;
}

export interface ScanState {
  status: "Not running" | "Running";
  progress: number;
  currentStep: string;
  lastFullScan?: string;
  scanIntervalHours: number;
}

export async function getSQLiteDB() {
  if (dbInstance) return dbInstance;
  if (dbInitPromise) return dbInitPromise;

  dbInitPromise = (async () => {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    const SQL = await initSqlJs();
    let loadedFromFile = false;
    let instance: any;

    if (fs.existsSync(DB_FILE)) {
      try {
        const filebuffer = fs.readFileSync(DB_FILE);
        instance = new SQL.Database(filebuffer);
        loadedFromFile = true;
      } catch (err) {
        console.error("Failed to load existing SQLite database, creating new DB:", err);
        instance = new SQL.Database();
      }
    } else {
      instance = new SQL.Database();
    }

    try {
      initTables(instance);
    } catch (err) {
      console.error("SQLite init error on database instance:", err);
      if (loadedFromFile) {
        console.warn("Database file appears to be corrupted or malformed. Renaming corrupted file and initializing clean database...");
        try {
          fs.renameSync(DB_FILE, `${DB_FILE}.corrupt.${Date.now()}`);
        } catch (e) {
          console.error("Failed to rename corrupt database file:", e);
        }
        instance = new SQL.Database();
        initTables(instance);
      } else {
        throw err;
      }
    }

    dbInstance = instance;

    // Automatically cap legacy bloated logs table on boot and reclaim space with VACUUM if needed
    const prunedCount = dbPruneLogs(dbInstance, MAX_SQLITE_LOGS, true);
    if (prunedCount > 0) {
      console.log(`[SQLite] ${prunedCount} anciens logs purgés + VACUUM effectué.`);
      saveSQLiteDB(dbInstance, true);
    } else {
      saveSQLiteDB(dbInstance);
    }
    return dbInstance;
  })();

  try {
    return await dbInitPromise;
  } catch (err) {
    dbInitPromise = null;
    throw err;
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let hasPendingSave = false;

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw !== "string") return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

let sqliteTmpCounter = 0;

function writeSQLiteFileAtomic(db = dbInstance) {
  if (!db) return;
  const tmpFile = `${DB_FILE}.${process.pid}.${++sqliteTmpCounter}.tmp`;
  try {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync(tmpFile, buffer);
    fs.renameSync(tmpFile, DB_FILE);
    hasPendingSave = false;
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
    console.error("Error writing SQLite file to disk:", err);
  }
}

export function flushSQLiteDB(db = dbInstance, force = false) {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if ((force || hasPendingSave) && db) {
    writeSQLiteFileAtomic(db);
  }
}

export function saveSQLiteDB(db = dbInstance, immediate = false) {
  if (!db) return;
  if (immediate) {
    flushSQLiteDB(db);
    return;
  }
  hasPendingSave = true;
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (hasPendingSave) {
      writeSQLiteFileAtomic(dbInstance);
    }
  }, 1500);
}

// Ensure debounced SQLite writes are flushed cleanly on normal process exit.
// SIGINT/SIGTERM exit orchestration is centralized in server.ts so both SQLite and db.json flush before exit.
let shutdownHooksRegistered = false;
function registerShutdownFlush() {
  if (shutdownHooksRegistered) return;
  shutdownHooksRegistered = true;
  const onExit = () => {
    if (hasPendingSave && dbInstance) {
      writeSQLiteFileAtomic(dbInstance);
    }
  };
  process.once("beforeExit", onExit);
}
registerShutdownFlush();

function initTables(db: any) {
  db.run(`
    CREATE TABLE IF NOT EXISTS movies (
      id TEXT PRIMARY KEY,
      tmdb_id TEXT,
      imdb_id TEXT,
      jellyfin_id TEXT,
      radarr_id TEXT,
      title TEXT NOT NULL,
      overview TEXT,
      release_date TEXT,
      rating REAL,
      genres TEXT,
      poster_url TEXT,
      backdrop_url TEXT,
      cast TEXT,
      creator TEXT,
      status TEXT,
      progress INTEGER,
      updated_at TEXT,
      library_id TEXT
    );

    CREATE TABLE IF NOT EXISTS series (
      id TEXT PRIMARY KEY,
      tmdb_id TEXT,
      tvdb_id TEXT,
      jellyfin_id TEXT,
      sonarr_id TEXT,
      title TEXT NOT NULL,
      overview TEXT,
      release_date TEXT,
      rating REAL,
      genres TEXT,
      poster_url TEXT,
      backdrop_url TEXT,
      cast TEXT,
      creator TEXT,
      status TEXT,
      progress INTEGER,
      seasons TEXT,
      auto_request_new_seasons INTEGER,
      updated_at TEXT,
      library_id TEXT
    );

    CREATE TABLE IF NOT EXISTS libraries (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      enabled INTEGER DEFAULT 1,
      item_count INTEGER DEFAULT 0,
      last_scanned TEXT
    );

    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY,
      media_id TEXT NOT NULL,
      title TEXT NOT NULL,
      type TEXT NOT NULL,
      poster_url TEXT,
      release_date TEXT,
      status TEXT NOT NULL,
      progress INTEGER DEFAULT 0,
      requested_by TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      quality_profile TEXT,
      root_folder TEXT,
      seasons_selected TEXT,
      auto_request_new_seasons INTEGER DEFAULT 0,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      permissions TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS logs (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      service TEXT NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scan_state (
      id INTEGER PRIMARY KEY DEFAULT 1,
      status TEXT DEFAULT 'Not running',
      progress INTEGER DEFAULT 0,
      current_step TEXT DEFAULT '',
      last_full_scan TEXT DEFAULT '',
      scan_interval_hours INTEGER DEFAULT 24
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      cron TEXT NOT NULL,
      handler TEXT NOT NULL,
      last_run TEXT,
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS user_watchlist (
      user_id TEXT NOT NULL,
      media_key TEXT NOT NULL,
      media_type TEXT NOT NULL,
      tmdb_id TEXT,
      item_json TEXT NOT NULL,
      added_at TEXT NOT NULL,
      PRIMARY KEY (user_id, media_key)
    );

    CREATE TABLE IF NOT EXISTS user_follows (
      user_id TEXT NOT NULL,
      follow_type TEXT NOT NULL,
      target_id TEXT NOT NULL,
      name TEXT NOT NULL,
      image_url TEXT,
      meta_json TEXT,
      added_at TEXT NOT NULL,
      PRIMARY KEY (user_id, follow_type, target_id)
    );

    CREATE INDEX IF NOT EXISTS idx_movies_tmdb ON movies(tmdb_id);
    CREATE INDEX IF NOT EXISTS idx_movies_release ON movies(release_date DESC);
    CREATE INDEX IF NOT EXISTS idx_movies_status ON movies(status);
    CREATE INDEX IF NOT EXISTS idx_series_tmdb ON series(tmdb_id);
    CREATE INDEX IF NOT EXISTS idx_series_tvdb ON series(tvdb_id);
    CREATE INDEX IF NOT EXISTS idx_series_release ON series(release_date DESC);
    CREATE INDEX IF NOT EXISTS idx_series_status ON series(status);
    CREATE INDEX IF NOT EXISTS idx_requests_date ON requests(requested_at DESC);
    CREATE INDEX IF NOT EXISTS idx_watchlist_user ON user_watchlist(user_id, added_at DESC);
    CREATE INDEX IF NOT EXISTS idx_follows_user ON user_follows(user_id, follow_type, added_at DESC);
  `);

  // Ensure initial scan_state row exists
  const res = db.exec("SELECT COUNT(*) as count FROM scan_state");
  if (!res || !res[0] || res[0].values[0][0] === 0) {
    db.run(
      "INSERT INTO scan_state (id, status, progress, current_step, last_full_scan, scan_interval_hours) VALUES (1, 'Not running', 0, 'Système prêt', '', 24)"
    );
  }

  // Seed default jobs if jobs table is empty
  const jRes = db.exec("SELECT COUNT(*) FROM jobs");
  if (!jRes || !jRes[0] || jRes[0].values[0][0] === 0) {
    const defaultJobs = [
      {
        id: "jellyfin_recent_scan",
        name: "Analyse des ajouts récents aux bibliothèques Jellyfin",
        type: "process",
        cron: "*/5 * * * *",
        handler: "scan_recent_jellyfin"
      },
      {
        id: "jellyfin_full_scan",
        name: "Analyse complète des bibliothèques Jellyfin",
        type: "process",
        cron: "0 4 * * *",
        handler: "scan_full_jellyfin"
      },
      {
        id: "radarr_scan",
        name: "Analyse de Radarr",
        type: "process",
        cron: "0 5 * * *",
        handler: "scan_radarr"
      },
      {
        id: "sonarr_scan",
        name: "Analyse de Sonarr",
        type: "process",
        cron: "0 5 * * *",
        handler: "scan_sonarr"
      },
      {
        id: "media_availability_sync",
        name: "Synchronisation de la disponibilité des médias",
        type: "process",
        cron: "0 6 * * *",
        handler: "sync_media_availability"
      },
      {
        id: "download_sync",
        name: "Synchronisation des téléchargements",
        type: "command",
        cron: "* * * * *",
        handler: "sync_downloads"
      },
      {
        id: "reset_download_sync",
        name: "Reset de la synchronisation des téléchargements",
        type: "command",
        cron: "0 2 * * *",
        handler: "reset_download_sync"
      },
      {
        id: "image_cache_cleanup",
        name: "Nettoyage du cache d'images",
        type: "process",
        cron: "0 3 * * *",
        handler: "clean_image_cache"
      }
    ];

    for (const job of defaultJobs) {
      db.run(
        `INSERT INTO jobs (id, name, type, cron, handler, last_run, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [job.id, job.name, job.type, job.cron, job.handler, "", new Date().toISOString()]
      );
    }
  }

  // Seed default available items matching Seerr library items if empty
  const mRes = db.exec("SELECT COUNT(*) FROM movies WHERE status = 'available'");
  if (!mRes || !mRes[0] || mRes[0].values[0][0] === 0) {
    const seedMovies = [
      {
        id: "movie_608",
        tmdb_id: "608",
        title: "Men in Black II",
        overview: "En quatre années passées à protéger la Terre de toutes sortes d’invasions extraterrestres, l’agent J, qui travaille secrètement au quartier général des Men in Black, n’a toujours pas trouvé de partenaire avec qui faire équipe...",
        release_date: "2002-07-03",
        rating: 6.4,
        genres: JSON.stringify(["Film", "Action", "Science-Fiction"]),
        poster_url: "https://image.tmdb.org/t/p/w500/uuCitEX1b1OdWqu8upqoSuIwmoz.jpg",
        backdrop_url: "https://image.tmdb.org/t/p/original/o1l6OCqA3pYDZHIc5L1s7CEzCMv.jpg",
        creator: "Bibliothèque Medias",
        status: "available",
        progress: 100
      },
      {
        id: "movie_607",
        tmdb_id: "607",
        title: "Men in Black",
        overview: "Chargés de protéger la Terre de toute infraction extraterrestre et de réguler l’immigration intergalactique sur notre planète, les Men in black ou MIB opèrent dans le plus grand secret...",
        release_date: "1997-07-02",
        rating: 7.2,
        genres: JSON.stringify(["Film", "Action", "Comédie"]),
        poster_url: "https://image.tmdb.org/t/p/w500/rd0VCTHFFIE7BbZfy0aEIkOYxGA.jpg",
        backdrop_url: "https://image.tmdb.org/t/p/original/o9puyKpayQoX8ikIaYtf2PfKv3.jpg",
        creator: "Bibliothèque Medias",
        status: "available",
        progress: 100
      },
      {
        id: "movie_212156",
        tmdb_id: "212156",
        title: "The Garden of Sinners : Future Gospel",
        overview: "Mirai Fukuin (littéralement : L'évangile de l'avenir / The Future's Gospel) est une histoire parallèle de la série de nouvelles Kara no Kyoukai...",
        release_date: "2013-09-28",
        rating: 7.3,
        genres: JSON.stringify(["Film", "Animation", "Action"]),
        poster_url: "https://image.tmdb.org/t/p/w500/pGqY3fWs0f5Yg60hUzq1Qkv9Rf1.jpg",
        backdrop_url: "https://image.tmdb.org/t/p/original/h25KhFRshGYuq0fkPx3R3oTAOqu.jpg",
        creator: "Bibliothèque Medias",
        status: "available",
        progress: 100
      },
      {
        id: "movie_8373",
        tmdb_id: "8373",
        title: "Transformers 2 : La Revanche",
        overview: "Si Sam a fait ce qu'il a pu pour tirer un trait sur le conflit qui a eu lieu à Mission City et revenir à ses préoccupations quotidiennes...",
        release_date: "2009-06-19",
        rating: 6.2,
        genres: JSON.stringify(["Film", "Action", "Science-Fiction"]),
        poster_url: "https://image.tmdb.org/t/p/w500/fgUlcYSp0iY1fJN9mPx6ZR50mjp.jpg",
        backdrop_url: "https://image.tmdb.org/t/p/original/bH1bhjn37uA1zOPvyHbzJSvza7v.jpg",
        creator: "Bibliothèque Medias",
        status: "available",
        progress: 100
      },
      {
        id: "movie_242643",
        tmdb_id: "242643",
        title: "Batman, Assaut sur Arkham",
        overview: "Lorsque le gouvernement monte le Suicide Squad, une équipe de super-vilains dont le but est d’infiltrer l’asile d’Arkham afin de restituer des informations...",
        release_date: "2014-08-12",
        rating: 7.3,
        genres: JSON.stringify(["Film", "Animation", "Action"]),
        poster_url: "https://image.tmdb.org/t/p/w500/vshq07iXH7l2WnFWvELFrIki9Sc.jpg",
        backdrop_url: "https://image.tmdb.org/t/p/original/9AciCs5rFHvFbCIqThfq281sUOw.jpg",
        creator: "Bibliothèque Medias",
        status: "available",
        progress: 100
      },
      {
        id: "movie_91314",
        tmdb_id: "91314",
        title: "Transformers : L'Âge de l'extinction",
        overview: "Alors que l’humanité panse ses plaies, après les événements de Transformers : La Face cachée de la Lune...",
        release_date: "2014-06-25",
        rating: 6.0,
        genres: JSON.stringify(["Film", "Action", "Science-Fiction"]),
        poster_url: "https://image.tmdb.org/t/p/w500/jX44v2Czbgg87DNnkB0efx0RtFs.jpg",
        backdrop_url: "https://image.tmdb.org/t/p/original/wxr4Z6E83h14CogsZOzDm1vuDX3.jpg",
        creator: "Bibliothèque Medias",
        status: "available",
        progress: 100
      },
      {
        id: "movie_335988",
        tmdb_id: "335988",
        title: "Transformers : Le Dernier Chevalier",
        overview: "The Last Knight fait voler en éclats les mythes essentiels de la franchise Transformers...",
        release_date: "2017-06-16",
        rating: 6.1,
        genres: JSON.stringify(["Film", "Action", "Science-Fiction"]),
        poster_url: "https://image.tmdb.org/t/p/w500/oGw5OVdGHx91f70MqJPCq4JlPN8.jpg",
        backdrop_url: "https://image.tmdb.org/t/p/original/1n00NlOGRFZVs8coBxyZLm5l4EC.jpg",
        creator: "Bibliothèque Medias",
        status: "available",
        progress: 100
      }
    ];

    for (const m of seedMovies) {
      db.run(
        `INSERT OR REPLACE INTO movies (id, tmdb_id, title, overview, release_date, rating, genres, poster_url, backdrop_url, creator, status, progress, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [m.id, m.tmdb_id, m.title, m.overview, m.release_date, m.rating, m.genres, m.poster_url, m.backdrop_url, m.creator, m.status, m.progress, new Date().toISOString()]
      );
    }
  }
}

// Helper query utilities
export function queryAll(db: any, sql: string, params: any[] = []): any[] {
  const stmt = db.prepare(sql);
  if (params.length > 0) stmt.bind(params);
  const rows: any[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

export function queryOne(db: any, sql: string, params: any[] = []): any | null {
  const rows = queryAll(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

// --- Deduplication Helper ---
const STATUS_PRIORITY: Record<string, number> = {
  available: 5,
  downloading: 4,
  approved: 3,
  pending: 2,
  none: 1,
  declined: 0,
};

function normalizeDedupTitle(title: string): string {
  return String(title || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’'`´]/g, "'")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

function extractTmdbNumericId(item: MediaItem & { tmdbId?: string }): string {
  if (item.tmdbId && /^\d+$/.test(String(item.tmdbId).trim())) {
    return String(item.tmdbId).trim();
  }
  const m = String(item.id || "").match(/^(?:movie|tv)_(\d+)$/);
  return m ? m[1] : "";
}

function extractReleaseYear(releaseDate?: string): string {
  const m = String(releaseDate || "").match(/^(\d{4})/);
  return m ? m[1] : "";
}

function scoreMediaItem(item: MediaItem & { tmdbId?: string; jellyfinId?: string }): number {
  let score = (STATUS_PRIORITY[item.status || "none"] ?? 1) * 100;
  if (extractTmdbNumericId(item)) score += 30;
  if (item.posterUrl && !item.posterUrl.includes("unsplash.com")) score += 20;
  if (item.jellyfinId || String(item.id || "").startsWith("jellyfin_")) score += 15;
  if (item.backdropUrl && !item.backdropUrl.includes("unsplash.com")) score += 10;
  if (item.overview && item.overview.trim().length > 20) score += 5;
  if (item.rating && item.rating > 0) score += 3;
  return score;
}

export function deduplicateMediaItems<T extends MediaItem & { tmdbId?: string; jellyfinId?: string }>(items: T[]): T[] {
  const result: T[] = [];
  const tmdbIndex = new Map<string, number>();
  const titleYearIndex = new Map<string, number>();
  const titleOnlyIndex = new Map<string, number>();

  for (const item of items) {
    if (!item) continue;
    const typeKey = item.type === "tv" ? "tv" : "movie";
    const tmdb = extractTmdbNumericId(item);
    const normTitle = normalizeDedupTitle(item.title);
    const year = extractReleaseYear(item.releaseDate);

    let existingIdx: number | undefined;
    if (tmdb) {
      existingIdx = tmdbIndex.get(`${typeKey}|${tmdb}`);
    }
    if (existingIdx === undefined && normTitle) {
      if (year) {
        existingIdx = titleYearIndex.get(`${typeKey}|${normTitle}|${year}`);
      }
      if (existingIdx === undefined) {
        const candidateIdx = titleOnlyIndex.get(`${typeKey}|${normTitle}`);
        if (candidateIdx !== undefined) {
          const candidate = result[candidateIdx];
          const candidateTmdb = extractTmdbNumericId(candidate);
          const tmdbConflict = Boolean(tmdb && candidateTmdb && tmdb !== candidateTmdb);
          if (!tmdbConflict) {
            const candidateYear = extractReleaseYear(candidate.releaseDate);
            const maxPlausibleYear = new Date().getFullYear() + 5;
            const y1 = year ? parseInt(year, 10) : 0;
            const y2 = candidateYear ? parseInt(candidateYear, 10) : 0;
            const yearsCompatible =
              !y1 ||
              !y2 ||
              Math.abs(y1 - y2) <= 1 ||
              y1 > maxPlausibleYear ||
              y2 > maxPlausibleYear;
            if (yearsCompatible) {
              existingIdx = candidateIdx;
            }
          }
        }
      }
    }

    if (existingIdx !== undefined) {
      const existing = result[existingIdx];
      const existingScore = scoreMediaItem(existing);
      const newScore = scoreMediaItem(item);
      const winner = newScore > existingScore ? { ...item } : { ...existing };
      const loser = newScore > existingScore ? existing : item;

      // Merge useful fields from loser into winner if winner is missing them
      if (!winner.tmdbId && loser.tmdbId) winner.tmdbId = loser.tmdbId;
      if (!winner.jellyfinId && loser.jellyfinId) winner.jellyfinId = loser.jellyfinId;
      if ((!winner.posterUrl || winner.posterUrl.includes("unsplash.com")) && loser.posterUrl && !loser.posterUrl.includes("unsplash.com")) {
        winner.posterUrl = loser.posterUrl;
      }
      if ((!winner.backdropUrl || winner.backdropUrl.includes("unsplash.com")) && loser.backdropUrl && !loser.backdropUrl.includes("unsplash.com")) {
        winner.backdropUrl = loser.backdropUrl;
      }
      if (!winner.overview && loser.overview) winner.overview = loser.overview;
      if (!winner.releaseDate && loser.releaseDate) winner.releaseDate = loser.releaseDate;
      if ((!winner.rating || winner.rating <= 0) && loser.rating && loser.rating > 0) winner.rating = loser.rating;
      if ((STATUS_PRIORITY[loser.status || "none"] ?? 0) > (STATUS_PRIORITY[winner.status || "none"] ?? 0)) {
        winner.status = loser.status;
      }

      result[existingIdx] = winner;

      // Register any newly discovered keys for this index
      const mergedTmdb = extractTmdbNumericId(winner);
      if (mergedTmdb) tmdbIndex.set(`${typeKey}|${mergedTmdb}`, existingIdx);
      const mergedYear = extractReleaseYear(winner.releaseDate);
      if (normTitle && mergedYear) titleYearIndex.set(`${typeKey}|${normTitle}|${mergedYear}`, existingIdx);
      if (normTitle && !titleOnlyIndex.has(`${typeKey}|${normTitle}`)) titleOnlyIndex.set(`${typeKey}|${normTitle}`, existingIdx);
    } else {
      const idx = result.length;
      result.push(item);
      if (tmdb) tmdbIndex.set(`${typeKey}|${tmdb}`, idx);
      if (normTitle) {
        if (year) titleYearIndex.set(`${typeKey}|${normTitle}|${year}`, idx);
        if (!titleOnlyIndex.has(`${typeKey}|${normTitle}`)) titleOnlyIndex.set(`${typeKey}|${normTitle}`, idx);
      }
    }
  }

  return result;
}

// --- High-level CRUD operations ---

// 1. Movies
function mapMovieRow(r: any): MediaItem {
  return {
    id: r.id,
    tmdbId: r.tmdb_id || undefined,
    jellyfinId: r.jellyfin_id || undefined,
    title: r.title,
    type: "movie" as const,
    overview: r.overview || "",
    releaseDate: r.release_date || "",
    rating: r.rating || 0,
    genres: safeJsonParse<string[]>(r.genres, []),
    posterUrl: sanitizeArrImageUrl(r.poster_url || ""),
    backdropUrl: sanitizeArrImageUrl(r.backdrop_url || ""),
    cast: safeJsonParse<string[]>(r.cast, []),
    creator: r.creator || "",
    status: r.status || "none",
    progress: r.progress || 0
  };
}

function buildAvailableOrderBy(sort: string): string {
  switch (sort) {
    case "rating_desc":
      return "rating DESC, release_date DESC";
    case "title_asc":
      return "LOWER(title) ASC";
    case "release_desc":
    case "popular":
    default:
      return "release_date DESC, rating DESC";
  }
}

/**
 * Deduplicated pagination for available movies (same movie can exist as a
 * jellyfin_* row and a radarr_* row). Deduplicate before slicing so duplicates
 * never show up twice and the total/page boundaries stay accurate.
 */
export function dbGetAvailableMoviesPage(
  db: any,
  limit = 30,
  offset = 0,
  sort = "popular"
): { items: MediaItem[]; total: number } {
  const orderBy = buildAvailableOrderBy(sort);
  const rows = queryAll(
    db,
    `SELECT * FROM movies WHERE status = 'available' ORDER BY ${orderBy}`
  );
  const deduped = deduplicateMediaItems(rows.map(mapMovieRow));
  return { items: deduped.slice(offset, offset + limit), total: deduped.length };
}

export function dbFindMoviesByTmdbId(db: any, tmdbId: string | number): MediaItem[] {
  const key = String(tmdbId || "").trim();
  if (!/^\d+$/.test(key)) return [];
  const rows = queryAll(db, "SELECT * FROM movies WHERE tmdb_id = ?", [key]);
  return deduplicateMediaItems(rows.map(mapMovieRow));
}

export function dbFindSeriesByTmdbId(db: any, tmdbId: string | number): (MediaItem & { seasons?: any[] })[] {
  const key = String(tmdbId || "").trim();
  if (!/^\d+$/.test(key)) return [];
  const rows = queryAll(db, "SELECT * FROM series WHERE tmdb_id = ?", [key]);
  return deduplicateMediaItems(rows.map(mapSeriesRow));
}

export function dbFindSeriesByTvdbId(db: any, tvdbId: string | number): (MediaItem & { seasons?: any[] })[] {
  const key = String(tvdbId || "").trim();
  if (!/^\d+$/.test(key)) return [];
  const rows = queryAll(db, "SELECT * FROM series WHERE tvdb_id = ?", [key]);
  return deduplicateMediaItems(rows.map(mapSeriesRow));
}

export function dbGetMovies(db: any, limit = 50, offset = 0, search = ""): MediaItem[] {
  let sql = "SELECT * FROM movies";
  const params: any[] = [];
  if (search.trim()) {
    sql += " WHERE LOWER(title) LIKE ? OR LOWER(overview) LIKE ?";
    const term = `%${search.trim().toLowerCase()}%`;
    params.push(term, term);
  }
  sql += " ORDER BY release_date DESC";

  const rows = queryAll(db, sql, params);
  return deduplicateMediaItems(rows.map(mapMovieRow)).slice(offset, offset + limit);
}

export function dbUpsertMovie(db: any, movie: MediaItem & { tmdbId?: string; jellyfinId?: string; radarrId?: string; libraryId?: string }) {
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO movies (id, tmdb_id, jellyfin_id, radarr_id, title, overview, release_date, rating, genres, poster_url, backdrop_url, cast, creator, status, progress, updated_at, library_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       tmdb_id = COALESCE(excluded.tmdb_id, movies.tmdb_id),
       jellyfin_id = COALESCE(excluded.jellyfin_id, movies.jellyfin_id),
       radarr_id = COALESCE(excluded.radarr_id, movies.radarr_id),
       title = excluded.title,
       overview = excluded.overview,
       release_date = excluded.release_date,
       rating = excluded.rating,
       genres = excluded.genres,
       poster_url = excluded.poster_url,
       backdrop_url = excluded.backdrop_url,
       cast = excluded.cast,
       creator = excluded.creator,
       status = excluded.status,
       progress = excluded.progress,
       updated_at = excluded.updated_at,
       library_id = COALESCE(excluded.library_id, movies.library_id)`,
    [
      movie.id,
      movie.tmdbId || null,
      movie.jellyfinId || null,
      movie.radarrId || null,
      movie.title,
      movie.overview || "",
      movie.releaseDate || "",
      movie.rating || 0,
      JSON.stringify(movie.genres || []),
      movie.posterUrl || "",
      movie.backdropUrl || "",
      JSON.stringify(movie.cast || []),
      movie.creator || "",
      movie.status || "none",
      movie.progress || 0,
      now,
      movie.libraryId || null
    ]
  );
  saveSQLiteDB(db);
}

// 2. Series
function mapSeriesRow(r: any): MediaItem & { seasons?: any[] } {
  return {
    id: r.id,
    tmdbId: r.tmdb_id || undefined,
    jellyfinId: r.jellyfin_id || undefined,
    title: r.title,
    type: "tv" as const,
    overview: r.overview || "",
    releaseDate: r.release_date || "",
    rating: r.rating || 0,
    genres: safeJsonParse<string[]>(r.genres, []),
    posterUrl: sanitizeArrImageUrl(r.poster_url || ""),
    backdropUrl: sanitizeArrImageUrl(r.backdrop_url || ""),
    cast: safeJsonParse<string[]>(r.cast, []),
    creator: r.creator || "",
    status: r.status || "none",
    progress: r.progress || 0,
    seasons: r.seasons ? safeJsonParse<any[] | undefined>(r.seasons, undefined) : undefined,
    autoRequestNewSeasons: Boolean(r.auto_request_new_seasons)
  };
}

/**
 * Deduplicated pagination for available / partially available series (same
 * series can exist as a jellyfin_* row and a sonarr_* row).
 */
export function dbGetAvailableSeriesPage(
  db: any,
  limit = 30,
  offset = 0,
  sort = "popular"
): { items: (MediaItem & { seasons?: any[] })[]; total: number } {
  const orderBy = buildAvailableOrderBy(sort);
  const rows = queryAll(
    db,
    `SELECT * FROM series WHERE status IN ('available', 'partially_available') ORDER BY ${orderBy}`
  );
  const deduped = deduplicateMediaItems(rows.map(mapSeriesRow));
  return { items: deduped.slice(offset, offset + limit), total: deduped.length };
}

export function dbGetSeries(db: any, limit = 50, offset = 0, search = ""): (MediaItem & { seasons?: any[] })[] {
  let sql = "SELECT * FROM series";
  const params: any[] = [];
  if (search.trim()) {
    sql += " WHERE LOWER(title) LIKE ? OR LOWER(overview) LIKE ?";
    const term = `%${search.trim().toLowerCase()}%`;
    params.push(term, term);
  }
  sql += " ORDER BY release_date DESC";

  const rows = queryAll(db, sql, params);
  return deduplicateMediaItems(rows.map(mapSeriesRow)).slice(offset, offset + limit);
}

export function dbUpsertSeries(db: any, series: MediaItem & { seasons?: any[]; autoRequestNewSeasons?: boolean; tmdbId?: string; jellyfinId?: string; sonarrId?: string; libraryId?: string }) {
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO series (id, tmdb_id, jellyfin_id, sonarr_id, title, overview, release_date, rating, genres, poster_url, backdrop_url, cast, creator, status, progress, seasons, auto_request_new_seasons, updated_at, library_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       tmdb_id = COALESCE(excluded.tmdb_id, series.tmdb_id),
       jellyfin_id = COALESCE(excluded.jellyfin_id, series.jellyfin_id),
       sonarr_id = COALESCE(excluded.sonarr_id, series.sonarr_id),
       title = excluded.title,
       overview = excluded.overview,
       release_date = excluded.release_date,
       rating = excluded.rating,
       genres = excluded.genres,
       poster_url = excluded.poster_url,
       backdrop_url = excluded.backdrop_url,
       cast = excluded.cast,
       creator = excluded.creator,
       status = excluded.status,
       progress = excluded.progress,
       seasons = excluded.seasons,
       auto_request_new_seasons = excluded.auto_request_new_seasons,
       updated_at = excluded.updated_at,
       library_id = COALESCE(excluded.library_id, series.library_id)`,
    [
      series.id,
      series.tmdbId || null,
      series.jellyfinId || null,
      series.sonarrId || null,
      series.title,
      series.overview || "",
      series.releaseDate || "",
      series.rating || 0,
      JSON.stringify(series.genres || []),
      series.posterUrl || "",
      series.backdropUrl || "",
      JSON.stringify(series.cast || []),
      series.creator || "",
      series.status || "none",
      series.progress || 0,
      series.seasons ? JSON.stringify(series.seasons) : null,
      series.autoRequestNewSeasons ? 1 : 0,
      now,
      series.libraryId || null
    ]
  );
  saveSQLiteDB(db);
}

// 3. Libraries
export function dbGetLibraries(db: any): JellyfinLibrary[] {
  const rows = queryAll(db, "SELECT * FROM libraries ORDER BY name ASC");
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    type: r.type,
    enabled: Boolean(r.enabled),
    itemCount: r.item_count || 0,
    lastScanned: r.last_scanned || undefined
  }));
}

export function dbUpsertLibrary(db: any, lib: JellyfinLibrary) {
  db.run(
    `INSERT INTO libraries (id, name, type, enabled, item_count, last_scanned)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       type = excluded.type,
       item_count = excluded.item_count,
       last_scanned = COALESCE(excluded.last_scanned, libraries.last_scanned)`,
    [lib.id, lib.name, lib.type, lib.enabled ? 1 : 0, lib.itemCount, lib.lastScanned || null]
  );
  saveSQLiteDB(db);
}

export function dbToggleLibrary(db: any, id: string, enabled: boolean) {
  db.run("UPDATE libraries SET enabled = ? WHERE id = ?", [enabled ? 1 : 0, id]);
  saveSQLiteDB(db);
}

// 4. Requests
export function dbGetRequests(db: any): MediaRequest[] {
  const rows = queryAll(db, "SELECT * FROM requests ORDER BY requested_at DESC");
  return rows.map(r => ({
    id: r.id,
    mediaId: r.media_id,
    title: r.title,
    type: r.type,
    posterUrl: sanitizeArrImageUrl(r.poster_url || ""),
    releaseDate: r.release_date || "",
    status: r.status,
    progress: r.progress || 0,
    requestedBy: r.requested_by,
    requestedAt: r.requested_at,
    qualityProfile: r.quality_profile || "",
    rootFolder: r.root_folder || "",
    seasonsSelected: r.seasons_selected ? safeJsonParse<number[] | undefined>(r.seasons_selected, undefined) : undefined,
    autoRequestNewSeasons: Boolean(r.auto_request_new_seasons)
  }));
}

export function dbUpsertRequest(db: any, req: MediaRequest) {
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO requests (id, media_id, title, type, poster_url, release_date, status, progress, requested_by, requested_at, quality_profile, root_folder, seasons_selected, auto_request_new_seasons, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       progress = excluded.progress,
       quality_profile = excluded.quality_profile,
       root_folder = excluded.root_folder,
       seasons_selected = excluded.seasons_selected,
       auto_request_new_seasons = excluded.auto_request_new_seasons,
       updated_at = excluded.updated_at`,
    [
      req.id,
      req.mediaId,
      req.title,
      req.type,
      req.posterUrl || "",
      req.releaseDate || "",
      req.status,
      req.progress || 0,
      req.requestedBy,
      req.requestedAt,
      req.qualityProfile || "",
      req.rootFolder || "",
      req.seasonsSelected ? JSON.stringify(req.seasonsSelected) : null,
      req.autoRequestNewSeasons ? 1 : 0,
      now
    ]
  );
  saveSQLiteDB(db);
}

export function dbDeleteRequest(db: any, id: string) {
  db.run("DELETE FROM requests WHERE id = ?", [id]);
  saveSQLiteDB(db);
}

// 5. Scan State
export function dbGetScanState(db: any): ScanState {
  const row = queryOne(db, "SELECT * FROM scan_state WHERE id = 1");
  if (!row) {
    return { status: "Not running", progress: 0, currentStep: "", scanIntervalHours: 24 };
  }
  return {
    status: row.status as "Not running" | "Running",
    progress: row.progress || 0,
    currentStep: row.current_step || "",
    lastFullScan: row.last_full_scan || undefined,
    scanIntervalHours: row.scan_interval_hours || 24
  };
}

export function dbUpdateScanState(db: any, state: Partial<ScanState>) {
  const current = dbGetScanState(db);
  const updated = { ...current, ...state };
  db.run(
    `UPDATE scan_state SET status = ?, progress = ?, current_step = ?, last_full_scan = ?, scan_interval_hours = ? WHERE id = 1`,
    [
      updated.status,
      updated.progress,
      updated.currentStep,
      updated.lastFullScan || "",
      updated.scanIntervalHours
    ]
  );
  saveSQLiteDB(db);
}

// 6. Logs & Users
export function dbGetLogs(db: any, limit = 100): ActivityLog[] {
  const rows = queryAll(db, "SELECT * FROM logs ORDER BY timestamp DESC LIMIT ?", [limit]);
  return rows.map(r => ({
    id: r.id,
    timestamp: r.timestamp,
    service: r.service as any,
    level: r.level as any,
    message: r.message
  }));
}

const MAX_SQLITE_LOGS = 500;
let logInsertCounter = 0;

export function dbPruneLogs(db: any, maxRows = MAX_SQLITE_LOGS, vacuum = false): number {
  const countRow = queryOne(db, "SELECT COUNT(*) AS cnt FROM logs");
  const total = Number(countRow?.cnt || 0);
  if (total <= maxRows) return 0;
  const toDelete = total - maxRows;
  db.run(
    "DELETE FROM logs WHERE id NOT IN (SELECT id FROM logs ORDER BY timestamp DESC LIMIT ?)",
    [maxRows]
  );
  if (vacuum) {
    db.run("VACUUM");
  }
  return toDelete;
}

export function dbAddLog(db: any, log: ActivityLog) {
  db.run(
    `INSERT INTO logs (id, timestamp, service, level, message) VALUES (?, ?, ?, ?, ?)`,
    [log.id, log.timestamp, log.service, log.level, log.message]
  );
  if (++logInsertCounter % 50 === 0) {
    dbPruneLogs(db, MAX_SQLITE_LOGS, false);
  }
  saveSQLiteDB(db);
}

export function dbGetUsers(db: any): User[] {
  const rows = queryAll(db, "SELECT * FROM users");
  return rows.map(r => ({
    id: r.id,
    username: r.username,
    email: r.email,
    role: r.role as any,
    permissions: safeJsonParse(r.permissions, {
      canRequest: true,
      canApprove: false,
      canReject: false,
      canManageSettings: false,
    })
  }));
}

export function dbUpsertUser(db: any, u: User) {
  db.run(
    `INSERT INTO users (id, username, email, role, permissions) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET username = excluded.username, email = excluded.email, role = excluded.role, permissions = excluded.permissions`,
    [u.id, u.username, u.email, u.role, JSON.stringify(u.permissions)]
  );
  saveSQLiteDB(db);
}

// 7. Scheduled Cron Jobs
export interface ScheduledJob {
  id: string;
  name: string;
  type: 'process' | 'command';
  cron: string;
  handler: string;
  lastRun?: string;
  updatedAt?: string;
}

export function dbGetJobs(db: any): ScheduledJob[] {
  const rows = queryAll(db, "SELECT * FROM jobs ORDER BY rowid ASC");
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    type: r.type as 'process' | 'command',
    cron: r.cron,
    handler: r.handler,
    lastRun: r.last_run || undefined,
    updatedAt: r.updated_at || undefined
  }));
}

export function dbGetJobById(db: any, id: string): ScheduledJob | null {
  const rows = queryAll(db, "SELECT * FROM jobs WHERE id = ?", [id]);
  if (!rows || rows.length === 0) return null;
  const r = rows[0];
  return {
    id: r.id,
    name: r.name,
    type: r.type as 'process' | 'command',
    cron: r.cron,
    handler: r.handler,
    lastRun: r.last_run || undefined,
    updatedAt: r.updated_at || undefined
  };
}

export function dbUpdateJobCron(db: any, id: string, cron: string): ScheduledJob | null {
  const now = new Date().toISOString();
  db.run(`UPDATE jobs SET cron = ?, updated_at = ? WHERE id = ?`, [cron, now, id]);
  saveSQLiteDB(db);
  return dbGetJobById(db, id);
}

export function dbUpdateJobLastRun(db: any, id: string): ScheduledJob | null {
  const now = new Date().toISOString();
  db.run(`UPDATE jobs SET last_run = ?, updated_at = ? WHERE id = ?`, [now, now, id]);
  saveSQLiteDB(db);
  return dbGetJobById(db, id);
}

// 8. Per-User Watchlist (SQLite Persistence)
function buildWatchlistKey(item: Partial<MediaItem>): string {
  const type = item.type === 'tv' ? 'tv' : 'movie';
  const rawTmdb = String(item.tmdbId || String(item.id || '').replace(/^(movie_|tv_|jellyfin_)/, '')).trim();
  if (/^\d+$/.test(rawTmdb)) {
    return `${type}_${rawTmdb}`;
  }
  return String(item.id || `${type}_unknown`).trim();
}

// Hard cap per user so a watchlist can never grow without bound (unbounded rows
// would bloat SQLite and multiply TMDB lookups on every GET/POST /api/watchlist).
export const WATCHLIST_MAX_ITEMS = 200;

export function dbTrimUserWatchlist(db: any, userId: string) {
  db.run(
    `DELETE FROM user_watchlist
     WHERE user_id = ?
       AND media_key NOT IN (
         SELECT media_key FROM user_watchlist
         WHERE user_id = ?
         ORDER BY added_at DESC, rowid DESC
         LIMIT ?
       )`,
    [userId, userId, WATCHLIST_MAX_ITEMS]
  );
}

export function dbGetUserWatchlist(db: any, userId: string): MediaItem[] {
  const rows = queryAll(
    db,
    "SELECT item_json FROM user_watchlist WHERE user_id = ? ORDER BY added_at DESC, rowid DESC LIMIT ?",
    [userId, WATCHLIST_MAX_ITEMS]
  );
  const items: MediaItem[] = [];
  for (const row of rows) {
    const parsed = safeJsonParse<MediaItem | null>(row.item_json, null);
    if (parsed && parsed.id) {
      parsed.posterUrl = sanitizeArrImageUrl(parsed.posterUrl);
      parsed.backdropUrl = sanitizeArrImageUrl(parsed.backdropUrl);
      items.push(parsed);
    }
  }
  return items;
}

export function dbUpsertUserWatchlistItem(db: any, userId: string, item: MediaItem) {
  const key = buildWatchlistKey(item);
  const type = item.type === 'tv' ? 'tv' : 'movie';
  const rawTmdb = String(item.tmdbId || String(item.id || '').replace(/^(movie_|tv_|jellyfin_)/, '')).trim();
  const tmdbId = /^\d+$/.test(rawTmdb) ? rawTmdb : null;
  const now = new Date().toISOString();
  db.run(
    `INSERT INTO user_watchlist (user_id, media_key, media_type, tmdb_id, item_json, added_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, media_key) DO UPDATE SET
       item_json = excluded.item_json,
       tmdb_id = COALESCE(excluded.tmdb_id, user_watchlist.tmdb_id)`,
    [userId, key, type, tmdbId, JSON.stringify(item), now]
  );
  dbTrimUserWatchlist(db, userId);
  saveSQLiteDB(db);
}

export function dbBulkImportUserWatchlist(db: any, userId: string, items: MediaItem[]) {
  if (!Array.isArray(items) || items.length === 0) return;
  const baseTime = Date.now();
  items.forEach((item, idx) => {
    if (!item || !item.id) return;
    const key = buildWatchlistKey(item);
    const type = item.type === 'tv' ? 'tv' : 'movie';
    const rawTmdb = String(item.tmdbId || String(item.id || '').replace(/^(movie_|tv_|jellyfin_)/, '')).trim();
    const tmdbId = /^\d+$/.test(rawTmdb) ? rawTmdb : null;
    // Preserve array order (index 0 = newest)
    const addedAt = new Date(baseTime - idx * 1000).toISOString();
    db.run(
      `INSERT OR IGNORE INTO user_watchlist (user_id, media_key, media_type, tmdb_id, item_json, added_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [userId, key, type, tmdbId, JSON.stringify(item), addedAt]
    );
  });
  dbTrimUserWatchlist(db, userId);
  saveSQLiteDB(db);
}

export function dbDeleteUserWatchlistItem(db: any, userId: string, mediaIdOrTmdb: string, mediaType?: string) {
  const raw = String(mediaIdOrTmdb || '').trim();
  const clean = raw.replace(/^(movie_|tv_|jellyfin_)/, '');
  // A typed id (explicit query param, or a movie_/tv_ key prefix) only removes that media
  // type: a TMDB movie and series can share the same numeric id.
  const prefixType = raw.startsWith('movie_') ? 'movie' : raw.startsWith('tv_') ? 'tv' : '';
  const requestedType = String(mediaType || '').trim().toLowerCase();
  const type =
    requestedType === 'tv' || requestedType === 'movie'
      ? requestedType
      : prefixType;
  if (type) {
    db.run(
      `DELETE FROM user_watchlist WHERE user_id = ? AND (media_key = ? OR media_key = ? OR (tmdb_id = ? AND media_type = ?))`,
      [userId, raw, `${type}_${clean}`, clean, type]
    );
  } else {
    db.run(
      `DELETE FROM user_watchlist WHERE user_id = ? AND (media_key = ? OR media_key = ? OR media_key = ? OR tmdb_id = ?)`,
      [userId, raw, `movie_${clean}`, `tv_${clean}`, clean]
    );
  }
  saveSQLiteDB(db);
}

export function dbClearUserWatchlist(db: any, userId: string) {
  db.run(`DELETE FROM user_watchlist WHERE user_id = ?`, [userId]);
  saveSQLiteDB(db);
}

export const FOLLOWS_MAX_ITEMS = 500;
const VALID_FOLLOW_TYPES = new Set(['person', 'studio', 'network', 'collection', 'genre']);

export interface UserFollowRow {
  followType: 'person' | 'studio' | 'network' | 'collection' | 'genre';
  targetId: string;
  name: string;
  imageUrl?: string | null;
  meta?: Record<string, any> | null;
  addedAt: string;
}

export function dbGetUserFollows(db: any, userId: string, followType?: string): UserFollowRow[] {
  const cleanType = followType && VALID_FOLLOW_TYPES.has(followType) ? followType : undefined;
  const rows = cleanType
    ? queryAll(
        db,
        `SELECT follow_type, target_id, name, image_url, meta_json, added_at
         FROM user_follows
         WHERE user_id = ? AND follow_type = ?
         ORDER BY added_at DESC, rowid DESC
         LIMIT ?`,
        [userId, cleanType, FOLLOWS_MAX_ITEMS]
      )
    : queryAll(
        db,
        `SELECT follow_type, target_id, name, image_url, meta_json, added_at
         FROM user_follows
         WHERE user_id = ?
         ORDER BY added_at DESC, rowid DESC
         LIMIT ?`,
        [userId, FOLLOWS_MAX_ITEMS]
      );

  return rows.map((row: any) => ({
    followType: row.follow_type,
    targetId: String(row.target_id),
    name: String(row.name || ''),
    imageUrl: row.image_url ? sanitizeArrImageUrl(String(row.image_url)) : null,
    meta: row.meta_json ? safeJsonParse<Record<string, any> | null>(row.meta_json, null) : null,
    addedAt: String(row.added_at || ''),
  }));
}

export function dbUpsertUserFollow(
  db: any,
  userId: string,
  entry: {
    followType: 'person' | 'studio' | 'network' | 'collection' | 'genre';
    targetId: string | number;
    name: string;
    imageUrl?: string | null;
    meta?: Record<string, any> | null;
  }
) {
  const targetId = String(entry.targetId).trim();
  const name = String(entry.name || '').trim();
  const imageUrl = entry.imageUrl ? String(entry.imageUrl).trim() : null;
  const metaJson = entry.meta ? JSON.stringify(entry.meta) : null;
  const now = new Date().toISOString();

  db.run(
    `INSERT INTO user_follows (user_id, follow_type, target_id, name, image_url, meta_json, added_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, follow_type, target_id) DO UPDATE SET
       name = excluded.name,
       image_url = COALESCE(excluded.image_url, user_follows.image_url),
       meta_json = COALESCE(excluded.meta_json, user_follows.meta_json)`,
    [userId, entry.followType, targetId, name, imageUrl, metaJson, now]
  );

  db.run(
    `DELETE FROM user_follows
     WHERE user_id = ?
       AND (follow_type || ':' || target_id) NOT IN (
         SELECT (follow_type || ':' || target_id) FROM user_follows
         WHERE user_id = ?
         ORDER BY added_at DESC, rowid DESC
         LIMIT ?
       )`,
    [userId, userId, FOLLOWS_MAX_ITEMS]
  );
  saveSQLiteDB(db);
}

export function dbDeleteUserFollow(
  db: any,
  userId: string,
  followType: string,
  targetId: string
): boolean {
  if (!VALID_FOLLOW_TYPES.has(followType)) return false;
  const cleanTarget = String(targetId || '').trim();
  if (!cleanTarget) return false;
  db.run(
    `DELETE FROM user_follows WHERE user_id = ? AND follow_type = ? AND target_id = ?`,
    [userId, followType, cleanTarget]
  );
  saveSQLiteDB(db);
  return true;
}

