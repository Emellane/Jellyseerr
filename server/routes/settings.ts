import { Router, type Request, type RequestHandler, type Response } from "express";
import type { ActivityLog, User } from "../../src/types";
import {
  buildJellyfinHeaders,
  cleanUrl,
  createJellyfinClient,
  createRadarrClient,
  createSonarrClient,
  JellyfinClient,
} from "../clients/index.js";
import { createQBittorrentClient } from "../qbittorrent.js";
import {
  isSameServerOrigin,
  loginSchema,
  maskSettingsSecrets,
  mergeSettingsSafely,
  nextEntityId,
  sendApiError,
  settingsPatchSchema,
  shouldReplaceJellyfinApiKey,
  testConnectionSchema,
  validateBody,
} from "../api.js";

export interface SettingsRouterDeps {
  getDB: () => any;
  saveDB: (db: any) => void;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  authLoginRateLimiter: RequestHandler;
  getRequestSession: (req: Request) => { id: string; username: string; role: string } | null;
  setSessionCookie: (res: Response, user: User, req: Request) => void;
  clearSessionCookie: (res: Response) => void;
  onJellyfinKeyReplaced: () => void;
}

// Translate a failed Jellyfin login into an accurate status and message
// (typedUrl is empty when the configured server was used: its address is not shown to logged-out visitors)
function describeJellyfinLoginFailure(
  status: number,
  jellyfinUrl: string,
  typedUrl: string
): { status: number; error: string } {
  const target = typedUrl ? `à l'adresse ${typedUrl}` : "configuré";
  if (status === 401 || status === 403) {
    return {
      status: 401,
      error: "Nom d'utilisateur ou mot de passe incorrect, ou compte Jellyfin désactivé.",
    };
  }

  if (status === 0) {
    const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(jellyfinUrl);
    const dockerHint = isLoopback
      ? " Si Jellyseerr tourne dans Docker, « localhost » désigne le conteneur : utilisez l'adresse IP locale du serveur (ex : http://192.168.1.10:8096)."
      : "";
    return {
      status: 502,
      error: `Impossible de joindre le serveur Jellyfin ${target}. Vérifiez l'adresse et que le serveur est démarré.${dockerHint}`,
    };
  }

  if (status >= 500 || status === 429) {
    return {
      status: 502,
      error: `Le serveur Jellyfin a répondu avec une erreur (HTTP ${status}). Réessayez dans quelques instants.`,
    };
  }

  return {
    status: 502,
    error: `Le serveur ${target} répond, mais pas comme un serveur Jellyfin (HTTP ${status}). Vérifiez l'adresse et le port.`,
  };
}

export function createSettingsRouter({
  getDB,
  saveDB,
  requireAuth,
  requireAdmin,
  authLoginRateLimiter,
  getRequestSession,
  setSessionCookie,
  clearSessionCookie,
  onJellyfinKeyReplaced,
}: SettingsRouterDeps): Router {
  const router = Router();

  // Public non-sensitive capabilities for any authenticated user (e.g. Jellyfin playback availability)
  router.get("/api/settings/public", requireAuth, (_req, res) => {
    const db = getDB();
    const jellyfinEnabled = Boolean(db.settings?.jellyfinEnabled && db.settings?.jellyfinUrl);
    res.json({
      jellyfinEnabled,
      playbackEnabled: jellyfinEnabled,
    });
  });

  router.get("/api/settings", requireAdmin, (_req, res) => {
    const db = getDB();
    res.json({ settings: maskSettingsSecrets(db.settings) });
  });

  // Save settings with schema allowlist & secret-mask preservation
  router.post("/api/settings", requireAdmin, (req, res) => {
    const patch = validateBody(settingsPatchSchema, req.body, res);
    if (!patch) return;

    const db = getDB();
    db.settings = mergeSettingsSafely(db.settings, patch);

    db.logs.unshift({
      id: nextEntityId("log_set_"),
      timestamp: new Date().toISOString(),
      service: "Jellyseerr",
      level: "info",
      message: "Paramètres d'intégration avec Radarr, Sonarr, et Jellyfin enregistrés et mis à jour.",
    });

    saveDB(db);
    res.json({ settings: maskSettingsSecrets(db.settings) });
  });

  // Real Jellyfin Authentication and Sync Login endpoint (rate-limited, HttpOnly cookie only)
  router.post("/api/auth/login", authLoginRateLimiter, async (req, res) => {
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
      return sendApiError(
        res,
        400,
        "SERVICE_NOT_CONFIGURED",
        "Aucun serveur Jellyfin n'est configuré. Saisissez son adresse pour vous connecter."
      );
    }

    try {
      const client = new JellyfinClient({ url: jellyfinUrl });
      console.log(`Tentative de connexion à Jellyfin : ${jellyfinUrl} pour ${username}`);

      const authRes = await client.authenticateByName(username, password);

      if (!authRes.ok) {
        console.error(`Jellyfin authentication failed: ${authRes.status} - ${authRes.error}`);
        const failure = describeJellyfinLoginFailure(authRes.status, jellyfinUrl, typedUrl);
        return sendApiError(
          res,
          failure.status,
          failure.status === 401 ? "INVALID_CREDENTIALS" : "UPSTREAM_ERROR",
          failure.error
        );
      }

      const data: any = authRes.data;
      const accessToken = data.AccessToken;
      const jUser = data.User;

      if (!accessToken || !jUser) {
        return sendApiError(
          res,
          502,
          "UPSTREAM_ERROR",
          "Le serveur Jellyfin n'a pas renvoyé de jeton de session valide."
        );
      }

      // Perform Jellyfin API key probe BEFORE loading live DB snapshot to avoid stale saveDB after await
      const initialSettings = getDB().settings;
      const isJellyfinAdmin = jUser.Policy?.IsAdministrator || false;
      const cleanedJUrl = cleanUrl(jellyfinUrl);
      const storedUrl = cleanUrl(initialSettings.jellyfinUrl || cleanedJUrl);
      const existingKey = String(initialSettings.jellyfinApiKey || "");
      let existingKeyCheckStatus: number | null = null;
      if (isJellyfinAdmin && existingKey && isSameServerOrigin(storedUrl, cleanedJUrl)) {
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

      let localUser = db.users.find(
        (u: any) => u.id === jUser.Id || u.username.toLowerCase() === jUser.Name.toLowerCase()
      );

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
            canManageSettings: isJellyfinAdmin,
          },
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
        onJellyfinKeyReplaced();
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

      db.logs.unshift({
        id: nextEntityId("log_login_"),
        timestamp: new Date().toISOString(),
        service: "Jellyfin",
        level: "info",
        message: `Utilisateur "${jUser.Name}" connecté avec succès. Rôle : ${localUser.role}.`,
      });

      saveDB(db);
      setSessionCookie(res, localUser, req);

      return res.json({
        success: true,
        jellyfinUrl: cleanedJUrl,
        user: localUser,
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
  router.get("/api/auth/me", (req, res) => {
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
  router.post("/api/auth/logout", (_req, res) => {
    clearSessionCookie(res);
    return res.json({ success: true });
  });

  // Real connection tests trigger (Radarr, Sonarr, Jellyfin, or qBittorrent verification)
  router.post("/api/test-connection", requireAdmin, async (req, res) => {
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

    appendTestLog({
      service: service as any,
      level: "info",
      message: `Test de connexion initié vers l'API de ${service}...`,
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
          message: `Connexion à Radarr vérifiée avec succès. Version de Radarr : ${info?.version || "Inconnue"}`,
        });
        return res.json({
          success: true,
          message: `Connexion à Radarr établie avec succès ! Version : ${info?.version || "Inconnue"}`,
        });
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
          message: `Connexion à Sonarr vérifiée avec succès. Version de Sonarr : ${info?.version || "Inconnue"}`,
        });
        return res.json({
          success: true,
          message: `Connexion à Sonarr établie avec succès ! Version : ${info?.version || "Inconnue"}`,
        });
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
          message: `Connexion à Jellyfin vérifiée avec succès. Nom du serveur : ${info?.ServerName || "Inconnu"}`,
        });
        return res.json({
          success: true,
          message: `Connexion à Jellyfin établie avec succès ! Nom du serveur : ${info?.ServerName || "Inconnu"}`,
        });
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
          message: `Connexion à qBittorrent vérifiée avec succès. Version : ${version || "Inconnue"}`,
        });
        return res.json({
          success: true,
          message: `Connexion à qBittorrent établie ! Version : ${version || "Inconnue"}`,
        });
      }

      throw new Error("Service non pris en charge.");
    } catch (err: any) {
      appendTestLog({
        service: service as any,
        level: "error",
        message: `Échec de connexion vers ${service}. Erreur : ${err.message || err}`,
      });
      return res.status(500).json({
        error: `Impossible de se connecter à ${service}. Assurez-vous que l'URL est correcte, que le service est actif et accessible. Détails : ${err.message || err}`,
      });
    }
  });

  return router;
}
