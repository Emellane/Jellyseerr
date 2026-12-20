import { AppSettings } from "../src/types";

export interface QBitTorrent {
  hash: string;
  name: string;
  size: number;
  amount_left: number;
  progress: number; // 0..1
  dlspeed: number; // bytes/s
  upspeed: number; // bytes/s
  eta: number; // seconds, 8640000 = infinity
  state: string;
  num_seeds: number;
  num_complete: number;
  num_leechs: number;
  num_incomplete: number;
  ratio: number;
  category?: string;
  save_path?: string;
  added_on?: number;
}

export interface QBitTransferInfo {
  dl_info_speed: number;
  up_info_speed: number;
  dl_info_data?: number;
  up_info_data?: number;
  connection_status?: string;
}

const sessionCookieCache = new Map<string, { cookie: string; expiresAt: number }>();

export function formatQBitSpeed(bytesPerSec: number): string {
  const v = Number(bytesPerSec) || 0;
  if (v <= 0) return "0 B/s";
  if (v < 1024) return `${Math.round(v)} B/s`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB/s`;
  if (v < 1024 * 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${(v / (1024 * 1024 * 1024)).toFixed(2)} GB/s`;
}

export function formatQBitEta(seconds: number): string {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 0 || s >= 8640000) return "∞";
  if (s < 60) return `${Math.round(s)}s`;
  const mins = Math.floor(s / 60);
  if (mins < 60) return `${mins}m ${Math.round(s % 60)}s`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m`;
  const days = Math.floor(hrs / 24);
  return `${days}j ${hrs % 24}h`;
}

export function mapQBitState(state: string): {
  category: "downloading" | "blocked_queued" | "completed_importing" | "error";
  label: string;
  isPaused: boolean;
} {
  const s = String(state || "").toLowerCase();
  switch (s) {
    case "downloading":
    case "forceddl":
      return { category: "downloading", label: "Téléchargement", isPaused: false };
    case "metadl":
    case "forcedmetadl":
      return { category: "downloading", label: "Métadonnées...", isPaused: false };
    case "checkingdl":
    case "checkingup":
    case "checkingresumedata":
    case "allocating":
    case "moving":
      return { category: "downloading", label: "Vérification...", isPaused: false };
    case "stalleddl":
      return { category: "blocked_queued", label: "Stagnant (0 source)", isPaused: false };
    case "queueddl":
      return { category: "blocked_queued", label: "En file d'attente", isPaused: false };
    case "pauseddl":
    case "stoppeddl":
      return { category: "blocked_queued", label: "En pause", isPaused: true };
    case "uploading":
    case "stalledup":
    case "queuedup":
    case "forcedup":
    case "pausedup":
    case "stoppedup":
      return { category: "completed_importing", label: "Terminé (Partage)", isPaused: s === "pausedup" || s === "stoppedup" };
    case "error":
    case "missingfiles":
      return { category: "error", label: s === "missingfiles" ? "Fichiers manquants" : "Erreur torrent", isPaused: false };
    default:
      return { category: "downloading", label: state || "En cours", isPaused: false };
  }
}

export class QBittorrentClient {
  private baseUrl: string;
  private username: string;
  private password: string;
  private cacheKey: string;

  constructor(url: string, username: string = "", password: string = "") {
    this.baseUrl = url.replace(/\/+$/, "");
    this.username = username;
    this.password = password;
    this.cacheKey = `${this.baseUrl}|${this.username}`;
  }

  private isApiKey(): boolean {
    return /^qbt_/i.test(this.password.trim());
  }

  private async login(forceRefresh = false): Promise<string | null> {
    if (this.isApiKey()) {
      return null;
    }

    if (!forceRefresh) {
      const cached = sessionCookieCache.get(this.cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.cookie;
      }
    }

    // If no credentials are configured, qBittorrent may allow localhost bypass without login
    if (!this.username && !this.password) {
      return null;
    }

    const body = new URLSearchParams({
      username: this.username,
      password: this.password,
    }).toString();

    const res = await fetch(`${this.baseUrl}/api/v2/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Referer: `${this.baseUrl}/`,
        Origin: this.baseUrl,
      },
      body,
      signal: AbortSignal.timeout(6000),
    });

    const text = (await res.text()).trim();
    if (!res.ok || text.toLowerCase() === "fails.") {
      throw new Error("Identifiants qBittorrent invalides ou accès refusé.");
    }

    // qBittorrent 4.x uses SID=..., qBittorrent 5.1+ uses QBT_SID_<port>=...
    const setCookies =
      typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie()
        : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")!] : []);

    const cookiePairs = setCookies
      .map((c) => c.split(";")[0].trim())
      .filter((c) => c.includes("="));

    if (cookiePairs.length > 0) {
      const cookie = cookiePairs.join("; ");
      sessionCookieCache.set(this.cacheKey, {
        cookie,
        expiresAt: Date.now() + 20 * 60 * 1000,
      });
      return cookie;
    }

    return null;
  }

  private async request(
    path: string,
    options: { method?: "GET" | "POST"; body?: Record<string, string> } = {},
    retryAuth = true
  ): Promise<Response> {
    const cookie = await this.login(false);
    const headers: Record<string, string> = {
      Referer: `${this.baseUrl}/`,
      Origin: this.baseUrl,
    };
    if (this.isApiKey()) {
      headers["Authorization"] = `Bearer ${this.password.trim()}`;
    } else if (cookie) {
      headers["Cookie"] = cookie;
    }

    let encodedBody: string | undefined;
    if (options.body) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      encodedBody = new URLSearchParams(options.body).toString();
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method: options.method || "GET",
      headers,
      body: encodedBody,
      signal: AbortSignal.timeout(6000),
    });

    if (res.status === 403 && retryAuth && (this.username || this.password)) {
      sessionCookieCache.delete(this.cacheKey);
      await this.login(true);
      return this.request(path, options, false);
    }

    return res;
  }

  async getVersion(): Promise<string> {
    const res = await this.request("/api/v2/app/version");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.text()).trim();
  }

  async getTorrents(): Promise<QBitTorrent[]> {
    const res = await this.request("/api/v2/torrents/info");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  }

  async getTransferInfo(): Promise<QBitTransferInfo | null> {
    const res = await this.request("/api/v2/transfer/info");
    if (!res.ok) return null;
    return await res.json();
  }

  async pauseTorrents(hashes: string[]): Promise<boolean> {
    const joined = hashes.join("|");
    // qBittorrent 5.0+ uses /stop, 4.x uses /pause
    let res = await this.request("/api/v2/torrents/stop", {
      method: "POST",
      body: { hashes: joined },
    });
    if (res.status === 404) {
      res = await this.request("/api/v2/torrents/pause", {
        method: "POST",
        body: { hashes: joined },
      });
    }
    return res.ok;
  }

  async resumeTorrents(hashes: string[]): Promise<boolean> {
    const joined = hashes.join("|");
    // qBittorrent 5.0+ uses /start, 4.x uses /resume
    let res = await this.request("/api/v2/torrents/start", {
      method: "POST",
      body: { hashes: joined },
    });
    if (res.status === 404) {
      res = await this.request("/api/v2/torrents/resume", {
        method: "POST",
        body: { hashes: joined },
      });
    }
    return res.ok;
  }

  async deleteTorrents(hashes: string[], deleteFiles = false): Promise<boolean> {
    const res = await this.request("/api/v2/torrents/delete", {
      method: "POST",
      body: {
        hashes: hashes.join("|"),
        deleteFiles: deleteFiles ? "true" : "false",
      },
    });
    return res.ok;
  }
}

export function createQBittorrentClient(settings: Partial<AppSettings> | any): QBittorrentClient | null {
  if (!settings?.qbittorrentEnabled || !settings?.qbittorrentUrl) return null;
  return new QBittorrentClient(
    String(settings.qbittorrentUrl).trim(),
    String(settings.qbittorrentUsername || "").trim(),
    String(settings.qbittorrentPassword || "")
  );
}
