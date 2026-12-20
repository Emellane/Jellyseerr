# Jellyseerr

A custom media request & management web application built with **React**, **TypeScript**, **Express**, and **SQLite**, integrating **Jellyfin**, **Radarr**, **Sonarr**, **TMDB**, and **Gemini AI**.

## Screenshots

| Discover & Featured Media | Requests Management |
| :---: | :---: |
| ![Jellyseerr Discover](docs/screenshot-discover.png) | ![Jellyseerr Requests](docs/screenshot-requests.png) |

<details>
<summary><strong>More screenshots: Downloads Queue & Jellyfin Login</strong></summary>

| Downloads Queue | Jellyfin Sign-In |
| :---: | :---: |
| ![Jellyseerr Downloads](docs/screenshot-downloads.png) | ![Jellyseerr Login](docs/screenshot.png) |

</details>

## Features

- **Discovery & Search** — Browse trending/genre/category views, collections, cast & person details, and search media via TMDB (`DiscoverView`, `CategoryOverviewView`, `CollectionView`, `MediaDetailView`).
- **Request & Approval Workflow** — Submit, approve, or reject movie and TV requests with role-based permissions (`RequestsView`, `RequestModal`, `RequestCollectionModal`).
- **Interactive Release Search & Downloads** — Search releases interactively, monitor active downloads, and manage media (`InteractiveReleaseSearch`, `DownloadsView`, `ManageMediaModal`).
- **Integrated Web Video Player** — Built-in HLS video playback (`WebVideoPlayer` with `hls.js`).
- **Operations & Monitoring** — Background scheduled jobs (`node-cron`), system logs, disk space stats, and cache management (`JobsView`, `LogsView`, `DiskSpaceStatsCard`, `CacheSettingsView`).

## Tech Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Motion, Lucide Icons, `hls.js`
- **Backend:** Node.js, Express, SQLite (`sql.js`), `node-cron`
- **Integrations:** Jellyfin, Radarr, Sonarr, TMDB API, Gemini AI (`@google/genai`)

## Getting Started

1. Clone the repository:
   ```bash
   git clone https://github.com/Emellane/Jellyseerr.git
   cd Jellyseerr
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env` and configure your own keys/URLs:
   ```bash
   cp .env.example .env
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```
