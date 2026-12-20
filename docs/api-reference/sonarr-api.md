# Documentation Reference - Sonarr REST API (v3)

## 1. Introduction & Authentification

- **API Version**: `v3`
- **Base URL**: `http://<YOUR_SONARR_SERVER>:<PORT>/api/v3` (par défaut `http://localhost:8989/api/v3`)
- **Documentation officielle Swagger / OpenAPI**: `http://<YOUR_SONARR_SERVER>:8989/swagger` / [Sonarr API Docs](https://sonarr.tv/docs/api/#v3)

### Méthodes d'authentification

Chaque requête envoyée à l'API Sonarr requiert une clé d'API (disponible dans **Settings > General > Security > API Key**).

#### A. Header HTTP (Recommandé)
```http
X-Api-Key: YOUR_SONARR_API_KEY
```

#### B. Paramètre Query String
```http
GET /api/v3/series?apiKey=YOUR_SONARR_API_KEY
```

---

## 2. Endpoints Principaux par Catégorie

### A. Gestion des Séries (`/series`)

#### 1. Lister toutes les séries de Sonarr
- **Méthode**: `GET`
- **Chemin**: `/api/v3/series`
- **Authentification**: Requis (`X-Api-Key`)

**Exemple de Réponse (200 OK)**:
```json
[
  {
    "id": 1,
    "title": "Breaking Bad",
    "sortTitle": "breaking bad",
    "status": "ended",
    "ended": true,
    "overview": "Un professeur de chimie atteint d'un cancer du poumon se lance dans la fabrication de méthamphétamine...",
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

#### 2. Obtenir une série par son ID
- **Méthode**: `GET`
- **Chemin**: `/api/v3/series/{id}`

**Exemple de Réponse (200 OK)**:
```json
{
  "id": 1,
  "title": "Breaking Bad",
  "tvdbId": 81189,
  "monitored": true,
  "seasonCount": 5
}
```

#### 3. Ajouter une nouvelle série
- **Méthode**: `POST`
- **Chemin**: `/api/v3/series`

**Corps de la Requête (JSON)**:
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

**Exemple de Réponse (201 Created)**:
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

#### 4. Recherche de séries via TVDB/TMDB (`/series/lookup`)
- **Méthode**: `GET`
- **Chemin**: `/api/v3/series/lookup`
- **Paramètres Query**: `term=Stranger Things` ou `term=tvdb:305288`

**Exemple de Réponse (200 OK)**:
```json
[
  {
    "title": "Stranger Things",
    "year": 2016,
    "tvdbId": 305288,
    "overview": "Quand un jeune garçon disparaît, une petite ville découvre un mystère lié à des expériences secrètes...",
    "remotePoster": "https://artworks.thetvdb.com/banners/posters/305288-1.jpg"
  }
]
```

---

### B. Gestion des Épisodes (`/episode`)

#### 1. Obtenir les épisodes d'une série
- **Méthode**: `GET`
- **Chemin**: `/api/v3/episode`
- **Paramètres Query**: `seriesId=1` ou `seriesId=1&seasonNumber=1`

**Exemple de Réponse (200 OK)**:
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
    "overview": "Walter White, un professeur de chimie, apprend qu'il est atteint d'un cancer en phase terminale...",
    "hasFile": true,
    "monitored": true,
    "unverifiedSceneNumbering": false
  }
]
```

---

### C. Profils de Qualité & Dossiers Racines

#### 1. Obtenir les profils de qualité (`QualityProfile`)
- **Méthode**: `GET`
- **Chemin**: `/api/v3/qualityprofile`

**Exemple de Réponse (200 OK)**:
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

#### 2. Obtenir les dossiers racines (`RootFolder`)
- **Méthode**: `GET`
- **Chemin**: `/api/v3/rootfolder`

**Exemple de Réponse (200 OK)**:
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

### D. Commandes & Automatisations (`/command`)

#### 1. Lancer une recherche ou un balayage d'épisodes
- **Méthode**: `POST`
- **Chemin**: `/api/v3/command`

**Corps de la Requête (JSON)**:
```json
{
  "name": "SeriesSearch",
  "seriesId": 15
}
```
*Autre exemple de commande*: `{"name": "SeasonSearch", "seriesId": 15, "seasonNumber": 1}` ou `{"name": "RescanSeries", "seriesId": 15}`

**Exemple de Réponse (201 Created)**:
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

### E. Statut du Système (`/system/status`)

#### 1. Obtenir le statut et la version de Sonarr
- **Méthode**: `GET`
- **Chemin**: `/api/v3/system/status`

**Exemple de Réponse (200 OK)**:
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

## 3. Emplacement dans le Projet & Synchronization

- **Dossier local recommandé**: `/docs/api-reference/sonarr-api.md`
- **Changelog officiel**: [Servarr Sonarr Releases](https://github.com/Sonarr/Sonarr/releases)
- **Mise à jour OpenAPI**: Exporter les spécifications OpenAPI directes depuis votre instance Sonarr :
  ```bash
  curl -s http://localhost:8989/api/v3/openapi.json > /docs/api-reference/sonarr-openapi.json
  ```
