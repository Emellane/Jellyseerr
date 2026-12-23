# Documentation Reference - Jellyfin REST API

## 1. Introduction & Authentication

- **API Version**: `v1` (Compatible with Jellyfin 10.8.x & 10.9.x)
- **Base URL**: `http://<YOUR_JELLYFIN_SERVER>:<PORT>` (default `http://localhost:8096`)
- **Official OpenAPI / Swagger documentation**: `http://<YOUR_JELLYFIN_SERVER>:8096/api-docs/swagger` / [api.jellyfin.org](https://api.jellyfin.org/)

### Authentication Methods

#### A. Custom Authorization Header (Recommended for applications & clients)
Jellyfin uses a specific HTTP header `X-Emby-Authorization` (or `Authorization: MediaBrowser ...`) containing the application metadata and the session token.

```http
X-Emby-Authorization: MediaBrowser Client="MyClientApp", Device="Web", DeviceId="UNIQUE_DEVICE_ID", Version="1.0.0", Token="YOUR_ACCESS_TOKEN"
```

#### B. Administrator API Key
For backend scripts and server automation without an interactive user session, you can generate an API key in **Dashboard > API Keys**.

- **HTTP Header**: `X-Emby-Token: YOUR_API_KEY` or `Authorization: MediaBrowser Token="YOUR_API_KEY"`
- **Query Parameter**: `?api_key=YOUR_API_KEY`

---

## 2. Main Endpoints by Category

### A. System & Server Information

#### 1. Public system information
- **Method**: `GET`
- **Path**: `/System/Info/Public`
- **Authentication**: None (Public)
- **Description**: Retrieves the server name, Jellyfin version, and server ID.

**Response Example (200 OK)**:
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

#### 2. Full system status
- **Method**: `GET`
- **Path**: `/System/Info`
- **Authentication**: Recommended (Admin)

**Response Example (200 OK)**:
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

### B. Authentication & Users

#### 1. Authenticate a user by name & password
- **Method**: `POST`
- **Path**: `/Users/AuthenticateByName`
- **Authentication**: Custom header `X-Emby-Authorization` required (to send Client/Device/DeviceId)

**Request Body (JSON)**:
```json
{
  "Username": "johndoe",
  "Pw": "MySecurePassword123!"
}
```

**Response Example (200 OK)**:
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

#### 2. Get the list of users
- **Method**: `GET`
- **Path**: `/Users`
- **Authentication**: User Token / API Key

**Response Example (200 OK)**:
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

### C. Library & Media (Items)

#### 1. List media / library items
- **Method**: `GET`
- **Path**: `/Users/{userId}/Items`
- **Query Parameters (Optional)**:
  - `IncludeItemTypes`: `Movie`, `Series`, `Episode`, `Folder`
  - `Recursive`: `true` | `false`
  - `SortBy`: `SortName`, `DateCreated`, `PremiereDate`, `CommunityRating`
  - `SortOrder`: `Ascending` | `Descending`
  - `Limit`: `integer`
  - `StartIndex`: `integer`
  - `SearchTerm`: `string`

**Request Example**:
`GET /Users/8f2d5e1a3b4c5d6e7f8a9b0c1d2e3f4a/Items?IncludeItemTypes=Movie&Recursive=true&Limit=2`

**Response Example (200 OK)**:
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

#### 2. Get details for a specific media item
- **Method**: `GET`
- **Path**: `/Users/{userId}/Items/{itemId}`

**Response Example (200 OK)**:
```json
{
  "Name": "Interstellar",
  "Id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "Overview": "In a near future where Earth is becoming less and less hospitable...",
  "Genres": ["Science Fiction", "Drama", "Adventure"],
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

### D. Playback & Active Sessions

#### 1. Get active playback sessions
- **Method**: `GET`
- **Path**: `/Sessions`
- **Authentication**: Recommended (Admin or Token)

**Response Example (200 OK)**:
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

## 3. Project Location & Updates

- **Recommended local folder**: `/docs/api-reference/jellyfin-api.md`
- **Official changelog**: [Jellyfin Releases GitHub](https://github.com/jellyfin/jellyfin/releases)
- **OpenAPI update**: To extract the up-to-date OpenAPI JSON schema from your local Jellyfin server:
  ```bash
  curl -s http://localhost:8096/api-docs/openapi.json > /docs/api-reference/jellyfin-openapi.json
  ```
