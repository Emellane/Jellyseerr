# Documentation Reference - Jellyfin REST API

## 1. Introduction & Authentication

- **API Version**: `v1` (Compatible avec Jellyfin 10.8.x & 10.9.x)
- **Base URL**: `http://<YOUR_JELLYFIN_SERVER>:<PORT>` (par défaut `http://localhost:8096`)
- **Documentation officielle OpenAPI / Swagger**: `http://<YOUR_JELLYFIN_SERVER>:8096/api-docs/swagger` / [api.jellyfin.org](https://api.jellyfin.org/)

### Méthodes d'authentification

#### A. Header Authorization Custom (Recommandé pour les applications & clients)
Jellyfin utilise un en-tête HTTP spécifique `X-Emby-Authorization` (ou `Authorization: MediaBrowser ...`) contenant les métadonnées de l'application et le token de session.

```http
X-Emby-Authorization: MediaBrowser Client="MyClientApp", Device="Web", DeviceId="UNIQUE_DEVICE_ID", Version="1.0.0", Token="YOUR_ACCESS_TOKEN"
```

#### B. Clé d'API Administrateur (API Key)
Pour les scripts backend et automatisations serveurs sans session utilisateur interactive, vous pouvez générer une clé d'API dans **Paramètres Administrateur > Clés d'API**.

- **Header HTTP**: `X-Emby-Token: YOUR_API_KEY` ou `Authorization: MediaBrowser Token="YOUR_API_KEY"`
- **Paramètre Query**: `?api_key=YOUR_API_KEY`

---

## 2. Endpoints Principaux par Catégorie

### A. Système & Information Serveur

#### 1. Informations publiques du système
- **Méthode**: `GET`
- **Chemin**: `/System/Info/Public`
- **Authentification**: Aucune (Public)
- **Description**: Récupère le nom du serveur, la version de Jellyfin et l'ID du serveur.

**Exemple de Réponse (200 OK)**:
```json
{
  "LocalAddress": "http://192.168.1.50:8096",
  "ServerName": "Jellyfin Server",
  "Version": "10.9.2",
  "ProductName": "Jellyfin Server",
  "OperatingSystem": "Linux",
  "Id": "a1b2c3d4e5f67890",
  "StartupWizardCompleted": true
}
```

#### 2. Statut complet du système
- **Méthode**: `GET`
- **Chemin**: `/System/Info`
- **Authentification**: Recommandée (Admin)

**Exemple de Réponse (200 OK)**:
```json
{
  "SystemUpdateLevel": "Unavailable",
  "OperatingSystemDisplayName": "Ubuntu 22.04 LTS",
  "HasPendingRestart": false,
  "IsShuttingDown": false,
  "SupportsLibraryMonitor": true,
  "WebSocketPortNumber": 8096,
  "CompletedInstallations": [],
  "Version": "10.9.2",
  "Id": "a1b2c3d4e5f67890"
}
```

---

### B. Authentification & Utilisateurs

#### 1. Authentification d'un utilisateur par nom & mot de passe
- **Méthode**: `POST`
- **Chemin**: `/Users/AuthenticateByName`
- **Authentification**: Custom Header `X-Emby-Authorization` requis (pour envoyer Client/Device/DeviceId)

**Corps de la Requête (JSON)**:
```json
{
  "Username": "johndoe",
  "Pw": "MySecurePassword123!"
}
```

**Exemple de Réponse (200 OK)**:
```json
{
  "User": {
    "Name": "johndoe",
    "Id": "8f2d5e1a3b4c5d6e7f8a9b0c1d2e3f4a",
    "HasPassword": true,
    "HasConfiguredPassword": true,
    "Configuration": {
      "IsAdministrator": true
    },
    "Policy": {
      "IsAdministrator": true,
      "EnableContentDownloading": true
    }
  },
  "AccessToken": "9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d",
  "ServerId": "a1b2c3d4e5f67890"
}
```

#### 2. Obtenir la liste des utilisateurs
- **Méthode**: `GET`
- **Chemin**: `/Users`
- **Authentification**: Token Utilisateur / API Key

**Exemple de Réponse (200 OK)**:
```json
[
  {
    "Name": "johndoe",
    "Id": "8f2d5e1a3b4c5d6e7f8a9b0c1d2e3f4a",
    "HasPassword": true,
    "LastLoginDate": "2026-08-01T04:00:00.0000000Z",
    "LastActivityDate": "2026-08-01T04:15:00.0000000Z"
  }
]
```

---

### C. Bibliothèque & Médias (Items)

#### 1. Lister les médias / Éléments de la bibliothèque
- **Méthode**: `GET`
- **Chemin**: `/Users/{userId}/Items`
- **Paramètres Query (Optionnels)**:
  - `IncludeItemTypes`: `Movie`, `Series`, `Episode`, `Folder`
  - `Recursive`: `true` | `false`
  - `SortBy`: `SortName`, `DateCreated`, `PremiereDate`, `CommunityRating`
  - `SortOrder`: `Ascending` | `Descending`
  - `Limit`: `integer`
  - `StartIndex`: `integer`
  - `SearchTerm`: `string`

**Exemple de Requête**:
`GET /Users/8f2d5e1a3b4c5d6e7f8a9b0c1d2e3f4a/Items?IncludeItemTypes=Movie&Recursive=true&Limit=2`

**Exemple de Réponse (200 OK)**:
```json
{
  "Items": [
    {
      "Name": "Inception",
      "OriginalTitle": "Inception",
      "ServerId": "a1b2c3d4e5f67890",
      "Id": "550e8400-e29b-41d4-a716-446655440000",
      "PremiereDate": "2010-07-16T00:00:00.0000000Z",
      "OfficialRating": "PG-13",
      "CommunityRating": 8.8,
      "RunTimeTicks": 88800000000,
      "ProductionYear": 2010,
      "IsFolder": false,
      "Type": "Movie",
      "UserData": {
        "PlaybackPositionTicks": 0,
        "PlayCount": 2,
        "IsFavorite": true,
        "Played": true
      }
    }
  ],
  "TotalRecordCount": 154
}
```

#### 2. Obtenir les détails d'un média spécifique
- **Méthode**: `GET`
- **Chemin**: `/Users/{userId}/Items/{itemId}`

**Exemple de Réponse (200 OK)**:
```json
{
  "Name": "Interstellar",
  "Id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "Overview": "Dans un futur proche, la Terre devient de moins en moins accueillante...",
  "Genres": ["Science-Fiction", "Drame", "Aventure"],
  "CommunityRating": 8.6,
  "OfficialRating": "PG-13",
  "ProductionYear": 2014,
  "MediaSources": [
    {
      "Id": "1a2b3c4d5e6f",
      "Path": "/media/movies/Interstellar (2014)/Interstellar (2014) [1080p].mkv",
      "Protocol": "File",
      "Container": "mkv",
      "Size": 8589934592,
      "VideoType": "VideoFile"
    }
  ]
}
```

---

### D. Playback & Sessions Active

#### 1. Obtenir les sessions en cours de lecture
- **Méthode**: `GET`
- **Chemin**: `/Sessions`
- **Authentification**: Recommandée (Admin ou Token)

**Exemple de Réponse (200 OK)**:
```json
[
  {
    "Id": "sess_123456",
    "UserId": "8f2d5e1a3b4c5d6e7f8a9b0c1d2e3f4a",
    "UserName": "johndoe",
    "Client": "Jellyfin Web",
    "DeviceName": "Chrome Linux",
    "NowPlayingItem": {
      "Name": "Inception",
      "Id": "550e8400-e29b-41d4-a716-446655440000",
      "Type": "Movie"
    },
    "PlayState": {
      "PositionTicks": 1200000000,
      "IsPaused": false
    }
  }
]
```

---

## 3. Emplacement dans le Projet & Mise à Jour

- **Dossier local recommandé**: `/docs/api-reference/jellyfin-api.md`
- **Changelog officiel**: [Jellyfin Releases GitHub](https://github.com/jellyfin/jellyfin/releases)
- **Mise à jour OpenAPI**: Pour extraire le schéma JSON OpenAPI à jour de votre serveur Jellyfin local :
  ```bash
  curl -s http://localhost:8096/api-docs/openapi.json > /docs/api-reference/jellyfin-openapi.json
  ```
