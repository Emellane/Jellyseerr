import { requestWithTimeout } from "./http.js";
import { cleanUrl } from "./jellyfin.js";

/**
 * Radarr API Client (v3)
 * Aligned with /docs/api-reference/radarr-api.md
 */

export interface RadarrClientConfig {
  url: string;
  apiKey: string;
}

export interface RadarrAddMovieOptions {
  title: string;
  tmdbId: number;
  qualityProfileId: number;
  rootFolderPath: string;
  year?: number;
  titleSlug?: string;
  posterUrl?: string;
  monitored?: boolean;
  minimumAvailability?: "announced" | "inCinemas" | "released";
  searchForMovie?: boolean;
  existingMovieData?: any;
}

export class RadarrClient {
  private url: string;
  private apiKey: string;

  constructor(config: RadarrClientConfig) {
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
   * Section 2.D.1: GET /api/v3/system/status
   */
  async getSystemStatus() {
    return requestWithTimeout(`${this.url}/api/v3/system/status?apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.A.1: GET /api/v3/movie (optional ?tmdbId= filter)
   */
  async getMovies(tmdbId?: number) {
    const filter = tmdbId && tmdbId > 0 ? `&tmdbId=${encodeURIComponent(String(tmdbId))}` : "";
    return requestWithTimeout(`${this.url}/api/v3/movie?apiKey=${this.apiKey}${filter}`, {
      headers: this.getHeaders(),
      timeoutMs: 8000
    });
  }

  /**
   * Section 2.A.2: GET /api/v3/movie/{id}
   */
  async getMovieById(id: number) {
    return requestWithTimeout(`${this.url}/api/v3/movie/${id}?apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.A.4: GET /api/v3/movie/lookup?term=...
   */
  async lookupMovie(term: string) {
    return requestWithTimeout(`${this.url}/api/v3/movie/lookup?term=${encodeURIComponent(term)}&apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.A.4: GET /api/v3/movie/lookup/tmdb?tmdbId=...
   */
  async lookupMovieByTmdb(tmdbId: number) {
    return requestWithTimeout(`${this.url}/api/v3/movie/lookup/tmdb?tmdbId=${tmdbId}&apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.A.3: POST /api/v3/movie (Add movie)
   */
  async addMovie(options: RadarrAddMovieOptions) {
    const {
      title,
      tmdbId,
      qualityProfileId,
      rootFolderPath,
      year = new Date().getFullYear(),
      titleSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      posterUrl,
      monitored = true,
      minimumAvailability = "announced",
      searchForMovie = true,
      existingMovieData
    } = options;

    const payload = existingMovieData ? {
      ...existingMovieData,
      qualityProfileId,
      rootFolderPath,
      monitored,
      minimumAvailability,
      addOptions: {
        searchForMovie
      }
    } : {
      title,
      tmdbId,
      qualityProfileId,
      titleSlug,
      year,
      images: posterUrl ? [{ coverType: "poster", url: posterUrl }] : [],
      rootFolderPath,
      monitored,
      minimumAvailability,
      addOptions: {
        searchForMovie
      }
    };

    return requestWithTimeout(`${this.url}/api/v3/movie?apiKey=${this.apiKey}`, {
      method: "POST",
      headers: this.getHeaders(),
      body: payload,
      timeoutMs: 10000
    });
  }

  /**
   * Section 2.B.1: GET /api/v3/qualityprofile
   */
  async getQualityProfiles() {
    return requestWithTimeout(`${this.url}/api/v3/qualityprofile?apiKey=${this.apiKey}`, {
      headers: this.getHeaders(),
      timeoutMs: 6000
    });
  }

  /**
   * Section 2.B.2: GET /api/v3/rootfolder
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
    return requestWithTimeout(`${this.url}/api/v3/queue?apiKey=${this.apiKey}&includeMovie=true&includeUnknownMovieItems=true`, {
      headers: this.getHeaders(),
      timeoutMs: 8000
    });
  }

  /**
   * DELETE /api/v3/movie/{id}?deleteFiles=true
   */
  async deleteMovie(id: number, deleteFiles: boolean = true) {
    return requestWithTimeout(`${this.url}/api/v3/movie/${id}?deleteFiles=${deleteFiles}&apiKey=${this.apiKey}`, {
      method: "DELETE",
      headers: this.getHeaders(),
      timeoutMs: 10000
    });
  }

  /**
   * Section 2.C.1: POST /api/v3/command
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
   * GET /api/v3/release?movieId={movieId}
   * Interactive Search for movie releases
   */
  async fetchReleases(movieId: number) {
    return requestWithTimeout(`${this.url}/api/v3/release?movieId=${movieId}&apiKey=${this.apiKey}`, {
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
