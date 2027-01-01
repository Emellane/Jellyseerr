<div align="center">

# Jellyseerr

**Self-hosted media discovery, request & library management hub for Jellyfin, Radarr, Sonarr, and qBittorrent**

[![TypeScript](https://img.shields.io/badge/TypeScript-7.1.2-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-8.4.6-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Express](https://img.shields.io/badge/Express-4.21-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![SQLite](https://img.shields.io/badge/SQLite-sql.js-003B57?style=for-the-badge&logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![Tests](https://img.shields.io/badge/Tests-108%20passing-10B981?style=for-the-badge&logo=node.js&logoColor=white)](#testing)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow?style=for-the-badge)](LICENSE)

[![GitHub stars](https://img.shields.io/github/stars/Emellane/Jellyseerr?style=flat-square&color=1e293b)](https://github.com/Emellane/Jellyseerr/stargazers)
[![GitHub issues](https://img.shields.io/github/issues/Emellane/Jellyseerr?style=flat-square&color=1e293b)](https://github.com/Emellane/Jellyseerr/issues)
[![i18n FR / EN](https://img.shields.io/badge/i18n-FR%20%7C%20EN-6366F1?style=flat-square)](#features)
[![Docker Ready](https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&logo=docker&logoColor=white)](#docker-self-hosted)

<br />

![Jellyseerr Discover](docs/screenshot-discover.png)

<p>
  <a href="#quick-start"><strong>Quick Start</strong></a> ·
  <a href="#features"><strong>Features</strong></a> ·
  <a href="#screenshots"><strong>Screenshots</strong></a> ·
  <a href="#architecture"><strong>Architecture</strong></a> ·
  <a href="#api-reference"><strong>API</strong></a> ·
  <a href="#testing"><strong>Tests</strong></a>
</p>

</div>

---

## Overview

**Jellyseerr** is a fast, self-hosted media hub built with **React 19**, **TypeScript 7 (`strictNullChecks`)**, **Express 4**, and **SQLite (`sql.js`)**. It brings together **Jellyfin** authentication and library playback, **TMDB** discovery in French & English, **Radarr** / **Sonarr** request automation, **qBittorrent v5.3+** live download tracking, and an integrated **HLS** web video player — all behind a unified dark UI and versioned REST API (`/api/v1/*`).

---

## Features

| Area | Highlights |
| :--- | :--- |
| **Discovery & Sagas** | Trending, popular, upcoming, genre/studio/network/keyword filtering, clickable broadcasters, compact single-row mobile genre bar, FR/EN localization via `i18next`, collections/sagas with progress bars and batch requests. |
| **Follows & Feed** | Per-user SQLite subscriptions (`user_follows`) for actors, directors, studios, broadcasters, sagas, and genres with a reusable `FollowButton` and a cached personalized feed (`GET /api/follows/feed`). |
| **Requests & Approvals** | Per-season TV requests (Option A merge), root folder picker with live free disk space indicators, accurate season-level availability badges, server-populated `approvedBy` / `approvedAt` audit trail, explicit `forwardError` banner with one-click retry, and strict safe identity matching. |
| **Profile & Watchlist** | Redesigned Obsidian profile hub with clickable KPIs, inline request filters, unified status badges, per-user SQLite watchlist (`/api/watchlist`), and a dedicated Subscriptions tab. |
| **Downloads & Releases** | Live Radarr/Sonarr queue enriched with **qBittorrent v5.3+** speeds/ratios/states, direct torrent controls (`pause` / `resume` / `delete`), `OpenArrButton` deep links preserving reverse-proxy subpaths, and interactive release search & grab. |
| **Integrated Player** | Direct Play & HLS transcoding (`hls.js` lazy-loaded), toggleable Jellyfin telemetry panel with real TTFF/manifest/1st-fragment/rebuffer/seek diagnostics, `MediaCapabilities.decodingInfo()`, real `FRAG_LOADED` bandwidth, WebVTT subtitle sync (`±0.5s`), metadata-only badges (`4K`/`HDR`/`HEVC`), and hover/focus playback prefetch. |
| **Auth, Security & RBAC** | Jellyfin login synced with local users (`admin` / `user`), signed `HttpOnly` session cookies, CSRF origin validation, HLS path-traversal & API-key stripping, `requireAuth` across catalog & image proxies, `zod` input validation, `express-rate-limit`, and masked secrets. |
| **Performance & Ops** | Indexed SQLite lookups (`tmdb_id`, `tvdb_id`), 8 `node-cron` scheduled jobs (`JobsView`), disk space telemetry, cache inspection/clearing, and structured activity logs (`LogsView`). |

---

## Screenshots

| Movies Catalog | Series Catalog |
| :---: | :---: |
| ![Jellyseerr Movies](docs/screenshot-films.png) | ![Jellyseerr Series](docs/screenshot-series.png) |

| Media Detail View | Requests Management |
| :---: | :---: |
| ![Jellyseerr Detail](docs/screenshot-detail.png) | ![Jellyseerr Requests](docs/screenshot-requests.png) |

<details>
<summary><strong>More screenshots: Saga / Collection, Downloads Queue & Jellyfin Sign-In</strong></summary>

<br />

| Profile & Subscriptions | Downloads Queue |
| :---: | :---: |
| ![Jellyseerr Profile](docs/screenshot-profile.png) | ![Jellyseerr Downloads](docs/screenshot-downloads.png) |

| Saga / Collection View | Jellyfin Sign-In |
| :---: | :---: |
| ![Jellyseerr Saga](docs/screenshot-saga.png) | ![Jellyseerr Login](docs/screenshot.png) |

</details>

---

## Architecture

```mermaid
flowchart LR
    UI["React 19 + Vite 8 UI\n(FR / EN · hls.js)"] -->|REST /api/v1/*\nSigned HttpOnly Cookie| API["Express Server (server.ts)"]
    API --> R1["routes/adminOps.ts"]
    API --> R2["routes/users.ts"]
    API --> R3["routes/downloads.ts"]
    API --> R4["routes/settings.ts"]
    API --> DB["SQLite (sql.js)\n/data/jellyseerr.sqlite"]
    API --> CACHE["In-Memory Cache\n(server/cache.ts)"]
    API --> JOBS["Cron Scheduler\n(server/jobs.ts)"]
    API -->|Auth & Playback| JF["Jellyfin"]
    API -->|Movies| RAD["Radarr"]
    API -->|TV Series| SON["Sonarr"]
    API -->|Torrents| QBIT["qBittorrent v5.3+"]
    API -->|Metadata| TMDB["TMDB API"]
```

---

## Tech Stack

| Layer | Technologies (`package.json`) |
| :--- | :--- |
| **Frontend** | `react` `19.0.1`, `vite` `^8.4.6`, `tailwindcss` `^4.1.14`, `motion` `^15.0.3`, `lucide-react` `^1.96.0`, `i18next` `^27.2.16`, `hls.js` `^1.7.4` |
| **Backend** | `express` `^4.21.2`, `zod` `^4.6.7`, `express-rate-limit` `^8.7.6`, `compression` `^1.8.1`, `node-cron` `^4.6.0`, `cron-parser` `^5.7.0`, `dotenv` `^18.0.10` |
| **Database** | `sql.js` `^1.14.1` (WebAssembly SQLite persisted at `data/jellyseerr.sqlite`) |
| **Tooling** | `typescript` `^7.1.2` (`strictNullChecks: true`), `esbuild` `^0.28.2`, `tsx` `^4.21.0`, `node:test` |
| **Container** | Multi-stage `Dockerfile` (Node 22 Alpine) + `docker-compose.yml` |

---

## Project Structure

```text
├── server.ts                       # Express entrypoint, media/discovery/requests APIs & middleware
├── server/
│   ├── api.ts                      # Versioning, Zod schemas, uniform error payloads, helpers
│   ├── cache.ts                    # TMDB / Jellyfin / Radarr / Sonarr cache stores
│   ├── db.ts                       # SQLite (sql.js) schema, queries & persistence
│   ├── jobs.ts                     # 8 scheduled node-cron tasks with overlap protection
│   ├── media-match.ts              # Strict media identity matching (IDs / title + year)
│   ├── qbittorrent.ts              # qBittorrent Web API v2 client & state mapping
│   ├── scanner.ts                  # Paginated Jellyfin library scanner
│   ├── clients/                    # Timeout-bounded Jellyfin, Radarr & Sonarr clients
│   ├── routes/
│   │   ├── adminOps.ts             # /api/logs, /api/stats, /api/jobs, /api/cache
│   │   ├── downloads.ts            # /api/downloads, /api/downloads/qbit, /api/releases
│   │   ├── settings.ts             # /api/settings, /api/auth/*, /api/test-connection
│   │   └── users.ts                # /api/users CRUD & Jellyfin user sync
│   ├── api.test.ts                 # Unit tests: Zod, masks, auth policy, timeouts, helpers
│   ├── media-match.test.ts         # Unit tests: strict movie/TV matching
│   ├── scanner.test.ts             # Unit tests: paginated Jellyfin library scan
│   └── media-workflow.test.ts      # 65 isolated E2E scenarios (mocked services + temp SQLite)
├── src/
│   ├── App.tsx                     # Shell, auth lifecycle, routing & modals
│   ├── types.ts                    # Shared TypeScript interfaces
│   ├── i18n/                       # FR / EN translations
│   └── components/                 # Discover, Films, Series, Saga, Requests, Downloads, Player, Profile
├── docs/                           # Screenshots & API reference notes
├── Dockerfile
└── docker-compose.yml
```

---

## Quick Start

### Prerequisites
- **Node.js 20+** (or **Docker** + **Docker Compose**)
- A running **Jellyfin** server for authentication

### Local Development

```bash
git clone https://github.com/Emellane/Jellyseerr.git
cd Jellyseerr
npm install
cp .env.example .env
npm run dev
```

### Production Build

```bash
npm run lint     # Type-check with strictNullChecks (tsc --noEmit)
npm run build    # Vite client + esbuild server bundle -> dist/server.cjs
npm start        # node dist/server.cjs
```

### Docker (Self-Hosted)

```bash
cp .env.example .env
docker compose up -d --build
```

The app listens on `PORT` from `.env` (`http://localhost:5050` with the example file).

> **Tip:** Inside Docker, `localhost` refers to the container itself. Use your server's LAN IP for Jellyfin, Radarr, Sonarr, and qBittorrent (e.g. `http://192.168.1.10:8096`).

---

## Environment Variables

See [`.env.example`](.env.example) for the complete template:

| Variable | Description | Default / Notes |
| :--- | :--- | :--- |
| `PORT` / `VITE_PORT` | HTTP server and host port in Compose | `3000` (`5050` in `.env.example`) |
| `SESSION_SECRET` | HMAC secret signing session cookies | Recommended in production |
| `API_RATE_LIMIT` / `AUTH_RATE_LIMIT` | API (req/min) and login (attempts/15 min) rate limits | `300` / `10` |
| `TMDB_API_KEY` | TMDB API v3 key | Required for discovery/metadata |
| `JELLYFIN_URL` / `JELLYFIN_API_KEY` / `JELLYFIN_ENABLED` | Jellyfin connection | Configurable in UI |
| `RADARR_URL` / `RADARR_API_KEY` / `RADARR_ENABLED` / `RADARR_MEDIA_ROOT` | Radarr connection | Configurable in UI |
| `SONARR_URL` / `SONARR_API_KEY` / `SONARR_ENABLED` / `SONARR_MEDIA_ROOT` | Sonarr connection | Configurable in UI |

---

## API Reference

All routes are available under `/api/v1/*` (unversioned `/api/*` remains aliased with a deprecation header). Protected routes require a valid `HttpOnly` session cookie; admin routes enforce `requireAdmin`.

| Domain | Endpoints |
| :--- | :--- |
| **Health** | `GET /api/v1/health` |
| **Auth** | `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` |
| **Discovery & Catalog** | `GET /api/media/discover`, `/trending`, `/recently-added`, `/movies`, `/series`, `/search`, `/details`, `/credits`, `/trailer`, `/similar`, `GET /api/collection/:id`, `GET /api/person/:personId` |
| **Watchlist & Follows** | `GET/POST/DELETE /api/watchlist`, `GET/POST/DELETE /api/follows`, `GET /api/follows/feed` |
| **Requests** | `GET /api/requests`, `POST /api/requests`, `PUT /api/requests/:id`, `DELETE /api/requests/:id`, `POST /api/requests/sync`, `POST /api/requests/:id/sync` |
| **Management** | `GET /api/media/manage/external-url` (Radarr/Sonarr/Jellyfin deep links), `POST /api/media/manage/delete-agent`, `POST /api/media/manage/reset-request` |
| **Downloads & Releases** | `GET /api/downloads`, `POST /api/downloads/qbit/:action`, `GET /api/releases/search`, `POST /api/releases/validate`, `POST /api/releases/grab` |
| **Jellyfin Playback** | `GET /api/jellyfin/playback`, `/stream/:itemId`, `/hls/:itemId/*`, `/subtitle/:itemId/:mediaSourceId/:streamIndex.vtt`, `POST /api/jellyfin/stop-transcode` |
| **Admin & Ops** | `GET /api/settings/public`, `GET/POST /api/settings`, `GET/POST/PUT/DELETE /api/users`, `POST /api/users/sync`, `GET/PUT/POST /api/jobs`, `GET /api/logs`, `GET /api/stats`, `GET/POST /api/cache/*`, `POST /api/test-connection` |

---

## Testing

The repository ships with **108 automated tests** using Node's built-in `node:test` runner — all fully isolated with mocked Jellyfin/Radarr/Sonarr services and temporary SQLite databases (your real services and data are never touched):

```bash
npm test          # 42 unit tests (api, follows, media-match, scanner)
npm run test:e2e  # 66 isolated end-to-end scenarios (media-workflow.test.ts)
npm run test:all  # Run both suites sequentially
```

---

## Security & Storage

- **Storage**: `sql.js` persisted to `data/jellyseerr.sqlite` alongside `data/db.json` (mount `./data:/app/data` in Docker).
- **Security**: Signed `HttpOnly` cookies, rate-limited auth, secret masking on `GET /api/settings`, `zod` validation stripping unknown fields, strict `tmdbId` matching on forward/delete operations, server-only `status`/`approvedBy`/`approvedAt`, and `AbortSignal.timeout` on upstream calls.

---

## Contributing & License

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) and open [issues](https://github.com/Emellane/Jellyseerr/issues).
Licensed under the **MIT License** — see [LICENSE](LICENSE).
