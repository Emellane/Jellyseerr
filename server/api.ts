import crypto from "crypto";
import type express from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { AppSettings } from "../src/types";

// Entity ids used to be `<prefix><Date.now()>`. Two entities created in the same
// millisecond (e.g. two requests or log entries) collided and shared an id,
// overwriting or targeting the wrong row. Append a monotonic counter to keep
// ids unique while preserving the readable prefix and timestamp.
let entityIdCounter = 0;
export function nextEntityId(prefix: string, now: number = Date.now()): string {
  entityIdCounter = (entityIdCounter + 1) % 0x1000000;
  return `${prefix}${now}_${entityIdCounter.toString(36)}`;
}

export const SECRET_MASK = "••••••••";
const SECRET_FIELDS: Array<keyof AppSettings> = [
  "radarrApiKey",
  "sonarrApiKey",
  "jellyfinApiKey",
  "qbittorrentPassword",
  "tmdbApiKey",
];

export interface ApiErrorDetail {
  field: string;
  message: string;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details: ApiErrorDetail[];
    requestId?: string;
  };
}

/**
 * Send a uniform JSON API error response.
 */
export function sendApiError(
  res: express.Response,
  status: number,
  code: string,
  message: string,
  details: ApiErrorDetail[] = []
) {
  const reqId = (res.getHeader("X-Request-Id") as string | undefined) || undefined;
  const payload: ApiErrorPayload = {
    error: {
      code,
      message,
      details,
      ...(reqId ? { requestId: reqId } : {}),
    },
  };
  return res.status(status).json(payload);
}

/**
 * Attach a request correlation ID header and helper for versioning.
 */
export function requestIdMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  const incoming = req.headers["x-request-id"];
  const reqId =
    typeof incoming === "string" && incoming.trim().length > 0 && incoming.length <= 64
      ? incoming.trim()
      : crypto.randomUUID();
  res.setHeader("X-Request-Id", reqId);
  next();
}

/**
 * Support /api/v1/* as canonical versioned prefix while keeping /api/* working as a compatibility alias.
 */
export function apiVersionMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) {
  if (req.url === "/api/v1" || req.url.startsWith("/api/v1/") || req.url.startsWith("/api/v1?")) {
    req.url = req.url.replace(/^\/api\/v1(?=\/|\?|$)/, "/api");
    res.setHeader("X-API-Version", "1");
  } else if (req.url === "/api" || req.url.startsWith("/api/") || req.url.startsWith("/api?")) {
    res.setHeader("X-API-Version", "1");
    res.setHeader("X-API-Deprecation-Warning", "Use /api/v1 for versioned endpoints.");
  }
  next();
}

/**
 * Rate limiters (uniform JSON error format).
 */
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  limit: Number(process.env.API_RATE_LIMIT) || 300,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  skip: (req) => {
    // Skip high-frequency media proxy/image/HLS segment routes so browsing & playback stay smooth
    const p = req.path || "";
    return (
      p === "/health" ||
      p.startsWith("/jellyfin/image") ||
      p.startsWith("/jellyfin/hls") ||
      p.startsWith("/jellyfin/stream") ||
      p.startsWith("/jellyfin/subtitle") ||
      p.startsWith("/media/poster") ||
      p.startsWith("/media/arr-image")
    );
  },
  handler: (_req, res) => {
    sendApiError(
      res,
      429,
      "RATE_LIMITED",
      "Trop de requêtes. Veuillez patienter quelques instants avant de réessayer."
    );
  },
});

export const authLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: Number(process.env.AUTH_RATE_LIMIT) || 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  handler: (_req, res) => {
    sendApiError(
      res,
      429,
      "AUTH_RATE_LIMITED",
      "Trop de tentatives de connexion. Veuillez réessayer dans 15 minutes."
    );
  },
});

/**
 * Parse and validate an input payload with Zod, sending a uniform 400 error on failure.
 */
export function validateBody<T extends z.ZodTypeAny>(
  schema: T,
  body: unknown,
  res: express.Response
): z.infer<T> | null {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const details: ApiErrorDetail[] = parsed.error.issues.map((issue) => ({
      field: issue.path.join(".") || "body",
      message: issue.message,
    }));
    const firstMsg = details[0]?.message || "Données d'entrée invalides.";
    sendApiError(res, 400, "VALIDATION_ERROR", firstMsg, details);
    return null;
  }
  return parsed.data;
}

/**
 * Uniform pagination envelope helper.
 */
export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export function parsePagination(
  query: express.Request["query"],
  defaultPageSize = 30,
  maxPageSize = 100
): { page: number; pageSize: number; offset: number } {
  const rawPage = parseInt(String(query.page ?? "1"), 10);
  const rawSize = parseInt(String(query.pageSize ?? query.limit ?? defaultPageSize), 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const pageSize =
    Number.isFinite(rawSize) && rawSize >= 1 ? Math.min(rawSize, maxPageSize) : defaultPageSize;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function paginateArray<T>(
  allItems: T[],
  query: express.Request["query"],
  defaultPageSize = 30,
  maxPageSize = 100
): PaginatedResult<T> {
  const { page, pageSize, offset } = parsePagination(query, defaultPageSize, maxPageSize);
  const total = allItems.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = allItems.slice(offset, offset + pageSize);
  return {
    items,
    page,
    pageSize,
    total,
    totalPages,
    hasMore: offset + pageSize < total,
  };
}

/**
 * Mask secret values before returning settings to the browser.
 * Preserves public qBittorrent "qbt_" prefix so UI detects API key mode without leaking the key.
 */
export function maskSettingsSecrets(settings: AppSettings): AppSettings {
  const copy: AppSettings = { ...settings };
  for (const field of SECRET_FIELDS) {
    const val = copy[field];
    if (typeof val === "string" && val.trim().length > 0) {
      if (field === "qbittorrentPassword" && /^qbt_/i.test(val.trim())) {
        (copy as any)[field] = `qbt_${SECRET_MASK}`;
      } else {
        (copy as any)[field] = SECRET_MASK;
      }
    }
  }
  return copy;
}

/**
 * Merge validated settings patch while preserving stored secrets when the client submits masked placeholders.
 */
export function mergeSettingsSafely(
  current: AppSettings,
  patch: Partial<AppSettings>
): AppSettings {
  const merged: AppSettings = { ...current };
  for (const [key, value] of Object.entries(patch) as Array<[keyof AppSettings, any]>) {
    if (value === undefined) continue;
    if (SECRET_FIELDS.includes(key)) {
      if (typeof value === "string" && value.includes(SECRET_MASK)) {
        // Keep existing stored secret untouched
        continue;
      }
    }
    (merged as any)[key] = value;
  }
  return merged;
}

// --- Zod Validation Schemas ---

const requestStatusEnum = z.enum([
  "pending",
  "requested",
  "approved",
  "downloading",
  "error",
  "available",
  "partially_available",
  "declined",
]);

const httpUrlSchema = z
  .string()
  .trim()
  .max(512)
  .refine(
    (val) => {
      if (val === "") return true;
      if (/\s/.test(val)) return false;
      try {
        const u = new URL(val);
        return (u.protocol === "http:" || u.protocol === "https:") && Boolean(u.hostname);
      } catch {
        return false;
      }
    },
    { message: "L'URL doit être une adresse http:// ou https:// valide." }
  );

const requestedSeasonSchema = z.object({
  seasonNumber: z.number().int().min(0),
  status: requestStatusEnum.optional(),
  episodeCount: z.number().int().min(0).optional(),
});

const requestedBySchema = z.union([
  z.string().min(1).max(200),
  z.object({
    userId: z.string().min(1).max(128),
    userName: z.string().min(1).max(200),
  }),
]);

export const loginSchema = z.object({
  username: z.string().trim().min(1, "Le nom d'utilisateur est requis.").max(128),
  password: z.string().max(256).optional().default(""),
  jellyfinUrl: httpUrlSchema.optional().default(""),
});

export const createRequestSchema = z
  .object({
    mediaId: z.string().trim().min(1).max(128).optional(),
    tmdbId: z.union([z.string(), z.number()]).optional(),
    title: z.string().trim().min(1, "Le titre du média est requis.").max(500).optional(),
    type: z.enum(["movie", "tv"]),
    posterUrl: z.string().max(1000).optional(),
    posterPath: z.string().max(1000).optional(),
    releaseDate: z.string().max(64).optional(),
    releaseYear: z.union([z.string(), z.number()]).optional(),
    qualityProfile: z.string().max(128).optional(),
    rootFolder: z.string().max(512).optional(),
    requestedBy: requestedBySchema.optional(),
    seasonsSelected: z.array(z.number().int().min(0)).optional(),
    seasons: z.array(requestedSeasonSchema).optional(),
    autoRequestNewSeasons: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.mediaId || data.tmdbId !== undefined), {
    message: "Configuration de la demande manquante (mediaId ou tmdbId requis).",
    path: ["mediaId"],
  });

export const updateRequestSchema = z.object({
  status: requestStatusEnum.optional(),
  progress: z.number().min(0).max(100).optional(),
  qualityProfile: z.string().min(1).max(128).optional(),
  rootFolder: z.string().min(1).max(512).optional(),
  seasons: z.array(requestedSeasonSchema).optional(),
});

export const userPermissionsSchema = z.object({
  canRequest: z.boolean().optional(),
  canApprove: z.boolean().optional(),
  canReject: z.boolean().optional(),
  canManageSettings: z.boolean().optional(),
});

export const userRoleEnum = z.enum(["admin", "user", "requestor"]);

export const createUserSchema = z.object({
  username: z.string().trim().min(1, "Le nom d'utilisateur est requis.").max(128),
  email: z.string().trim().email("Adresse email invalide.").max(254),
  role: userRoleEnum,
  permissions: userPermissionsSchema.optional(),
});

export const updateUserSchema = z.object({
  username: z.string().trim().min(1).max(128).optional(),
  email: z.string().trim().email("Adresse email invalide.").max(254).optional(),
  role: userRoleEnum.optional(),
  permissions: userPermissionsSchema.optional(),
});

export const settingsPatchSchema = z.object({
  radarrUrl: httpUrlSchema.optional(),
  radarrApiKey: z.string().max(512).optional(),
  radarrEnabled: z.boolean().optional(),
  sonarrUrl: httpUrlSchema.optional(),
  sonarrApiKey: z.string().max(512).optional(),
  sonarrEnabled: z.boolean().optional(),
  jellyfinUrl: httpUrlSchema.optional(),
  jellyfinApiKey: z.string().max(512).optional(),
  jellyfinEnabled: z.boolean().optional(),
  qbittorrentUrl: httpUrlSchema.optional(),
  qbittorrentUsername: z.string().max(256).optional(),
  qbittorrentPassword: z.string().max(512).optional(),
  qbittorrentEnabled: z.boolean().optional(),
  autoApproveMovies: z.boolean().optional(),
  autoApproveTV: z.boolean().optional(),
  tmdbApiKey: z.string().max(512).optional(),
});

export const updateJobSchema = z.object({
  cron: z.string().trim().min(1, "L'expression cron est requise.").max(128),
});

export const qbitActionBodySchema = z.object({
  hash: z.string().trim().min(1, "Hash du torrent requis.").max(128),
  deleteFiles: z.boolean().optional(),
});

// Watchlist rows are stored as raw JSON and returned to the client; cap each
// serialized item so a caller cannot persist megabytes of arbitrary data per row.
const WATCHLIST_MAX_ITEM_JSON_CHARS = 20_000;
const watchlistItemIsBounded = (item: Record<string, unknown> | unknown) => {
  try {
    return JSON.stringify(item).length <= WATCHLIST_MAX_ITEM_JSON_CHARS;
  } catch {
    return false;
  }
};
const watchlistBulkItemSchema = z
  .record(z.string(), z.unknown())
  .refine(watchlistItemIsBounded, { message: "Élément de liste de suivi trop volumineux." });

export const watchlistPostSchema = z.union([
  z.object({
    items: z.array(watchlistBulkItemSchema).max(100),
  }),
  z.object({
    item: z
      .object({ id: z.union([z.string().max(128), z.number()]) })
      .passthrough()
      .refine(watchlistItemIsBounded, { message: "Élément de liste de suivi trop volumineux." }),
  }),
]);

export const followTypeEnum = z.enum(["person", "studio", "network", "collection", "genre"]);

export const upsertFollowSchema = z.object({
  followType: followTypeEnum,
  targetId: z.union([z.string().trim().min(1).max(128), z.number().int().positive()]),
  name: z.string().trim().min(1, "Le nom est requis.").max(200),
  imageUrl: z.string().trim().max(1000).nullable().optional(),
  meta: z
    .record(z.string(), z.unknown())
    .refine(
      (obj) => {
        try {
          return JSON.stringify(obj).length <= 4000;
        } catch {
          return false;
        }
      },
      { message: "Métadonnées d'abonnement trop volumineuses." }
    )
    .nullable()
    .optional(),
});

export const deleteAgentSchema = z
  .object({
    mediaId: z.string().max(128).optional(),
    tmdbId: z.union([z.string(), z.number()]).optional(),
    title: z.string().max(500).optional(),
    releaseYear: z.union([z.string(), z.number()]).optional(),
    type: z.enum(["movie", "tv"]).optional(),
  })
  .refine((data) => Boolean(data.mediaId || data.tmdbId !== undefined || data.title), {
    message: "Identifiant du média manquant.",
    path: ["mediaId"],
  });

export const resetRequestSchema = z.object({
  mediaId: z.string().max(128).optional(),
  tmdbId: z.union([z.string(), z.number()]).optional(),
  title: z.string().max(500).optional(),
  releaseYear: z.union([z.string(), z.number()]).optional(),
  type: z.enum(["movie", "tv"]).optional(),
});

export const releaseValidateSchema = z.object({
  releaseName: z.string().trim().min(1, "Le nom de la release ou du fichier est requis.").max(500),
  files: z.array(z.any()).optional(),
});

export const releaseGrabSchema = z.object({
  service: z.enum(["radarr", "sonarr"]).optional().default("sonarr"),
  release: z.record(z.string(), z.any()),
});

export const testConnectionSchema = z.object({
  service: z.enum(["Radarr", "Sonarr", "Jellyfin", "qBittorrent", "TMDB"]),
});

// --- Jellyfin Auth & Playback Policy Helpers (pure & testable) ---

export function isSameServerOrigin(urlA: string, urlB: string): boolean {
  const normalize = (raw: string): string => {
    const trimmed = raw.trim();
    if (!trimmed) return "";
    try {
      const u = new URL(trimmed);
      const pathname = u.pathname.replace(/\/+$/, "");
      return `${u.origin.toLowerCase()}${pathname}`;
    } catch {
      return trimmed.replace(/\/+$/, "").toLowerCase();
    }
  };
  const normA = normalize(urlA);
  const normB = normalize(urlB);
  return Boolean(normA && normB && normA === normB);
}

/**
 * Decide whether an admin login should replace the stored Jellyfin API key.
 * - Never replace if the target URL differs from the configured server URL (prevents secret exfiltration & takeover).
 * - Only replace when empty or when Jellyfin explicitly rejects the stored key with 401 (never on 403).
 */
export function shouldReplaceJellyfinApiKey(params: {
  isAdmin: boolean;
  existingUrl: string;
  targetUrl: string;
  existingKey: string;
  existingKeyCheckStatus: number | null;
}): boolean {
  if (!params.isAdmin) return false;
  if (params.existingUrl && !isSameServerOrigin(params.existingUrl, params.targetUrl)) {
    return false;
  }
  if (!params.existingKey.trim()) return true;
  return params.existingKeyCheckStatus === 401;
}

/**
 * Map a Jellyfin auth/upstream status into a uniform API error (always 502 so the frontend
 * never confuses a Jellyfin API key issue with an expired Jellyseerr session).
 */
/**
 * Evict expired entries and enforce a maximum size on a timestamped in-memory cache.
 * Prevents Maps keyed by user-controlled input from growing without bound.
 */
export function pruneExpiringMap<K, V extends { ts: number }>(
  map: Map<K, V>,
  ttlMs: number,
  maxEntries: number,
  now: number = Date.now()
): void {
  for (const [key, entry] of map) {
    if (now - entry.ts >= ttlMs) map.delete(key);
  }
  while (map.size > maxEntries) {
    let oldestKey: K | null = null;
    let oldestTs = Infinity;
    for (const [key, entry] of map) {
      if (entry.ts < oldestTs) {
        oldestTs = entry.ts;
        oldestKey = key;
      }
    }
    if (oldestKey === null) break;
    map.delete(oldestKey);
  }
}

export function classifyJellyfinAuthError(status: number): {
  httpStatus: number;
  code: string;
  message: string;
} {
  if (status === 401) {
    return {
      httpStatus: 502,
      code: "JELLYFIN_AUTH_EXPIRED",
      message:
        "La clé API / session Jellyfin a expiré ou est invalide (HTTP 401). Reconnectez-vous en tant qu'administrateur ou mettez à jour la clé API Jellyfin dans les Paramètres.",
    };
  }
  if (status === 403) {
    return {
      httpStatus: 502,
      code: "JELLYFIN_ACCESS_DENIED",
      message:
        "Accès refusé par Jellyfin (HTTP 403). Vérifiez les permissions de la clé API ou du compte Jellyfin configuré.",
    };
  }
  return {
    httpStatus: 502,
    code: "UPSTREAM_ERROR",
    message: `Impossible de charger les infos de lecture Jellyfin (HTTP ${status}).`,
  };
}

/**
 * Defense-in-depth CSRF protection for mutating /api/* requests.
 * - Allows non-mutating methods (GET/HEAD/OPTIONS) and requests without an Origin header.
 * - Rejects Origin: "null" and foreign origins with 403 FORBIDDEN.
 * - Never trusts X-Forwarded-Host unless Express `trust proxy` is explicitly configured.
 * - In non-production dev mode, allows loopback-to-loopback requests (e.g. Vite dev server proxy).
 */
export function csrfOriginCheckMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  const method = (req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return next();
  }

  const rawOrigin = req.headers.origin;
  if (!rawOrigin) {
    return next();
  }

  const originStr = Array.isArray(rawOrigin) ? rawOrigin[0] : String(rawOrigin).trim();
  if (!originStr || originStr.toLowerCase() === "null") {
    return sendApiError(res, 403, "FORBIDDEN", "Origine de la requête invalide (CSRF).");
  }

  let originHost = "";
  let originHostname = "";
  try {
    const parsed = new URL(originStr);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return sendApiError(res, 403, "FORBIDDEN", "Protocole d'origine non autorisé (CSRF).");
    }
    originHost = parsed.host.toLowerCase();
    originHostname = parsed.hostname.toLowerCase();
  } catch {
    return sendApiError(res, 403, "FORBIDDEN", "En-tête Origin malformé (CSRF).");
  }

  const trustProxy = Boolean(req.app?.get?.("trust proxy"));
  const rawForwardedHost = trustProxy ? req.headers["x-forwarded-host"] : undefined;
  const forwardedHost = Array.isArray(rawForwardedHost)
    ? rawForwardedHost[0]
    : typeof rawForwardedHost === "string"
    ? rawForwardedHost.split(",")[0].trim()
    : "";
  const rawHost = forwardedHost || (Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host) || "";
  const expectedHost = String(rawHost).trim().toLowerCase();

  if (expectedHost && originHost === expectedHost) {
    return next();
  }

  // Allow Vite dev server (localhost:5173 -> localhost:3000) only outside production
  const isProd = process.env.NODE_ENV === "production";
  const isLoopback = (h: string) => {
    const name = h.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    return name === "localhost" || name === "127.0.0.1" || name === "::1";
  };
  if (!isProd && expectedHost && isLoopback(originHostname) && isLoopback(expectedHost)) {
    return next();
  }

  return sendApiError(res, 403, "FORBIDDEN", "Origine externe refusée (protection CSRF).");
}
