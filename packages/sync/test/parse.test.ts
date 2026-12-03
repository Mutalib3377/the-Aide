import { describe, expect, it } from "vitest";
import { isAutomatedAddress, orgDomain, orgNameFromDomain, parseAddressList } from "../src/address";
import { parseEvent, zonedMidnight } from "../src/calendar";
import { extractBody, parseGmailMessage } from "../src/gmail";
import { collectContacts } from "../src/people";
import { createGoogleApi, GoogleApiError } from "../src/google-api";

describe("address parsing", () => {
  it("handles names with commas, quotes and bare addresses", () => {
    expect(parseAddressList(`"Ade, Femi" <Femi@Northwind.com>, kemi@bloompay.io, Chidi Nwosu <chidi@aster.ng>`)).toEqual([
      { email: "femi@northwind.com", name: "Ade, Femi" },
      { email: "kemi@bloompay.io" },
      { email: "chidi@aster.ng", name: "Chidi Nwosu" },
    ]);
    expect(parseAddressList(undefined)).toEqual([]);
    expect(parseAddressList("undisclosed-recipients:;")).toEqual([]);
  });
  it("spots automated senders and personal domains", () => {
    expect(isAutomatedAddress("no-reply@uber.com")).toBe(true);
    expect(isAutomatedAddress("notifications+abc@github.com")).toBe(true);
    expect(isAutomatedAddress("femi@northwind.com")).toBe(false);
    expect(orgDomain("tolu@gmail.com")).toBeNull();
    expect(orgDomain("femi@northwind-logistics.com")).toBe("northwind-logistics.com");
    expect(orgNameFromDomain("northwind-logistics.com")).toBe("Northwind Logistics");
  });
});

describe("Gmail message parsing", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  it("prefers plain text, falls back to HTML, skips attachments", () => {
    expect(extractBody({ mimeType: "multipart/mixed", parts: [{ mimeType: "text/html", body: { data: b64("<p>Hi <b>Amaka</b></p><p>Thanks</p>") } }] })).toBe("Hi Amaka\nThanks");
    expect(
      extractBody({ parts: [{ mimeType: "text/plain", filename: "notes.txt", body: { data: b64("attachment") } }, { mimeType: "text/plain", body: { data: b64("real body") } }] }),
    ).toBe("real body");
  });
  it("marks sent mail and newsletters", () => {
    const sent = parseGmailMessage({ id: "1", threadId: "t", labelIds: ["SENT"], internalDate: "0", payload: { headers: [{ name: "From", value: "Amaka <amaka@aster.ng>" }] } }, "amaka@aster.ng");
    expect(sent.isFromUser).toBe(true);
    const news = parseGmailMessage(
      { id: "2", threadId: "t", labelIds: ["INBOX"], internalDate: "0", payload: { headers: [{ name: "From", value: "Digest <news@x.com>" }, { name: "List-Unsubscribe", value: "<mailto:u@x.com>" }] } },
      "amaka@aster.ng",
    );
    expect(news.isBulk).toBe(true);
    expect(news.isFromUser).toBe(false);
  });
});

describe("Calendar event parsing", () => {
  it("places all-day events at local midnight and finds video links", () => {
    expect(zonedMidnight("2026-12-03", "Africa/Lagos").toISOString()).toBe("2026-12-02T23:00:00.000Z");
    const e = parseEvent(
      {
        id: "e1",
        summary: "Board call",
        start: { dateTime: "2026-12-03T10:00:00+01:00" },
        end: { dateTime: "2026-12-03T11:00:00+01:00" },
        description: "Join: https://zoom.us/j/123456?pwd=abc",
        attendees: [{ email: "Daniel@Okafor.com", displayName: "Daniel Okafor", responseStatus: "accepted" }, { email: "amaka@aster.ng", self: true }, { email: "room@resource.calendar.google.com", resource: true }],
      },
      "Africa/Lagos",
    )!;
    expect(e.startsAt.toISOString()).toBe("2026-12-03T09:00:00.000Z");
    expect(e.videoLink).toBe("https://zoom.us/j/123456?pwd=abc");
    expect(e.attendees).toEqual([{ email: "daniel@okafor.com", name: "Daniel Okafor", response: "accepted" }]);
    expect(parseEvent({ id: "x" }, "UTC")).toBeNull();
  });
});

describe("who counts as a contact", () => {
  const msg = (o: Partial<ReturnType<typeof parseGmailMessage>>) =>
    ({ externalId: "x", threadId: "t", from: null, to: [], cc: [], subject: null, snippet: null, bodyText: null, labels: [], receivedAt: new Date("2026-12-01"), isFromUser: false, isBulk: false, ...o }) as ReturnType<typeof parseGmailMessage>;
  it("includes people she emails, personal senders and small-meeting attendees; skips newsletters, bots and herself", () => {
    const c = collectContacts(
      [
        msg({ isFromUser: true, to: [{ email: "femi@northwind.com", name: "Femi Ade" }], cc: [{ email: "amaka@aster.ng" }] }),
        msg({ from: { email: "chidi@aster.ng", name: "Chidi" } }),
        msg({ from: { email: "news@digest.com" }, isBulk: true }),
        msg({ from: { email: "no-reply@uber.com" } }),
      ],
      [{ externalId: "e", title: "t", startsAt: new Date("2026-11-30"), endsAt: new Date("2026-11-30"), allDay: false, videoLink: null, location: null, attendees: [{ email: "daniel@okafor.com", name: "Daniel" }] }],
      "amaka@aster.ng",
      new Date("2026-12-03"),
    );
    expect([...c.keys()].sort()).toEqual(["chidi@aster.ng", "daniel@okafor.com", "femi@northwind.com"]);
    expect(c.get("femi@northwind.com")?.name).toBe("Femi Ade");
  });
  it("does not count a future meeting as contact", () => {
    const c = collectContacts([], [{ externalId: "e", title: "t", startsAt: new Date("2027-01-10"), endsAt: new Date("2027-01-10"), allDay: false, videoLink: null, location: null, attendees: [{ email: "x@y.com" }] }], "me@a.com", new Date("2026-12-03"));
    expect(c.get("x@y.com")?.lastAt).toBeNull();
  });
});

describe("Google API client", () => {
  it("retries on 429 and refreshes the token once on 401", async () => {
    const seen: string[] = [];
    let n = 0;
    const api = createGoogleApi({
      getToken: async (force) => (force ? "new" : n > 1 ? "new" : "old"),
      sleep: async () => {},
      fetchImpl: (async (_u: string, init: RequestInit) => {
        n++;
        seen.push((init.headers as Record<string, string>).authorization ?? "");
        if (n === 1) return new Response("", { status: 429 });
        if (n === 2) return new Response("", { status: 401 });
        return new Response(JSON.stringify({ ok: true }));
      }) as typeof fetch,
    });
    expect(await api.get("https://x")).toEqual({ ok: true });
    expect(n).toBe(3);
  });
  it("gives up with a typed error", async () => {
    const api = createGoogleApi({ getToken: async () => "t", sleep: async () => {}, maxRetries: 1, fetchImpl: (async () => new Response("boom", { status: 500 })) as typeof fetch });
    await expect(api.get("https://x/y")).rejects.toBeInstanceOf(GoogleApiError);
  });
});
