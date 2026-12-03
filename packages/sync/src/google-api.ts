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
    super(`Google API ${status} for ${url.split("?")[0]}`);
  }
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
}): GoogleApi {
  const f = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const maxRetries = opts.maxRetries ?? 4;
  async function request<T>(method: "GET" | "POST", url: string, body?: unknown): Promise<T> {
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await opts.getToken(false);
      const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: "application/json" };
      if (body !== undefined) headers["content-type"] = "application/json";
      const res = await f(url, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      if (res.ok) return (await res.json()) as T;
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        await opts.getToken(true);
        continue;
      }
      const retryable = res.status === 429 || (method === "GET" && res.status >= 500);
      if (retryable && attempt < maxRetries) {
        await sleep(Math.min(500 * 2 ** attempt, 8000) + Math.floor(Math.random() * 250));
        continue;
      }
      throw new GoogleApiError(res.status, url, await res.text().catch(() => ""));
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
