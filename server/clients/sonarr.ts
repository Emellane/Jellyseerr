import { requestWithTimeout } from "./http.js";
import { cleanUrl } from "./jellyfin.js";

/**
 * Sonarr API Client (v3)
 * Aligned with /docs/api-reference/sonarr-api.md
 */

export interface SonarrClientConfig {
  url: string;
  apiKey: string;
}

export interface SonarrAddSeriesOptions {
  title: string;
  tvdbId: number;
  qualityProfileId: number;
  rootFolderPath: string;
  languageProfileId?: number;
  titleSlug?: string;
  posterUrl?: string;
  monitored?: boolean;
  seasonFolder?: boolean;
  seasonsSelected?: number[];
  existingSeriesData?: any;
  searchForMissingEpisodes?: boolean;
}

export class SonarrClient {
  private url: string;
  private apiKey: string;

  constructor(config: SonarrClientConfig) {
    this.url = cleanUrl(config.url);
    this.apiKey = (config.apiKey || "").trim();
  }

  private getHeaders(): Record<string, string> {
    return {
      "X-Api-Key": this.apiKey,
      "Accept": "application/json"
    };
  }

  /**
   * Section 2.E.1: GET /api/v3/system/status
   */
  async getSystemStatus() {
    return requestWithTimeout(`${this.url}/api/v3/system/status?apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.A.1: GET /api/v3/series (optional ?tvdbId= filter)
   */
  async getSeries(tvdbId?: number) {
    const filter = tvdbId && tvdbId > 0 ? `&tvdbId=${encodeURIComponent(String(tvdbId))}` : "";
    return requestWithTimeout(`${this.url}/api/v3/series?apiKey=${this.apiKey}${filter}`, {
      headers: this.getHeaders(),
      timeoutMs: 8000
    });
  }

  /**
   * Section 2.A.2: GET /api/v3/series/{id}
   */
  async getSeriesById(id: number) {
    return requestWithTimeout(`${this.url}/api/v3/series/${id}?apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.A.4: GET /api/v3/series/lookup?term=...
   */
  async lookupSeries(term: string) {
    return requestWithTimeout(`${this.url}/api/v3/series/lookup?term=${encodeURIComponent(term)}&apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.B.1: GET /api/v3/episode?seriesId=...
   */
  async getEpisodes(seriesId: number, seasonNumber?: number) {
    let epUrl = `${this.url}/api/v3/episode?seriesId=${seriesId}&apiKey=${this.apiKey}`;
    if (seasonNumber !== undefined) {
      epUrl += `&seasonNumber=${seasonNumber}`;
    }
    return requestWithTimeout(epUrl, {
      headers: this.getHeaders(),
      timeoutMs: 8000
    });
  }

  /**
   * Section 2.A.3: POST /api/v3/series (Add series)
   */
  async addSeries(options: SonarrAddSeriesOptions) {
    const {
      title,
      tvdbId,
      qualityProfileId,
      rootFolderPath,
      languageProfileId = 1,
      titleSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      posterUrl,
      monitored = true,
      seasonFolder = true,
      seasonsSelected,
      existingSeriesData,
      searchForMissingEpisodes = true
    } = options;

    let seasonsToMonitor: any[] = [];
    if (existingSeriesData && Array.isArray(existingSeriesData.seasons)) {
      seasonsToMonitor = existingSeriesData.seasons.map((s: any) => ({
        seasonNumber: s.seasonNumber,
        monitored: seasonsSelected && seasonsSelected.length > 0
          ? seasonsSelected.includes(s.seasonNumber)
          : (s.seasonNumber > 0)
      }));
    } else {
      // Build basic season structure for fallback
      const selected = seasonsSelected || [1];
      seasonsToMonitor = selected.map((sNum: number) => ({
        seasonNumber: sNum,
        monitored: true
      }));
    }

    const payload = existingSeriesData ? {
      ...existingSeriesData,
      qualityProfileId,
      languageProfileId: existingSeriesData.languageProfileId || languageProfileId,
      rootFolderPath,
      monitored,
      seasonFolder,
      seasons: seasonsToMonitor.length > 0 ? seasonsToMonitor : existingSeriesData.seasons,
      addOptions: {
        searchForMissingEpisodes,
        ignoreEpisodesWithFiles: false,
        ignoreEpisodesWithoutFiles: false
      }
    } : {
      title,
      tvdbId,
      qualityProfileId,
      languageProfileId,
      titleSlug,
      images: posterUrl ? [{ coverType: "poster", url: posterUrl }] : [],
      rootFolderPath,
      monitored,
      seasonFolder,
      seasons: seasonsToMonitor,
      addOptions: {
        searchForMissingEpisodes,
        ignoreEpisodesWithFiles: false,
        ignoreEpisodesWithoutFiles: false
      }
    };

    return requestWithTimeout(`${this.url}/api/v3/series?apiKey=${this.apiKey}`, {
      method: "POST",
      headers: this.getHeaders(),
      body: payload,
      timeoutMs: 10000
    });
  }

  /**
   * PUT /api/v3/series/{id} (Update monitored seasons on existing series)
   */
  async updateSeries(series: any) {
    return requestWithTimeout(`${this.url}/api/v3/series/${series.id}?apiKey=${this.apiKey}`, {
      method: "PUT",
      headers: this.getHeaders(),
      body: series,
      timeoutMs: 10000
    });
  }

  /**
   * DELETE /api/v3/series/{id}?deleteFiles=true
   */
  async deleteSeries(id: number, deleteFiles: boolean = true) {
    return requestWithTimeout(`${this.url}/api/v3/series/${id}?deleteFiles=${deleteFiles}&apiKey=${this.apiKey}`, {
      method: "DELETE",
      headers: this.getHeaders(),
      timeoutMs: 10000
    });
  }

  /**
   * Section 2.C.1: GET /api/v3/qualityprofile
   */
  async getQualityProfiles() {
    return requestWithTimeout(`${this.url}/api/v3/qualityprofile?apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.C.2: GET /api/v3/rootfolder
   */
  async getRootFolders() {
    return requestWithTimeout(`${this.url}/api/v3/rootfolder?apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * GET /api/v3/queue
   */
  async getQueue() {
    return requestWithTimeout(`${this.url}/api/v3/queue?apiKey=${this.apiKey}&includeSeries=true&includeEpisode=true&includeUnknownSeriesItems=true`, {
      headers: this.getHeaders(),
      timeoutMs: 8000
    });
  }

  /**
   * Section 2.D.1: POST /api/v3/command
   */
  async triggerCommand(commandName: string, payload: Record<string, any> = {}) {
    return requestWithTimeout(`${this.url}/api/v3/command?apiKey=${this.apiKey}`, {
      method: "POST",
      headers: this.getHeaders(),
      body: {
        name: commandName,
        ...payload
      },
      timeoutMs: 8000
    });
  }

  /**
   * GET /api/v3/release?episodeId={episodeId} or seriesId={seriesId}
   * Interactive Search for TV releases
   */
  async fetchReleases(params: { episodeId?: number; seriesId?: number }) {
    let query = "";
    if (params.episodeId) {
      query = `episodeId=${params.episodeId}`;
    } else if (params.seriesId) {
      query = `seriesId=${params.seriesId}`;
    }
    return requestWithTimeout(`${this.url}/api/v3/release?${query}&apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 35000
    });
  }

  /**
   * POST /api/v3/release
   * Download / Grab a specific release
   */
  async grabRelease(release: any) {
    return requestWithTimeout(`${this.url}/api/v3/release?apiKey=${this.apiKey}`, {
      method: "POST",
      headers: this.getHeaders(),
      body: release,
      timeoutMs: 12000
    });
  }
}
