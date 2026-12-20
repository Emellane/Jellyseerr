# Documentation Reference - Radarr REST API (v3)

## 1. Introduction & Authentification

- **API Version**: `v3`
- **Base URL**: `http://<YOUR_RADARR_SERVER>:<PORT>/api/v3` (par défaut `http://localhost:7878/api/v3`)
- **Documentation officielle Swagger / OpenAPI**: `http://<YOUR_RADARR_SERVER>:7878/swagger` / [Radarr API Docs](https://radarr.video/docs/api/)

### Méthodes d'authentification

Chaque requête adressée à l'API de Radarr nécessite une clé d'API valide (disponible dans **Paramètres > Général > Sécurité > Clé d'API**).

#### A. Header HTTP (Recommandé)
```http
X-Api-Key: YOUR_RADARR_API_KEY
```

#### B. Paramètre Query String
```http
GET /api/v3/movie?apiKey=YOUR_RADARR_API_KEY
```

---

## 2. Endpoints Principaux par Catégorie

### A. Gestion des Films (`/movie`)

#### 1. Lister tous les films enregistrés dans Radarr
- **Méthode**: `GET`
- **Chemin**: `/api/v3/movie`
- **Authentification**: Requis (`X-Api-Key`)

**Exemple de Réponse (200 OK)**:
```json
[
  {
    "id": 1,
    "title": "Inception",
    "originalTitle": "Inception",
    "sortTitle": "inception",
    "sizeOnDisk": 12458900000,
    "status": "released",
    "overview": "Cobb, un voleur expérimenté, est le meilleur dans l'art dangereux de l'extraction...",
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

#### 2. Obtenir un film par son ID
- **Méthode**: `GET`
- **Chemin**: `/api/v3/movie/{id}`

**Exemple de Réponse (200 OK)**:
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

#### 3. Ajouter un nouveau film à Radarr
- **Méthode**: `POST`
- **Chemin**: `/api/v3/movie`

**Corps de la Requête (JSON)**:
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

**Exemple de Réponse (201 Created)**:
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

#### 4. Recherche de films sur TMDB via Radarr
- **Méthode**: `GET`
- **Chemin**: `/api/v3/movie/lookup`
- **Paramètres Query**: `term=Dune` ou `term=tmdb:693134`

**Exemple de Réponse (200 OK)**:
```json
[
  {
    "title": "Dune: Part Two",
    "year": 2024,
    "tmdbId": 693134,
    "overview": "Paul Atreides s'unit à Chani et aux Fremen...",
    "remotePoster": "https://image.tmdb.org/t/p/original/8b8R8W88Qje9dn9OE8PY05Nxl1X.jpg"
  }
]
```

---

### B. Obtenir les Profils de Qualité & Dossiers Racines

#### 1. Obtenir les profils de qualité (`QualityProfile`)
- **Méthode**: `GET`
- **Chemin**: `/api/v3/qualityprofile`

**Exemple de Réponse (200 OK)**:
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

#### 2. Obtenir les dossiers racines (`RootFolder`)
- **Méthode**: `GET`
- **Chemin**: `/api/v3/rootfolder`

**Exemple de Réponse (200 OK)**:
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

### C. Commandes & Automatisations (`/command`)

#### 1. Déclencher une commande (Recherche, Scan, Refresh, etc.)
- **Méthode**: `POST`
- **Chemin**: `/api/v3/command`

**Corps de la Requête (JSON)**:
```json
{
  "name": "MoviesSearch",
  "movieIds": [42]
}
```
*Autre exemple de commande*: `{"name": "RescanMovie", "movieId": 42}` ou `{"name": "DownloadedMoviesScan"}`

**Exemple de Réponse (201 Created)**:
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

### D. Statut du Système (`/system/status`)

#### 1. Obtenir la version et le statut du serveur Radarr
- **Méthode**: `GET`
- **Chemin**: `/api/v3/system/status`

**Exemple de Réponse (200 OK)**:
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

## 3. Emplacement dans le Projet & Synchronization

- **Dossier local recommandé**: `/docs/api-reference/radarr-api.md`
- **Changelog officiel**: [Servarr Radarr Releases](https://github.com/Radarr/Radarr/releases)
- **Mise à jour OpenAPI**: Téléchargez la spec Swagger depuis votre instance Radarr :
  ```bash
  curl -s http://localhost:7878/api/v3/openapi.json > /docs/api-reference/radarr-openapi.json
  ```
