import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { Readable } from "node:stream";
import { AsyncLocalStorage } from "node:async_hooks";
import crypto from "node:crypto";
import { MediaItem, MediaRequest, AppSettings, ActivityLog, User, RequestedByObj } from "./src/types";
import {
  createJellyfinClient,
  createRadarrClient,
  createSonarrClient,
  cleanUrl,
  resolveArrImageUrl,
  sanitizeArrImageUrl,
  isSafeArrCoverPath,
  buildJellyfinHeaders,
  JellyfinClient
} from "./server/clients/index.js";
import {
  createQBittorrentClient,
  formatQBitSpeed,
  formatQBitEta,
  mapQBitState,
  QBitTorrent
} from "./server/qbittorrent";
import {
  getSQLiteDB,
  dbGetMovies,
  dbGetSeries,
  dbGetAvailableMoviesPage,
  dbGetAvailableSeriesPage,
  deduplicateMediaItems,
  dbGetLibraries,
  dbToggleLibrary,
  dbGetScanState,
  dbUpsertMovie,
  dbUpsertSeries,
  dbGetJobs,
  dbGetUserWatchlist,
  dbUpsertUserWatchlistItem,
  dbBulkImportUserWatchlist,
  dbDeleteUserWatchlistItem,
  dbClearUserWatchlist,
  flushSQLiteDB
} from "./server/db.js";
import {
  setJobSettingsGetter,
  setJobActionCallbacks,
  initJobsScheduler,
  executeJob,
  updateAndRescheduleJob,
  decorateJob
} from "./server/jobs.js";
import {
  syncJellyfinLibraries,
  runLibraryScan,
  startScanScheduler
} from "./server/scanner.js";
import {
  tmdbCacheStore,
  radarrCacheStore,
  sonarrCacheStore,
  jellyfinCacheStore,
  getAllCacheStats,
  clearCacheById
} from "./server/cache.js";
import compression from "compression";
import {
  sendApiError,
  requestIdMiddleware,
  apiVersionMiddleware,
  apiRateLimiter,
  authLoginRateLimiter,
  validateBody,
  paginateArray,
  maskSettingsSecrets,
  mergeSettingsSafely,
  loginSchema,
  createRequestSchema,
  updateRequestSchema,
  createUserSchema,
  updateUserSchema,
  settingsPatchSchema,
  updateJobSchema,
  qbitActionBodySchema,
  watchlistPostSchema,
  deleteAgentSchema,
  resetRequestSchema,
  releaseValidateSchema,
  releaseGrabSchema,
  testConnectionSchema,
  isSameServerOrigin,
  shouldReplaceJellyfinApiKey,
  classifyJellyfinAuthError,
  pruneExpiringMap,
  nextEntityId,
} from "./server/api";
import { matchesMovieIdentity, matchesSeriesIdentity } from "./server/media-match";

const app = express();
const PORT = Number(process.env.PORT || process.env.VITE_PORT || 3000);

// Optional reverse-proxy trust for accurate client IPs in express-rate-limit
if (process.env.TRUST_PROXY) {
  const tp = process.env.TRUST_PROXY.trim();
  if (tp === "true") app.set("trust proxy", true);
  else if (tp === "false") app.set("trust proxy", false);
  else if (/^\d+$/.test(tp)) app.set("trust proxy", Number(tp));
  else app.set("trust proxy", tp);
}

// Enable Gzip / Brotli response compression for ultra-fast response times
app.use(compression({ level: 6, threshold: 1024 }));
app.use(express.json({ limit: "1mb" }));
app.use(requestIdMiddleware);
app.use(apiVersionMiddleware);
app.use("/api", apiRateLimiter);

// Request-scoped language context (fr | en) for dynamic TMDB localization
const requestLangStorage = new AsyncLocalStorage<"fr" | "en">();
function getRequestLang(): "fr" | "en" {
  return requestLangStorage.getStore() || "fr";
}
function getTmdbLanguage(): string {
  return getRequestLang() === "en" ? "en-US" : "fr-FR";
}

// Smart Cache-Control headers + language context propagation for all /api routes
app.use("/api", (req, res, next) => {
  const cookieHeader = req.headers.cookie || "";
  const cookieMatch = cookieHeader.match(/(?:^|;\s*)jellyseerr_lang=(fr|en)(?:;|$)/i);
  const queryLang = typeof req.query.lang === "string" ? req.query.lang.toLowerCase() : "";
  const resolvedLang: "fr" | "en" =
    queryLang.startsWith("en") || (!queryLang && cookieMatch?.[1]?.toLowerCase() === "en")
      ? "en"
      : "fr";

  res.setHeader("Vary", "Cookie");
  if (req.method === "GET" && (
    req.path.startsWith("/media") || 
    req.path.startsWith("/collection") || 
    req.path.startsWith("/person")
  )) {
    res.setHeader("Cache-Control", "private, max-age=30, must-revalidate");
  } else {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }
  requestLangStorage.run(resolvedLang, () => next());
});

// Used by the Docker health check
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

// Path to workspace local database file
const DATA_DIR = path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

// Ensure data directory exists
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// --- Server-Side Signed HttpOnly Session Auth ---
const SESSION_COOKIE_NAME = "js_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SESSION_SECRET_FILE = path.join(DATA_DIR, ".session_secret");

function getSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) {
    return process.env.SESSION_SECRET;
  }
  try {
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const existing = fs.readFileSync(SESSION_SECRET_FILE, "utf-8").trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(SESSION_SECRET_FILE, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString("hex");
  }
}

const SESSION_SECRET = getSessionSecret();

interface SessionPayload {
  id: string;
  username: string;
  email: string;
  role: "admin" | "user";
  exp: number;
}

function signSessionToken(user: User): string {
  const payload: SessionPayload = {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role === "admin" ? "admin" : "user",
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token || !token.includes(".")) return null;
  const [encoded, sig] = token.split(".");
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8")) as SessionPayload;
    if (!payload.id || !payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      // A malformed percent-encoding (e.g. "%E0%A4%A") must never crash the request:
      // keep the raw value so token verification / handlers can treat it as invalid.
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function setSessionCookie(res: express.Response, user: User, req?: express.Request) {
  const token = signSessionToken(user);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const isHttps =
    Boolean(req?.secure) ||
    String(req?.headers["x-forwarded-proto"] || "").toLowerCase().includes("https");
  const secureAttr = process.env.NODE_ENV === "production" && isHttps ? "; Secure" : "";
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSec}${secureAttr}`
  );
}

function clearSessionCookie(res: express.Response) {
  res.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`
  );
}

function getRequestSession(req: express.Request): SessionPayload | null {
  const cookies = parseCookies(req.headers.cookie);
  return verifySessionToken(cookies[SESSION_COOKIE_NAME]);
}

// Resolve the signed session against the live user database so a demoted, renamed or
// deleted user never keeps stale privileges for the remaining lifetime of the token.
function resolveSessionUser(req: express.Request): SessionPayload | null {
  const session = getRequestSession(req);
  if (!session) return null;
  const db = getDB();
  // Match strictly by the immutable user id: falling back to the username would let a
  // token from a deleted account resolve to a newly created account with the same name.
  const user = (db.users || []).find((u: User) => u.id === session.id);
  if (!user) return null;
  const fresh: SessionPayload = {
    ...session,
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role === "admin" ? "admin" : "user",
  };
  (req as any).sessionDbUser = user;
  return fresh;
}

function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const hasToken = Boolean(getRequestSession(req));
  if (!hasToken) {
    return sendApiError(res, 401, "UNAUTHORIZED", "Authentification requise. Veuillez vous reconnecter.");
  }
  const session = resolveSessionUser(req);
  if (!session) {
    clearSessionCookie(res);
    return sendApiError(res, 401, "UNAUTHORIZED", "Session invalide. Veuillez vous reconnecter.");
  }
  (req as any).sessionUser = session;
  next();
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const hasToken = Boolean(getRequestSession(req));
  if (!hasToken) {
    return sendApiError(res, 401, "UNAUTHORIZED", "Authentification requise. Veuillez vous reconnecter.");
  }
  const session = resolveSessionUser(req);
  if (!session) {
    clearSessionCookie(res);
    return sendApiError(res, 401, "UNAUTHORIZED", "Session invalide. Veuillez vous reconnecter.");
  }
  if (session.role !== "admin") {
    return sendApiError(res, 403, "FORBIDDEN", "Action réservée aux administrateurs.");
  }
  (req as any).sessionUser = session;
  next();
}

// Initial/default configuration
const defaultSettings: AppSettings = {
  radarrUrl: process.env.RADARR_URL || "",
  radarrApiKey: process.env.RADARR_API_KEY || "",
  radarrEnabled: process.env.RADARR_ENABLED !== undefined ? process.env.RADARR_ENABLED === "true" : false,
  sonarrUrl: process.env.SONARR_URL || "",
  sonarrApiKey: process.env.SONARR_API_KEY || "",
  sonarrEnabled: process.env.SONARR_ENABLED !== undefined ? process.env.SONARR_ENABLED === "true" : false,
  jellyfinUrl: process.env.JELLYFIN_URL || "",
  jellyfinApiKey: process.env.JELLYFIN_API_KEY || "",
  jellyfinEnabled: process.env.JELLYFIN_ENABLED !== undefined ? process.env.JELLYFIN_ENABLED === "true" : false,
  autoApproveMovies: false,
  autoApproveTV: false,
  tmdbApiKey: process.env.TMDB_API_KEY || "a5064d3737359dd93eb556d29a4162df",
};

const defaultAdminUser: User = {
  id: "user_admin",
  username: "Hadrien (Admin)",
  email: "hley59@gmail.com",
  role: "admin",
  permissions: {
    canRequest: true,
    canApprove: true,
    canReject: true,
    canManageSettings: true
  }
};

// In-memory cache for db.json to avoid synchronous disk reads on every API request
let cachedJsonDB: any = null;

// Helper to load DB or return default seed
function getDB() {
  if (cachedJsonDB) {
    return cachedJsonDB;
  }

  try {
    if (fs.existsSync(DB_FILE)) {
      const data = fs.readFileSync(DB_FILE, "utf-8");
      if (data && data.trim().length > 0) {
        const parsed = JSON.parse(data);
        let modified = false;

        if (!parsed.users || !Array.isArray(parsed.users) || parsed.users.length === 0) {
          parsed.users = [defaultAdminUser];
          modified = true;
        }
        // Migrate legacy bloated customMedia into bounded RAM cache and drop it from db.json
        if (Array.isArray(parsed.customMedia) && parsed.customMedia.length > 0) {
          rememberSearchMedia(parsed.customMedia.slice(-MAX_SEARCH_MEDIA_CACHE));
          delete parsed.customMedia;
          modified = true;
        }
        
        // Override settings if environment variables are set in .env
        if (parsed.settings) {
          // Clear old mock URLs/keys if present
          if (parsed.settings.radarrUrl === "http://192.168.1.100:7878") { parsed.settings.radarrUrl = ""; modified = true; }
          if (parsed.settings.radarrApiKey === "radar_apikey_example_38dhsk298") { parsed.settings.radarrApiKey = ""; modified = true; }
          if (parsed.settings.sonarrUrl === "http://192.168.1.100:8989") { parsed.settings.sonarrUrl = ""; modified = true; }
          if (parsed.settings.sonarrApiKey === "sonar_apikey_example_82hsud72b") { parsed.settings.sonarrApiKey = ""; modified = true; }
          if (parsed.settings.jellyfinUrl === "http://192.168.1.105:8096") { parsed.settings.jellyfinUrl = ""; modified = true; }
          if (parsed.settings.jellyfinApiKey === "jellyfin_apikey_example_129hsjs") { parsed.settings.jellyfinApiKey = ""; modified = true; }

          // Use .env values only as fallback if settings are not yet configured
          if (!parsed.settings.radarrUrl && process.env.RADARR_URL) { parsed.settings.radarrUrl = process.env.RADARR_URL; modified = true; }
          if (!parsed.settings.radarrApiKey && process.env.RADARR_API_KEY) { parsed.settings.radarrApiKey = process.env.RADARR_API_KEY; modified = true; }
          if (parsed.settings.radarrEnabled === undefined && process.env.RADARR_ENABLED !== undefined) { parsed.settings.radarrEnabled = process.env.RADARR_ENABLED === "true"; modified = true; }
          if (!parsed.settings.sonarrUrl && process.env.SONARR_URL) { parsed.settings.sonarrUrl = process.env.SONARR_URL; modified = true; }
          if (!parsed.settings.sonarrApiKey && process.env.SONARR_API_KEY) { parsed.settings.sonarrApiKey = process.env.SONARR_API_KEY; modified = true; }
          if (parsed.settings.sonarrEnabled === undefined && process.env.SONARR_ENABLED !== undefined) { parsed.settings.sonarrEnabled = process.env.SONARR_ENABLED === "true"; modified = true; }
          if (!parsed.settings.jellyfinUrl && process.env.JELLYFIN_URL) { parsed.settings.jellyfinUrl = process.env.JELLYFIN_URL; modified = true; }
          if (!parsed.settings.jellyfinApiKey && process.env.JELLYFIN_API_KEY) { parsed.settings.jellyfinApiKey = process.env.JELLYFIN_API_KEY; modified = true; }
          if (parsed.settings.jellyfinEnabled === undefined && process.env.JELLYFIN_ENABLED !== undefined) { parsed.settings.jellyfinEnabled = process.env.JELLYFIN_ENABLED === "true"; modified = true; }
          // Update TMDB key if missing or using old keys
          if (!parsed.settings.tmdbApiKey || parsed.settings.tmdbApiKey === "cbd692d9509df95b3577ad377a06487e") {
            parsed.settings.tmdbApiKey = "a5064d3737359dd93eb556d29a4162df";
            modified = true;
          }
        }

        cachedJsonDB = parsed;
        if (modified) {
          saveDB(parsed);
        }
        return cachedJsonDB;
      }
    }
  } catch (err) {
    console.warn("Notice: Database file empty or invalid, initializing defaults.");
  }
  
  // Initialize default database
  const initialData = {
    requests: [] as MediaRequest[],
    settings: defaultSettings,
    logs: [
      {
        id: "log_1",
        timestamp: new Date().toISOString(),
        service: "System" as const,
        level: "info" as const,
        message: "Système de gestion Jellyseerr initialisé."
      }
    ] as ActivityLog[],
    users: [defaultAdminUser]
  };
  cachedJsonDB = initialData;
  saveDB(initialData);
  return cachedJsonDB;
}

// Bounded in-memory search media fallback cache (replaces bloated db.customMedia on disk)
const MAX_SEARCH_MEDIA_CACHE = 300;
const searchMediaCache = new Map<string, MediaItem>();

function rememberSearchMedia(items: MediaItem[]) {
  for (const item of items) {
    if (!item || !item.id) continue;
    if (searchMediaCache.has(item.id)) searchMediaCache.delete(item.id);
    searchMediaCache.set(item.id, item);
  }
  while (searchMediaCache.size > MAX_SEARCH_MEDIA_CACHE) {
    const oldestKey = searchMediaCache.keys().next().value;
    if (oldestKey === undefined) break;
    searchMediaCache.delete(oldestKey);
  }
}

function getSearchMediaCacheList(): MediaItem[] {
  return Array.from(searchMediaCache.values());
}

// Short-lived bounded discover response cache (60s TTL, max 100 entries, LRU, keyed by lang:page)
const DISCOVER_CACHE_TTL_MS = 60_000;
const MAX_DISCOVER_CACHE_ENTRIES = 100;
const MAX_DISCOVER_PAGE = 50;
const discoverResponseCache = new Map<string, { ts: number; payload: any }>();

function getDiscoverCacheEntry(key: string): any | null {
  const cached = discoverResponseCache.get(key);
  if (!cached) return null;
  if (Date.now() - cached.ts >= DISCOVER_CACHE_TTL_MS) {
    discoverResponseCache.delete(key);
    return null;
  }
  // Promote to most-recently-used
  discoverResponseCache.delete(key);
  discoverResponseCache.set(key, cached);
  return cached.payload;
}

function setDiscoverCacheEntry(key: string, payload: any) {
  const now = Date.now();
  // Prune expired entries first
  for (const [k, v] of discoverResponseCache) {
    if (now - v.ts >= DISCOVER_CACHE_TTL_MS) {
      discoverResponseCache.delete(k);
    }
  }
  if (discoverResponseCache.has(key)) {
    discoverResponseCache.delete(key);
  }
  while (discoverResponseCache.size >= MAX_DISCOVER_CACHE_ENTRIES) {
    const oldestKey = discoverResponseCache.keys().next().value;
    if (oldestKey === undefined) break;
    discoverResponseCache.delete(oldestKey);
  }
  discoverResponseCache.set(key, { ts: now, payload });
}

function invalidateDiscoverCache() {
  discoverResponseCache.clear();
  jellyfinCacheStore.delete("cross_ref_integrations_data");
}

// Helper to save DB safely with debounced async atomic temp-file rename (non-blocking event loop)
let jsonSaveTimer: ReturnType<typeof setTimeout> | null = null;
let jsonWriteInFlight = false;
let jsonWriteDirty = false;

function serializeDBForDisk(data: any): string {
  // Never persist unbounded search cache (customMedia) into db.json
  const { customMedia: _drop, ...persistable } = data || {};
  return JSON.stringify(persistable);
}

let jsonTmpFileCounter = 0;

function nextJsonTmpFile(): string {
  return `${DB_FILE}.${process.pid}.${++jsonTmpFileCounter}.tmp`;
}

function flushDBSync() {
  const hadTimer = Boolean(jsonSaveTimer);
  if (jsonSaveTimer) {
    clearTimeout(jsonSaveTimer);
    jsonSaveTimer = null;
  }
  if (!cachedJsonDB || (!jsonWriteDirty && !hadTimer)) return;
  try {
    const tmpFile = nextJsonTmpFile();
    fs.writeFileSync(tmpFile, serializeDBForDisk(cachedJsonDB), "utf-8");
    fs.renameSync(tmpFile, DB_FILE);
    jsonWriteDirty = false;
  } catch (err) {
    console.error("Error flushing database file:", err);
  }
}

async function flushDBAsync() {
  if (!cachedJsonDB) return;
  if (jsonWriteInFlight) {
    jsonWriteDirty = true;
    return;
  }
  jsonWriteInFlight = true;
  jsonWriteDirty = false;
  const payload = serializeDBForDisk(cachedJsonDB);
  const tmpFile = nextJsonTmpFile();
  try {
    await fs.promises.writeFile(tmpFile, payload, "utf-8");
    await fs.promises.rename(tmpFile, DB_FILE);
  } catch (err) {
    console.error("Error writing to database file", err);
  } finally {
    jsonWriteInFlight = false;
    if (jsonWriteDirty) {
      jsonWriteDirty = false;
      void flushDBAsync();
    }
  }
}

function saveDB(data: any) {
  cachedJsonDB = data;
  jsonWriteDirty = true;
  if (jsonSaveTimer) return;
  jsonSaveTimer = setTimeout(() => {
    jsonSaveTimer = null;
    void flushDBAsync();
  }, 250);
}

// Centralized graceful shutdown: flush BOTH SQLite and db.json before exiting
function handleGracefulShutdown(signal: string) {
  try {
    flushSQLiteDB();
  } catch (err) {
    console.error(`Error flushing SQLite on ${signal}:`, err);
  }
  flushDBSync();
  process.exit(0);
}

process.once("SIGINT", () => handleGracefulShutdown("SIGINT"));
process.once("SIGTERM", () => handleGracefulShutdown("SIGTERM"));
process.once("beforeExit", () => {
  flushDBSync();
});

// Initialize database right away
getDB();

// Initialize SQLite database and scan scheduler
getSQLiteDB().then(async (sqliteDB) => {
  console.log("SQLite Database initialized at /data/jellyseerr.sqlite");
  const settings = getDB().settings;
  await syncJellyfinLibraries(settings);
  startScanScheduler(() => getDB().settings);
}).catch(err => console.error("SQLite init error:", err));

// --- Periodic Housekeeping Engine ---
setInterval(() => {
  const db = getDB();
  let modified = false;

  // Prune logs if they get excessively large (> 150 entries)
  if (db.logs && db.logs.length > 150) {
    db.logs = db.logs.slice(0, 150);
    modified = true;
  }

  if (modified) {
    saveDB(db);
  }
}, 30000);


// Helper function to fetch real movies/TV series from Jellyfin
async function fetchJellyfinItems(settings: AppSettings, type?: "movie" | "tv"): Promise<MediaItem[]> {
  const client = createJellyfinClient(settings);
  if (!client) return [];

  try {
    const res = await client.getItems({ type, limit: 50 });
    if (!res.ok || !res.data?.Items) return [];

    const items = await Promise.all(res.data.Items.map(async (item: any) => {
      const isSeries = item.Type === "Series";
      const mediaType = isSeries ? "tv" as const : "movie" as const;
      let posterUrl = `/api/jellyfin/image/${item.Id}?type=Primary`;
      let backdropUrl = `/api/jellyfin/image/${item.Id}?type=Backdrop`;
      let itemId = `jellyfin_${item.Id}`;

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

      // Check TMDB ProviderIds from Jellyfin item metadata
      let tmdbIdNum: number | null = null;
      if (item.ProviderIds) {
        const pTmdb = item.ProviderIds.Tmdb || item.ProviderIds.tmdb || item.ProviderIds.TMDB;
        if (pTmdb && !isNaN(parseInt(pTmdb))) {
          tmdbIdNum = parseInt(pTmdb);
        }
      }

      if (tmdbIdNum) {
        try {
          const tmdbData = await fetchFromTMDB(`/${mediaType}/${tmdbIdNum}`, "&language=fr-FR", settings);
          if (tmdbData && tmdbData.poster_path) {
            posterUrl = `https://image.tmdb.org/t/p/w500${tmdbData.poster_path}`;
            if (tmdbData.backdrop_path) {
              backdropUrl = `https://image.tmdb.org/t/p/w1280${tmdbData.backdrop_path}`;
            }
            itemId = `${mediaType}_${tmdbIdNum}`;
          }
        } catch (e) {
          // fallback to Jellyfin local poster
        }
      } else if (item.Name) {
        try {
          const searchRes = await fetchFromTMDB(`/search/${mediaType}`, `&query=${encodeURIComponent(item.Name)}&language=fr-FR`, settings);
          if (searchRes && Array.isArray(searchRes.results) && searchRes.results.length > 0) {
            const matched = searchRes.results.find((r: any) => {
              const rTitle = (mediaType === "movie" ? r.title : r.name) || "";
              return rTitle.toLowerCase() === item.Name.toLowerCase();
            }) || searchRes.results[0];
            if (matched && matched.poster_path) {
              posterUrl = `https://image.tmdb.org/t/p/w500${matched.poster_path}`;
              if (matched.backdrop_path) {
                backdropUrl = `https://image.tmdb.org/t/p/w1280${matched.backdrop_path}`;
              }
              itemId = `${mediaType}_${matched.id}`;
            }
          }
        } catch (e) {
          // fallback to Jellyfin local poster
        }
      }

      return {
        id: itemId,
        title: item.Name || "Titre inconnu",
        type: mediaType,
        overview: item.Overview || "Aucun synopsis disponible.",
        releaseDate: releaseDate,
        rating: item.CommunityRating || 7.0,
        genres: item.Genres || (isSeries ? ["Série"] : ["Film"]),
        posterUrl,
        backdropUrl,
        cast: cast.length > 0 ? cast : ["Acteur Inconnu"],
        creator: isSeries ? "Série Jellyfin" : "Film Jellyfin",
        status: "available" as const,
        progress: 100
      };
    }));

    return items;
  } catch (err) {
    console.error("Error fetching items from Jellyfin:", err);
    return [];
  }
}

// --- API REST Endpoints ---

// --- TMDB Helper Functions ---

const TMDB_GENRES_MAP_FR: Record<number, string> = {
  28: "Action",
  12: "Aventure",
  16: "Animation",
  35: "Comédie",
  80: "Crime",
  99: "Documentaire",
  18: "Drame",
  10751: "Famille",
  14: "Fantastique",
  36: "Histoire",
  27: "Horreur",
  10402: "Musique",
  9648: "Mystère",
  10749: "Romance",
  878: "Science-Fiction",
  10770: "Téléfilm",
  53: "Thriller",
  10752: "Guerre",
  37: "Western",
  10759: "Action & Aventure",
  10762: "Kids",
  10763: "News",
  10764: "Reality",
  10765: "Sci-Fi & Fantasy",
  10766: "Soap",
  10767: "Talk",
  10768: "War & Politics"
};

const TMDB_GENRES_MAP_EN: Record<number, string> = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  35: "Comedy",
  80: "Crime",
  99: "Documentary",
  18: "Drama",
  10751: "Family",
  14: "Fantasy",
  36: "History",
  27: "Horror",
  10402: "Music",
  9648: "Mystery",
  10749: "Romance",
  878: "Sci-Fi",
  10770: "TV Movie",
  53: "Thriller",
  10752: "War",
  37: "Western",
  10759: "Action & Adventure",
  10762: "Kids",
  10763: "News",
  10764: "Reality",
  10765: "Sci-Fi & Fantasy",
  10766: "Soap",
  10767: "Talk",
  10768: "War & Politics"
};

const TMDB_GENRES_MAP: Record<number, string> = new Proxy(TMDB_GENRES_MAP_FR, {
  get(_target, prop) {
    const map = getRequestLang() === "en" ? TMDB_GENRES_MAP_EN : TMDB_GENRES_MAP_FR;
    return (map as any)[prop];
  }
});

const FALLBACK_TMDB_KEYS = [
  "a5064d3737359dd93eb556d29a4162df",
  "bc50218d91157b1ba4f142ef7baaa6a0",
  "e9e9d8da18ae29fc430845952232787c"
];

// TMDB In-Memory Cache for performance & rate limiting (namespaced by active language)
function getCachedTMDB(key: string): any | null {
  return tmdbCacheStore.get(`${getRequestLang()}:${key}`);
}

function setCachedTMDB(key: string, data: any, ttlMs: number = 3600000) {
  tmdbCacheStore.set(`${getRequestLang()}:${key}`, data, ttlMs);
}

function getTMDBApiKey(settings: AppSettings): string {
  if (settings && settings.tmdbApiKey && settings.tmdbApiKey.trim()) {
    return settings.tmdbApiKey.trim();
  }
  if (process.env.TMDB_API_KEY && process.env.TMDB_API_KEY.trim()) {
    return process.env.TMDB_API_KEY.trim();
  }
  return FALLBACK_TMDB_KEYS[0];
}

async function fetchFromTMDB(endpoint: string, queryParams: string = "", settings?: AppSettings): Promise<any> {
  const tmdbLang = getTmdbLanguage();
  // Rewrite default French language param to active request language (preserve explicit en-US fallbacks)
  const localizedParams = queryParams.includes("language=fr-FR")
    ? queryParams.replace(/language=fr-FR/gi, `language=${tmdbLang}`)
    : queryParams;
  const cacheKey = `${endpoint}?${localizedParams}`;
  const cachedData = getCachedTMDB(cacheKey);
  if (cachedData) {
    return cachedData;
  }

  const keysToTry: string[] = [];
  if (settings && settings.tmdbApiKey && settings.tmdbApiKey.trim()) {
    keysToTry.push(settings.tmdbApiKey.trim());
  }
  if (process.env.TMDB_API_KEY && process.env.TMDB_API_KEY.trim()) {
    keysToTry.push(process.env.TMDB_API_KEY.trim());
  }
  keysToTry.push(...FALLBACK_TMDB_KEYS);

  const uniqueKeys = Array.from(new Set(keysToTry));
  let lastError: any = null;

  for (const apiKey of uniqueKeys) {
    const separator = endpoint.includes("?") ? "&" : "?";
    const url = `https://api.themoviedb.org/3${endpoint}${separator}api_key=${apiKey}${localizedParams}`;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (response.ok) {
        const result = await response.json();
        const ttl = endpoint.startsWith("/search") ? 5 * 60 * 1000 : 15 * 60 * 1000;
        setCachedTMDB(cacheKey, result, ttl);
        return result;
      }
      if (response.status === 404) {
        throw new Error(`TMDB HTTP error! status: 404`);
      }
      if (response.status === 401) {
        const maskedKey = apiKey ? `***${apiKey.slice(-4)}` : "***";
        console.warn(`TMDB API Key ${maskedKey} returned 401 on endpoint ${endpoint}. Trying next key...`);
        lastError = new Error(`HTTP 401 Unauthorized for TMDB key (${maskedKey})`);
        continue;
      }
      throw new Error(`TMDB HTTP error! status: ${response.status}`);
    } catch (err: any) {
      if (err.message && err.message.includes("status: 404")) {
        throw err;
      }
      const maskedKey = apiKey ? `***${apiKey.slice(-4)}` : "***";
      console.warn(`Error with TMDB API key ${maskedKey} on endpoint ${endpoint}:`, err?.message || err);
      lastError = err;
    }
  }
  throw lastError || new Error("Failed to fetch from TMDB using all available keys.");
}

async function fetchTMDBTrending(settings: AppSettings, page: number = 1): Promise<MediaItem[]> {
  try {
    const data = await fetchFromTMDB("/trending/all/week", `&language=fr-FR&page=${page}`, settings);
    if (data && Array.isArray(data.results)) {
      return data.results.filter((item: any) => item.media_type === "movie" || item.media_type === "tv").map((item: any) => {
        const isMovie = item.media_type === "movie";
        const id = isMovie ? `movie_${item.id}` : `tv_${item.id}`;
        const title = isMovie ? item.title : item.name;
        const releaseDate = isMovie ? (item.release_date || "2024-01-01") : (item.first_air_date || "2024-01-01");
        const posterUrl = item.poster_path 
          ? `https://image.tmdb.org/t/p/w500${item.poster_path}` 
          : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600";
        const backdropUrl = item.backdrop_path 
          ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` 
          : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200";
        const genres = (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean);
        
        return {
          id,
          title: title || "Titre inconnu",
          type: isMovie ? "movie" as const : "tv" as const,
          overview: item.overview || "Aucun synopsis disponible.",
          releaseDate: releaseDate,
          rating: item.vote_average || 0,
          genres: genres.length > 0 ? genres : [isMovie ? "Film" : "Série"],
          posterUrl,
          backdropUrl,
          cast: ["TMDB Catalogue"],
          creator: isMovie ? "Réalisateur TMDB" : "Créateur TMDB",
          status: "none" as const
        };
      });
    }
  } catch (err: any) {
    console.warn("Error fetching TMDB Trending:", err.message || err);
  }
  return [];
}

async function fetchTMDBPopularMovies(settings: AppSettings, page: number = 1): Promise<MediaItem[]> {
  const allMovies: MediaItem[] = [];
  try {
    const data = await fetchFromTMDB("/movie/popular", `&language=fr-FR&page=${page}`, settings);
    if (data && Array.isArray(data.results)) {
      const items = data.results.map((item: any) => {
        const posterUrl = item.poster_path 
          ? `https://image.tmdb.org/t/p/w500${item.poster_path}` 
          : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600";
        const backdropUrl = item.backdrop_path 
          ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` 
          : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200";
        const genres = (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean);
        
        return {
          id: `movie_${item.id}`,
          title: item.title || "Titre inconnu",
          type: "movie" as const,
          overview: item.overview || "Aucun synopsis disponible.",
          releaseDate: item.release_date || "2024-01-01",
          rating: item.vote_average || 0,
          genres: genres.length > 0 ? genres : ["Film"],
          posterUrl,
          backdropUrl,
          cast: ["Tendance TMDB"],
          creator: "Cinéma TMDB",
          status: "none" as const
        };
      });
      allMovies.push(...items);
    }
    if (allMovies.length > 0) return allMovies;
  } catch (err: any) {
    console.warn("Error fetching TMDB Popular Movies:", err.message || err);
  }
  return [];
}

async function fetchTMDBPopularSeries(settings: AppSettings, page: number = 1): Promise<MediaItem[]> {
  const allSeries: MediaItem[] = [];
  try {
    // Use /discover/tv excluding Talk (10767), News (10763) & Reality (10764) so popular series only show scripted TV series
    const data = await fetchFromTMDB(
      "/discover/tv",
      `&language=fr-FR&sort_by=popularity.desc&without_genres=10767,10763,10764&page=${page}`,
      settings
    );
    if (data && Array.isArray(data.results)) {
      const items = data.results.map((item: any) => {
        const posterUrl = item.poster_path 
          ? `https://image.tmdb.org/t/p/w500${item.poster_path}` 
          : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600";
        const backdropUrl = item.backdrop_path 
          ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` 
          : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200";
        const genres = (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean);
        
        return {
          id: `tv_${item.id}`,
          title: item.name || "Titre inconnu",
          type: "tv" as const,
          overview: item.overview || "Aucun synopsis disponible.",
          releaseDate: item.first_air_date || "2024-01-01",
          rating: item.vote_average || 0,
          genres: genres.length > 0 ? genres : ["Série"],
          posterUrl,
          backdropUrl,
          cast: ["Tendance TMDB"],
          creator: "Série TMDB",
          status: "none" as const
        };
      });
      allSeries.push(...items);
    }
    if (allSeries.length > 0) return allSeries;
  } catch (err: any) {
    console.warn("Error fetching TMDB Popular Series:", err.message || err);
  }
  return [];
}

async function fetchTMDBUpcomingMovies(settings: AppSettings, page: number = 1): Promise<MediaItem[]> {
  try {
    const today = new Date().toISOString().split('T')[0];
    const data = await fetchFromTMDB(
      "/discover/movie",
      `&language=fr-FR&page=${page}&primary_release_date.gte=${today}&sort_by=popularity.desc`,
      settings
    );
    if (data && Array.isArray(data.results) && data.results.length > 0) {
      return data.results.map((item: any) => ({
        id: `movie_${item.id}`,
        title: item.title || "Titre inconnu",
        type: "movie" as const,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.release_date || "À venir",
        rating: item.vote_average || 0,
        genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
        posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
        cast: ["Cinéma TMDB"],
        creator: "À venir",
        status: "none" as const
      }));
    }
    const fallbackData = await fetchFromTMDB("/movie/upcoming", `&language=fr-FR&page=${page}`, settings);
    if (fallbackData && Array.isArray(fallbackData.results)) {
      return fallbackData.results.map((item: any) => ({
        id: `movie_${item.id}`,
        title: item.title || "Titre inconnu",
        type: "movie" as const,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.release_date || "À venir",
        rating: item.vote_average || 0,
        genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
        posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
        cast: ["Cinéma TMDB"],
        creator: "À venir",
        status: "none" as const
      }));
    }
  } catch (err: any) {
    console.warn("Error fetching TMDB Upcoming Movies:", err.message || err);
  }
  return [];
}

async function fetchTMDBUpcomingSeries(settings: AppSettings, page: number = 1): Promise<MediaItem[]> {
  try {
    const today = new Date().toISOString().split('T')[0];
    const data = await fetchFromTMDB(
      "/discover/tv",
      `&language=fr-FR&page=${page}&first_air_date.gte=${today}&sort_by=popularity.desc`,
      settings
    );
    if (data && Array.isArray(data.results) && data.results.length > 0) {
      return data.results.map((item: any) => ({
        id: `tv_${item.id}`,
        title: item.name || "Titre inconnu",
        type: "tv" as const,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.first_air_date || "En cours",
        rating: item.vote_average || 0,
        genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
        posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
        cast: ["TMDB Télévision"],
        creator: "Diffuseur",
        status: "none" as const
      }));
    }
    const fallbackData = await fetchFromTMDB("/tv/on_the_air", `&language=fr-FR&page=${page}`, settings);
    if (fallbackData && Array.isArray(fallbackData.results)) {
      return fallbackData.results.map((item: any) => ({
        id: `tv_${item.id}`,
        title: item.name || "Titre inconnu",
        type: "tv" as const,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.first_air_date || "En cours",
        rating: item.vote_average || 0,
        genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
        posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
        cast: ["TMDB Télévision"],
        creator: "Diffuseur",
        status: "none" as const
      }));
    }
  } catch (err: any) {
    console.warn("Error fetching TMDB Upcoming Series:", err.message || err);
  }
  return [];
}

async function fetchTMDBDiscoverGenre(settings: AppSettings, type: "movie" | "tv", genreId: number, page: number = 1): Promise<MediaItem[]> {
  try {
    const data = await fetchFromTMDB(`/discover/${type}`, `&with_genres=${genreId}&language=fr-FR&page=${page}&sort_by=popularity.desc`, settings);
    if (data && Array.isArray(data.results)) {
      return data.results.map((item: any) => {
        const isMovie = type === "movie";
        return {
          id: `${type}_${item.id}`,
          title: isMovie ? item.title : item.name,
          type: type as any,
          overview: item.overview || "Aucun synopsis disponible.",
          releaseDate: isMovie ? item.release_date : item.first_air_date,
          rating: item.vote_average || 0,
          genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
          posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
          backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
          cast: [],
          creator: "",
          status: "none" as const
        };
      });
    }
  } catch (err: any) {
    console.warn(`Error fetching TMDB Discover Genre (${type}, ${genreId}):`, err.message || err);
  }
  return [];
}

async function fetchTMDBDiscoverStudio(settings: AppSettings, studioId: number, page: number = 1): Promise<MediaItem[]> {
  try {
    const data = await fetchFromTMDB(`/discover/movie`, `&with_companies=${studioId}&language=fr-FR&page=${page}&sort_by=popularity.desc`, settings);
    if (data && Array.isArray(data.results)) {
      return data.results.map((item: any) => ({
        id: `movie_${item.id}`,
        title: item.title,
        type: "movie" as const,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.release_date,
        rating: item.vote_average || 0,
        genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
        posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
        cast: [],
        creator: "",
        status: "none" as const
      }));
    }
  } catch (err: any) {
    console.warn(`Error fetching TMDB Studio (${studioId}):`, err.message || err);
  }
  return [];
}

async function fetchTMDBDiscoverNetwork(settings: AppSettings, networkId: number, page: number = 1): Promise<MediaItem[]> {
  try {
    const data = await fetchFromTMDB(`/discover/tv`, `&with_networks=${networkId}&language=fr-FR&page=${page}&sort_by=popularity.desc`, settings);
    if (data && Array.isArray(data.results)) {
      return data.results.map((item: any) => ({
        id: `tv_${item.id}`,
        title: item.name,
        type: "tv" as const,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.first_air_date,
        rating: item.vote_average || 0,
        genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
        posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
        cast: [],
        creator: "",
        status: "none" as const
      }));
    }
  } catch (err: any) {
    console.warn(`Error fetching TMDB Network (${networkId}):`, err.message || err);
  }
  return [];
}

async function fetchTMDBDiscoverKeyword(settings: AppSettings, keywordId: number, type: "movie" | "tv" = "movie", page: number = 1): Promise<MediaItem[]> {
  try {
    const data = await fetchFromTMDB(`/discover/${type}`, `&with_keywords=${keywordId}&language=fr-FR&page=${page}&sort_by=popularity.desc`, settings);
    if (data && Array.isArray(data.results)) {
      return data.results.map((item: any) => {
        const isMovie = type === "movie";
        return {
          id: `${type}_${item.id}`,
          tmdbId: String(item.id),
          title: isMovie ? (item.title || item.original_title) : (item.name || item.original_name),
          type: type,
          overview: item.overview || "Aucun synopsis disponible.",
          releaseDate: isMovie ? (item.release_date || "2024-01-01") : (item.first_air_date || "2024-01-01"),
          rating: item.vote_average || 0,
          genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
          posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
          backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
          cast: [],
          creator: "",
          status: "none" as const
        };
      });
    }
  } catch (err: any) {
    console.warn(`Error fetching TMDB Keyword (${keywordId}):`, err.message || err);
  }
  return [];
}

async function searchTMDB(query: string, settings: AppSettings): Promise<MediaItem[]> {
  try {
    const data = await fetchFromTMDB("/search/multi", `&query=${encodeURIComponent(query)}&language=fr-FR&include_adult=false`, settings);
    if (data && Array.isArray(data.results)) {
      return data.results.filter((item: any) => item.media_type === "movie" || item.media_type === "tv").map((item: any) => {
        const isMovie = item.media_type === "movie";
        const id = isMovie ? `movie_${item.id}` : `tv_${item.id}`;
        const title = isMovie ? item.title : item.name;
        const releaseDate = isMovie ? (item.release_date || "2024-01-01") : (item.first_air_date || "2024-01-01");
        const posterUrl = item.poster_path 
          ? `https://image.tmdb.org/t/p/w500${item.poster_path}` 
          : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600";
        const backdropUrl = item.backdrop_path 
          ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` 
          : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200";
        const genres = (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean);
        
        return {
          id,
          title: title || "Titre inconnu",
          type: isMovie ? "movie" as const : "tv" as const,
          overview: item.overview || "Aucun synopsis disponible.",
          releaseDate: releaseDate,
          rating: item.vote_average || 0,
          genres: genres.length > 0 ? genres : [isMovie ? "Film" : "Série"],
          posterUrl,
          backdropUrl,
          cast: ["Chargement..."],
          creator: isMovie ? "Réalisateur inconnu" : "Créateur inconnu",
          status: "none" as const
        };
      });
    }
  } catch (err: any) {
    console.warn("Error searching TMDB:", err.message || err);
  }
  return [];
}

const CROSS_REF_READ_TIMEOUT_MS = 5000;

function withReadTimeout<T>(promise: Promise<T>, label: string, timeoutMs = CROSS_REF_READ_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function fetchRadarrMovies(settings: AppSettings, throwOnError = false): Promise<any[]> {
  const cacheKey = "radarr_movies_list";
  const cached = radarrCacheStore.get(cacheKey);
  if (cached) return cached;

  const client = createRadarrClient(settings);
  if (!client) return [];
  try {
    const res = await client.getMovies();
    if (res.ok) {
      const data = Array.isArray(res.data) ? res.data : [];
      if (data.length > 0) radarrCacheStore.set(cacheKey, data, 60000);
      return data;
    }
    if (throwOnError) throw new Error(`Radarr movies HTTP ${res.status}`);
  } catch (err) {
    if (throwOnError) throw err;
    console.warn("Error fetching Radarr movies list:", err);
  }
  return [];
}

async function fetchSonarrSeries(settings: AppSettings, throwOnError = false): Promise<any[]> {
  const cacheKey = "sonarr_series_list";
  const cached = sonarrCacheStore.get(cacheKey);
  if (cached) return cached;

  const client = createSonarrClient(settings);
  if (!client) return [];
  try {
    const res = await client.getSeries();
    if (res.ok) {
      const data = Array.isArray(res.data) ? res.data : [];
      if (data.length > 0) sonarrCacheStore.set(cacheKey, data, 60000);
      return data;
    }
    if (throwOnError) throw new Error(`Sonarr series HTTP ${res.status}`);
  } catch (err) {
    if (throwOnError) throw err;
    console.warn("Error fetching Sonarr series list:", err);
  }
  return [];
}

async function fetchRadarrQueue(settings: AppSettings, throwOnError = false): Promise<any[]> {
  const cacheKey = "radarr_queue_list";
  const cached = radarrCacheStore.get(cacheKey);
  if (cached) return cached;

  const client = createRadarrClient(settings);
  if (!client) return [];
  try {
    const res = await client.getQueue();
    if (res.ok) {
      const data = Array.isArray(res.data) ? res.data : (res.data?.records || []);
      radarrCacheStore.set(cacheKey, data, 3000);
      return data;
    }
    if (throwOnError) throw new Error(`Radarr queue HTTP ${res.status}`);
  } catch (err) {
    if (throwOnError) throw err;
    console.warn("Error fetching Radarr queue:", err);
  }
  return [];
}

async function fetchSonarrQueue(settings: AppSettings, throwOnError = false): Promise<any[]> {
  const cacheKey = "sonarr_queue_list";
  const cached = sonarrCacheStore.get(cacheKey);
  if (cached) return cached;

  const client = createSonarrClient(settings);
  if (!client) return [];
  try {
    const res = await client.getQueue();
    if (res.ok) {
      const data = Array.isArray(res.data) ? res.data : (res.data?.records || []);
      sonarrCacheStore.set(cacheKey, data, 3000);
      return data;
    }
    if (throwOnError) throw new Error(`Sonarr queue HTTP ${res.status}`);
  } catch (err) {
    if (throwOnError) throw err;
    console.warn("Error fetching Sonarr queue:", err);
  }
  return [];
}

export function invalidateIntegrationsCache() {
  jellyfinCacheStore.clear();
  radarrCacheStore.clear();
  sonarrCacheStore.clear();
}

function isQueueItemErrored(q: any): boolean {
  if (!q) return false;
  const rawStatus = String(q.status || "").toLowerCase();
  const trackedStatus = String(q.trackedDownloadStatus || "ok").toLowerCase();
  const trackedState = String(q.trackedDownloadState || "").toLowerCase();
  return (
    trackedStatus === "error" ||
    trackedStatus === "warning" ||
    rawStatus === "failed" ||
    rawStatus === "warning" ||
    trackedState === "failed" ||
    trackedState === "failedpending" ||
    Boolean(q.errorMessage && String(q.errorMessage).trim())
  );
}

async function crossReferenceWithJellyfinAndRequests(items: MediaItem[], settings: AppSettings, db: any): Promise<MediaItem[]> {
  let jItems: MediaItem[] = [];
  let sqliteMovies: MediaItem[] = [];
  let sqliteSeries: MediaItem[] = [];
  let radarrMovies: any[] = [];
  let sonarrSeries: any[] = [];
  let radarrQueue: any[] = [];
  let sonarrQueue: any[] = [];

  let radarrFailed = false;
  let sonarrFailed = false;

  const cacheKey = "cross_ref_integrations_data";
  const cachedData = jellyfinCacheStore.get(cacheKey);

  if (cachedData) {
    jItems = cachedData.jItems;
    sqliteMovies = cachedData.sqliteMovies || [];
    sqliteSeries = cachedData.sqliteSeries || [];
    radarrMovies = cachedData.radarrMovies;
    sonarrSeries = cachedData.sonarrSeries;
    radarrQueue = cachedData.radarrQueue;
    sonarrQueue = cachedData.sonarrQueue;
  } else {
    try {
      const sqliteDB = await getSQLiteDB();
      sqliteMovies = dbGetMovies(sqliteDB, 5000, 0);
      sqliteSeries = dbGetSeries(sqliteDB, 5000, 0);

      const results = await Promise.allSettled([
        withReadTimeout(fetchRadarrMovies(settings, true), "Radarr movies"),
        withReadTimeout(fetchSonarrSeries(settings, true), "Sonarr series"),
        withReadTimeout(fetchRadarrQueue(settings, true), "Radarr queue"),
        withReadTimeout(fetchSonarrQueue(settings, true), "Sonarr queue")
      ]);
      if (results[0].status === "fulfilled") radarrMovies = results[0].value;
      if (results[1].status === "fulfilled") sonarrSeries = results[1].value;
      if (results[2].status === "fulfilled") radarrQueue = results[2].value;
      if (results[3].status === "fulfilled") sonarrQueue = results[3].value;

      radarrFailed = results[0].status === "rejected" || results[2].status === "rejected";
      sonarrFailed = results[1].status === "rejected" || results[3].status === "rejected";

      // Never cache incomplete results when an upstream timed out or failed
      if (!radarrFailed && !sonarrFailed) {
        jellyfinCacheStore.set(
          cacheKey,
          { jItems, sqliteMovies, sqliteSeries, radarrMovies, sonarrSeries, radarrQueue, sonarrQueue },
          30000
        );
      }
    } catch (err) {
      radarrFailed = true;
      sonarrFailed = true;
      console.error("Error fetching integration items during cross-referencing:", err);
    }
  }

  const allLocalItems = [...jItems, ...sqliteMovies, ...sqliteSeries];

  return items.map(item => {
    const cleanNumericId = String(item.tmdbId || item.id || "").replace(/^(movie_|tv_|jellyfin_|radarr_|sonarr_)/, "");
    const itemTitleLower = String(item.title || "").trim().toLowerCase();
    const itemIdentity = {
      tmdbId: cleanNumericId,
      title: item.title,
      originalTitle: (item as any).originalTitle,
      releaseDate: item.releaseDate,
      year: (item as any).year,
    };
    const matchesItemIdentity = (candidate: any) =>
      item.type === "movie"
        ? matchesMovieIdentity(itemIdentity, {
            tmdbId: candidate?.tmdbId,
            title: candidate?.title,
            releaseDate: candidate?.releaseDate,
            year: candidate?.year,
          })
        : matchesSeriesIdentity(itemIdentity, {
            tmdbId: candidate?.tmdbId,
            tvdbId: candidate?.tvdbId,
            title: candidate?.title,
            releaseDate: candidate?.releaseDate,
            year: candidate?.year,
            alternateTitles: candidate?.alternateTitles,
          });

    // 1. Check if it is truly AVAILABLE in Jellyfin / SQLite indexed library
    const inLocalCatalog = allLocalItems.find(j => {
      if (j.type !== item.type) return false;
      if (j.id && item.id && j.id === item.id) return true;
      return matchesItemIdentity(j);
    });
    if (inLocalCatalog && (inLocalCatalog as any).status === "available") {
      if (item.type === "tv" && sonarrSeries.length > 0) {
        const sMatch = sonarrSeries.find((s: any) => matchesItemIdentity(s));
        if (sMatch?.statistics) {
          const stats = sMatch.statistics;
          const isFull = stats.totalEpisodeCount > 0
            ? stats.episodeFileCount >= stats.totalEpisodeCount
            : stats.percentOfEpisodes >= 100;
          if (!isFull && stats.episodeFileCount > 0) {
            return {
              ...item,
              status: "partially_available" as const,
              progress: stats.totalEpisodeCount > 0
                ? Math.round((stats.episodeFileCount / stats.totalEpisodeCount) * 100)
                : Math.round(stats.percentOfEpisodes || 50)
            };
          }
        }
      }
      return {
        ...item,
        status: "available" as const,
        progress: 100
      };
    }

    // Helper: match request in db.requests by type + TMDB ID first, then mediaId/title
    const existingReq = db.requests.find((r: MediaRequest) => {
      if (r.type !== item.type) return false;
      if (r.mediaId && item.id && r.mediaId === item.id) return true;
      return matchesItemIdentity(r);
    });

    // Helper: match Radarr movie / Sonarr series once
    const rMovie =
      item.type === "movie" && radarrMovies.length > 0
        ? radarrMovies.find((m: any) => matchesItemIdentity(m)) ?? null
        : null;
    const sSeries =
      item.type === "tv" && sonarrSeries.length > 0
        ? sonarrSeries.find((s: any) => matchesItemIdentity(s)) ?? null
        : null;
    const sonarrStats = sSeries?.statistics || {};
    const sonarrTotalEp = Number(sonarrStats.totalEpisodeCount || 0);
    const sonarrFileEp = Number(sonarrStats.episodeFileCount || 0);
    // A series with 0 episodes is NEVER considered fully available
    const isSonarrComplete = Boolean(sSeries && sonarrTotalEp > 0 && sonarrFileEp >= sonarrTotalEp);
    const isSonarrPartial = Boolean(sSeries && sonarrFileEp > 0 && !isSonarrComplete);

    // Priority 1: declined request stays declined
    if (existingReq?.status === "declined") {
      return {
        ...item,
        status: "declined" as const,
        progress: existingReq.progress || 0
      };
    }

    // Priority 2: true real availability (Radarr hasFile or complete Sonarr series)
    if (rMovie?.hasFile) {
      return { ...item, status: "available" as const, progress: 100 };
    }
    if (isSonarrComplete) {
      return { ...item, status: "available" as const, progress: 100 };
    }

    // Priority 3: active download or error in Radarr/Sonarr queue
    if (item.type === "movie" && radarrQueue.length > 0) {
      const qMatch = radarrQueue.find((q: any) =>
        Boolean(q.movie) &&
        matchesItemIdentity({
          tmdbId: q.movie.tmdbId,
          title: q.movie.title,
          year: q.movie.year,
          releaseDate: q.movie.releaseDate,
        })
      );
      if (qMatch && ((qMatch.sizeleft ?? 1) > 0 || isQueueItemErrored(qMatch))) {
        const size = qMatch.size || 0;
        const sizeleft = qMatch.sizeleft || 0;
        const pct = size > 0 ? Math.round(((size - sizeleft) / size) * 100) : 50;
        return {
          ...item,
          status: (isQueueItemErrored(qMatch) ? "error" : "downloading") as "error" | "downloading",
          progress: pct
        };
      }
    }

    if (item.type === "tv" && sonarrQueue.length > 0) {
      const qMatch = sonarrQueue.find((q: any) =>
        Boolean(q.series) &&
        matchesItemIdentity({
          tmdbId: q.series.tmdbId,
          tvdbId: q.series.tvdbId,
          title: q.series.title,
          year: q.series.year,
          releaseDate: q.series.releaseDate,
          alternateTitles: q.series.alternateTitles,
        })
      );
      if (qMatch && ((qMatch.sizeleft ?? 1) > 0 || isQueueItemErrored(qMatch))) {
        const size = qMatch.size || 0;
        const sizeleft = qMatch.sizeleft || 0;
        const pct = size > 0 ? Math.round(((size - sizeleft) / size) * 100) : 50;
        return {
          ...item,
          status: (isQueueItemErrored(qMatch) ? "error" : "downloading") as "error" | "downloading",
          progress: pct
        };
      }
    }

    // Priority 4: incomplete TV series with no active download -> partially_available
    if (isSonarrPartial) {
      const pct = sonarrTotalEp > 0
        ? Math.round((sonarrFileEp / sonarrTotalEp) * 100)
        : Math.round(Number(sonarrStats.percentOfEpisodes || 50));
      return { ...item, status: "partially_available" as const, progress: pct };
    }
    if (inLocalCatalog && (inLocalCatalog as any).status === "partially_available") {
      return {
        ...item,
        status: "partially_available" as const,
        progress: inLocalCatalog.progress || 50
      };
    }

    // Priority 5: otherwise request status (pending, approved, requested), SQLite non-available, or Radarr/Sonarr monitored
    if (existingReq) {
      return {
        ...item,
        status: existingReq.status,
        progress: existingReq.progress
      };
    }
    if (inLocalCatalog && (inLocalCatalog as any).status && (inLocalCatalog as any).status !== "none") {
      return {
        ...item,
        status: (inLocalCatalog as any).status,
        progress: inLocalCatalog.progress || 50
      };
    }
    if (rMovie) {
      return { ...item, status: "requested" as const, progress: 50 };
    }
    if (sSeries) {
      return { ...item, status: "requested" as const, progress: 50 };
    }

    // A timeout/outage is NOT an empty response: preserve last known status for affected media type
    if ((item.type === "movie" && radarrFailed) || (item.type === "tv" && sonarrFailed)) {
      return item;
    }

    return {
      ...item,
      status: "none" as const,
      progress: 0
    };
  });
}

// Catalog, library, image-proxy and metadata routes can expose the private Jellyfin/Radarr/Sonarr
// library and per-user request statuses, so every one of them requires an authenticated session.
app.use("/api/media", requireAuth);
app.use("/api/jellyfin/image", requireAuth);
app.use("/api/person", requireAuth);
app.use("/api/collection", requireAuth);

// Get Discover / Trending Media list (60s bounded response cache, local SQLite DB primary, TMDB fallback)
app.get("/api/media/discover", async (req, res) => {
  const page = Math.min(MAX_DISCOVER_PAGE, Math.max(1, parseInt(req.query.page as string) || 1));
  const limit = 30;
  const offset = (page - 1) * limit;
  const cacheKey = `${getRequestLang()}:${page}`;
  const cachedPayload = getDiscoverCacheEntry(cacheKey);
  if (cachedPayload) {
    return res.json(cachedPayload);
  }

  try {
    const sqliteDB = await getSQLiteDB();
    const localMovies = dbGetMovies(sqliteDB, limit / 2, offset / 2);
    const localSeries = dbGetSeries(sqliteDB, limit / 2, offset / 2);

    let combined = [...localMovies, ...localSeries];

    // Fallback: If local SQLite has fewer items, query TMDB trending and save to SQLite
    if (combined.length < 10) {
      const db = getDB();
      const tmdbTrending = await fetchTMDBTrending(db.settings, page);
      const crossReferencedTrending = await crossReferenceWithJellyfinAndRequests(tmdbTrending, db.settings, db);
      
      // Save TMDB items to SQLite for future instant access
      for (const item of crossReferencedTrending) {
        if (item.type === "movie") {
          dbUpsertMovie(sqliteDB, item);
        } else {
          dbUpsertSeries(sqliteDB, item);
        }
      }
      combined = [...crossReferencedTrending, ...combined.filter(c => !crossReferencedTrending.some(t => t.id === c.id))];
    }

    const results = normalizeMediaImages(deduplicateMediaItems(combined));
    const payload = { results, items: results, page, pageSize: limit, totalPages: combined.length > 0 ? 50 : 0, hasMore: combined.length > 0 && page < 50 };
    setDiscoverCacheEntry(cacheKey, payload);
    return res.json(payload);
  } catch (err) {
    console.error("Error in /api/media/discover:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer le catalogue de découverte.");
  }
});

// Explicit Trending Endpoint (TMDB Trending All Week)
app.get("/api/media/trending", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  try {
    const db = getDB();
    const tmdbTrending = await fetchTMDBTrending(db.settings, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(tmdbTrending, db.settings, db);
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages: 50, hasMore: page < 50 });
  } catch (err) {
    console.error("Error in /api/media/trending:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les tendances.");
  }
});

// Explicit Recently Added Endpoint (single versioned source of truth so FR and EN always share exact item order)
let recentlyAddedSnapshot: MediaItem[] = [];
let recentlyAddedVersion = 0;
let recentlyAddedLastRefresh = 0;
let recentlyAddedRefreshing = false;

async function refreshRecentlyAddedFromJellyfin(force = false) {
  if (recentlyAddedRefreshing) return;
  if (!force && recentlyAddedLastRefresh > 0 && Date.now() - recentlyAddedLastRefresh < 5 * 60 * 1000) {
    return;
  }
  recentlyAddedRefreshing = true;
  try {
    const db = getDB();
    let jItems: MediaItem[] = [];
    try {
      jItems = await fetchJellyfinItems(db.settings);
    } catch (jErr) {
      console.warn("Failed to fetch Jellyfin recently added items:", jErr);
    }
    if (jItems.length > 0) {
      const fresh = normalizeMediaImages(deduplicateMediaItems(jItems).slice(0, 20));
      recentlyAddedSnapshot = fresh;
      recentlyAddedVersion++;
      recentlyAddedLastRefresh = Date.now();
      jellyfinCacheStore.set(`recently_added_fr_v${recentlyAddedVersion}`, fresh, 5 * 60 * 1000);
    }
  } finally {
    recentlyAddedRefreshing = false;
  }
}

async function localizeMediaListFromTMDB(items: MediaItem[], settings: AppSettings, force = false): Promise<MediaItem[]> {
  if ((!force && getRequestLang() !== "en") || items.length === 0) return items;
  const localizeOne = async (item: MediaItem): Promise<MediaItem> => {
    const cleanId = String(item.tmdbId || item.id).replace(/^(movie_|tv_|jellyfin_)/, "");
    if (!/^\d+$/.test(cleanId)) return item;
    try {
      const mediaType = item.type === "tv" ? "tv" : "movie";
      const data = await fetchFromTMDB(`/${mediaType}/${cleanId}`, "&language=fr-FR", settings);
      if (!data) return item;
      return {
        ...item,
        title: data.title || data.name || item.title,
        overview: data.overview || item.overview,
        posterUrl: data.poster_path
          ? `https://image.tmdb.org/t/p/w500${data.poster_path}`
          : item.posterUrl,
        genres: Array.isArray(data.genres) && data.genres.length > 0
          ? data.genres.map((g: any) => g.name)
          : item.genres,
      };
    } catch {
      return item;
    }
  };
  // Bounded concurrency: Promise.all over a full list fired one TMDB request per
  // item simultaneously (up to the watchlist cap), spiking upstream load and memory.
  const localized = new Array<MediaItem>(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      localized[index] = await localizeOne(items[index]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(6, items.length) }, () => worker())
  );
  return localized;
}

// Lightweight endpoint to localize client-stored media lists (e.g. Watchlist) to active FR/EN language
app.post("/api/media/localize", async (req, res) => {
  try {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 30) : [];
    if (rawItems.length === 0) return res.json({ items: [] });
    const db = getDB();
    const localized = await localizeMediaListFromTMDB(rawItems, db.settings, true);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(localized, db.settings, db);
    return res.json({ items: crossReferenced });
  } catch (err) {
    console.warn("Error in /api/media/localize:", err);
    return res.json({ items: Array.isArray(req.body?.items) ? req.body.items : [] });
  }
});

// Per-user SQLite Watchlist endpoints
app.get("/api/watchlist", requireAuth, async (req, res) => {
  try {
    const sessionUser = (req as any).sessionUser;
    const sqliteDB = await getSQLiteDB();
    const rawItems = dbGetUserWatchlist(sqliteDB, sessionUser.id);
    if (rawItems.length === 0) return res.json({ items: [] });
    const db = getDB();
    const localized = await localizeMediaListFromTMDB(rawItems, db.settings, true);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(localized, db.settings, db);
    return res.json({ items: crossReferenced });
  } catch (err) {
    console.error("Error in GET /api/watchlist:", err);
    return sendApiError(res, 500, "INTERNAL_ERROR", "Erreur lors de la lecture de la liste de suivi.");
  }
});

app.post("/api/watchlist", requireAuth, async (req, res) => {
  const body = validateBody(watchlistPostSchema, req.body, res);
  if (!body) return;
  try {
    const sessionUser = (req as any).sessionUser;
    const sqliteDB = await getSQLiteDB();
    if ("items" in body) {
      dbBulkImportUserWatchlist(sqliteDB, sessionUser.id, body.items as any[]);
    } else {
      dbUpsertUserWatchlistItem(sqliteDB, sessionUser.id, body.item as any);
    }
    const rawItems = dbGetUserWatchlist(sqliteDB, sessionUser.id);
    const db = getDB();
    const localized = rawItems.length > 0 ? await localizeMediaListFromTMDB(rawItems, db.settings, true) : [];
    const crossReferenced = localized.length > 0 ? await crossReferenceWithJellyfinAndRequests(localized, db.settings, db) : [];
    return res.json({ items: crossReferenced });
  } catch (err) {
    console.error("Error in POST /api/watchlist:", err);
    return sendApiError(res, 500, "INTERNAL_ERROR", "Erreur lors de l'enregistrement dans la liste de suivi.");
  }
});

app.delete("/api/watchlist/:mediaId", requireAuth, async (req, res) => {
  try {
    const sessionUser = (req as any).sessionUser;
    const sqliteDB = await getSQLiteDB();
    const mediaType = req.query.type ? String(req.query.type) : undefined;
    dbDeleteUserWatchlistItem(sqliteDB, sessionUser.id, req.params.mediaId, mediaType);
    return res.json({ success: true });
  } catch (err) {
    console.error("Error in DELETE /api/watchlist/:mediaId:", err);
    return sendApiError(res, 500, "INTERNAL_ERROR", "Erreur lors de la suppression.");
  }
});

app.delete("/api/watchlist", requireAuth, async (req, res) => {
  try {
    const sessionUser = (req as any).sessionUser;
    const sqliteDB = await getSQLiteDB();
    dbClearUserWatchlist(sqliteDB, sessionUser.id);
    return res.json({ success: true });
  } catch (err) {
    console.error("Error in DELETE /api/watchlist:", err);
    return sendApiError(res, 500, "INTERNAL_ERROR", "Erreur lors du vidage de la liste de suivi.");
  }
});

app.get("/api/media/recently-added", async (_req, res) => {
  try {
    const reqLang = getRequestLang();
    const db = getDB();

    // Ensure we have a live Jellyfin snapshot on first request (or refresh in background every 5 min)
    if (recentlyAddedSnapshot.length === 0) {
      await refreshRecentlyAddedFromJellyfin(true);
    } else {
      refreshRecentlyAddedFromJellyfin(false).catch(() => {});
    }

    // Fallback to local SQLite only if Jellyfin returned nothing
    if (recentlyAddedSnapshot.length === 0) {
      const sqliteDB = await getSQLiteDB();
      const movies = dbGetMovies(sqliteDB, 40, 0);
      const series = dbGetSeries(sqliteDB, 40, 0);
      const localAvailable = [...movies, ...series]
        .filter((m) => m.status === "available")
        .sort((a, b) => String(b.releaseDate || "").localeCompare(String(a.releaseDate || "")));
      if (localAvailable.length > 0) {
        recentlyAddedSnapshot = normalizeMediaImages(deduplicateMediaItems(localAvailable).slice(0, 20));
        recentlyAddedVersion++;
      }
    }

    if (recentlyAddedSnapshot.length === 0) {
      return res.json({ results: [] });
    }

    // Versioned cache key guarantees FR and EN ALWAYS serve the exact same items in the exact same order
    const versionedKey = `recently_added_${reqLang}_v${recentlyAddedVersion}`;
    let baseResults = jellyfinCacheStore.get(versionedKey);
    if (!baseResults) {
      baseResults = reqLang === "en"
        ? await localizeMediaListFromTMDB(recentlyAddedSnapshot, db.settings)
        : recentlyAddedSnapshot;
      jellyfinCacheStore.set(versionedKey, baseResults, 5 * 60 * 1000);
    }

    // Always cross-reference live statuses while preserving exact Jellyfin order
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(baseResults, db.settings, db);
    return res.json({ results: crossReferenced });
  } catch (err) {
    console.error("Error in /api/media/recently-added:", err);
    res.json({ results: [] });
  }
});

// Movies - Popular Endpoint
app.get("/api/media/movies/popular", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  try {
    const db = getDB();
    const movies = await fetchTMDBPopularMovies(db.settings, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(movies, db.settings, db);
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages: 50, hasMore: page < 50 });
  } catch (err) {
    console.error("Error in /api/media/movies/popular:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les films populaires.");
  }
});

// Movies - Upcoming Endpoint
app.get("/api/media/movies/upcoming", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  try {
    const db = getDB();
    const movies = await fetchTMDBUpcomingMovies(db.settings, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(movies, db.settings, db);
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages: 50, hasMore: page < 50 });
  } catch (err) {
    console.error("Error in /api/media/movies/upcoming:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les films à venir.");
  }
});

// Series - Popular Endpoint
app.get("/api/media/series/popular", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  try {
    const db = getDB();
    const series = await fetchTMDBPopularSeries(db.settings, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(series, db.settings, db);
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages: 50, hasMore: page < 50 });
  } catch (err) {
    console.error("Error in /api/media/series/popular:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les séries populaires.");
  }
});

// Series - Upcoming Endpoint (On the air)
app.get("/api/media/series/upcoming", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  try {
    const db = getDB();
    const series = await fetchTMDBUpcomingSeries(db.settings, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(series, db.settings, db);
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages: 50, hasMore: page < 50 });
  } catch (err) {
    console.error("Error in /api/media/series/upcoming:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les séries à venir.");
  }
});

// Discover by Genre
app.get("/api/media/discover/genre", async (req, res) => {
  const type = (req.query.type === "tv" ? "tv" : "movie") as "movie" | "tv";
  const genreId = parseInt(req.query.genreId as string) || 28;
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  try {
    const db = getDB();
    const items = await fetchTMDBDiscoverGenre(db.settings, type, genreId, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(items, db.settings, db);
    const totalPages = crossReferenced.length < 15 ? page : 50;
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages, hasMore: page < totalPages });
  } catch (err) {
    console.error("Error in /api/media/discover/genre:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les médias par genre.");
  }
});

// Discover by Studio (Company)
app.get("/api/media/discover/studio/:studioId", async (req, res) => {
  const studioId = parseInt(req.params.studioId) || 2;
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  try {
    const db = getDB();
    const items = await fetchTMDBDiscoverStudio(db.settings, studioId, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(items, db.settings, db);
    const totalPages = crossReferenced.length < 15 ? page : 50;
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages, hasMore: page < totalPages });
  } catch (err) {
    console.error("Error in /api/media/discover/studio:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les médias du studio.");
  }
});

// Discover by Network (Channel/Platform)
app.get("/api/media/discover/network/:networkId", async (req, res) => {
  const networkId = parseInt(req.params.networkId) || 213;
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  try {
    const db = getDB();
    const items = await fetchTMDBDiscoverNetwork(db.settings, networkId, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(items, db.settings, db);
    const totalPages = crossReferenced.length < 15 ? page : 50;
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages, hasMore: page < totalPages });
  } catch (err) {
    console.error("Error in /api/media/discover/network:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les séries de ce réseau.");
  }
});

// Discover by Keyword / Tag
app.get("/api/media/discover/keyword/:keywordId", async (req, res) => {
  const keywordId = parseInt(req.params.keywordId);
  const type = (req.query.type === "tv" ? "tv" : "movie") as "movie" | "tv";
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const db = getDB();

  if (isNaN(keywordId)) {
    return sendApiError(res, 400, "VALIDATION_ERROR", "ID de tag invalide.");
  }

  try {
    const items = await fetchTMDBDiscoverKeyword(db.settings, keywordId, type, page);
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(items, db.settings, db);
    const totalPages = crossReferenced.length < 15 ? page : 50;
    return res.json({ results: crossReferenced, items: crossReferenced, page, pageSize: crossReferenced.length, totalPages, hasMore: page < totalPages });
  } catch (err) {
    console.error("Error in /api/media/discover/keyword:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les médias par mot-clé.");
  }
});

// Discover Movies or Series by Original Language (ISO 639-1 code e.g. fr, en, ja, ko, es)
app.get("/api/media/discover/language/:langCode", async (req, res) => {
  const langCode = String(req.params.langCode || "").trim().toLowerCase();
  const type = (req.query.type === "tv" ? "tv" : "movie") as "movie" | "tv";
  const page = Math.max(1, parseInt(req.query.page as string) || 1);

  if (!/^[a-z]{2,3}$/.test(langCode)) {
    return sendApiError(res, 400, "VALIDATION_ERROR", "Code langue invalide.");
  }

  const db = getDB();
  try {
    const tmdbData = await fetchFromTMDB(
      `/discover/${type}`,
      `&language=fr-FR&sort_by=popularity.desc&with_original_language=${encodeURIComponent(langCode)}&page=${page}`,
      db.settings
    );
    const rawResults = Array.isArray(tmdbData?.results) ? tmdbData.results : [];
    const mapped: MediaItem[] = rawResults
      .filter((m: any) => Boolean(m.poster_path))
      .map((m: any) => ({
        id: `${type}_${m.id}`,
        tmdbId: String(m.id),
        title: type === "movie" ? m.title : m.name,
        originalTitle: type === "movie" ? m.original_title : m.original_name,
        type,
        overview: m.overview || "",
        releaseDate: type === "movie" ? m.release_date : m.first_air_date,
        rating: m.vote_average || 0,
        genres: [],
        posterUrl: `https://image.tmdb.org/t/p/w500${m.poster_path}`,
        backdropUrl: m.backdrop_path
          ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}`
          : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
        cast: [],
        creator: "",
        status: "none" as const,
      }));

    const crossReferenced = await crossReferenceWithJellyfinAndRequests(mapped, db.settings, db);
    const totalPages = Math.min(50, Number(tmdbData?.total_pages) || 1);
    return res.json({
      results: crossReferenced,
      items: crossReferenced,
      page,
      pageSize: crossReferenced.length,
      totalPages,
      hasMore: page < totalPages,
    });
  } catch (err) {
    console.error("Error in /api/media/discover/language:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer les médias pour cette langue.");
  }
});

// Resolve Tag Name to Keyword ID
app.get("/api/media/keyword/resolve", async (req, res) => {
  const name = String(req.query.name || "").trim();
  if (!name) return res.status(400).json({ error: "Nom de tag requis" });
  const db = getDB();
  try {
    const searchRes = await fetchFromTMDB("/search/keyword", `&query=${encodeURIComponent(name)}`, db.settings);
    if (searchRes && Array.isArray(searchRes.results) && searchRes.results.length > 0) {
      const match = searchRes.results.find((k: any) => k.name.toLowerCase() === name.toLowerCase()) || searchRes.results[0];
      return res.json({ id: match.id, name: match.name });
    }
    return res.status(404).json({ error: "Tag non trouvé sur TMDB" });
  } catch (err) {
    return res.status(500).json({ error: "Erreur lors de la résolution du tag" });
  }
});

// Resolve Studio Name to TMDB Company ID
app.get("/api/media/studio/resolve", async (req, res) => {
  const name = String(req.query.name || "").trim();
  if (!name) return res.status(400).json({ error: "Nom de studio requis" });
  const cacheKey = `studio_resolve_${name.toLowerCase()}`;
  const cached = getCachedTMDB(cacheKey);
  if (cached) return res.json(cached);

  const db = getDB();
  try {
    const searchRes = await fetchFromTMDB("/search/company", `&query=${encodeURIComponent(name)}`, db.settings);
    if (searchRes && Array.isArray(searchRes.results) && searchRes.results.length > 0) {
      const match =
        searchRes.results.find((c: any) => c.name.toLowerCase() === name.toLowerCase()) ||
        searchRes.results[0];
      const result = { id: match.id, name: match.name };
      setCachedTMDB(cacheKey, result);
      return res.json(result);
    }
    return res.status(404).json({ error: "Studio non trouvé sur TMDB" });
  } catch (err) {
    return res.status(500).json({ error: "Erreur lors de la résolution du studio" });
  }
});

function rewriteJellyfinImageUrl(rawUrl?: string): string {
  if (!rawUrl) return "";
  const match = rawUrl.match(/\/Items\/([a-zA-Z0-9_-]+)\/Images\/(Primary|Backdrop)/i);
  if (match) {
    const imgType = match[2].toLowerCase() === "backdrop" ? "Backdrop" : "Primary";
    return `/api/jellyfin/image/${match[1]}?type=${imgType}`;
  }
  return rawUrl;
}

// Proxy Radarr/Sonarr cover images server-side so their API keys never reach clients.
app.get("/api/media/arr-image", async (req, res) => {
  const rawPath = String(req.query.path || "");
  const requestedSource = String(req.query.source || "");
  if (!isSafeArrCoverPath(rawPath)) {
    return sendApiError(res, 400, "VALIDATION_ERROR", "Chemin d'image invalide.");
  }
  const sources: Array<"radarr" | "sonarr"> =
    requestedSource === "radarr" || requestedSource === "sonarr"
      ? [requestedSource]
      : ["radarr", "sonarr"];
  const db = getDB();
  const settings: any = db.settings || {};
  const candidates = sources
    .map((source) => ({
      source,
      baseUrl: cleanUrl(source === "radarr" ? settings.radarrUrl || "" : settings.sonarrUrl || ""),
      apiKey: source === "radarr" ? settings.radarrApiKey || "" : settings.sonarrApiKey || "",
    }))
    .filter((c) => c.baseUrl && c.apiKey);
  if (candidates.length === 0) {
    return res.status(404).end();
  }

  for (const candidate of candidates) {
    const cacheKey = `arr_image_${candidate.source}_${rawPath}`;
    const cached = jellyfinCacheStore.get(cacheKey) as { contentType: string; buffer: Buffer } | null;
    if (cached) {
      res.setHeader("Content-Type", cached.contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(cached.buffer);
    }
    try {
      const upstreamUrl = `${candidate.baseUrl}${rawPath}${rawPath.includes("?") ? "&" : "?"}apikey=${encodeURIComponent(candidate.apiKey)}`;
      const upstream = await fetch(upstreamUrl, { signal: AbortSignal.timeout(8000) });
      if (!upstream.ok) continue;
      const contentType = upstream.headers.get("content-type") || "";
      if (!contentType.toLowerCase().startsWith("image/")) continue;
      const payload = { contentType, buffer: Buffer.from(await upstream.arrayBuffer()) };
      jellyfinCacheStore.set(cacheKey, payload, 24 * 60 * 60 * 1000);
      res.setHeader("Content-Type", payload.contentType);
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(payload.buffer);
    } catch {
      // Try the next configured source
    }
  }
  return res.status(404).end();
});

function buildObsidianPosterPlaceholderSvg(title: string, mediaType: string, isBackdrop = false): Buffer {
  const safeTitle = String(title || "Sans titre")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .slice(0, 38);
  const label = mediaType === "tv" ? "SÉRIE" : "FILM";
  const w = isBackdrop ? 800 : 360;
  const h = isBackdrop ? 450 : 540;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#18181b"/>
      <stop offset="100%" stop-color="#09090b"/>
    </linearGradient>
  </defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <rect x="16" y="16" width="${w - 32}" height="${h - 32}" rx="12" fill="none" stroke="#27272a" stroke-width="1.5"/>
  <text x="50%" y="${Math.round(h * 0.44)}" text-anchor="middle" fill="#52525b" font-family="ui-monospace,SFMono-Regular,monospace" font-size="13" font-weight="700" letter-spacing="3">${label}</text>
  <text x="50%" y="${Math.round(h * 0.52)}" text-anchor="middle" fill="#a1a1aa" font-family="system-ui,-apple-system,sans-serif" font-size="16" font-weight="700">${safeTitle}</text>
</svg>`;
  return Buffer.from(svg, "utf-8");
}

async function resolveTmdbArtworkBuffer(
  mediaType: "movie" | "tv",
  tmdbId: string | undefined,
  title: string | undefined,
  isBackdrop: boolean,
  settings: AppSettings
): Promise<{ contentType: string; buffer: Buffer } | null> {
  try {
    let tmdbObj: any = null;
    const cleanTmdb = tmdbId ? String(tmdbId).replace(/^(movie_|tv_)/, "").trim() : "";

    if (cleanTmdb && /^\d+$/.test(cleanTmdb)) {
      tmdbObj = await fetchFromTMDB(`/${mediaType}/${cleanTmdb}`, "&language=fr-FR", settings).catch(() => null);
    }

    if (!tmdbObj && title) {
      const cleanTitle = String(title).replace(/\s*[\(\[]\d{4}[\)\]]\s*$/g, "").trim();
      if (cleanTitle) {
        const searchRes = await fetchFromTMDB(
          `/search/${mediaType}`,
          `&query=${encodeURIComponent(cleanTitle)}&language=fr-FR`,
          settings
        ).catch(() => null);
        if (searchRes?.results?.length > 0) {
          tmdbObj = searchRes.results[0];
        } else {
          // Fallback multi-search in case movie/tv type differs
          const multiRes = await fetchFromTMDB(
            `/search/multi`,
            `&query=${encodeURIComponent(cleanTitle)}&language=fr-FR`,
            settings
          ).catch(() => null);
          if (multiRes?.results?.length > 0) {
            tmdbObj = multiRes.results.find((r: any) => r.poster_path || r.backdrop_path) || multiRes.results[0];
          }
        }
      }
    }

    const imgPath = isBackdrop
      ? tmdbObj?.backdrop_path || tmdbObj?.poster_path
      : tmdbObj?.poster_path || tmdbObj?.backdrop_path;

    if (!imgPath) return null;

    const size = isBackdrop ? "w1280" : "w342";
    const imgRes = await fetch(`https://image.tmdb.org/t/p/${size}${imgPath}`, {
      signal: AbortSignal.timeout(12000),
    });
    if (!imgRes.ok) return null;

    return {
      contentType: imgRes.headers.get("content-type") || "image/jpeg",
      buffer: Buffer.from(await imgRes.arrayBuffer()),
    };
  } catch {
    return null;
  }
}

function normalizeMediaImages(items: MediaItem[]): MediaItem[] {
  return items.map((item) => {
    let posterUrl = rewriteJellyfinImageUrl(sanitizeArrImageUrl(item.posterUrl));
    if (!posterUrl || posterUrl.includes("unsplash.com")) {
      const params = new URLSearchParams();
      params.set("type", item.type === "tv" ? "tv" : "movie");
      if (item.tmdbId) params.set("tmdbId", String(item.tmdbId));
      if (item.title) params.set("title", item.title);
      posterUrl = `/api/media/poster?${params.toString()}`;
    }
    const backdropUrl = rewriteJellyfinImageUrl(sanitizeArrImageUrl(item.backdropUrl));
    return {
      ...item,
      posterUrl,
      backdropUrl,
    };
  });
}

// Resolve missing poster/backdrop via TMDB with obsidian SVG fallback (never 404)
app.get("/api/media/poster", async (req, res) => {
  const mediaType = req.query.type === "tv" ? "tv" : "movie";
  const tmdbId = req.query.tmdbId ? String(req.query.tmdbId) : "";
  const title = req.query.title ? String(req.query.title) : "";
  const isBackdrop = req.query.imgType === "Backdrop";

  const cacheKey = `tmdb_poster_${mediaType}_${tmdbId}_${title.toLowerCase()}_${isBackdrop ? "bg" : "p"}`;
  const cached = jellyfinCacheStore.get(cacheKey) as { contentType: string; buffer: Buffer } | null;
  if (cached) {
    res.setHeader("Content-Type", cached.contentType);
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.send(cached.buffer);
  }

  const db = getDB();
  const resolved = await resolveTmdbArtworkBuffer(mediaType, tmdbId, title, isBackdrop, db.settings);
  const payload = resolved || {
    contentType: "image/svg+xml; charset=utf-8",
    buffer: buildObsidianPosterPlaceholderSvg(title, mediaType, isBackdrop),
  };

  jellyfinCacheStore.set(cacheKey, payload, resolved ? 3600000 : 600000);
  res.setHeader("Content-Type", payload.contentType);
  res.setHeader("Cache-Control", "public, max-age=86400");
  return res.send(payload.buffer);
});

// Proxy Jellyfin images through backend with automatic TMDB + Obsidian SVG fallback (never 404)
app.get("/api/jellyfin/image/:itemId", async (req, res) => {
  const { itemId } = req.params;
  if (!/^[a-zA-Z0-9_-]+$/.test(itemId)) {
    return res.status(400).send("Invalid item ID");
  }
  const imgType = req.query.type === "Backdrop" ? "Backdrop" : "Primary";
  const isBackdrop = imgType === "Backdrop";
  const cacheKey = `img_${itemId}_${imgType}`;
  const cachedImg = jellyfinCacheStore.get(cacheKey) as { contentType: string; buffer: Buffer } | null;
  if (cachedImg) {
    res.setHeader("Content-Type", cachedImg.contentType);
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.send(cachedImg.buffer);
  }

  const db = getDB();
  const baseUrl = cleanUrl(db.settings?.jellyfinUrl || "");
  const apiKey = (db.settings?.jellyfinApiKey || "").trim();

  if (baseUrl) {
    try {
      const maxWidth = isBackdrop ? 1280 : 360;
      const upstream = await fetch(`${baseUrl}/Items/${itemId}/Images/${imgType}?maxWidth=${maxWidth}&quality=80`, {
        headers: buildJellyfinHeaders(apiKey),
        signal: AbortSignal.timeout(5000),
      });
      if (upstream.ok) {
        const contentType = upstream.headers.get("content-type") || "image/jpeg";
        const buffer = Buffer.from(await upstream.arrayBuffer());
        jellyfinCacheStore.set(cacheKey, { contentType, buffer }, 3600000);
        res.setHeader("Content-Type", contentType);
        res.setHeader("Cache-Control", "public, max-age=86400");
        return res.send(buffer);
      }
    } catch {
      // Fall through to TMDB fallback
    }
  }

  // Fallback: resolve item in SQLite catalog and fetch official TMDB artwork
  let fallbackTitle = "";
  let fallbackType: "movie" | "tv" = "movie";
  let fallbackTmdbId = "";
  try {
    const sqliteDB = await getSQLiteDB();
    const movies = dbGetMovies(sqliteDB, 5000, 0);
    const mMatch = movies.find((m: any) => m.jellyfinId === itemId || m.id === `jellyfin_${itemId}`);
    if (mMatch) {
      fallbackTitle = mMatch.title || "";
      fallbackType = "movie";
      fallbackTmdbId = mMatch.tmdbId ? String(mMatch.tmdbId) : "";
    } else {
      const series = dbGetSeries(sqliteDB, 5000, 0);
      const sMatch = series.find((s: any) => s.jellyfinId === itemId || s.id === `jellyfin_${itemId}`);
      if (sMatch) {
        fallbackTitle = sMatch.title || "";
        fallbackType = "tv";
        fallbackTmdbId = sMatch.tmdbId ? String(sMatch.tmdbId) : "";
      }
    }
  } catch {
    // ignore
  }

  const tmdbArt =
    fallbackTitle || fallbackTmdbId
      ? await resolveTmdbArtworkBuffer(fallbackType, fallbackTmdbId, fallbackTitle, isBackdrop, db.settings)
      : null;

  const payload = tmdbArt || {
    contentType: "image/svg+xml; charset=utf-8",
    buffer: buildObsidianPosterPlaceholderSvg(fallbackTitle, fallbackType, isBackdrop),
  };

  jellyfinCacheStore.set(cacheKey, payload, tmdbArt ? 3600000 : 600000);
  res.setHeader("Content-Type", payload.contentType);
  res.setHeader("Cache-Control", "public, max-age=86400");
  return res.send(payload.buffer);
});

// Helper: Resolve first Jellyfin admin/active user ID for /Users/{userId}/Items playback calls
let cachedJellyfinUserId: string | null = null;
let cachedJellyfinUserCacheKey = "";
async function getJellyfinDefaultUserId(baseUrl: string, apiKey: string): Promise<string | null> {
  // Tie the cached user id to the Jellyfin server/API key it came from, so changing the
  // configured Jellyfin URL or API key never reuses a user id from the previous server.
  const cacheKey = `${baseUrl}\u0000${apiKey}`;
  if (cachedJellyfinUserId && cachedJellyfinUserCacheKey === cacheKey) return cachedJellyfinUserId;
  try {
    const res = await fetch(`${baseUrl}/Users`, { headers: buildJellyfinHeaders(apiKey), signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const usersList: any[] = await res.json();
    if (Array.isArray(usersList) && usersList.length > 0) {
      const admin = usersList.find((u) => u?.Policy?.IsAdministrator) || usersList[0];
      cachedJellyfinUserId = admin?.Id || null;
      cachedJellyfinUserCacheKey = cachedJellyfinUserId ? cacheKey : "";
      return cachedJellyfinUserId;
    }
  } catch {
    // ignore
  }
  return null;
}

// Resolve Jellyfin playback info (Direct Play + HLS + Audio/Subtitle tracks)
app.get("/api/jellyfin/playback", requireAuth, async (req, res) => {
  const { type, tmdbId, jellyfinId, title, originalTitle, season, episode } = req.query;
  const mediaType = type === "tv" ? "tv" : "movie";
  const db = getDB();
  const baseUrl = cleanUrl(db.settings?.jellyfinUrl || "");
  const apiKey = (db.settings?.jellyfinApiKey || "").trim();

  if (!baseUrl || !apiKey) {
    return sendApiError(res, 400, "SERVICE_NOT_CONFIGURED", "Jellyfin n'est pas configuré.");
  }

  try {
    const jfUserId = await getJellyfinDefaultUserId(baseUrl, apiKey);
    const cleanTmdb = tmdbId ? String(tmdbId).replace(/^(movie_|tv_)/, "") : "";
    let resolvedId =
      jellyfinId && /^[a-zA-Z0-9_-]+$/.test(String(jellyfinId))
        ? String(jellyfinId).replace(/^jellyfin_/, "")
        : "";

    // 1. Check local SQLite catalog first
    if (!resolvedId) {
      const sqliteDB = await getSQLiteDB();
      const catalog = mediaType === "movie" ? dbGetMovies(sqliteDB, 2000, 0) : dbGetSeries(sqliteDB, 2000, 0);
      const normTitle = String(title || "").toLowerCase().trim();
      const match = catalog.find(
        (m: any) =>
          (cleanTmdb && String(m.tmdbId) === cleanTmdb) ||
          (normTitle && String(m.title || "").toLowerCase().trim() === normTitle)
      );
      if (match?.jellyfinId) {
        resolvedId = String(match.jellyfinId).replace(/^jellyfin_/, "");
      } else if (match?.id && String(match.id).startsWith("jellyfin_")) {
        resolvedId = String(match.id).replace(/^jellyfin_/, "");
      }
    }

    // Helper: search Jellyfin live for all matching Movie/Series IDs (handles stale SQLite IDs, originalTitle like "Talk to Me" vs "La Main", or multi-library series)
    let jellyfinAuthFailedStatus: number | null = null;
    const searchLiveJellyfinIds = async (): Promise<string[]> => {
      const searchTerms = Array.from(
        new Set(
          [title, originalTitle]
            .map((t) => String(t || "").trim())
            .filter((t) => t.length > 0)
        )
      );
      if (searchTerms.length === 0) return [];
      const includeType = mediaType === "movie" ? "Movie" : "Series";
      const allFound: any[] = [];

      for (const term of searchTerms) {
        const searchUrl = `${baseUrl}/Items?IncludeItemTypes=${includeType}&Recursive=true&Fields=ProviderIds&SearchTerm=${encodeURIComponent(
          term
        )}&Limit=20`;
        const searchRes = await fetch(searchUrl, { headers: buildJellyfinHeaders(apiKey), signal: AbortSignal.timeout(12000) });
        if (searchRes.status === 401 || searchRes.status === 403) {
          jellyfinAuthFailedStatus = searchRes.status;
          cachedJellyfinUserId = null;
          cachedJellyfinUserCacheKey = "";
          return [];
        }
        if (searchRes.ok) {
          const searchData: any = await searchRes.json();
          if (Array.isArray(searchData?.Items)) {
            allFound.push(...searchData.Items);
          }
        }
      }

      const normTerms = searchTerms.map((t) => t.toLowerCase());
      const prioritized = [
        ...allFound.filter((i) => cleanTmdb && String(i?.ProviderIds?.Tmdb || "") === cleanTmdb),
        ...allFound.filter((i) => normTerms.includes(String(i?.Name || "").toLowerCase().trim())),
        ...allFound,
      ];
      const uniqueIds: string[] = [];
      for (const it of prioritized) {
        if (it?.Id && !uniqueIds.includes(String(it.Id))) {
          uniqueIds.push(String(it.Id));
        }
      }
      return uniqueIds;
    };

    // 2. Fallback: Search Jellyfin directly if SQLite had no ID
    const sendJfAuthErrorIfAny = () => {
      if (!jellyfinAuthFailedStatus) return null;
      const mapped = classifyJellyfinAuthError(jellyfinAuthFailedStatus);
      return sendApiError(res, mapped.httpStatus, mapped.code, mapped.message);
    };

    let liveCandidateIds: string[] | null = null;
    if (!resolvedId && title) {
      liveCandidateIds = await searchLiveJellyfinIds();
      const authErrRes = sendJfAuthErrorIfAny();
      if (authErrRes) return authErrRes;
      if (liveCandidateIds.length > 0) {
        resolvedId = liveCandidateIds[0];
      }
    }

    if (!resolvedId) {
      return sendApiError(res, 404, "NOT_FOUND", "Média introuvable dans votre bibliothèque Jellyfin.");
    }

    // 3. If TV series, resolve the target episode (auto-heals stale SQLite IDs & multi-library series)
    let targetItemId = resolvedId;
    let episodesSummary: Array<{ id: string; seasonNumber: number; episodeNumber: number; name: string }> = [];

    if (mediaType === "tv") {
      const reqSeason = season !== undefined && season !== "" ? parseInt(String(season), 10) : null;
      const reqEp = episode !== undefined && episode !== "" ? parseInt(String(episode), 10) : null;

      const tryResolveEpisodeForSeries = async (seriesIdCandidate: string) => {
        const epsUrl = `${baseUrl}/Shows/${seriesIdCandidate}/Episodes?${
          jfUserId ? `UserId=${jfUserId}&` : ""
        }Fields=MediaSources,MediaStreams,UserData,Overview`;
        const epsRes = await fetch(epsUrl, { headers: buildJellyfinHeaders(apiKey), signal: AbortSignal.timeout(15000) });
        if (!epsRes.ok) return null;
        const epsData: any = await epsRes.json();
        const allEps: any[] = epsData?.Items || [];
        if (allEps.length === 0) return null;

        let chosenEp: any = null;
        if (reqSeason !== null && reqEp !== null) {
          chosenEp = allEps.find((e) => e.ParentIndexNumber === reqSeason && e.IndexNumber === reqEp);
        } else if (reqSeason !== null) {
          chosenEp = allEps.find((e) => e.ParentIndexNumber === reqSeason);
        } else {
          chosenEp = allEps.find((e) => !e?.UserData?.Played) || allEps[0];
        }
        return { allEps, chosenEp };
      };

      let resolvedShow = await tryResolveEpisodeForSeries(resolvedId);
      // If stale SQLite ID failed or didn't contain the requested episode, try live Jellyfin candidates
      if (!resolvedShow || !resolvedShow.chosenEp) {
        if (!liveCandidateIds) {
          liveCandidateIds = await searchLiveJellyfinIds();
          const authErrRes = sendJfAuthErrorIfAny();
          if (authErrRes) return authErrRes;
        }
        for (const candId of liveCandidateIds) {
          if (candId === resolvedId) continue;
          const attempt = await tryResolveEpisodeForSeries(candId);
          if (attempt?.chosenEp) {
            resolvedId = candId;
            resolvedShow = attempt;
            break;
          }
          if (!resolvedShow && attempt) {
            resolvedId = candId;
            resolvedShow = attempt;
          }
        }
      }

      if (!resolvedShow || !resolvedShow.chosenEp) {
        return sendApiError(res, 404, "NOT_FOUND", "Épisode introuvable dans votre bibliothèque Jellyfin.");
      }

      episodesSummary = resolvedShow.allEps.map((ep) => ({
        id: ep.Id,
        seasonNumber: ep.ParentIndexNumber ?? 1,
        episodeNumber: ep.IndexNumber ?? 1,
        name: ep.Name || `Épisode ${ep.IndexNumber ?? 1}`,
      }));
      targetItemId = resolvedShow.chosenEp.Id;
    }

    // 4. Fetch full item metadata + MediaSources + Chapters (with live Jellyfin self-healing for stale movie IDs)
    const fetchItemMetadata = async (itemIdToFetch: string) => {
      const itemUrl = jfUserId
        ? `${baseUrl}/Users/${jfUserId}/Items/${itemIdToFetch}?Fields=MediaSources,MediaStreams,UserData,Overview,Chapters`
        : `${baseUrl}/Items/${itemIdToFetch}?Fields=MediaSources,MediaStreams,UserData,Overview,Chapters`;
      return fetch(itemUrl, { headers: buildJellyfinHeaders(apiKey), signal: AbortSignal.timeout(12000) });
    };

    let itemRes = await fetchItemMetadata(targetItemId);
    if (!itemRes.ok && mediaType === "movie") {
      if (!liveCandidateIds) {
        liveCandidateIds = await searchLiveJellyfinIds();
        const authErrRes = sendJfAuthErrorIfAny();
        if (authErrRes) return authErrRes;
      }
      for (const candId of liveCandidateIds) {
        if (candId === targetItemId) continue;
        const retryRes = await fetchItemMetadata(candId);
        if (retryRes.ok) {
          targetItemId = candId;
          resolvedId = candId;
          itemRes = retryRes;
          break;
        }
      }
    }
    if (!itemRes.ok) {
      if (itemRes.status === 401 || itemRes.status === 403) {
        cachedJellyfinUserId = null;
        cachedJellyfinUserCacheKey = "";
      }
      const mapped = classifyJellyfinAuthError(itemRes.status);
      if (itemRes.status === 404) {
        return sendApiError(res, 404, "NOT_FOUND", "Média introuvable dans votre bibliothèque Jellyfin.");
      }
      return sendApiError(res, mapped.httpStatus, mapped.code, mapped.message);
    }
    const itemData: any = await itemRes.json();
    const mediaSource = itemData?.MediaSources?.[0];
    const mediaSourceId = mediaSource?.Id || targetItemId;
    const streams: any[] = mediaSource?.MediaStreams || itemData?.MediaStreams || [];

    const videoStream = streams.find((s) => s.Type === "Video");
    const audioTracks = streams
      .filter((s) => s.Type === "Audio")
      .map((s) => ({
        index: s.Index,
        language: (s.Language || "und").toUpperCase(),
        title: s.DisplayTitle || s.Title || `${(s.Language || "Audio").toUpperCase()} (${s.Codec || ""})`,
        codec: s.Codec || "",
        channels: s.Channels || 2,
        isDefault: Boolean(s.IsDefault),
      }));

    const textSubCodecs = new Set(["srt", "subrip", "ass", "ssa", "vtt", "webvtt", "mov_text", "smi", "ttml"]);
    const rawSubTracks = streams
      .filter((s) => s.Type === "Subtitle" && textSubCodecs.has(String(s.Codec || "").toLowerCase()))
      .map((s) => {
        let label = s.DisplayTitle || s.Title || `${(s.Language || "Sous-titres").toUpperCase()}`;
        if (s.IsForced && !/forc/i.test(label)) label += " (Forcés)";
        if (s.IsHearingImpaired && !/(sdh|malentendant|cc)/i.test(label)) label += " (SDH)";
        return {
          index: s.Index,
          language: (s.Language || "und").toUpperCase(),
          title: label,
          codec: s.Codec || "",
          isDefault: Boolean(s.IsDefault),
          isForced: Boolean(s.IsForced),
          vttUrl: `/api/jellyfin/subtitle/${targetItemId}/${encodeURIComponent(mediaSourceId)}/${s.Index}.vtt`,
        };
      });
    // Differentiate any remaining identical subtitle labels (e.g. multiple "French - SUBRIP" tracks)
    const labelCounts = new Map<string, number>();
    for (const st of rawSubTracks) {
      labelCounts.set(st.title, (labelCounts.get(st.title) || 0) + 1);
    }
    const labelSeen = new Map<string, number>();
    const subtitleTracks = rawSubTracks.map((st) => {
      if ((labelCounts.get(st.title) || 0) > 1) {
        const n = (labelSeen.get(st.title) || 0) + 1;
        labelSeen.set(st.title, n);
        return { ...st, title: `${st.title} #${n}` };
      }
      return st;
    });

    // Prefer French audio track if available, else default, else first
    const defaultAudio =
      audioTracks.find((a) => ["FRE", "FRA", "FR"].includes(a.language)) ||
      audioTracks.find((a) => a.isDefault) ||
      audioTracks[0];

    const container = String(mediaSource?.Container || "").toLowerCase();
    const vCodec = String(videoStream?.Codec || "").toLowerCase();
    const aCodec = String(defaultAudio?.codec || "").toLowerCase();
    const isDefaultFirstAudio = !defaultAudio || audioTracks.length <= 1 || audioTracks[0]?.index === defaultAudio.index;
    const canDirectPlay =
      ["mp4", "m4v", "webm"].includes(container) &&
      ["h264", "hevc", "h265", "vp9", "av1"].includes(vCodec) &&
      ["aac", "mp3", "opus"].includes(aCodec) &&
      isDefaultFirstAudio;

    const playSessionId = `js_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const durationSeconds = itemData?.RunTimeTicks ? Math.floor(itemData.RunTimeTicks / 10_000_000) : 0;
    const resumeSeconds = itemData?.UserData?.PlaybackPositionTicks
      ? Math.floor(itemData.UserData.PlaybackPositionTicks / 10_000_000)
      : 0;

    const subtitleLabel =
      itemData.Type === "Episode"
        ? `S${String(itemData.ParentIndexNumber ?? 1).padStart(2, "0")}E${String(
            itemData.IndexNumber ?? 1
          ).padStart(2, "0")} · ${itemData.Name || ""}`
        : itemData.ProductionYear
        ? String(itemData.ProductionYear)
        : "";

    // 5. Fetch native Jellyfin MediaSegments (Intro / Recap / Outro) with Chapters fallback
    const mediaSegments: Array<{ type: string; startSeconds: number; endSeconds: number }> = [];
    try {
      const segRes = await fetch(
        `${baseUrl}/MediaSegments/${targetItemId}?api_key=${encodeURIComponent(apiKey)}`,
        { headers: buildJellyfinHeaders(apiKey), signal: AbortSignal.timeout(4000) }
      );
      if (segRes.ok) {
        const segData: any = await segRes.json();
        const segItems: any[] = Array.isArray(segData?.Items) ? segData.Items : [];
        for (const seg of segItems) {
          const startSeconds = seg?.StartTicks ? seg.StartTicks / 10_000_000 : 0;
          const endSeconds = seg?.EndTicks ? seg.EndTicks / 10_000_000 : 0;
          if (seg?.Type && endSeconds > startSeconds + 2) {
            mediaSegments.push({
              type: String(seg.Type),
              startSeconds,
              endSeconds,
            });
          }
        }
      }
    } catch {
      // MediaSegments optional — fall back to chapter heuristics below
    }

    // Fallback: detect Intro / Recap / Outro from embedded MKV Chapters if not already provided by MediaSegments
    const chapters: any[] = Array.isArray(itemData?.Chapters) ? itemData.Chapters : [];
    if (chapters.length > 0) {
      for (let i = 0; i < chapters.length; i++) {
        const ch = chapters[i];
        const chName = String(ch?.Name || "").trim().toLowerCase();
        if (!chName) continue;
        const startSec = ch?.StartPositionTicks ? ch.StartPositionTicks / 10_000_000 : 0;
        const nextStartSec =
          i + 1 < chapters.length && chapters[i + 1]?.StartPositionTicks
            ? chapters[i + 1].StartPositionTicks / 10_000_000
            : durationSeconds;
        if (nextStartSec <= startSec + 3) continue;

        let detectedType: string | null = null;
        if (/^(intro|opening|op\b|g[eé]n[eé]rique(\s+de\s+d[eé]but)?)$/i.test(chName) || /\b(intro|opening)\b/i.test(chName)) {
          detectedType = "Intro";
        } else if (/\b(recap|r[eé]sum[eé]|previously)\b/i.test(chName)) {
          detectedType = "Recap";
        } else if (/\b(outro|end\s*credits|credits|ending|ed\b|g[eé]n[eé]rique\s+de\s+fin)\b/i.test(chName)) {
          detectedType = "Outro";
        }

        if (detectedType && !mediaSegments.some((s) => s.type.toLowerCase() === detectedType!.toLowerCase())) {
          mediaSegments.push({
            type: detectedType,
            startSeconds: startSec,
            endSeconds: nextStartSec,
          });
        }
      }
    }

    return res.json({
      itemId: targetItemId,
      seriesId: mediaType === "tv" ? resolvedId : null,
      mediaSourceId,
      playSessionId,
      title: itemData.SeriesName || itemData.Name || String(title || ""),
      subtitle: subtitleLabel,
      durationSeconds,
      resumeSeconds,
      videoInfo: videoStream
        ? {
            codec: videoStream.Codec,
            width: videoStream.Width,
            height: videoStream.Height,
            resolution: videoStream.Height >= 2000 ? "4K" : videoStream.Height >= 1000 ? "1080p" : videoStream.Height >= 700 ? "720p" : "SD",
          }
        : null,
      canDirectPlay,
      directStreamUrl: `/api/jellyfin/stream/${targetItemId}?MediaSourceId=${encodeURIComponent(mediaSourceId)}`,
      hlsBaseUrl: `/api/jellyfin/hls/${targetItemId}/master.m3u8?MediaSourceId=${encodeURIComponent(
        mediaSourceId
      )}&PlaySessionId=${playSessionId}&VideoCodec=h264&AudioCodec=aac&TranscodingMaxAudioChannels=2&SegmentContainer=ts&MinSegments=1&BreakOnNonKeyFrames=true&AllowVideoStreamCopy=true&AllowAudioStreamCopy=true`,
      hlsHevcUrl: `/api/jellyfin/hls/${targetItemId}/master.m3u8?MediaSourceId=${encodeURIComponent(
        mediaSourceId
      )}&PlaySessionId=${playSessionId}&VideoCodec=hevc,h264&AudioCodec=aac&TranscodingMaxAudioChannels=2&SegmentContainer=mp4&MinSegments=1&BreakOnNonKeyFrames=true&AllowVideoStreamCopy=true&AllowAudioStreamCopy=true`,
      defaultAudioIndex: defaultAudio?.index ?? null,
      audioTracks,
      subtitleTracks,
      episodes: episodesSummary,
      mediaSegments,
      jellyfinWebUrl: `${baseUrl}/web/index.html#!/details?id=${targetItemId}`,
    });
  } catch (err: any) {
    console.error("Error in /api/jellyfin/playback:", err);
    return res.status(500).json({ error: err?.message || "Erreur lors de la préparation de la lecture." });
  }
});

// Proxy Jellyfin HLS playlists & segments (master.m3u8, main.m3u8, .ts, .m4s)
app.get("/api/jellyfin/hls/:itemId/*", requireAuth, async (req, res) => {
  const { itemId } = req.params;
  const subpath = String((req.params as any)[0] || "master.m3u8");
  if (!/^[a-zA-Z0-9_-]+$/.test(itemId)) {
    return res.status(400).send("Invalid item ID");
  }
  if (
    subpath.startsWith("/") ||
    subpath.includes("..") ||
    subpath.includes("\\") ||
    !/^[a-zA-Z0-9_./-]+$/.test(subpath)
  ) {
    return res.status(400).send("Invalid HLS path");
  }

  const db = getDB();
  const baseUrl = cleanUrl(db.settings?.jellyfinUrl || "");
  const apiKey = (db.settings?.jellyfinApiKey || "").trim();
  if (!baseUrl || !apiKey) return res.status(404).send("Jellyfin not configured");

  const rawQs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?") + 1) : "";
  const hasApiKey = /(?:^|&)api_key=/i.test(rawQs);
  const separator = rawQs ? "&" : "";
  const upstreamUrl = hasApiKey
    ? `${baseUrl}/Videos/${itemId}/${subpath}?${rawQs}`
    : `${baseUrl}/Videos/${itemId}/${subpath}?${rawQs}${separator}api_key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  req.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: buildJellyfinHeaders(apiKey),
      signal: controller.signal,
    });

    if (!upstream.ok) {
      return res.status(upstream.status).send("HLS stream error");
    }

    const contentType = upstream.headers.get("content-type");
    if (contentType) res.setHeader("Content-Type", contentType);
    const isPlaylist = subpath.toLowerCase().endsWith(".m3u8");
    res.setHeader("Cache-Control", isPlaylist ? "no-cache" : "public, max-age=3600");

    if (isPlaylist) {
      // Strip Jellyfin API key from playlists returned to the browser; proxy re-attaches it server-side
      const rawPlaylist = await upstream.text();
      const sanitizedPlaylist = rawPlaylist
        .replace(/([?&])(api_key|ApiKey)=[^&\s"'\r\n]+(&?)/gi, (_match, prefix, _key, suffix) => {
          if (prefix === "?" && suffix === "&") return "?";
          if (prefix === "&" && suffix === "&") return "&";
          return "";
        });
      return res.send(sanitizedPlaylist);
    }

    const contentLength = upstream.headers.get("content-length");
    if (contentLength) res.setHeader("Content-Length", contentLength);

    if (upstream.body) {
      const nodeStream = Readable.fromWeb(upstream.body as any);
      nodeStream.on("error", () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (err: any) {
    if (err?.name !== "AbortError" && !res.headersSent) {
      res.status(502).send("Failed to proxy HLS stream");
    }
  }
});

// Stop an active Jellyfin HLS transcoding session cleanly when closing or switching stream
app.post("/api/jellyfin/stop-transcode", requireAuth, async (req, res) => {
  const playSessionId = String(req.query.playSessionId || req.body?.playSessionId || "").trim();
  if (!playSessionId || !/^[a-zA-Z0-9_-]+$/.test(playSessionId)) {
    return res.json({ ok: false });
  }
  const db = getDB();
  const baseUrl = cleanUrl(db.settings?.jellyfinUrl || "");
  const apiKey = (db.settings?.jellyfinApiKey || "").trim();
  if (!baseUrl || !apiKey) return res.json({ ok: false });
  try {
    await fetch(
      `${baseUrl}/Videos/ActiveEncodings?PlaySessionId=${encodeURIComponent(playSessionId)}&api_key=${encodeURIComponent(apiKey)}`,
      { method: "DELETE", headers: buildJellyfinHeaders(apiKey), signal: AbortSignal.timeout(5000) }
    );
  } catch {
    // ignore cleanup errors
  }
  return res.json({ ok: true });
});

// Proxy Jellyfin Direct Play video stream with full Range support
app.get("/api/jellyfin/stream/:itemId", requireAuth, async (req, res) => {
  const { itemId } = req.params;
  if (!/^[a-zA-Z0-9_-]+$/.test(itemId)) {
    return res.status(400).send("Invalid item ID");
  }

  const db = getDB();
  const baseUrl = cleanUrl(db.settings?.jellyfinUrl || "");
  const apiKey = (db.settings?.jellyfinApiKey || "").trim();
  if (!baseUrl || !apiKey) return res.status(404).send("Jellyfin not configured");

  const mediaSourceId = String(req.query.MediaSourceId || itemId);
  const upstreamUrl = `${baseUrl}/Videos/${itemId}/stream?static=true&MediaSourceId=${encodeURIComponent(
    mediaSourceId
  )}&api_key=${encodeURIComponent(apiKey)}`;

  const headers: Record<string, string> = { ...buildJellyfinHeaders(apiKey) };
  if (req.headers.range) {
    headers["Range"] = req.headers.range;
  }

  const controller = new AbortController();
  req.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const upstream = await fetch(upstreamUrl, { headers, signal: controller.signal });
    res.status(upstream.status);
    ["content-type", "content-length", "content-range", "accept-ranges"].forEach((h) => {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    });

    if (upstream.body) {
      const nodeStream = Readable.fromWeb(upstream.body as any);
      nodeStream.on("error", () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (err: any) {
    if (err?.name !== "AbortError" && !res.headersSent) {
      res.status(502).send("Failed to proxy video stream");
    }
  }
});

// In-memory LRU cache for extracted Jellyfin WebVTT subtitles (avoids re-running slow 25s MKV ffmpeg extraction)
const subtitleVttCache = new Map<string, { vtt: string; expiresAt: number }>();
const SUBTITLE_CACHE_MAX = 60;
const SUBTITLE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// Proxy Jellyfin WebVTT subtitle track with caching and clean disconnect abort
app.get("/api/jellyfin/subtitle/:itemId/:mediaSourceId/:streamIndex.vtt", requireAuth, async (req, res) => {
  const { itemId, mediaSourceId, streamIndex } = req.params;
  if (!/^[a-zA-Z0-9_-]+$/.test(itemId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(mediaSourceId) || !/^\d+$/.test(streamIndex)) {
    return res.status(400).send("Invalid subtitle request");
  }

  const cacheKey = `${itemId}:${mediaSourceId}:${streamIndex}`;
  const cached = subtitleVttCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Subtitle-Cache", "HIT");
    return res.send(cached.vtt);
  }

  const db = getDB();
  const baseUrl = cleanUrl(db.settings?.jellyfinUrl || "");
  const apiKey = (db.settings?.jellyfinApiKey || "").trim();
  if (!baseUrl || !apiKey) return res.status(404).send("Jellyfin not configured");

  const abortController = new AbortController();
  req.on("close", () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    const upstream = await fetch(
      `${baseUrl}/Videos/${itemId}/${encodeURIComponent(mediaSourceId)}/Subtitles/${streamIndex}/0/Stream.vtt?api_key=${encodeURIComponent(apiKey)}`,
      {
        headers: buildJellyfinHeaders(apiKey),
        signal: AbortSignal.any([abortController.signal, AbortSignal.timeout(45000)]),
      }
    );
    if (!upstream.ok) return res.status(upstream.status).send("Subtitle not found");
    const vttText = await upstream.text();
    if (subtitleVttCache.size >= SUBTITLE_CACHE_MAX) {
      const oldestKey = subtitleVttCache.keys().next().value;
      if (oldestKey) subtitleVttCache.delete(oldestKey);
    }
    subtitleVttCache.set(cacheKey, { vtt: vttText, expiresAt: Date.now() + SUBTITLE_CACHE_TTL_MS });
    if (res.writableEnded || abortController.signal.aborted) return;
    res.setHeader("Content-Type", "text/vtt; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("X-Subtitle-Cache", "MISS");
    return res.send(vttText);
  } catch (err: any) {
    if (err?.name === "AbortError" || res.writableEnded) return;
    return res.status(502).send("Failed to fetch subtitle");
  }
});

// Get Movies list (local SQLite DB primary)
const MOVIE_GENRE_NAME_TO_TMDB_ID: Record<string, number> = {
  action: 28,
  aventure: 12,
  animation: 16,
  "comédie": 35,
  comedie: 35,
  crime: 80,
  documentaire: 99,
  drame: 18,
  famille: 10751,
  fantastique: 14,
  guerre: 10752,
  histoire: 36,
  horreur: 27,
  musique: 10402,
  "mystère": 9648,
  mystere: 9648,
  romance: 10749,
  "sci-fi": 878,
  scifi: 878,
  "téléfilm": 10770,
  telefilm: 10770,
  thriller: 53,
  western: 37,
};

const TV_GENRE_NAME_TO_TMDB_ID: Record<string, number> = {
  action: 10759,
  aventure: 10759,
  animation: 16,
  "comédie": 35,
  comedie: 35,
  crime: 80,
  documentaire: 99,
  drame: 18,
  enfants: 10762,
  famille: 10751,
  fantastique: 10765,
  guerre: 10768,
  horreur: 9648,
  "mystère": 9648,
  mystere: 9648,
  romance: 10749,
  "sci-fi": 10765,
  scifi: 10765,
  thriller: 80,
  western: 37,
};

function buildTmdbDiscoverSort(sort: string, type: "movie" | "tv"): string {
  const todayIso = new Date().toISOString().slice(0, 10);
  switch (sort) {
    case "release_desc":
      return type === "movie"
        ? `&sort_by=primary_release_date.desc&primary_release_date.lte=${todayIso}&vote_count.gte=15`
        : `&sort_by=first_air_date.desc&first_air_date.lte=${todayIso}&vote_count.gte=15`;
    case "rating_desc":
      return "&sort_by=vote_average.desc&vote_count.gte=200";
    case "title_asc":
      return type === "movie"
        ? "&sort_by=title.asc&vote_count.gte=50"
        : "&sort_by=name.asc&vote_count.gte=50";
    case "popular":
    default:
      return "&sort_by=popularity.desc";
  }
}

function matchesLocalGenre(item: MediaItem, genreFilter: string): boolean {
  const f = genreFilter.trim().toLowerCase();
  if (!f) return true;
  if (!Array.isArray(item.genres) || item.genres.length === 0) return false;
  return item.genres.some((g) => {
    const gLower = String(g || "").toLowerCase();
    switch (f) {
      case "action": return gLower.includes("action");
      case "aventure": return gLower.includes("aventure") || gLower.includes("adventure");
      case "animation": return gLower.includes("animation");
      case "comédie":
      case "comedie": return gLower.includes("comédie") || gLower.includes("comedie") || gLower.includes("comedy");
      case "crime": return gLower.includes("crime") || gLower.includes("policier");
      case "documentaire": return gLower.includes("documentaire") || gLower.includes("documentary");
      case "drame": return gLower.includes("drame") || gLower.includes("drama");
      case "famille": return gLower.includes("famille") || gLower.includes("family") || gLower.includes("familial");
      case "fantastique": return gLower.includes("fantastique") || gLower.includes("fantasy");
      case "horreur": return gLower.includes("horreur") || gLower.includes("horror") || gLower.includes("épouvante");
      case "mystère": return gLower.includes("mystère") || gLower.includes("mystere") || gLower.includes("mystery");
      case "romance": return gLower.includes("romance");
      case "sci-fi":
      case "scifi": return gLower.includes("sci-fi") || gLower.includes("science-fiction") || gLower.includes("science fiction");
      case "thriller": return gLower.includes("thriller");
      default: return gLower.includes(f);
    }
  });
}

app.get("/api/media/movies", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const sort = String(req.query.sort || "popular");
  const genre = String(req.query.genre || "").trim().toLowerCase();
  const availableOnly = req.query.availableOnly === "true" || req.query.availableOnly === "1";

  try {
    if (availableOnly) {
      const limit = 30;
      const offset = (page - 1) * limit;
      const sqliteDB = await getSQLiteDB();
      if (!genre) {
        const { items, total } = dbGetAvailableMoviesPage(sqliteDB, limit, offset, sort);
        return res.json({
          results: normalizeMediaImages(items),
          page,
          hasMore: offset + limit < total,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit))
        });
      }
      const localMovies = dbGetAvailableMoviesPage(sqliteDB, 5000, 0, sort).items;
      const filtered = localMovies.filter((m) => matchesLocalGenre(m, genre));
      const slice = filtered.slice(offset, offset + limit);
      return res.json({
        results: normalizeMediaImages(slice),
        page,
        hasMore: offset + limit < filtered.length,
        total: filtered.length,
        totalPages: Math.max(1, Math.ceil(filtered.length / limit))
      });
    }

    const db = getDB();
    const genreId = genre ? MOVIE_GENRE_NAME_TO_TMDB_ID[genre] : undefined;
    const genreParam = genreId ? `&with_genres=${genreId}` : "";
    const sortParam = buildTmdbDiscoverSort(sort, "movie");
    const data = await fetchFromTMDB(
      "/discover/movie",
      `&language=fr-FR&include_adult=false${sortParam}${genreParam}&page=${page}`,
      db.settings
    );

    const rawItems: MediaItem[] = (Array.isArray(data?.results) ? data.results : [])
      .filter((item: any) => item && item.id && item.poster_path)
      .map((item: any) => ({
        id: `movie_${item.id}`,
        tmdbId: String(item.id),
        title: item.title || item.original_title || "Titre inconnu",
        originalTitle: item.original_title || undefined,
        type: "movie" as const,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.release_date || "",
        rating: item.vote_average || 0,
        genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
        posterUrl: `https://image.tmdb.org/t/p/w500${item.poster_path}`,
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "",
        cast: [],
        creator: "",
        status: "none" as const,
      }));

    const crossReferenced = await crossReferenceWithJellyfinAndRequests(rawItems, db.settings, db);
    const totalPages = Math.min(data?.total_pages || 1, 500);
    const normalized = normalizeMediaImages(crossReferenced);
    return res.json({
      results: normalized,
      items: normalized,
      page,
      pageSize: normalized.length,
      hasMore: page < totalPages && crossReferenced.length > 0,
      total: data?.total_results || crossReferenced.length,
      totalPages
    });
  } catch (err) {
    console.error("Error in /api/media/movies:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer le catalogue de films.");
  }
});

// Get TV Series catalog (TMDB /discover/tv with real sort, genre filter & live availability badges)
app.get("/api/media/series", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const sort = String(req.query.sort || "popular");
  const genre = String(req.query.genre || "").trim().toLowerCase();
  const availableOnly = req.query.availableOnly === "true" || req.query.availableOnly === "1";

  try {
    if (availableOnly) {
      const limit = 30;
      const offset = (page - 1) * limit;
      const sqliteDB = await getSQLiteDB();
      let slice: MediaItem[];
      let total: number;
      if (!genre) {
        const pageRes = dbGetAvailableSeriesPage(sqliteDB, limit, offset, sort);
        slice = pageRes.items;
        total = pageRes.total;
      } else {
        const localSeries = dbGetAvailableSeriesPage(sqliteDB, 5000, 0, sort).items;
        const filtered = localSeries.filter((s) => matchesLocalGenre(s, genre));
        slice = filtered.slice(offset, offset + limit);
        total = filtered.length;
      }
      const db = getDB();
      const crossReferenced = await crossReferenceWithJellyfinAndRequests(slice, db.settings, db);
      return res.json({
        results: normalizeMediaImages(crossReferenced),
        page,
        hasMore: offset + limit < total,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit))
      });
    }

    const db = getDB();
    const genreId = genre ? TV_GENRE_NAME_TO_TMDB_ID[genre] : undefined;
    const genreParam = genreId ? `&with_genres=${genreId}` : "";
    const sortParam = buildTmdbDiscoverSort(sort, "tv");
    const data = await fetchFromTMDB(
      "/discover/tv",
      `&language=fr-FR&include_adult=false&without_genres=10767,10763,10764${sortParam}${genreParam}&page=${page}`,
      db.settings
    );

    const rawItems: MediaItem[] = (Array.isArray(data?.results) ? data.results : [])
      .filter((item: any) => item && item.id && item.poster_path)
      .map((item: any) => ({
        id: `tv_${item.id}`,
        tmdbId: String(item.id),
        title: item.name || item.original_name || "Titre inconnu",
        originalTitle: item.original_name || undefined,
        type: "tv" as const,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.first_air_date || "",
        rating: item.vote_average || 0,
        genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
        posterUrl: `https://image.tmdb.org/t/p/w500${item.poster_path}`,
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "",
        cast: [],
        creator: "",
        status: "none" as const,
      }));

    const crossReferenced = await crossReferenceWithJellyfinAndRequests(rawItems, db.settings, db);
    const totalPages = Math.min(data?.total_pages || 1, 500);
    const normalized = normalizeMediaImages(crossReferenced);
    return res.json({
      results: normalized,
      items: normalized,
      page,
      pageSize: normalized.length,
      hasMore: page < totalPages && crossReferenced.length > 0,
      total: data?.total_results || crossReferenced.length,
      totalPages
    });
  } catch (err) {
    console.error("Error in /api/media/series:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", "Impossible de récupérer le catalogue de séries.");
  }
});

// --- Jellyfin Library Management & Scan Endpoints ---

// Get libraries list
app.get("/api/settings/jellyfin/libraries", requireAdmin, async (req, res) => {
  try {
    const sqliteDB = await getSQLiteDB();
    let libraries = dbGetLibraries(sqliteDB);
    if (libraries.length === 0) {
      libraries = await syncJellyfinLibraries(getDB().settings);
    }
    return res.json(libraries);
  } catch (err: any) {
    console.error("Error fetching Jellyfin libraries:", err);
    return res.status(500).json({ error: err.message || err });
  }
});

// Sync libraries with Jellyfin server manually
app.post("/api/settings/jellyfin/sync-libraries", requireAdmin, async (req, res) => {
  try {
    const settings = getDB().settings;
    const libraries = await syncJellyfinLibraries(settings);
    return res.json({ success: true, libraries });
  } catch (err: any) {
    console.error("Error syncing Jellyfin libraries:", err);
    return res.status(500).json({ error: err.message || err });
  }
});

// Toggle library indexing enabled status
app.post("/api/settings/jellyfin/libraries/:id/toggle", requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { enabled } = req.body;
    const sqliteDB = await getSQLiteDB();
    dbToggleLibrary(sqliteDB, id, Boolean(enabled));
    const libraries = dbGetLibraries(sqliteDB);
    return res.json({ success: true, libraries });
  } catch (err: any) {
    console.error("Error toggling library state:", err);
    return res.status(500).json({ error: err.message || err });
  }
});

// Get library scan status & progress
app.get("/api/settings/jellyfin/scan/status", requireAdmin, async (req, res) => {
  try {
    const sqliteDB = await getSQLiteDB();
    const state = dbGetScanState(sqliteDB);
    return res.json(state);
  } catch (err: any) {
    return res.status(500).json({ error: err.message || err });
  }
});

// Start manual library scan
app.post("/api/settings/jellyfin/scan/start", requireAdmin, async (req, res) => {
  try {
    const sqliteDB = await getSQLiteDB();
    const state = dbGetScanState(sqliteDB);
    if (state.status === "Running") {
      return res.json({ success: false, message: "Une analyse est déjà en cours." });
    }

    const settings = getDB().settings;
    runLibraryScan(settings).catch(err => console.error("Async manual scan failed:", err));
    return res.json({ success: true, message: "Analyse des bibliothèques initiée." });
  } catch (err: any) {
    console.error("Error starting scan:", err);
    return res.status(500).json({ error: err.message || err });
  }
});

// Force refresh single item metadata
app.post("/api/media/refresh/:type/:id", requireAdmin, async (req, res) => {
  try {
    const { type, id } = req.params;
    const sqliteDB = await getSQLiteDB();
    const db = getDB();

    if (type === "movie") {
      const tmdbMovies = await fetchTMDBPopularMovies(db.settings, 1);
      const matched = tmdbMovies.find(m => m.id === id);
      if (matched) {
        dbUpsertMovie(sqliteDB, matched);
        return res.json({ success: true, item: matched });
      }
    } else {
      const tmdbSeries = await fetchTMDBPopularSeries(db.settings, 1);
      const matched = tmdbSeries.find(s => s.id === id);
      if (matched) {
        dbUpsertSeries(sqliteDB, matched);
        return res.json({ success: true, item: matched });
      }
    }
    return res.json({ success: false, message: "Élément introuvable pour le rafraîchissement." });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || err });
  }
});

// Search Media endpoint (integrated with TMDB API directly with multi fallback)
app.get("/api/media/search", async (req, res) => {
  const query = req.query.q ? String(req.query.q).trim() : "";
  if (!query) {
    return res.json({ results: [] });
  }

  const db = getDB();
  let results: MediaItem[] = [];

  // 1. Fetch TMDB search results
  console.log(`Searching TMDB for: "${query}"`);
  results = await searchTMDB(query, db.settings);

  // 2. If TMDB results are empty or none, try Radarr/Sonarr lookups as fallback
  if (results.length === 0) {
    if (db.settings.radarrEnabled && db.settings.radarrUrl && db.settings.radarrApiKey) {
      try {
        let url = db.settings.radarrUrl.trim();
        if (url.endsWith("/")) url = url.slice(0, -1);
        const radarrUrl = `${url}/api/v3/movie/lookup?term=${encodeURIComponent(query)}&apikey=${db.settings.radarrApiKey}`;
        console.log(`Searching via Radarr API fallback: ${url}/api/v3/movie/lookup?term=${encodeURIComponent(query)}`);
        
        const response = await fetch(radarrUrl, { signal: AbortSignal.timeout(12000) });
        if (response.ok) {
          const movies: any[] = await response.json();
          const mappedMovies: MediaItem[] = movies.slice(0, 12).map((movie: any, index: number) => {
            const tmdbId = movie.tmdbId || movie.id || index;
            const poster = resolveArrImageUrl(movie.images, "poster", "radarr") || 
                           "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600";
            const backdrop = resolveArrImageUrl(movie.images, "fanart", "radarr") || 
                              "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200";
            return {
              id: `movie_${tmdbId}`,
              title: movie.title,
              type: "movie",
              overview: movie.overview || "Aucun résumé disponible pour ce film.",
              releaseDate: movie.physicalRelease || movie.digitalRelease || movie.inCinemas || (movie.year ? `${movie.year}-01-01` : "2024-01-01"),
              rating: movie.ratings?.value || movie.ratings?.imdb?.value || 0,
              genres: movie.genres || ["Film"],
              posterUrl: poster,
              backdropUrl: backdrop,
              cast: movie.actors?.slice(0, 3) || ["Acteur inconnu"],
              creator: movie.director || "Réalisateur inconnu",
              status: "none"
            };
          });
          results.push(...mappedMovies);
        }
      } catch (err) {
        console.error("Error searching through Radarr fallback:", err);
      }
    }

    if (db.settings.sonarrEnabled && db.settings.sonarrUrl && db.settings.sonarrApiKey) {
      try {
        let url = db.settings.sonarrUrl.trim();
        if (url.endsWith("/")) url = url.slice(0, -1);
        const sonarrUrl = `${url}/api/v3/series/lookup?term=${encodeURIComponent(query)}&apikey=${db.settings.sonarrApiKey}`;
        console.log(`Searching via Sonarr API fallback: ${url}/api/v3/series/lookup?term=${encodeURIComponent(query)}`);
        
        const response = await fetch(sonarrUrl, { signal: AbortSignal.timeout(12000) });
        if (response.ok) {
          const seriesList: any[] = await response.json();
          const mappedSeries: MediaItem[] = seriesList.slice(0, 12).map((series: any, index: number) => {
            const tvdbId = series.tvdbId || series.id || index;
            const poster = resolveArrImageUrl(series.images, "poster", "sonarr") || 
                           "https://images.unsplash.com/photo-1485827404703-89b55fcc595e?w=600";
            const backdrop = resolveArrImageUrl(series.images, "fanart", "sonarr") || 
                              "https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=1200";
            return {
              id: `tv_${tvdbId}`,
              title: series.title,
              type: "tv",
              overview: series.overview || "Aucun résumé disponible pour cette série.",
              releaseDate: series.firstAired || (series.year ? `${series.year}-01-01` : "2024-01-01"),
              rating: series.ratings?.value || 0,
              genres: series.genres || ["Série"],
              posterUrl: poster,
              backdropUrl: backdrop,
              cast: series.actors?.slice(0, 3) || ["Acteur inconnu"],
              creator: series.network || "Chaîne inconnue",
              status: "none"
            };
          });
          results.push(...mappedSeries);
        }
      } catch (err) {
        console.error("Error searching through Sonarr fallback:", err);
      }
    }
  }

  if (results.length === 0) {
    const queryLower = query.toLowerCase();
    const matchedCustomMedia = getSearchMediaCacheList().filter((m: MediaItem) =>
      (m.title || "").toLowerCase().includes(queryLower) ||
      (m.overview || "").toLowerCase().includes(queryLower)
    );
    results = matchedCustomMedia;
  }

  const validatedResults = await crossReferenceWithJellyfinAndRequests(results, db.settings, db);

  // Store in bounded in-memory cache only (no synchronous db.json write on GET)
  rememberSearchMedia(validatedResults);

  const paginated = paginateArray(validatedResults, req.query, 30, 100);
  return res.json({ results: paginated.items, ...paginated });
});

// Helper function to fetch real episodes from Jellyfin for a series (cached 2 min)
async function fetchJellyfinEpisodesForSeries(settings: AppSettings, seriesTitle: string, tmdbId?: string | number): Promise<Record<number, number>> {
  const tmdbKey = tmdbId !== undefined && tmdbId !== null ? String(tmdbId).trim() : "";
  const cacheKey = tmdbKey
    ? `jf_eps_${tmdbKey}_${seriesTitle.trim().toLowerCase()}`
    : `jf_eps_${seriesTitle.trim().toLowerCase()}`;
  const cached = jellyfinCacheStore.get(cacheKey);
  if (cached) return cached;

  const client = createJellyfinClient(settings);
  if (!client) return {};
  const counts = await client.getEpisodesForSeries(seriesTitle, tmdbKey || undefined);
  jellyfinCacheStore.set(cacheKey, counts, 120000);
  return counts;
}

// Get Media Details from TMDB on-demand endpoint (with automatic credits & cross-checking status)
app.get("/api/media/details", async (req, res) => {
  const { type, id } = req.query;
  if (!type || !id) {
    return res.status(400).json({ error: "Type et ID requis" });
  }

  try {
    const db = getDB();
    const cleanId = String(id).replace(/^(movie_|tv_|jellyfin_|radarr_|sonarr_)/, "");
    const mediaId = `${type}_${cleanId}`;
    let queryTitle = req.query.title ? String(req.query.title).trim() : "";

    const detailsCacheKey = `${getRequestLang()}:media_details_${type}_${String(id)}_${queryTitle.toLowerCase()}`;
    const cachedDetails = tmdbCacheStore.get(detailsCacheKey);
    if (cachedDetails) {
      // Always overlay live request status from db.requests so freshly downloaded/approved items never show stale status
      const cachedTmdbId = String(cachedDetails.tmdbId || cleanId);
      const cachedTitleLower = String(cachedDetails.title || "").toLowerCase();
      const liveReq = (db.requests || []).find((r: MediaRequest) =>
        r.mediaId === mediaId ||
        (r.tmdbId && String(r.tmdbId) === cachedTmdbId && r.type === type) ||
        (cachedTitleLower && (r.title || "").toLowerCase() === cachedTitleLower && r.type === type)
      );
      if (liveReq) {
        const liveStatus = liveReq.status;
        if (liveStatus === "available" || liveStatus === "partially_available" || cachedDetails.status !== "available") {
          return res.json({
            ...cachedDetails,
            status: liveStatus,
            progress: liveReq.progress !== undefined ? liveReq.progress : (liveStatus === "available" ? 100 : cachedDetails.progress),
            autoRequestNewSeasons: liveReq.autoRequestNewSeasons || cachedDetails.autoRequestNewSeasons || false,
          });
        }
      } else if (["requested", "pending", "approved", "downloading", "error", "declined"].includes(cachedDetails.status)) {
        return res.json({ ...cachedDetails, status: "none", progress: 0 });
      }
      return res.json(cachedDetails);
    }

    let detailsData: any = null;
    let cast: string[] = [];
    let creator = "Inconnu";
    let tags: any[] = [];
    let collection: any = null;

    try {
      // 1. Determine target TMDB ID if cleanId is numeric OR from stored database items (including SQLite)
      let targetTmdbId: string | null = null;
      if (/^\d+$/.test(cleanId)) {
        targetTmdbId = cleanId;
      } else {
        const sqliteDB = await getSQLiteDB();
        const sqliteList = type === "movie" ? dbGetMovies(sqliteDB, 500, 0) : dbGetSeries(sqliteDB, 500, 0);
        const matchedStored =
          (db.requests || []).find((r: any) => r.mediaId === id || r.mediaId === mediaId || r.id === id) ||
          getSearchMediaCacheList().find((m: any) => m.id === id || m.id === mediaId) ||
          sqliteList.find((m: any) => m.id === id || m.id === mediaId || m.id === `jellyfin_${cleanId}`);
        if (matchedStored) {
          if (matchedStored.tmdbId && /^\d+$/.test(String(matchedStored.tmdbId))) {
            targetTmdbId = String(matchedStored.tmdbId);
          }
          if (!queryTitle && matchedStored.title) {
            queryTitle = String(matchedStored.title).trim();
          }
        }
      }

      let rawData: any = null;
      if (targetTmdbId) {
        try {
          rawData = await fetchFromTMDB(`/${type}/${targetTmdbId}`, "&language=fr-FR&append_to_response=credits,keywords,images&include_image_language=null", db.settings);
        } catch (e) {
          rawData = null;
        }
      }
      
      // Clean queryTitle for TMDB search & title matching (remove trailing year parenthetical e.g. "Thor : Le Monde des ténèbres (2013)")
      const cleanQueryTitle = queryTitle.replace(/\s*[\(\[]\d{4}[\)\]]\s*$/g, "").trim();
      let extractedYear = "";
      const yearMatch = queryTitle.match(/[\(\[](\d{4})[\)\]]/);
      if (yearMatch) {
        extractedYear = yearMatch[1];
      }

      const isExplicitTmdbId = Boolean(targetTmdbId) && !/^(radarr_|sonarr_|jellyfin_)/.test(String(id));
      const directTitle = rawData ? ((type === "movie" ? rawData.title : rawData.name) || "") : "";
      const directOriginalTitle = rawData ? ((type === "movie" ? rawData.original_title : rawData.original_name) || "") : "";
      let matchesQuery = true;
      if (!rawData) {
        matchesQuery = false;
      } else if (!isExplicitTmdbId && queryTitle && (directTitle || directOriginalTitle)) {
        const qLower = cleanQueryTitle.toLowerCase();
        const candidates = [directTitle, directOriginalTitle].filter(Boolean).map((t: string) => t.toLowerCase());
        matchesQuery = candidates.some((dLower: string) => qLower === dLower || qLower.includes(dLower) || dLower.includes(qLower));
      }

      if (rawData && matchesQuery) {
        detailsData = rawData;
      } else if (cleanQueryTitle) {
        // ID mismatched or not a valid TMDB ID. Try searching TMDB by clean title and optional year.
        let searchParams = `&query=${encodeURIComponent(cleanQueryTitle)}&language=fr-FR`;
        if (extractedYear) {
          searchParams += type === "movie" ? `&year=${extractedYear}` : `&first_air_date_year=${extractedYear}`;
        }

        let searchRes = await fetchFromTMDB(`/search/${type}`, searchParams, db.settings).catch(() => null);

        // Fallback search without year if year-specific search yielded no results
        if ((!searchRes || !Array.isArray(searchRes.results) || searchRes.results.length === 0) && extractedYear) {
          searchRes = await fetchFromTMDB(`/search/${type}`, `&query=${encodeURIComponent(cleanQueryTitle)}&language=fr-FR`, db.settings).catch(() => null);
        }

        if (searchRes && Array.isArray(searchRes.results) && searchRes.results.length > 0) {
          const matchedItem = searchRes.results.find((r: any) => {
            const rTitle = (type === "movie" ? r.title : r.name) || "";
            const rOriginalTitle = (type === "movie" ? r.original_title : r.original_name) || "";
            const qLower = cleanQueryTitle.toLowerCase();
            return [rTitle, rOriginalTitle].filter(Boolean).some((t: string) => {
              const rLower = t.toLowerCase();
              return rLower === qLower || rLower.includes(qLower) || qLower.includes(rLower);
            });
          }) || searchRes.results[0];
          
          if (matchedItem && matchedItem.id) {
            detailsData = await fetchFromTMDB(`/${type}/${matchedItem.id}`, "&language=fr-FR&append_to_response=credits,keywords,images&include_image_language=null", db.settings).catch(() => null);
          }
        }
      }

      if (detailsData) {
        const targetId = detailsData.id || cleanId;

        // Reuse appended credits & keywords from the single TMDB call (fallback only if missing)
        const [creditsData, kwData, enData] = await Promise.all([
          detailsData.credits
            ? Promise.resolve(detailsData.credits)
            : fetchFromTMDB(`/${type}/${targetId}/credits`, "&language=fr-FR", db.settings).catch(() => null),
          detailsData.keywords
            ? Promise.resolve(detailsData.keywords)
            : fetchFromTMDB(`/${type}/${targetId}/keywords`, "", db.settings).catch(() => null),
          (!detailsData.tagline || !detailsData.overview)
            ? fetchFromTMDB(`/${type}/${targetId}`, "&language=en-US", db.settings).catch(() => null)
            : Promise.resolve(null)
        ]);

        if (creditsData && Array.isArray(creditsData.cast)) {
          cast = creditsData.cast.slice(0, 8).map((c: any) => c.name);
        }
        if (creditsData && Array.isArray(creditsData.crew)) {
          if (type === "movie") {
            const directors = Array.from(
              new Set(
                creditsData.crew
                  .filter((c: any) => c.job === "Director" && c.name)
                  .map((c: any) => String(c.name))
              )
            );
            if (directors.length > 0) creator = directors.join(", ");
          } else {
            const creatorObj = creditsData.crew.find((c: any) => c.job === "Executive Producer" || c.job === "Producer");
            if (creatorObj) creator = creatorObj.name;
          }
        }

        const rawKeywords = kwData ? (kwData.keywords || kwData.results || []) : [];
        if (Array.isArray(rawKeywords) && rawKeywords.length > 0) {
          tags = rawKeywords.slice(0, 15).map((k: any) => ({ id: k.id, name: k.name }));
        }

        if (enData && enData.tagline && !detailsData.tagline) {
          detailsData.tagline = enData.tagline;
        }
        if (enData && enData.overview && !detailsData.overview) {
          detailsData.overview = enData.overview;
        }

        // Fetch collection if movie belongs to one on TMDB
        if (type === "movie" && detailsData.belongs_to_collection) {
          const colObj = detailsData.belongs_to_collection;
          collection = {
            id: colObj.id,
            name: colObj.name,
            posterUrl: colObj.poster_path ? `https://image.tmdb.org/t/p/w500${colObj.poster_path}` : null,
            backdropUrl: colObj.backdrop_path ? `https://image.tmdb.org/t/p/w1280${colObj.backdrop_path}` : null
          };
        }
      } else {
        throw new Error("Mismatched TMDB title and no TMDB search result found.");
      }
    } catch (err: any) {
      console.warn(`Error or title mismatch fetching TMDB details for ${mediaId}:`, err.message || err);
      const fallbackItem = getSearchMediaCacheList().find((item: MediaItem) =>
        item.id === mediaId ||
        item.id === id ||
        (item.type === type && queryTitle && item.title.toLowerCase() === queryTitle.toLowerCase())
      ) ||
        (db.requests || []).find((r: MediaRequest) =>
          r.mediaId === mediaId ||
          r.mediaId === id ||
          (r.type === type && queryTitle && r.title.toLowerCase() === queryTitle.toLowerCase())
        );

      if (fallbackItem) {
        detailsData = {
          title: fallbackItem.title,
          name: fallbackItem.title,
          overview: fallbackItem.overview,
          release_date: fallbackItem.releaseDate,
          first_air_date: fallbackItem.releaseDate,
          vote_average: fallbackItem.rating,
          genres: (fallbackItem.genres || []).map((g: any) => ({ name: typeof g === "string" ? g : g?.name || "" })).filter((g: any) => g.name),
          seasons: fallbackItem.seasons ? fallbackItem.seasons.map((s: any) => ({
            season_number: s.seasonNumber || s.season_number || 1,
            name: s.name || `Saison ${s.seasonNumber || s.season_number || 1}`,
            episode_count: s.episodeCount || s.episode_count || 10,
            air_date: s.airDate
          })) : [
            { season_number: 1, name: "Saison 1", episode_count: 10 }
          ]
        };
        cast = fallbackItem.cast || [];
        creator = fallbackItem.creator || "";
      } else {
        return res.status(404).json({ error: "Média introuvable" });
      }
    }

  if (type === "tv" && detailsData.created_by && detailsData.created_by.length > 0) {
    creator = detailsData.created_by.map((c: any) => c.name).join(", ");
  }

  const title = type === "movie" ? detailsData.title : detailsData.name;
  const releaseDate = type === "movie" ? detailsData.release_date : detailsData.first_air_date;
  const posterUrl = detailsData.poster_path 
    ? `https://image.tmdb.org/t/p/w500${detailsData.poster_path}` 
    : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600";
  const pickBestBackdropPath = (data: any): string | null => {
    const backdrops = Array.isArray(data?.images?.backdrops) ? data.images.backdrops : [];
    if (backdrops.length === 0) return data?.backdrop_path || null;
    const textless = backdrops.filter((b: any) => !b.iso_639_1 && b.file_path && (Number(b.aspect_ratio) || 1.77) >= 1.5);
    const candidates = textless.length > 0 ? textless : backdrops.filter((b: any) => b.file_path);
    if (candidates.length === 0) return data?.backdrop_path || null;
    const score = (b: any) => {
      const voteScore = (Number(b.vote_average) || 0) * Math.log((Number(b.vote_count) || 0) + 1);
      const resBonus = (Number(b.width) || 0) >= 3000 ? 1.2 : (Number(b.width) || 0) >= 1920 ? 0.5 : 0;
      return voteScore + resBonus;
    };
    const best = [...candidates].sort((a, b) => score(b) - score(a))[0];
    return best?.file_path || data?.backdrop_path || null;
  };
  const bestBackdropPath = pickBestBackdropPath(detailsData);
  const backdropUrl = bestBackdropPath
    ? `https://image.tmdb.org/t/p/w1280${bestBackdropPath}`
    : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200";
  const genres = (detailsData.genres || []).map((g: any) => g.name);

  // Match only requests of the same media type, and prefer TMDB ID over title so a movie
  // and a TV show sharing a title or numeric ID never leak their status into each other.
  const existingTmdbId = detailsData?.id ? String(detailsData.id) : cleanId;
  const existingReq = db.requests.find((r: MediaRequest) => {
    if (r.type !== type) return false;
    if (r.mediaId === mediaId) return true;
    const rTmdb = String(r.tmdbId || "").trim();
    if (/^\d+$/.test(rTmdb) && /^\d+$/.test(existingTmdbId)) return rTmdb === existingTmdbId;
    return (r.title || "").toLowerCase() === (title || "").toLowerCase();
  });
  
  let status = "none";
  let progress = 0;

  let inJellyfin = false;
  let jItems: MediaItem[] = [];
  try {
    // Fast local SQLite catalog lookup (< 2ms instead of 7s live Jellyfin scan)
    const sqliteDB = await getSQLiteDB();
    jItems = type === "movie" ? dbGetMovies(sqliteDB, 3000, 0) : dbGetSeries(sqliteDB, 3000, 0);
    const targetTmdbNum = detailsData?.id ? String(detailsData.id) : cleanId;
    const matched = jItems.find((j) => {
      if (j.id === mediaId) return true;
      const jTmdb = String(j.tmdbId || "").trim();
      const hasBothNumericTmdb = /^\d+$/.test(jTmdb) && /^\d+$/.test(targetTmdbNum);
      if (hasBothNumericTmdb) return jTmdb === targetTmdbNum;
      return Boolean(j.title && title && j.title.toLowerCase() === title.toLowerCase());
    });
    if (matched) {
      const isTrulyAvailable =
        matched.status === "available" ||
        Boolean((matched as any).jellyfinId) ||
        String(matched.id || "").startsWith("jellyfin_");
      if (isTrulyAvailable) {
        inJellyfin = true;
        status = matched.status || "available";
        progress = status === "available" ? 100 : (matched.progress || 50);
      } else if (matched.status && matched.status !== "none") {
        // Monitored in Radarr/Sonarr without file yet (e.g. 'approved' or 'partially_available') — do NOT mark available!
        status = matched.status;
        progress = matched.progress || 0;
      }
    }
  } catch (jErr) {
    console.error("Jellyfin status cross-checking failed in details endpoint:", jErr);
  }

  if (!inJellyfin && status === "none" && existingReq) {
    status = existingReq.status;
    progress = existingReq.progress;
  }

  // Cross-reference with Radarr / Sonarr + Download Queue + Jellyfin episodes in PARALLEL
  let sonarrStats: any = null;
  let matchedSonarrSeries: any = null;
  let jEpCounts: Record<number, number> = {};

  if (type === "movie" && !inJellyfin) {
    try {
      const [radarrQueue, radarrMovies] = await Promise.all([
        fetchRadarrQueue(db.settings).catch(() => [] as any[]),
        fetchRadarrMovies(db.settings).catch(() => [] as any[]),
      ]);
      const cleanTmdbIdNum = parseInt(detailsData?.id ? String(detailsData.id) : cleanId, 10);
      const titleLower = (title || "").toLowerCase();

      // 1. Check active/stalled/errored download queue first
      const qMatch = radarrQueue.find((q: any) =>
        (!isNaN(cleanTmdbIdNum) && q.movie?.tmdbId === cleanTmdbIdNum) ||
        (q.movie?.title && q.movie.title.toLowerCase() === titleLower) ||
        (q.title && titleLower && q.title.toLowerCase().includes(titleLower))
      );
      if (qMatch && ((qMatch.sizeleft ?? 1) > 0 || isQueueItemErrored(qMatch))) {
        const size = qMatch.size || 0;
        const sizeleft = qMatch.sizeleft || 0;
        status = isQueueItemErrored(qMatch) ? "error" : "downloading";
        progress = size > 0 ? Math.round(((size - sizeleft) / size) * 100) : 0;
      } else {
        // 2. Check live Radarr movie status (hasFile vs monitored)
        const rMovie = radarrMovies.find((m: any) => {
          if (!isNaN(cleanTmdbIdNum) && m.tmdbId) return m.tmdbId === cleanTmdbIdNum;
          return Boolean(m.title && m.title.toLowerCase() === titleLower);
        });
        if (rMovie) {
          if (rMovie.hasFile) {
            status = "available";
            progress = 100;
          } else if (rMovie.monitored) {
            status = "approved";
            progress = 0;
          }
        }
      }
    } catch (rErr) {
      console.error("Radarr status check failed in details endpoint:", rErr);
    }
  } else if (type === "tv") {
    const needSeasons = Array.isArray(detailsData.seasons);
    const [sonarrSeries, fetchedEpCounts] = await Promise.all([
      fetchSonarrSeries(db.settings).catch((sErr) => {
        console.error("Sonarr status check failed in details endpoint:", sErr);
        return [] as any[];
      }),
      needSeasons && inJellyfin
        ? fetchJellyfinEpisodesForSeries(db.settings, title, detailsData?.id ? String(detailsData.id) : cleanId).catch((err) => {
            console.error("Failed to query Jellyfin episodes count:", err);
            return {} as Record<number, number>;
          })
        : Promise.resolve({} as Record<number, number>),
    ]);

    jEpCounts = fetchedEpCounts;
    const cleanIdNum = parseInt(cleanId);
    const sSeries = sonarrSeries.find((s: any) => {
      if (!isNaN(cleanIdNum) && s.tmdbId) {
        return s.tmdbId === cleanIdNum;
      }
      if (!isNaN(cleanIdNum) && s.tvdbId === cleanIdNum) return true;
      const tLower = (title || "").toLowerCase();
      const origLower = String(detailsData?.original_name || "").toLowerCase();
      const sTitleLower = (s.title || "").toLowerCase();
      const altMatch = Array.isArray(s.alternateTitles) && s.alternateTitles.some((a: any) => (a.title || "").toLowerCase() === tLower);
      return Boolean(
        (sTitleLower && tLower && sTitleLower === tLower) ||
        (sTitleLower && origLower && sTitleLower === origLower) ||
        altMatch
      );
    });
    if (sSeries) {
      matchedSonarrSeries = sSeries;
      sonarrStats = sSeries.statistics;
      const stats = sSeries.statistics || {};
      const isFullyAvailable = stats.totalEpisodeCount > 0
        ? stats.episodeFileCount >= stats.totalEpisodeCount
        : stats.percentOfEpisodes >= 100;
      const isPartial = stats.episodeFileCount > 0;
      if (isFullyAvailable) {
        status = "available";
        progress = 100;
      } else if (isPartial) {
        status = "partially_available";
        progress = Math.round(stats.percentOfEpisodes || 50);
      } else {
        status = "approved";
        progress = 0;
      }
    }
  }

  // Season-specific calculations if type is TV series
  let seasonsList: any[] = [];
  if (type === "tv" && Array.isArray(detailsData.seasons)) {

    let totalExpectedEpisodes = 0;
    let totalAvailableEpisodes = 0;

    seasonsList = detailsData.seasons.map((s: any) => {
      const sNum = s.season_number;
      const totalEpCount = s.episode_count || 0;
      const jCount = jEpCounts[sNum] || 0;
      const sonarrSeasonCount = matchedSonarrSeries?.seasons?.find((ss: any) => ss.seasonNumber === sNum)?.statistics?.episodeFileCount || 0;
      const effectiveEpCount = Math.max(jCount, sonarrSeasonCount);

      if (sNum > 0) {
        totalExpectedEpisodes += totalEpCount;
        totalAvailableEpisodes += Math.min(effectiveEpCount, totalEpCount > 0 ? totalEpCount : effectiveEpCount);
      }

      let seasonStatus = "none";
      if (totalEpCount > 0 && effectiveEpCount >= totalEpCount) {
        seasonStatus = "available";
      } else if (effectiveEpCount > 0) {
        seasonStatus = "partially_available";
      }

      // Check if there is an active request in DB for this season
      if (seasonStatus !== "available" && existingReq && existingReq.type === "tv") {
        const reqSeason = existingReq.seasons?.find((rs: any) => rs.seasonNumber === sNum);
        if (reqSeason) {
          seasonStatus = reqSeason.status;
        } else if (existingReq.seasonsSelected?.includes(sNum)) {
          seasonStatus = existingReq.status; // fall back to main request status
        }
      }

      return {
        seasonNumber: sNum,
        name: s.name || `Saison ${sNum}`,
        episodeCount: totalEpCount,
        jellyfinEpisodeCount: effectiveEpCount,
        status: seasonStatus,
        airDate: s.air_date,
        posterPath: s.poster_path ? `https://image.tmdb.org/t/p/w500${s.poster_path}` : null
      };
    });

    // Re-evaluate overall series status based on season & episode counts
    if (totalAvailableEpisodes > 0) {
      if (totalExpectedEpisodes > 0 && totalAvailableEpisodes >= totalExpectedEpisodes) {
        status = "available";
        progress = 100;
      } else {
        status = "partially_available";
        progress = totalExpectedEpisodes > 0 ? Math.round((totalAvailableEpisodes / totalExpectedEpisodes) * 100) : 50;
      }
    } else if (sonarrStats) {
      const stats = sonarrStats;
      const isFullyAvailable = stats.totalEpisodeCount > 0
        ? stats.episodeFileCount >= stats.totalEpisodeCount
        : stats.percentOfEpisodes >= 100;
      const isPartial = stats.episodeFileCount > 0;
      if (isFullyAvailable) {
        status = "available";
        progress = 100;
      } else if (isPartial) {
        status = "partially_available";
        progress = Math.round(stats.percentOfEpisodes || 50);
      }
    } else if (inJellyfin && status === "available") {
      const hasMissingSeason = seasonsList.some(s => s.seasonNumber > 0 && s.status !== "available");
      if (hasMissingSeason) {
        status = "partially_available";
        progress = 50;
      }
    }
  }

    const studios = Array.isArray(detailsData?.production_companies)
      ? detailsData.production_companies.map((p: any) => p.name).filter(Boolean)
      : [];

    const regionNames = (() => {
      try {
        return new Intl.DisplayNames([getRequestLang()], { type: "region" });
      } catch {
        return null;
      }
    })();
    const productionCountries = Array.isArray(detailsData?.production_countries)
      ? detailsData.production_countries
          .map((c: any) => {
            if (c?.iso_3166_1 && regionNames) {
              try {
                const localized = regionNames.of(String(c.iso_3166_1).toUpperCase());
                if (localized) return localized;
              } catch {
                // fallback to TMDB name
              }
            }
            return c?.name;
          })
          .filter(Boolean)
      : [];

    const originalTitle = detailsData?.original_title || detailsData?.original_name || title;
    const originalLanguage = detailsData?.original_language || "fr";
    const productionStatus = detailsData?.status || "Released";
    const runtime =
      detailsData?.runtime ||
      (Array.isArray(detailsData?.episode_run_time) && detailsData.episode_run_time.length > 0 ? detailsData.episode_run_time[0] : undefined) ||
      detailsData?.last_episode_to_air?.runtime ||
      detailsData?.next_episode_to_air?.runtime ||
      undefined;
    const networks = Array.isArray(detailsData?.networks) 
      ? detailsData.networks.map((n: any) => n.name).join(", ") 
      : (typeof detailsData?.networks === 'string' ? detailsData.networks : undefined);

    const responsePayload = {
      id: mediaId,
      tmdbId: detailsData?.id ? String(detailsData.id) : String(cleanId),
      title: title || "Titre inconnu",
      type: type,
      tagline: detailsData.tagline || undefined,
      overview: detailsData.overview || "Aucun synopsis disponible.",
      releaseDate: releaseDate || "2024-01-01",
      rating: detailsData.vote_average || 0,
      genres: genres.length > 0 ? genres : [type === "movie" ? "Film" : "Série"],
      posterUrl,
      backdropUrl,
      cast: cast.length > 0 ? cast : ["Acteur Inconnu"],
      creator,
      status,
      progress,
      tags,
      collection,
      studios,
      productionCountries,
      originalTitle,
      originalLanguage,
      productionStatus,
      runtime,
      networks,
      seasons: seasonsList.length > 0 ? seasonsList : undefined,
      autoRequestNewSeasons: existingReq?.autoRequestNewSeasons || false
    };

    tmdbCacheStore.set(detailsCacheKey, responsePayload, 60000);
    res.json(responsePayload);

  } catch (err) {
    console.error("Error in /api/media/details:", err);
    res.status(500).json({ error: "Erreur serveur lors de la récupération des détails" });
  }
});

// Get Media Credits (Cast and Crew)
app.get("/api/media/credits", async (req, res) => {
  const { type, id } = req.query;
  if (!type || !id) {
    return res.status(400).json({ error: "Type et ID requis" });
  }

  const rawIdStr = String(id);
  const db = getDB();

  let cleanId = rawIdStr
    .replace(/^movie_/, "")
    .replace(/^tv_/, "")
    .replace(/^jellyfin_/, "")
    .replace(/^radarr_/, "")
    .replace(/^sonarr_/, "");

  if (!/^\d+$/.test(cleanId)) {
    const sqliteDB = await getSQLiteDB();
    const sqliteList = type === "movie" ? dbGetMovies(sqliteDB, 500, 0) : dbGetSeries(sqliteDB, 500, 0);
    const matchedStored =
      (db.requests || []).find((r: any) => r.mediaId === id || r.mediaId === rawIdStr || r.id === id) ||
      getSearchMediaCacheList().find((m: any) => m.id === id || m.id === rawIdStr) ||
      sqliteList.find((m: any) => m.id === id || m.id === rawIdStr || m.id === `jellyfin_${cleanId}`);
    if (matchedStored && matchedStored.tmdbId && /^\d+$/.test(String(matchedStored.tmdbId))) {
      cleanId = String(matchedStored.tmdbId);
    } else if (matchedStored && matchedStored.title) {
      const cleanTitle = String(matchedStored.title).replace(/\s*[\(\[]\d{4}[\)\]]\s*$/g, "").trim();
      const searchRes = await fetchFromTMDB(`/search/${type}`, `&query=${encodeURIComponent(cleanTitle)}&language=fr-FR`, db.settings).catch(() => null);
      if (searchRes && Array.isArray(searchRes.results) && searchRes.results.length > 0) {
        cleanId = String(searchRes.results[0].id);
      }
    }
  }

  if (!/^\d+$/.test(cleanId)) {
    return res.json({ cast: [], crew: [] });
  }

  const cacheKey = `credits_${type}_${cleanId}`;
  const cached = getCachedTMDB(cacheKey);
  if (cached) return res.json(cached);

  try {
    const creditsData = await fetchFromTMDB(`/${type}/${cleanId}/credits`, "&language=fr-FR", db.settings);

    let cast: any[] = [];
    if (creditsData && Array.isArray(creditsData.cast)) {
      cast = creditsData.cast
        .sort((a: any, b: any) => (a.order ?? 999) - (b.order ?? 999))
        .slice(0, 20)
        .map((c: any) => ({
          id: c.id,
          name: c.name,
          character: c.character || (Array.isArray(c.roles) && c.roles[0]?.character) || "",
          profileUrl: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : null,
          order: c.order ?? 0
        }));
    }

    let crew: any[] = [];
    if (creditsData && Array.isArray(creditsData.crew)) {
      crew = creditsData.crew.slice(0, 15).map((c: any) => ({
        id: c.id,
        name: c.name,
        job: c.job,
        department: c.department,
        profileUrl: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : null
      }));
    }

    const result = { cast, crew };
    setCachedTMDB(cacheKey, result);
    return res.json(result);
  } catch (err: any) {
    console.warn(`Could not fetch credits for ${type} ${cleanId}:`, err?.message || err);
    return res.json({ cast: [], crew: [] });
  }
});

// Get Official YouTube Trailers from TMDB (FR preferred, EN fallback)
app.get("/api/media/trailer", async (req, res) => {
  const { type, id, title } = req.query;
  const mediaType = type === "tv" ? "tv" : "movie";
  const rawIdStr = String(id || "");
  const db = getDB();

  let cleanId = rawIdStr
    .replace(/^movie_/, "")
    .replace(/^tv_/, "")
    .replace(/^jellyfin_/, "")
    .replace(/^radarr_/, "")
    .replace(/^sonarr_/, "");

  try {
    if (!/^\d+$/.test(cleanId)) {
      const sqliteDB = await getSQLiteDB();
      const sqliteList = mediaType === "movie" ? dbGetMovies(sqliteDB, 500, 0) : dbGetSeries(sqliteDB, 500, 0);
      const matchedStored =
        (db.requests || []).find((r: any) => r.mediaId === rawIdStr || r.id === rawIdStr) ||
        sqliteList.find((m: any) => m.id === rawIdStr || m.id === `jellyfin_${cleanId}`);
      if (matchedStored?.tmdbId && /^\d+$/.test(String(matchedStored.tmdbId))) {
        cleanId = String(matchedStored.tmdbId);
      } else {
        const searchTitle = String(title || matchedStored?.title || "")
          .replace(/\s*[\(\[]\d{4}[\)\]]\s*$/g, "")
          .trim();
        if (searchTitle) {
          const searchRes = await fetchFromTMDB(
            `/search/${mediaType}`,
            `&query=${encodeURIComponent(searchTitle)}&language=fr-FR`,
            db.settings
          ).catch(() => null);
          if (searchRes?.results?.length > 0) {
            cleanId = String(searchRes.results[0].id);
          }
        }
      }
    }

    if (!/^\d+$/.test(cleanId)) {
      return res.json({ key: null, videos: [] });
    }

    const cacheKey = `trailer_v3_${mediaType}_${cleanId}`;
    const cached = getCachedTMDB(cacheKey);
    if (cached) return res.json(cached);

    const [frData, enData] = await Promise.all([
      fetchFromTMDB(`/${mediaType}/${cleanId}/videos`, `&language=fr-FR`, db.settings).catch(() => null),
      fetchFromTMDB(`/${mediaType}/${cleanId}/videos`, `&language=en-US`, db.settings).catch(() => null),
    ]);

    const scoreVideo = (v: any, lang: "fr" | "en") => {
      let score = 0;
      const titleLower = String(v.name || "").toLowerCase();
      const size = Number(v.size || 0);
      const isVF = /\b(vf|vff|vfq|version fran[çc]aise|doubl[ée]e?)\b/i.test(titleLower);
      const isVOST = /\b(vost|vostfr|sous[- ]?titr[ée]e?|vo)\b/i.test(titleLower);

      if (lang === "fr") {
        score += 60;
        if (isVF && !isVOST) score += 45; // Strongly prefer French audio (VF)
        else if (!isVOST) score += 20;    // Neutral French title (often VF)
        else score -= 15;                 // Demote VOST/VOSTFR below VF
      }
      if (size >= 1080) score += 25;      // Strongly prefer 1080p / 4K HD
      else if (size >= 720) score += 10;
      else if (size > 0 && size < 720) score -= 20;

      if (v.type === "Trailer") score += 30;
      else if (v.type === "Teaser") score += 15;
      if (v.official) score += 20;
      return score;
    };

    const seenKeys = new Set<string>();
    const combined: Array<{ key: string; name: string; type: string; language: "fr" | "en"; official: boolean; size: number; score: number }> = [];

    const pushList = (list: any[] | undefined, lang: "fr" | "en") => {
      if (!Array.isArray(list)) return;
      for (const v of list) {
        if (v?.site === "YouTube" && v?.key && !seenKeys.has(v.key)) {
          if (["Trailer", "Teaser", "Clip"].includes(v.type)) {
            seenKeys.add(v.key);
            combined.push({
              key: v.key,
              name: v.name || "Bande-annonce",
              type: v.type,
              language: lang,
              official: Boolean(v.official),
              size: Number(v.size || 0),
              score: scoreVideo(v, lang),
            });
          }
        }
      }
    };

    pushList(frData?.results, "fr");
    pushList(enData?.results, "en");

    combined.sort((a, b) => b.score - a.score);
    const videos = combined.slice(0, 6).map(({ score, ...rest }) => rest);
    const result = {
      key: videos[0]?.key || null,
      name: videos[0]?.name || null,
      language: videos[0]?.language || null,
      videos,
    };

    setCachedTMDB(cacheKey, result);
    return res.json(result);
  } catch (err: any) {
    console.warn(`Could not fetch trailer for ${mediaType} ${cleanId}:`, err?.message || err);
    return res.json({ key: null, videos: [] });
  }
});

// Get Person Details
app.get("/api/person/:personId", async (req, res) => {
  const { personId } = req.params;
  const cleanId = parseInt(personId);
  if (isNaN(cleanId)) return res.status(400).json({ error: "ID personne invalide" });

  const cacheKey = `person_${cleanId}`;
  const cached = getCachedTMDB(cacheKey);
  if (cached) return res.json(cached);

  try {
    const db = getDB();
    let person = await fetchFromTMDB(`/person/${cleanId}`, "&language=fr-FR", db.settings);

    if (person && (!person.biography || person.biography.trim() === "")) {
      try {
        const enPerson = await fetchFromTMDB(`/person/${cleanId}`, "&language=en-US", db.settings);
        if (enPerson && enPerson.biography) {
          person.biography = enPerson.biography;
        }
      } catch (e) {
        // ignore fallback error
      }
    }

    if (!person || !person.id) {
      return res.status(404).json({ error: "Personne non trouvée" });
    }

    const result = {
      id: person.id,
      name: person.name,
      biography: person.biography || "Aucune biographie disponible.",
      birthday: person.birthday || null,
      deathday: person.deathday || null,
      placeOfBirth: person.place_of_birth || null,
      profileUrl: person.profile_path ? `https://image.tmdb.org/t/p/w500${person.profile_path}` : null,
      imdbId: person.imdb_id || null,
      tmdbId: person.id,
      alsoKnownAs: person.also_known_as || [],
      homepage: person.homepage || null
    };

    setCachedTMDB(cacheKey, result);
    return res.json(result);
  } catch (err: any) {
    console.error(`Error fetching person details for ${cleanId}:`, err);
    return res.status(500).json({ error: "Impossible de récupérer les détails de l'acteur" });
  }
});

// Get Person Combined Credits (Appearances in Movies & Series)
app.get("/api/person/:personId/combined_credits", async (req, res) => {
  const { personId } = req.params;
  const cleanId = parseInt(personId);
  if (isNaN(cleanId)) return res.status(400).json({ error: "ID personne invalide" });

  try {
    const db = getDB();
    const cacheKey = `person_credits_raw_v2_${cleanId}`;
    let items: any[] | null = getCachedTMDB(cacheKey);

    if (!items) {
      const creditsData = await fetchFromTMDB(`/person/${cleanId}/combined_credits`, "&language=fr-FR", db.settings);
      items = [];

      if (creditsData && Array.isArray(creditsData.cast)) {
        const seen = new Set<string>();
        // Exclude TV Talk shows (10767), News (10763), Reality (10764) and "Self / Guest" appearances
        const EXCLUDED_TV_GENRES = new Set([10767, 10763, 10764]);
        const SELF_ROLE_REGEX = /^(self|himself|herself|themselves|guest|panelist|host|presenter|co-host|interviewee|contestant|participant)(\s*[-–—(,/].*)?$/i;

        items = creditsData.cast
          .filter((c: any) => (c.media_type === "movie" || c.media_type === "tv") && c.poster_path)
          .filter((c: any) => {
            if (c.media_type === "tv") {
              const gids: number[] = Array.isArray(c.genre_ids) ? c.genre_ids : [];
              if (gids.some((gid) => EXCLUDED_TV_GENRES.has(gid))) return false;
              const charTrimmed = String(c.character || "").trim();
              if (charTrimmed && SELF_ROLE_REGEX.test(charTrimmed)) return false;
            }
            return true;
          })
          .filter((c: any) => {
            const key = `${c.media_type}_${c.id}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .map((item: any) => {
            const isMovie = item.media_type === "movie";
            const releaseDate = isMovie ? item.release_date : item.first_air_date;
            return {
              id: `${item.media_type}_${item.id}`,
              tmdbId: item.id,
              title: (isMovie ? item.title : item.name) || "Titre inconnu",
              type: item.media_type as 'movie' | 'tv',
              character: item.character || "",
              overview: item.overview || "",
              releaseDate: releaseDate || "2024-01-01",
              rating: item.vote_average || 0,
              popularity: item.popularity || 0,
              genres: (item.genre_ids || []).map((gid: number) => TMDB_GENRES_MAP[gid]).filter(Boolean),
              posterUrl: `https://image.tmdb.org/t/p/w500${item.poster_path}`,
              backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "",
              cast: [],
              creator: "",
              status: "none" as const
            };
          })
          .sort((a: any, b: any) => (b.popularity || 0) - (a.popularity || 0));
      }

      setCachedTMDB(cacheKey, items, 1800000);
    }

    // Always cross-reference fresh statuses so badges are never stale
    const crossReferenced = await crossReferenceWithJellyfinAndRequests(items || [], db.settings, db);
    return res.json({ cast: crossReferenced });
  } catch (err: any) {
    console.error(`Error fetching combined credits for person ${cleanId}:`, err);
    return res.json({ cast: [] });
  }
});

// Get TMDB Collection / Saga Details
app.get("/api/collection/:id", async (req, res) => {
  const { id } = req.params;
  const db = getDB();
  const collectionId = parseInt(id);

  if (isNaN(collectionId)) {
    return res.status(400).json({ error: "ID de collection invalide" });
  }

  try {
    const tmdbCacheKey = `collection_tmdb_${collectionId}`;
    let cachedBundle = getCachedTMDB(tmdbCacheKey) as { tmdbData: any; dedupedRecs: any[] } | null;

    if (!cachedBundle) {
      const tmdbData = await fetchFromTMDB(`/collection/${collectionId}`, "&language=fr-FR", db.settings);
      if (!tmdbData || !tmdbData.id) {
        return res.status(404).json({ error: "Collection non trouvée" });
      }

      const rawParts = Array.isArray(tmdbData.parts) ? tmdbData.parts : [];
      rawParts.sort((a: any, b: any) => (a.release_date || "9999-99-99").localeCompare(b.release_date || "9999-99-99"));

      const sampleMovieIds = Array.from(new Set([
        rawParts[0]?.id,
        rawParts[1]?.id,
        rawParts[rawParts.length - 1]?.id
      ])).filter(Boolean).slice(0, 2);

      const recResponses = await Promise.all(
        sampleMovieIds.flatMap((mId) => [
          fetchFromTMDB(`/movie/${mId}/recommendations`, "&language=fr-FR", db.settings).catch(() => null),
          fetchFromTMDB(`/movie/${mId}/similar`, "&language=fr-FR", db.settings).catch(() => null)
        ])
      );

      const rawRecList: any[] = [];
      for (const r of recResponses) {
        if (r && Array.isArray(r.results)) rawRecList.push(...r.results);
      }

      const collectionMovieIds = new Set(rawParts.map((p: any) => Number(p.id)));
      const collectionTitles = new Set(rawParts.map((p: any) => (p.title || "").toLowerCase()));
      const seenIds = new Set<number>();
      const dedupedRecs: any[] = [];

      for (const item of rawRecList) {
        if (!item || !item.id) continue;
        const itemId = Number(item.id);
        const itemTitle = (item.title || item.name || "").toLowerCase();
        if (seenIds.has(itemId) || collectionMovieIds.has(itemId) || collectionTitles.has(itemTitle)) continue;
        seenIds.add(itemId);
        dedupedRecs.push(item);
      }

      dedupedRecs.sort((a, b) => (b.popularity || b.vote_average || 0) - (a.popularity || a.vote_average || 0));
      cachedBundle = { tmdbData, dedupedRecs: dedupedRecs.slice(0, 10) };
      setCachedTMDB(tmdbCacheKey, cachedBundle, 1800000);
    }

    const { tmdbData, dedupedRecs } = cachedBundle;
    const rawParts = Array.isArray(tmdbData.parts) ? tmdbData.parts : [];

    const baseParts: MediaItem[] = rawParts.map((m: any) => ({
      id: `movie_${m.id}`,
      tmdbId: m.id,
      title: m.title || "Titre inconnu",
      type: "movie",
      overview: m.overview || "Aucun synopsis disponible.",
      releaseDate: m.release_date || "",
      rating: m.vote_average || 7.0,
      genres: ["Film"],
      posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
      backdropUrl: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : "",
      cast: [],
      creator: "",
      status: "none"
    }));

    const baseRecs: MediaItem[] = dedupedRecs.map((item: any) => {
      const isTv = item.media_type === "tv" || (!item.title && !!item.name) || !!item.first_air_date;
      const mType: 'movie' | 'tv' = isTv ? 'tv' : 'movie';
      return {
        id: `${mType}_${item.id}`,
        tmdbId: String(item.id),
        title: item.title || item.name || "Titre inconnu",
        type: mType,
        overview: item.overview || "Aucun synopsis disponible.",
        releaseDate: item.release_date || item.first_air_date || "",
        rating: item.vote_average || 7.0,
        genres: [mType === 'movie' ? 'Film' : 'Série'],
        posterUrl: item.poster_path ? `https://image.tmdb.org/t/p/w500${item.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
        backdropUrl: item.backdrop_path ? `https://image.tmdb.org/t/p/w1280${item.backdrop_path}` : "",
        cast: [],
        creator: "",
        status: "none"
      };
    });

    const [parts, recommendations] = await Promise.all([
      crossReferenceWithJellyfinAndRequests(baseParts, db.settings, db),
      crossReferenceWithJellyfinAndRequests(baseRecs, db.settings, db)
    ]);

    const availableCount = parts.filter((p) => p.status === "available").length;
    const requestedOrPendingCount = parts.filter((p) =>
      Boolean(p.status && ["pending", "requested", "approved", "downloading"].includes(p.status))
    ).length;

    let collectionStatus: 'available' | 'partially_available' | 'not_available' = "not_available";
    if (parts.length > 0) {
      if (availableCount === parts.length) {
        collectionStatus = "available";
      } else if (availableCount > 0 || requestedOrPendingCount > 0) {
        collectionStatus = "partially_available";
      }
    }

    res.json({
      id: tmdbData.id || collectionId,
      name: tmdbData.name || "Collection",
      overview: tmdbData.overview || "Aucun synopsis disponible.",
      posterUrl: tmdbData.poster_path ? `https://image.tmdb.org/t/p/w500${tmdbData.poster_path}` : null,
      backdropUrl: tmdbData.backdrop_path ? `https://image.tmdb.org/t/p/w1280${tmdbData.backdrop_path}` : null,
      status: collectionStatus,
      parts,
      recommendations
    });
  } catch (err: any) {
    console.error(`Error fetching collection ${collectionId}:`, err);
    res.status(500).json({ error: "Erreur lors de la récupération de la collection TMDB" });
  }
});

// Get Season Episodes details for TV series
app.get("/api/media/tv/:id/season/:seasonNumber", async (req, res) => {
  const { id, seasonNumber } = req.params;
  const db = getDB();
  const cleanId = String(id).replace("tv_", "").replace("movie_", "").replace("jellyfin_", "");
  const parsedSeason = parseInt(seasonNumber, 10);
  const sNum = Number.isNaN(parsedSeason) ? 1 : parsedSeason;
  const title = req.query.title ? String(req.query.title).trim() : "";

  try {
    let seasonData: any = null;
    let episodesList: any[] = [];
    let tmdbTvId = cleanId;

    // If cleanId is non-numeric, attempt title search to get real TMDB ID
    if (!/^\d+$/.test(tmdbTvId) && title) {
      try {
        const searchRes = await fetchFromTMDB(`/search/tv`, `&query=${encodeURIComponent(title)}&language=fr-FR`, db.settings);
        if (searchRes && Array.isArray(searchRes.results) && searchRes.results.length > 0) {
          const matched = searchRes.results.find((r: any) => 
            (r.name || "").toLowerCase() === title.toLowerCase() ||
            (r.name || "").toLowerCase().includes(title.toLowerCase()) ||
            title.toLowerCase().includes((r.name || "").toLowerCase())
          ) || searchRes.results[0];
          if (matched && matched.id) {
            tmdbTvId = String(matched.id);
          }
        }
      } catch (e) {
        // ignore
      }
    }

    // 1. Try TMDB API first if tmdbTvId is digits
    if (/^\d+$/.test(tmdbTvId)) {
      try {
        seasonData = await fetchFromTMDB(`/tv/${tmdbTvId}/season/${sNum}`, "&language=fr-FR", db.settings);
        if (seasonData && Array.isArray(seasonData.episodes) && seasonData.episodes.length > 0) {
          episodesList = seasonData.episodes.map((ep: any) => ({
            episodeNumber: ep.episode_number,
            seasonNumber: sNum,
            name: ep.name || (ep.episode_number === 1 ? "Pilote" : `Épisode ${ep.episode_number}`),
            overview: ep.overview || "",
            airDate: ep.air_date || null,
            stillPath: ep.still_path ? `https://image.tmdb.org/t/p/w500${ep.still_path}` : null,
            voteAverage: ep.vote_average || 0
          }));
        }
      } catch (tmdbErr) {
        // ignore fallback errors
      }
    }

    // 2. Fallback to customMedia / DB requests / fallback generator if no TMDB episodes
    if (episodesList.length === 0) {
      const fallbackItem = getSearchMediaCacheList().find((m: any) => m.id === `tv_${cleanId}` || m.id === id || (title && m.title.toLowerCase() === title.toLowerCase())) ||
        (db.requests || []).find((r: any) => r.mediaId === `tv_${cleanId}` || r.mediaId === id || (title && r.title.toLowerCase() === title.toLowerCase()));

      const epCount = fallbackItem?.seasons?.find((s: any) => (s.seasonNumber || s.season_number) === sNum)?.episodeCount || 10;
      const releaseDate = fallbackItem?.releaseDate || "2026-07-26";
      const baseDate = new Date(releaseDate);

      episodesList = Array.from({ length: epCount }, (_, i) => {
        const epNum = i + 1;
        const epDate = new Date(baseDate.getTime() + (i * 7 * 24 * 60 * 60 * 1000));
        const airDateStr = epDate.toISOString().split("T")[0];
        
        let overview = "";
        let stillPath = null;
        if (epNum === 1) {
          overview = fallbackItem?.overview || "Le Président Andre Curtis se lance dans une course contre la CIA pour récupérer un enregistrement secret. Cette course l'amène à découvrir d'autres secrets majeurs.";
          stillPath = fallbackItem?.backdropUrl || fallbackItem?.posterUrl || "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600";
        }

        return {
          episodeNumber: epNum,
          seasonNumber: sNum,
          name: epNum === 1 ? "Pilote" : `Épisode ${epNum}`,
          overview,
          airDate: airDateStr,
          stillPath,
          voteAverage: 8.0
        };
      });
    }

    // 3. Cross-reference episode file availability with Sonarr + Jellyfin
    let sonarrEpisodes: any[] = [];
    const jellyfinAvailableEps = new Set<number>();
    const cleanIdNum = parseInt(tmdbTvId, 10);

    await Promise.all([
      (async () => {
        if (!db.settings.sonarrEnabled) return;
        try {
          const sonarrSeries = await fetchSonarrSeries(db.settings);
          const sSeries = sonarrSeries.find((s: any) => {
            if (!isNaN(cleanIdNum) && s.tmdbId) return s.tmdbId === cleanIdNum;
            if (!isNaN(cleanIdNum) && s.tvdbId === cleanIdNum) return true;
            return Boolean(s.title && title && s.title.toLowerCase() === title.toLowerCase());
          });
          if (sSeries && sSeries.id) {
            const epRes = await fetch(`${db.settings.sonarrUrl.replace(/\/$/, '')}/api/v3/episode?seriesId=${sSeries.id}&seasonNumber=${sNum}`, {
              headers: { "X-Api-Key": db.settings.sonarrApiKey || "" },
              signal: AbortSignal.timeout(5000)
            });
            if (epRes.ok) {
              sonarrEpisodes = await epRes.json();
            }
          }
        } catch (sErr) {
          console.warn("Error fetching Sonarr episode files:", sErr);
        }
      })(),
      (async () => {
        if (!db.settings.jellyfinEnabled || !db.settings.jellyfinUrl || !db.settings.jellyfinApiKey) return;
        try {
          const sqliteDB = await getSQLiteDB();
          const allSeries = dbGetSeries(sqliteDB, 5000, 0);
          const localSeries = allSeries.find((s: any) =>
            (!isNaN(cleanIdNum) && String(s.tmdbId) === String(cleanIdNum)) ||
            (title && s.title && s.title.toLowerCase() === title.toLowerCase())
          );
          const jfSeriesId = (localSeries as any)?.jellyfinId ||
            (localSeries?.id?.startsWith("jellyfin_") ? localSeries.id.replace("jellyfin_", "") : null);
          if (jfSeriesId) {
            const jUrl = `${db.settings.jellyfinUrl.replace(/\/$/, '')}/Shows/${encodeURIComponent(jfSeriesId)}/Episodes?Season=${sNum}&Fields=Path`;
            const jRes = await fetch(jUrl, {
              headers: buildJellyfinHeaders(db.settings.jellyfinApiKey),
              signal: AbortSignal.timeout(5000)
            });
            if (jRes.ok) {
              const jData = await jRes.json();
              for (const jEp of (jData?.Items || [])) {
                if (typeof jEp.IndexNumber === "number") {
                  jellyfinAvailableEps.add(jEp.IndexNumber);
                }
              }
            }
          }
        } catch {
          // ignore Jellyfin episode lookup error
        }
      })()
    ]);

    const hasSonarrData = sonarrEpisodes.length > 0;

    episodesList = episodesList.map((ep) => {
      let hasFile = jellyfinAvailableEps.has(ep.episodeNumber);
      if (hasSonarrData) {
        const sEp = sonarrEpisodes.find((se: any) => se.episodeNumber === ep.episodeNumber);
        if (sEp) {
          if (sEp.hasFile) hasFile = true;
          if (!ep.overview && sEp.overview) ep.overview = sEp.overview;
          if (!ep.airDate && sEp.airDate) ep.airDate = sEp.airDate;
        }
      }

      return {
        ...ep,
        hasFile,
        available: hasFile
      };
    });

    res.json({
      seasonNumber: sNum,
      episodes: episodesList
    });
  } catch (err) {
    console.error("Error fetching season episodes:", err);
    res.status(500).json({ error: "Erreur lors de la récupération des épisodes" });
  }
});

// Get Similar / Recommended Media for a specific title (with cross-referenced status)
app.get("/api/media/similar", async (req, res) => {
  const { type, id, title } = req.query;
  const pageNum = parseInt(String(req.query.page || "1")) || 1;
  const db = getDB();
  const mediaType = type === "tv" ? "tv" : "movie";
  const cleanId = String(id || "").replace("movie_", "").replace("tv_", "").replace("jellyfin_", "");

  const cacheKey = `similar_${mediaType}_${cleanId}_${pageNum}`;
  const cached = getCachedTMDB(cacheKey);
  if (cached) {
    return res.json(cached);
  }

  try {
    let rawItems: MediaItem[] = [];
    let totalPages = 1;

    if (cleanId && !isNaN(parseInt(cleanId))) {
      try {
        // Fetch recommendations and similar in parallel for maximum speed
        const [recRes, simRes] = await Promise.all([
          fetchFromTMDB(`/${mediaType}/${cleanId}/recommendations`, `&language=fr-FR&page=${pageNum}`, db.settings).catch(() => null),
          fetchFromTMDB(`/${mediaType}/${cleanId}/similar`, `&language=fr-FR&page=${pageNum}`, db.settings).catch(() => null)
        ]);

        const mapItem = (m: any) => ({
          id: `${mediaType}_${m.id}`,
          title: mediaType === "movie" ? m.title : m.name,
          type: mediaType as 'movie' | 'tv',
          overview: m.overview || "Aucun synopsis disponible.",
          releaseDate: mediaType === "movie" ? m.release_date : m.first_air_date,
          rating: m.vote_average || 7.0,
          genres: m.genre_ids ? [mediaType === "movie" ? "Film" : "Série"] : ["Média"],
          posterUrl: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : "https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=600",
          backdropUrl: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1200",
          cast: [],
          creator: "",
          status: "none" as const
        });

        if (recRes) {
          if (recRes.total_pages) totalPages = recRes.total_pages;
          if (Array.isArray(recRes.results)) {
            rawItems = recRes.results.filter((m: any) => Boolean(m.poster_path)).map(mapItem).slice(0, 20);
          }
        }

        // Only backfill from TMDB /similar when /recommendations returned fewer than 20 relevant titles
        if (rawItems.length < 20 && simRes) {
          if (simRes.total_pages && simRes.total_pages > totalPages) totalPages = simRes.total_pages;
          if (Array.isArray(simRes.results)) {
            const existingIds = new Set(rawItems.map(i => i.id));
            for (const m of simRes.results) {
              if (rawItems.length >= 20) break;
              if (!m.poster_path) continue;
              const item = mapItem(m);
              if (!existingIds.has(item.id)) {
                rawItems.push(item);
                existingIds.add(item.id);
              }
            }
          }
        }
      } catch (tmdbErr) {
        console.warn("Failed to fetch recommendations/similar from TMDB:", tmdbErr);
      }
    }

    // Fallback if rawItems is empty: grab from popular movies or series excluding current title
    if (rawItems.length === 0) {
      const fallbackList = mediaType === "movie" 
        ? await fetchTMDBPopularMovies(db.settings, pageNum) 
        : await fetchTMDBPopularSeries(db.settings, pageNum);
      rawItems = fallbackList.filter(m => m.id !== `${mediaType}_${cleanId}` && m.title.toLowerCase() !== String(title || "").toLowerCase());
    }

    // Cross reference ALL items with Jellyfin library, Radarr/Sonarr & DB requests!
    const validatedResults = await crossReferenceWithJellyfinAndRequests(rawItems, db.settings, db);
    const cappedTotalPages = validatedResults.length < 15 ? pageNum : Math.min(totalPages || 1, 10);
    const resultResponse = { page: pageNum, total_pages: cappedTotalPages, results: validatedResults };

    setCachedTMDB(cacheKey, resultResponse, 1800000);
    res.json(resultResponse);
  } catch (err) {
    console.error("Error in /api/media/similar:", err);
    res.json({ page: pageNum, total_pages: 1, results: [] });
  }
});

// Helper to format bytes to human readable disk space in French
function formatFolderBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || isNaN(bytes) || bytes <= 0) return "";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1000) {
    const tb = gb / 1024;
    return `${tb.toFixed(1)} To libre`;
  }
  return `${gb.toFixed(1)} Go libre`;
}

// Get available root folders for Radarr (movies) and Sonarr (series) with available disk space
app.get("/api/media/rootfolders", requireAuth, async (req, res) => {
  const db = getDB();

  interface RootFolderDetail {
    path: string;
    freeSpace?: number;
    totalSpace?: number;
    freeSpaceFormatted: string;
  }

  const movieRootFolders: RootFolderDetail[] = [];
  const tvRootFolders: RootFolderDetail[] = [];

  // 1. Try to fetch live root folders from Radarr first (no fake defaults mixed in)
  if (db.settings.radarrEnabled) {
    try {
      const radarrClient = createRadarrClient(db.settings);
      if (radarrClient) {
        const res = await radarrClient.getRootFolders();
        if (res.ok && Array.isArray(res.data)) {
          res.data.forEach((f: any) => {
            if (f.path && !movieRootFolders.some(m => m.path.toLowerCase() === f.path.toLowerCase())) {
              movieRootFolders.push({
                path: f.path,
                freeSpace: f.freeSpace || undefined,
                totalSpace: f.totalSpace || undefined,
                freeSpaceFormatted: formatFolderBytes(f.freeSpace) || "Espace suffisant"
              });
            }
          });
        }
      }
    } catch (err) {
      console.warn("Failed to fetch live Radarr root folders:", err);
    }
  }

  // 2. Try to fetch live root folders from Sonarr first (no fake defaults mixed in)
  if (db.settings.sonarrEnabled) {
    try {
      const sonarrClient = createSonarrClient(db.settings);
      if (sonarrClient) {
        const res = await sonarrClient.getRootFolders();
        if (res.ok && Array.isArray(res.data)) {
          res.data.forEach((f: any) => {
            if (f.path && !tvRootFolders.some(t => t.path.toLowerCase() === f.path.toLowerCase())) {
              tvRootFolders.push({
                path: f.path,
                freeSpace: f.freeSpace || undefined,
                totalSpace: f.totalSpace || undefined,
                freeSpaceFormatted: formatFolderBytes(f.freeSpace) || "Espace suffisant"
              });
            }
          });
        }
      }
    } catch (err) {
      console.warn("Failed to fetch live Sonarr root folders:", err);
    }
  }

  // 3. Fallback only if live Radarr/Sonarr returned no folders
  if (movieRootFolders.length === 0) {
    const radarrEnvRoot = process.env.RADARR_MEDIA_ROOT || "/media/movies";
    movieRootFolders.push({ path: radarrEnvRoot, freeSpaceFormatted: "" });
  }
  if (tvRootFolders.length === 0) {
    const sonarrEnvRoot = process.env.SONARR_MEDIA_ROOT || "/media/tv";
    tvRootFolders.push({ path: sonarrEnvRoot, freeSpaceFormatted: "" });
  }

  const movieFolders = movieRootFolders.map(f => f.path);
  const tvFolders = tvRootFolders.map(f => f.path);

  res.json({
    movieFolders,
    tvFolders,
    movieRootFolders,
    tvRootFolders
  });
});

// List real Quality Profiles configured in Radarr and Sonarr
app.get("/api/media/qualityprofiles", requireAuth, async (_req, res) => {
  const db = getDB();
  const settings = db.settings;

  const fetchProfiles = async (service: "Radarr" | "Sonarr") => {
    try {
      const client = service === "Radarr" ? createRadarrClient(settings) : createSonarrClient(settings);
      if (!client) return [];
      const r = await client.getQualityProfiles();
      if (r.ok && Array.isArray(r.data)) {
        return r.data.map((p: any) => ({ id: Number(p.id), name: String(p.name || "").trim() })).filter((p: any) => p.name);
      }
    } catch {
      // ignore unreachable service
    }
    return [];
  };

  const [radarr, sonarr] = await Promise.all([
    fetchProfiles("Radarr"),
    fetchProfiles("Sonarr"),
  ]);

  const combinedMap = new Map<string, { name: string; services: Array<"Radarr" | "Sonarr"> }>();
  for (const p of radarr) {
    const existing = combinedMap.get(p.name) || { name: p.name, services: [] };
    if (!existing.services.includes("Radarr")) existing.services.push("Radarr");
    combinedMap.set(p.name, existing);
  }
  for (const p of sonarr) {
    const existing = combinedMap.get(p.name) || { name: p.name, services: [] };
    if (!existing.services.includes("Sonarr")) existing.services.push("Sonarr");
    combinedMap.set(p.name, existing);
  }

  return res.json({
    radarr,
    sonarr,
    combined: Array.from(combinedMap.values()),
  });
});

// Helper to dynamically resolve quality profile ID from Radarr/Sonarr
async function resolveQualityProfile(settings: AppSettings, requestedQuality: string, service: "Radarr" | "Sonarr"): Promise<number> {
  try {
    const client = service === "Radarr" ? createRadarrClient(settings) : createSonarrClient(settings);
    if (!client) return 1;

    const res = await client.getQualityProfiles();
    if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
      const profiles = res.data;
      const target = (requestedQuality || "").toLowerCase();
      
      let matched = profiles.find((p: any) => {
        const name = String(p.name).toLowerCase();
        if (target.includes("4k") || target.includes("uhd")) {
          return name.includes("4k") || name.includes("uhd") || name.includes("2160");
        }
        if (target.includes("720") || target.includes("sd")) {
          return name.includes("720") || name.includes("sd") || name.includes("any");
        }
        if (target.includes("1080") || target.includes("hd")) {
          return name.includes("1080") || name.includes("hd") || name.includes("any");
        }
        return name.includes(target);
      });

      if (!matched) {
        matched = profiles.find((p: any) => {
          const name = String(p.name).toLowerCase();
          return name.includes(target) || target.includes(name);
        });
      }

      if (matched) {
        console.log(`[${service}] Resolved quality profile "${matched.name}" (ID ${matched.id}) for requested quality "${requestedQuality}"`);
        return matched.id;
      }

      console.log(`[${service}] No precise quality profile match for "${requestedQuality}". Using first available: "${profiles[0].name}" (ID ${profiles[0].id})`);
      return profiles[0].id;
    }
  } catch (err) {
    console.warn(`[${service}] Failed to fetch quality profiles:`, err);
  }
  return 1; // absolute fallback
}

// Helper to dynamically resolve root folder path from Radarr/Sonarr
async function resolveRootFolder(settings: AppSettings, requestedFolder: string, mediaType: "movie" | "tv", service: "Radarr" | "Sonarr"): Promise<string> {
  const defaultFallback = mediaType === "movie" ? "/media/movies" : "/media/tv";
  try {
    const client = service === "Radarr" ? createRadarrClient(settings) : createSonarrClient(settings);
    if (!client) return requestedFolder || defaultFallback;

    const res = await client.getRootFolders();
    if (res.ok && Array.isArray(res.data) && res.data.length > 0) {
      const folders = res.data;
      const paths = folders.map((f: any) => f.path);
      
      const reqFolderLower = (requestedFolder || "").toLowerCase().replace(/\\/g, "/");
      const exactMatch = folders.find((f: any) => {
        const p = String(f.path).toLowerCase().replace(/\\/g, "/");
        return p === reqFolderLower || p.endsWith(reqFolderLower) || reqFolderLower.endsWith(p);
      });
      if (exactMatch) {
        console.log(`[${service}] Exact/close root folder match found: "${exactMatch.path}"`);
        return exactMatch.path;
      }

      let matchedPath = "";
      if (mediaType === "tv") {
        if (reqFolderLower.includes("anime") || reqFolderLower.includes("animation")) {
          matchedPath = paths.find((p: string) => p.toLowerCase().includes("anime") || p.toLowerCase().includes("animation")) || "";
        }
        if (!matchedPath && (reqFolderLower.includes("doc") || reqFolderLower.includes("documentaire"))) {
          matchedPath = paths.find((p: string) => p.toLowerCase().includes("doc") || p.toLowerCase().includes("documentaire")) || "";
        }
        if (!matchedPath) {
          matchedPath = paths.find((p: string) => p.toLowerCase().includes("serie") || p.toLowerCase().includes("tv") || p.toLowerCase().includes("show")) || "";
        }
      } else {
        if (reqFolderLower.includes("kids") || reqFolderLower.includes("enfant")) {
          matchedPath = paths.find((p: string) => p.toLowerCase().includes("kids") || p.toLowerCase().includes("enfant") || p.toLowerCase().includes("jeunesse")) || "";
        }
        if (!matchedPath && reqFolderLower.includes("4k")) {
          matchedPath = paths.find((p: string) => p.toLowerCase().includes("4k") || p.toLowerCase().includes("uhd")) || "";
        }
        if (!matchedPath) {
          matchedPath = paths.find((p: string) => p.toLowerCase().includes("film") || p.toLowerCase().includes("movie")) || "";
        }
      }

      if (matchedPath) {
        console.log(`[${service}] Resolved best matching root folder: "${matchedPath}" for request: "${requestedFolder}"`);
        return matchedPath;
      }

      console.log(`[${service}] No root folder match for requested "${requestedFolder}". Falling back to first available: "${paths[0]}"`);
      return paths[0];
    }
  } catch (err) {
    console.warn(`[${service}] Failed to fetch root folders:`, err);
  }
  return requestedFolder || defaultFallback;
}

// A late forward outcome may only update a request that is still awaiting the agent.
// Declined, pending, downloading or already available requests must never be overwritten.
function isForwardOutcomeApplicable(status: unknown): boolean {
  return status === "approved" || status === "error";
}

// Helper to forward media requests to Radarr or Sonarr APIs
async function forwardRequestToAgent(request: MediaRequest, settings: AppSettings) {
  try {
    if (request.type === "movie") {
      const radarrClient = createRadarrClient(settings);
      if (!radarrClient) {
        console.log("Radarr integration is disabled or credentials missing. Saved locally only.");
        return { success: false, message: "Radarr non configuré ou désactivé." };
      }

      const tmdbIdStr = request.mediaId.replace("movie_", "").replace("tv_", "");
      const tmdbId = parseInt(tmdbIdStr);

      // 0. Check existing Radarr library first to avoid duplicate adds
      try {
        const existingRes = await radarrClient.getMovies();
        if (existingRes.ok && Array.isArray(existingRes.data)) {
          const alreadyInRadarr = existingRes.data.find((m: any) =>
            matchesMovieIdentity(
              { tmdbId: tmdbIdStr, title: request.title, releaseYear: request.releaseYear, releaseDate: request.releaseDate },
              m
            )
          );
          if (alreadyInRadarr) {
            console.log(`Movie ${request.title} already exists in Radarr database with ID ${alreadyInRadarr.id}`);
            return { success: true, message: "Le film existe déjà dans Radarr.", agentId: alreadyInRadarr.id };
          }
        }
      } catch (err) {
        console.warn("Radarr existing movies check failed:", err);
      }

      // 1. Lookup movie in Radarr
      let movieData: any = null;
      if (!isNaN(tmdbId)) {
        try {
          const lookupRes = await radarrClient.lookupMovieByTmdb(tmdbId);
          if (lookupRes.ok) {
            // An empty array/object means "not found": never treat it as an existing Radarr movie,
            // otherwise the title lookup is skipped and addMovie spreads an empty existingMovieData.
            const raw = lookupRes.data as any;
            const candidate = Array.isArray(raw)
              ? raw.find((m: any) => m && typeof m === "object" && Number(m.tmdbId) === tmdbId)
              : raw;
            if (
              candidate &&
              typeof candidate === "object" &&
              !Array.isArray(candidate) &&
              Object.keys(candidate).length > 0 &&
              (candidate.tmdbId === undefined || candidate.tmdbId === null || Number(candidate.tmdbId) === tmdbId)
            ) {
              movieData = candidate;
            }
          }
        } catch (lookupErr) {
          console.warn(`Radarr TMDB lookup failed for ID ${tmdbId}:`, lookupErr);
        }
      }

      if (!movieData && request.title) {
        try {
          const lookupRes = await radarrClient.lookupMovie(request.title);
          if (lookupRes.ok && Array.isArray(lookupRes.data) && lookupRes.data.length > 0) {
            const requestIdentity = {
              tmdbId: tmdbIdStr,
              title: request.title,
              releaseYear: request.releaseYear,
              releaseDate: request.releaseDate,
            };
            const titleMatches = lookupRes.data.filter((m: any) => matchesMovieIdentity(requestIdentity, m));
            if (titleMatches.length === 1) {
              movieData = titleMatches[0];
            } else if (titleMatches.length > 1) {
              console.warn(`Radarr title lookup for "${request.title}" is ambiguous (${titleMatches.length} matches); refusing to guess.`);
            }
          }
        } catch (err) {
          console.warn(`Radarr title lookup failed:`, err);
        }
      }

      // If already in Radarr
      if (movieData && movieData.id && movieData.id > 0) {
        console.log(`Movie ${request.title} already exists in Radarr database with ID ${movieData.id}`);
        return { success: true, message: "Le film existe déjà dans Radarr.", agentId: movieData.id };
      }

      // Resolve dynamic parameters
      const resolvedQualityProfileId = await resolveQualityProfile(settings, request.qualityProfile, "Radarr");
      const resolvedRootFolder = await resolveRootFolder(settings, request.rootFolder, "movie", "Radarr");

      // Send add request
      try {
        const addRes = await radarrClient.addMovie({
          title: request.title,
          tmdbId: !isNaN(tmdbId) ? tmdbId : 0,
          qualityProfileId: resolvedQualityProfileId,
          rootFolderPath: resolvedRootFolder,
          posterUrl: request.posterUrl,
          monitored: true,
          minimumAvailability: "announced",
          searchForMovie: true,
          existingMovieData:
            movieData && typeof movieData === "object" && !Array.isArray(movieData) && Object.keys(movieData).length > 0
              ? movieData
              : undefined
        });

        if (!addRes.ok) {
          const errText = addRes.error || "";
          if (errText.includes("MovieExistsValidator") || errText.toLowerCase().includes("already been added")) {
            console.log(`[Radarr API] Movie "${request.title}" is already present in Radarr database.`);
            return { success: true, message: "Le film est déjà présent dans Radarr.", agentId: movieData?.id || 0 };
          }
          console.error(`[Radarr API Error] Status ${addRes.status}: ${errText}`);
          throw new Error(`Radarr API returned status ${addRes.status}: ${errText}`);
        }

        const addedMovie: any = addRes.data;
        return { success: true, message: "Film ajouté avec succès dans Radarr !", agentId: addedMovie.id };
      } catch (fetchErr: any) {
        console.error(`[Radarr API Fetch Failure] Error details:`, fetchErr);
        throw fetchErr;
      }
    } else {
      // TV Show - Sonarr
      const sonarrClient = createSonarrClient(settings);
      if (!sonarrClient) {
        console.log("Sonarr integration is disabled or credentials missing. Saved locally only.");
        return { success: false, message: "Sonarr non configuré ou désactivé." };
      }

      const idStr = request.mediaId.replace("tv_", "").replace("movie_", "");
      const mediaIdNum = parseInt(idStr);

      // Compute ONLY approved seasons to monitor/search (never send pending/declined seasons to Sonarr)
      const approvedSeasonNums =
        Array.isArray(request.seasons) && request.seasons.length > 0
          ? request.seasons
              .filter((s: any) => s.status === "approved")
              .map((s: any) => Number(s.seasonNumber))
          : Array.isArray(request.seasonsSelected)
          ? request.seasonsSelected
          : [];

      const monitorAndSearchExisting = async (existingSeries: any) => {
        if (approvedSeasonNums.length === 0) return;
        try {
          if (Array.isArray(existingSeries.seasons)) {
            let changed = false;
            const updatedSeasons = existingSeries.seasons.map((s: any) => {
              if (approvedSeasonNums.includes(Number(s.seasonNumber)) && !s.monitored) {
                changed = true;
                return { ...s, monitored: true };
              }
              return s;
            });
            if (changed) {
              await sonarrClient.updateSeries({ ...existingSeries, monitored: true, seasons: updatedSeasons });
            }
          }
          for (const seasonNumber of approvedSeasonNums) {
            await sonarrClient.triggerCommand("SeasonSearch", {
              seriesId: existingSeries.id,
              seasonNumber,
            }).catch(() => null);
          }
        } catch (err) {
          console.warn(`Sonarr season monitor/search update failed for "${request.title}":`, err);
        }
      };

      // 0. Check existing Sonarr library first to avoid duplicate adds
      const normalizeSeriesTitle = (t?: string) => (t || "").trim().toLowerCase().replace(/\s+/g, " ");
      const reqTitleNorm = normalizeSeriesTitle(request.title);
      const reqYear = (request.releaseYear || (request.releaseDate ? request.releaseDate.slice(0, 4) : "")).trim();
      try {
        const existingRes = await sonarrClient.getSeries();
        if (existingRes.ok && Array.isArray(existingRes.data)) {
          const alreadyInSonarr = existingRes.data.find((s: any) =>
            matchesSeriesIdentity(
              { tmdbId: mediaIdNum, title: request.title, releaseYear: request.releaseYear, releaseDate: request.releaseDate },
              s
            )
          );
          if (alreadyInSonarr) {
            await monitorAndSearchExisting(alreadyInSonarr);
            console.log(`Series ${request.title} already exists in Sonarr database with ID ${alreadyInSonarr.id}`);
            return { success: true, message: "La série existe déjà dans Sonarr.", agentId: alreadyInSonarr.id };
          }
        }
      } catch (err) {
        console.warn("Sonarr existing series check failed:", err);
      }

      // 1. Resolve TVDB ID via TMDB external_ids
      let realTvdbId: number | null = null;
      if (!isNaN(mediaIdNum)) {
        try {
          const tmdbKey = getTMDBApiKey(settings);
          const extRes = await fetch(`https://api.themoviedb.org/3/tv/${mediaIdNum}/external_ids?api_key=${tmdbKey}`, {
            signal: AbortSignal.timeout(10000),
          });
          if (extRes.ok) {
            const extData = await extRes.json();
            if (extData.tvdb_id) {
              realTvdbId = extData.tvdb_id;
              console.log(`Resolved TMDB ID ${mediaIdNum} to TVDB ID ${realTvdbId} via TMDB external_ids.`);
            }
          }
        } catch (err) {
          console.warn("Could not resolve TVDB ID via TMDB external_ids:", err);
        }
      }

      // 2. Perform Lookup in Sonarr using reliable identifiers only (never confuse TMDB ID with TVDB ID)
      let seriesData: any = null;
      const lookupTerms: string[] = [];
      if (realTvdbId) lookupTerms.push(`tvdb:${realTvdbId}`);
      if (!isNaN(mediaIdNum)) lookupTerms.push(`tmdb:${mediaIdNum}`);
      if (request.title) lookupTerms.push(request.title);

      for (const term of lookupTerms) {
        try {
          const lookupRes = await sonarrClient.lookupSeries(term);
          if (lookupRes.ok && Array.isArray(lookupRes.data) && lookupRes.data.length > 0) {
            const candidates = lookupRes.data;
            let matched: any = null;

            if (realTvdbId) {
              matched = candidates.find((s: any) => Number(s.tvdbId) === Number(realTvdbId)) || null;
            }
            if (!matched && !isNaN(mediaIdNum)) {
              matched = candidates.find((s: any) => Number(s.tmdbId) > 0 && Number(s.tmdbId) === mediaIdNum) || null;
            }
            if (!matched && reqTitleNorm && reqYear) {
              const exactTitleYearMatches = candidates.filter(
                (s: any) =>
                  normalizeSeriesTitle(s.title) === reqTitleNorm &&
                  String(s.year || "").trim() === reqYear
              );
              if (exactTitleYearMatches.length === 1) {
                matched = exactTitleYearMatches[0];
              }
            }

            if (matched) {
              seriesData = matched;
              console.log(`Found series match in Sonarr lookup: "${seriesData.title}" (TVDB ID: ${seriesData.tvdbId}, titleSlug: ${seriesData.titleSlug})`);
              break;
            }
          }
        } catch (lookupErr) {
          console.warn(`Sonarr lookup for term "${term}" failed:`, lookupErr);
        }
      }

      if (!seriesData) {
        const msg = `Correspondance Sonarr incertaine pour "${request.title}". Aucune série ajoutée automatiquement.`;
        console.warn(`[Sonarr Lookup] ${msg}`);
        return { success: false, message: msg };
      }

      // 3. If series is ALREADY added in Sonarr
      if (seriesData && seriesData.id && seriesData.id > 0) {
        await monitorAndSearchExisting(seriesData);
        console.log(`Series ${request.title} already exists in Sonarr database with ID ${seriesData.id}`);
        return { success: true, message: "La série existe déjà dans Sonarr.", agentId: seriesData.id };
      }

      // 4. Resolve dynamic parameters
      const resolvedQualityProfileId = await resolveQualityProfile(settings, request.qualityProfile, "Sonarr");
      const resolvedRootFolder = await resolveRootFolder(settings, request.rootFolder, "tv", "Sonarr");

      // 5. Send add request
      try {
        const addRes = await sonarrClient.addSeries({
          title: request.title,
          tvdbId: realTvdbId || Number(seriesData.tvdbId) || 0,
          qualityProfileId: resolvedQualityProfileId,
          rootFolderPath: resolvedRootFolder,
          posterUrl: request.posterUrl,
          monitored: true,
          seasonFolder: true,
          seasonsSelected: approvedSeasonNums,
          existingSeriesData: seriesData,
          searchForMissingEpisodes: true
        });

        if (!addRes.ok) {
          const errText = addRes.error || "";
          if (errText.includes("SeriesExistsValidator") || errText.toLowerCase().includes("already been added")) {
            console.log(`[Sonarr API] Series "${request.title}" is already present in Sonarr database.`);
            return { success: true, message: "La série est déjà présente dans Sonarr.", agentId: seriesData?.id || 0 };
          }
          console.error(`[Sonarr API Error] Status ${addRes.status}: ${errText}`);
          throw new Error(`Sonarr API returned status ${addRes.status}: ${errText}`);
        }

        const addedSeries: any = addRes.data;
        return { success: true, message: "Série ajoutée avec succès dans Sonarr !", agentId: addedSeries.id };
      } catch (fetchErr: any) {
        console.error(`[Sonarr API Fetch Failure] Error details:`, fetchErr);
        throw fetchErr;
      }
    }
  } catch (err: any) {
    console.error(`Error forwarding request to agent:`, err);
    return { success: false, error: err.message || err };
  }
}

// Helper to sync requests with Radarr/Sonarr in real-time
async function syncRequestsWithAgents(db: any): Promise<boolean> {
  let modified = false;

  // Sync Radarr (movies)
  if (db.settings.radarrEnabled) {
    try {
      const radarrClient = createRadarrClient(db.settings);
      if (radarrClient) {
        const [moviesRes, queueRes] = await Promise.all([
          radarrClient.getMovies(),
          radarrClient.getQueue()
        ]);

        if (moviesRes.ok && Array.isArray(moviesRes.data)) {
          const radarrMovies = moviesRes.data;
          // Radarr's /api/v3/queue returns a paged object ({ records: [...] }); unwrap it so
          // downloading status/progress from the queue is actually applied during sync.
          const radarrQueue = queueRes.ok
            ? (Array.isArray(queueRes.data) ? queueRes.data : (queueRes.data?.records || []))
            : [];

          // Match with our requests
          db.requests = db.requests.map((req: MediaRequest) => {
            if (req.type !== "movie") return req;
            if (req.status === "declined") return req;

            const rawTmdb = req.tmdbId || (req.mediaId || "").replace(/^movie_/, "");
            const rMovie = radarrMovies.find((m: any) =>
              matchesMovieIdentity(
                { tmdbId: rawTmdb, title: req.title, releaseYear: req.releaseYear, releaseDate: req.releaseDate },
                m
              )
            );
            
            if (rMovie) {
              // Check if it has a file (fully available)
              if (rMovie.hasFile) {
                if (req.status !== "available") {
                  req.status = "available";
                  req.progress = 100;
                  modified = true;
                }
              } else {
                // Check if in queue
                const queueItem = radarrQueue.find((q: any) => q.movieId === rMovie.id);
                if (queueItem) {
                  const total = queueItem.size || 1;
                  const left = queueItem.sizeleft || 0;
                  const pct = Math.round(((total - left) / total) * 100);
                  const targetQueueStatus = isQueueItemErrored(queueItem) ? "error" : "downloading";
                  if (req.status !== targetQueueStatus || req.progress !== pct) {
                    req.status = targetQueueStatus as any;
                    req.progress = pct;
                    modified = true;
                  }
                } else {
                  // Approved but not downloading yet
                  if (req.status !== "approved" && req.status !== "pending") {
                    req.status = "approved";
                    req.progress = 0;
                    modified = true;
                  }
                }
              }
            }
            return req;
          });
        }
      }
    } catch (err) {
      console.error("Error syncing requests with Radarr:", err);
    }
  }

  // Sync Sonarr (TV series)
  const sonarrAuthoritativeReqIds = new Set<string>();
  if (db.settings.sonarrEnabled) {
    try {
      const sonarrClient = createSonarrClient(db.settings);
      if (sonarrClient) {
        const [seriesRes, queueRes] = await Promise.all([
          sonarrClient.getSeries(),
          sonarrClient.getQueue()
        ]);

        if (seriesRes.ok && Array.isArray(seriesRes.data)) {
          const sonarrSeries = seriesRes.data;
          // Sonarr's /api/v3/queue returns a paged object ({ records: [...] }); unwrap it so
          // downloading status/progress from the queue is actually applied during sync.
          const sonarrQueue = queueRes.ok
            ? (Array.isArray(queueRes.data) ? queueRes.data : (queueRes.data?.records || []))
            : [];

          // Match with our requests
          db.requests = db.requests.map((req: MediaRequest) => {
            if (req.type !== "tv") return req;
            if (req.status === "declined") return req;

            const rawId = String(req.tmdbId || (req.mediaId || "").replace(/^tv_/, "")).trim();
            const sSeries = sonarrSeries.find((s: any) =>
              matchesSeriesIdentity(
                { tmdbId: rawId, title: req.title, releaseYear: req.releaseYear, releaseDate: req.releaseDate },
                s
              )
            );

            if (sSeries) {
              sonarrAuthoritativeReqIds.add(req.id);
              const stats = sSeries.statistics || {};
              const percentOfEpisodes = stats.percentOfEpisodes || 0;
              const isFullyAvailable = stats.totalEpisodeCount > 0
                ? stats.episodeFileCount >= stats.totalEpisodeCount
                : percentOfEpisodes >= 100;
              if (isFullyAvailable) {
                if (req.status !== "available") {
                  req.status = "available";
                  req.progress = 100;
                  modified = true;
                }
              } else {
                // Check if in queue
                const queueItem = sonarrQueue.find((q: any) => q.seriesId === sSeries.id);
                if (queueItem) {
                  const total = queueItem.size || 1;
                  const left = queueItem.sizeleft || 0;
                  const pct = Math.round(((total - left) / total) * 100);
                  const targetQueueStatus = isQueueItemErrored(queueItem) ? "error" : "downloading";
                  if (req.status !== targetQueueStatus || req.progress !== pct) {
                    req.status = targetQueueStatus as any;
                    req.progress = pct;
                    modified = true;
                  }
                } else {
                  const pct = Math.round(percentOfEpisodes);
                  if (stats.episodeFileCount > 0 || pct > 0) {
                    if (req.status !== "partially_available" || req.progress !== pct) {
                      req.status = "partially_available";
                      req.progress = pct || 50;
                      modified = true;
                    }
                  } else {
                    if (req.status !== "approved" && req.status !== "pending") {
                      req.status = "approved";
                      req.progress = 0;
                      modified = true;
                    }
                  }
                }
              }
            }
            return req;
          });
        }
      }
    } catch (err) {
      console.error("Error syncing requests with Sonarr:", err);
    }
  }

  // Final authoritative check against local SQLite Jellyfin catalog (< 2ms)
  // Ensures any movie/series already available in Jellyfin always shows as "available" everywhere
  // (without overwriting Sonarr-verified partially_available / downloading / error series!)
  try {
    const sqliteDB = await getSQLiteDB();
    const jfMovies = dbGetMovies(sqliteDB, 5000, 0);
    const jfSeries = dbGetSeries(sqliteDB, 5000, 0);

    db.requests = db.requests.map((req: MediaRequest) => {
      if (req.status === "declined") return req;
      if (req.type === "tv" && sonarrAuthoritativeReqIds.has(req.id)) return req;
      const rawTmdb = String(req.tmdbId || (req.mediaId || "").replace(/^(movie_|tv_)/, "")).trim();
      const catalog = req.type === "movie" ? jfMovies : jfSeries;
      const catalogIdentity = { tmdbId: rawTmdb, title: req.title, releaseYear: req.releaseYear, releaseDate: req.releaseDate };

      const matched = catalog.find((m: any) => {
        if (req.mediaId && m.id === req.mediaId) return true;
        return req.type === "movie"
          ? matchesMovieIdentity(catalogIdentity, { tmdbId: m.tmdbId, title: m.title, releaseDate: m.releaseDate, year: (m as any).year })
          : matchesSeriesIdentity(catalogIdentity, { tmdbId: m.tmdbId, title: m.title, releaseDate: m.releaseDate, year: (m as any).year });
      });

      if (matched) {
        const isTrulyAvailable =
          matched.status === "available" ||
          Boolean((matched as any).jellyfinId) ||
          String(matched.id || "").startsWith("jellyfin_");
        if (isTrulyAvailable) {
          const targetStatus = req.type === "movie" ? "available" : (matched.status || "available");
          const targetProgress = targetStatus === "available" ? 100 : (matched.progress || 50);
          if (req.status !== targetStatus || req.progress !== targetProgress) {
            req.status = targetStatus as any;
            req.progress = targetProgress;
            modified = true;
          }
        }
      }
      return req;
    });
  } catch (err) {
    console.error("Error syncing requests with Jellyfin SQLite catalog:", err);
  }

  return modified;
}

interface SyncedRequestBeforeState {
  status: MediaRequest["status"];
  progress?: number;
}

// Shared helper: merge only status/progress diffs from a synced snapshot into a fresh live DB.
// A field is applied only when the live request still holds the value it had when the snapshot
// was taken. This never overwrites a request declined before or during the sync, and never
// reverts a newer status/progress written concurrently (admin action, forward result, or a
// faster sync finishing first).
function applySyncedRequestDiffs(
  snapshotRequests: MediaRequest[],
  beforeMap: Map<string, SyncedRequestBeforeState>,
  liveDb: any
): { updatedCount: number; liveChanged: boolean } {
  const syncedById = new Map<string, MediaRequest>(
    snapshotRequests.map((r: MediaRequest) => [r.id, r])
  );
  let updatedCount = 0;
  let liveChanged = false;
  for (const reqItem of liveDb.requests || []) {
    if (reqItem.status === "declined") continue;
    const synced = syncedById.get(reqItem.id);
    const before = beforeMap.get(reqItem.id);
    if (!synced || !before) continue;
    if (synced.status !== before.status && reqItem.status === before.status) {
      reqItem.status = synced.status;
      updatedCount++;
      liveChanged = true;
    }
    if (
      synced.progress !== undefined &&
      synced.progress !== before.progress &&
      reqItem.progress === before.progress &&
      reqItem.status === synced.status
    ) {
      reqItem.progress = synced.progress;
      liveChanged = true;
    }
  }
  return { updatedCount, liveChanged };
}

// Background non-blocking requests sync (prevents /api/requests from blocking Discover initial render)
let lastRequestsBgSyncAt = 0;
let requestsBgSyncInFlight = false;

function triggerBackgroundRequestsSync() {
  if (requestsBgSyncInFlight) return;
  if (Date.now() - lastRequestsBgSyncAt < 15_000) return;
  requestsBgSyncInFlight = true;
  lastRequestsBgSyncAt = Date.now();
  const initialDb = getDB();
  const snapshotDb = {
    ...initialDb,
    requests: (initialDb.requests || []).map((r: MediaRequest) => ({ ...r })),
  };
  const beforeMap = new Map<string, SyncedRequestBeforeState>(
    snapshotDb.requests.map((r: MediaRequest) => [r.id, { status: r.status, progress: r.progress }])
  );
  syncRequestsWithAgents(snapshotDb)
    .then((modified) => {
      if (!modified) return;
      const liveDb = getDB();
      const { liveChanged } = applySyncedRequestDiffs(snapshotDb.requests, beforeMap, liveDb);
      if (liveChanged) {
        saveDB(liveDb);
        invalidateDiscoverCache();
      }
    })
    .catch((err) => console.warn("Background requests sync error:", err))
    .finally(() => {
      requestsBgSyncInFlight = false;
    });
}

// Get Request list (protected, supports filtering & optional pagination)
app.get("/api/requests", requireAuth, async (req, res) => {
  const db = getDB();
  triggerBackgroundRequestsSync();

  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "";
  const typeFilter = typeof req.query.type === "string" ? req.query.type.trim().toLowerCase() : "";
  const searchFilter = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";

  let filtered: MediaRequest[] = db.requests || [];
  if (statusFilter && statusFilter !== "all") {
    filtered = filtered.filter((r) => r.status === statusFilter);
  }
  if (typeFilter === "movie" || typeFilter === "tv") {
    filtered = filtered.filter((r) => r.type === typeFilter);
  }
  if (searchFilter) {
    filtered = filtered.filter((r) => (r.title || "").toLowerCase().includes(searchFilter));
  }

  const reqLang = getRequestLang();
  let requestsList = filtered;
  if (reqLang === "en") {
    // In EN mode, localize top 20 recent requests (Discover carousel + first page) using cached TMDB data
    requestsList = await Promise.all(
      filtered.map(async (r: MediaRequest, idx: number) => {
        if (idx >= 20) return r;
        const cleanId = String((r as any).tmdbId || r.mediaId || "").replace(/^(movie_|tv_|jellyfin_|radarr_|sonarr_)/, "");
        if (!/^\d+$/.test(cleanId)) return r;
        try {
          const mediaType = r.type === "tv" ? "tv" : "movie";
          const data = await fetchFromTMDB(`/${mediaType}/${cleanId}`, "&language=en-US", db.settings);
          if (!data) return r;
          return {
            ...r,
            title: data.title || data.name || r.title,
            posterUrl: data.poster_path
              ? `https://image.tmdb.org/t/p/w500${data.poster_path}`
              : r.posterUrl,
          };
        } catch {
          return r;
        }
      })
    );
  }

  // Live cross-reference against Jellyfin/Radarr/Sonarr/requests using the same helper as watchlist
  // (read-only: never mutates SQLite or db.json during GET, never overwrites declined requests,
  // and keeps stored status if upstream services fail/return none)
  if (requestsList.length > 0) {
    const crossRefInput: MediaItem[] = requestsList.map((r: MediaRequest) => ({
      id: r.mediaId || `${r.type}_${r.tmdbId}`,
      tmdbId: r.tmdbId !== undefined ? String(r.tmdbId) : undefined,
      title: r.title,
      type: r.type,
      overview: r.overview || "",
      releaseDate: r.releaseDate || "",
      rating: 0,
      genres: [],
      posterUrl: r.posterUrl || "",
      backdropUrl: r.posterUrl || "",
      cast: [],
      creator: "",
      status: r.status,
      progress: r.progress,
    }));
    const crossRefItems = await crossReferenceWithJellyfinAndRequests(crossRefInput, db.settings, db);
    requestsList = requestsList.map((r: MediaRequest, idx: number) => {
      const live = crossRefItems[idx];
      if (!live) return r;
      if (r.status === "declined") return r;
      if (!live.status || live.status === "none") return r;
      return {
        ...r,
        status: live.status as MediaRequest["status"],
        progress: live.progress !== undefined ? live.progress : r.progress,
        ...(r.status === "pending" && live.status !== "pending" && live.status !== "available"
          ? { needsApproval: true }
          : { needsApproval: false }),
      };
    });
  }

  const hasExplicitPagination = req.query.page !== undefined || req.query.pageSize !== undefined || req.query.limit !== undefined;
  const paginated = paginateArray(
    requestsList,
    req.query,
    hasExplicitPagination ? 30 : Math.max(requestsList.length, 1),
    500
  );

  return res.json({ requests: paginated.items, ...paginated });
});

// Force immediate availability sync across Jellyfin SQLite + Radarr + Sonarr
app.post("/api/requests/sync", requireAdmin, async (_req, res) => {
  try {
    const initialDb = getDB();
    const snapshotDb = {
      ...initialDb,
      requests: (initialDb.requests || []).map((r: MediaRequest) => ({ ...r })),
    };
    const beforeMap = new Map<string, SyncedRequestBeforeState>(
      snapshotDb.requests.map((r: MediaRequest) => [r.id, { status: r.status, progress: r.progress }])
    );
    const modified = await syncRequestsWithAgents(snapshotDb);

    // Reload fresh DB after await so concurrent request/setting/user writes are never lost
    const liveDb = getDB();
    let updatedCount = 0;
    if (modified) {
      const result = applySyncedRequestDiffs(snapshotDb.requests, beforeMap, liveDb);
      updatedCount = result.updatedCount;
      if (result.liveChanged) {
        saveDB(liveDb);
        invalidateDiscoverCache();
      }
    }
    const availableCount = (liveDb.requests || []).filter((r: MediaRequest) => r.status === "available").length;
    res.json({
      success: true,
      updatedCount,
      availableCount,
      totalRequests: (liveDb.requests || []).length,
      requests: liveDb.requests || [],
    });
  } catch (err: any) {
    return sendApiError(res, 500, "INTERNAL_ERROR", err?.message || "Erreur lors de la synchronisation des disponibilités.");
  }
});

// Create a new Request
app.post("/api/requests", requireAuth, (req, res) => {
  const body = validateBody(createRequestSchema, req.body, res);
  if (!body) return;

  const sessionUser = (req as any).sessionUser as SessionPayload;
  const {
    mediaId,
    tmdbId,
    title,
    type,
    posterUrl,
    posterPath,
    releaseDate,
    releaseYear,
    qualityProfile,
    rootFolder,
    requestedBy,
    seasonsSelected,
    seasons,
    autoRequestNewSeasons,
  } = body;

  const db = getDB();
  if (sessionUser.role !== "admin") {
    const dbUser = (db.users || []).find((u: User) => u.id === sessionUser.id);
    if (dbUser?.permissions?.canRequest === false) {
      return sendApiError(res, 403, "FORBIDDEN", "Votre compte n'a pas l'autorisation de créer des demandes.");
    }
  }
  const cleanMediaId = mediaId || `${type}_${tmdbId}`;
  const cleanTmdbId =
    tmdbId !== undefined
      ? String(tmdbId).trim()
      : cleanMediaId.replace(/^(movie_|tv_|jellyfin_|radarr_|sonarr_)/, "").trim();

  // Enforce authenticated identity for non-admins; allow admins to request on behalf of another user
  const resolvedRequestedBy =
    sessionUser.role === "admin" && requestedBy
      ? requestedBy
      : { userId: sessionUser.id, userName: sessionUser.username };
  const resolvedRequestedByObj =
    typeof resolvedRequestedBy === "string"
      ? { userId: resolvedRequestedBy, userName: resolvedRequestedBy }
      : resolvedRequestedBy;

  // Apply auto-approval logic based on active Settings (never trust client-supplied status/approvedBy/approvedAt)
  const isAutoApproved = type === "movie" ? Boolean(db.settings.autoApproveMovies) : Boolean(db.settings.autoApproveTV);
  const status = isAutoApproved ? "approved" : "pending";
  const autoApprovedAt = isAutoApproved ? new Date().toISOString() : undefined;
  const autoApprovedBy: RequestedByObj | undefined = isAutoApproved
    ? { userId: "system", userName: "Auto-Approve" }
    : undefined;

  // Guard against duplicate active requests (match mediaId OR type + numeric TMDB ID)
  const alreadyRequested = db.requests.find((r: MediaRequest) => {
    if (r.mediaId === cleanMediaId) return true;
    if (r.type !== type) return false;
    const existingTmdb = String(r.tmdbId || "").trim();
    return /^\d+$/.test(existingTmdb) && /^\d+$/.test(cleanTmdbId) && existingTmdb === cleanTmdbId;
  });
  if (alreadyRequested) {
    // Allow requesting additional TV seasons not already in the existing request (Option A)
    if (type === "tv") {
      const existingNums = new Set<number>([
        ...(Array.isArray(alreadyRequested.seasonsSelected) ? alreadyRequested.seasonsSelected : []),
        ...(Array.isArray(alreadyRequested.seasons) ? alreadyRequested.seasons.map((s: any) => s.seasonNumber) : []),
      ]);
      const incomingSeasonObjs: Array<{ seasonNumber: number; episodeCount?: number }> =
        Array.isArray(seasons) && seasons.length > 0
          ? seasons
          : Array.isArray(seasonsSelected)
          ? seasonsSelected.map((n: number) => ({ seasonNumber: n }))
          : [];
      const newSeasons = incomingSeasonObjs.filter((s) => !existingNums.has(s.seasonNumber));
      if (newSeasons.length > 0) {
        const mergedSeasons = [
          ...(Array.isArray(alreadyRequested.seasons) ? alreadyRequested.seasons : []),
          ...newSeasons.map((s) => ({
            seasonNumber: s.seasonNumber,
            status,
            episodeCount: s.episodeCount || 0,
            requestedBy: resolvedRequestedByObj,
            ...(isAutoApproved ? { approvedBy: autoApprovedBy, approvedAt: autoApprovedAt } : {}),
          })),
        ].sort((a, b) => a.seasonNumber - b.seasonNumber);
        alreadyRequested.seasons = mergedSeasons;
        alreadyRequested.seasonsSelected = mergedSeasons.map((s) => s.seasonNumber);
        // Option A: new pending seasons always move global request back to 'pending' (even if previously 'declined'),
        // without altering the status or author of previous seasons.
        if (!isAutoApproved) {
          alreadyRequested.status = "pending";
        } else {
          if (alreadyRequested.status !== "approved") {
            alreadyRequested.approvedBy = autoApprovedBy;
            alreadyRequested.approvedAt = autoApprovedAt;
          }
          alreadyRequested.status = "approved";
          forwardRequestToAgent(alreadyRequested, db.settings).then(result => {
            const liveDb = getDB();
            const liveReq = liveDb.requests.find((r: any) => r.id === alreadyRequested.id);
            if (liveReq && liveReq.status !== "declined") {
              if (result.success) {
                delete liveReq.forwardError;
                if (liveReq.status === "error") liveReq.status = "approved";
              } else if (isForwardOutcomeApplicable(liveReq.status)) {
                liveReq.status = "error";
                liveReq.forwardError = String(result.error || result.message || "Échec de l'envoi.");
                liveDb.logs.unshift({
                  id: nextEntityId("log_forward_err_"),
                  timestamp: new Date().toISOString(),
                  service: alreadyRequested.type === "movie" ? "Radarr" : "Sonarr",
                  level: "error",
                  message: `Échec de transmission de la demande "${alreadyRequested.title}" : ${liveReq.forwardError}`
                });
              }
              saveDB(liveDb);
              invalidateDiscoverCache();
            }
          }).catch((err: any) => {
            const liveDb = getDB();
            const liveReq = liveDb.requests.find((r: any) => r.id === alreadyRequested.id);
            if (liveReq && isForwardOutcomeApplicable(liveReq.status)) {
              liveReq.status = "error";
              liveReq.forwardError = String(err?.message || err || "Échec de l'envoi.");
              saveDB(liveDb);
              invalidateDiscoverCache();
            }
            console.error(`Auto-approve season merge forward failed for "${alreadyRequested.title}":`, err?.message || err);
          });
        }
        saveDB(db);
        invalidateDiscoverCache();
        return res.status(201).json({ request: alreadyRequested, mergedSeasons: newSeasons.map((s) => s.seasonNumber) });
      }
    }
    return sendApiError(res, 409, "REQUEST_CONFLICT", "Ce média fait déjà l'objet d'une demande active.");
  }

  const releaseYearStr = releaseYear !== undefined ? String(releaseYear) : undefined;

  const newRequest: MediaRequest = {
    id: nextEntityId("req_"),
    mediaId: cleanMediaId,
    tmdbId: tmdbId !== undefined ? String(tmdbId) : cleanMediaId.replace("movie_", "").replace("tv_", ""),
    title: title || cleanMediaId,
    type,
    posterUrl: posterUrl || posterPath || "https://images.unsplash.com/photo-1547483238-f400e65ccd56?w=400&auto=format&fit=crop&q=80",
    posterPath: posterPath || posterUrl || "https://images.unsplash.com/photo-1547483238-f400e65ccd56?w=400&auto=format&fit=crop&q=80",
    releaseDate: releaseDate || (releaseYearStr ? `${releaseYearStr}-01-01` : "2024-01-01"),
    releaseYear: releaseYearStr || (releaseDate ? releaseDate.substring(0, 4) : "2024"),
    status,
    progress: 0,
    requestedBy: resolvedRequestedBy,
    requestedAt: new Date().toISOString(),
    ...(isAutoApproved ? { approvedBy: autoApprovedBy, approvedAt: autoApprovedAt } : {}),
    createdAt: new Date().toISOString(),
    qualityProfile: qualityProfile || "HD-1080p",
    rootFolder: rootFolder || (type === "movie" ? "/media/movies" : "/media/tv"),
    seasonsSelected: type === "tv" ? (seasonsSelected || (seasons ? seasons.map((s: any) => s.seasonNumber) : [1])) : undefined,
    seasons: type === "tv" ? (seasons || []).map((s: any) => ({
      seasonNumber: s.seasonNumber,
      status,
      episodeCount: s.episodeCount || 0,
      requestedBy: resolvedRequestedByObj,
      ...(isAutoApproved ? { approvedBy: autoApprovedBy, approvedAt: autoApprovedAt } : {}),
    })) : undefined,
    autoRequestNewSeasons: type === "tv" ? !!autoRequestNewSeasons : undefined
  };

  db.requests.unshift(newRequest);

  // System status logs
  db.logs.unshift({
    id: nextEntityId("log_"),
    timestamp: new Date().toISOString(),
    service: "Jellyseerr",
    level: "info",
    message: `Nouvelle demande média soumise : "${title}" (${type === "movie" ? "Film" : "Série"}).`
  });

  if (isAutoApproved) {
    db.logs.unshift({
      id: nextEntityId("log_auto_"),
      timestamp: new Date().toISOString(),
      service: "System",
      level: "info",
      message: `Demande pour "${title}" approuvée automatiquement (Règle d'auto-approbation active).`
    });

    // Forward request to Radarr/Sonarr asynchronously
    forwardRequestToAgent(newRequest, db.settings).then(result => {
      const liveDb = getDB();
      const liveReq = liveDb.requests.find((r: any) => r.id === newRequest.id);
      if (liveReq && liveReq.status !== "declined") {
        if (result.success) {
          delete liveReq.forwardError;
          if (liveReq.status === "error") liveReq.status = "approved";
          liveDb.logs.unshift({
            id: nextEntityId("log_forward_ok_"),
            timestamp: new Date().toISOString(),
            service: newRequest.type === "movie" ? "Radarr" : "Sonarr",
            level: "info",
            message: `Demande pour "${newRequest.title}" transmise à ${newRequest.type === "movie" ? "Radarr" : "Sonarr"} avec succès.`
          });
        } else if (isForwardOutcomeApplicable(liveReq.status)) {
          liveReq.status = "error";
          liveReq.forwardError = String(result.error || result.message || "Échec de l'envoi.");
          liveDb.logs.unshift({
            id: nextEntityId("log_forward_err_"),
            timestamp: new Date().toISOString(),
            service: newRequest.type === "movie" ? "Radarr" : "Sonarr",
            level: "error",
            message: `Échec de transmission de la demande "${newRequest.title}" vers ${newRequest.type === "movie" ? "Radarr" : "Sonarr"} : ${liveReq.forwardError}`
          });
        }
        saveDB(liveDb);
        invalidateDiscoverCache();
      }
    }).catch((err: any) => {
      const liveDb = getDB();
      const liveReq = liveDb.requests.find((r: any) => r.id === newRequest.id);
      if (liveReq && isForwardOutcomeApplicable(liveReq.status)) {
        liveReq.status = "error";
        liveReq.forwardError = String(err?.message || err || "Échec de l'envoi.");
        saveDB(liveDb);
        invalidateDiscoverCache();
      }
      console.error(`Auto-approve forwardRequestToAgent failed for "${newRequest.title}":`, err?.message || err);
    });
  }

  saveDB(db);
  invalidateDiscoverCache();
  res.status(201).json({ request: newRequest });
});

// Update Request Status (Admin only)
app.put("/api/requests/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  const body = validateBody(updateRequestSchema, req.body, res);
  if (!body) return;
  const { status, progress, qualityProfile, rootFolder, seasons } = body;
  if (Array.isArray(seasons) && seasons.length === 0) {
    return sendApiError(res, 400, "INVALID_SEASONS", "La liste des saisons ne peut pas être vide.");
  }

  const db = getDB();
  const requestIndex = db.requests.findIndex((r: MediaRequest) => r.id === id);

  if (requestIndex === -1) {
    return sendApiError(res, 404, "NOT_FOUND", "Demande introuvable.");
  }

  const request = db.requests[requestIndex];
  const oldStatus = request.status;
  const sessionUser = (req as any).sessionUser as SessionPayload;
  const approver: RequestedByObj = { userId: sessionUser.id, userName: sessionUser.username };
  const approvedTimestamp = new Date().toISOString();

  if (status) request.status = status;
  if (progress !== undefined) request.progress = progress;
  if (qualityProfile) request.qualityProfile = qualityProfile;
  if (rootFolder) request.rootFolder = rootFolder;

  if (seasons && Array.isArray(seasons) && request.type === "tv") {
    const prevSeasonsByNum = new Map<number, any>(
      (Array.isArray(request.seasons) ? request.seasons : []).map((s: any) => [Number(s.seasonNumber), s])
    );
    request.seasons = seasons.map((s: any) => {
      const existing = prevSeasonsByNum.get(Number(s.seasonNumber));
      const base = existing?.requestedBy && !s.requestedBy
        ? { ...s, requestedBy: existing.requestedBy }
        : { ...s };
      if (base.status === "approved" && existing?.status !== "approved") {
        base.approvedBy = approver;
        base.approvedAt = approvedTimestamp;
      } else {
        if (existing?.approvedBy) base.approvedBy = existing.approvedBy;
        else delete base.approvedBy;
        if (existing?.approvedAt) base.approvedAt = existing.approvedAt;
        else delete base.approvedAt;
      }
      return base;
    });
    // Update overall request status based on seasons statuses
    const allApproved = request.seasons.every((s: any) => s.status === "approved" || s.status === "available");
    const anyPending = request.seasons.some((s: any) => s.status === "pending");
    const anyApproved = request.seasons.some((s: any) => s.status === "approved" || s.status === "available" || s.status === "downloading");
    const allDeclined = request.seasons.every((s: any) => s.status === "declined");

    if (allApproved) {
      request.status = "approved";
    } else if (allDeclined) {
      request.status = "declined";
    } else if (anyPending) {
      request.status = "pending";
    } else if (anyApproved) {
      request.status = "approved";
    }
  } else if ((status === "approved" || status === "declined") && request.type === "tv" && Array.isArray(request.seasons)) {
    // Only update pending seasons — never modify seasons already approved, declined, or available
    request.seasons = request.seasons.map((s: any) =>
      s.status === "pending"
        ? status === "approved"
          ? { ...s, status, approvedBy: approver, approvedAt: approvedTimestamp }
          : { ...s, status }
        : s
    );
  }

  // Log administrative triggers & forward whenever effective status transitions to approved
  const nextStatus = request.status;
  if (nextStatus === "approved" && oldStatus !== "approved") {
    request.approvedBy = approver;
    request.approvedAt = approvedTimestamp;
  }
  if (nextStatus && nextStatus !== oldStatus) {
    db.logs.unshift({
      id: nextEntityId("log_admin_"),
      timestamp: new Date().toISOString(),
      service: "Jellyseerr",
      level: "info",
      message: `Demande pour "${request.title}" mise à jour par l'administrateur : ${oldStatus} -> ${nextStatus}.`
    });

    // Forward to Sonarr/Radarr whether triggered by "Approve" button or approving the last pending season
    if (nextStatus === "approved" && oldStatus !== "approved") {
      forwardRequestToAgent(request, db.settings).then(result => {
        const liveDb = getDB();
        const liveReq = liveDb.requests.find((r: any) => r.id === request.id);
        if (liveReq && liveReq.status !== "declined") {
          if (result.success) {
            delete liveReq.forwardError;
            if (liveReq.status === "error") liveReq.status = "approved";
            liveDb.logs.unshift({
              id: nextEntityId("log_forward_ok_"),
              timestamp: new Date().toISOString(),
              service: request.type === "movie" ? "Radarr" : "Sonarr",
              level: "info",
              message: `Demande manuelle pour "${request.title}" transmise à ${request.type === "movie" ? "Radarr" : "Sonarr"} avec succès.`
            });
          } else if (isForwardOutcomeApplicable(liveReq.status)) {
            liveReq.status = "error";
            liveReq.forwardError = String(result.error || result.message || "Échec de l'envoi.");
            liveDb.logs.unshift({
              id: nextEntityId("log_forward_err_"),
              timestamp: new Date().toISOString(),
              service: request.type === "movie" ? "Radarr" : "Sonarr",
              level: "error",
              message: `Échec de transmission de la demande manuelle "${request.title}" : ${liveReq.forwardError}`
            });
          }
          saveDB(liveDb);
          invalidateDiscoverCache();
        }
      }).catch((err: any) => {
        const liveDb = getDB();
        const liveReq = liveDb.requests.find((r: any) => r.id === request.id);
        if (liveReq && isForwardOutcomeApplicable(liveReq.status)) {
          liveReq.status = "error";
          liveReq.forwardError = String(err?.message || err || "Échec de l'envoi.");
          saveDB(liveDb);
          invalidateDiscoverCache();
        }
        console.error(`Manual approve forwardRequestToAgent failed for "${request.title}":`, err?.message || err);
      });
    }
  }

  saveDB(db);
  invalidateDiscoverCache();
  res.json({ request });
});

// Delete active Request (Admin, or owner while still pending)
app.delete("/api/requests/:id", requireAuth, (req, res) => {
  const { id } = req.params;
  const sessionUser = (req as any).sessionUser as SessionPayload;

  const db = getDB();
  const reqItem = db.requests.find((r: MediaRequest) => r.id === id);

  if (!reqItem) {
    return sendApiError(res, 404, "NOT_FOUND", "Demande introuvable.");
  }

  const ownerId = typeof reqItem.requestedBy === "object" && reqItem.requestedBy ? reqItem.requestedBy.userId : "";
  const isOwner = Boolean(ownerId && ownerId === sessionUser.id);
  const hasOtherUserSeason =
    Array.isArray(reqItem.seasons) &&
    reqItem.seasons.some((s: any) => s.requestedBy?.userId && s.requestedBy.userId !== sessionUser.id);
  if (sessionUser.role !== "admin" && !(isOwner && reqItem.status === "pending" && !hasOtherUserSeason)) {
    return sendApiError(
      res,
      403,
      "FORBIDDEN",
      "Seul un administrateur peut supprimer cette demande (ou son auteur tant qu'elle est en attente et sans saison d'un autre utilisateur)."
    );
  }

  db.requests = db.requests.filter((r: MediaRequest) => r.id !== id);

  db.logs.unshift({
    id: nextEntityId("log_del_"),
    timestamp: new Date().toISOString(),
    service: "Jellyseerr",
    level: "warn",
    message: `La demande d'accès pour "${reqItem.title}" a été supprimée par ${sessionUser.username} (${sessionUser.role}).`
  });

  saveDB(db);
  invalidateDiscoverCache();
  res.json({ success: true, message: "Demande rejetée/supprimée avec succès." });
});

// Helper: safely match exactly ONE media item by ID or (normalized title + releaseYear) without conflicting IDs.
// Never matches on title alone.
function findUniqueSafeMatch<T>(
  candidates: T[],
  opts: {
    targetMediaId?: string;
    targetTmdbId?: number;
    targetTitle?: string;
    targetYear?: string;
    getMediaId?: (c: T) => string;
    getTmdbId?: (c: T) => number;
    getTitle?: (c: T) => string;
    getYear?: (c: T) => string;
    getType?: (c: T) => string;
    targetType?: string;
  }
): { match: T | null; reason: "ok" | "not_found" | "ambiguous" } {
  const norm = (s?: string) => (s || "").trim().toLowerCase().replace(/\s+/g, " ");
  const hasTargetId = Boolean(opts.targetTmdbId && opts.targetTmdbId > 0);
  const targetTitle = norm(opts.targetTitle);
  const targetYear = (opts.targetYear || "").trim().slice(0, 4);

  const scoped = opts.targetType && opts.getType
    ? candidates.filter((c) => opts.getType!(c) === opts.targetType)
    : candidates;

  // 1. Exact mediaId match
  if (opts.targetMediaId && opts.getMediaId) {
    const byMediaId = scoped.filter((c) => opts.getMediaId!(c) === opts.targetMediaId);
    if (byMediaId.length === 1) return { match: byMediaId[0], reason: "ok" };
    if (byMediaId.length > 1) return { match: null, reason: "ambiguous" };
  }

  // 2. Exact positive numeric TMDB ID match
  if (hasTargetId && opts.getTmdbId) {
    const byTmdb = scoped.filter((c) => Number(opts.getTmdbId!(c)) === opts.targetTmdbId);
    if (byTmdb.length === 1) return { match: byTmdb[0], reason: "ok" };
    if (byTmdb.length > 1) return { match: null, reason: "ambiguous" };
  }

  // 3. Title + Year fallback (ONLY when both present, unique result, and NO conflicting TMDB ID)
  if (targetTitle && targetYear && opts.getTitle && opts.getYear) {
    const byTitleYear = scoped.filter((c) => {
      if (norm(opts.getTitle!(c)) !== targetTitle) return false;
      const candYear = (opts.getYear!(c) || "").trim().slice(0, 4);
      if (!candYear || candYear !== targetYear) return false;
      if (hasTargetId && opts.getTmdbId) {
        const candTmdb = Number(opts.getTmdbId!(c));
        if (candTmdb > 0 && candTmdb !== opts.targetTmdbId) return false;
      }
      return true;
    });
    if (byTitleYear.length === 1) return { match: byTitleYear[0], reason: "ok" };
    if (byTitleYear.length > 1) return { match: null, reason: "ambiguous" };
  }

  // Check if title alone would have been ambiguous/unsafe
  if (targetTitle && opts.getTitle) {
    const titleOnly = scoped.filter((c) => norm(opts.getTitle!(c)) === targetTitle);
    if (titleOnly.length > 0) return { match: null, reason: "ambiguous" };
  }

  return { match: null, reason: "not_found" };
}

// Management Endpoint: Delete from Radarr / Sonarr
app.post("/api/media/manage/delete-agent", requireAdmin, async (req, res) => {
  const body = validateBody(deleteAgentSchema, req.body, res);
  if (!body) return;
  const { mediaId, tmdbId, title, releaseYear, type } = body;

  const settings = getDB().settings;
  const cleanId = String(tmdbId ?? mediaId ?? "").replace(/^(movie_|tv_|jellyfin_|radarr_|sonarr_)/, "");
  const tmdbIdNum = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : 0;
  const targetYear = releaseYear !== undefined ? String(releaseYear).trim().slice(0, 4) : "";
  const mediaType = type === "tv" ? "tv" : "movie";

  let agentDeleted = false;
  let serviceName = mediaType === "movie" ? "Radarr" : "Sonarr";

  if (mediaType === "movie" && settings.radarrEnabled) {
    try {
      const radarrClient = createRadarrClient(settings);
      if (radarrClient) {
        const moviesRes = await radarrClient.getMovies();
        if (!moviesRes.ok || !Array.isArray(moviesRes.data)) {
          return sendApiError(
            res,
            502,
            "UPSTREAM_ERROR",
            `Impossible de vérifier la bibliothèque Radarr (HTTP ${moviesRes.status || 0}). Suppression annulée et demande locale conservée.`
          );
        }
        const { match: rMovie, reason } = findUniqueSafeMatch(moviesRes.data, {
          targetTmdbId: tmdbIdNum,
          targetTitle: title,
          targetYear,
          getTmdbId: (m: any) => Number(m.tmdbId) || 0,
          getTitle: (m: any) => String(m.title || ""),
          getYear: (m: any) => String(m.year || ""),
        });
        if (reason === "ambiguous") {
          return sendApiError(
            res,
            409,
            "AMBIGUOUS_MATCH",
            `Suppression annulée : correspondance Radarr ambiguë ou sans identifiant/année concordants pour "${title || mediaId}".`
          );
        }
        if (rMovie) {
          const deleteRes = await radarrClient.deleteMovie(rMovie.id, true);
          if (!deleteRes.ok) {
            console.error(`[Radarr API Error] Delete movie ${rMovie.id} failed: status ${deleteRes.status} - ${deleteRes.error || ""}`);
            return sendApiError(
              res,
              502,
              "UPSTREAM_ERROR",
              `Échec de la suppression dans Radarr (HTTP ${deleteRes.status || 0}). La demande locale a été conservée.`
            );
          }
          agentDeleted = true;
        }
      }
    } catch (err) {
      console.error("Error deleting movie from Radarr:", err);
      return sendApiError(
        res,
        502,
        "UPSTREAM_ERROR",
        "Impossible de supprimer le film dans Radarr. La demande locale a été conservée."
      );
    }
  } else if (mediaType === "tv" && settings.sonarrEnabled) {
    try {
      const sonarrClient = createSonarrClient(settings);
      if (sonarrClient) {
        const seriesRes = await sonarrClient.getSeries();
        if (!seriesRes.ok || !Array.isArray(seriesRes.data)) {
          return sendApiError(
            res,
            502,
            "UPSTREAM_ERROR",
            `Impossible de vérifier la bibliothèque Sonarr (HTTP ${seriesRes.status || 0}). Suppression annulée et demande locale conservée.`
          );
        }
        const { match: sSeries, reason } = findUniqueSafeMatch(seriesRes.data, {
          targetTmdbId: tmdbIdNum,
          targetTitle: title,
          targetYear,
          getTmdbId: (s: any) => Number(s.tmdbId) || 0,
          getTitle: (s: any) => String(s.title || ""),
          getYear: (s: any) => String(s.year || ""),
        });
        if (reason === "ambiguous") {
          return sendApiError(
            res,
            409,
            "AMBIGUOUS_MATCH",
            `Suppression annulée : correspondance Sonarr ambiguë ou sans identifiant/année concordants pour "${title || mediaId}".`
          );
        }
        if (sSeries) {
          const deleteRes = await sonarrClient.deleteSeries(sSeries.id, true);
          if (!deleteRes.ok) {
            console.error(`[Sonarr API Error] Delete series ${sSeries.id} failed: status ${deleteRes.status} - ${deleteRes.error || ""}`);
            return sendApiError(
              res,
              502,
              "UPSTREAM_ERROR",
              `Échec de la suppression dans Sonarr (HTTP ${deleteRes.status || 0}). La demande locale a été conservée.`
            );
          }
          agentDeleted = true;
        }
      }
    } catch (err) {
      console.error("Error deleting series from Sonarr:", err);
      return sendApiError(
        res,
        502,
        "UPSTREAM_ERROR",
        "Impossible de supprimer la série dans Sonarr. La demande locale a été conservée."
      );
    }
  }

  // Reload DB after await and remove ONLY a safely matched request (never by title alone)
  const liveDb = getDB();
  const { match: reqMatch, reason: reqReason } = findUniqueSafeMatch<MediaRequest>(liveDb.requests, {
    targetMediaId: mediaId,
    targetTmdbId: tmdbIdNum,
    targetTitle: title,
    targetYear,
    targetType: mediaType,
    getMediaId: (r) => r.mediaId,
    getTmdbId: (r) => parseInt(String(r.tmdbId || "0"), 10) || 0,
    getTitle: (r) => r.title || "",
    getYear: (r) => (r.releaseYear || r.releaseDate || "").slice(0, 4),
    getType: (r) => r.type,
  });

  if (!agentDeleted && !reqMatch) {
    return sendApiError(
      res,
      reqReason === "ambiguous" ? 409 : 404,
      reqReason === "ambiguous" ? "AMBIGUOUS_MATCH" : "NOT_FOUND",
      reqReason === "ambiguous"
        ? `Suppression annulée : plusieurs entrées correspondent à "${title || mediaId}" ou identifiant/année insuffisants.`
        : `Aucun média correspondant trouvé de manière sûre pour "${title || mediaId}".`
    );
  }

  if (reqMatch) {
    liveDb.requests = liveDb.requests.filter((r: MediaRequest) => r.id !== reqMatch.id);
  }

  liveDb.logs.unshift({
    id: nextEntityId("log_agent_del_"),
    timestamp: new Date().toISOString(),
    service: serviceName,
    level: "warn",
    message: `Média "${title || mediaId}" supprimé de ${serviceName} avec tous les fichiers associés.`
  });

  saveDB(liveDb);
  invalidateDiscoverCache();
  return res.json({ 
    success: true, 
    agentDeleted,
    message: `Ce contenu a été supprimé de ${serviceName} ainsi que de la liste des demandes.` 
  });
});

// Management Endpoint: Reset request data
app.post("/api/media/manage/reset-request", requireAdmin, (req, res) => {
  const body = validateBody(resetRequestSchema, req.body, res);
  if (!body) return;
  const { mediaId, tmdbId, title, releaseYear, type } = body;
  const db = getDB();
  const cleanId = String(tmdbId ?? mediaId ?? "").replace(/^(movie_|tv_|jellyfin_|radarr_|sonarr_)/, "");
  const tmdbIdNum = /^\d+$/.test(cleanId) ? parseInt(cleanId, 10) : 0;
  const targetYear = releaseYear !== undefined ? String(releaseYear).trim().slice(0, 4) : "";

  const { match: reqMatch, reason } = findUniqueSafeMatch<MediaRequest>(db.requests, {
    targetMediaId: mediaId,
    targetTmdbId: tmdbIdNum,
    targetTitle: title,
    targetYear,
    targetType: type,
    getMediaId: (r) => r.mediaId,
    getTmdbId: (r) => parseInt(String(r.tmdbId || "0"), 10) || 0,
    getTitle: (r) => r.title || "",
    getYear: (r) => (r.releaseYear || r.releaseDate || "").slice(0, 4),
    getType: (r) => r.type,
  });

  if (!reqMatch) {
    return sendApiError(
      res,
      reason === "ambiguous" ? 409 : 404,
      reason === "ambiguous" ? "AMBIGUOUS_MATCH" : "NOT_FOUND",
      reason === "ambiguous"
        ? `Réinitialisation annulée : correspondance ambiguë ou titre seul insuffisant pour "${title || mediaId}".`
        : `Aucune demande correspondante trouvée pour "${title || mediaId}".`
    );
  }

  db.requests = db.requests.filter((r: MediaRequest) => r.id !== reqMatch.id);

  db.logs.unshift({
    id: nextEntityId("log_reset_"),
    timestamp: new Date().toISOString(),
    service: "Jellyseerr",
    level: "info",
    message: `Les données et demandes pour "${reqMatch.title || title || mediaId}" ont été réinitialisées.`
  });

  saveDB(db);
  invalidateDiscoverCache();
  return res.json({ 
    success: true, 
    message: "Toutes les données associées à ce contenu ont été réinitialisées avec succès." 
  });
});

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

// Known video file extensions
const KNOWN_VIDEO_EXTENSIONS = new Set([
  '.mkv', '.mp4', '.avi', '.mov', '.wmv', '.ts', '.m2ts', 
  '.webm', '.flv', '.vob', '.iso', '.m4v', '.strm', '.divx'
]);

/**
 * Validates and resolves video release files, handling release names
 * that lack an explicit video extension (e.g., 'Le.Robot.Sauvage.2024.MULTI.VFF.1080P.WEB.EAC3.x265-CHiLL')
 */
export function parseAndValidateReleaseVideo(releaseName: string, filesInDirectory: string[] = []) {
  if (!releaseName) {
    return {
      isValid: false,
      extension: null,
      resolvedFilename: null,
      isReleaseFolder: false,
      errorMessage: "Aucun nom de release ou de fichier fourni."
    };
  }

  const cleanName = releaseName.trim();
  const lastDotIndex = cleanName.lastIndexOf('.');
  let detectedExt = lastDotIndex !== -1 ? cleanName.substring(lastDotIndex).toLowerCase() : '';

  // 1. Check if the string ends with a known video extension
  if (detectedExt && KNOWN_VIDEO_EXTENSIONS.has(detectedExt)) {
    return {
      isValid: true,
      extension: detectedExt,
      resolvedFilename: cleanName,
      isReleaseFolder: false,
      errorMessage: null
    };
  }

  // 2. The string does NOT end with a known video extension (e.g. ends with tag like .x265-CHiLL)
  // Search inside filesInDirectory for an actual video file
  if (filesInDirectory && filesInDirectory.length > 0) {
    const videoFiles = filesInDirectory.filter(f => {
      const dot = f.lastIndexOf('.');
      return dot !== -1 && KNOWN_VIDEO_EXTENSIONS.has(f.substring(dot).toLowerCase());
    });

    if (videoFiles.length > 0) {
      const primaryVideo = videoFiles[0];
      const videoExt = primaryVideo.substring(primaryVideo.lastIndexOf('.')).toLowerCase();
      return {
        isValid: true,
        extension: videoExt,
        resolvedFilename: primaryVideo,
        isReleaseFolder: true,
        errorMessage: null
      };
    } else {
      return {
        isValid: false,
        extension: null,
        resolvedFilename: null,
        isReleaseFolder: true,
        errorMessage: `Aucun fichier vidéo trouvé dans le dossier "${cleanName}".`
      };
    }
  }

  // 3. Default to .mkv container for release folder names without explicit file extension
  const defaultContainerExt = '.mkv';
  return {
    isValid: true,
    extension: defaultContainerExt,
    resolvedFilename: `${cleanName}${defaultContainerExt}`,
    isReleaseFolder: true,
    errorMessage: null,
    autoFormattedContainer: true
  };
}

/**
 * Sanitizes and normalizes queue items from Radarr/Sonarr/Downloaders to automatically
 * resolve release names ending with release group tags (e.g., .x265-CHiLL) without false blocks.
 */
function sanitizeReleaseQueueRecord(q: any) {
  if (!q) return q;

  let rawError = q.errorMessage || "";
  const statusMsgs: string[] = [];

  if (Array.isArray(q.statusMessages)) {
    for (const sm of q.statusMessages) {
      if (sm.title) statusMsgs.push(sm.title);
      if (Array.isArray(sm.messages)) statusMsgs.push(...sm.messages);
    }
  }

  const fullErrorText = [rawError, ...statusMsgs].filter(Boolean).join(" ");

  // Only treat as false-positive extension error when the message explicitly complains about an invalid/unsupported extension
  const isFalseExtensionError =
    /unsupported extension|invalid video file|extension invalide/i.test(fullErrorText);

  if (isFalseExtensionError) {
    const releaseTitle = q.title || q.name || "Release";
    const resolved = parseAndValidateReleaseVideo(releaseTitle);

    // Only clear the error when the release name itself carries a real known video extension.
    // The .mkv default for extension-less release folder names is a guess, not evidence that the
    // import succeeded: rewriting real "invalid video file" failures as imported hides them.
    if (resolved.isValid && !resolved.autoFormattedContainer) {
      // Clear misleading error and mark auto-imported
      q.trackedDownloadStatus = 'ok';
      q.trackedDownloadState = 'imported';
      q.status = 'completed';
      q.errorMessage = null;
      q.statusMessages = [];
      q.autoImportMessage = `Release importée automatiquement en conteneur ${(resolved.extension || 'vidéo').toUpperCase()}.`;
    } else if (resolved.errorMessage) {
      q.errorMessage = resolved.errorMessage;
    }
  }

  return q;
}

function parseQueueRecord(rawQ: any, type: 'movie' | 'tv') {
  const q = sanitizeReleaseQueueRecord(rawQ);
  const size = Number(q.size) || 0;
  const sizeleft = Number(q.sizeleft) || 0;

  const rawStatus = String(q.status || 'downloading').toLowerCase();
  const trackedStatus = String(q.trackedDownloadStatus || 'ok').toLowerCase();
  const trackedState = String(q.trackedDownloadState || 'downloading').toLowerCase();

  // Extract statusMessage / errorMessage
  const errorMsgs: string[] = [];
  if (q.errorMessage && typeof q.errorMessage === 'string') {
    errorMsgs.push(q.errorMessage);
  }
  if (Array.isArray(q.statusMessages)) {
    for (const sm of q.statusMessages) {
      if (sm.title) errorMsgs.push(sm.title);
      if (Array.isArray(sm.messages)) {
        errorMsgs.push(...sm.messages);
      }
    }
  }
  const errorMessage = errorMsgs.length > 0 ? Array.from(new Set(errorMsgs)).join(" — ") : null;

  // Check if item is completed & imported
  const isCompleted = rawStatus === 'completed' || (size > 0 && sizeleft === 0);
  const isImported = trackedState === 'imported' || (trackedStatus === 'ok' && trackedState !== 'importpending' && trackedState !== 'importing' && trackedState !== 'downloading');

  // Filter out completed & imported items with no errors or warnings
  if (isCompleted && isImported && !errorMessage && trackedStatus !== 'error' && trackedStatus !== 'warning') {
    return null;
  }

  // Calculate progress
  let progress = 0;
  if (size > 0) {
    progress = Math.min(100, Math.max(0, Math.round(((size - sizeleft) / size) * 100)));
  } else if (isCompleted) {
    progress = 100;
  }

  // Categorize status for UI badge
  let stateCategory: 'completed_importing' | 'downloading' | 'blocked_queued' | 'error' = 'downloading';
  let stateLabel = 'En cours';

  if (trackedStatus === 'error' || rawStatus === 'failed' || trackedState === 'failed' || trackedState === 'failedpending') {
    stateCategory = 'error';
    stateLabel = 'Erreur';
  } else if (
    trackedStatus === 'warning' || 
    rawStatus === 'warning' || 
    rawStatus === 'queued' || 
    rawStatus === 'delay' || 
    rawStatus === 'paused'
  ) {
    stateCategory = 'blocked_queued';
    if (trackedStatus === 'warning' || rawStatus === 'warning') {
      stateLabel = 'Bloqué / Avertissement';
    } else if (rawStatus === 'delay') {
      stateLabel = 'Retardé (Delay)';
    } else if (rawStatus === 'paused') {
      stateLabel = 'En pause';
    } else {
      stateLabel = 'Bloqué / En attente';
    }
  } else if (
    trackedState === 'importing' || 
    trackedState === 'imported' || 
    isCompleted
  ) {
    stateCategory = 'completed_importing';
    stateLabel = trackedState === 'importing' ? 'Importation en cours' : 'Terminé / Import en cours';
  } else {
    stateCategory = 'downloading';
    stateLabel = 'En cours';
  }

  // Format timeleft
  let timeleftFormatted = q.timeleft || q.estimatedCompletionTime || 'En cours';
  if (stateCategory === 'completed_importing') {
    timeleftFormatted = 'Importation...';
  } else if (stateCategory === 'error') {
    timeleftFormatted = 'Erreur détectée';
  } else if (rawStatus === 'paused') {
    timeleftFormatted = 'En pause';
  } else if (rawStatus === 'queued') {
    timeleftFormatted = 'En file d\'attente';
  }

  let title = "Titre inconnu";
  let subtitle: string | undefined = undefined;
  let posterUrl = "";

  const settings = getDB().settings;
  if (type === 'movie') {
    title = q.movie?.title || q.title || "Film inconnu";
    posterUrl = resolveArrImageUrl(q.movie?.images, 'poster', 'radarr');
  } else {
    title = q.series?.title || q.title || "Série inconnue";
    posterUrl = resolveArrImageUrl(q.series?.images, 'poster', 'sonarr');
    if (q.episode) {
      subtitle = `S${String(q.episode.seasonNumber || 1).padStart(2, '0')}E${String(q.episode.episodeNumber || 1).padStart(2, '0')}${q.episode.title ? ` - ${q.episode.title}` : ''}`;
    }
  }

  const movieId = q.movieId || q.movie?.id;
  const episodeId = q.episodeId || q.episode?.id;
  const customFormatScore = q.customFormatScore ?? q.movie?.customFormatScore ?? q.episode?.customFormatScore ?? 0;
  const isCustomFormatBlocked = Boolean(
    errorMessage && (
      errorMessage.toLowerCase().includes("not a custom format upgrade") ||
      errorMessage.toLowerCase().includes("custom format") ||
      errorMessage.toLowerCase().includes("score")
    )
  );

  return {
    id: `${type}_q_${q.id}`,
    title,
    subtitle,
    type,
    movieId,
    episodeId,
    customFormatScore,
    isCustomFormatBlocked,
    posterUrl: posterUrl || (type === 'movie' 
      ? 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?w=500' 
      : 'https://images.unsplash.com/photo-1574375927938-d5a98e8ffe85?w=500'),
    size,
    sizeleft,
    progress,
    status: rawStatus,
    stateCategory,
    stateLabel,
    trackedDownloadStatus: trackedStatus,
    trackedDownloadState: trackedState,
    errorMessage,
    timeleft: timeleftFormatted,
    downloadClient: q.downloadClient || (type === 'movie' ? 'qBittorrent' : 'SABnzbd'),
    protocol: q.protocol || "torrent",
    quality: q.quality?.quality?.name || "HD-1080p",
    sizeFormatted: formatBytes(size),
    sizeleftFormatted: formatBytes(sizeleft),
    hash: q.downloadId ? String(q.downloadId).toLowerCase() : undefined,
    releaseTitle: q.title || ""
  };
}

let lastQbitConnectedState: boolean | null = null;

// Get Active Downloads Queue (Radarr + Sonarr + qBittorrent live enrichment)
app.get("/api/downloads", requireAdmin, async (req, res) => {
  const db = getDB();
  try {
    const qbitClient = createQBittorrentClient(db.settings);

    const [radarrQueue, sonarrQueue, qbitTorrents, qbitTransfer] = await Promise.all([
      fetchRadarrQueue(db.settings),
      fetchSonarrQueue(db.settings),
      qbitClient ? qbitClient.getTorrents().catch(() => null) : Promise.resolve(null),
      qbitClient ? qbitClient.getTransferInfo().catch(() => null) : Promise.resolve(null)
    ]);

    const qbitConnected = Array.isArray(qbitTorrents);
    if (qbitClient && lastQbitConnectedState !== qbitConnected) {
      lastQbitConnectedState = qbitConnected;
      db.logs.unshift({
        id: nextEntityId("log_qbit_conn_"),
        timestamp: new Date().toISOString(),
        service: "qBittorrent",
        level: qbitConnected ? "info" : "warn",
        message: qbitConnected
          ? `qBittorrent connecté (${qbitTorrents!.length} torrent(s) suivi(s)).`
          : `Impossible de joindre qBittorrent (${db.settings.qbittorrentUrl || "URL non définie"}).`
      });
      if (db.logs.length > 150) db.logs = db.logs.slice(0, 150);
      saveDB(db);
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
      } else if (mapped.category === "blocked_queued" && stateCategory !== "error" && stateCategory !== "completed_importing") {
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
        sizeleftFormatted: typeof match.amount_left === "number" ? formatBytes(match.amount_left) : item.sizeleftFormatted,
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
        source: "arr+qbit"
      };
    };

    const radarrDownloads = radarrQueue
      .map((q: any) => parseQueueRecord(q, 'movie'))
      .filter((item): item is NonNullable<ReturnType<typeof parseQueueRecord>> => item !== null)
      .map(enrichWithQbit);

    const sonarrDownloads = sonarrQueue
      .map((q: any) => parseQueueRecord(q, 'tv'))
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
        const isTv = /S\d{1,2}E\d{1,2}|S\d{1,2}\b|saison\s*\d/i.test(t.name) || /sonarr|tv|serie/i.test(t.category || "");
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
          trackedDownloadStatus: mapped.category === "error" ? "error" : mapped.category === "blocked_queued" ? "warning" : "ok",
          errorMessage: mapped.category === "blocked_queued" && t.state.toLowerCase() === "stalleddl"
            ? "Aucune source connectée (stagnant dans qBittorrent)"
            : null,
          timeleft: mapped.isPaused ? "En pause" : formatQBitEta(t.eta),
          downloadClient: "qBittorrent",
          protocol: "torrent",
          quality: /2160p|4K/i.test(t.name) ? "2160p" : /1080p/i.test(t.name) ? "1080p" : /720p/i.test(t.name) ? "720p" : "Torrent",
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
          source: "qbit"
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
        totalTorrents: qbitTorrents ? qbitTorrents.length : 0
      }
    });
  } catch (err: any) {
    console.error("Error fetching downloads queue:", err);
    res.status(500).json({ error: "Impossible de récupérer la file de téléchargement.", downloads: [] });
  }
});

// qBittorrent Direct Torrent Controls (Admin only)
app.post("/api/downloads/qbit/:action", requireAdmin, async (req, res) => {
  const { action } = req.params;
  const body = validateBody(qbitActionBodySchema, req.body, res);
  if (!body) return;
  const { hash, deleteFiles } = body;
  const db = getDB();
  const qbitClient = createQBittorrentClient(db.settings);
  if (!qbitClient) {
    return sendApiError(res, 400, "SERVICE_NOT_CONFIGURED", "qBittorrent n'est pas activé ou configuré.");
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
        message: `qBittorrent a refusé la commande "${action}" pour le torrent ${hash.slice(0, 8)}...`
      });
      if (liveDb.logs.length > 150) liveDb.logs = liveDb.logs.slice(0, 150);
      saveDB(liveDb);
      return sendApiError(res, 502, "UPSTREAM_ERROR", "qBittorrent a refusé la commande.");
    }
    const actionLabel = action === "pause" ? "mis en pause" : action === "resume" ? "repris" : deleteFiles ? "supprimé (+ fichiers)" : "supprimé";
    const liveDb = getDB();
    liveDb.logs.unshift({
      id: nextEntityId("log_qbit_act_"),
      timestamp: new Date().toISOString(),
      service: "qBittorrent",
      level: "info",
      message: `Torrent ${hash.slice(0, 8)}... ${actionLabel} via qBittorrent.`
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
      message: `Erreur qBittorrent (${action}) : ${err?.message || "Erreur de communication"}`
    });
    if (liveDb.logs.length > 150) liveDb.logs = liveDb.logs.slice(0, 150);
    saveDB(liveDb);
    return sendApiError(res, 500, "INTERNAL_ERROR", err?.message || "Erreur de communication avec qBittorrent.");
  }
});

// Endpoint to validate & resolve release video files (handling release folder names without explicit extensions)
app.post("/api/releases/validate", requireAdmin, (req, res) => {
  const body = validateBody(releaseValidateSchema, req.body, res);
  if (!body) return;
  const { releaseName, files } = body;

  const result = parseAndValidateReleaseVideo(releaseName, Array.isArray(files) ? files : []);
  res.json({
    releaseName,
    ...result
  });
});

const releasesSearchCache = new Map<string, { ts: number; releases: any[] }>();
const RELEASES_CACHE_TTL_MS = 180_000; // 3 minutes
const RELEASES_CACHE_MAX_ENTRIES = 100;

// Endpoint for Interactive Search of Releases (Sonarr/Radarr)
app.get("/api/releases/search", requireAdmin, async (req, res) => {
  const startedAt = Date.now();
  const db = getDB();
  const service = ((req.query.service as string) || (req.query.type === "movie" ? "radarr" : "sonarr")).toLowerCase();
  const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
  let movieId = req.query.movieId ? parseInt(req.query.movieId as string) : null;
  let episodeId = req.query.episodeId ? parseInt(req.query.episodeId as string) : null;
  let seriesId = req.query.seriesId ? parseInt(req.query.seriesId as string) : null;
  if (movieId && (isNaN(movieId) || movieId > 2147483647)) movieId = null;
  if (episodeId && (isNaN(episodeId) || episodeId > 2147483647)) episodeId = null;
  if (seriesId && (isNaN(seriesId) || seriesId > 2147483647)) seriesId = null;

  let tmdbId = req.query.tmdbId ? parseInt(req.query.tmdbId as string) : (req.query.id ? parseInt(String(req.query.id).replace(/[^0-9]/g, "")) : null);
  if (tmdbId && (isNaN(tmdbId) || tmdbId > 2147483647)) tmdbId = null;
  const title = (req.query.title as string) || "";
  const seasonNumber = req.query.seasonNumber ? parseInt(req.query.seasonNumber as string) : null;
  const episodeNumber = req.query.episodeNumber ? parseInt(req.query.episodeNumber as string) : null;

  const cacheKey = `${service}|${movieId || ""}|${seriesId || ""}|${episodeId || ""}|${tmdbId || ""}|${title.toLowerCase()}|${seasonNumber ?? ""}|${episodeNumber ?? ""}`;
  // Keys include the free-form title query: evict stale entries and cap size so
  // arbitrary searches cannot grow this Map forever.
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
        return res.status(400).json({ error: "L'intégration Radarr n'est pas activée ou configurée." });
      }

      if (!movieId) {
        const findInRadarr = async () => {
          const moviesRes = await client.getMovies();
          if (moviesRes.ok && Array.isArray(moviesRes.data)) {
            const matched = moviesRes.data.find((m: any) =>
              (tmdbId && m.tmdbId === tmdbId) ||
              (title && m.title && m.title.toLowerCase() === title.toLowerCase()) ||
              (title && m.originalTitle && m.originalTitle.toLowerCase() === title.toLowerCase())
            );
            if (matched) return matched.id;
          }
          return null;
        };

        movieId = await findInRadarr();

        // If still not in Radarr but exists as an approved request in Jellyseerr, register it in Radarr first
        if (!movieId) {
          const matchingReq = (db.requests || []).find((r: MediaRequest) =>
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
        return res.status(404).json({ error: "Ce film n'est pas encore présent dans Radarr. Veuillez d'abord l'ajouter ou le demander." });
      }

      const relRes = await client.fetchReleases(movieId);
      if (relRes.ok && Array.isArray(relRes.data)) {
        releases = relRes.data;
      } else {
        throw new Error(relRes.error || `Erreur HTTP ${relRes.status} de Radarr`);
      }
    } else {
      // Sonarr
      const client = createSonarrClient(db.settings);
      if (!client) {
        return res.status(400).json({ error: "L'intégration Sonarr n'est pas activée ou configurée." });
      }

      if (!episodeId && !seriesId) {
        const findInSonarr = async () => {
          const seriesRes = await client.getSeries();
          if (seriesRes.ok && Array.isArray(seriesRes.data)) {
            const matchedSeries = seriesRes.data.find((s: any) =>
              (tmdbId && (s.tvdbId === tmdbId || s.tmdbId === tmdbId)) ||
              (title && s.title && s.title.toLowerCase() === title.toLowerCase())
            );
            if (matchedSeries) return matchedSeries.id;
          }
          return null;
        };

        seriesId = await findInSonarr();

        if (!seriesId) {
          const matchingReq = (db.requests || []).find((r: MediaRequest) =>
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
        // Resolve specific episodeId
        try {
          const epRes = await client.getEpisodes(seriesId);
          if (epRes.ok && Array.isArray(epRes.data)) {
            const matchedEp = epRes.data.find((e: any) => e.seasonNumber === seasonNumber && e.episodeNumber === episodeNumber);
            if (matchedEp) episodeId = matchedEp.id;
          }
        } catch (e) {
          console.warn("Could not fetch episodes for seriesId:", seriesId);
        }
      }

      if (!episodeId && !seriesId) {
        return res.status(404).json({ error: "Cette série n'est pas encore présente dans Sonarr. Veuillez d'abord l'ajouter ou la demander." });
      }

      const relRes = await client.fetchReleases({ episodeId: episodeId || undefined, seriesId: seriesId || undefined });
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
    return res.status(500).json({ error: err.message || "Erreur lors de la recherche des releases." });
  }
});

// Endpoint for Grabbing/Downloading a Release
app.post("/api/releases/grab", requireAdmin, async (req, res) => {
  const db = getDB();
  const body = validateBody(releaseGrabSchema, req.body, res);
  if (!body) return;
  const { service, release } = body;

  try {
    if (service === "radarr") {
      const client = createRadarrClient(db.settings);
      if (!client) {
        return sendApiError(res, 400, "SERVICE_NOT_CONFIGURED", "Radarr n'est pas activé ou configuré.");
      }
      const grabRes = await client.grabRelease(release);
      if (!grabRes.ok) {
        throw new Error(grabRes.error || "Échec de l'envoi de la release à Radarr.");
      }
    } else {
      const client = createSonarrClient(db.settings);
      if (!client) {
        return sendApiError(res, 400, "SERVICE_NOT_CONFIGURED", "Sonarr n'est pas activé ou configuré.");
      }
      const grabRes = await client.grabRelease(release);
      if (!grabRes.ok) {
        throw new Error(grabRes.error || "Échec de l'envoi de la release à Sonarr.");
      }
    }

    db.logs.unshift({
      id: nextEntityId("log_grab_"),
      timestamp: new Date().toISOString(),
      service: service === "radarr" ? "Radarr" : "Sonarr",
      level: "info",
      message: `Release "${release.title || 'inconnue'}" envoyée au téléchargement.`
    });
    saveDB(db);

    return res.json({ success: true, message: "Release envoyée au téléchargement avec succès !" });
  } catch (err: any) {
    console.error("Error grabbing release:", err);
    return sendApiError(res, 502, "UPSTREAM_ERROR", err.message || "Erreur lors du téléchargement de la release.");
  }
});
// Statuses that must never be rewritten by a late/retried forward or sync callback
function isFinalizedRequestStatus(status: string | undefined): boolean {
  return status === "declined" || status === "available" || status === "partially_available" || status === "downloading";
}

app.post("/api/requests/:id/sync", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const db = getDB();
  const request = db.requests.find((r: MediaRequest) => r.id === id);

  if (!request) {
    return sendApiError(res, 404, "NOT_FOUND", "Demande introuvable.");
  }
  if (request.status === "declined") {
    return sendApiError(res, 409, "REQUEST_DECLINED", "Cette demande a été refusée et ne peut pas être synchronisée.");
  }

  try {
    const result = await forwardRequestToAgent(request, db.settings);
    const liveDb = getDB();
    const liveReq = liveDb.requests.find((r: any) => r.id === id);

    if (!liveReq) {
      return sendApiError(res, 404, "NOT_FOUND", "Demande supprimée pendant la synchronisation.");
    }
    // Re-check the live status after the await: a concurrent decline or a background sync
    // may have finalized the request while the upstream call was in flight.
    const canTransition = !isFinalizedRequestStatus(liveReq.status);

    if (result.success) {
      if (canTransition) {
        liveReq.status = "approved";
        delete liveReq.forwardError;
      }
      liveDb.logs.unshift({
        id: nextEntityId("log_sync_ok_"),
        timestamp: new Date().toISOString(),
        service: request.type === "movie" ? "Radarr" : "Sonarr",
        level: "info",
        message: `Synchronisation manuelle de "${request.title}" vers ${request.type === "movie" ? "Radarr" : "Sonarr"} réussie : ${result.message}`
      });
      saveDB(liveDb);
      invalidateDiscoverCache();
      return res.json({ success: true, message: result.message, request: liveReq });
    } else {
      const errMsg = String(result.error || result.message || "Échec de synchronisation.");
      if (canTransition) {
        liveReq.status = "error";
        liveReq.forwardError = errMsg;
      }
      liveDb.logs.unshift({
        id: nextEntityId("log_sync_err_"),
        timestamp: new Date().toISOString(),
        service: request.type === "movie" ? "Radarr" : "Sonarr",
        level: "error",
        message: `Échec de synchronisation manuelle pour "${request.title}" : ${errMsg}`
      });
      saveDB(liveDb);
      invalidateDiscoverCache();
      return sendApiError(res, 400, "AGENT_SYNC_FAILED", errMsg);
    }
  } catch (err: any) {
    return sendApiError(res, 500, "INTERNAL_ERROR", err?.message || "Erreur interne lors de la synchronisation.");
  }
});

// Get Jellyseerr configuration settings
// Get public non-sensitive capabilities for any authenticated user (e.g. Jellyfin playback availability)
app.get("/api/settings/public", requireAuth, (_req, res) => {
  const db = getDB();
  const jellyfinEnabled = Boolean(db.settings?.jellyfinEnabled && db.settings?.jellyfinUrl);
  res.json({
    jellyfinEnabled,
    playbackEnabled: jellyfinEnabled,
  });
});

app.get("/api/settings", requireAdmin, (_req, res) => {
  const db = getDB();
  res.json({ settings: maskSettingsSecrets(db.settings) });
});

// Save settings with schema allowlist & secret-mask preservation
app.post("/api/settings", requireAdmin, (req, res) => {
  const patch = validateBody(settingsPatchSchema, req.body, res);
  if (!patch) return;

  const db = getDB();
  db.settings = mergeSettingsSafely(db.settings, patch);

  db.logs.unshift({
    id: nextEntityId("log_set_"),
    timestamp: new Date().toISOString(),
    service: "Jellyseerr",
    level: "info",
    message: "Paramètres d'intégration avec Radarr, Sonarr, et Jellyfin enregistrés et mis à jour."
  });

  saveDB(db);
  res.json({ settings: maskSettingsSecrets(db.settings) });
});

// Translate a failed Jellyfin login into an accurate status and message
// (typedUrl is empty when the configured server was used: its address is not shown to logged-out visitors)
function describeJellyfinLoginFailure(status: number, jellyfinUrl: string, typedUrl: string): { status: number; error: string } {
  const target = typedUrl ? `à l'adresse ${typedUrl}` : "configuré";
  if (status === 401 || status === 403) {
    return { status: 401, error: "Nom d'utilisateur ou mot de passe incorrect, ou compte Jellyfin désactivé." };
  }

  if (status === 0) {
    const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(jellyfinUrl);
    const dockerHint = isLoopback
      ? " Si Jellyseerr tourne dans Docker, « localhost » désigne le conteneur : utilisez l'adresse IP locale du serveur (ex : http://192.168.1.10:8096)."
      : "";
    return {
      status: 502,
      error: `Impossible de joindre le serveur Jellyfin ${target}. Vérifiez l'adresse et que le serveur est démarré.${dockerHint}`
    };
  }

  if (status >= 500 || status === 429) {
    return { status: 502, error: `Le serveur Jellyfin a répondu avec une erreur (HTTP ${status}). Réessayez dans quelques instants.` };
  }

  return { status: 502, error: `Le serveur ${target} répond, mais pas comme un serveur Jellyfin (HTTP ${status}). Vérifiez l'adresse et le port.` };
}

// Real Jellyfin Authentication and Sync Login endpoint (rate-limited, HttpOnly cookie only)
app.post("/api/auth/login", authLoginRateLimiter, async (req, res) => {
  const body = validateBody(loginSchema, req.body, res);
  if (!body) return;
  const { username, password } = body;

  // Lock login to the configured Jellyfin server once initialized (prevents fake-server login & API key exfiltration)
  const existingUrl = cleanUrl(getDB().settings?.jellyfinUrl || "");
  const typedUrl = cleanUrl(body.jellyfinUrl || "");
  if (existingUrl && typedUrl && !isSameServerOrigin(existingUrl, typedUrl)) {
    return sendApiError(
      res,
      400,
      "JELLYFIN_URL_MISMATCH",
      "Un serveur Jellyfin est déjà configuré. Modifiez son adresse uniquement depuis les Paramètres administrateur."
    );
  }
  const jellyfinUrl = existingUrl || typedUrl;
  if (!jellyfinUrl) {
    return sendApiError(res, 400, "SERVICE_NOT_CONFIGURED", "Aucun serveur Jellyfin n'est configuré. Saisissez son adresse pour vous connecter.");
  }

  try {
    const client = new JellyfinClient({ url: jellyfinUrl });
    console.log(`Tentative de connexion à Jellyfin : ${jellyfinUrl} pour ${username}`);

    const authRes = await client.authenticateByName(username, password);

    if (!authRes.ok) {
      console.error(`Jellyfin authentication failed: ${authRes.status} - ${authRes.error}`);
      const failure = describeJellyfinLoginFailure(authRes.status, jellyfinUrl, typedUrl);
      return sendApiError(res, failure.status, failure.status === 401 ? "INVALID_CREDENTIALS" : "UPSTREAM_ERROR", failure.error);
    }

    const data: any = authRes.data;
    const accessToken = data.AccessToken;
    const jUser = data.User;

    if (!accessToken || !jUser) {
      return sendApiError(res, 502, "UPSTREAM_ERROR", "Le serveur Jellyfin n'a pas renvoyé de jeton de session valide.");
    }

    // Perform Jellyfin API key probe BEFORE loading live DB snapshot to avoid stale saveDB after await
    const initialSettings = getDB().settings;
    const isJellyfinAdmin = jUser.Policy?.IsAdministrator || false;
    const cleanedJUrl = cleanUrl(jellyfinUrl);
    const storedUrl = cleanUrl(initialSettings.jellyfinUrl || cleanedJUrl);
    const existingKey = String(initialSettings.jellyfinApiKey || "");
    let existingKeyCheckStatus: number | null = null;
    if (isJellyfinAdmin && existingKey && isSameServerOrigin(storedUrl, cleanedJUrl)) {
      // Probe only the already-configured Jellyfin URL, never an arbitrary typed URL
      try {
        const checkRes = await fetch(`${storedUrl}/System/Info`, {
          headers: buildJellyfinHeaders(existingKey),
          signal: AbortSignal.timeout(5000),
        });
        existingKeyCheckStatus = checkRes.status;
      } catch {
        existingKeyCheckStatus = null;
      }
    }

    // Reload fresh DB immediately before synchronous mutation + saveDB
    const db = getDB();
    if (!db.users) {
      db.users = [];
    }

    let localUser = db.users.find((u: any) => u.id === jUser.Id || u.username.toLowerCase() === jUser.Name.toLowerCase());

    if (!localUser) {
      localUser = {
        id: jUser.Id,
        username: jUser.Name,
        email: `${jUser.Name.toLowerCase()}@jellyfin.local`,
        role: isJellyfinAdmin ? "admin" : "user",
        permissions: {
          canRequest: true,
          canApprove: isJellyfinAdmin,
          canReject: isJellyfinAdmin,
          canManageSettings: isJellyfinAdmin
        }
      };
      db.users.push(localUser);
    } else {
      localUser.id = jUser.Id;
      localUser.role = isJellyfinAdmin ? "admin" : "user";
      // Preserve permissions configured by an admin; only fill in missing keys with defaults.
      localUser.permissions = {
        canRequest: true,
        canApprove: isJellyfinAdmin,
        canReject: isJellyfinAdmin,
        canManageSettings: isJellyfinAdmin,
        ...(localUser.permissions || {}),
      };
    }

    if (!db.settings.jellyfinUrl) {
      db.settings.jellyfinUrl = cleanedJUrl;
    }
    if (
      isJellyfinAdmin &&
      shouldReplaceJellyfinApiKey({
        isAdmin: isJellyfinAdmin,
        existingUrl: cleanUrl(db.settings.jellyfinUrl || ""),
        targetUrl: cleanedJUrl,
        existingKey: String(db.settings.jellyfinApiKey || ""),
        existingKeyCheckStatus,
      })
    ) {
      const hadKey = Boolean(String(db.settings.jellyfinApiKey || "").trim());
      db.settings.jellyfinApiKey = accessToken;
      cachedJellyfinUserId = null;
      db.logs.unshift({
        id: nextEntityId("log_jf_key_refresh_"),
        timestamp: new Date().toISOString(),
        service: "Jellyfin",
        level: "warn",
        message: hadKey
          ? "Clé API Jellyfin expirée (HTTP 401) : remplacée temporairement par le jeton de session admin. Pensez à configurer une clé API statique dans Jellyfin → Clés API."
          : "Aucune clé API Jellyfin définie : jeton de session admin enregistré temporairement. Pensez à configurer une clé API statique.",
      });
    }

    // Log connection
    db.logs.unshift({
      id: nextEntityId("log_login_"),
      timestamp: new Date().toISOString(),
      service: "Jellyfin",
      level: "info",
      message: `Utilisateur "${jUser.Name}" connecté avec succès. Rôle : ${localUser.role}.`
    });

    saveDB(db);
    setSessionCookie(res, localUser, req);

    return res.json({
      success: true,
      jellyfinUrl: cleanedJUrl,
      user: localUser
    });

  } catch (err: any) {
    console.error("Jellyfin auth exception:", err);
    return sendApiError(
      res,
      502,
      "UPSTREAM_ERROR",
      `Impossible de contacter le serveur Jellyfin à l'adresse spécifiée. Vérifiez l'adresse locale et réessayez. Détails : ${err.message || err}`
    );
  }
});

// Verify active server-side HttpOnly session
app.get("/api/auth/me", (req, res) => {
  const session = getRequestSession(req);
  if (!session) {
    return res.status(401).json({
      authenticated: false,
      error: { code: "UNAUTHORIZED", message: "Session absente ou expirée.", details: [] },
    });
  }
  const db = getDB();
  const user = (db.users || []).find((u: User) => u.id === session.id);
  if (!user) {
    clearSessionCookie(res);
    return res.status(401).json({
      authenticated: false,
      error: { code: "UNAUTHORIZED", message: "Utilisateur introuvable.", details: [] },
    });
  }
  return res.json({ authenticated: true, user });
});

// Clear HttpOnly session cookie on logout
app.post("/api/auth/logout", (_req, res) => {
  clearSessionCookie(res);
  return res.json({ success: true });
});

// Real connection tests trigger (Radarr, Sonarr or Jellyfin verification)
app.post("/api/test-connection", requireAdmin, async (req, res) => {
  const body = validateBody(testConnectionSchema, req.body, res);
  if (!body) return;
  const { service } = body;
  const settings = getDB().settings;
  const appendTestLog = (entry: Omit<ActivityLog, "id" | "timestamp">) => {
    const liveDb = getDB();
    liveDb.logs.unshift({
      id: nextEntityId("log_test_"),
      timestamp: new Date().toISOString(),
      ...entry,
    });
    if (liveDb.logs.length > 150) liveDb.logs = liveDb.logs.slice(0, 150);
    saveDB(liveDb);
  };

  // Log connection start
  appendTestLog({
    service: service as any,
    level: "info",
    message: `Test de connexion initié vers l'API de ${service}...`
  });

  try {
    if (service === "Radarr") {
      const client = createRadarrClient(settings);
      if (!client) {
        return res.status(400).json({ error: "L'intégration Radarr n'est pas activée ou configurée." });
      }

      const statusRes = await client.getSystemStatus();
      if (!statusRes.ok) {
        throw new Error(statusRes.error || `Réponse HTTP ${statusRes.status}`);
      }

      const info = statusRes.data;
      appendTestLog({
        service: "Radarr",
        level: "info",
        message: `Connexion à Radarr vérifiée avec succès. Version de Radarr : ${info?.version || "Inconnue"}`
      });
      return res.json({ success: true, message: `Connexion à Radarr établie avec succès ! Version : ${info?.version || "Inconnue"}` });
    } 
    
    if (service === "Sonarr") {
      const client = createSonarrClient(settings);
      if (!client) {
        return res.status(400).json({ error: "L'intégration Sonarr n'est pas activée ou configurée." });
      }

      const statusRes = await client.getSystemStatus();
      if (!statusRes.ok) {
        throw new Error(statusRes.error || `Réponse HTTP ${statusRes.status}`);
      }

      const info = statusRes.data;
      appendTestLog({
        service: "Sonarr",
        level: "info",
        message: `Connexion à Sonarr vérifiée avec succès. Version de Sonarr : ${info?.version || "Inconnue"}`
      });
      return res.json({ success: true, message: `Connexion à Sonarr établie avec succès ! Version : ${info?.version || "Inconnue"}` });
    }

    if (service === "Jellyfin") {
      const client = createJellyfinClient(settings);
      if (!client) {
        return res.status(400).json({ error: "L'intégration Jellyfin n'est pas activée ou configurée." });
      }

      const infoRes = await client.getSystemInfo();
      if (!infoRes.ok) {
        throw new Error(infoRes.error || `Réponse HTTP ${infoRes.status}`);
      }

      const info = infoRes.data;
      appendTestLog({
        service: "Jellyfin",
        level: "info",
        message: `Connexion à Jellyfin vérifiée avec succès. Nom du serveur : ${info?.ServerName || "Inconnu"}`
      });
      return res.json({ success: true, message: `Connexion à Jellyfin établie avec succès ! Nom du serveur : ${info?.ServerName || "Inconnu"}` });
    }

    if (service === "qBittorrent") {
      const client = createQBittorrentClient(settings);
      if (!client) {
        return res.status(400).json({ error: "L'intégration qBittorrent n'est pas activée ou configurée." });
      }
      const version = await client.getVersion();
      appendTestLog({
        service: "qBittorrent",
        level: "info",
        message: `Connexion à qBittorrent vérifiée avec succès. Version : ${version || "Inconnue"}`
      });
      return res.json({ success: true, message: `Connexion à qBittorrent établie ! Version : ${version || "Inconnue"}` });
    }

    throw new Error("Service non pris en charge.");

  } catch (err: any) {
    appendTestLog({
      service: service as any,
      level: "error",
      message: `Échec de connexion vers ${service}. Erreur : ${err.message || err}`
    });
    return res.status(500).json({ error: `Impossible de se connecter à ${service}. Assurez-vous que l'URL est correcte, que le service est actif et accessible. Détails : ${err.message || err}` });
  }
});

// Retrieve system activity logs (supports filtering & optional pagination)
app.get("/api/logs", requireAdmin, (req, res) => {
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

  const hasExplicitPagination = req.query.page !== undefined || req.query.pageSize !== undefined || req.query.limit !== undefined;
  const paginated = paginateArray(
    filtered,
    req.query,
    hasExplicitPagination ? 50 : Math.max(filtered.length, 1),
    500
  );
  res.json({ logs: paginated.items, ...paginated });
});

// Get metrics state (authenticated users only)
app.get("/api/stats", requireAuth, (_req, res) => {
  const db = getDB();
  const requests = db.requests;

  const stats = {
    totalRequests: requests.length,
    pendingRequests: requests.filter((r: MediaRequest) => r.status === "pending").length,
    approvedRequests: requests.filter((r: MediaRequest) => r.status === "approved" || r.status === "downloading").length,
    availableRequests: requests.filter((r: MediaRequest) => r.status === "available").length,
  };

  res.json({ stats });
});

// --- CRON SCHEDULED TASKS ENDPOINTS ---
app.get("/api/jobs", requireAdmin, async (req, res) => {
  try {
    const sqliteDB = await getSQLiteDB();
    const jobs = dbGetJobs(sqliteDB);
    const scanState = dbGetScanState(sqliteDB);
    const decorated = jobs.map(j => decorateJob(j, scanState));
    return res.json({ jobs: decorated, scanState });
  } catch (err: any) {
    console.error("Error fetching jobs:", err);
    return res.status(500).json({ error: err.message || "Erreur lors de la récupération des tâches." });
  }
});

app.post("/api/jobs/:id/run", requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const result = await executeJob(id, true);
    return res.json(result);
  } catch (err: any) {
    console.error(`Error executing job ${req.params.id}:`, err);
    return res.status(500).json({ error: err.message || "Erreur lors de l'exécution de la tâche." });
  }
});

app.put("/api/jobs/:id", requireAdmin, async (req, res) => {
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
app.get("/api/cache/stats", requireAdmin, (req, res) => {
  try {
    return res.json({ caches: getAllCacheStats() });
  } catch (err: any) {
    console.error("Error fetching cache stats:", err);
    return res.status(500).json({ error: "Erreur lors de la récupération des statistiques de cache." });
  }
});

app.post("/api/cache/clear/:id?", requireAdmin, (req, res) => {
  try {
    const cacheId = req.params.id || req.body?.id || "all";
    const success = clearCacheById(cacheId);
    return res.json({
      success,
      message: cacheId === "all" ? "Tous les caches ont été vidés avec succès." : `Le cache "${cacheId}" a été vidé avec succès.`
    });
  } catch (err: any) {
    console.error("Error clearing cache:", err);
    return res.status(500).json({ error: "Erreur lors du vidage du cache." });
  }
});


function syncJellyfinUsersFromList(jellyfinUsers: any[], db: any): void {
  if (!db.users) db.users = [];

  const liveIds = new Set(jellyfinUsers.map((ju: any) => String(ju.Id)));
  const liveNames = new Set(jellyfinUsers.map((ju: any) => String(ju.Name || "").toLowerCase()));
  const hasJellyfinAdmin = jellyfinUsers.some((ju: any) => ju.Policy?.IsAdministrator);

  // Prune stale Jellyfin users removed from the Jellyfin server, and remove the old mock admin once real Jellyfin admins exist
  db.users = db.users.filter((u: any) => {
    if (hasJellyfinAdmin && (u.id === "user_admin" || u.email === "hley59@gmail.com")) {
      return false;
    }
    if (u.email && u.email.endsWith("@jellyfin.local")) {
      return liveIds.has(String(u.id)) || liveNames.has(String(u.username || "").toLowerCase());
    }
    return true;
  });

  jellyfinUsers.forEach((ju: any) => {
    const isJellyfinAdmin = ju.Policy?.IsAdministrator || false;
    const role = isJellyfinAdmin ? "admin" : "user";

    let localUser = db.users.find((u: any) => u.id === ju.Id || u.username.toLowerCase() === ju.Name.toLowerCase());
    if (!localUser) {
      localUser = {
        id: ju.Id,
        username: ju.Name,
        email: `${ju.Name.toLowerCase()}@jellyfin.local`,
        role: role,
        permissions: {
          canRequest: true,
          canApprove: isJellyfinAdmin,
          canReject: isJellyfinAdmin,
          canManageSettings: isJellyfinAdmin
        }
      };
      db.users.push(localUser);
    } else {
      localUser.id = ju.Id;
      localUser.username = ju.Name;
      localUser.role = role;
      if (!localUser.permissions) {
        localUser.permissions = {
          canRequest: true,
          canApprove: isJellyfinAdmin,
          canReject: isJellyfinAdmin,
          canManageSettings: isJellyfinAdmin
        };
      }
    }
  });
}

// Helper to sync real users from Jellyfin if integration is enabled
async function syncJellyfinUsers(settings: AppSettings, db: any): Promise<void> {
  const client = createJellyfinClient(settings);
  if (!client) return;

  try {
    const res = await client.getUsers();
    if (!res.ok || !Array.isArray(res.data)) return;
    syncJellyfinUsersFromList(res.data, db);
  } catch (err) {
    console.error("Error syncing users from Jellyfin:", err);
  }
}

// --- User Management Endpoints ---

// Get all users (Admin only, read-only with optional pagination & filtering)
app.get("/api/users", requireAdmin, (req, res) => {
  const db = getDB();
  const roleFilter = typeof req.query.role === "string" ? req.query.role.trim().toLowerCase() : "";
  const qFilter = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";

  let filtered: User[] = db.users || [];
  if (roleFilter && roleFilter !== "all") {
    filtered = filtered.filter((u) => u.role === roleFilter);
  }
  if (qFilter) {
    filtered = filtered.filter(
      (u) =>
        (u.username || "").toLowerCase().includes(qFilter) ||
        (u.email || "").toLowerCase().includes(qFilter)
    );
  }

  const hasExplicitPagination = req.query.page !== undefined || req.query.pageSize !== undefined || req.query.limit !== undefined;
  const paginated = paginateArray(
    filtered,
    req.query,
    hasExplicitPagination ? 50 : Math.max(filtered.length, 1),
    500
  );
  res.json({ users: paginated.items, ...paginated });
});

// Explicitly sync users from Jellyfin (separated from GET to avoid side effects on read)
app.post("/api/users/sync", requireAdmin, async (_req, res) => {
  try {
    const settings = getDB().settings;
    const client = createJellyfinClient(settings);
    if (!client) {
      return res.json({ success: true, users: getDB().users || [] });
    }
    const usersRes = await client.getUsers();
    if (!usersRes.ok || !Array.isArray(usersRes.data)) {
      return sendApiError(res, 502, "UPSTREAM_ERROR", usersRes.error || "Impossible de récupérer les utilisateurs Jellyfin.");
    }
    // Reload fresh DB after await so concurrent requests/settings/users edits are never lost
    const liveDb = getDB();
    await syncJellyfinUsersFromList(usersRes.data, liveDb);
    saveDB(liveDb);
    return res.json({ success: true, users: liveDb.users || [] });
  } catch (err: any) {
    return sendApiError(res, 502, "UPSTREAM_ERROR", err?.message || "Erreur lors de la synchronisation des utilisateurs Jellyfin.");
  }
});

// Create a new user
app.post("/api/users", requireAdmin, (req, res) => {
  const body = validateBody(createUserSchema, req.body, res);
  if (!body) return;
  const { username, email, role, permissions } = body;

  const db = getDB();

  // Check duplicate email
  const exists = db.users.some((u: User) => u.email.toLowerCase() === email.toLowerCase());
  if (exists) {
    return sendApiError(res, 409, "USER_CONFLICT", "Un utilisateur avec cette adresse email existe déjà.");
  }

  const defaultPerms = role === "admin"
    ? { canRequest: true, canApprove: true, canReject: true, canManageSettings: true }
    : { canRequest: true, canApprove: false, canReject: false, canManageSettings: false };

  const newUser: User = {
    id: nextEntityId("user_"),
    username,
    email: email.toLowerCase(),
    role,
    permissions: permissions ? { ...defaultPerms, ...permissions } : defaultPerms
  };

  db.users.push(newUser);

  db.logs.unshift({
    id: nextEntityId("log_user_"),
    timestamp: new Date().toISOString(),
    service: "System",
    level: "info",
    message: `Nouvel utilisateur créé : ${username} (${email}) avec le rôle ${role}.`
  });

  saveDB(db);
  res.status(201).json({ user: newUser });
});

// Update user details & permissions
app.put("/api/users/:id", requireAdmin, (req, res) => {
  const { id } = req.params;
  const body = validateBody(updateUserSchema, req.body, res);
  if (!body) return;
  const { username, email, role, permissions } = body;

  const db = getDB();
  const userIndex = db.users.findIndex((u: User) => u.id === id);

  if (userIndex === -1) {
    return sendApiError(res, 404, "NOT_FOUND", "Utilisateur introuvable.");
  }

  const user = db.users[userIndex];
  const isPrimaryAdmin = user.email?.toLowerCase() === "hley59@gmail.com";
  const adminCount = db.users.filter((u: User) => u.role === "admin").length;
  const isLastAdmin = user.role === "admin" && adminCount <= 1;

  // Prevent demoting or stripping admin privileges from the primary or last remaining admin (GHSA-g9pp-m4jq-g5jr)
  if ((isPrimaryAdmin || isLastAdmin) && role && role !== "admin") {
    return sendApiError(
      res,
      403,
      "FORBIDDEN",
      "Action interdite : impossible de retirer le rôle administrateur au compte administrateur principal ou dernier administrateur."
    );
  }
  if ((isPrimaryAdmin || isLastAdmin) && permissions && permissions.canManageSettings === false) {
    return sendApiError(
      res,
      403,
      "FORBIDDEN",
      "Action interdite : impossible de retirer les permissions d'administration au compte administrateur principal ou dernier administrateur."
    );
  }

  if (username) user.username = username;
  if (email) user.email = email.toLowerCase();
  if (role) user.role = role;
  if (permissions) user.permissions = { ...user.permissions, ...permissions };

  db.logs.unshift({
    id: nextEntityId("log_user_upd_"),
    timestamp: new Date().toISOString(),
    service: "System",
    level: "info",
    message: `Utilisateur mis à jour par l'administrateur : ${user.username} (${user.email}).`
  });

  saveDB(db);
  res.json({ user });
});

// Delete user
app.delete("/api/users/:id", requireAdmin, (req, res) => {
  const { id } = req.params;

  const db = getDB();
  const user = db.users.find((u: User) => u.id === id);

  if (!user) {
    return sendApiError(res, 404, "NOT_FOUND", "Utilisateur de la base introuvable.");
  }

  // Prevent deleting the primary admin or the last remaining admin
  const adminCount = db.users.filter((u: User) => u.role === "admin").length;
  if (user.email?.toLowerCase() === "hley59@gmail.com" || (user.role === "admin" && adminCount <= 1)) {
    return sendApiError(res, 403, "FORBIDDEN", "Action interdite : vous ne pouvez pas supprimer l'administrateur principal ou le dernier administrateur.");
  }

  db.users = db.users.filter((u: User) => u.id !== id);

  db.logs.unshift({
    id: nextEntityId("log_user_del_"),
    timestamp: new Date().toISOString(),
    service: "System",
    level: "warn",
    message: `Utilisateur supprimé de la base de données : ${user.username} (${user.email}).`
  });

  saveDB(db);
  res.json({ success: true, message: "Utilisateur supprimé avec succès." });
});


// Return uniform JSON 404 for unknown API endpoints instead of SPA index.html
app.all("/api/*", (req, res) => {
  sendApiError(res, 404, "NOT_FOUND", `Route API introuvable : ${req.method} ${req.path}`);
});

// Global Express error handler (prevents raw stack traces & unhandled crashes)
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("Unhandled Express API error:", err?.message || err);
  if (!res.headersSent) {
    sendApiError(res, err?.status || 500, "INTERNAL_ERROR", "Erreur interne du serveur.");
  }
});

// --- Vite Development Middleware Setup / Production Static Server ---
async function startServer() {
  setJobSettingsGetter(() => getDB().settings);
  setJobActionCallbacks({
    syncRequestsAvailability: async () => {
      const db = getDB();
      const modified = await syncRequestsWithAgents(db);
      if (modified) {
        saveDB(db);
        invalidateDiscoverCache();
      }
      return db.requests.filter((r: MediaRequest) => r.status === "available").length;
    },
    cleanImageCache: () => {
      jellyfinCacheStore.clear();
    },
  });
  initJobsScheduler().catch(err => console.error("Jobs scheduler init error:", err));

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log("Vite dev server injected as middleware under Node.js container context.");
  } else {
    const distPath = path.join(process.cwd(), "dist");
    const assetsPath = path.join(distPath, "assets");
    // Hashed Vite assets: 1-year immutable cache
    app.use("/assets", express.static(assetsPath, { maxAge: "1y", immutable: true, etag: true }));
    app.use(express.static(distPath, { maxAge: 0, etag: true }));
    app.get("*", (req, res) => {
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Jellyseerr Manager Backend running on http://0.0.0.0:${PORT}`);

    // Non-blocking startup warmup to eliminate cold-start spikes on primary catalog endpoints
    setTimeout(() => {
      const warmupBase = `http://127.0.0.1:${PORT}/api/v1/media`;
      const warmupPaths = [
        "/recently-added",
        "/trending?page=1",
        "/movies?page=1",
        "/series?page=1",
        "/discover?page=1",
      ];
      void Promise.allSettled(
        warmupPaths.map((p) =>
          fetch(`${warmupBase}${p}`, { signal: AbortSignal.timeout(15000) }).catch(() => null)
        )
      ).then(() => {
        console.log("[WARMUP] Caches catalogue préchauffés (recently-added, trending, movies, series, discover).");
      });
    }, 800);
  });
}

startServer();
