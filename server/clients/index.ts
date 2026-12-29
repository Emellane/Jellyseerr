import { JellyfinClient } from "./jellyfin.js";
import { RadarrClient } from "./radarr.js";
import { SonarrClient } from "./sonarr.js";

export * from "./http.js";
export * from "./jellyfin.js";
export * from "./radarr.js";
export * from "./sonarr.js";

export function createJellyfinClient(settings: any): JellyfinClient | null {
  if (!settings || !settings.jellyfinEnabled || !settings.jellyfinUrl) {
    return null;
  }
  return new JellyfinClient({
    url: settings.jellyfinUrl,
    apiKey: settings.jellyfinApiKey
  });
}

export function createRadarrClient(settings: any): RadarrClient | null {
  if (!settings || !settings.radarrEnabled || !settings.radarrUrl || !settings.radarrApiKey) {
    return null;
  }
  return new RadarrClient({
    url: settings.radarrUrl,
    apiKey: settings.radarrApiKey
  });
}

export function createSonarrClient(settings: any): SonarrClient | null {
  if (!settings || !settings.sonarrEnabled || !settings.sonarrUrl || !settings.sonarrApiKey) {
    return null;
  }
  return new SonarrClient({
    url: settings.sonarrUrl,
    apiKey: settings.sonarrApiKey
  });
}

export type ArrImageSource = "radarr" | "sonarr";

const ARR_COVER_PATH_RE = /^\/(?:MediaCover|api\/v3\/mediacover)\/[A-Za-z0-9_\-./]+$/i;

export function isSafeArrCoverPath(rawPath: string): boolean {
  return ARR_COVER_PATH_RE.test(rawPath) && !rawPath.includes("..") && !rawPath.includes("\\");
}

/**
 * Build a same-origin URL that proxies a Radarr/Sonarr cover image.
 * The API key is added server-side only, never exposed to clients or persisted in SQLite.
 */
export function buildArrImageProxyUrl(rawPath: string, source?: ArrImageSource): string {
  const cleanPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  if (!isSafeArrCoverPath(cleanPath)) return "";
  const params = new URLSearchParams();
  if (source) params.set("source", source);
  params.set("path", cleanPath);
  return `/api/media/arr-image?${params.toString()}`;
}

/**
 * Rewrite a persisted Radarr/Sonarr image URL that still embeds an API key
 * into the local proxy path, so existing database rows stop leaking it.
 */
export function sanitizeArrImageUrl(rawUrl?: string): string {
  if (!rawUrl) return "";
  if (!rawUrl.includes("apikey=")) return rawUrl;
  const match = rawUrl.match(/\/(?:MediaCover|api\/v3\/mediacover)\/[^?#]*/i);
  if (!match) return "";
  return buildArrImageProxyUrl(match[0]);
}

export function resolveArrImageUrl(images: any[], coverType: string, source: ArrImageSource): string {
  if (!Array.isArray(images)) return "";
  const img = images.find((i: any) => i.coverType === coverType);
  if (!img) return "";

  if (img.remoteUrl && (img.remoteUrl.startsWith("http://") || img.remoteUrl.startsWith("https://"))) {
    return img.remoteUrl;
  }

  if (img.url) {
    if (img.url.startsWith("http://") || img.url.startsWith("https://")) {
      // Never echo an upstream URL that embeds an API key
      return sanitizeArrImageUrl(img.url);
    }
    return buildArrImageProxyUrl(img.url, source);
  }

  return "";
}
