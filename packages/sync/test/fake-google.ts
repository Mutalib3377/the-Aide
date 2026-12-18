/** An in-memory stand-in for the Gmail, Calendar and token endpoints, enough to exercise sync. */
type Msg = { id: string; threadId: string; labelIds: string[]; internalDate: string; snippet: string; headers: Record<string, string>; body: string };
type Ev = Record<string, unknown> & { id: string; status?: string };

export class FakeGoogle {
  messages = new Map<string, Msg>();
  historyId = 1000;
  history: { id: number; added?: string[]; deleted?: string[] }[] = [];
  historyExpired = false;
  events = new Map<string, Ev>();
  calendarChanges: Ev[] = [];
  syncTokenValid = true;
  tokenRefreshes = 0;
  refreshFails = false;
  calls: string[] = [];
  failOnce429 = false;
  /** After this many message reads, Gmail answers with its per-minute quota error. */
  quotaAfter: number | null = null;
  messageReads = 0;
  /** Ids Gmail refuses to return (400). */
  badIds = new Set<string>();

  addMessage(m: Partial<Msg> & { id: string; from: string; to?: string; subject?: string; extraHeaders?: Record<string, string> }, opts: { recordHistory?: boolean } = {}) {
    const msg: Msg = {
      id: m.id,
      threadId: m.threadId ?? `t-${m.id}`,
      labelIds: m.labelIds ?? ["INBOX"],
      internalDate: m.internalDate ?? String(Date.parse("2026-12-01T09:00:00Z")),
      snippet: m.snippet ?? "snippet",
      headers: { From: m.from, To: m.to ?? "Amaka Obi <amaka@aster.ng>", Subject: m.subject ?? "Hello", ...(m.extraHeaders ?? {}) },
      body: m.body ?? "Body text",
    };
    this.messages.set(m.id, msg);
    if (opts.recordHistory) this.history.push({ id: ++this.historyId, added: [m.id] });
  }
  deleteMessage(id: string) {
    this.messages.delete(id);
    this.history.push({ id: ++this.historyId, deleted: [id] });
  }
  changeEvent(e: Ev) {
    if (e.status === "cancelled") this.events.delete(e.id);
    else this.events.set(e.id, e);
    this.calendarChanges.push(e);
  }

  fetch: typeof fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    this.calls.push(`${init?.method ?? "GET"} ${url.pathname}`);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
      this.tokenRefreshes++;
      if (this.refreshFails) return json({ error: "invalid_grant" }, 400);
      return json({ access_token: `fresh-${this.tokenRefreshes}`, expires_in: 3600, token_type: "Bearer" });
    }
    if (this.failOnce429) {
      this.failOnce429 = false;
      return json({ error: "rate" }, 429);
    }
    const p = url.pathname;
    if (p === "/gmail/v1/users/me/profile") return json({ emailAddress: "amaka@aster.ng", historyId: String(this.historyId) });
    if (p === "/gmail/v1/users/me/messages") {
      return json({ messages: [...this.messages.values()].sort((a, b) => Number(b.internalDate) - Number(a.internalDate)).map((m) => ({ id: m.id, threadId: m.threadId })) });
    }
    const mm = p.match(/^\/gmail\/v1\/users\/me\/messages\/(.+)$/);
    if (mm && this.badIds.has(mm[1]!)) return json({ error: { code: 400, message: "Invalid id value", status: "INVALID_ARGUMENT" } }, 400);
    if (mm && this.quotaAfter !== null && ++this.messageReads > this.quotaAfter) {
      return json({ error: { code: 403, message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'", errors: [{ reason: "rateLimitExceeded" }] } }, 403);
    }
    if (mm) {
      const m = this.messages.get(mm[1]!);
      if (!m) return json({ error: "not found" }, 404);
      return json({
        id: m.id,
        threadId: m.threadId,
        labelIds: m.labelIds,
        snippet: m.snippet,
        internalDate: m.internalDate,
        payload: {
          mimeType: "multipart/alternative",
          headers: Object.entries(m.headers).map(([name, value]) => ({ name, value })),
          parts: [{ mimeType: "text/plain", body: { data: Buffer.from(m.body).toString("base64url") } }],
        },
      });
    }
    if (p === "/gmail/v1/users/me/history") {
      if (this.historyExpired) return json({ error: "notFound" }, 404);
      const start = Number(url.searchParams.get("startHistoryId"));
      const h = this.history.filter((x) => x.id > start);
      return json({
        history: h.map((x) => ({
          ...(x.added ? { messagesAdded: x.added.map((id) => ({ message: { id } })) } : {}),
          ...(x.deleted ? { messagesDeleted: x.deleted.map((id) => ({ message: { id } })) } : {}),
        })),
        historyId: String(this.historyId),
      });
    }
    if (p === "/calendar/v3/calendars/primary/events") {
      const token = url.searchParams.get("syncToken");
      if (token) {
        if (!this.syncTokenValid) return json({ error: "gone" }, 410);
        const items = this.calendarChanges;
        this.calendarChanges = [];
        return json({ items, nextSyncToken: "sync-2", timeZone: "Africa/Lagos" });
      }
      this.calendarChanges = [];
      return json({ items: [...this.events.values()], nextSyncToken: "sync-1", timeZone: "Africa/Lagos" });
    }
    return json({ error: `unhandled ${p}` }, 500);
  }) as typeof fetch;
}
