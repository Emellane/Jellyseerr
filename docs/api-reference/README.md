# API Reference Documentation — Local Source of Truth

This folder contains the complete, structured documentation for the three REST APIs integrated into the application (**Jellyfin**, **Radarr**, **Sonarr v3**). It serves as the **source of truth (Local Reference)** for development and for AI assistants.

---

## 📁 Folder Structure `/docs/api-reference/`

```
docs/api-reference/
├── README.md               # General guide & update process
├── jellyfin-api.md         # Complete Jellyfin API summary (Auth, Items, Playback, System)
├── radarr-api.md           # Complete Radarr v3 API summary (Auth, Movies, Commands, RootFolders)
└── sonarr-api.md           # Complete Sonarr v3 API summary (Auth, Series, Episodes, Commands)
```

---

## 🔑 Authentication Summary

| Service | Version | Primary Auth Method | HTTP Header / Query |
| :--- | :--- | :--- | :--- |
| **Jellyfin** | 10.8+ / 10.9+ | Custom Authorization / Session Token / API Key | `X-Emby-Authorization: MediaBrowser ...` or `X-Emby-Token: <KEY>` |
| **Radarr** | v3 | API Key | `X-Api-Key: <KEY>` or `?apiKey=<KEY>` |
| **Sonarr** | v3 | API Key | `X-Api-Key: <KEY>` or `?apiKey=<KEY>` |

---

## 🔄 How to Keep These Files Up to Date

### 1. Automatic OpenAPI / Swagger Specification Extraction (Recommended)
You can regenerate the raw OpenAPI schemas (JSON) directly from your local instances at any time with cURL:

```bash
# Jellyfin OpenAPI Spec
curl -s http://localhost:8096/api-docs/openapi.json > docs/api-reference/jellyfin-openapi.json

# Radarr v3 OpenAPI Spec
curl -s http://localhost:7878/api/v3/openapi.json > docs/api-reference/radarr-openapi.json

# Sonarr v3 OpenAPI Spec
curl -s http://localhost:8989/api/v3/openapi.json > docs/api-reference/sonarr-openapi.json
```

### 2. Official Tracking Links & Changelogs
- **Jellyfin API Docs**: [api.jellyfin.org](https://api.jellyfin.org/) | [Jellyfin GitHub Releases](https://github.com/jellyfin/jellyfin/releases)
- **Radarr API Docs**: [radarr.video/docs/api](https://radarr.video/docs/api/) | [Radarr GitHub Releases](https://github.com/Radarr/Radarr/releases)
- **Sonarr API Docs**: [sonarr.tv/docs/api/#v3](https://sonarr.tv/docs/api/#v3) | [Sonarr GitHub Releases](https://github.com/Sonarr/Sonarr/releases)
