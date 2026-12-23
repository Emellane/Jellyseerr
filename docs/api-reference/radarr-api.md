# Documentation Reference - Radarr REST API (v3)

## 1. Introduction & Authentication

- **API Version**: `v3`
- **Base URL**: `http://<YOUR_RADARR_SERVER>:<PORT>/api/v3` (default `http://localhost:7878/api/v3`)
- **Official Swagger / OpenAPI documentation**: `http://<YOUR_RADARR_SERVER>:7878/swagger` / [Radarr API Docs](https://radarr.video/docs/api/)

### Authentication Methods

Every request to the Radarr API requires a valid API key (available in **Settings > General > Security > API Key**).

#### A. HTTP Header (Recommended)
```http
X-Api-Key: YOUR_RADARR_API_KEY
```

#### B. Query String Parameter
```http
GET /api/v3/movie?apiKey=YOUR_RADARR_API_KEY
```

---

## 2. Main Endpoints by Category

### A. Movie Management (`/movie`)

#### 1. List all movies in Radarr
- **Method**: `GET`
- **Path**: `/api/v3/movie`
- **Authentication**: Required (`X-Api-Key`)

**Response Example (200 OK)**:
```json
[
  {
    "id": 1,
    "title": "Inception",
    "originalTitle": "Inception",
    "sortTitle": "inception",
    "sizeOnDisk": 12458900000,
    "status": "released",
    "overview": "Cobb, a skilled thief, is the best in the dangerous art of extraction...",
    "inCinemas": "2010-07-16T00:00:00Z",
    "physicalRelease": "2010-12-07T00:00:00Z",
    "digitalRelease": "2010-12-07T00:00:00Z",
    "images": [
      {
        "coverType": "poster",
        "remoteUrl": "https://image.tmdb.org/t/p/original/9gk7adHYeDvHkCSEqAvQNLV5Uge.jpg"
      }
    ],
    "website": "",
    "year": 2010,
    "hasFile": true,
    "youTubeTrailerId": "YoHD9XEInc0",
    "studio": "Warner Bros. Pictures",
    "path": "/media/movies/Inception (2010)",
    "qualityProfileId": 1,
    "monitored": true,
    "minimumAvailability": "announced",
    "isAvailable": true,
    "folderName": "Inception (2010)",
    "tmdbId": 27205,
    "imdbId": "tt1375666",
    "cleanTitle": "inception",
    "genres": ["Action", "Science Fiction", "Adventure"],
    "tags": []
  }
]
```

#### 2. Get a movie by ID
- **Method**: `GET`
- **Path**: `/api/v3/movie/{id}`

**Response Example (200 OK)**:
```json
{
  "id": 1,
  "title": "Inception",
  "tmdbId": 27205,
  "hasFile": true,
  "monitored": true,
  "path": "/media/movies/Inception (2010)"
}
```

#### 3. Add a new movie to Radarr
- **Method**: `POST`
- **Path**: `/api/v3/movie`

**Request Body (JSON)**:
```json
{
  "title": "Dune: Part Two",
  "qualityProfileId": 1,
  "titleSlug": "dune-part-two-693134",
  "images": [
    {
      "coverType": "poster",
      "url": "https://image.tmdb.org/t/p/original/8b8R8W88Qje9dn9OE8PY05Nxl1X.jpg"
    }
  ],
  "tmdbId": 693134,
  "year": 2024,
  "path": "/media/movies/Dune Part Two (2024)",
  "monitored": true,
  "minimumAvailability": "released",
  "addOptions": {
    "searchForMovie": true
  }
}
```

**Response Example (201 Created)**:
```json
{
  "id": 42,
  "title": "Dune: Part Two",
  "tmdbId": 693134,
  "monitored": true,
  "qualityProfileId": 1,
  "path": "/media/movies/Dune Part Two (2024)"
}
```

#### 4. Search for movies on TMDB through Radarr
- **Method**: `GET`
- **Path**: `/api/v3/movie/lookup`
- **Query Parameters**: `term=Dune` or `term=tmdb:693134`

**Response Example (200 OK)**:
```json
[
  {
    "title": "Dune: Part Two",
    "year": 2024,
    "tmdbId": 693134,
    "overview": "Paul Atreides unites with Chani and the Fremen...",
    "remotePoster": "https://image.tmdb.org/t/p/original/8b8R8W88Qje9dn9OE8PY05Nxl1X.jpg"
  }
]
```

---

### B. Get Quality Profiles & Root Folders

#### 1. Get quality profiles (`QualityProfile`)
- **Method**: `GET`
- **Path**: `/api/v3/qualityprofile`

**Response Example (200 OK)**:
```json
[
  {
    "id": 1,
    "name": "Any",
    "upgradeAllowed": true,
    "cutoff": 1
  },
  {
    "id": 2,
    "name": "HD - 1080p",
    "upgradeAllowed": true,
    "cutoff": 7
  }
]
```

#### 2. Get root folders (`RootFolder`)
- **Method**: `GET`
- **Path**: `/api/v3/rootfolder`

**Response Example (200 OK)**:
```json
[
  {
    "id": 1,
    "path": "/media/movies",
    "accessible": true,
    "freeSpace": 450000000000,
    "unmappedFolders": []
  }
]
```

---

### C. Commands & Automation (`/command`)

#### 1. Trigger a command (Search, Scan, Refresh, etc.)
- **Method**: `POST`
- **Path**: `/api/v3/command`

**Request Body (JSON)**:
```json
{
  "name": "MoviesSearch",
  "movieIds": [42]
}
```
*Another command example*: `{"name": "RescanMovie", "movieId": 42}` or `{"name": "DownloadedMoviesScan"}`

**Response Example (201 Created)**:
```json
{
  "id": 128,
  "name": "MoviesSearch",
  "commandName": "MoviesSearch",
  "status": "queued",
  "queued": "2026-08-01T04:30:00Z",
  "trigger": "api"
}
```

---

### D. System Status (`/system/status`)

#### 1. Get the Radarr server version and status
- **Method**: `GET`
- **Path**: `/api/v3/system/status`

**Response Example (200 OK)**:
```json
{
  "version": "5.3.6.8612",
  "buildTime": "2024-02-15T18:00:00Z",
  "isDebug": false,
  "isProduction": true,
  "isAdmin": true,
  "isUserInteractive": false,
  "startupPath": "/app/radarr/bin",
  "appData": "/config",
  "osName": "Linux",
  "isNetCore": true,
  "branch": "master"
}
```

---

## 3. Project Location & Synchronization

- **Recommended local folder**: `/docs/api-reference/radarr-api.md`
- **Official changelog**: [Servarr Radarr Releases](https://github.com/Radarr/Radarr/releases)
- **OpenAPI update**: Download the Swagger spec from your Radarr instance:
  ```bash
  curl -s http://localhost:7878/api/v3/openapi.json > /docs/api-reference/radarr-openapi.json
  ```
