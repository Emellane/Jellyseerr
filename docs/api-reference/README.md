# Documentation Référence des API Local Source of Truth

Ce dossier contient la documentation complète et structurée des trois API REST intégrées dans l'application (**Jellyfin**, **Radarr**, **Sonarr v3**). Il sert de **source de vérité (Local Reference)** pour le développement et la prise en compte par les assistants IA.

---

## 📁 Structure du Dossier `/docs/api-reference/`

```
docs/api-reference/
├── README.md               # Guide général & processus de mise à jour
├── jellyfin-api.md         # Synthèse complète API Jellyfin (Auth, Items, Playback, System)
├── radarr-api.md           # Synthèse complète API Radarr v3 (Auth, Movies, Commands, RootFolders)
└── sonarr-api.md           # Synthèse complète API Sonarr v3 (Auth, Series, Episodes, Commands)
```

---

## 🔑 Résumé des Authentifications

| Service | Version | Méthode d'Auth Principale | Header HTTP / Query |
| :--- | :--- | :--- | :--- |
| **Jellyfin** | 10.8+ / 10.9+ | Custom Authorization / Token Session / API Key | `X-Emby-Authorization: MediaBrowser ...` ou `X-Emby-Token: <KEY>` |
| **Radarr** | v3 | Clé d'API (API Key) | `X-Api-Key: <KEY>` ou `?apiKey=<KEY>` |
| **Sonarr** | v3 | Clé d'API (API Key) | `X-Api-Key: <KEY>` ou `?apiKey=<KEY>` |

---

## 🔄 Comment maintenir ces fichiers à jour ?

### 1. Extraction Automatique des Spécifications OpenAPI / Swagger (Recommandé)
Vous pouvez générer à tout moment les schémas OpenAPI bruts (JSON) directement depuis vos instances locales exécutées avec cURL :

```bash
# Jellyfin OpenAPI Spec
curl -s http://localhost:8096/api-docs/openapi.json > docs/api-reference/jellyfin-openapi.json

# Radarr v3 OpenAPI Spec
curl -s http://localhost:7878/api/v3/openapi.json > docs/api-reference/radarr-openapi.json

# Sonarr v3 OpenAPI Spec
curl -s http://localhost:8989/api/v3/openapi.json > docs/api-reference/sonarr-openapi.json
```

### 2. Liens de Suivi Officiels & Changelogs
- **Jellyfin API Docs**: [api.jellyfin.org](https://api.jellyfin.org/) | [GitHub Releases Jellyfin](https://github.com/jellyfin/jellyfin/releases)
- **Radarr API Docs**: [radarr.video/docs/api](https://radarr.video/docs/api/) | [GitHub Releases Radarr](https://github.com/Radarr/Radarr/releases)
- **Sonarr API Docs**: [sonarr.tv/docs/api/#v3](https://sonarr.tv/docs/api/#v3) | [GitHub Releases Sonarr](https://github.com/Sonarr/Sonarr/releases)
