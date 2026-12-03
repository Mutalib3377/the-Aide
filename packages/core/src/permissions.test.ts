import { describe, expect, it } from "vitest";
import { decide } from "./permissions";

describe("permission decisions", () => {
  it("cautious only reads and drafts on its own", () => {
    expect(decide("cautious", "read")).toBe("run");
    expect(decide("cautious", "draft")).toBe("run");
    expect(decide("cautious", "send_email")).toBe("ask");
    expect(decide("cautious", "decline_cold_sales")).toBe("ask");
  });
  it("balanced handles the boring stuff", () => {
    expect(decide("balanced", "decline_cold_sales")).toBe("run");
    expect(decide("balanced", "send_email")).toBe("ask");
  });
  it("always asks for sensitive actions, even hands-off", () => {
    for (const a of ["payment", "sign_document", "share_external", "message_board_or_investor"] as const) {
      expect(decide("handsoff", a)).toBe("ask");
    }
  });
});
