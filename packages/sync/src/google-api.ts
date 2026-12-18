/**
 * Small Google REST client: bearer auth, retries on 429/5xx with backoff,
 * and one token refresh on 401. No SDK, so behaviour is easy to test with a fake fetch.
 */
export class GoogleApiError extends Error {
  constructor(
    public status: number,
    public url: string,
    public body: string,
  ) {
    super(`Google API ${status} for ${url.split("?")[0]}${explainGoogleError(status, body)}`);
  }
}

/**
 * Turns Google's error body into a hint a person can act on. The two common 403s after setup
 * are an API left switched off in the Google Cloud project and a permission box left unticked.
 */
export function explainGoogleError(status: number, body: string): string {
  let err: { message?: string; status?: string; details?: { reason?: string }[]; errors?: { reason?: string }[] } = {};
  try {
    err = (JSON.parse(body) as { error?: typeof err }).error ?? {};
  } catch {
    return "";
  }
  const reasons = [...(err.details ?? []), ...(err.errors ?? [])].map((d) => d.reason ?? "");
  const message = err.message ?? "";
  if (reasons.includes("SERVICE_DISABLED") || reasons.includes("accessNotConfigured") || /has not been used in project|is disabled/i.test(message)) {
    const api = /calendar/i.test(message) ? "Google Calendar API" : /gmail/i.test(message) ? "Gmail API" : "this Google API";
    return `: ${api} is switched off in the Google Cloud project. Enable it under APIs & Services → Library, wait a few minutes, then sync again.`;
  }
  if (isRateLimitBody(body)) {
    return ": Google is limiting how fast Lunga can read this inbox. Lunga slows down and carries on by itself; nothing is lost.";
  }
  if (reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || reasons.includes("insufficientPermissions") || /insufficient (authentication )?scopes/i.test(message)) {
    return ": Lunga wasn't given this permission. Reconnect Google in Settings and tick every box.";
  }
  if (status >= 400 && status < 500 && message) return `: ${message.slice(0, 200)}`;
  return "";
}

/** Google's "slow down" answers: per-minute quotas and rate limits, sent as 403 or 429. */
export function isRateLimitBody(body: string): boolean {
  return /rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT_EXCEEDED|RESOURCE_EXHAUSTED|Quota exceeded for quota metric|Too many concurrent requests/i.test(body);
}

export type GoogleApi = {
  get<T>(url: string): Promise<T>;
  /**
   * POST JSON. Server errors are not retried: a send that failed halfway might
   * still have gone out, and sending an email twice is worse than reporting a failure.
   */
  post<T>(url: string, body: unknown): Promise<T>;
};

export function createGoogleApi(opts: {
  getToken: (forceRefresh?: boolean) => Promise<string>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  /** Least time between the starts of two requests, to stay under Google's per-minute quota. */
  minIntervalMs?: number;
  /** How many times to wait and retry when Google says "slow down". Per-minute quotas reset within a minute. */
  maxRateLimitRetries?: number;
  /** Give up on a request that hasn't answered after this long (default 60 s), and retry reads. */
  timeoutMs?: number;
  /** Told each time Google says "slow down", with how long we'll wait. */
  onSlowDown?: (waitMs: number, url: string) => void;
}): GoogleApi {
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const maxRetries = opts.maxRetries ?? 4;
  const maxRateLimitRetries = opts.maxRateLimitRetries ?? 6;
  const minInterval = opts.minIntervalMs ?? 0;
  let nextSlot = 0;
  async function pace() {
    if (!minInterval) return;
    const now = Date.now();
    const at = Math.max(now, nextSlot);
    nextSlot = at + minInterval;
    if (at > now) await sleep(at - now);
  }
  async function request<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
    let refreshed = false;
    let slowDowns = 0;
    for (let attempt = 0; ; attempt++) {
      await pace();
      const token = await opts.getToken(false);
      const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: "application/json" };
      if (body !== undefined) headers["content-type"] = "application/json";
      let res: Response;
      try {
        res = await f(url, {
          method,
          headers,
          signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      } catch (e) {
        // No answer (timeout or dropped connection). Reads are safe to repeat; a send isn't.
        if (method === "GET" && attempt < maxRetries) {
          await sleep(Math.min(1000 * 2 ** attempt, 8000));
          continue;
        }
        throw e;
      }
      if (res.ok) return (await res.json()) as T;
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await opts.getToken(true);
        continue;
      }
      const text = await res.text().catch(() => "");
      // "Slow down": wait long enough for a per-minute quota to refill (15s, 30s, then 60s), then try again.
      if ((res.status === 429 || res.status === 403) && isRateLimitBody(text) && slowDowns < maxRateLimitRetries) {
        const wait = Math.min(15000 * 2 ** slowDowns, 60000) + Math.floor(Math.random() * 1000);
        opts.onSlowDown?.(wait, url);
        await sleep(wait);
        slowDowns++;
        continue;
      }
      const retryable = res.status === 429 || (method === "GET" && res.status >= 500);
      if (retryable && attempt < maxRetries) {
        await sleep(Math.min(500 * 2 ** attempt, 8000) + Math.floor(Math.random() * 250));
        continue;
      }
      throw new GoogleApiError(res.status, url, text);
    }
  }
  return {
    get: <T>(url: string) => request<T>("GET", url),
    post: <T>(url: string, body: unknown) => request<T>("POST", url, body),
  };
}

/** Runs `fn` over items with at most `limit` in flight. Keeps order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}
