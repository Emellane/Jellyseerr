import { requestWithTimeout } from "./http.js";

/**
 * Jellyfin API Client
 * Aligned with /docs/api-reference/jellyfin-api.md
 */

export interface JellyfinClientConfig {
  url: string;
  apiKey?: string;
}

export function buildJellyfinHeaders(token?: string): Record<string, string> {
  const authHeader = `MediaBrowser Client="Jellyseerr", Device="Web Browser", DeviceId="JellyseerrWebBrowser", Version="1.0.0"${token ? `, Token="${token}"` : ""}`;
  const headers: Record<string, string> = {
    'Authorization': authHeader,
    'X-Emby-Authorization': authHeader,
    'Accept': 'application/json'
  };
  if (token) {
    headers['X-MediaBrowser-Token'] = token;
    headers['X-Emby-Token'] = token;
  }
  return headers;
}

export function cleanUrl(rawUrl: string): string {
  let url = (rawUrl || "").trim();
  if (url.endsWith("/")) url = url.slice(0, -1);
  return url;
}

export class JellyfinClient {
  private url: string;
  private apiKey: string;

  constructor(config: JellyfinClientConfig) {
    this.url = cleanUrl(config.url);
    this.apiKey = (config.apiKey || "").trim();
  }

  /**
   * Section 2.A.1: GET /System/Info/Public (Unauthenticated)
   */
  async getPublicInfo() {
    return requestWithTimeout(`${this.url}/System/Info/Public`, {
      headers: buildJellyfinHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.A.2: GET /System/Info (Authenticated)
   */
  async getSystemInfo() {
    const fetchUrl = this.apiKey ? `${this.url}/System/Info?api_key=${this.apiKey}` : `${this.url}/System/Info`;
    return requestWithTimeout(fetchUrl, {
      headers: buildJellyfinHeaders(this.apiKey),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.B.1: POST /Users/AuthenticateByName
   */
  async authenticateByName(username: string, password?: string) {
    return requestWithTimeout(`${this.url}/Users/AuthenticateByName`, {
      method: "POST",
      headers: buildJellyfinHeaders(),
      body: {
        Username: username,
        Pw: password || ""
      },
      timeoutMs: 8000
    });
  }

  /**
   * Section 2.B.2: GET /Users
   */
  async getUsers() {
    const fetchUrl = this.apiKey ? `${this.url}/Users?api_key=${this.apiKey}` : `${this.url}/Users`;
    return requestWithTimeout(fetchUrl, {
      headers: buildJellyfinHeaders(this.apiKey),
      timeoutMs: 6000
    });
  }

  /**
   * GET /Library/MediaFolders (Get Jellyfin Media Libraries)
   */
  async getLibraries() {
    const fetchUrl = this.apiKey ? `${this.url}/Library/MediaFolders?api_key=${this.apiKey}` : `${this.url}/Library/MediaFolders`;
    // Do not fall back to /Items: those are media items, not libraries, and
    // turning them into libraries creates phantom entries and scans the wrong ids.
    return requestWithTimeout(fetchUrl, {
      headers: buildJellyfinHeaders(this.apiKey),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.C.1: GET /Items (Query library items)
   */
  async getItems(options: {
    type?: "movie" | "tv";
    limit?: number;
    startIndex?: number;
    searchTerm?: string;
    sortBy?: string;
    sortOrder?: "Ascending" | "Descending";
    parentId?: string;
  } = {}) {
    const itemTypes = options.type === "movie" ? "Movie" : options.type === "tv" ? "Series" : "Movie,Series";
    
    const params = new URLSearchParams({
      recursive: "true",
      includeItemTypes: itemTypes,
      fields: "Overview,Genres,CommunityRating,PremiereDate,People,ProductionYear,ProviderIds",
      sortBy: options.sortBy || "DateCreated",
      sortOrder: options.sortOrder || "Descending",
      limit: String(options.limit || 100)
    });

    if (options.parentId) {
      params.append("parentId", options.parentId);
    }
    if (options.startIndex) {
      params.append("startIndex", String(options.startIndex));
    }
    if (options.searchTerm) {
      params.append("searchTerm", options.searchTerm);
    }

    const fetchUrl = this.apiKey ? `${this.url}/Items?${params.toString()}&api_key=${this.apiKey}` : `${this.url}/Items?${params.toString()}`;

    return requestWithTimeout(fetchUrl, {
      headers: buildJellyfinHeaders(this.apiKey),
      timeoutMs: 12000
    });
  }

  /**
   * Section 2.C.2: GET /Items/{itemId} (Item details)
   */
  async getItemDetails(itemId: string) {
    const fetchUrl = this.apiKey ? `${this.url}/Items/${itemId}?api_key=${this.apiKey}` : `${this.url}/Items/${itemId}`;
    return requestWithTimeout(fetchUrl, {
      headers: buildJellyfinHeaders(this.apiKey),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.C.1: Fetch episode count per season for a specific TV series
   */
  async getEpisodesForSeries(seriesTitle: string, tmdbId?: string | number): Promise<Record<number, number>> {
    try {
      // 1. Search for series item. Ask for several candidates with their provider ids:
      // distinct series can share a title (remakes, same-named shows from another country),
      // so the title alone must not decide which series' episodes are counted.
      const searchParams = new URLSearchParams({
        searchTerm: seriesTitle,
        includeItemTypes: "Series",
        recursive: "true",
        fields: "ProviderIds",
        limit: "50"
      });
      const searchUrl = this.apiKey ? `${this.url}/Items?${searchParams.toString()}&api_key=${this.apiKey}` : `${this.url}/Items?${searchParams.toString()}`;
      
      const searchRes = await requestWithTimeout(searchUrl, {
        headers: buildJellyfinHeaders(this.apiKey),
        timeoutMs: 6000
      });

      const candidates: any[] = Array.isArray(searchRes.data?.Items) ? searchRes.data.Items : [];
      if (!searchRes.ok || candidates.length === 0) {
        return {};
      }

      const wantedTmdb = String(tmdbId ?? "").trim();
      const matched = wantedTmdb
        ? candidates.find((item) => {
            const providerIds = item?.ProviderIds || {};
            const key = Object.keys(providerIds).find((k) => k.toLowerCase() === "tmdb");
            return key !== undefined && String(providerIds[key]).trim() === wantedTmdb;
          })
        : undefined;
      // Fall back to the first result when the caller has no TMDB id or Jellyfin has no
      // matching provider id (series scraped without TMDB metadata).
      const seriesId = (matched || candidates[0])?.Id;
      if (!seriesId) {
        return {};
      }

      // 2. Fetch episodes under series
      const epParams = new URLSearchParams({
        parentId: seriesId,
        recursive: "true",
        includeItemTypes: "Episode",
        fields: "SeasonNumber,ParentIndexNumber"
      });
      const epUrl = this.apiKey ? `${this.url}/Items?${epParams.toString()}&api_key=${this.apiKey}` : `${this.url}/Items?${epParams.toString()}`;

      const epRes = await requestWithTimeout(epUrl, {
        headers: buildJellyfinHeaders(this.apiKey),
        timeoutMs: 6000
      });

      if (!epRes.ok || !Array.isArray(epRes.data?.Items)) {
        return {};
      }

      const counts: Record<number, number> = {};
      for (const ep of epRes.data.Items) {
        const sNum = ep.ParentIndexNumber !== undefined ? ep.ParentIndexNumber : ep.SeasonNumber;
        if (sNum !== undefined) {
          counts[sNum] = (counts[sNum] || 0) + 1;
        }
      }
      return counts;
    } catch (err) {
      console.error(`Error fetching Jellyfin episodes for series "${seriesTitle}":`, err);
      return {};
    }
  }
}
