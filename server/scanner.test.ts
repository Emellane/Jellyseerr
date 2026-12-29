import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AppSettings } from "../src/types";

/**
 * Isolated regression test for the Jellyfin library scan:
 * a library holding more than one page (300 items) of movies must be fully indexed,
 * not truncated to the first page (and the remainder pruned as "stale").
 * Uses a local mock Jellyfin server and a temporary SQLite database only.
 */

const MOVIE_COUNT = 305;

function startMockJellyfin() {
  return new Promise<{ server: http.Server; url: string; requests: string[] }>((resolve, reject) => {
    const requests: string[] = [];
    const movies = Array.from({ length: MOVIE_COUNT }, (_, i) => ({
      Id: `jf-movie-${String(i + 1).padStart(3, "0")}`,
      Name: `Movie ${i + 1}`,
      Type: "Movie",
      ProductionYear: 2020,
      ProviderIds: { Tmdb: String(10000 + i) },
    }));
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      requests.push(url.pathname + url.search);
      const send = (status: number, body: any) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url.pathname === "/Library/MediaFolders") {
        return send(200, { Items: [{ Id: "lib-movies-1", Name: "Films", CollectionType: "movies" }] });
      }
      if (url.pathname === "/Items") {
        const types = (url.searchParams.get("includeItemTypes") || "").toLowerCase();
        const pool = types.includes("movie") && !types.includes("series") ? movies : [];
        const startIndex = Number(url.searchParams.get("startIndex") || "0");
        const limit = Number(url.searchParams.get("limit") || "100");
        return send(200, { Items: pool.slice(startIndex, startIndex + limit), TotalRecordCount: pool.length });
      }
      return send(200, {});
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") resolve({ server, url: `http://127.0.0.1:${addr.port}`, requests });
      else reject(new Error("mock Jellyfin failed to bind"));
    });
  });
}

describe("Jellyfin library scan pagination (isolated)", () => {
  let tmpDir = "";
  let originalCwd = "";
  let mock: { server: http.Server; url: string; requests: string[] };

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jellyseerr-scan-"));
    originalCwd = process.cwd();
    process.chdir(tmpDir); // db.ts resolves its data dir from process.cwd() at import time
    mock = await startMockJellyfin();
  });

  after(async () => {
    mock?.server.close();
    process.chdir(originalCwd);
    if (tmpDir && fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("indexes every page of a library larger than 300 items", async () => {
    const { runLibraryScan } = await import("./scanner");
    const { getSQLiteDB, dbGetScanState, flushSQLiteDB } = await import("./db");
    const settings = {
      radarrUrl: "", radarrApiKey: "", radarrEnabled: false,
      sonarrUrl: "", sonarrApiKey: "", sonarrEnabled: false,
      jellyfinUrl: mock.url, jellyfinApiKey: "mock-key", jellyfinEnabled: true,
      qbittorrentEnabled: false,
      autoApproveMovies: false, autoApproveTV: false, tmdbApiKey: "",
    } as AppSettings;

    const scanPromise = runLibraryScan(settings);
    const db = await getSQLiteDB();
    // Wait until the indexing phase has finished (before the 6s completion hold)
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const state = dbGetScanState(db);
      if (String(state.currentStep || "").includes("Analyse terminée")) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    await scanPromise;
    flushSQLiteDB(db, true); // cancel the debounced save timer before the temp dir is removed

    const rows = db.exec("SELECT COUNT(*) FROM movies WHERE id LIKE 'jellyfin_%'");
    const count = Number(rows?.[0]?.values?.[0]?.[0] || 0);
    const itemCalls = mock.requests.filter((r) => r.startsWith("/Items") && r.includes("includeItemTypes=Movie"));
    assert.ok(
      itemCalls.length >= 2,
      `Expected paginated /Items calls, got ${itemCalls.length}: ${itemCalls.join(" | ")}`
    );
    assert.equal(count, MOVIE_COUNT, `All ${MOVIE_COUNT} Jellyfin movies must be indexed (got ${count})`);
  });
});
