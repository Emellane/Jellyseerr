# Documentation Reference - Sonarr REST API (v3)

## 1. Introduction & Authentication

- **API Version**: `v3`
- **Base URL**: `http://<YOUR_SONARR_SERVER>:<PORT>/api/v3` (default `http://localhost:8989/api/v3`)
- **Official Swagger / OpenAPI documentation**: `http://<YOUR_SONARR_SERVER>:8989/swagger` / [Sonarr API Docs](https://sonarr.tv/docs/api/#v3)

### Authentication Methods

Every request sent to the Sonarr API requires an API key (available in **Settings > General > Security > API Key**).

#### A. HTTP Header (Recommended)
```http
X-Api-Key: YOUR_SONARR_API_KEY
```

#### B. Query String Parameter
```http
GET /api/v3/series?apiKey=YOUR_SONARR_API_KEY
```

---

## 2. Main Endpoints by Category

### A. Series Management (`/series`)

#### 1. List all series in Sonarr
- **Method**: `GET`
- **Path**: `/api/v3/series`
- **Authentication**: Required (`X-Api-Key`)

**Response Example (200 OK)**:
```json
[
  {
    "id": 1,
    "title": "Breaking Bad",
    "sortTitle": "breaking bad",
    "status": "ended",
    "ended": true,
    "overview": "A high school chemistry teacher diagnosed with lung cancer starts producing methamphetamine...",
    "network": "AMC",
    "airTime": "21:00",
    "images": [
      {
        "coverType": "poster",
        "remoteUrl": "https://artworks.thetvdb.com/banners/posters/81189-1.jpg"
      }
    ],
    "originalLanguage": {
      "id": 1,
      "name": "English"
    },
    "seasons": [
      {
        "seasonNumber": 1,
        "monitored": true,
        "statistics": {
          "episodeFileCount": 7,
          "episodeCount": 7,
          "totalEpisodeCount": 7,
          "percentOfEpisodes": 100.0
        }
      }
    ],
    "year": 2008,
    "path": "/media/tv/Breaking Bad",
    "qualityProfileId": 1,
    "seasonFolder": true,
    "monitored": true,
    "tvdbId": 81189,
    "tvRageId": 18164,
    "tvMazeId": 169,
    "cleanTitle": "breakingbad",
    "genres": ["Drama", "Crime", "Thriller"],
    "tags": []
  }
]
```

#### 2. Get a series by ID
- **Method**: `GET`
- **Path**: `/api/v3/series/{id}`

**Response Example (200 OK)**:
```json
{
  "id": 1,
  "title": "Breaking Bad",
  "tvdbId": 81189,
  "monitored": true,
  "seasonCount": 5
}
```

#### 3. Add a new series
- **Method**: `POST`
- **Path**: `/api/v3/series`

**Request Body (JSON)**:
```json
{
  "title": "Stranger Things",
  "qualityProfileId": 1,
  "languageProfileId": 1,
  "tvdbId": 305288,
  "titleSlug": "stranger-things",
  "path": "/media/tv/Stranger Things",
  "monitored": true,
  "seasonFolder": true,
  "addOptions": {
    "ignoreEpisodesWithFiles": false,
    "ignoreEpisodesWithoutFiles": false,
    "searchForMissingEpisodes": true
  }
}
```

**Response Example (201 Created)**:
```json
{
  "id": 15,
  "title": "Stranger Things",
  "tvdbId": 305288,
  "monitored": true,
  "qualityProfileId": 1,
  "path": "/media/tv/Stranger Things"
}
```

#### 4. Search for series via TVDB/TMDB (`/series/lookup`)
- **Method**: `GET`
- **Path**: `/api/v3/series/lookup`
- **Query Parameters**: `term=Stranger Things` or `term=tvdb:305288`

**Response Example (200 OK)**:
```json
[
  {
    "title": "Stranger Things",
    "year": 2016,
    "tvdbId": 305288,
    "overview": "When a young boy disappears, a small town uncovers a mystery involving secret experiments...",
    "remotePoster": "https://artworks.thetvdb.com/banners/posters/305288-1.jpg"
  }
]
```

---

### B. Episode Management (`/episode`)

#### 1. Get episodes of a series
- **Method**: `GET`
- **Path**: `/api/v3/episode`
- **Query Parameters**: `seriesId=1` or `seriesId=1&seasonNumber=1`

**Response Example (200 OK)**:
```json
[
  {
    "id": 101,
    "seriesId": 1,
    "tvdbId": 349232,
    "episodeFileId": 50,
    "seasonNumber": 1,
    "episodeNumber": 1,
    "title": "Pilot",
    "airDate": "2008-01-20",
    "airDateUtc": "2008-01-21T02:00:00Z",
    "overview": "Walter White, a chemistry teacher, learns he has terminal lung cancer...",
    "hasFile": true,
    "monitored": true,
    "unverifiedSceneNumbering": false
  }
]
```

---

### C. Quality Profiles & Root Folders

#### 1. Get quality profiles (`QualityProfile`)
- **Method**: `GET`
- **Path**: `/api/v3/qualityprofile`

**Response Example (200 OK)**:
```json
[
  {
    "id": 1,
    "name": "HD - 1080p",
    "upgradeAllowed": true,
    "cutoff": 1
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
    "path": "/media/tv",
    "accessible": true,
    "freeSpace": 650000000000,
    "unmappedFolders": []
  }
]
```

---

### D. Commands & Automation (`/command`)

#### 1. Run an episode search or scan
- **Method**: `POST`
- **Path**: `/api/v3/command`

**Request Body (JSON)**:
```json
{
  "name": "SeriesSearch",
  "seriesId": 15
}
```
*Another command example*: `{"name": "SeasonSearch", "seriesId": 15, "seasonNumber": 1}` or `{"name": "RescanSeries", "seriesId": 15}`

**Response Example (201 Created)**:
```json
{
  "id": 256,
  "name": "SeriesSearch",
  "commandName": "SeriesSearch",
  "status": "queued",
  "queued": "2026-08-01T04:35:00Z",
  "trigger": "api"
}
```

---

### E. System Status (`/system/status`)

#### 1. Get Sonarr status and version
- **Method**: `GET`
- **Path**: `/api/v3/system/status`

**Response Example (200 OK)**:
```json
{
  "version": "4.0.2.1182",
  "buildTime": "2024-03-01T12:00:00Z",
  "isDebug": false,
  "isProduction": true,
  "isAdmin": true,
  "startupPath": "/app/sonarr/bin",
  "appData": "/config",
  "osName": "Linux",
  "isNetCore": true,
  "branch": "main"
}
```

---

## 3. Project Location & Synchronization

- **Recommended local folder**: `/docs/api-reference/sonarr-api.md`
- **Official changelog**: [Servarr Sonarr Releases](https://github.com/Sonarr/Sonarr/releases)
- **OpenAPI update**: Export the direct OpenAPI specifications from your Sonarr instance:
  ```bash
  curl -s http://localhost:8989/api/v3/openapi.json > /docs/api-reference/sonarr-openapi.json
  ```
