import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rate-limit";

describe("rate limiter", () => {
  it("allows the limit per window, per key, then reports the wait", () => {
    let t = 0;
    const rl = createRateLimiter({ limit: 2, windowMs: 60_000, now: () => t });
    expect([rl.take("a"), rl.take("a"), rl.take("b")]).toEqual([0, 0, 0]);
    t = 20_000;
    expect(rl.take("a")).toBe(40);
    t = 60_001;
    expect(rl.take("a")).toBe(0);
  });
});
