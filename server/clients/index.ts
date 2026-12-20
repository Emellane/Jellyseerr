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

export function resolveArrImageUrl(images: any[], coverType: string, baseUrl?: string, apiKey?: string): string {
  if (!Array.isArray(images)) return "";
  const img = images.find((i: any) => i.coverType === coverType);
  if (!img) return "";

  if (img.remoteUrl && (img.remoteUrl.startsWith("http://") || img.remoteUrl.startsWith("https://"))) {
    return img.remoteUrl;
  }

  if (img.url) {
    if (img.url.startsWith("http://") || img.url.startsWith("https://")) {
      return img.url;
    }
    if (baseUrl) {
      const cleanBase = baseUrl.trim().replace(/\/+$/, "");
      const cleanPath = img.url.startsWith("/") ? img.url : `/${img.url}`;
      let finalUrl = `${cleanBase}${cleanPath}`;
      if (apiKey && !finalUrl.includes("apikey=")) {
        finalUrl += (finalUrl.includes("?") ? "&" : "?") + `apikey=${apiKey}`;
      }
      return finalUrl;
    }
  }

  return "";
}
