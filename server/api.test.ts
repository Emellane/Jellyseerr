import { describe, it } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import initSqlJs from "sql.js";
import {
  dbFindMoviesByTmdbId,
  dbFindSeriesByTmdbId,
  dbFindSeriesByTvdbId,
  dbGetMovies,
  dbGetSeries,
  dbGetUserFollows,
  dbUpsertUserFollow,
  dbDeleteUserFollow,
} from "./db";
import { requestWithTimeout } from "./clients/http";
import { resolveArrImageUrl, sanitizeArrImageUrl, buildArrImageProxyUrl, createJellyfinClient } from "./clients/index";
import {
  SECRET_MASK,
  maskSettingsSecrets,
  mergeSettingsSafely,
  paginateArray,
  apiVersionMiddleware,
  csrfOriginCheckMiddleware,
  sendApiError,
  validateBody,
  loginSchema,
  settingsPatchSchema,
  updateRequestSchema,
  createRequestSchema,
  createUserSchema,
  upsertFollowSchema,
  isSameServerOrigin,
  shouldReplaceJellyfinApiKey,
  classifyJellyfinAuthError,
  pruneExpiringMap,
  nextEntityId,
} from "./api";
import type { AppSettings } from "../src/types";

function createMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let jsonBody: any = null;
  const res: any = {
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
    },
    getHeader(name: string) {
      return headers.get(name.toLowerCase());
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: any) {
      jsonBody = body;
      return res;
    },
    get _status() {
      return statusCode;
    },
    get _body() {
      return jsonBody;
    },
    get _headers() {
      return headers;
    },
  };
  return res;
}

const baseSettings: AppSettings = {
  radarrUrl: "http://localhost:7878",
  radarrApiKey: "radarr-secret-123",
  radarrEnabled: true,
  sonarrUrl: "http://localhost:8989",
  sonarrApiKey: "sonarr-secret-456",
  sonarrEnabled: true,
  jellyfinUrl: "http://localhost:8096",
  jellyfinApiKey: "",
  jellyfinEnabled: true,
  qbittorrentUrl: "http://localhost:8080",
  qbittorrentUsername: "",
  qbittorrentPassword: "qbt_supersecretapikey",
  qbittorrentEnabled: true,
  autoApproveMovies: false,
  autoApproveTV: false,
  tmdbApiKey: "tmdb-secret-789",
};

describe("maskSettingsSecrets & mergeSettingsSafely", () => {
  it("masks non-empty secrets and preserves public qbt_ prefix", () => {
    const masked = maskSettingsSecrets(baseSettings);
    assert.equal(masked.radarrApiKey, SECRET_MASK);
    assert.equal(masked.sonarrApiKey, SECRET_MASK);
    assert.equal(masked.tmdbApiKey, SECRET_MASK);
    assert.equal(masked.jellyfinApiKey, "");
    assert.equal(masked.qbittorrentPassword, `qbt_${SECRET_MASK}`);
  });

  it("preserves stored secrets when masked placeholder is submitted", () => {
    const merged = mergeSettingsSafely(baseSettings, {
      radarrApiKey: SECRET_MASK,
      qbittorrentPassword: `qbt_${SECRET_MASK}`,
      sonarrApiKey: "new-sonarr-secret",
      autoApproveMovies: true,
    });
    assert.equal(merged.radarrApiKey, "radarr-secret-123");
    assert.equal(merged.qbittorrentPassword, "qbt_supersecretapikey");
    assert.equal(merged.sonarrApiKey, "new-sonarr-secret");
    assert.equal(merged.autoApproveMovies, true);
  });

  it("allows intentionally clearing a stored secret with empty string", () => {
    const merged = mergeSettingsSafely(baseSettings, {
      radarrApiKey: "",
    });
    assert.equal(merged.radarrApiKey, "");
    assert.equal(merged.sonarrApiKey, "sonarr-secret-456");
  });
});

describe("Zod schemas validation", () => {
  it("rejects non-HTTP(S) and malformed service URLs and accepts http/https/empty", () => {
    assert.equal(settingsPatchSchema.safeParse({ radarrUrl: "http://192.168.1.10:7878" }).success, true);
    assert.equal(settingsPatchSchema.safeParse({ jellyfinUrl: "https://media.example.com" }).success, true);
    assert.equal(settingsPatchSchema.safeParse({ sonarrUrl: "" }).success, true);
    assert.equal(settingsPatchSchema.safeParse({ radarrUrl: "file:///etc/passwd" }).success, false);
    assert.equal(settingsPatchSchema.safeParse({ qbittorrentUrl: "javascript:alert(1)" }).success, false);
    assert.equal(settingsPatchSchema.safeParse({ radarrUrl: "http://foo bar" }).success, false);
    assert.equal(settingsPatchSchema.safeParse({ jellyfinUrl: "http:///" }).success, false);
    assert.equal(settingsPatchSchema.safeParse({ sonarrUrl: "https://:8080" }).success, false);
    assert.equal(loginSchema.safeParse({ username: "admin", jellyfinUrl: "file:///etc/passwd" }).success, false);
    assert.equal(loginSchema.safeParse({ username: "admin", jellyfinUrl: "http://192.168.1.11:8096" }).success, true);
  });

  it("strips unknown keys in settingsPatchSchema", () => {
    const parsed = settingsPatchSchema.safeParse({ autoApproveMovies: true, evilField: "hack" });
    assert.equal(parsed.success, true);
    if (parsed.success) {
      assert.equal("evilField" in parsed.data, false);
    }
  });

  it("enforces valid season status enum in updateRequestSchema", () => {
    assert.equal(
      updateRequestSchema.safeParse({
        status: "approved",
        seasons: [{ seasonNumber: 1, status: "approved", episodeCount: 10 }],
      }).success,
      true
    );
    assert.equal(
      updateRequestSchema.safeParse({
        seasons: [{ seasonNumber: 1, status: "not_a_real_status" }],
      }).success,
      false
    );
  });

  it("requires mediaId or tmdbId in createRequestSchema", () => {
    assert.equal(createRequestSchema.safeParse({ type: "movie" }).success, false);
    assert.equal(createRequestSchema.safeParse({ type: "movie", tmdbId: 603, title: "Matrix" }).success, true);
  });

  it("validates email and role in createUserSchema", () => {
    assert.equal(
      createUserSchema.safeParse({ username: "Alice", email: "alice@example.com", role: "user" }).success,
      true
    );
    assert.equal(
      createUserSchema.safeParse({ username: "Bob", email: "not-an-email", role: "user" }).success,
      false
    );
    assert.equal(
      createUserSchema.safeParse({ username: "Eve", email: "eve@example.com", role: "superadmin" }).success,
      false
    );
  });
});

describe("paginateArray", () => {
  const sample = Array.from({ length: 25 }, (_, i) => i + 1);

  it("paginates slices and computes metadata accurately", () => {
    const p1 = paginateArray(sample, { page: "1", pageSize: "10" });
    assert.equal(p1.items.length, 10);
    assert.equal(p1.total, 25);
    assert.equal(p1.totalPages, 3);
    assert.equal(p1.hasMore, true);

    const p3 = paginateArray(sample, { page: "3", pageSize: "10" });
    assert.deepEqual(p3.items, [21, 22, 23, 24, 25]);
    assert.equal(p3.hasMore, false);
  });

  it("clamps invalid page and oversized pageSize", () => {
    const res = paginateArray(sample, { page: "-5", pageSize: "999" }, 10, 20);
    assert.equal(res.page, 1);
    assert.equal(res.pageSize, 20);
    assert.equal(res.items.length, 20);
  });
});

describe("apiVersionMiddleware & sendApiError", () => {
  it("rewrites /api/v1/* to /api/* without deprecation warning", () => {
    const req: any = { url: "/api/v1/requests?status=pending" };
    const res = createMockRes();
    let called = false;
    apiVersionMiddleware(req, res, () => {
      called = true;
    });
    assert.equal(called, true);
    assert.equal(req.url, "/api/requests?status=pending");
    assert.equal(res.getHeader("X-API-Version"), "1");
    assert.equal(res.getHeader("X-API-Deprecation-Warning"), undefined);
  });

  it("adds deprecation warning header on unversioned /api/* alias", () => {
    const req: any = { url: "/api/health" };
    const res = createMockRes();
    apiVersionMiddleware(req, res, () => {});
    assert.equal(req.url, "/api/health");
    assert.equal(res.getHeader("X-API-Version"), "1");
    assert.ok(res.getHeader("X-API-Deprecation-Warning"));
  });

  it("returns uniform error payload including requestId", () => {
    const res = createMockRes();
    res.setHeader("X-Request-Id", "req-test-123");
    sendApiError(res, 409, "REQUEST_CONFLICT", "Doublon détecté.", [{ field: "mediaId", message: "Existe déjà" }]);
    assert.equal(res._status, 409);
    assert.deepEqual(res._body, {
      error: {
        code: "REQUEST_CONFLICT",
        message: "Doublon détecté.",
        details: [{ field: "mediaId", message: "Existe déjà" }],
        requestId: "req-test-123",
      },
    });
  });

  it("sends uniform 400 VALIDATION_ERROR with details via validateBody", () => {
    const res = createMockRes();
    const out = validateBody(createUserSchema, { username: "", email: "bad", role: "nope" }, res);
    assert.equal(out, null);
    assert.equal(res._status, 400);
    assert.equal(res._body.error.code, "VALIDATION_ERROR");
    assert.ok(Array.isArray(res._body.error.details) && res._body.error.details.length >= 2);
  });
});

describe("Jellyfin auth & playback policy helpers", () => {
  it("matches server origins normalizing default ports, case, and trailing slashes", () => {
    assert.equal(isSameServerOrigin("http://192.168.1.11:8096/", "HTTP://192.168.1.11:8096"), true);
    assert.equal(isSameServerOrigin("http://media.local:80", "http://media.local"), true);
    assert.equal(isSameServerOrigin("https://media.local:443/jf/", "https://media.local/jf"), true);
    assert.equal(isSameServerOrigin("http://192.168.1.11:8096", "https://evil.example.com"), false);
  });

  it("never replaces key for non-admin, mismatched URL, valid key, or 403", () => {
    assert.equal(
      shouldReplaceJellyfinApiKey({
        isAdmin: false,
        existingUrl: "http://192.168.1.11:8096",
        targetUrl: "http://192.168.1.11:8096",
        existingKey: "old-key",
        existingKeyCheckStatus: 401,
      }),
      false
    );
    assert.equal(
      shouldReplaceJellyfinApiKey({
        isAdmin: true,
        existingUrl: "http://192.168.1.11:8096",
        targetUrl: "https://evil.example.com",
        existingKey: "old-key",
        existingKeyCheckStatus: 401,
      }),
      false
    );
    assert.equal(
      shouldReplaceJellyfinApiKey({
        isAdmin: true,
        existingUrl: "http://192.168.1.11:8096",
        targetUrl: "http://192.168.1.11:8096",
        existingKey: "valid-key",
        existingKeyCheckStatus: 200,
      }),
      false
    );
    assert.equal(
      shouldReplaceJellyfinApiKey({
        isAdmin: true,
        existingUrl: "http://192.168.1.11:8096",
        targetUrl: "http://192.168.1.11:8096",
        existingKey: "scoped-key",
        existingKeyCheckStatus: 403,
      }),
      false
    );
  });

  it("replaces key for admin on same origin when empty or 401", () => {
    assert.equal(
      shouldReplaceJellyfinApiKey({
        isAdmin: true,
        existingUrl: "",
        targetUrl: "http://192.168.1.11:8096",
        existingKey: "",
        existingKeyCheckStatus: null,
      }),
      true
    );
    assert.equal(
      shouldReplaceJellyfinApiKey({
        isAdmin: true,
        existingUrl: "http://192.168.1.11:8096",
        targetUrl: "http://192.168.1.11:8096",
        existingKey: "expired-key",
        existingKeyCheckStatus: 401,
      }),
      true
    );
  });

  it("maps Jellyfin 401 and 403 to distinct 502 error codes", () => {
    const e401 = classifyJellyfinAuthError(401);
    assert.equal(e401.httpStatus, 502);
    assert.equal(e401.code, "JELLYFIN_AUTH_EXPIRED");

    const e403 = classifyJellyfinAuthError(403);
    assert.equal(e403.httpStatus, 502);
    assert.equal(e403.code, "JELLYFIN_ACCESS_DENIED");

    const e500 = classifyJellyfinAuthError(500);
    assert.equal(e500.httpStatus, 502);
    assert.equal(e500.code, "UPSTREAM_ERROR");
  });
});

describe("requestWithTimeout body timeout", () => {
  it("aborts when the upstream sends headers then stalls the response body", async () => {
    const sockets = new Set<import("node:net").Socket>();
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write('{"partial":');
      // Deliberately never end the response body.
    });
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const port = address.port;

    try {
      const startedAt = Date.now();
      const result = await Promise.race([
        requestWithTimeout(`http://127.0.0.1:${port}/stall`, { timeoutMs: 150, retries: 0 }),
        new Promise<any>((resolve) => setTimeout(() => resolve({ hung: true }), 1500)),
      ]);
      const elapsed = Date.now() - startedAt;

      assert.equal((result as any).hung, undefined, "request must not hang when the body never ends");
      assert.equal((result as any).ok, false);
      assert.match(String((result as any).error), /timed out/i);
      assert.ok(elapsed < 1200, `timeout should fire near 150ms, took ${elapsed}ms`);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("updateAndRescheduleJob cron validation", () => {
  it("rejects a node-cron-incompatible expression without updating the DB or stopping the existing schedule", async () => {
    const fs = await import("node:fs");
    const os = await import("node:os");
    const path = await import("node:path");
    const { pathToFileURL } = await import("node:url");
    const { createRequire } = await import("node:module");
    const { spawnSync } = await import("node:child_process");

    const repoRoot = process.cwd();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jellyseerr-cron-test-"));
    const req = createRequire(import.meta.url);
    const tsxUrl = pathToFileURL(req.resolve("tsx")).href;
    const cronUrl = pathToFileURL(req.resolve("node-cron")).href;
    const jobsUrl = pathToFileURL(path.join(repoRoot, "server", "jobs.ts")).href;
    const dbUrl = pathToFileURL(path.join(repoRoot, "server", "db.ts")).href;

    const childScript = `
      import assert from "node:assert/strict";
      const cronMod = await import(${JSON.stringify(cronUrl)});
      const getTasks = cronMod.getTasks || cronMod.default?.getTasks;
      const jobs = await import(${JSON.stringify(jobsUrl)});
      const dbMod = await import(${JSON.stringify(dbUrl)});
      let sqlite = null;
      let exitCode = 0;
      try {
        await jobs.initJobsScheduler();
        sqlite = await dbMod.getSQLiteDB();
        const before = dbMod.dbGetJobById(sqlite, "jellyfin_recent_scan");
        assert.equal(before?.cron, "*/5 * * * *");

        await assert.rejects(
          () => jobs.updateAndRescheduleJob("jellyfin_recent_scan", "5/10 * * * *"),
          /Expression cron invalide/
        );

        const after = dbMod.dbGetJobById(sqlite, "jellyfin_recent_scan");
        assert.equal(after?.cron, "*/5 * * * *", "DB cron must stay unchanged after a rejected expression");

        const tasks = getTasks();
        const stopped = [...tasks.values()].filter((t) => t.getStatus?.() === "stopped");
        assert.equal(stopped.length, 0, "previous scheduled task must not be stopped by a rejected expression");

        const updated = await jobs.updateAndRescheduleJob("jellyfin_recent_scan", "*/10 * * * *");
        assert.equal(updated.cron, "*/10 * * * *");
      } catch (err) {
        console.error(err);
        exitCode = 1;
      } finally {
        try {
          for (const task of getTasks().values()) task.destroy?.();
        } catch {}
        try {
          if (sqlite) dbMod.flushSQLiteDB(sqlite, true);
        } catch {}
        process.exit(exitCode);
      }
    `;

    try {
      const result = spawnSync(
        process.execPath,
        ["--import", tsxUrl, "--input-type=module", "-e", childScript],
        { cwd: tmp, encoding: "utf8", timeout: 15_000 }
      );
      assert.equal(
        result.status,
        0,
        `Isolated cron test failed (status=${result.status}):\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`
      );
      assert.ok(fs.existsSync(path.join(tmp, "data", "jellyseerr.sqlite")), "Test must use temp DB inside tmp");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("requestWithTimeout retry policy", () => {
  it("does not replay non-idempotent requests by default but still retries idempotent ones", async () => {
    const hits: Record<string, number> = {};
    const server = http.createServer((req, res) => {
      const key = `${req.method} ${req.url}`;
      hits[key] = (hits[key] || 0) + 1;
      if (hits[key] === 1) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "transient" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;

    try {
      const postRes = await requestWithTimeout(`${base}/post`, { method: "POST", body: { a: 1 } });
      assert.equal(postRes.ok, false);
      assert.equal(hits["POST /post"], 1, "POST must not be replayed after a 5xx");

      const getRes = await requestWithTimeout(`${base}/get`);
      assert.equal(getRes.ok, true);
      assert.equal(hits["GET /get"], 2, "GET should still retry after a 5xx");

      const explicitPost = await requestWithTimeout(`${base}/post-explicit`, { method: "POST", body: {}, retries: 1 });
      assert.equal(explicitPost.ok, true);
      assert.equal(hits["POST /post-explicit"], 2, "explicit retries must remain honored");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("Arr image URL sanitization", () => {
  it("builds same-origin proxy URLs and never exposes an API key", () => {
    const proxied = resolveArrImageUrl(
      [{ coverType: "poster", url: "/MediaCover/12/poster.jpg" }],
      "poster",
      "radarr"
    );
    assert.equal(
      proxied,
      `/api/media/arr-image?${new URLSearchParams({ source: "radarr", path: "/MediaCover/12/poster.jpg" }).toString()}`
    );
    assert.equal(proxied.includes("apikey"), false);

    const legacy = sanitizeArrImageUrl("http://192.168.1.50:7878/MediaCover/12/poster.jpg?apikey=super-secret");
    assert.equal(legacy.includes("super-secret"), false);
    assert.equal(legacy.includes("apikey"), false);
    assert.match(legacy, /^\/api\/media\/arr-image\?path=/);

    const absoluteWithKey = resolveArrImageUrl(
      [{ coverType: "poster", url: "http://radarr:7878/MediaCover/1/poster.jpg?apikey=secret" }],
      "poster",
      "radarr"
    );
    assert.equal(absoluteWithKey.includes("secret"), false);
    assert.equal(sanitizeArrImageUrl("https://image.tmdb.org/t/p/w500/abc.jpg"), "https://image.tmdb.org/t/p/w500/abc.jpg");

    assert.equal(buildArrImageProxyUrl("/MediaCover/../api/v3/system", "radarr"), "");
    assert.equal(buildArrImageProxyUrl("/api/v3/movie", "radarr"), "");
  });
});

describe("Jellyfin getLibraries", () => {
  it("does not fall back to /Items when /Library/MediaFolders fails", async () => {
    const hits: string[] = [];
    const server = http.createServer((req, res) => {
      const path = req.url || "";
      hits.push(path);
      if (path.startsWith("/Library/MediaFolders")) {
        res.writeHead(503, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "unavailable" }));
      }
      if (path.startsWith("/Items")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ Items: [{ Id: "movie-1", Name: "A movie", Type: "Movie" }] }));
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    try {
      const addr = server.address() as any;
      const client = createJellyfinClient({
        jellyfinUrl: `http://127.0.0.1:${addr.port}`,
        jellyfinApiKey: "test-key",
        jellyfinEnabled: true,
      } as any);
      assert.ok(client, "client should be created");
      const result = await client!.getLibraries();
      assert.equal(result.ok, false);
      assert.equal(hits.some((h) => h.startsWith("/Items")), false, "must not query /Items as a library fallback");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("Jellyfin getEpisodesForSeries", () => {
  const startMockJellyfin = async () => {
    const series = [
      { Id: "office-uk", Name: "The Office", Type: "Series", ProviderIds: { Tmdb: "52693" } },
      { Id: "office-us", Name: "The Office", Type: "Series", ProviderIds: { Tmdb: "2316" } },
    ];
    const episodesByParent: Record<string, any[]> = {
      "office-uk": Array.from({ length: 6 }, (_, i) => ({ Id: `uk-s1-${i}`, ParentIndexNumber: 1 })),
      "office-us": Array.from({ length: 20 }, (_, i) => ({ Id: `us-s1-${i}`, ParentIndexNumber: 1 })),
    };
    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const send = (body: any) => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url.pathname !== "/Items") {
        res.writeHead(404);
        return res.end();
      }
      if ((url.searchParams.get("includeItemTypes") || "") === "Series") {
        const limit = Number(url.searchParams.get("limit") || "100");
        const term = (url.searchParams.get("searchTerm") || "").toLowerCase();
        // Jellyfin only returns ProviderIds when they are requested in `fields`.
        const fields = url.searchParams.get("fields") || "";
        const items = series
          .filter((s) => s.Name.toLowerCase().includes(term))
          .slice(0, limit)
          .map((s) => (fields.includes("ProviderIds") ? s : { Id: s.Id, Name: s.Name, Type: s.Type }));
        return send({ Items: items });
      }
      return send({ Items: episodesByParent[url.searchParams.get("parentId") || ""] || [] });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address() as any;
    const client = createJellyfinClient({
      jellyfinUrl: `http://127.0.0.1:${addr.port}`,
      jellyfinApiKey: "test-key",
      jellyfinEnabled: true,
    } as any);
    assert.ok(client, "client should be created");
    return { server, client: client! };
  };

  it("selects the series matching the requested TMDB id when several share the title", async () => {
    const { server, client } = await startMockJellyfin();
    try {
      const counts = await client.getEpisodesForSeries("The Office", "2316");
      assert.deepEqual(counts, { 1: 20 }, "must count the episodes of the TMDB 2316 series, not the first same-named series");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("falls back to the first result when no candidate carries the requested TMDB id", async () => {
    const { server, client } = await startMockJellyfin();
    try {
      assert.deepEqual(await client.getEpisodesForSeries("The Office", "999999"), { 1: 6 });
      assert.deepEqual(await client.getEpisodesForSeries("The Office"), { 1: 6 });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("pruneExpiringMap", () => {
  it("evicts expired entries and caps the map to the newest entries", () => {
    const now = 10_000;
    const map = new Map<string, { ts: number; value: string }>([
      ["expired", { ts: now - 5_000, value: "old" }],
      ["a", { ts: now - 400, value: "a" }],
      ["b", { ts: now - 300, value: "b" }],
      ["c", { ts: now - 200, value: "c" }],
      ["d", { ts: now - 100, value: "d" }],
    ]);
    pruneExpiringMap(map, 1_000, 2, now);
    assert.deepEqual(Array.from(map.keys()).sort(), ["c", "d"]);
    assert.equal(map.has("expired"), false);

    pruneExpiringMap(map, 1_000, 10, now);
    assert.equal(map.size, 2, "entries within ttl are kept when under the cap");
  });
});

describe("nextEntityId", () => {
  it("never collides for entities created in the same millisecond", () => {
    const now = 1_700_000_000_000;
    const ids = Array.from({ length: 50 }, () => nextEntityId("log_", now));
    assert.equal(new Set(ids).size, ids.length);
    for (const id of ids) {
      assert.ok(id.startsWith(`log_${now}_`), `unexpected id format: ${id}`);
    }
    assert.ok(nextEntityId("req_", now).startsWith(`req_${now}_`));
    assert.ok(nextEntityId("user_", now).startsWith(`user_${now}_`));
  });
});

describe("csrfOriginCheckMiddleware", () => {
  const invoke = (opts: {
    method?: string;
    origin?: string;
    host?: string;
    forwardedHost?: string;
    trustProxy?: boolean;
  }) => {
    let nextCalled = false;
    let statusCode = 0;
    let body: any = null;
    const headers: Record<string, string> = {};
    if (opts.origin !== undefined) headers.origin = opts.origin;
    if (opts.host !== undefined) headers.host = opts.host;
    if (opts.forwardedHost !== undefined) headers["x-forwarded-host"] = opts.forwardedHost;

    const req: any = {
      method: opts.method || "POST",
      headers,
      requestId: "req-csrf-test",
      app: { get: (k: string) => (k === "trust proxy" ? Boolean(opts.trustProxy) : undefined) },
    };
    const res: any = {
      getHeader() {
        return undefined;
      },
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: any) {
        body = payload;
        return this;
      },
    };
    csrfOriginCheckMiddleware(req, res, () => {
      nextCalled = true;
    });
    return { nextCalled, statusCode, body };
  };

  it("allows same origin and absent Origin header", () => {
    assert.equal(invoke({ origin: "http://localhost:5050", host: "localhost:5050" }).nextCalled, true);
    assert.equal(invoke({ host: "localhost:5050" }).nextCalled, true);
    assert.equal(invoke({ method: "GET", origin: "https://evil.example", host: "localhost:5050" }).nextCalled, true);
  });

  it("rejects foreign origin and Origin 'null' with 403", () => {
    const foreign = invoke({ origin: "https://evil.example", host: "media.example.com" });
    assert.equal(foreign.nextCalled, false);
    assert.equal(foreign.statusCode, 403);
    assert.equal(foreign.body?.error?.code, "FORBIDDEN");

    const nullOrigin = invoke({ origin: "null", host: "media.example.com" });
    assert.equal(nullOrigin.nextCalled, false);
    assert.equal(nullOrigin.statusCode, 403);
  });

  it("ignores X-Forwarded-Host without trust proxy and honors it when trust proxy is enabled", () => {
    const untrusted = invoke({
      origin: "https://media.example.com",
      host: "127.0.0.1:5050",
      forwardedHost: "media.example.com",
      trustProxy: false,
    });
    assert.equal(untrusted.nextCalled, false);
    assert.equal(untrusted.statusCode, 403);

    const trusted = invoke({
      origin: "https://media.example.com",
      host: "127.0.0.1:5050",
      forwardedHost: "media.example.com",
      trustProxy: true,
    });
    assert.equal(trusted.nextCalled, true);
  });

  it("allows Vite dev loopback origin outside production and blocks it in production", () => {
    const prevEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "development";
      const dev = invoke({ origin: "http://localhost:5173", host: "localhost:3000" });
      assert.equal(dev.nextCalled, true);

      process.env.NODE_ENV = "production";
      const prod = invoke({ origin: "http://localhost:5173", host: "localhost:3000" });
      assert.equal(prod.nextCalled, false);
      assert.equal(prod.statusCode, 403);
    } finally {
      process.env.NODE_ENV = prevEnv;
    }
  });
});

describe("SQLite indexed lookup helpers (dbFind*)", () => {
  const createSeededDb = async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(`
      CREATE TABLE movies (id TEXT PRIMARY KEY, tmdb_id TEXT, imdb_id TEXT, jellyfin_id TEXT, radarr_id TEXT, title TEXT NOT NULL, overview TEXT, release_date TEXT, rating REAL, genres TEXT, poster_url TEXT, backdrop_url TEXT, cast TEXT, creator TEXT, status TEXT, progress INTEGER, updated_at TEXT, library_id TEXT);
      CREATE TABLE series (id TEXT PRIMARY KEY, tmdb_id TEXT, tvdb_id TEXT, jellyfin_id TEXT, sonarr_id TEXT, title TEXT NOT NULL, overview TEXT, release_date TEXT, rating REAL, genres TEXT, poster_url TEXT, backdrop_url TEXT, cast TEXT, creator TEXT, status TEXT, progress INTEGER, seasons TEXT, auto_request_new_seasons INTEGER, updated_at TEXT, library_id TEXT);
      CREATE INDEX idx_movies_tmdb ON movies(tmdb_id);
      CREATE INDEX idx_series_tmdb ON series(tmdb_id);
      CREATE INDEX idx_series_tvdb ON series(tvdb_id);
    `);
    const now = "2026-01-01T00:00:00.000Z";
    // Duplicate movie rows sharing tmdb_id=438631 (radarr approved vs jellyfin available)
    db.run("INSERT INTO movies VALUES ('radarr_1','438631',NULL,NULL,'1','Dune','ov','2021-09-15',8.0,'[]','','','[]','','approved',0,?,NULL)", [now]);
    db.run("INSERT INTO movies VALUES ('jellyfin_1','438631',NULL,'jf-dune',NULL,'Dune','ov','2021-09-15',8.0,'[]','','','[]','','available',100,?,NULL)", [now]);
    db.run("INSERT INTO movies VALUES ('jellyfin_2','157336',NULL,'jf-inter',NULL,'Interstellar','ov','2014-11-05',8.4,'[]','','','[]','','available',100,?,NULL)", [now]);

    // Series where tvdb_id collides with another series' tmdb_id (32605)
    db.run("INSERT INTO series VALUES ('jf_s1','32605','11111','jf-32605',NULL,'Looney Tunes Show','ov','2011-05-03',7.5,'[]','','','[]','','available',100,'[]',0,?,NULL)", [now]);
    db.run("INSERT INTO series VALUES ('jf_s2','999000','32605','jf-other',NULL,'Other Series','ov','1995-01-01',6.0,'[]','','','[]','','available',100,'[]',0,?,NULL)", [now]);
    return db;
  };

  it("matches full-scan results and deduplicates duplicate TMDB rows preferring available", async () => {
    const db = await createSeededDb();
    try {
      const viaIndex = dbFindMoviesByTmdbId(db, "438631");
      const viaFull = dbGetMovies(db, 100, 0).filter((m) => String(m.tmdbId) === "438631");
      assert.equal(viaIndex.length, 1);
      assert.equal(viaIndex[0].status, "available");
      assert.deepEqual(viaIndex, viaFull);
    } finally {
      db.close();
    }
  });

  it("returns empty array for missing or non-numeric identifiers", async () => {
    const db = await createSeededDb();
    try {
      assert.deepEqual(dbFindMoviesByTmdbId(db, "9999999"), []);
      assert.deepEqual(dbFindMoviesByTmdbId(db, "not-a-number"), []);
      assert.deepEqual(dbFindSeriesByTmdbId(db, ""), []);
      assert.deepEqual(dbFindSeriesByTvdbId(db, "abc"), []);
    } finally {
      db.close();
    }
  });

  it("keeps tmdb_id and tvdb_id lookups strictly separated on colliding IDs", async () => {
    const db = await createSeededDb();
    try {
      const byTmdb = dbFindSeriesByTmdbId(db, "32605");
      assert.equal(byTmdb.length, 1);
      assert.equal(byTmdb[0].title, "Looney Tunes Show");
      assert.deepEqual(byTmdb, dbGetSeries(db, 100, 0).filter((s) => String(s.tmdbId) === "32605"));

      const byTvdb = dbFindSeriesByTvdbId(db, "32605");
      assert.equal(byTvdb.length, 1);
      assert.equal(byTvdb[0].title, "Other Series");
    } finally {
      db.close();
    }
  });
});

describe("user_follows SQLite helpers & upsertFollowSchema", () => {
  const createFollowsDb = async () => {
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(`
      CREATE TABLE user_follows (
        user_id TEXT NOT NULL,
        follow_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        name TEXT NOT NULL,
        image_url TEXT,
        meta_json TEXT,
        added_at TEXT NOT NULL,
        PRIMARY KEY (user_id, follow_type, target_id)
      );
      CREATE INDEX idx_follows_user ON user_follows(user_id, follow_type, added_at DESC);
    `);
    return db;
  };

  it("upserts, filters by type, isolates users, and deletes cleanly", async () => {
    const db = await createFollowsDb();
    try {
      dbUpsertUserFollow(db, "user-a", {
        followType: "person",
        targetId: 287,
        name: "Brad Pitt",
        imageUrl: "https://image.tmdb.org/t/p/w185/brad.jpg",
      });
      dbUpsertUserFollow(db, "user-a", {
        followType: "network",
        targetId: 213,
        name: "Netflix",
        meta: { mediaType: "tv" },
      });
      dbUpsertUserFollow(db, "user-b", {
        followType: "studio",
        targetId: 420,
        name: "Marvel Studios",
      });

      // User isolation
      const userAAll = dbGetUserFollows(db, "user-a");
      assert.equal(userAAll.length, 2);
      const userBAll = dbGetUserFollows(db, "user-b");
      assert.equal(userBAll.length, 1);
      assert.equal(userBAll[0].name, "Marvel Studios");

      // Filter by type
      const userANetworks = dbGetUserFollows(db, "user-a", "network");
      assert.equal(userANetworks.length, 1);
      assert.equal(userANetworks[0].targetId, "213");
      assert.deepEqual(userANetworks[0].meta, { mediaType: "tv" });

      // Update preserves existing imageUrl when omitted
      dbUpsertUserFollow(db, "user-a", {
        followType: "person",
        targetId: 287,
        name: "Brad Pitt (Updated)",
        imageUrl: null,
      });
      const updatedPerson = dbGetUserFollows(db, "user-a", "person")[0];
      assert.equal(updatedPerson.name, "Brad Pitt (Updated)");
      assert.equal(updatedPerson.imageUrl, "https://image.tmdb.org/t/p/w185/brad.jpg");

      // Delete invalid type returns false
      assert.equal(dbDeleteUserFollow(db, "user-a", "invalid", "287"), false);
      // Delete valid item only affects target user
      assert.equal(dbDeleteUserFollow(db, "user-a", "person", "287"), true);
      assert.equal(dbGetUserFollows(db, "user-a").length, 1);
      assert.equal(dbGetUserFollows(db, "user-b").length, 1);
    } finally {
      db.close();
    }
  });

  it("validates upsertFollowSchema strictly", () => {
    const valid = upsertFollowSchema.safeParse({
      followType: "network",
      targetId: 213,
      name: "Netflix",
      meta: { mediaType: "tv" },
    });
    assert.equal(valid.success, true);

    const badType = upsertFollowSchema.safeParse({
      followType: "playlist",
      targetId: "1",
      name: "Nope",
    });
    assert.equal(badType.success, false);

    const emptyName = upsertFollowSchema.safeParse({
      followType: "studio",
      targetId: "420",
      name: "   ",
    });
    assert.equal(emptyName.success, false);

    const oversizedMeta = upsertFollowSchema.safeParse({
      followType: "genre",
      targetId: 28,
      name: "Action",
      meta: { blob: "x".repeat(5000) },
    });
    assert.equal(oversizedMeta.success, false);
  });
});
