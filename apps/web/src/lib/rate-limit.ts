/**
 * A small in-memory sliding-window limiter, per server process. Enough for one web instance; with
 * several instances each enforces its own limit (move this to the database or Redis at that point).
 */
export function createRateLimiter(opts: { limit: number; windowMs: number; now?: () => number }) {
  const hits = new Map<string, number[]>();
  const now = opts.now ?? Date.now;
  return {
    /** Records a hit. Returns seconds to wait when over the limit, or 0 when allowed. */
    take(key: string): number {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((x) => x > t - opts.windowMs);
      if (recent.length >= opts.limit) {
        hits.set(key, recent);
        return Math.ceil((recent[0]! + opts.windowMs - t) / 1000);
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 10_000) for (const [k, v] of hits) if (!v.some((x) => x > t - opts.windowMs)) hits.delete(k);
      return 0;
    },
  };
}
