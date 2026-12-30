import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";

/**
 * Isolated integration test suite covering all 11 requested scenarios
 * for BOTH movies and TV series, against:
 *  - a temporary SQLite database + db.json in os.tmpdir()
 *  - mocked Jellyfin, Radarr, and Sonarr HTTP servers on ephemeral ports
 *
 * ZERO real services or user data files are ever touched.
 */

interface MockState {
  jellyfin: {
    failMode: "ok" | "500" | "slow";
    slowMs: number;
    items: Array<Record<string, any>>;
  };
  radarr: {
    failMode: "ok" | "500" | "slow";
    slowMs: number;
    movies: Array<Record<string, any>>;
    queue: Array<Record<string, any>>;
    addCalls: number;
    postCalls: Array<Record<string, any>>;
    deleteCalls: string[];
    deleteFail: boolean;
    lookupByTmdb: Record<string, any>;
    titleLookupResults: Array<Record<string, any>> | null;
  };
  sonarr: {
    failMode: "ok" | "500" | "slow";
    slowMs: number;
    series: Array<Record<string, any>>;
    queue: Array<Record<string, any>>;
    addCalls: number;
    postCalls: Array<Record<string, any>>;
    putCalls: Array<Record<string, any>>;
    commandCalls: Array<Record<string, any>>;
    deleteCalls: string[];
    deleteFail: boolean;
    lookupResults: Array<Record<string, any>> | null;
  };
  qbit: {
    torrents: Array<Record<string, any>>;
  };
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (addr && typeof addr === "object") {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error("Could not allocate port")));
      }
    });
    srv.on("error", reject);
  });
}

function startMockServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => void
): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
      handler(req, res, url);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        resolve({ server, url: `http://127.0.0.1:${addr.port}` });
      } else {
        reject(new Error("Mock server failed to bind"));
      }
    });
    server.on("error", reject);
  });
}

function readJsonBody(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function sendJson(res: http.ServerResponse, status: number, body: any) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function waitForHealth(baseUrl: string, timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/v1/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

describe("Media Requests, Statuses & Downloads (isolated E2E)", () => {
  const projectRoot = process.cwd();
  const distServerPath = path.join(projectRoot, "dist", "server.cjs");

  let tmpDir = "";
  let serverProc: ChildProcess | null = null;
  let baseUrl = "";
  let sessionCookie = "";
  let jellyfinMock: { server: http.Server; url: string };
  let radarrMock: { server: http.Server; url: string };
  let sonarrMock: { server: http.Server; url: string };
  let qbitMock: { server: http.Server; url: string };

  const mockState: MockState = {
    jellyfin: { failMode: "ok", slowMs: 0, items: [] },
    radarr: { failMode: "ok", slowMs: 0, movies: [], queue: [], addCalls: 0, postCalls: [], deleteCalls: [], deleteFail: false, lookupByTmdb: {}, titleLookupResults: null },
    sonarr: { failMode: "ok", slowMs: 0, series: [], queue: [], addCalls: 0, postCalls: [], putCalls: [], commandCalls: [], deleteCalls: [], deleteFail: false, lookupResults: null },
    qbit: { torrents: [] },
  };

  async function apiFetch(pathname: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers || {});
    if (sessionCookie) headers.set("Cookie", sessionCookie);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const res = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, ok: res.ok, json, res };
  }

  async function waitForRequestStatus(reqId: string, expectedStatus: string, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    let lastItem: any = null;
    while (Date.now() < deadline) {
      const listRes = await apiFetch("/api/requests");
      lastItem = (listRes.json?.requests || []).find((r: any) => r.id === reqId) || null;
      if (lastItem && lastItem.status === expectedStatus) return lastItem;
      await new Promise((r) => setTimeout(r, 100));
    }
    return lastItem;
  }

  async function clearServerCache() {
    await apiFetch("/api/cache/clear/all", { method: "POST" });
  }

  async function resetAllRequestsAndWatchlist() {
    const reqList = await apiFetch("/api/requests");
    if (reqList.ok && Array.isArray(reqList.json?.requests)) {
      for (const r of reqList.json.requests) {
        await apiFetch(`/api/requests/${encodeURIComponent(r.id)}`, { method: "DELETE" });
      }
    }
    await apiFetch("/api/watchlist", { method: "DELETE" });
    mockState.jellyfin.failMode = "ok";
    mockState.jellyfin.slowMs = 0;
    mockState.jellyfin.items = [];
    mockState.radarr.failMode = "ok";
    mockState.radarr.slowMs = 0;
    mockState.radarr.movies = [];
    mockState.radarr.queue = [];
    mockState.radarr.addCalls = 0;
    mockState.radarr.postCalls = [];
    mockState.radarr.deleteCalls = [];
    mockState.radarr.deleteFail = false;
    mockState.radarr.lookupByTmdb = {};
    mockState.radarr.titleLookupResults = null;
    mockState.sonarr.failMode = "ok";
    mockState.sonarr.slowMs = 0;
    mockState.sonarr.series = [];
    mockState.sonarr.queue = [];
    mockState.sonarr.addCalls = 0;
    mockState.sonarr.postCalls = [];
    mockState.sonarr.putCalls = [];
    mockState.sonarr.commandCalls = [];
    mockState.sonarr.deleteCalls = [];
    mockState.sonarr.lookupResults = null;
    mockState.qbit.torrents = [];
    await clearServerCache();
  }

  before(async () => {
    assert.ok(fs.existsSync(distServerPath), "dist/server.cjs must exist (run npm run build first)");

    // 1. Mock Jellyfin
    jellyfinMock = await startMockServer(async (req, res, url) => {
      if (url.pathname === "/Users/AuthenticateByName" && req.method === "POST") {
        const body = await readJsonBody(req);
        const username = String(body?.Username || "TestAdmin");
        const isAdmin = username !== "UserB";
        const id = username === "TestAdmin" ? "jf-admin-1" : username === "UserB" ? "jf-user-b" : `jf-${username.toLowerCase()}`;
        return sendJson(res, 200, {
          AccessToken: "mock-jf-token",
          User: {
            Id: id,
            Name: username,
            Policy: { IsAdministrator: isAdmin },
          },
        });
      }
      if (mockState.jellyfin.failMode === "500") {
        return sendJson(res, 500, { error: "Mock Jellyfin outage" });
      }
      if (mockState.jellyfin.failMode === "slow") {
        await new Promise((r) => setTimeout(r, mockState.jellyfin.slowMs));
      }
      if (url.pathname === "/System/Info" || url.pathname === "/System/Info/Public") {
        return sendJson(res, 200, { ServerName: "MockJellyfin", Version: "10.10.0" });
      }
      if (url.pathname === "/Library/VirtualFolders") {
        return sendJson(res, 200, []);
      }
      if (url.pathname === "/Users") {
        const token = String(req.headers["x-emby-token"] || "");
        if (token === "mock-jf-key-2") {
          return sendJson(res, 200, [{ Id: "jf-admin-2", Name: "NewAdmin", Policy: { IsAdministrator: true } }]);
        }
        return sendJson(res, 200, [{ Id: "jf-admin-1", Name: "TestAdmin", Policy: { IsAdministrator: true } }]);
      }
      const userItemMatch = url.pathname.match(/^\/Users\/([^/]+)\/Items\/([^/]+)$/);
      if (userItemMatch) {
        const token = String(req.headers["x-emby-token"] || "");
        const expectedUser = token === "mock-jf-key-2" ? "jf-admin-2" : "jf-admin-1";
        if (userItemMatch[1] !== expectedUser) {
          return sendJson(res, 404, { error: "User not found" });
        }
        const itemId = decodeURIComponent(userItemMatch[2]);
        return sendJson(res, 200, {
          Id: itemId,
          Name: "Playback Cache Movie",
          Type: "Movie",
          MediaSources: [{ Id: `src-${itemId}`, Container: "mkv", MediaStreams: [] }],
          UserData: {},
        });
      }
      if (url.pathname.endsWith("/Items") || url.pathname === "/Items") {
        return sendJson(res, 200, { Items: mockState.jellyfin.items, TotalRecordCount: mockState.jellyfin.items.length });
      }
      if (url.pathname.startsWith("/Videos/") && url.pathname.endsWith(".m3u8")) {
        res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
        const qKey = url.searchParams.get("api_key") || "missing";
        res.end(`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nmain.m3u8?api_key=${qKey}&PlaySessionId=abc\n`);
        return;
      }
      return sendJson(res, 200, {});
    });

    // 2. Mock Radarr
    radarrMock = await startMockServer(async (req, res, url) => {
      const normalizedPath = url.pathname.replace(/^\/radarr(?=\/)/, "");
      if (mockState.radarr.failMode === "500") {
        return sendJson(res, 500, { error: "Mock Radarr outage" });
      }
      if (mockState.radarr.failMode === "slow") {
        await new Promise((r) => setTimeout(r, mockState.radarr.slowMs));
      }
      if (normalizedPath === "/api/v3/movie" && req.method === "GET") {
        return sendJson(res, 200, mockState.radarr.movies);
      }
      if (url.pathname === "/api/v3/movie" && req.method === "POST") {
        mockState.radarr.addCalls++;
        const body = await readJsonBody(req);
        mockState.radarr.postCalls.push(body);
        const added = { id: Math.floor(Math.random() * 10000) + 1, ...body, hasFile: false };
        mockState.radarr.movies.push(added);
        return sendJson(res, 201, added);
      }
      if (url.pathname.startsWith("/api/v3/movie/") && req.method === "DELETE") {
        mockState.radarr.deleteCalls.push(url.pathname);
        if (mockState.radarr.deleteFail) return sendJson(res, 500, { error: "Mock Radarr delete failure" });
        const id = Number(url.pathname.split("/").pop());
        mockState.radarr.movies = mockState.radarr.movies.filter((m) => m.id !== id);
        return sendJson(res, 200, {});
      }
      if (url.pathname === "/api/v3/movie/lookup/tmdb") {
        const tmdbId = Number(url.searchParams.get("tmdbId") || 0);
        if (Object.prototype.hasOwnProperty.call(mockState.radarr.lookupByTmdb, String(tmdbId))) {
          return sendJson(res, 200, mockState.radarr.lookupByTmdb[String(tmdbId)]);
        }
        return sendJson(res, 200, { tmdbId, title: `Movie ${tmdbId}`, year: 2024 });
      }
      if (url.pathname === "/api/v3/movie/lookup") {
        if (mockState.radarr.titleLookupResults !== null) {
          return sendJson(res, 200, mockState.radarr.titleLookupResults);
        }
        const term = url.searchParams.get("term") || "";
        const m = term.match(/tmdb:(\d+)/);
        const tmdbId = m ? Number(m[1]) : 0;
        return sendJson(res, 200, [{ tmdbId, title: `Movie ${tmdbId}`, year: 2024 }]);
      }
      if (url.pathname === "/api/v3/queue" || url.pathname === "/radarr/api/v3/queue") {
        return sendJson(res, 200, {
          page: 1,
          pageSize: 100,
          totalRecords: mockState.radarr.queue.length,
          records: mockState.radarr.queue,
        });
      }
      if (url.pathname === "/api/v3/rootfolder") {
        return sendJson(res, 200, [{ id: 1, path: "C:\\MockMovies", freeSpace: 500_000_000_000 }]);
      }
      if (url.pathname === "/api/v3/qualityprofile") {
        return sendJson(res, 200, [{ id: 1, name: "HD-1080p" }]);
      }
      if (url.pathname === "/api/v3/system/status") {
        return sendJson(res, 200, { version: "5.0.0" });
      }
      return sendJson(res, 200, []);
    });

    // 3. Mock Sonarr
    sonarrMock = await startMockServer(async (req, res, url) => {
      if (mockState.sonarr.failMode === "500") {
        return sendJson(res, 500, { error: "Mock Sonarr outage" });
      }
      if (mockState.sonarr.failMode === "slow") {
        await new Promise((r) => setTimeout(r, mockState.sonarr.slowMs));
      }
      if (url.pathname === "/api/v3/series" && req.method === "GET") {
        return sendJson(res, 200, mockState.sonarr.series);
      }
      if (url.pathname === "/api/v3/series" && req.method === "POST") {
        mockState.sonarr.addCalls++;
        const body = await readJsonBody(req);
        mockState.sonarr.postCalls.push(body);
        const added = {
          id: Math.floor(Math.random() * 10000) + 1,
          ...body,
          statistics: { episodeFileCount: 0, totalEpisodeCount: 10, percentOfEpisodes: 0 },
        };
        mockState.sonarr.series.push(added);
        return sendJson(res, 201, added);
      }
      if (url.pathname.startsWith("/api/v3/series/") && req.method === "PUT") {
        const body = await readJsonBody(req);
        mockState.sonarr.putCalls.push(body);
        const idx = mockState.sonarr.series.findIndex((s) => s.id === body.id);
        if (idx >= 0) mockState.sonarr.series[idx] = body;
        return sendJson(res, 200, body);
      }
      if (url.pathname.startsWith("/api/v3/series/") && req.method === "DELETE") {
        mockState.sonarr.deleteCalls.push(url.pathname);
        if (mockState.sonarr.deleteFail) return sendJson(res, 500, { error: "Mock Sonarr delete failure" });
        const id = Number(url.pathname.split("/").pop());
        mockState.sonarr.series = mockState.sonarr.series.filter((s) => s.id !== id);
        return sendJson(res, 200, {});
      }
      if (url.pathname === "/api/v3/command" && req.method === "POST") {
        const body = await readJsonBody(req);
        mockState.sonarr.commandCalls.push(body);
        return sendJson(res, 201, { id: 1, ...body });
      }
      if (url.pathname === "/api/v3/series/lookup") {
        if (mockState.sonarr.lookupResults !== null) {
          return sendJson(res, 200, mockState.sonarr.lookupResults);
        }
        const term = url.searchParams.get("term") || "";
        return sendJson(res, 200, [{ tvdbId: 777001, tmdbId: 777001, title: term || "Mock Series", year: 2024 }]);
      }
      if (url.pathname === "/api/v3/queue" || url.pathname === "/sonarr/api/v3/queue") {
        return sendJson(res, 200, {
          page: 1,
          pageSize: 100,
          totalRecords: mockState.sonarr.queue.length,
          records: mockState.sonarr.queue,
        });
      }
      if (url.pathname === "/api/v3/rootfolder") {
        return sendJson(res, 200, [{ id: 1, path: "C:\\MockSeries", freeSpace: 800_000_000_000 }]);
      }
      if (url.pathname === "/api/v3/qualityprofile") {
        return sendJson(res, 200, [{ id: 1, name: "HD-1080p" }]);
      }
      if (url.pathname === "/api/v3/system/status") {
        return sendJson(res, 200, { version: "4.0.0" });
      }
      return sendJson(res, 200, []);
    });

    // 3b. Mock qBittorrent Web API v2
    qbitMock = await startMockServer((req, res, url) => {
      if (url.pathname === "/api/v2/auth/login") {
        res.writeHead(200, { "Set-Cookie": "SID=mock-qbit-sid; Path=/", "Content-Type": "text/plain" });
        res.end("Ok.");
        return;
      }
      if (url.pathname === "/api/v2/torrents/info") {
        return sendJson(res, 200, mockState.qbit.torrents);
      }
      if (url.pathname === "/api/v2/transfer/info") {
        return sendJson(res, 200, { dl_info_speed: 2_000_000, up_info_speed: 100_000, connection_status: "connected" });
      }
      return sendJson(res, 200, {});
    });

    // 4. Temporary isolated workspace with pre-seeded db.json (pointing only to mock servers)
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jellyseerr-e2e-"));
    const tmpDataDir = path.join(tmpDir, "data");
    fs.mkdirSync(tmpDataDir, { recursive: true });
    fs.writeFileSync(
      path.join(tmpDataDir, "db.json"),
      JSON.stringify({
        settings: {
          jellyfinUrl: jellyfinMock.url,
          jellyfinApiKey: "mock-jf-key",
          jellyfinEnabled: true,
          radarrUrl: radarrMock.url,
          radarrApiKey: "mock-radarr-key",
          radarrEnabled: true,
          sonarrUrl: sonarrMock.url,
          sonarrApiKey: "mock-sonarr-key",
          sonarrEnabled: true,
          qbittorrentEnabled: false,
          tmdbApiKey: "",
          autoApproveMovies: false,
          autoApproveTV: false,
        },
        requests: [],
        logs: [],
        users: [],
      }),
      "utf-8"
    );

    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;

    serverProc = spawn(process.execPath, [distServerPath], {
      cwd: tmpDir,
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: String(port),
        SESSION_SECRET: "isolated-test-session-secret-0123456789",
        // The isolated E2E suite issues hundreds of requests from 127.0.0.1 in under a minute.
        API_RATE_LIMIT: "5000",
        AUTH_RATE_LIMIT: "200",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    await waitForHealth(baseUrl, 20000);

    // Log in as mock admin to obtain HttpOnly signed session cookie
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jellyfinUrl: jellyfinMock.url,
        username: "TestAdmin",
        password: "any",
      }),
    });
    assert.equal(loginRes.status, 200, "Mock admin login should succeed");
    const rawSetCookie = loginRes.headers.get("set-cookie") || "";
    sessionCookie = rawSetCookie.split(";")[0];
    assert.ok(sessionCookie.includes("js_session="), "Session cookie should be issued");
  });

  after(async () => {
    if (serverProc) {
      serverProc.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        serverProc?.once("exit", () => resolve());
        setTimeout(() => resolve(), 3000);
      });
    }
    jellyfinMock?.server.close();
    radarrMock?.server.close();
    sonarrMock?.server.close();
    qbitMock?.server.close();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  beforeEach(async () => {
    await resetAllRequestsAndWatchlist();
  });

  // Scenario 1: Media never requested -> status "none"
  it("1. never-requested movie & TV show return status 'none'", async () => {
    const movie = { id: "movie_900001", tmdbId: "900001", title: "Never Requested Movie", type: "movie", status: "none" };
    const series = { id: "tv_900002", tmdbId: "900002", title: "Never Requested Series", type: "tv", status: "none" };

    const res = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({ items: [movie, series] }),
    });
    assert.equal(res.status, 200);
    const outMovie = res.json.items.find((i: any) => i.id === movie.id);
    const outSeries = res.json.items.find((i: any) => i.id === series.id);
    assert.equal(outMovie.status, "none");
    assert.equal(outSeries.status, "none");
  });

  // Scenario 2: New request saved + no duplicate when re-requested
  it("2. new request persists 'pending' and blocks duplicate for movie & TV show", async () => {
    const mCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 910001, title: "Req Movie", type: "movie" }),
    });
    assert.equal(mCreate.status, 201);
    assert.equal(mCreate.json.request.status, "pending");

    const mDup = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 910001, title: "Req Movie", type: "movie" }),
    });
    assert.equal(mDup.status, 409);

    const sCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 910002,
        title: "Req Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "pending", episodeCount: 8 }],
      }),
    });
    assert.equal(sCreate.status, 201);
    assert.equal(sCreate.json.request.status, "pending");

    const sDup = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 910002, title: "Req Series", type: "tv" }),
    });
    assert.equal(sDup.status, 409);
  });

  // Scenario 3: Declined or canceled/deleted request
  it("3. declined request reports 'declined' and deleted request reverts to 'none' (movie & TV)", async () => {
    const mReq = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 920001, title: "Decline Movie", type: "movie" }),
    });
    const mId = mReq.json.request.id;

    const mDecline = await apiFetch(`/api/requests/${mId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "declined" }),
    });
    assert.equal(mDecline.status, 200);
    assert.equal(mDecline.json.request.status, "declined");

    const locDeclined = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [{ id: "movie_920001", tmdbId: "920001", title: "Decline Movie", type: "movie", status: "pending" }],
      }),
    });
    assert.equal(locDeclined.json.items[0].status, "declined");

    const mDel = await apiFetch(`/api/requests/${mId}`, { method: "DELETE" });
    assert.equal(mDel.status, 200);

    const locDeleted = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [{ id: "movie_920001", tmdbId: "920001", title: "Decline Movie", type: "movie", status: "declined" }],
      }),
    });
    assert.equal(locDeleted.json.items[0].status, "none");

    // TV show decline & delete
    const sReq = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 920002,
        title: "Decline Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "pending", episodeCount: 6 }],
      }),
    });
    const sId = sReq.json.request.id;
    const sDecline = await apiFetch(`/api/requests/${sId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "declined" }),
    });
    assert.equal(sDecline.json.request.status, "declined");
    await apiFetch(`/api/requests/${sId}`, { method: "DELETE" });
    const locSeriesDeleted = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [{ id: "tv_920002", tmdbId: "920002", title: "Decline Series", type: "tv", status: "declined" }],
      }),
    });
    assert.equal(locSeriesDeleted.json.items[0].status, "none");
  });

  // Scenario 4: Download queued -> downloading (progress) -> error -> completed (available)
  it("4. download lifecycle (queued, downloading w/ progress, error, completed) for movie & TV", async () => {
    const movieItem = { id: "movie_930001", tmdbId: "930001", title: "DL Movie", type: "movie", status: "none" };
    const tvItem = { id: "tv_930002", tmdbId: "930002", title: "DL Series", type: "tv", status: "none" };

    // 4a. Queued / downloading with 40% progress
    mockState.radarr.queue = [
      {
        id: 1,
        movieId: 101,
        title: "DL.Movie.2024.1080p",
        status: "queued",
        trackedDownloadStatus: "ok",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 600,
        movie: { id: 101, tmdbId: 930001, title: "DL Movie" },
      },
    ];
    mockState.sonarr.queue = [
      {
        id: 2,
        seriesId: 201,
        title: "DL.Series.S01E01.1080p",
        status: "downloading",
        trackedDownloadStatus: "ok",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 250,
        series: { id: 201, tmdbId: 930002, tvdbId: 930002, title: "DL Series" },
      },
    ];
    await clearServerCache();

    const dl1 = await apiFetch("/api/downloads");
    assert.equal(dl1.status, 200);
    assert.equal(dl1.json.downloads.length, 2);

    const loc1 = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({ items: [movieItem, tvItem] }),
    });
    const m1 = loc1.json.items.find((i: any) => i.id === movieItem.id);
    const s1 = loc1.json.items.find((i: any) => i.id === tvItem.id);
    assert.equal(m1.status, "downloading");
    assert.equal(m1.progress, 40);
    assert.equal(s1.status, "downloading");
    assert.equal(s1.progress, 75);

    // 4b. Failed / errored queue items
    mockState.radarr.queue[0] = {
      ...mockState.radarr.queue[0],
      status: "warning",
      trackedDownloadStatus: "warning",
      errorMessage: "Download stalled with no connections",
    };
    mockState.sonarr.queue[0] = {
      ...mockState.sonarr.queue[0],
      status: "warning",
      trackedDownloadStatus: "error",
      errorMessage: "Import failed",
    };
    await clearServerCache();

    const locErr = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({ items: [movieItem, tvItem] }),
    });
    assert.equal(locErr.json.items.find((i: any) => i.id === movieItem.id).status, "error");
    assert.equal(locErr.json.items.find((i: any) => i.id === tvItem.id).status, "error");

    // 4c. Completed (removed from queue, file present in Radarr/Sonarr)
    mockState.radarr.queue = [];
    mockState.sonarr.queue = [];
    mockState.radarr.movies = [{ id: 101, tmdbId: 930001, title: "DL Movie", hasFile: true }];
    mockState.sonarr.series = [
      {
        id: 201,
        tmdbId: 930002,
        tvdbId: 930002,
        title: "DL Series",
        statistics: { episodeFileCount: 10, totalEpisodeCount: 10, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();

    const locDone = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({ items: [movieItem, tvItem] }),
    });
    assert.equal(locDone.json.items.find((i: any) => i.id === movieItem.id).status, "available");
    assert.equal(locDone.json.items.find((i: any) => i.id === tvItem.id).status, "available");
  });

  // Scenario 5: Media present in Radarr/Sonarr/Jellyfin -> available
  it("5. media present in Jellyfin/Radarr/Sonarr reports 'available' (movie & TV)", async () => {
    mockState.radarr.movies = [{ id: 301, tmdbId: 940001, title: "Avail Movie", hasFile: true }];
    mockState.sonarr.series = [
      {
        id: 302,
        tmdbId: 940002,
        tvdbId: 940002,
        title: "Avail Series",
        statistics: { episodeFileCount: 8, totalEpisodeCount: 8, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();

    const res = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [
          { id: "movie_940001", tmdbId: "940001", title: "Avail Movie", type: "movie", status: "none" },
          { id: "tv_940002", tmdbId: "940002", title: "Avail Series", type: "tv", status: "none" },
        ],
      }),
    });
    assert.equal(res.json.items.find((i: any) => i.id === "movie_940001").status, "available");
    assert.equal(res.json.items.find((i: any) => i.id === "tv_940002").status, "available");
  });

  // Scenario 6: Media deleted -> old 'available' badge disappears
  it("6. deleted media loses its old 'available' badge (movie & TV)", async () => {
    mockState.radarr.movies = [{ id: 401, tmdbId: 950001, title: "Gone Movie", hasFile: true }];
    mockState.sonarr.series = [
      {
        id: 402,
        tmdbId: 950002,
        tvdbId: 950002,
        title: "Gone Series",
        statistics: { episodeFileCount: 5, totalEpisodeCount: 5, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();

    const beforeDel = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [
          { id: "movie_950001", tmdbId: "950001", title: "Gone Movie", type: "movie", status: "available" },
          { id: "tv_950002", tmdbId: "950002", title: "Gone Series", type: "tv", status: "available" },
        ],
      }),
    });
    assert.equal(beforeDel.json.items[0].status, "available");
    assert.equal(beforeDel.json.items[1].status, "available");

    // Delete from Radarr/Sonarr & Jellyfin
    mockState.radarr.movies = [];
    mockState.sonarr.series = [];
    await clearServerCache();

    const afterDel = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [
          { id: "movie_950001", tmdbId: "950001", title: "Gone Movie", type: "movie", status: "available" },
          { id: "tv_950002", tmdbId: "950002", title: "Gone Series", type: "tv", status: "available" },
        ],
      }),
    });
    assert.equal(afterDel.json.items.find((i: any) => i.id === "movie_950001").status, "none");
    assert.equal(afterDel.json.items.find((i: any) => i.id === "tv_950002").status, "none");
  });

  // Scenario 7: Partial TV series -> 'partially_available'
  it("7. partial TV series reports 'partially_available' with accurate progress", async () => {
    mockState.sonarr.series = [
      {
        id: 501,
        tmdbId: 960001,
        tvdbId: 960001,
        title: "Partial Series",
        statistics: { episodeFileCount: 3, totalEpisodeCount: 10, percentOfEpisodes: 30 },
      },
    ];
    await clearServerCache();

    const res = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [{ id: "tv_960001", tmdbId: "960001", title: "Partial Series", type: "tv", status: "none" }],
      }),
    });
    assert.equal(res.json.items[0].status, "partially_available");
    assert.equal(res.json.items[0].progress, 30);
  });

  // Scenario 8: Watchlist item added while unavailable -> badge updates when available
  it("8. watchlist item added before availability updates to 'available' live (movie & TV)", async () => {
    await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({
        item: {
          id: "movie_970001",
          tmdbId: "970001",
          title: "Watchlist Movie",
          type: "movie",
          posterUrl: "",
          backdropUrl: "",
          status: "none",
        },
      }),
    });
    await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({
        item: {
          id: "tv_970002",
          tmdbId: "970002",
          title: "Watchlist Series",
          type: "tv",
          posterUrl: "",
          backdropUrl: "",
          status: "none",
        },
      }),
    });

    const wBefore = await apiFetch("/api/watchlist");
    assert.equal(wBefore.json.items.find((i: any) => i.id === "movie_970001").status, "none");
    assert.equal(wBefore.json.items.find((i: any) => i.id === "tv_970002").status, "none");

    // Now make both available
    mockState.radarr.movies = [{ id: 601, tmdbId: 970001, title: "Watchlist Movie", hasFile: true }];
    mockState.sonarr.series = [
      {
        id: 602,
        tmdbId: 970002,
        tvdbId: 970002,
        title: "Watchlist Series",
        statistics: { episodeFileCount: 6, totalEpisodeCount: 6, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();

    const wAfter = await apiFetch("/api/watchlist");
    assert.equal(wAfter.json.items.find((i: any) => i.id === "movie_970001").status, "available");
    assert.equal(wAfter.json.items.find((i: any) => i.id === "tv_970002").status, "available");
  });

  // Scenario 9: Consistent status across Watchlist (home/profile), Localize, Requests & Downloads (movie & TV)
  it("9. same status across watchlist, localize, requests, and downloads endpoints (movie & TV)", async () => {
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 980001, title: "Consistent Movie", type: "movie" }),
    });
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 980002,
        title: "Consistent Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "pending", episodeCount: 10 }],
      }),
    });
    await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({
        item: {
          id: "movie_980001",
          tmdbId: "980001",
          title: "Consistent Movie",
          type: "movie",
          posterUrl: "",
          backdropUrl: "",
          status: "none",
        },
      }),
    });
    await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({
        item: {
          id: "tv_980002",
          tmdbId: "980002",
          title: "Consistent Series",
          type: "tv",
          posterUrl: "",
          backdropUrl: "",
          status: "none",
        },
      }),
    });

    mockState.radarr.queue = [
      {
        id: 99,
        movieId: 99,
        title: "Consistent.Movie.1080p",
        status: "downloading",
        trackedDownloadStatus: "ok",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 500,
        movie: { id: 99, tmdbId: 980001, title: "Consistent Movie" },
      },
    ];
    mockState.sonarr.queue = [
      {
        id: 100,
        seriesId: 100,
        title: "Consistent.Series.S01E01.1080p",
        status: "downloading",
        trackedDownloadStatus: "ok",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 200,
        series: { id: 100, tmdbId: 980002, tvdbId: 980002, title: "Consistent Series" },
      },
    ];
    await clearServerCache();

    const [locRes, wlRes, reqRes, dlRes] = await Promise.all([
      apiFetch("/api/media/localize", {
        method: "POST",
        body: JSON.stringify({
          items: [
            { id: "movie_980001", tmdbId: "980001", title: "Consistent Movie", type: "movie", status: "none" },
            { id: "tv_980002", tmdbId: "980002", title: "Consistent Series", type: "tv", status: "none" },
          ],
        }),
      }),
      apiFetch("/api/watchlist"),
      apiFetch("/api/requests"),
      apiFetch("/api/downloads"),
    ]);

    const locMovieStatus = locRes.json.items.find((i: any) => i.id === "movie_980001").status;
    const locTvStatus = locRes.json.items.find((i: any) => i.id === "tv_980002").status;
    const wlMovieStatus = wlRes.json.items.find((i: any) => i.id === "movie_980001").status;
    const wlTvStatus = wlRes.json.items.find((i: any) => i.id === "tv_980002").status;
    const reqMovie = reqRes.json.requests.find((r: any) => String(r.tmdbId) === "980001" && r.type === "movie");
    const reqTv = reqRes.json.requests.find((r: any) => String(r.tmdbId) === "980002" && r.type === "tv");
    const dlMovieFound = dlRes.json.downloads.some((d: any) => String(d.title).includes("Consistent Movie") || String(d.title).includes("Consistent.Movie"));
    const dlTvFound = dlRes.json.downloads.some((d: any) => String(d.title).includes("Consistent Series") || String(d.title).includes("Consistent.Series"));

    assert.equal(locMovieStatus, "downloading");
    assert.equal(wlMovieStatus, "downloading");
    assert.equal(dlMovieFound, true);
    assert.equal(reqMovie.status, "downloading", `Expected movie /api/requests status 'downloading', got '${reqMovie.status}'`);
    assert.equal(reqMovie.needsApproval, true, "Pending movie with active download should remain marked needsApproval");

    assert.equal(locTvStatus, "downloading");
    assert.equal(wlTvStatus, "downloading");
    assert.equal(dlTvFound, true);
    assert.equal(reqTv.status, "downloading", `Expected TV /api/requests status 'downloading', got '${reqTv.status}'`);
    assert.equal(reqTv.needsApproval, true, "Pending TV request with active download should remain marked needsApproval");
  });

  // Scenario 10: Upstream services failing (500) -> no crash, no fake 'available' status
  it("10. Radarr/Sonarr/Jellyfin 500 outage returns list without crash or fake status", async () => {
    await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({
        item: {
          id: "movie_990001",
          tmdbId: "990001",
          title: "Outage Movie",
          type: "movie",
          posterUrl: "",
          backdropUrl: "",
          status: "none",
        },
      }),
    });

    mockState.jellyfin.failMode = "500";
    mockState.radarr.failMode = "500";
    mockState.sonarr.failMode = "500";
    await clearServerCache();

    const wlRes = await apiFetch("/api/watchlist");
    assert.equal(wlRes.status, 200);
    assert.equal(wlRes.json.items.find((i: any) => i.id === "movie_990001").status, "none");

    const dlRes = await apiFetch("/api/downloads");
    assert.equal(dlRes.status, 200);
    assert.ok(Array.isArray(dlRes.json.downloads));
  });

  // Scenario 11: Movie & TV show sharing the exact same TMDB ID -> no cross-contamination
  it("11. movie and TV show with identical TMDB ID keep independent statuses", async () => {
    const sharedTmdb = "555555";
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: Number(sharedTmdb), title: "Shared ID Movie", type: "movie" }),
    });
    mockState.sonarr.series = [
      {
        id: 701,
        tmdbId: Number(sharedTmdb),
        tvdbId: 701701,
        title: "Shared ID Series",
        statistics: { episodeFileCount: 10, totalEpisodeCount: 10, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();

    const res = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [
          { id: `movie_${sharedTmdb}`, tmdbId: sharedTmdb, title: "Shared ID Movie", type: "movie", status: "none" },
          { id: `tv_${sharedTmdb}`, tmdbId: sharedTmdb, title: "Shared ID Series", type: "tv", status: "none" },
        ],
      }),
    });
    const outMovie = res.json.items.find((i: any) => i.type === "movie");
    const outSeries = res.json.items.find((i: any) => i.type === "tv");
    assert.equal(outMovie.status, "pending");
    assert.equal(outSeries.status, "available");
  });

  // Scenario 12: Slow upstream services (Jellyfin/Radarr/Sonarr) -> returns within max delay, keeps saved status
  it("12. slow Jellyfin/Radarr/Sonarr respond within max delay and keep stored request statuses (movie & TV)", async () => {
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 995001, title: "Slow Movie", type: "movie" }),
    });
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 995002,
        title: "Slow Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "pending", episodeCount: 8 }],
      }),
    });
    await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({
        item: {
          id: "movie_995001",
          tmdbId: "995001",
          title: "Slow Movie",
          type: "movie",
          posterUrl: "",
          backdropUrl: "",
          status: "none",
        },
      }),
    });
    await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({
        item: {
          id: "tv_995002",
          tmdbId: "995002",
          title: "Slow Series",
          type: "tv",
          posterUrl: "",
          backdropUrl: "",
          status: "none",
        },
      }),
    });

    // Simulate very slow upstreams (15s > client timeout)
    mockState.jellyfin.failMode = "slow";
    mockState.jellyfin.slowMs = 15000;
    mockState.radarr.failMode = "slow";
    mockState.radarr.slowMs = 15000;
    mockState.sonarr.failMode = "slow";
    mockState.sonarr.slowMs = 15000;
    await clearServerCache();

    const reqStart = Date.now();
    const reqRes = await apiFetch("/api/requests");
    const reqElapsedMs = Date.now() - reqStart;

    const wlStart = Date.now();
    const wlRes = await apiFetch("/api/watchlist");
    const wlElapsedMs = Date.now() - wlStart;

    console.log(`[Scenario 12 timings] GET /api/requests=${reqElapsedMs}ms, GET /api/watchlist=${wlElapsedMs}ms`);

    assert.equal(reqRes.status, 200);
    assert.equal(wlRes.status, 200);
    assert.ok(reqElapsedMs < 12000, `Expected GET /api/requests to time out under 12000ms, took ${reqElapsedMs}ms`);
    assert.ok(wlElapsedMs < 12000, `Expected GET /api/watchlist to time out under 12000ms, took ${wlElapsedMs}ms`);

    const reqMovie = reqRes.json.requests.find((r: any) => String(r.tmdbId) === "995001" && r.type === "movie");
    const reqTv = reqRes.json.requests.find((r: any) => String(r.tmdbId) === "995002" && r.type === "tv");
    assert.equal(reqMovie.status, "pending");
    assert.equal(reqTv.status, "pending");

    const wlMovie = wlRes.json.items.find((i: any) => i.id === "movie_995001");
    const wlTv = wlRes.json.items.find((i: any) => i.id === "tv_995002");
    assert.equal(wlMovie.status, "pending");
    assert.equal(wlTv.status, "pending");

    // Verify incomplete timeout result was NOT cached: once upstreams recover, live status updates immediately
    mockState.jellyfin.failMode = "ok";
    mockState.radarr.failMode = "ok";
    mockState.sonarr.failMode = "ok";
    mockState.radarr.movies = [{ id: 951, tmdbId: 995001, title: "Slow Movie", hasFile: true }];
    mockState.sonarr.series = [
      {
        id: 952,
        tmdbId: 995002,
        tvdbId: 952952,
        title: "Slow Series",
        statistics: { episodeFileCount: 8, totalEpisodeCount: 8, percentOfEpisodes: 100 },
      },
    ];

    const wlRecovered = await apiFetch("/api/watchlist");
    assert.equal(wlRecovered.json.items.find((i: any) => i.id === "movie_995001").status, "available");
    assert.equal(wlRecovered.json.items.find((i: any) => i.id === "tv_995002").status, "available");
  });

  // Scenario 13: Declined request must NEVER be overwritten by live available/downloading status
  it("13. declined request is never overwritten even when present in Radarr/Sonarr queue or library", async () => {
    const mCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 996001, title: "Declined Forever Movie", type: "movie" }),
    });
    const mId = mCreate.json.request.id;
    await apiFetch(`/api/requests/${mId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "declined" }),
    });

    mockState.radarr.movies = [{ id: 888, tmdbId: 996001, title: "Declined Forever Movie", hasFile: true }];
    await clearServerCache();

    const reqRes = await apiFetch("/api/requests");
    const reqMovie = reqRes.json.requests.find((r: any) => r.id === mId);
    assert.equal(reqMovie.status, "declined");
  });

  // Scenario 14: Approving a movie or TV series already present in Radarr/Sonarr causes zero duplicate adds
  it("14. approving a movie & TV series already in Radarr/Sonarr succeeds with zero duplicate adds", async () => {
    mockState.radarr.movies = [{ id: 1401, tmdbId: 997001, title: "Already In Radarr", hasFile: true }];
    mockState.sonarr.series = [
      {
        id: 1402,
        tmdbId: 997002,
        tvdbId: 14021402,
        title: "Already In Sonarr",
        statistics: { episodeFileCount: 5, totalEpisodeCount: 5, percentOfEpisodes: 100 },
      },
    ];

    const mCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 997001, title: "Already In Radarr", type: "movie" }),
    });
    const sCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 997002,
        title: "Already In Sonarr",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "pending", episodeCount: 5 }],
      }),
    });

    const mApprove = await apiFetch(`/api/requests/${mCreate.json.request.id}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });
    const sApprove = await apiFetch(`/api/requests/${sCreate.json.request.id}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });

    assert.equal(mApprove.status, 200);
    assert.equal(mApprove.json.request.status, "approved");
    assert.equal(sApprove.status, 200);
    assert.equal(sApprove.json.request.status, "approved");

    // Allow async forwardRequestToAgent to settle
    await new Promise((r) => setTimeout(r, 400));

    assert.equal(mockState.radarr.addCalls, 0, "Radarr POST /api/v3/movie must NOT be called for existing movie");
    assert.equal(mockState.sonarr.addCalls, 0, "Sonarr POST /api/v3/series must NOT be called for existing series");
  });

  // Scenario 15: Request that becomes 'available' must NOT show Approve (needsApproval: false)
  it("15. pending request that becomes 'available' sets needsApproval to false (movie & TV)", async () => {
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 998001, title: "Now Available Movie", type: "movie" }),
    });
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 998002,
        title: "Now Available Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "pending", episodeCount: 6 }],
      }),
    });

    mockState.radarr.movies = [{ id: 1501, tmdbId: 998001, title: "Now Available Movie", hasFile: true }];
    mockState.sonarr.series = [
      {
        id: 1502,
        tmdbId: 998002,
        tvdbId: 15021502,
        title: "Now Available Series",
        statistics: { episodeFileCount: 6, totalEpisodeCount: 6, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();

    const reqRes = await apiFetch("/api/requests");
    const reqMovie = reqRes.json.requests.find((r: any) => String(r.tmdbId) === "998001" && r.type === "movie");
    const reqTv = reqRes.json.requests.find((r: any) => String(r.tmdbId) === "998002" && r.type === "tv");
    assert.equal(reqMovie.status, "available");
    assert.equal(Boolean(reqMovie.needsApproval), false);
    assert.equal(reqTv.status, "available");
    assert.equal(Boolean(reqTv.needsApproval), false);
  });

  // Scenario 16: Partial TV series with pending request for more seasons remains approvable
  it("16. partial TV series with pending request reports 'partially_available' with needsApproval true", async () => {
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 998101,
        title: "Partial Pending Series",
        type: "tv",
        seasons: [
          { seasonNumber: 1, status: "available", episodeCount: 5 },
          { seasonNumber: 2, status: "pending", episodeCount: 5 },
        ],
      }),
    });

    mockState.sonarr.series = [
      {
        id: 1601,
        tmdbId: 998101,
        tvdbId: 16011601,
        title: "Partial Pending Series",
        statistics: { episodeFileCount: 5, totalEpisodeCount: 10, percentOfEpisodes: 50 },
      },
    ];
    await clearServerCache();

    const reqRes = await apiFetch("/api/requests");
    const reqTv = reqRes.json.requests.find((r: any) => String(r.tmdbId) === "998101" && r.type === "tv");
    assert.equal(reqTv.status, "partially_available");
    assert.equal(reqTv.needsApproval, true);
  });

  // Scenario 17: TV series with 0 episodes in Sonarr is NEVER marked 'available'
  it("17. TV series with 0 episodes is never considered complete ('available')", async () => {
    mockState.sonarr.series = [
      {
        id: 1701,
        tmdbId: 998201,
        tvdbId: 17011701,
        title: "Zero Episodes Series",
        statistics: { episodeFileCount: 0, totalEpisodeCount: 0, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();

    const locRes = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [{ id: "tv_998201", tmdbId: "998201", title: "Zero Episodes Series", type: "tv", status: "none" }],
      }),
    });
    assert.notEqual(locRes.json.items[0].status, "available");
    assert.equal(locRes.json.items[0].status, "requested");
  });

  // Scenario 18: Duplicate request guard blocks same TMDB ID + type even with different mediaId prefix
  it("18. blocks duplicate request when same TMDB ID and type are sent with different mediaId", async () => {
    const first = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ mediaId: "movie_999001", tmdbId: 999001, title: "Dup Prefix Movie", type: "movie" }),
    });
    assert.equal(first.status, 201);

    const dup = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ mediaId: "jellyfin_deadbeef", tmdbId: 999001, title: "Dup Prefix Movie", type: "movie" }),
    });
    assert.equal(dup.status, 409);

    // Same TMDB ID with different media type (tv) must STILL be allowed
    const otherType = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ mediaId: "tv_999001", tmdbId: 999001, title: "Dup Prefix Series", type: "tv" }),
    });
    assert.equal(otherType.status, 201);
  });

  // Scenario 19: Requesting additional TV seasons merges into existing request; same season still blocked (409)
  it("19. allows requesting additional seasons for an already-requested TV series while blocking duplicate seasons", async () => {
    const s1 = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        mediaId: "tv_999101",
        tmdbId: 999101,
        title: "Multi Season Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "pending", episodeCount: 8 }],
      }),
    });
    assert.equal(s1.status, 201);

    // Re-requesting season 1 must still be blocked
    const dupS1 = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        mediaId: "tv_999101",
        tmdbId: 999101,
        title: "Multi Season Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "pending", episodeCount: 8 }],
      }),
    });
    assert.equal(dupS1.status, 409);

    // Requesting season 2 (even with a different mediaId prefix) must succeed and merge
    const addS2 = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        mediaId: "jellyfin_ms1",
        tmdbId: 999101,
        title: "Multi Season Series",
        type: "tv",
        seasons: [{ seasonNumber: 2, status: "pending", episodeCount: 10 }],
      }),
    });
    assert.equal(addS2.status, 201);
    const nums = addS2.json.request.seasons.map((s: any) => s.seasonNumber);
    assert.deepEqual(nums, [1, 2]);
  });

  // Scenario 20: /api/media/recently-added returns live cross-referenced statuses while keeping Jellyfin order
  it("20. /api/media/recently-added cross-references live statuses without breaking Jellyfin order", async () => {
    mockState.jellyfin.items = [
      { Id: "jf-order-1", Name: "First JF Movie", Type: "Movie", ProviderIds: { Tmdb: "999201" }, ProductionYear: 2024 },
      { Id: "jf-order-2", Name: "Second JF Series", Type: "Series", ProviderIds: { Tmdb: "999202" }, ProductionYear: 2024 },
    ];
    mockState.sonarr.series = [
      {
        id: 2002,
        tmdbId: 999202,
        tvdbId: 20022002,
        title: "Second JF Series",
        statistics: { episodeFileCount: 2, totalEpisodeCount: 10, percentOfEpisodes: 20 },
      },
    ];
    await clearServerCache();

    const res = await apiFetch("/api/media/recently-added");
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.json.results));
    if (res.json.results.length >= 2) {
      const idx1 = res.json.results.findIndex((i: any) => String(i.tmdbId) === "999201");
      const idx2 = res.json.results.findIndex((i: any) => String(i.tmdbId) === "999202");
      if (idx1 >= 0 && idx2 >= 0) {
        assert.ok(idx1 < idx2, "Jellyfin order must be preserved");
        assert.equal(res.json.results[idx2].status, "partially_available");
      }
    }
  });

  // Helper to login as non-admin UserB
  async function loginUserB(): Promise<string> {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jellyfinUrl: jellyfinMock.url, username: "UserB", password: "any" }),
    });
    assert.equal(r.status, 200);
    return (r.headers.get("set-cookie") || "").split(";")[0];
  }

  // Scenario 21: Option A on approved, declined, and available requests (S1 untouched, S2 pending w/ UserB author)
  it("21. adding S2 to approved/declined/available TV requests resets global to pending without altering S1", async () => {
    const userBCookie = await loginUserB();
    const apiAsUserB = async (pathname: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers || {});
      headers.set("Cookie", userBCookie);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      const res = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
      return { status: res.status, json: await res.json().catch(() => null) };
    };

    for (const [tmdbId, initialStatus] of [
      [999301, "approved"],
      [999302, "declined"],
      [999303, "available"],
    ] as const) {
      const created = await apiFetch("/api/requests", {
        method: "POST",
        body: JSON.stringify({
          tmdbId,
          title: `OptA ${initialStatus}`,
          type: "tv",
          seasons: [{ seasonNumber: 1, episodeCount: 8 }],
        }),
      });
      const reqId = created.json.request.id;
      await apiFetch(`/api/requests/${reqId}`, {
        method: "PUT",
        body: JSON.stringify({
          status: initialStatus,
          seasons: [{ seasonNumber: 1, status: initialStatus, episodeCount: 8 }],
        }),
      });

      const merged = await apiAsUserB("/api/requests", {
        method: "POST",
        body: JSON.stringify({
          tmdbId,
          title: `OptA ${initialStatus}`,
          type: "tv",
          seasons: [{ seasonNumber: 2, episodeCount: 10 }],
        }),
      });
      assert.equal(merged.status, 201);
      assert.equal(merged.json.request.status, "pending", `Global status for ${initialStatus} must return to 'pending'`);
      assert.equal(merged.json.request.requestedBy.userName, "TestAdmin");

      const s1 = merged.json.request.seasons.find((s: any) => s.seasonNumber === 1);
      const s2 = merged.json.request.seasons.find((s: any) => s.seasonNumber === 2);
      assert.equal(s1.status, initialStatus, `S1 must remain '${initialStatus}'`);
      assert.equal(s1.requestedBy.userName, "TestAdmin", "S1 author must stay TestAdmin");
      assert.equal(s2.status, "pending", "S2 must start as 'pending'");
      assert.equal(s2.requestedBy.userName, "UserB", "S2 author must be recorded as UserB");

      // Approving only changes pending seasons (S2), never S1
      const approved = await apiFetch(`/api/requests/${reqId}`, {
        method: "PUT",
        body: JSON.stringify({ status: "approved" }),
      });
      assert.equal(approved.status, 200);
      const s1After = approved.json.request.seasons.find((s: any) => s.seasonNumber === 1);
      const s2After = approved.json.request.seasons.find((s: any) => s.seasonNumber === 2);
      assert.equal(s1After.status, initialStatus, `S1 must stay '${initialStatus}' after approving S2`);
      assert.equal(s2After.status, "approved", "S2 must become 'approved'");
    }
  });

  // Scenario 22: Server ignores client-supplied season status (spoofing blocked)
  it("22. ignores client-supplied status='approved' on new request and season merge for non-admin", async () => {
    const userBCookie = await loginUserB();
    const apiAsUserB = async (pathname: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers || {});
      headers.set("Cookie", userBCookie);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      const res = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
      return { status: res.status, json: await res.json().catch(() => null) };
    };

    const created = await apiAsUserB("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 999401,
        title: "Spoof Test Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, status: "approved", episodeCount: 6 }],
      }),
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.request.status, "pending");
    assert.equal(created.json.request.seasons[0].status, "pending");

    const merged = await apiAsUserB("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 999401,
        title: "Spoof Test Series",
        type: "tv",
        seasons: [{ seasonNumber: 2, status: "approved", episodeCount: 6 }],
      }),
    });
    assert.equal(merged.status, 201);
    assert.equal(merged.json.request.seasons.find((s: any) => s.seasonNumber === 2).status, "pending");
  });

  // Scenario 23: autoApproveTV + existing series in Sonarr monitors & searches S2 with ZERO duplicate POST
  it("23. autoApproveTV on season merge monitors & searches new season in existing Sonarr series without duplicate POST", async () => {
    mockState.sonarr.series = [
      {
        id: 2301,
        tmdbId: 999501,
        tvdbId: 23012301,
        title: "Existing AutoApprove Series",
        monitored: true,
        seasons: [
          { seasonNumber: 1, monitored: true },
          { seasonNumber: 2, monitored: false },
        ],
        statistics: { episodeFileCount: 8, totalEpisodeCount: 18, percentOfEpisodes: 44 },
      },
    ];
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 999501,
        title: "Existing AutoApprove Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 8 }],
      }),
    });

    // Enable autoApproveTV temporarily
    await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ autoApproveTV: true }) });
    try {
      const merged = await apiFetch("/api/requests", {
        method: "POST",
        body: JSON.stringify({
          tmdbId: 999501,
          title: "Existing AutoApprove Series",
          type: "tv",
          seasons: [{ seasonNumber: 2, episodeCount: 10 }],
        }),
      });
      assert.equal(merged.status, 201);
      assert.equal(merged.json.request.seasons.find((s: any) => s.seasonNumber === 2).status, "approved");

      await new Promise((r) => setTimeout(r, 400));
      const dupPost = mockState.sonarr.postCalls.some(
        (b) => b.title === "Existing AutoApprove Series" || Number(b.tmdbId) === 999501
      );
      assert.equal(dupPost, false, "Must NOT POST duplicate series to Sonarr");
      assert.ok(mockState.sonarr.putCalls.length >= 1, "Must PUT updated monitored seasons to Sonarr");
      assert.ok(
        mockState.sonarr.putCalls.some(
          (p) => p.id === 2301 && p.seasons?.find((s: any) => s.seasonNumber === 2)?.monitored === true
        ),
        "Season 2 must be set monitored=true"
      );
      assert.ok(
        mockState.sonarr.commandCalls.some((c) => c.name === "SeasonSearch" && c.seriesId === 2301 && c.seasonNumber === 2),
        "Must trigger SeasonSearch for Season 2"
      );
    } finally {
      await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ autoApproveTV: false }) });
    }
  });

  // Scenario 24: UserB can view request containing their season, but cannot delete or modify it
  it("24. UserB sees request with their added season but receives 403 on DELETE and PUT", async () => {
    const userBCookie = await loginUserB();
    const apiAsUserB = async (pathname: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers || {});
      headers.set("Cookie", userBCookie);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      const res = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
      return { status: res.status, json: await res.json().catch(() => null) };
    };

    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 999601,
        title: "Shared Permission Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 6 }],
      }),
    });
    const reqId = created.json.request.id;

    await apiAsUserB("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 999601,
        title: "Shared Permission Series",
        type: "tv",
        seasons: [{ seasonNumber: 2, episodeCount: 6 }],
      }),
    });

    const listB = await apiAsUserB("/api/requests");
    assert.equal(listB.status, 200);
    assert.ok(listB.json.requests.some((r: any) => r.id === reqId), "UserB must see request containing their season");

    const delB = await apiAsUserB(`/api/requests/${reqId}`, { method: "DELETE" });
    assert.equal(delB.status, 403, "UserB must NOT delete request owned by Admin");

    const putB = await apiAsUserB(`/api/requests/${reqId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });
    assert.equal(putB.status, 403, "UserB must NOT modify/approve request");
  });

  // Scenario 25: Global decline only changes pending seasons (leaves approved/available untouched)
  it("25. declining a request only updates pending seasons and never alters approved/available ones", async () => {
    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 999701,
        title: "Partial Decline Series",
        type: "tv",
        seasons: [
          { seasonNumber: 1, episodeCount: 6 },
          { seasonNumber: 2, episodeCount: 6 },
        ],
      }),
    });
    const reqId = created.json.request.id;

    // Set S1 available, S2 pending
    await apiFetch(`/api/requests/${reqId}`, {
      method: "PUT",
      body: JSON.stringify({
        seasons: [
          { seasonNumber: 1, status: "available", episodeCount: 6 },
          { seasonNumber: 2, status: "pending", episodeCount: 6 },
        ],
      }),
    });

    // Global decline must only decline S2
    const declined = await apiFetch(`/api/requests/${reqId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "declined" }),
    });
    assert.equal(declined.status, 200);
    assert.equal(declined.json.request.seasons.find((s: any) => s.seasonNumber === 1).status, "available");
    assert.equal(declined.json.request.seasons.find((s: any) => s.seasonNumber === 2).status, "declined");
  });

  // Scenario 26: Uncertain Sonarr lookup must NOT add a different series
  it("26. refuses to add a wrong series when Sonarr lookup match is uncertain (e.g. Looney Tunes Show vs Looney Tunes)", async () => {
    mockState.sonarr.lookupResults = [
      { id: 0, tvdbId: 72514, tmdbId: 0, title: "Looney Tunes", year: 1929, titleSlug: "looney-tunes" },
    ];

    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 32605,
        title: "Looney Tunes Show",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 26 }],
      }),
    });
    assert.equal(created.status, 201);
    const reqId = created.json.request.id;

    const approved = await apiFetch(`/api/requests/${reqId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });
    assert.equal(approved.status, 200);

    const settledItem = await waitForRequestStatus(reqId, "error");
    const wrongPost = mockState.sonarr.postCalls.some(
      (b) => b.title === "Looney Tunes" || Number(b.tvdbId) === 72514 || b.title === "Looney Tunes Show"
    );
    assert.equal(wrongPost, false, "Must NOT POST a mismatched series to Sonarr");

    const logsRes = await apiFetch("/api/logs");
    const logs = Array.isArray(logsRes.json?.logs) ? logsRes.json.logs : Array.isArray(logsRes.json) ? logsRes.json : [];
    assert.ok(
      logs.some((l: any) => typeof l.message === "string" && l.message.includes("Correspondance Sonarr incertaine")),
      "Must log uncertain Sonarr match error"
    );

    const reqItem = settledItem;
    assert.ok(reqItem, "Request must exist");
    assert.equal(reqItem.status, "error", "Failed forward must mark request status as 'error'");
    assert.ok(
      typeof reqItem.forwardError === "string" && reqItem.forwardError.includes("Correspondance Sonarr incertaine"),
      "Admin must see clear forwardError message"
    );
  });

  // Scenario 27: approvedBy / approvedAt are server-populated only
  it("27. populates approvedBy and approvedAt server-side only and ignores client-spoofed values", async () => {
    const spoofed = { userId: "spoof-id", userName: "SpoofedAdmin" };
    const spoofedAt = "2020-01-01T00:00:00.000Z";

    // A. Pending POST ignores spoofed approvedBy/approvedAt
    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 999801,
        title: "Audit Approval Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 6 }],
        approvedBy: spoofed,
        approvedAt: spoofedAt,
      }),
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.request.status, "pending");
    assert.equal(created.json.request.approvedBy, undefined);
    assert.equal(created.json.request.approvedAt, undefined);
    assert.equal(created.json.request.seasons[0].approvedBy, undefined);
    assert.equal(created.json.request.seasons[0].approvedAt, undefined);

    // B. Admin PUT approval stamps real session user & ISO timestamp, ignoring spoofed payload
    const reqId = created.json.request.id;
    const approved = await apiFetch(`/api/requests/${reqId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved", approvedBy: spoofed, approvedAt: spoofedAt }),
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.json.request.status, "approved");
    assert.ok(approved.json.request.approvedBy, "approvedBy must be set on approval");
    assert.notEqual(approved.json.request.approvedBy.userId, spoofed.userId);
    assert.equal(approved.json.request.approvedBy.userName, "TestAdmin");
    assert.ok(approved.json.request.approvedAt && approved.json.request.approvedAt !== spoofedAt);
    assert.equal(approved.json.request.seasons[0].approvedBy.userName, "TestAdmin");
    assert.ok(approved.json.request.seasons[0].approvedAt);

    // C. Auto-approve stamps system Auto-Approve
    await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ autoApproveMovies: true }) });
    try {
      const autoReq = await apiFetch("/api/requests", {
        method: "POST",
        body: JSON.stringify({
          tmdbId: 999802,
          title: "AutoApprove Trace Movie",
          type: "movie",
          approvedBy: spoofed,
          approvedAt: spoofedAt,
        }),
      });
      assert.equal(autoReq.status, 201);
      assert.equal(autoReq.json.request.status, "approved");
      assert.deepEqual(autoReq.json.request.approvedBy, { userId: "system", userName: "Auto-Approve" });
      assert.ok(autoReq.json.request.approvedAt && autoReq.json.request.approvedAt !== spoofedAt);
    } finally {
      await apiFetch("/api/settings", { method: "POST", body: JSON.stringify({ autoApproveMovies: false }) });
    }
  });

  // Scenario 28: Same title, different year (remake/reboot), single result, no matching ID
  it("28. rejects single Sonarr result with identical title when year differs and no ID matches", async () => {
    mockState.sonarr.lookupResults = [
      { id: 0, tvdbId: 71173, tmdbId: 0, title: "Battlestar Galactica", year: 1978, titleSlug: "battlestar-galactica-1978" },
    ];

    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 1972,
        title: "Battlestar Galactica",
        releaseDate: "2004-10-18",
        releaseYear: "2004",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 13 }],
      }),
    });
    assert.equal(created.status, 201);
    const reqId = created.json.request.id;

    await apiFetch(`/api/requests/${reqId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });

    const settledItem = await waitForRequestStatus(reqId, "error");
    const wrongPost = mockState.sonarr.postCalls.some(
      (b) => Number(b.tvdbId) === 71173 || b.title === "Battlestar Galactica"
    );
    assert.equal(wrongPost, false, "Must NOT add 1978 series for a 2004 reboot request");

    const reqItem = settledItem;
    assert.ok(reqItem, "Request must exist");
    assert.equal(reqItem.status, "error");
    assert.ok(reqItem.forwardError && reqItem.forwardError.includes("Correspondance Sonarr incertaine"));
  });

  // Scenario 29: Failed send due to Sonarr failure/uncertain match can be retried via /sync
  it("29. marks request as error when Sonarr fails and clears error on successful retry via POST /api/requests/:id/sync", async () => {
    // First lookup fails / uncertain
    mockState.sonarr.lookupResults = [];

    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 999901,
        title: "Retryable Series",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 8 }],
      }),
    });
    assert.equal(created.status, 201);
    const reqId = created.json.request.id;

    await apiFetch(`/api/requests/${reqId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });

    let reqItem = await waitForRequestStatus(reqId, "error");
    assert.equal(reqItem?.status, "error", "Failed forward must show status 'error'");
    assert.ok(reqItem?.forwardError, "Failed forward must provide forwardError");

    // Now Sonarr returns the exact matching series and admin retries via /sync
    mockState.sonarr.lookupResults = [
      { id: 0, tvdbId: 999901, tmdbId: 999901, title: "Retryable Series", year: 2024, titleSlug: "retryable-series" },
    ];
    const retryRes = await apiFetch(`/api/requests/${reqId}/sync`, { method: "POST" });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.json.success, true);

    let listRes = await apiFetch("/api/requests");
    reqItem = listRes.json.requests.find((r: any) => r.id === reqId);
    assert.equal(reqItem.status, "approved", "Successful retry must clear 'error' back to 'approved'");
    assert.equal(reqItem.forwardError, undefined, "Successful retry must clear forwardError");
  });

  // Scenario 30: delete-agent must NOT confuse tmdbId with tvdbId or wipe same-title opposite-type requests
  it("30. delete-agent does not delete wrong Sonarr series by confusing tmdbId/tvdbId and preserves opposite-type request", async () => {
    mockState.sonarr.series = [
      { id: 217, title: "Looney Tunes", tvdbId: 72514, tmdbId: 0, monitored: true },
    ];
    // Create a movie request titled "SharedTitle" and a TV request titled "SharedTitle"
    const mv = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 888001, title: "SharedTitle", type: "movie" }),
    });
    const tv = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 72514, title: "SharedTitle", type: "tv", seasons: [{ seasonNumber: 1, episodeCount: 5 }] }),
    });
    assert.equal(mv.status, 201);
    assert.equal(tv.status, 201);

    const delRes = await apiFetch("/api/media/manage/delete-agent", {
      method: "POST",
      body: JSON.stringify({ mediaId: "tv_72514", title: "SharedTitle", type: "tv" }),
    });
    assert.equal(delRes.status, 200);
    assert.equal(mockState.sonarr.deleteCalls.length, 0, "Must NOT delete Sonarr series whose tvdbId equals tmdbId");

    const listRes = await apiFetch("/api/requests");
    assert.ok(listRes.json.requests.some((r: any) => r.mediaId === "movie_888001"), "Movie request with same title must survive TV delete");
    assert.ok(!listRes.json.requests.some((r: any) => r.mediaId === "tv_72514"), "Deleted TV request must be removed");
  });

  // Scenario 31: Enforce canRequest=false permission on POST /api/requests for non-admin users
  it("31. blocks POST /api/requests with 403 when non-admin user has canRequest set to false", async () => {
    const userBCookie = await loginUserB();
    const apiAsUserB = async (pathname: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers || {});
      headers.set("Cookie", userBCookie);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      const res = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
      return { status: res.status, json: await res.json().catch(() => null) };
    };

    const usersRes = await apiFetch("/api/users");
    const userB = (usersRes.json.users || []).find((u: any) => u.username === "UserB" || u.role !== "admin");
    assert.ok(userB, "Non-admin UserB must exist in /api/users");

    await apiFetch(`/api/users/${userB.id}`, {
      method: "PUT",
      body: JSON.stringify({ permissions: { ...userB.permissions, canRequest: false } }),
    });
    try {
      const denied = await apiAsUserB("/api/requests", {
        method: "POST",
        body: JSON.stringify({ tmdbId: 888901, title: "Forbidden Req", type: "movie" }),
      });
      assert.equal(denied.status, 403, "User with canRequest=false must receive 403");
    } finally {
      await apiFetch(`/api/users/${userB.id}`, {
        method: "PUT",
        body: JSON.stringify({ permissions: { ...userB.permissions, canRequest: true } }),
      });
    }
  });

  // Scenario 32: Two TV series with identical title — never delete/reset on title alone
  it("32. delete-agent and reset-request refuse title-only deletes with two same-title series and delete only exact ID/title+year match", async () => {
    mockState.sonarr.series = [
      { id: 101, title: "Twin Show", year: 1995, tvdbId: 1001, tmdbId: 5001, monitored: true },
      { id: 102, title: "Twin Show", year: 2022, tvdbId: 1002, tmdbId: 5002, monitored: true },
    ];
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 5001, title: "Twin Show", releaseYear: "1995", type: "tv", seasons: [{ seasonNumber: 1, episodeCount: 10 }] }),
    });
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 5002, title: "Twin Show", releaseYear: "2022", type: "tv", seasons: [{ seasonNumber: 1, episodeCount: 8 }] }),
    });

    // A. Title-only delete-agent must be refused (409), 0 deletes
    const badDel = await apiFetch("/api/media/manage/delete-agent", {
      method: "POST",
      body: JSON.stringify({ title: "Twin Show", type: "tv" }),
    });
    assert.equal(badDel.status, 409, "Title-only delete-agent must be rejected with 409");
    assert.equal(mockState.sonarr.deleteCalls.length, 0);

    // B. Title-only reset-request must be refused (409), both requests survive
    const badReset = await apiFetch("/api/media/manage/reset-request", {
      method: "POST",
      body: JSON.stringify({ title: "Twin Show", type: "tv" }),
    });
    assert.equal(badReset.status, 409, "Title-only reset-request must be rejected with 409");
    let listRes = await apiFetch("/api/requests");
    assert.equal(listRes.json.requests.filter((r: any) => r.title === "Twin Show").length, 2);

    // C. Exact title + year (no conflicting ID) deletes ONLY the 2022 series
    const okDel = await apiFetch("/api/media/manage/delete-agent", {
      method: "POST",
      body: JSON.stringify({ title: "Twin Show", releaseYear: "2022", type: "tv" }),
    });
    assert.equal(okDel.status, 200);
    assert.deepEqual(mockState.sonarr.deleteCalls, ["/api/v3/series/102"]);
    listRes = await apiFetch("/api/requests");
    const remaining = listRes.json.requests.filter((r: any) => r.title === "Twin Show");
    assert.equal(remaining.length, 1);
    assert.equal(String(remaining[0].tmdbId), "5001", "1995 series request must remain intact");
  });

  // Scenario 33: Concurrent POST /api/requests during slow POST /api/requests/sync must NOT be lost
  it("33. preserves concurrent requests created while POST /api/requests/sync awaits slow Sonarr", async () => {
    // Seed an existing series that will be updated by sync
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 777100, title: "SyncTarget Series", type: "tv", seasons: [{ seasonNumber: 1, episodeCount: 10 }] }),
    });
    mockState.sonarr.series = [
      {
        id: 710,
        title: "SyncTarget Series",
        tmdbId: 777100,
        tvdbId: 777100,
        monitored: true,
        statistics: { episodeFileCount: 10, totalEpisodeCount: 10, percentOfEpisodes: 100 },
      },
    ];
    mockState.sonarr.failMode = "slow";
    mockState.sonarr.slowMs = 350;

    try {
      const syncPromise = apiFetch("/api/requests/sync", { method: "POST" });
      // Wait briefly so sync has read initial DB snapshot and is awaiting Sonarr
      await new Promise((r) => setTimeout(r, 80));
      const concurrentCreate = await apiFetch("/api/requests", {
        method: "POST",
        body: JSON.stringify({ tmdbId: 777199, title: "Concurrent During Sync Movie", type: "movie" }),
      });
      assert.equal(concurrentCreate.status, 201);

      const syncRes = await syncPromise;
      assert.equal(syncRes.status, 200);
      assert.ok(
        (syncRes.json.requests || []).some((r: any) => String(r.tmdbId) === "777199"),
        "Concurrent request must survive sync saveDB"
      );
      const listRes = await apiFetch("/api/requests");
      assert.ok(
        listRes.json.requests.some((r: any) => String(r.tmdbId) === "777199"),
        "Concurrent request must persist in GET /api/requests"
      );
    } finally {
      mockState.sonarr.failMode = "ok";
      mockState.sonarr.slowMs = 0;
    }
  });

  // Scenario 34: Request declined before or during sync is never overwritten by Radarr/Sonarr
  it("34. never overwrites a request that is declined before or concurrently during POST /api/requests/sync", async () => {
    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 777200,
        title: "Declined During Sync Series",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 10 }],
      }),
    });
    const reqId = created.json.request.id;

    mockState.sonarr.series = [
      {
        id: 720,
        title: "Declined During Sync Series",
        tmdbId: 777200,
        tvdbId: 777200,
        monitored: true,
        statistics: { episodeFileCount: 10, totalEpisodeCount: 10, percentOfEpisodes: 100 },
      },
    ];
    mockState.sonarr.failMode = "slow";
    mockState.sonarr.slowMs = 350;

    try {
      const syncPromise = apiFetch("/api/requests/sync", { method: "POST" });
      await new Promise((r) => setTimeout(r, 80));
      const decRes = await apiFetch(`/api/requests/${reqId}`, {
        method: "PUT",
        body: JSON.stringify({ status: "declined" }),
      });
      assert.equal(decRes.status, 200);

      const syncRes = await syncPromise;
      assert.equal(syncRes.status, 200);
      const after = (syncRes.json.requests || []).find((r: any) => r.id === reqId);
      assert.equal(after.status, "declined", "Request declined during sync must NOT be overwritten to available");

      // Second sync while already declined must also keep it declined
      mockState.sonarr.failMode = "ok";
      mockState.sonarr.slowMs = 0;
      const syncRes2 = await apiFetch("/api/requests/sync", { method: "POST" });
      const after2 = (syncRes2.json.requests || []).find((r: any) => r.id === reqId);
      assert.equal(after2.status, "declined", "Already-declined request must NOT be overwritten by Sonarr sync");
    } finally {
      mockState.sonarr.failMode = "ok";
      mockState.sonarr.slowMs = 0;
    }
  });

  // Scenario 35: Demoted or deleted users lose active session privileges immediately
  it("35. demoted or deleted admin loses privileges on an existing session immediately", async () => {
    const loginAs = async (username: string): Promise<string> => {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jellyfinUrl: jellyfinMock.url, username, password: "any" }),
      });
      assert.equal(r.status, 200, `Login for ${username} should succeed`);
      return (r.headers.get("set-cookie") || "").split(";")[0];
    };
    const fetchWithCookie = async (cookie: string, pathname: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers || {});
      headers.set("Cookie", cookie);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      const res = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
      return { status: res.status, json: await res.json().catch(() => null) };
    };

    // A second Jellyfin admin allows demoting/deleting TestAdmin without hitting the last-admin guard.
    const helperCookie = await loginAs("AdminHelper");
    const adminCookieBeforeChange = sessionCookie;
    try {
      const usersRes = await apiFetch("/api/users");
      const testAdmin = (usersRes.json.users || []).find((u: any) => u.username === "TestAdmin");
      const helper = (usersRes.json.users || []).find((u: any) => u.username === "AdminHelper");
      assert.ok(testAdmin, "TestAdmin must exist");
      assert.ok(helper, "AdminHelper must exist");

      // 1. Demote TestAdmin; the already-issued admin cookie must lose admin access immediately.
      const demoteRes = await apiFetch(`/api/users/${testAdmin.id}`, {
        method: "PUT",
        body: JSON.stringify({ role: "user" }),
      });
      assert.equal(demoteRes.status, 200);
      const logsAfterDemote = await fetchWithCookie(adminCookieBeforeChange, "/api/logs");
      assert.equal(logsAfterDemote.status, 403, "Demoted admin session must not keep admin access");

      // 2. Restore role via the other admin session, then delete TestAdmin.
      const restoreRes = await fetchWithCookie(helperCookie, `/api/users/${testAdmin.id}`, {
        method: "PUT",
        body: JSON.stringify({ role: "admin" }),
      });
      assert.equal(restoreRes.status, 200);
      const delRes = await fetchWithCookie(helperCookie, `/api/users/${testAdmin.id}`, { method: "DELETE" });
      assert.equal(delRes.status, 200);
      const afterDelete = await fetchWithCookie(adminCookieBeforeChange, "/api/requests");
      assert.equal(afterDelete.status, 401, "Deleted user's existing session must be rejected");
    } finally {
      // Re-login to restore the shared admin session cookie and clean up the helper account.
      sessionCookie = await loginAs("TestAdmin");
      const usersRes = await apiFetch("/api/users");
      const helper = (usersRes.json.users || []).find((u: any) => u.username === "AdminHelper");
      if (helper) await apiFetch(`/api/users/${helper.id}`, { method: "DELETE" });
    }
  });

  // Scenario 36: Logging in again must not wipe admin-configured permissions
  it("36. re-login preserves admin-configured canRequest=false instead of resetting permissions", async () => {
    const loginUserBCookie = async (): Promise<string> => {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jellyfinUrl: jellyfinMock.url, username: "UserB", password: "any" }),
      });
      assert.equal(r.status, 200, "UserB login should succeed");
      return (r.headers.get("set-cookie") || "").split(";")[0];
    };
    const fetchWithCookie = async (cookie: string, pathname: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers || {});
      headers.set("Cookie", cookie);
      if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      const res = await fetch(`${baseUrl}${pathname}`, { ...init, headers });
      return { status: res.status, json: await res.json().catch(() => null) };
    };

    await loginUserBCookie();
    const usersRes = await apiFetch("/api/users");
    const userB = (usersRes.json.users || []).find((u: any) => u.username === "UserB");
    assert.ok(userB, "UserB must exist after first login");
    const originalPermissions = userB.permissions;

    try {
      const updateRes = await apiFetch(`/api/users/${userB.id}`, {
        method: "PUT",
        body: JSON.stringify({ permissions: { ...originalPermissions, canRequest: false } }),
      });
      assert.equal(updateRes.status, 200);

      const freshCookie = await loginUserBCookie();
      const me = await fetchWithCookie(freshCookie, "/api/auth/me");
      assert.equal(me.status, 200);
      assert.equal(me.json.user.permissions.canRequest, false, "Re-login must not re-enable canRequest");

      const denied = await fetchWithCookie(freshCookie, "/api/requests", {
        method: "POST",
        body: JSON.stringify({ tmdbId: 888902, title: "Revoked Req", type: "movie" }),
      });
      assert.equal(denied.status, 403, "User whose canRequest was revoked must stay blocked after re-login");
    } finally {
      await apiFetch(`/api/users/${userB.id}`, {
        method: "PUT",
        body: JSON.stringify({ permissions: originalPermissions }),
      });
    }
  });

  // Scenario 37: manual POST /api/requests/:id/sync must respect the live request status
  it("37. manual sync refuses declined requests, keeps available status, and handles concurrent decline/delete", async () => {
    // A. Declined movie must not be sent to Radarr by a manual sync
    const decMovie = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 888711, title: "Declined Sync Movie", type: "movie" }),
    });
    assert.equal(decMovie.status, 201);
    const decId = decMovie.json.request.id;
    await apiFetch(`/api/requests/${decId}`, { method: "PUT", body: JSON.stringify({ status: "declined" }) });
    const radarrAddsBefore = mockState.radarr.addCalls;
    const syncDeclined = await apiFetch(`/api/requests/${decId}/sync`, { method: "POST" });
    assert.equal(syncDeclined.status, 409, "Manual sync of a declined request must be refused");
    assert.equal(mockState.radarr.addCalls, radarrAddsBefore, "Declined request must NOT be added to Radarr");
    let list = await apiFetch("/api/requests");
    assert.equal(
      list.json.requests.find((r: any) => r.id === decId).status,
      "declined",
      "Declined request must stay declined after refused manual sync"
    );

    // B. Available movie already present in Radarr must not be downgraded to "approved"
    const availMovie = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 888712, title: "Available Sync Movie", type: "movie" }),
    });
    assert.equal(availMovie.status, 201);
    const availId = availMovie.json.request.id;
    mockState.radarr.movies = [{ id: 55, tmdbId: 888712, title: "Available Sync Movie", hasFile: true }];
    const setAvail = await apiFetch(`/api/requests/${availId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "available" }),
    });
    assert.equal(setAvail.status, 200);
    const syncAvail = await apiFetch(`/api/requests/${availId}/sync`, { method: "POST" });
    assert.equal(syncAvail.status, 200);
    list = await apiFetch("/api/requests");
    assert.equal(
      list.json.requests.find((r: any) => r.id === availId).status,
      "available",
      "Manual sync must not downgrade an available request to approved"
    );

    // C. Error TV request retried via /sync and declined while the forward is awaiting must stay declined
    mockState.sonarr.lookupResults = [];
    const tv = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 888713,
        title: "Concurrent Sync Series",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 8 }],
      }),
    });
    assert.equal(tv.status, 201);
    const tvId = tv.json.request.id;
    await apiFetch(`/api/requests/${tvId}`, { method: "PUT", body: JSON.stringify({ status: "approved" }) });
    const tvError = await waitForRequestStatus(tvId, "error");
    assert.equal(tvError?.status, "error");

    mockState.sonarr.lookupResults = [
      { id: 0, tvdbId: 888713, tmdbId: 888713, title: "Concurrent Sync Series", year: 2024, titleSlug: "concurrent-sync-series" },
    ];
    mockState.sonarr.failMode = "slow";
    mockState.sonarr.slowMs = 350;
    try {
      const syncPromise = apiFetch(`/api/requests/${tvId}/sync`, { method: "POST" });
      await new Promise((r) => setTimeout(r, 80));
      const decline = await apiFetch(`/api/requests/${tvId}`, {
        method: "PUT",
        body: JSON.stringify({ status: "declined" }),
      });
      assert.equal(decline.status, 200);
      await syncPromise;
      list = await apiFetch("/api/requests");
      assert.equal(
        list.json.requests.find((r: any) => r.id === tvId).status,
        "declined",
        "Concurrent decline during manual sync must not be overwritten"
      );
    } finally {
      mockState.sonarr.failMode = "ok";
      mockState.sonarr.slowMs = 0;
      mockState.sonarr.lookupResults = null;
    }

    // D. Request deleted while manual sync is awaiting upstream must return 404
    mockState.sonarr.lookupResults = [];
    const tvDel = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 888714,
        title: "Deleted During Sync Series",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 8 }],
      }),
    });
    assert.equal(tvDel.status, 201);
    const tvDelId = tvDel.json.request.id;
    await apiFetch(`/api/requests/${tvDelId}`, { method: "PUT", body: JSON.stringify({ status: "approved" }) });
    const tvDelError = await waitForRequestStatus(tvDelId, "error");
    assert.equal(tvDelError?.status, "error");

    mockState.sonarr.failMode = "slow";
    mockState.sonarr.slowMs = 350;
    try {
      const syncPromise = apiFetch(`/api/requests/${tvDelId}/sync`, { method: "POST" });
      await new Promise((r) => setTimeout(r, 80));
      const del = await apiFetch(`/api/requests/${tvDelId}`, { method: "DELETE" });
      assert.equal(del.status, 200);
      const syncRes = await syncPromise;
      assert.equal(syncRes.status, 404, "Manual sync of a request deleted during the forward must return 404");
    } finally {
      mockState.sonarr.failMode = "ok";
      mockState.sonarr.slowMs = 0;
      mockState.sonarr.lookupResults = null;
    }
  });

  // Scenario 38: Background forward callbacks must not overwrite a request declined meanwhile
  it("38. late forward failure never overwrites a request declined while the forward was in flight", async () => {
    mockState.sonarr.lookupResults = [];
    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 777300,
        title: "Declined While Forwarding Series",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 8 }],
      }),
    });
    assert.equal(created.status, 201);
    const reqId = created.json.request.id;

    mockState.sonarr.failMode = "slow";
    mockState.sonarr.slowMs = 250;
    try {
      const approveRes = await apiFetch(`/api/requests/${reqId}`, {
        method: "PUT",
        body: JSON.stringify({ status: "approved" }),
      });
      assert.equal(approveRes.status, 200);

      // Give the background forward time to start and block on the slow Sonarr mock
      await new Promise((r) => setTimeout(r, 100));
      const declineRes = await apiFetch(`/api/requests/${reqId}`, {
        method: "PUT",
        body: JSON.stringify({ status: "declined" }),
      });
      assert.equal(declineRes.status, 200);
      assert.equal(declineRes.json.request.status, "declined");

      // Let the slow forward run to completion (failure path)
      await new Promise((r) => setTimeout(r, 3000));
      const listRes = await apiFetch("/api/requests");
      const item = listRes.json.requests.find((r: any) => r.id === reqId);
      assert.equal(item?.status, "declined", "Late forward failure must not replace 'declined' with 'error'");
      assert.equal(item?.forwardError, undefined, "Declined request must not receive a late forwardError");
    } finally {
      mockState.sonarr.failMode = "ok";
      mockState.sonarr.slowMs = 0;
      mockState.sonarr.lookupResults = null;
    }
  });

  // Scenario 39: private library/catalog endpoints must never be readable without a session
  it("39. catalog, library and image proxy endpoints reject unauthenticated requests", async () => {
    const anonymousPaths: Array<{ path: string; method?: string; body?: string }> = [
      { path: "/api/media/movies?availableOnly=true" },
      { path: "/api/media/series?availableOnly=true" },
      { path: "/api/media/recently-added" },
      { path: "/api/media/discover" },
      {
        path: "/api/media/localize",
        method: "POST",
        body: JSON.stringify({ items: [{ id: "movie_550", tmdbId: "550", title: "Fight Club", type: "movie" }] }),
      },
      { path: "/api/media/poster?type=movie&tmdbId=550&title=Test" },
      { path: "/api/jellyfin/image/item-123" },
      { path: "/api/media/details?type=movie&id=550" },
      { path: "/api/person/287" },
      { path: "/api/collection/10" },
    ];
    for (const entry of anonymousPaths) {
      const headers: Record<string, string> = {};
      if (entry.body) headers["Content-Type"] = "application/json";
      const res = await fetch(`${baseUrl}${entry.path}`, {
        method: entry.method || "GET",
        headers,
        body: entry.body,
      });
      await res.text();
      assert.equal(res.status, 401, `Unauthenticated ${entry.method || "GET"} ${entry.path} must be rejected with 401`);
    }

    // Authenticated sessions keep full access to the catalog
    const authedMovies = await apiFetch("/api/media/movies?availableOnly=true");
    assert.equal(authedMovies.status, 200, "Authenticated movie catalog access must keep working");
    const authedSeries = await apiFetch("/api/media/series?availableOnly=true");
    assert.equal(authedSeries.status, 200, "Authenticated series catalog access must keep working");
  });


  // Scenario 40: /api/media/details fallback must not crash when the stored request has no genres array
  it("40. media details returns 200 with fallback data when TMDB has no match and the request has no genres", async () => {
    const tmdbId = 999999999999;
    const title = "Fallback Details Movie Zzz";
    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId, title, type: "movie" }),
    });
    assert.equal(created.status, 201);
    const reqId = created.json.request.id;

    const details = await apiFetch(`/api/media/details?type=movie&id=${tmdbId}&title=${encodeURIComponent(title)}`);
    assert.equal(details.status, 200, "Details fallback must not fail with 500 when the fallback request lacks genres");
    assert.equal(details.json.title, title);
    assert.ok(Array.isArray(details.json.genres), "genres must be an array");
    assert.equal(details.json.status, "pending");

    await apiFetch(`/api/requests/${reqId}`, { method: "DELETE" });
  });

  // Scenario 41: same-title works with different IDs or years must never be matched by title alone
  it("41. homonymous movies and series with different IDs/years are never treated as available or already added", async () => {
    // A. Radarr holds an unrelated same-title movie with a different TMDB ID and a file.
    mockState.radarr.movies = [{ id: 9871, tmdbId: 889002, title: "Homonym Movie", year: 1984, hasFile: true }];
    await clearServerCache();
    const movieCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 889001, title: "Homonym Movie", releaseYear: "2021", type: "movie" }),
    });
    assert.equal(movieCreate.status, 201);
    const movieId = movieCreate.json.request.id;

    // Sync must not mark the 2021 request available because of the 1984 movie.
    const syncAfterCreate = await apiFetch("/api/requests/sync", { method: "POST" });
    assert.equal(syncAfterCreate.status, 200);
    const movieAfterSync = (syncAfterCreate.json.requests || []).find((r: any) => r.id === movieId);
    assert.ok(movieAfterSync, "Movie request must still exist after sync");
    assert.notEqual(movieAfterSync.status, "available", "Same-title movie with another TMDB ID must not mark the request available");
    assert.notEqual(movieAfterSync.progress, 100);

    // The cross-referenced listing must not report it available either.
    const listBeforeApprove = await apiFetch("/api/requests");
    const movieListed = (listBeforeApprove.json.requests || []).find((r: any) => r.id === movieId);
    assert.ok(movieListed);
    assert.notEqual(movieListed.status, "available", "Requests listing must not use the same-title Radarr movie");

    // Approving must add the requested TMDB ID to Radarr instead of reusing the homonym entry.
    const approve = await apiFetch(`/api/requests/${movieId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });
    assert.equal(approve.status, 200);
    const addDeadline = Date.now() + 2000;
    while (Date.now() < addDeadline && !mockState.radarr.movies.some((m: any) => Number(m.tmdbId) === 889001)) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(
      mockState.radarr.movies.some((m: any) => Number(m.tmdbId) === 889001),
      "Forwarding must add TMDB 889001 to Radarr instead of treating the same-title TMDB 889002 entry as already present"
    );

    // B. Sonarr has a complete same-title series with a different TMDB ID.
    mockState.sonarr.series = [
      {
        id: 9872,
        tmdbId: 889004,
        tvdbId: 9872,
        title: "Homonym Series",
        statistics: { episodeFileCount: 10, totalEpisodeCount: 10, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();
    const tvCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 889003,
        title: "Homonym Series",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 10 }],
      }),
    });
    assert.equal(tvCreate.status, 201);
    const tvId = tvCreate.json.request.id;
    const tvSync = await apiFetch("/api/requests/sync", { method: "POST" });
    assert.equal(tvSync.status, 200);
    const tvAfterSync = (tvSync.json.requests || []).find((r: any) => r.id === tvId);
    assert.ok(tvAfterSync);
    assert.notEqual(tvAfterSync.status, "available", "Same-title series with another TMDB ID must not mark the request available");

    const tvList = await apiFetch("/api/requests");
    const tvListed = (tvList.json.requests || []).find((r: any) => r.id === tvId);
    assert.ok(tvListed);
    assert.notEqual(tvListed.status, "available", "Requests listing must not use the same-title Sonarr series");
    assert.notEqual(tvListed.status, "partially_available");

    // C. Sonarr has a complete same-title series with unknown TMDB ID but a different year.
    mockState.sonarr.series = [
      {
        id: 9873,
        tmdbId: 0,
        tvdbId: 9873,
        title: "Year Shift Series",
        year: 1999,
        statistics: { episodeFileCount: 10, totalEpisodeCount: 10, percentOfEpisodes: 100 },
      },
    ];
    await clearServerCache();
    const shiftCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 889005,
        title: "Year Shift Series",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 10 }],
      }),
    });
    assert.equal(shiftCreate.status, 201);
    const shiftId = shiftCreate.json.request.id;
    const shiftSync = await apiFetch("/api/requests/sync", { method: "POST" });
    assert.equal(shiftSync.status, 200);
    const shiftAfterSync = (shiftSync.json.requests || []).find((r: any) => r.id === shiftId);
    assert.ok(shiftAfterSync);
    assert.notEqual(shiftAfterSync.status, "available", "Same-title series from another year must not mark the request available");

    const locShift = await apiFetch("/api/media/localize", {
      method: "POST",
      body: JSON.stringify({
        items: [{ id: "tv_889005", tmdbId: "889005", title: "Year Shift Series", releaseDate: "2024-01-01", type: "tv", status: "none" }],
      }),
    });
    assert.equal(locShift.status, 200);
    const locShiftItem = (locShift.json.items || [])[0];
    assert.notEqual(locShiftItem.status, "available", "Same-title series from another year must not report available in localize");
    assert.notEqual(locShiftItem.status, "partially_available");
  });


  // Scenario 42: /api/media/details must keep movie and TV requests with identical title/TMDB ID independent
  it("42. media details keeps movie and TV requests with the same title and TMDB ID independent", async () => {
    const tmdbId = 999999999993;
    const title = "Twin Details Media Zzz";
    const movieRes = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId, title, type: "movie" }),
    });
    assert.equal(movieRes.status, 201);
    const movieReqId = movieRes.json.request.id;
    await apiFetch(`/api/requests/${movieReqId}`, {
      method: "PUT",
      body: JSON.stringify({ status: "declined" }),
    });

    // Created after the movie request so it comes first in db.requests (unshift order)
    const tvRes = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId,
        title,
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 8 }],
      }),
    });
    assert.equal(tvRes.status, 201);
    const tvReqId = tvRes.json.request.id;

    const movieDetails = await apiFetch(`/api/media/details?type=movie&id=${tmdbId}&title=${encodeURIComponent(title)}`);
    assert.equal(movieDetails.status, 200);
    assert.equal(movieDetails.json.status, "declined", "Movie details must report the movie request status, not the TV one");

    const tvDetails = await apiFetch(`/api/media/details?type=tv&id=${tmdbId}&title=${encodeURIComponent(title)}`);
    assert.equal(tvDetails.status, 200);
    assert.equal(tvDetails.json.status, "pending", "TV details must report the TV request status, not the movie one");

    await apiFetch(`/api/requests/${tvReqId}`, { method: "DELETE" });
    await apiFetch(`/api/requests/${movieReqId}`, { method: "DELETE" });
  });

  // Scenario 43: malformed percent-encoding in a cookie must never crash a request with 500
  it("43. malformed cookies are treated as unauthenticated instead of throwing a 500", async () => {
    const anonymousCases: Array<{ cookie: string; path: string; expected: number }> = [
      { cookie: "js_session=%E0%A4%A", path: "/api/auth/me", expected: 401 },
      { cookie: "js_session=%E0%A4%A", path: "/api/requests", expected: 401 },
      { cookie: "js_session=%ZZ", path: "/api/media/movies?availableOnly=true", expected: 401 },
    ];
    for (const entry of anonymousCases) {
      const res = await fetch(`${baseUrl}${entry.path}`, {
        headers: { Cookie: entry.cookie },
      });
      await res.text();
      assert.equal(
        res.status,
        entry.expected,
        `Malformed cookie on GET ${entry.path} must be rejected as unauthenticated (${entry.expected}), not ${res.status}`
      );
    }

    // Login sends its own Set-Cookie: a malformed incoming cookie must not block authentication
    const loginWithBadCookie = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { Cookie: "js_session=%", "Content-Type": "application/json" },
      body: JSON.stringify({ username: "UserB", password: "password" }),
    });
    await loginWithBadCookie.text();
    assert.equal(loginWithBadCookie.status, 200, "Malformed cookie must not break login");

    // A malformed unrelated cookie must not invalidate an otherwise valid session
    const withBrokenNeighbour = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `broken=%E0%A4%A; ${sessionCookie}` },
    });
    await withBrokenNeighbour.text();
    assert.equal(withBrokenNeighbour.status, 200, "Malformed unrelated cookie must not break a valid session");

    // A malformed value for the session cookie next to a valid one must not crash either (last wins or rejected, never 500)
    const duplicateSession = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `js_session=%E0%A4%A; ${sessionCookie}` },
    });
    await duplicateSession.text();
    assert.ok(duplicateSession.status < 500, `Duplicate/malformed session cookie must not yield a server error (got ${duplicateSession.status})`);
  });

  // Scenario 44: real Radarr/Sonarr import errors must stay visible as errors in downloads
  it("44. queue items with a real invalid-video import error are not rewritten as imported", async () => {
    mockState.radarr.queue = [
      {
        id: 43,
        movieId: 430,
        title: "Failed.Import.2024.1080p.WEB-DL.x264-GRP",
        status: "completed",
        trackedDownloadStatus: "error",
        trackedDownloadState: "importBlocked",
        size: 1000,
        sizeleft: 0,
        errorMessage: "Invalid video file: no eligible video files found in the download folder",
        movie: { id: 430, tmdbId: 930043, title: "Failed Import Movie" },
      },
    ];
    await clearServerCache();

    const dl = await apiFetch("/api/downloads");
    assert.equal(dl.status, 200);
    const item = (dl.json.downloads || []).find((d: any) => d.id === "movie_q_43");
    assert.ok(item, "A failed import must remain visible in downloads instead of being marked imported");
    assert.equal(item.stateCategory, "error");
    assert.ok(
      String(item.errorMessage || "").includes("Invalid video file"),
      "The original import error must be kept"
    );

    mockState.radarr.queue = [];
    await clearServerCache();
  });

  // Scenario 45: PUT /api/requests/:id with seasons: [] must not auto-approve a TV request
  it("45. updating a TV request with an empty seasons list is rejected instead of approving it", async () => {
    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 930045,
        title: "Empty Seasons TV",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 8 }],
      }),
    });
    assert.equal(created.status, 201);
    const reqId = created.json.request.id;

    const res = await apiFetch(`/api/requests/${reqId}`, {
      method: "PUT",
      body: JSON.stringify({ seasons: [] }),
    });
    assert.equal(res.status, 400, "An empty seasons list must be rejected");

    const list = await apiFetch("/api/requests");
    const item = list.json.requests.find((r: any) => r.id === reqId);
    assert.equal(item?.status, "pending", "The request must stay pending");
    assert.equal(item?.seasons?.length, 1, "Existing seasons must be preserved");
    assert.equal(item?.seasons?.[0]?.seasonNumber, 1);

    await apiFetch(`/api/requests/${reqId}`, { method: "DELETE" });
  });


  // Scenario 46: sync must read paged Radarr/Sonarr queue payloads (records) to persist downloading progress
  it("46. request sync reads paged Radarr/Sonarr queue records and persists downloading status/progress", async () => {
    mockState.radarr.movies = [{ id: 4601, tmdbId: 889201, title: "Queue Movie", year: 2024, hasFile: false }];
    mockState.radarr.queue = [
      { movieId: 4601, title: "Queue Movie", size: 1000, sizeleft: 400, status: "downloading" },
    ]; // 60%
    const movieCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 889201, title: "Queue Movie", releaseYear: "2024", type: "movie" }),
    });
    assert.equal(movieCreate.status, 201);
    const movieId = movieCreate.json.request.id;

    mockState.sonarr.series = [
      {
        id: 4602,
        tmdbId: 889203,
        tvdbId: 4602,
        title: "Queue Series",
        year: 2024,
        statistics: { episodeFileCount: 0, totalEpisodeCount: 10, percentOfEpisodes: 0 },
      },
    ];
    mockState.sonarr.queue = [
      { seriesId: 4602, title: "Queue Series", size: 2000, sizeleft: 1500, status: "downloading" },
    ]; // 25%
    const tvCreate = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 889203,
        title: "Queue Series",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 10 }],
      }),
    });
    assert.equal(tvCreate.status, 201);
    const tvId = tvCreate.json.request.id;

    const syncRes = await apiFetch("/api/requests/sync", { method: "POST" });
    assert.equal(syncRes.status, 200);
    const movieReq = (syncRes.json.requests || []).find((r: any) => r.id === movieId);
    const tvReq = (syncRes.json.requests || []).find((r: any) => r.id === tvId);
    assert.ok(movieReq && tvReq);
    assert.equal(movieReq.status, "downloading", "Radarr paged queue record must be applied during sync");
    assert.equal(movieReq.progress, 60, "Radarr queue progress must be persisted");
    assert.equal(tvReq.status, "downloading", "Sonarr paged queue record must be applied during sync");
    assert.equal(tvReq.progress, 25, "Sonarr queue progress must be persisted");

    mockState.radarr.queue = [];
    mockState.sonarr.queue = [];
    mockState.radarr.movies = [];
    mockState.sonarr.series = [];
  });

  // Scenario 47: a slower sync finishing after a newer sync must not overwrite newer status/progress
  it("47. an older slow sync cannot revert status or progress written by a newer sync", async () => {
    const tmdbId = 889201;
    mockState.radarr.movies = [{ id: 4701, tmdbId, title: "Sync Race Movie", year: 2024, hasFile: false }];
    mockState.radarr.queue = [
      { movieId: 4701, title: "Sync Race Movie", size: 1000, sizeleft: 100, status: "downloading" },
    ]; // 90%
    const created = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId, title: "Sync Race Movie", releaseYear: "2024", type: "movie" }),
    });
    assert.equal(created.status, 201);
    const reqId = created.json.request.id;

    // Slow sync A starts while Radarr is slow: its snapshot is taken now (status pending).
    mockState.radarr.failMode = "slow";
    mockState.radarr.slowMs = 500;
    const slowSyncPromise = apiFetch("/api/requests/sync", { method: "POST" });
    await new Promise((r) => setTimeout(r, 80));

    // Fast sync B completes first and stores the current upstream state (downloading, 90%).
    mockState.radarr.failMode = "ok";
    mockState.radarr.slowMs = 0;
    const fastSync = await apiFetch("/api/requests/sync", { method: "POST" });
    assert.equal(fastSync.status, 200);
    const afterFast = (fastSync.json.requests || []).find((r: any) => r.id === reqId);
    assert.ok(afterFast);
    assert.equal(afterFast.status, "downloading");
    assert.equal(afterFast.progress, 90);

    // The slow sync's Radarr calls now resolve with an older/lower queue report (10%).
    mockState.radarr.queue = [
      { movieId: 4701, title: "Sync Race Movie", size: 1000, sizeleft: 900, status: "downloading" },
    ]; // 10%
    const slowRes = await slowSyncPromise;
    assert.equal(slowRes.status, 200);
    const afterSlow = (slowRes.json.requests || []).find((r: any) => r.id === reqId);
    assert.ok(afterSlow);
    assert.equal(afterSlow.status, "downloading");
    assert.equal(afterSlow.progress, 90, "Older sync must not overwrite fresher 90% progress with its stale 10% snapshot");

    // Same for a status transition: an older sync must not revert a fresher status from another sync.
    mockState.radarr.queue = [];
    const created2 = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 889202, title: "Sync Status Race Movie", releaseYear: "2024", type: "movie" }),
    });
    assert.equal(created2.status, 201);
    const req2Id = created2.json.request.id;
    // Request in error state: a sync with a Radarr entry and an empty queue rewrites it to "approved".
    const setError = await apiFetch(`/api/requests/${req2Id}`, {
      method: "PUT",
      body: JSON.stringify({ status: "error" }),
    });
    assert.equal(setError.status, 200);
    mockState.radarr.movies = [{ id: 4702, tmdbId: 889202, title: "Sync Status Race Movie", year: 2024, hasFile: false }];
    mockState.radarr.failMode = "slow";
    mockState.radarr.slowMs = 500;
    const slowSync2 = apiFetch("/api/requests/sync", { method: "POST" });
    await new Promise((r) => setTimeout(r, 80));
    // Faster sync first records the movie as downloading at 50%.
    mockState.radarr.failMode = "ok";
    mockState.radarr.slowMs = 0;
    mockState.radarr.queue = [
      { movieId: 4702, title: "Sync Status Race Movie", size: 1000, sizeleft: 500, status: "downloading" },
    ];
    const fastSync2 = await apiFetch("/api/requests/sync", { method: "POST" });
    assert.equal(fastSync2.status, 200);
    const afterFast2 = (fastSync2.json.requests || []).find((r: any) => r.id === req2Id);
    assert.ok(afterFast2);
    assert.equal(afterFast2.status, "downloading");
    assert.equal(afterFast2.progress, 50);
    // The slow sync resolves with the old empty queue and would rewrite the status back to "approved".
    mockState.radarr.queue = [];
    const slowRes2 = await slowSync2;
    assert.equal(slowRes2.status, 200);
    const afterSlow2 = (slowRes2.json.requests || []).find((r: any) => r.id === req2Id);
    assert.ok(afterSlow2);
    assert.equal(afterSlow2.status, "downloading", "Older sync must not reset fresher downloading to its stale approved snapshot");
    assert.equal(afterSlow2.progress, 50, "Older sync must not reset fresher progress to its stale 0 snapshot");
  });

  // Scenario 48: delete-agent must fail honestly when Radarr/Sonarr deletion fails
  it("48. delete-agent keeps the local request and reports an error when Radarr or Sonarr deletion fails", async () => {
    // Radarr delete fails with HTTP 500
    mockState.radarr.movies = [
      { id: 501, tmdbId: 888501, title: "Delete Fail Movie", year: 2024, hasFile: true },
    ];
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 888501,
        title: "Delete Fail Movie",
        releaseYear: "2024",
        type: "movie",
      }),
    });
    mockState.radarr.deleteFail = true;
    const radarrFail = await apiFetch("/api/media/manage/delete-agent", {
      method: "POST",
      body: JSON.stringify({
        mediaId: "movie_888501",
        tmdbId: 888501,
        title: "Delete Fail Movie",
        releaseYear: "2024",
        type: "movie",
      }),
    });
    assert.equal(radarrFail.status, 502, "Failed Radarr deletion must not return 200 success");
    let list = await apiFetch("/api/requests");
    assert.ok(
      list.json.requests.some((r: any) => String(r.tmdbId) === "888501"),
      "Local request must be preserved when Radarr deletion fails"
    );

    // Once Radarr succeeds, the same call removes both the Radarr movie and the local request
    mockState.radarr.deleteFail = false;
    const radarrOk = await apiFetch("/api/media/manage/delete-agent", {
      method: "POST",
      body: JSON.stringify({
        mediaId: "movie_888501",
        tmdbId: 888501,
        title: "Delete Fail Movie",
        releaseYear: "2024",
        type: "movie",
      }),
    });
    assert.equal(radarrOk.status, 200);
    assert.equal(radarrOk.json.agentDeleted, true);
    list = await apiFetch("/api/requests");
    assert.ok(!list.json.requests.some((r: any) => String(r.tmdbId) === "888501"));

    // Sonarr delete fails with HTTP 500
    mockState.sonarr.series = [
      { id: 601, tmdbId: 888502, tvdbId: 601, title: "Delete Fail Series", year: 2024, monitored: true },
    ];
    await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({
        tmdbId: 888502,
        title: "Delete Fail Series",
        releaseYear: "2024",
        type: "tv",
        seasons: [{ seasonNumber: 1, episodeCount: 8 }],
      }),
    });
    mockState.sonarr.deleteFail = true;
    const sonarrFail = await apiFetch("/api/media/manage/delete-agent", {
      method: "POST",
      body: JSON.stringify({
        mediaId: "tv_888502",
        tmdbId: 888502,
        title: "Delete Fail Series",
        releaseYear: "2024",
        type: "tv",
      }),
    });
    assert.equal(sonarrFail.status, 502, "Failed Sonarr deletion must not return 200 success");
    list = await apiFetch("/api/requests");
    assert.ok(
      list.json.requests.some((r: any) => String(r.tmdbId) === "888502"),
      "Local request must be preserved when Sonarr deletion fails"
    );
  });

  // Scenario 49: Empty/malformed Radarr TMDB lookup must not be used as existingMovieData
  it("49. forward keeps title and TMDB ID when Radarr TMDB lookup returns an empty array or object", async () => {
    const waitUntil = async (pred: () => boolean, timeoutMs = 4000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (pred()) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return pred();
    };

    // A. lookup/tmdb returns []; title lookup returns the 1982 movie first and the requested 2011 movie second
    mockState.radarr.lookupByTmdb["999702"] = [];
    mockState.radarr.titleLookupResults = [
      { title: "The Thing", tmdbId: 111, year: 1982, titleSlug: "the-thing-1982" },
      { title: "The Thing", tmdbId: 999702, year: 2011, titleSlug: "the-thing-2011" },
    ];
    const thing = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 999702, title: "The Thing", releaseYear: "2011", type: "movie" }),
    });
    assert.equal(thing.status, 201);
    await apiFetch(`/api/requests/${thing.json.request.id}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });
    assert.ok(
      await waitUntil(() => mockState.radarr.postCalls.some((m) => Number(m.tmdbId) === 999702 && m.title === "The Thing")),
      "Radarr add payload must carry the requested title and TMDB ID when lookup/tmdb returns []"
    );
    assert.ok(!mockState.radarr.postCalls.some((m) => Number(m.tmdbId) === 111), "Must not add the 1982 movie");

    // B. lookup/tmdb returns {}; title lookup only contains a different-year remake
    mockState.radarr.lookupByTmdb["999703"] = {};
    mockState.radarr.titleLookupResults = [
      { title: "The Thing", tmdbId: 111, year: 1982, titleSlug: "the-thing-1982" },
    ];
    const thing2 = await apiFetch("/api/requests", {
      method: "POST",
      body: JSON.stringify({ tmdbId: 999703, title: "The Thing", releaseYear: "2011", type: "movie" }),
    });
    assert.equal(thing2.status, 201);
    await apiFetch(`/api/requests/${thing2.json.request.id}`, {
      method: "PUT",
      body: JSON.stringify({ status: "approved" }),
    });
    assert.ok(
      await waitUntil(() => mockState.radarr.postCalls.some((m) => Number(m.tmdbId) === 999703 && m.title === "The Thing")),
      "Radarr add payload must carry the requested title and TMDB ID when lookup/tmdb returns {}"
    );
    assert.ok(
      !mockState.radarr.postCalls.some((m) => Number(m.tmdbId) === 999703 && m.year === 1982),
      "Must not reuse the 1982 remake data for the 2011 request"
    );
  });

  // Scenario 50: a successful empty Radarr/Sonarr library must prune stale library rows, while a failed fetch preserves them
  it("50. library scan prunes stale Radarr/Sonarr rows when the remote library is empty but keeps them on fetch failure", async () => {
    const runScan = async () => {
      let started = false;
      for (let attempt = 0; attempt < 150 && !started; attempt++) {
        const st = await apiFetch("/api/settings/jellyfin/scan/status");
        if (st.status === 200 && st.json?.status !== "Running") {
          const res = await apiFetch("/api/settings/jellyfin/scan/start", { method: "POST" });
          if (res.status === 200 && res.json?.success === true) {
            started = true;
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(started, "library scan should start");
      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        const st = await apiFetch("/api/settings/jellyfin/scan/status");
        if (st.status === 200 && st.json?.status === "Not running" && Number(st.json?.progress) === 100) return;
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.fail("library scan did not complete in time");
    };

    // First scan: Radarr and Sonarr each hold one available item.
    mockState.radarr.movies = [
      { id: 7001, tmdbId: 770001, title: "Scan Radarr Movie", year: 2024, hasFile: true, monitored: true },
    ];
    mockState.sonarr.series = [
      {
        id: 8001,
        tvdbId: 880001,
        title: "Scan Sonarr Series",
        year: 2024,
        monitored: true,
        statistics: { percentOfEpisodes: 100, episodeFileCount: 3, totalEpisodeCount: 3 },
      },
    ];
    await runScan();

    const moviesAfterFirst = await apiFetch("/api/media/movies?availableOnly=true&page=1");
    assert.equal(moviesAfterFirst.status, 200);
    assert.ok(
      (moviesAfterFirst.json.results || []).some((m: any) => String(m.id) === "radarr_7001"),
      "first scan must import the Radarr movie"
    );
    const seriesAfterFirst = await apiFetch("/api/media/series?availableOnly=true&page=1");
    assert.equal(seriesAfterFirst.status, 200);
    assert.ok(
      (seriesAfterFirst.json.results || []).some((s: any) => String(s.id) === "sonarr_8001"),
      "first scan must import the Sonarr series"
    );

    // Second scan: Radarr succeeds with an empty library; Sonarr is unreachable (500).
    mockState.radarr.movies = [];
    mockState.sonarr.failMode = "500";
    await runScan();
    mockState.sonarr.failMode = "ok";

    const moviesAfterSecond = await apiFetch("/api/media/movies?availableOnly=true&page=1");
    assert.equal(moviesAfterSecond.status, 200);
    assert.ok(
      !(moviesAfterSecond.json.results || []).some((m: any) => String(m.id) === "radarr_7001"),
      "an empty successful Radarr library must prune stale radarr_* rows"
    );
    const seriesAfterSecond = await apiFetch("/api/media/series?availableOnly=true&page=1");
    assert.equal(seriesAfterSecond.status, 200);
    assert.ok(
      (seriesAfterSecond.json.results || []).some((s: any) => String(s.id) === "sonarr_8001"),
      "a failed Sonarr fetch must preserve existing sonarr_* rows"
    );

    // Third scan: Sonarr succeeds with an empty library too.
    mockState.sonarr.failMode = "ok";
    mockState.sonarr.series = [];
    await runScan();

    const seriesAfterThird = await apiFetch("/api/media/series?availableOnly=true&page=1");
    assert.equal(seriesAfterThird.status, 200);
    assert.ok(
      !(seriesAfterThird.json.results || []).some((s: any) => String(s.id) === "sonarr_8001"),
      "an empty successful Sonarr library must prune stale sonarr_* rows"
    );
  });

  // Scenario 51: cached Jellyfin default user id must follow Jellyfin server/API key changes
  it("51. playback does not reuse the previous Jellyfin user id after Jellyfin settings change", async () => {
    const first = await apiFetch("/api/jellyfin/playback?type=movie&jellyfinId=jf-movie-cache-1");
    assert.equal(first.status, 200, "initial playback must resolve the default Jellyfin user");
    assert.equal(first.json.itemId, "jf-movie-cache-1");

    const settingsRes = await apiFetch("/api/settings", {
      method: "POST",
      body: JSON.stringify({ jellyfinApiKey: "mock-jf-key-2" }),
    });
    assert.equal(settingsRes.status, 200, "admin must be able to update the Jellyfin API key");

    try {
      const second = await apiFetch("/api/jellyfin/playback?type=movie&jellyfinId=jf-movie-cache-1");
      assert.equal(
        second.status,
        200,
        "playback must resolve the default user for the new Jellyfin settings instead of a stale cached id"
      );
      assert.equal(second.json.itemId, "jf-movie-cache-1");
    } finally {
      await apiFetch("/api/settings", {
        method: "POST",
        body: JSON.stringify({ jellyfinApiKey: "mock-jf-key" }),
      });
    }
  });

  // Scenario 52: a deleted user's session must not resolve to a recreated account with the same username
  it("52. a deleted user's session cannot be rebound to a new account sharing its username", async () => {
    const userBCookie = await loginUserB();
    const usersRes = await apiFetch("/api/users");
    const userB = usersRes.json.users.find((u: any) => u.username === "UserB");
    assert.ok(userB, "UserB must exist after login");

    const delRes = await apiFetch(`/api/users/${encodeURIComponent(userB.id)}`, { method: "DELETE" });
    assert.equal(delRes.status, 200);

    const recreated = await apiFetch("/api/users", {
      method: "POST",
      body: JSON.stringify({ username: "UserB", email: "recreated-userb@example.com", role: "admin" }),
    });
    assert.equal(recreated.status, 201);
    try {
      const meRes = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: userBCookie } });
      assert.equal(meRes.status, 401, "Deleted user's session token must be rejected");
      const adminRes = await fetch(`${baseUrl}/api/users`, { headers: { Cookie: userBCookie } });
      assert.equal(adminRes.status, 401, "Deleted user's token must not inherit the recreated account's admin role");
    } finally {
      await apiFetch(`/api/users/${encodeURIComponent(recreated.json.user.id)}`, { method: "DELETE" });
    }
  });

  // Scenario 53: deleting one watchlist entry must not remove the other media type sharing its TMDB id
  it("53. deleting a typed watchlist entry keeps the other type with the same TMDB id", async () => {
    const base = {
      tmdbId: "887101",
      overview: "",
      releaseDate: "2024-01-01",
      rating: 7,
      genres: [],
      posterUrl: "",
      backdropUrl: "",
      cast: [],
      creator: "",
    };
    const addMovie = await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ item: { ...base, id: "movie_887101", title: "Dual Movie", type: "movie" } }),
    });
    assert.equal(addMovie.status, 200);
    const addTv = await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ item: { ...base, id: "tv_887101", title: "Dual Series", type: "tv" } }),
    });
    assert.equal(addTv.status, 200);

    // Delete by prefixed media id without an explicit type query parameter
    const del = await apiFetch("/api/watchlist/movie_887101", { method: "DELETE" });
    assert.equal(del.status, 200);
    let list = await apiFetch("/api/watchlist");
    let ids = (list.json.items || []).map((i: any) => i.id);
    assert.ok(!ids.includes("movie_887101"), "the deleted movie must be gone");
    assert.ok(ids.includes("tv_887101"), "the TV series with the same TMDB id must be preserved");

    // Re-add the movie, then delete by numeric TMDB id with an explicit type
    await apiFetch("/api/watchlist", {
      method: "POST",
      body: JSON.stringify({ item: { ...base, id: "movie_887101", title: "Dual Movie", type: "movie" } }),
    });
    const del2 = await apiFetch("/api/watchlist/887101?type=movie", { method: "DELETE" });
    assert.equal(del2.status, 200);
    list = await apiFetch("/api/watchlist");
    ids = (list.json.items || []).map((i: any) => i.id);
    assert.ok(!ids.includes("movie_887101"));
    assert.ok(ids.includes("tv_887101"), "typed delete must not touch the TV series");
  });

  // Scenario 54: manual scan job run must wait for the scan to finish and reject concurrent runs
  it("54. manual scan job run waits for completion and rejects a concurrent trigger", async () => {
    const firstPromise = apiFetch("/api/jobs/jellyfin_recent_scan/run", { method: "POST" });
    await new Promise((r) => setTimeout(r, 500));

    const jobsDuring = await apiFetch("/api/jobs");
    assert.equal(jobsDuring.json.scanState?.status, "Running", "the scan must be running while the job call is pending");
    const jobDuring = (jobsDuring.json.jobs || []).find((j: any) => j.id === "jellyfin_recent_scan");
    assert.equal(jobDuring?.isRunning, true, "the scan job must be reported as running while the scan executes");

    const second = await apiFetch("/api/jobs/jellyfin_recent_scan/run", { method: "POST" });
    assert.equal(second.status, 200);
    assert.equal(second.json.success, false, "a concurrent trigger of the running scan job must be rejected");

    const first = await firstPromise;
    assert.equal(first.status, 200);
    assert.equal(first.json.success, true, "the manual scan job must succeed once the scan has completed");

    const jobsAfter = await apiFetch("/api/jobs");
    assert.notEqual(jobsAfter.json.scanState?.status, "Running", "the scan must be finished when the job call returns");
    const jobAfter = (jobsAfter.json.jobs || []).find((j: any) => j.id === "jellyfin_recent_scan");
    assert.equal(jobAfter?.isRunning, false, "the job must not stay marked running after completion");
  });

  // Scenario 55: external-url deep-link resolution (Radarr, Sonarr, Jellyfin) and admin-only 403
  it("55. GET /api/media/manage/external-url resolves present/absent deep links and rejects non-admin with 403", async () => {
    mockState.radarr.movies = [
      { id: 901, tmdbId: 603, title: "The Matrix", year: 1999, titleSlug: "the-matrix-603", hasFile: true },
    ];
    mockState.sonarr.series = [
      { id: 902, tmdbId: 1396, tvdbId: 81189, title: "Breaking Bad", year: 2008, titleSlug: "breaking-bad" },
    ];
    mockState.jellyfin.items = [
      { Id: "jf-matrix-999", Name: "The Matrix", Type: "Movie", ProviderIds: { Tmdb: "603" } },
    ];

    // Radarr present & absent
    const rPresent = await apiFetch("/api/media/manage/external-url?type=movie&tmdbId=603&title=The%20Matrix");
    assert.equal(rPresent.status, 200);
    assert.equal(rPresent.json.found, true);
    assert.ok(String(rPresent.json.url).endsWith("/movie/the-matrix-603"), `unexpected Radarr URL: ${rPresent.json.url}`);

    const rAbsent = await apiFetch("/api/media/manage/external-url?type=movie&tmdbId=999999&title=Missing%20Film");
    assert.equal(rAbsent.status, 200);
    assert.equal(rAbsent.json.found, false);
    assert.ok(String(rAbsent.json.url).includes("/add/new?term=tmdb%3A999999"));

    // Sonarr present & absent
    const sPresent = await apiFetch("/api/media/manage/external-url?type=tv&tmdbId=1396&tvdbId=81189&title=Breaking%20Bad");
    assert.equal(sPresent.status, 200);
    assert.equal(sPresent.json.found, true);
    assert.ok(String(sPresent.json.url).endsWith("/series/breaking-bad"));

    const sAbsent = await apiFetch("/api/media/manage/external-url?type=tv&tmdbId=888888&tvdbId=777777&title=Missing%20Show");
    assert.equal(sAbsent.status, 200);
    assert.equal(sAbsent.json.found, false);
    assert.ok(String(sAbsent.json.url).includes("/add/new?term=tvdb%3A777777"));

    // Jellyfin explicit ID, live search match, and absent fallback
    const jfExplicit = await apiFetch("/api/media/manage/external-url?service=jellyfin&type=movie&jellyfinId=jf-abc-123");
    assert.equal(jfExplicit.status, 200);
    assert.equal(jfExplicit.json.found, true);
    assert.ok(String(jfExplicit.json.url).endsWith("/web/index.html#!/details?id=jf-abc-123"));

    const jfLive = await apiFetch("/api/media/manage/external-url?service=jellyfin&type=movie&tmdbId=603&title=The%20Matrix");
    assert.equal(jfLive.status, 200);
    assert.equal(jfLive.json.found, true);
    assert.ok(String(jfLive.json.url).endsWith("/web/index.html#!/details?id=jf-matrix-999"));

    const jfAbsent = await apiFetch("/api/media/manage/external-url?service=jellyfin&type=movie&tmdbId=999999&title=Unknown%20Movie");
    assert.equal(jfAbsent.status, 200);
    assert.equal(jfAbsent.json.found, false);
    assert.ok(String(jfAbsent.json.url).includes("/web/index.html#!/search.html?query=Unknown%20Movie"));

    // Non-admin must receive 403
    const userBCookie = await loginUserB();
    const denied = await fetch(`${baseUrl}/api/media/manage/external-url?type=movie&tmdbId=603`, {
      headers: { Cookie: userBCookie },
    });
    assert.equal(denied.status, 403, "Non-admin user must receive 403 on external-url");
  });

  // Scenario 56: GET /api/releases/search must NEVER call forwardRequestToAgent (pending, declined, approved)
  it("56. GET /api/releases/search never adds pending, declined, or approved requests to Radarr/Sonarr", async () => {
    const cases: Array<{ status: "pending" | "declined" | "approved"; type: "movie" | "tv"; tmdbId: number; title: string }> = [
      { status: "pending", type: "movie", tmdbId: 910101, title: "Pending Search Movie" },
      { status: "declined", type: "movie", tmdbId: 910102, title: "Declined Search Movie" },
      { status: "approved", type: "movie", tmdbId: 910103, title: "Approved Search Movie" },
      { status: "pending", type: "tv", tmdbId: 910201, title: "Pending Search Show" },
      { status: "declined", type: "tv", tmdbId: 910202, title: "Declined Search Show" },
      { status: "approved", type: "tv", tmdbId: 910203, title: "Approved Search Show" },
    ];

    mockState.radarr.movies = [];
    mockState.sonarr.series = [];

    for (const c of cases) {
      const created = await apiFetch("/api/requests", {
        method: "POST",
        body: JSON.stringify({
          tmdbId: c.tmdbId,
          title: c.title,
          type: c.type,
          releaseYear: "2024",
          ...(c.type === "tv" ? { seasons: [{ seasonNumber: 1, episodeCount: 6 }] } : {}),
        }),
      });
      assert.equal(created.status, 201);
      if (c.status === "declined") {
        await apiFetch(`/api/requests/${created.json.request.id}`, {
          method: "PUT",
          body: JSON.stringify({ status: "declined" }),
        });
      } else if (c.status === "approved") {
        await apiFetch(`/api/requests/${created.json.request.id}`, {
          method: "PUT",
          body: JSON.stringify({ status: "approved" }),
        });
        await new Promise((r) => setTimeout(r, 800));
      }
    }

    // Reset counts after setup
    mockState.radarr.movies = [];
    mockState.radarr.postCalls = [];
    mockState.radarr.addCalls = 0;
    mockState.sonarr.series = [];
    mockState.sonarr.postCalls = [];
    mockState.sonarr.addCalls = 0;

    for (const c of cases) {
      const service = c.type === "movie" ? "radarr" : "sonarr";
      const res = await apiFetch(
        `/api/releases/search?service=${service}&tmdbId=${c.tmdbId}&title=${encodeURIComponent(c.title)}&refresh=1`
      );
      assert.equal(res.status, 404, `${c.status} ${c.type} absent from ${service} must return 404`);
      assert.ok(typeof res.json?.error === "string" && res.json.error.length > 0, "404 must return clear error message");
    }

    assert.equal(mockState.radarr.addCalls, 0, "GET /api/releases/search must NEVER add movies to Radarr");
    assert.equal(mockState.sonarr.addCalls, 0, "GET /api/releases/search must NEVER add series to Sonarr");
  });

  // Scenario 57: GET /api/releases/search uses strict identity matching (remakes + tvdbId/tmdbId collision)
  it("57. GET /api/releases/search rejects remakes and tvdbId/tmdbId collisions via strict identity matching", async () => {
    // Radarr only has the 1982 version; searching for 2011 remake (different tmdbId & year) must NOT match
    mockState.radarr.movies = [
      { id: 301, tmdbId: 1091, title: "The Thing", originalTitle: "The Thing", year: 1982 },
    ];
    // Sonarr only has a series whose tvdbId happens to equal the requested tmdbId (and different title/tmdbId)
    mockState.sonarr.series = [
      { id: 401, tvdbId: 32605, tmdbId: 999000, title: "Other Series", year: 1995 },
    ];

    const remakeRes = await apiFetch(
      "/api/releases/search?service=radarr&tmdbId=60935&title=The%20Thing&year=2011&refresh=1"
    );
    assert.equal(remakeRes.status, 404, "1982 movie must NOT match 2011 remake search");

    const collisionRes = await apiFetch(
      "/api/releases/search?service=sonarr&tmdbId=32605&title=Looney%20Tunes%20Show&year=2011&refresh=1"
    );
    assert.equal(collisionRes.status, 404, "Sonarr tvdbId==tmdbId collision must NOT match");
  });

  // Scenario 58: GET /api/jellyfin/stream/:itemId validates MediaSourceId while accepting real Jellyfin IDs
  it("58. GET /api/jellyfin/stream rejects malformed MediaSourceId with 400 and accepts real Jellyfin IDs", async () => {
    const bad1 = await apiFetch(`/api/jellyfin/stream/jf-movie-1?MediaSourceId=${encodeURIComponent("../admin")}`);
    assert.equal(bad1.status, 400, "Traversal MediaSourceId must be rejected with 400");

    const bad2 = await apiFetch(`/api/jellyfin/stream/jf-movie-1?MediaSourceId=${encodeURIComponent("abc&extra=1")}`);
    assert.equal(bad2.status, 400, "Query-injecting MediaSourceId must be rejected with 400");

    // Real Jellyfin 32-hex and UUID/underscore MediaSourceIds must pass validation (never 400)
    const okHex = await apiFetch("/api/jellyfin/stream/jf-movie-1?MediaSourceId=a1b2c3d4e5f678901234567890abcdef");
    assert.notEqual(okHex.status, 400, "32-char hex MediaSourceId must pass validation");

    const okUuid = await apiFetch("/api/jellyfin/stream/jf-movie-1?MediaSourceId=mediasource_1234-abcd-5678");
    assert.notEqual(okUuid.status, 400, "Underscore/hyphen MediaSourceId must pass validation");
  });

  // Scenario 59: GET /api/downloads status & timeleft consistency WITHOUT qBittorrent
  it("59. GET /api/downloads reports consistent stateCategory/stateLabel/timeleft without qBittorrent", async () => {
    await apiFetch("/api/settings", {
      method: "POST",
      body: JSON.stringify({ qbittorrentEnabled: false }),
    });

    mockState.radarr.queue = [
      { id: 901, movieId: 1, title: "Normal Movie", status: "downloading", trackedDownloadStatus: "ok", trackedDownloadState: "downloading", size: 1000, sizeleft: 500, downloadClient: "MockClient", protocol: "torrent", movie: { title: "Normal Movie", images: [] } },
      { id: 902, movieId: 2, title: "Blocked Movie", status: "warning", trackedDownloadStatus: "warning", trackedDownloadState: "downloading", size: 1000, sizeleft: 1000, downloadClient: "MockClient", protocol: "torrent", movie: { title: "Blocked Movie", images: [] } },
      { id: 903, movieId: 3, title: "Delayed Movie", status: "delay", trackedDownloadStatus: "ok", trackedDownloadState: "downloading", size: 1000, sizeleft: 1000, downloadClient: "MockClient", protocol: "torrent", movie: { title: "Delayed Movie", images: [] } },
      { id: 904, movieId: 4, title: "Paused Movie", status: "paused", trackedDownloadStatus: "ok", trackedDownloadState: "downloading", size: 1000, sizeleft: 700, downloadClient: "MockClient", protocol: "torrent", movie: { title: "Paused Movie", images: [] } },
      { id: 905, movieId: 5, title: "Error Movie", status: "failed", trackedDownloadStatus: "error", trackedDownloadState: "failed", size: 1000, sizeleft: 1000, errorMessage: "Mock error", downloadClient: "MockClient", protocol: "torrent", movie: { title: "Error Movie", images: [] } },
    ];

    const res = await apiFetch("/api/downloads");
    assert.equal(res.status, 200);
    const byTitle = new Map<string, any>((res.json?.downloads || []).map((d: any) => [d.title, d]));

    assert.equal(byTitle.get("Normal Movie")?.stateCategory, "downloading");
    assert.equal(byTitle.get("Normal Movie")?.stateLabel, "En cours");
    assert.equal(byTitle.get("Normal Movie")?.timeleft, "En cours");

    assert.equal(byTitle.get("Blocked Movie")?.stateCategory, "blocked_queued");
    assert.equal(byTitle.get("Blocked Movie")?.stateLabel, "Bloqué / Avertissement");
    assert.equal(byTitle.get("Blocked Movie")?.timeleft, "Bloqué");

    assert.equal(byTitle.get("Delayed Movie")?.stateCategory, "blocked_queued");
    assert.equal(byTitle.get("Delayed Movie")?.stateLabel, "Retardé (Delay)");
    assert.equal(byTitle.get("Delayed Movie")?.timeleft, "Retardé");

    assert.equal(byTitle.get("Paused Movie")?.stateCategory, "blocked_queued");
    assert.equal(byTitle.get("Paused Movie")?.stateLabel, "En pause");
    assert.equal(byTitle.get("Paused Movie")?.timeleft, "En pause");

    assert.equal(byTitle.get("Error Movie")?.stateCategory, "error");
    assert.equal(byTitle.get("Error Movie")?.stateLabel, "Erreur");
    assert.equal(byTitle.get("Error Movie")?.timeleft, "Erreur détectée");
  });

  // Scenario 60: GET /api/downloads status & timeleft consistency WITH qBittorrent enrichment
  it("60. GET /api/downloads reports consistent stateCategory/stateLabel/timeleft with qBittorrent", async () => {
    await apiFetch("/api/settings", {
      method: "POST",
      body: JSON.stringify({
        qbittorrentEnabled: true,
        qbittorrentUrl: qbitMock.url,
        qbittorrentUsername: "demo",
        qbittorrentPassword: "secret",
      }),
    });

    mockState.radarr.queue = [
      { id: 911, movieId: 11, title: "QBit Active", downloadId: "HASHACTIVE", status: "downloading", trackedDownloadStatus: "ok", trackedDownloadState: "downloading", size: 1000, sizeleft: 500, downloadClient: "qBittorrent", protocol: "torrent", movie: { title: "QBit Active", images: [] } },
      { id: 912, movieId: 12, title: "QBit Stalled", downloadId: "HASHSTALLED", status: "warning", trackedDownloadStatus: "warning", trackedDownloadState: "downloading", size: 1000, sizeleft: 1000, downloadClient: "qBittorrent", protocol: "torrent", movie: { title: "QBit Stalled", images: [] } },
      { id: 913, movieId: 13, title: "QBit Queued", downloadId: "HASHQUEUED", status: "delay", trackedDownloadStatus: "ok", trackedDownloadState: "downloading", size: 1000, sizeleft: 1000, downloadClient: "qBittorrent", protocol: "torrent", movie: { title: "QBit Queued", images: [] } },
      { id: 914, movieId: 14, title: "QBit Paused", downloadId: "HASHPAUSED", status: "downloading", trackedDownloadStatus: "ok", trackedDownloadState: "downloading", size: 1000, sizeleft: 600, downloadClient: "qBittorrent", protocol: "torrent", movie: { title: "QBit Paused", images: [] } },
      { id: 915, movieId: 15, title: "QBit Error", downloadId: "HASHERROR", status: "downloading", trackedDownloadStatus: "ok", trackedDownloadState: "downloading", size: 1000, sizeleft: 1000, downloadClient: "qBittorrent", protocol: "torrent", movie: { title: "QBit Error", images: [] } },
    ];
    mockState.qbit.torrents = [
      { hash: "hashactive", name: "QBit Active", state: "downloading", progress: 0.5, size: 1000, amount_left: 500, dlspeed: 2_000_000, upspeed: 0, eta: 120, num_seeds: 5, num_complete: 10, num_leechs: 2, num_incomplete: 4, ratio: 0.1 },
      { hash: "hashstalled", name: "QBit Stalled", state: "stalledDL", progress: 0, size: 1000, amount_left: 1000, dlspeed: 0, upspeed: 0, eta: 8640000, num_seeds: 0, num_complete: 0, num_leechs: 0, num_incomplete: 0, ratio: 0 },
      { hash: "hashqueued", name: "QBit Queued", state: "queuedDL", progress: 0, size: 1000, amount_left: 1000, dlspeed: 0, upspeed: 0, eta: 8640000, num_seeds: 0, num_complete: 0, num_leechs: 0, num_incomplete: 0, ratio: 0 },
      { hash: "hashpaused", name: "QBit Paused", state: "pausedDL", progress: 0.4, size: 1000, amount_left: 600, dlspeed: 0, upspeed: 0, eta: 8640000, num_seeds: 0, num_complete: 0, num_leechs: 0, num_incomplete: 0, ratio: 0 },
      { hash: "hasherror", name: "QBit Error", state: "error", progress: 0, size: 1000, amount_left: 1000, dlspeed: 0, upspeed: 0, eta: 8640000, num_seeds: 0, num_complete: 0, num_leechs: 0, num_incomplete: 0, ratio: 0 },
    ];

    const res = await apiFetch("/api/downloads");
    assert.equal(res.status, 200);
    const byTitle = new Map<string, any>((res.json?.downloads || []).map((d: any) => [d.title, d]));

    assert.equal(byTitle.get("QBit Active")?.source, "arr+qbit");
    assert.equal(byTitle.get("QBit Active")?.stateCategory, "downloading");
    assert.equal(byTitle.get("QBit Active")?.stateLabel, "Téléchargement");
    assert.equal(byTitle.get("QBit Active")?.timeleft, "2m 0s");

    assert.equal(byTitle.get("QBit Stalled")?.source, "arr+qbit");
    assert.equal(byTitle.get("QBit Stalled")?.stateCategory, "blocked_queued");
    assert.equal(byTitle.get("QBit Stalled")?.stateLabel, "Stagnant (0 source)");
    assert.equal(byTitle.get("QBit Stalled")?.timeleft, "Stagnant (0 source)");
    assert.notEqual(byTitle.get("QBit Stalled")?.timeleft, "En cours");

    assert.equal(byTitle.get("QBit Queued")?.source, "arr+qbit");
    assert.equal(byTitle.get("QBit Queued")?.stateCategory, "blocked_queued");
    assert.equal(byTitle.get("QBit Queued")?.stateLabel, "En file d'attente");
    assert.equal(byTitle.get("QBit Queued")?.timeleft, "En file d'attente");

    assert.equal(byTitle.get("QBit Paused")?.source, "arr+qbit");
    assert.equal(byTitle.get("QBit Paused")?.stateCategory, "blocked_queued");
    assert.equal(byTitle.get("QBit Paused")?.stateLabel, "En pause");
    assert.equal(byTitle.get("QBit Paused")?.timeleft, "En pause");

    assert.equal(byTitle.get("QBit Error")?.source, "arr+qbit");
    assert.equal(byTitle.get("QBit Error")?.stateCategory, "error");
    assert.equal(byTitle.get("QBit Error")?.stateLabel, "Erreur torrent");
    assert.equal(byTitle.get("QBit Error")?.timeleft, "Erreur détectée");
  });

  // Scenario 61: HLS proxy hardens subpath traversal, MediaSourceId, api_key override, and strips API key from playlists
  it("61. GET /api/jellyfin/hls rejects traversal & invalid MediaSourceId and strips API key from playlists", async () => {
    const t1 = await apiFetch("/api/jellyfin/hls/jf-1/%2e%2e%2fUsers");
    assert.equal(t1.status, 400, "Encoded ../ traversal must be rejected with 400");

    const t2 = await apiFetch("/api/jellyfin/hls/jf-1/sub%2fmain.m3u8");
    assert.equal(t2.status, 400, "Encoded slash subpath must be rejected with 400");

    const t3 = await apiFetch("/api/jellyfin/hls/jf-1/sub%5cmain.m3u8");
    assert.equal(t3.status, 400, "Encoded backslash subpath must be rejected with 400");

    const badMs = await apiFetch("/api/jellyfin/hls/jf-1/master.m3u8?MediaSourceId=../admin");
    assert.equal(badMs.status, 400, "Malformed MediaSourceId on HLS must be rejected with 400");

    const playlist = await apiFetch("/api/jellyfin/hls/jf-1/master.m3u8?MediaSourceId=src_1234&api_key=attacker");
    assert.equal(playlist.status, 200, "Valid HLS playlist request should succeed");
    const bodyText = String(playlist.json || "");
    assert.ok(!/api_key=/i.test(bodyText), "Playlist must NOT expose api_key query param");
    assert.ok(!bodyText.includes("mock-jf-key"), "Playlist must NOT expose server Jellyfin API key");
    assert.ok(!bodyText.includes("attacker"), "Client-supplied api_key must be stripped before upstream call");
  });

  // Scenario 62: Strict identity matching on /api/media/details and /api/media/tv/:id/season/:seasonNumber
  it("62. /api/media/details and TV season endpoints reject tvdbId==tmdbId collisions", async () => {
    mockState.sonarr.series = [
      {
        id: 701,
        tvdbId: 32605,
        tmdbId: 999000,
        title: "Unrelated Old Series",
        year: 1995,
        monitored: true,
        statistics: { episodeFileCount: 10, totalEpisodeCount: 10, percentOfEpisodes: 100 },
        seasons: [{ seasonNumber: 1, monitored: true, statistics: { episodeFileCount: 10, totalEpisodeCount: 10 } }],
      },
    ];

    const detailRes = await apiFetch("/api/media/details?id=tv_32605&type=tv&title=Looney%20Tunes%20Show");
    assert.equal(detailRes.status, 200);
    assert.notEqual(
      detailRes.json?.status,
      "available",
      "tvdbId==tmdbId collision must NOT mark another series available in /api/media/details"
    );

    const seasonRes = await apiFetch("/api/media/tv/32605/season/1?title=Looney%20Tunes%20Show");
    assert.ok(seasonRes.status === 200 || seasonRes.status === 404 || seasonRes.status === 502);
    if (seasonRes.status === 200 && Array.isArray(seasonRes.json?.episodes)) {
      const anyAvailable = seasonRes.json.episodes.some((ep: any) => ep.status === "available" || ep.available);
      assert.equal(anyAvailable, false, "Collision series episodes must NOT appear available");
    }
  });

  // Scenario 63: Catalog and image proxy routes reject unauthenticated requests with 401
  it("63. catalog and image proxy routes require authentication (401 without session)", async () => {
    const publicEndpoints = [
      "/api/media/discover",
      "/api/media/trending",
      "/api/media/recently-added",
      "/api/media/movies",
      "/api/media/series",
      "/api/media/search?q=dune",
      "/api/media/details?id=movie_438631&type=movie",
      "/api/media/arr-image?path=/MediaCover/1/poster.jpg&source=radarr",
      "/api/media/poster?type=movie&tmdbId=438631",
      "/api/person/123",
      "/api/collection/726871",
    ];
    for (const p of publicEndpoints) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 401, `Expected 401 without session on ${p}, got ${res.status}`);
    }
    // Login & health endpoints must stay reachable without a session
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(healthRes.status, 200);
    const authMeRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.ok(authMeRes.status === 200 || authMeRes.status === 401);
    const pubSettingsRes = await fetch(`${baseUrl}/api/settings/public`);
    assert.equal(pubSettingsRes.status, 401, "/api/settings/public intentionally requires auth");
  });

  // Scenario 64: /api/media/details rejects same-title different-year matches in Jellyfin catalog & Radarr queue
  it("64. /api/media/details rejects same-title different-year matches in Radarr queue and Jellyfin lookup", async () => {
    // Radarr queue contains the 1982 version of "The Thing" downloading
    mockState.radarr.queue = [
      {
        id: 951,
        movieId: 951,
        title: "The.Thing.1982.1080p.BluRay",
        status: "downloading",
        trackedDownloadStatus: "ok",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 500,
        downloadClient: "MockClient",
        protocol: "torrent",
        movie: { tmdbId: 1091, title: "The Thing", originalTitle: "The Thing", year: 1982 },
      },
    ];
    mockState.radarr.movies = [
      { id: 951, tmdbId: 1091, title: "The Thing", originalTitle: "The Thing", year: 1982, hasFile: true, monitored: true },
    ];

    // Querying the 2011 remake (different tmdbId & year) must NOT inherit 'downloading' or 'available'
    const remakeRes = await apiFetch("/api/media/details?id=movie_60935&type=movie&title=The%20Thing");
    assert.equal(remakeRes.status, 200);
    assert.notEqual(remakeRes.json?.status, "downloading", "1982 queue item must NOT match 2011 remake by title");
    assert.notEqual(remakeRes.json?.status, "available", "1982 movie must NOT match 2011 remake by title");
  });

  // Scenario 65: Movie absent from SQLite but present in Radarr queue still reports 'downloading' in /api/media/details
  it("65. /api/media/details still calls Radarr and reports 'downloading' for a movie absent from SQLite", async () => {
    mockState.radarr.queue = [
      {
        id: 961,
        movieId: 961,
        title: "Missing.From.SQLite.2025.1080p",
        status: "downloading",
        trackedDownloadStatus: "ok",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 400,
        downloadClient: "MockClient",
        protocol: "torrent",
        movie: { tmdbId: 888777, title: "Missing From SQLite", originalTitle: "Missing From SQLite", year: 2025 },
      },
    ];
    const res = await apiFetch("/api/media/details?id=movie_888777&type=movie&title=Missing%20From%20SQLite");
    assert.equal(res.status, 200);
    assert.equal(res.json?.status, "downloading", "Movie in Radarr queue must report 'downloading' even when absent from SQLite");
    assert.equal(res.json?.progress, 60);
  });

  // Scenario 66: GET /api/downloads generates safe Radarr & Sonarr deep links (including reverse-proxy subpaths)
  it("66. GET /api/downloads builds validated Radarr & Sonarr externalUrl preserving subpaths", async () => {
    const prevSettings = (await apiFetch("/api/settings")).json || {};
    await apiFetch("/api/settings", {
      method: "POST",
      body: JSON.stringify({
        radarrUrl: `${radarrMock.url}/radarr/`,
        sonarrUrl: `${sonarrMock.url}/sonarr/`,
      }),
    });

    mockState.radarr.queue = [
      {
        id: 971,
        movieId: 42,
        title: "Subpath.Movie.2025",
        status: "warning",
        trackedDownloadStatus: "warning",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 1000,
        movie: { id: 42, tmdbId: 539, title: "Psycho", titleSlug: "psycho-1960", images: [] },
      },
      {
        id: 972,
        movieId: 43,
        title: "Bad.Slug.Movie",
        status: "warning",
        trackedDownloadStatus: "warning",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 1000,
        movie: { id: 43, tmdbId: 999, title: "Bad Slug", titleSlug: "../../admin?x=1", images: [] },
      },
    ];
    mockState.sonarr.queue = [
      {
        id: 981,
        seriesId: 77,
        title: "Subpath.Series.S01E01",
        status: "warning",
        trackedDownloadStatus: "warning",
        trackedDownloadState: "downloading",
        size: 1000,
        sizeleft: 1000,
        series: { id: 77, tvdbId: 73545, title: "Battlestar Galactica", titleSlug: "battlestar-galactica-2004", images: [] },
      },
    ];

    try {
      const res = await apiFetch("/api/downloads");
      assert.equal(res.status, 200);
      const list = res.json?.downloads || [];
      const movieItem = list.find((d: any) => d.title === "Psycho");
      const badSlugItem = list.find((d: any) => d.title === "Bad Slug");
      const tvItem = list.find((d: any) => d.title === "Battlestar Galactica");

      assert.equal(movieItem?.externalUrl, `${radarrMock.url}/radarr/movie/psycho-1960`);
      assert.ok(!movieItem?.externalUrl.includes("//movie"), "Must not emit double slash on subpath");

      assert.equal(badSlugItem?.externalUrl, `${radarrMock.url}/radarr/movie/999`, "Unsafe slug must be rejected and fall back to numeric tmdbId");

      assert.equal(tvItem?.seriesId, 77);
      assert.equal(tvItem?.externalUrl, `${sonarrMock.url}/sonarr/series/battlestar-galactica-2004`);
      assert.ok(!tvItem?.externalUrl.includes("//series"), "Must not emit double slash on Sonarr subpath");
    } finally {
      await apiFetch("/api/settings", {
        method: "POST",
        body: JSON.stringify({
          radarrUrl: prevSettings.radarrUrl || radarrMock.url,
          sonarrUrl: prevSettings.sonarrUrl || sonarrMock.url,
        }),
      });
    }
  });
});
