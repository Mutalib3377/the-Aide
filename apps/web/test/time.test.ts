import { describe, expect, it } from "vitest";
import { dayBounds, greeting, tzOffsetMinutes } from "../src/lib/time";

describe("time zones", () => {
  it("knows Lagos is UTC+1", () => {
    expect(tzOffsetMinutes("Africa/Lagos", new Date("2026-12-03T12:00:00Z"))).toBe(60);
  });
  it("gives the local day in Lagos", () => {
    const { start, end } = dayBounds("Africa/Lagos", new Date("2026-12-03T23:30:00Z")); // 00:30 on 4 Dec in Lagos
    expect(start.toISOString()).toBe("2026-12-03T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-04T23:00:00.000Z");
  });
  it("handles a daylight-saving change (New York, 8 Mar 2026 is 23 hours)", () => {
    const { start, end } = dayBounds("America/New_York", new Date("2026-03-08T15:00:00Z"));
    expect(start.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(end.toISOString()).toBe("2026-03-09T04:00:00.000Z");
  });
  it("greets by local time", () => {
    expect(greeting("Africa/Lagos", new Date("2026-12-03T06:30:00Z"))).toBe("Good morning");
    expect(greeting("Africa/Lagos", new Date("2026-12-03T17:30:00Z"))).toBe("Good evening");
  });
});
