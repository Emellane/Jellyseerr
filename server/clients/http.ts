/**
 * Base HTTP Fetcher with Timeout, Retries, and Error Handling
 * Used by Jellyfin, Radarr, and Sonarr API clients.
 */

export interface HttpRequestOptions {
  headers?: Record<string, string>;
  method?: string;
  body?: any;
  timeoutMs?: number;
  retries?: number;
}

export async function requestWithTimeout<T = any>(
  url: string,
  options: HttpRequestOptions = {}
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  const {
    headers = {},
    method = "GET",
    body,
    timeoutMs = 8000,
  } = options;
  // Only retry methods that are safe to replay. Replaying POST (add movie/series,
  // trigger command) can duplicate side effects, and a retried DELETE can return
  // 404 after the first attempt already succeeded. Callers may still opt in explicitly.
  const idempotentMethod = ["GET", "HEAD", "OPTIONS", "PUT"].includes(method.toUpperCase());
  const retries = options.retries ?? (idempotentMethod ? 1 : 0);

  let attempt = 0;
  let lastError: string = "Unknown error";
  // HTTP status of the last attempt, or 0 when the server could not be reached
  let lastStatus = 0;

  while (attempt <= retries) {
    attempt++;
    lastStatus = 0;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const fetchHeaders: Record<string, string> = { ...headers };
      let bodyData: string | undefined = undefined;

      if (body !== undefined) {
        if (typeof body === "string") {
          bodyData = body;
        } else {
          fetchHeaders["Content-Type"] = "application/json";
          bodyData = JSON.stringify(body);
        }
      }

      if (!fetchHeaders["Accept"]) {
        fetchHeaders["Accept"] = "application/json";
      }

      const response = await fetch(url, {
        method,
        headers: fetchHeaders,
        body: bodyData,
        signal: controller.signal,
      });

      lastStatus = response.status;

      if (response.ok) {
        // Handle 204 No Content
        if (response.status === 204) {
          return { ok: true, status: response.status, data: {} as T };
        }
        const text = await response.text();
        const data = text ? JSON.parse(text) : {};
        return { ok: true, status: response.status, data };
      }

      const errText = await response.text();
      lastError = `HTTP ${response.status}: ${errText.slice(0, 300) || response.statusText}`;

      // Only retry on server errors 5xx or rate limits 429
      if (response.status < 500 && response.status !== 429) {
        return { ok: false, status: response.status, error: lastError };
      }
    } catch (err: any) {
      if (err.name === "AbortError") {
        lastError = `Request timed out after ${timeoutMs}ms`;
      } else {
        lastError = err.message || String(err);
      }
    } finally {
      // Keep the timeout armed while reading the response body, then always release it.
      clearTimeout(timer);
    }

    // Wait 300ms before retrying if attempts remain
    if (attempt <= retries) {
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }

  return { ok: false, status: lastStatus, error: lastError };
}
