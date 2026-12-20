# Jellyseerr

A custom **Jellyseerr** media request & management web application built with **React**, **TypeScript**, **Express**, and **SQLite**, integrating **Jellyfin**, **Radarr**, **Sonarr**, **TMDB**, and **Gemini AI**.

## Tech Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Lucide Icons, HLS.js, Motion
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
   Set `TMDB_API_KEY` (and optionally `GEMINI_API_KEY`, `RADARR_*`, `SONARR_*`, `JELLYFIN_*`).
4. Run the development server:
   ```bash
   npm run dev
   ```
