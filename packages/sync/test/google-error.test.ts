import { describe, expect, it } from "vitest";
import { GoogleApiError, explainGoogleError } from "../src/google-api";

const body = (error: unknown) => JSON.stringify({ error });

describe("explainGoogleError", () => {
  it("names a switched-off API", () => {
    const b = body({ code: 403, status: "PERMISSION_DENIED", message: "Gmail API has not been used in project 123 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] });
    expect(explainGoogleError(403, b)).toContain("Gmail API is switched off");
    const c = body({ message: "Google Calendar API has not been used in project 9 before or it is disabled.", errors: [{ reason: "accessNotConfigured" }] });
    expect(explainGoogleError(403, c)).toContain("Google Calendar API is switched off");
  });
  it("spots a missing permission", () => {
    const b = body({ message: "Request had insufficient authentication scopes.", details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] });
    expect(explainGoogleError(403, b)).toContain("tick every box");
  });
  it("passes other 403 messages through, and ignores bodies it can't read", () => {
    expect(explainGoogleError(403, body({ message: "Something else" }))).toBe(": Something else");
    expect(explainGoogleError(403, "<html>")).toBe("");
    expect(explainGoogleError(500, body({ message: "Backend error" }))).toBe("");
  });
  it("goes into the error message", () => {
    const e = new GoogleApiError(403, "https://gmail.googleapis.com/gmail/v1/users/me/profile?x=1", body({ details: [{ reason: "SERVICE_DISABLED" }], message: "Gmail API has not been used" }));
    expect(e.message).toMatch(/^Google API 403 for https:\/\/gmail.googleapis.com\/gmail\/v1\/users\/me\/profile: Gmail API is switched off/);
  });
});
