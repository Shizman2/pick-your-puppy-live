/**
 * Owner notifications end to end: lib/ownerNotifications.ts and the Roezan
 * webhook (keyword leads + text replies) against an in-memory stand-in for
 * the Supabase client, with push and email replaced by recorders. No
 * network, no database.
 * Run: node --experimental-test-module-mocks --import ./scripts/ts-test-loader.mjs --test lib/ownerNotifications.test.ts
 */
import { describe, it, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

// ---------------------------------------------------------------------------
// In-memory Supabase stand-in (only what this code uses)
// ---------------------------------------------------------------------------
type Row = Record<string, any>;
type Result = { data: any; error: { code?: string; message: string } | null; count?: number | null };

class FakeDb {
  tables: Record<string, Row[]> = {};
  missing = new Set<string>();
  failInsert = new Set<string>();
  /** Count-only requests on these tables return a null count (PostgREST can't count). */
  nullCount = new Set<string>();
  now = Date.parse("2026-12-26T15:00:00.000Z");
  seq = 0;
  rpcResult: any = null;
  clock() {
    this.now += 1; // strictly increasing, like real insert times
    return new Date(this.now).toISOString();
  }
  advance(ms: number) {
    this.now += ms;
  }
  rows(t: string) {
    return (this.tables[t] ||= []);
  }
  from(t: string) {
    return new Query(this, t);
  }
  async rpc(_name: string, _args: unknown) {
    return { data: this.rpcResult, error: null };
  }
}

const like = (value: string, pattern: string) => new RegExp("^" + pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$").test(value);

class Query {
  private op: "select" | "insert" | "update" | "delete" = "select";
  private payload: any;
  private filters: ((r: Row) => boolean)[] = [];
  private orders: [string, boolean][] = [];
  private lim: number | null = null;
  private countMode = false;
  private head = false;
  private one: "single" | "maybe" | null = null;
  constructor(private db: FakeDb, private table: string) {}
  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    if (this.op === "select" && opts?.count) this.countMode = true;
    if (this.op === "select" && opts?.head) this.head = true;
    return this;
  }
  insert(p: any) { this.op = "insert"; this.payload = p; return this; }
  update(p: any) { this.op = "update"; this.payload = p; return this; }
  delete() { this.op = "delete"; return this; }
  eq(c: string, v: any) { this.filters.push((r) => r[c] === v); return this; }
  neq(c: string, v: any) { this.filters.push((r) => r[c] !== v); return this; }
  gte(c: string, v: any) { this.filters.push((r) => r[c] != null && r[c] >= v); return this; }
  lt(c: string, v: any) { this.filters.push((r) => r[c] != null && r[c] < v); return this; }
  is(c: string, v: any) { this.filters.push((r) => (r[c] ?? null) === v); return this; }
  in(c: string, vs: any[]) { this.filters.push((r) => vs.includes(r[c])); return this; }
  not(c: string, op: string, v: string) {
    if (op === "in") { const list = v.replace(/[()]/g, "").split(","); this.filters.push((r) => !list.includes(r[c])); }
    if (op === "like") this.filters.push((r) => !like(String(r[c]), v));
    return this;
  }
  order(c: string, o?: { ascending?: boolean }) { this.orders.push([c, o?.ascending !== false]); return this; }
  limit(n: number) { this.lim = n; return this; }
  single() { this.one = "single"; return this; }
  maybeSingle() { this.one = "maybe"; return this; }
  then<A = Result, B = never>(res?: ((r: Result) => A | PromiseLike<A>) | null, rej?: ((e: any) => B | PromiseLike<B>) | null): Promise<A | B> {
    return Promise.resolve(this.run()).then(res, rej);
  }

  private run(): Result {
    const db = this.db;
    if (db.missing.has(this.table)) {
      if (this.head) return { data: null, error: null, count: null }; // PostgREST's HEAD quirk
      return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${this.table}' in the schema cache` } };
    }
    const rows = db.rows(this.table);
    const match = (r: Row) => this.filters.every((f) => f(r));
    if (this.op === "insert") {
      if (db.failInsert.has(this.table)) return { data: null, error: { code: "57014", message: "canceling statement" } };
      const row: Row = { id: `${this.table}-${++db.seq}`, created_at: db.clock(), ...this.payload };
      if (this.table === "owner_notifications") {
        if (rows.some((r) => r.event_key === row.event_key)) return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        row.push_sent ??= 0;
        row.push_failed ??= 0;
        row.email_status ??= null;
        row.read_at ??= null;
      }
      rows.push(row);
      return { data: this.one ? row : [row], error: null };
    }
    if (this.op === "update") {
      const hit = rows.filter(match);
      hit.forEach((r) => Object.assign(r, this.payload));
      return { data: hit, error: null };
    }
    if (this.op === "delete") {
      db.tables[this.table] = rows.filter((r) => !match(r));
      return { data: null, error: null };
    }
    let out = rows.filter(match);
    for (const [c, asc] of [...this.orders].reverse()) out = [...out].sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1));
    if (this.countMode && this.head) return { data: null, error: null, count: db.nullCount.has(this.table) ? null : out.length };
    if (this.lim !== null) out = out.slice(0, this.lim);
    if (this.one) return { data: out[0] ?? null, error: this.one === "single" && !out[0] ? { message: "no rows" } : null };
    return { data: out, error: null };
  }
}

// ---------------------------------------------------------------------------
// Module stand-ins
// ---------------------------------------------------------------------------
let db: FakeDb;
const pushes: { eventType: string; payload: any }[] = [];
let pushOutcome: { status: string; sent: number; failed: number; emailBackupEnabled: boolean };
const emails: any[] = [];
let totalEmailsLast24h = 0;
let emailSendOk = true;

const here = (p: string) => new URL(p, import.meta.url).href;
mock.module(here("./supabase/admin.ts"), { namedExports: { createAdminClient: () => db } });
mock.module(here("./push.ts"), {
  namedExports: {
    sendPushForEvent: async (eventType: string, payload: any) => {
      pushes.push({ eventType, payload });
      return { ...pushOutcome };
    },
    sendPushToAdmins: async (eventType: string, payload: any) => void pushes.push({ eventType, payload }),
    sanitizeForNotification: (v: string) => v,
  },
});
mock.module(here("./pypl-email/index.ts"), {
  namedExports: {
    config: () => ({ dailyLimit: 100 }),
    transport: () => ({
      name: "resend",
      send: async (e: any) => {
        emails.push(e);
        return emailSendOk ? { ok: true, messageId: "m" } : { ok: false, error: "resend 500" };
      },
    }),
  },
});
mock.module(here("./pypl-email/supabaseStore.ts"), {
  namedExports: { SupabaseEmailStore: class { async countSentSince() { return totalEmailsLast24h; } } },
});

const { notifyOwner, claimVisitorAlert, ownerNotificationsReady } = await import("./ownerNotifications");
const { handleRoezanWebhook } = await import("./roezan-keyword/index");

const SECRET = "whsec_test_only_0123456789";
const sign = (body: string) => `sha256=${createHmac("sha256", SECRET).update(body, "utf8").digest("hex")}`;
let msgSeq = 0;
const text = (content: string, from = "+15125550142", over: Record<string, unknown> = {}) => {
  const body = JSON.stringify({
    event: "message.receive",
    contactId: 28581,
    contact: { first_name: "Jane", phone_number: from.replace("+", "") },
    content,
    converseUrl: "https://app.roezan.com/admin/conversations?contact=28581",
    received: new Date(Date.parse("2026-12-26T15:00:00Z") + ++msgSeq * 1000).toISOString(),
    from,
    ...over,
  });
  return handleRoezanWebhook(body, sign(body));
};
const history = () => db.rows("owner_notifications");
const timeline = () => db.rows("timeline_events");

beforeEach(() => {
  db = new FakeDb();
  pushes.length = 0;
  emails.length = 0;
  totalEmailsLast24h = 0;
  emailSendOk = true;
  pushOutcome = { status: "sent", sent: 2, failed: 0, emailBackupEnabled: false };
  process.env.ROEZAN_WEBHOOK_SECRET = SECRET;
  process.env.OWNER_ALERT_EMAIL = "owner@example.com";
  db.rows("contacts").push({ id: "c-jane", first_name: "Jane", phone_normalized: "5125550142", is_archived: false, last_activity_at: "2026-12-20T00:00:00Z" });
  db.rows("owner_notification_state").push({ key: "funnel_visitor", last_sent_at: "1970-01-01T00:00:00.000Z" });
});

const lead = (key = "inquiry:1", eventType: any = "puppy_finder_request") => ({
  eventType,
  eventKey: key,
  contactId: "c-jane",
  payload: { title: "New Puppy Finder Request", body: "Jane is looking for a puppy.", url: "/admin/contacts/c-jane", tag: `${eventType}:1` },
});

// ---------------------------------------------------------------------------
describe("notifyOwner: history + one alert per event", () => {
  it("records the event and pushes once; a retry with the same event key does nothing", async () => {
    assert.equal((await notifyOwner(lead())).status, "recorded");
    assert.equal((await notifyOwner(lead())).status, "duplicate");
    assert.equal(pushes.length, 1);
    assert.equal(history().length, 1);
    assert.equal(history()[0].push_status, "sent");
    assert.equal(history()[0].push_sent, 2);
    assert.equal(history()[0].contact_id, "c-jane");
  });

  it("before migration 049: pushes exactly as in Step A, records nothing", async () => {
    db.missing.add("owner_notifications");
    assert.equal((await notifyOwner(lead())).status, "unavailable");
    assert.equal(pushes.length, 1);
    assert.equal(await ownerNotificationsReady(), false);
  });

  it("a history write failure still pushes (the alert matters more than the record)", async () => {
    db.failInsert.add("owner_notifications");
    assert.equal((await notifyOwner(lead())).status, "error");
    assert.equal(pushes.length, 1);
  });

  it("ownerNotificationsReady is true once the table exists", async () => {
    assert.equal(await ownerNotificationsReady(), true);
  });
});

describe("backup email", () => {
  const backupOn = (status: string) => (pushOutcome = { status, sent: 0, failed: status === "failed" ? 2 : 0, emailBackupEnabled: true });

  it("is never sent when a device received the push", async () => {
    pushOutcome = { status: "sent", sent: 1, failed: 1, emailBackupEnabled: true };
    await notifyOwner(lead());
    assert.equal(emails.length, 0);
    assert.equal(history()[0].email_status, null);
  });

  it("is off by default even when every push fails", async () => {
    pushOutcome = { status: "failed", sent: 0, failed: 2, emailBackupEnabled: false };
    await notifyOwner(lead());
    assert.equal(emails.length, 0);
  });

  it("sends one email when switched on and every push attempt failed, with no customer details", async () => {
    backupOn("failed");
    await notifyOwner(lead());
    assert.equal(emails.length, 1);
    const e = emails[0];
    assert.equal(e.to, "owner@example.com");
    assert.equal(e.subject, "[Puppy Plugs] New Puppy Finder Request");
    assert.ok(e.text.includes("https://thepuppyplugs.com/admin/contacts/c-jane"));
    assert.ok(!/555|@example/.test(e.text.replace("owner@example.com", "")));
    assert.equal(e.idempotencyKey, `owner-alert-${history()[0].id}`);
    assert.equal(history()[0].email_status, "sent");
  });

  it("also covers 'no devices' and 'push not configured'", async () => {
    backupOn("no_devices");
    await notifyOwner(lead("inquiry:a"));
    backupOn("not_configured");
    await notifyOwner(lead("inquiry:b"));
    assert.equal(emails.length, 2);
  });

  it("never for visitor alerts, switched-off types or cooldown-held texts", async () => {
    backupOn("failed");
    await notifyOwner({ ...lead("visitor:v1", "funnel_visitor") });
    backupOn("disabled");
    await notifyOwner(lead("inquiry:off"));
    assert.equal(emails.length, 0);
  });

  it("quota safeguard: stops at 10 owner emails a day", async () => {
    backupOn("failed");
    for (let i = 0; i < 10; i++) db.rows("owner_notifications").push({ id: `old${i}`, event_key: `old:${i}`, email_status: "sent", created_at: new Date(db.now - 1000).toISOString() });
    await notifyOwner(lead("inquiry:11"));
    assert.equal(emails.length, 0);
    assert.equal(history().find((r) => r.event_key === "inquiry:11")!.email_status, "limit_reached");
  });

  it("quota safeguard: keeps 25% of the daily limit for customer emails", async () => {
    backupOn("failed");
    totalEmailsLast24h = 75;
    await notifyOwner(lead("inquiry:x"));
    assert.equal(emails.length, 0);
    totalEmailsLast24h = 74;
    await notifyOwner(lead("inquiry:y"));
    assert.equal(emails.length, 1);
  });

  it("quota safeguard: if the owner email count can't be read, nothing is sent", async () => {
    backupOn("failed");
    db.nullCount.add("owner_notifications");
    await notifyOwner(lead("inquiry:q"));
    assert.equal(emails.length, 0);
    assert.equal(history()[0].email_status, "limit_reached");
  });

  it("not configured without OWNER_ALERT_EMAIL; a Resend failure is recorded", async () => {
    backupOn("failed");
    delete process.env.OWNER_ALERT_EMAIL;
    await notifyOwner(lead("inquiry:n"));
    assert.equal(history()[0].email_status, "not_configured");
    process.env.OWNER_ALERT_EMAIL = "owner@example.com";
    emailSendOk = false;
    await notifyOwner(lead("inquiry:f"));
    assert.equal(history()[1].email_status, "failed");
  });
});

describe("visitor alerts: strict 15-minute cooldown", () => {
  it("first visitor claims immediately; the next claim waits a full 15 minutes", async () => {
    const t0 = "2026-12-26T15:00:00.000Z";
    assert.equal((await claimVisitorAlert(t0)).status, "claimed");
    assert.equal((await claimVisitorAlert("2026-12-26T15:14:59.999Z")).status, "cooldown");
    const third = await claimVisitorAlert("2026-12-26T15:15:00.000Z");
    assert.deepEqual(third, { status: "claimed", previousSentAt: t0 });
    assert.equal((await claimVisitorAlert("2026-12-26T15:20:00.000Z")).status, "cooldown");
  });

  it("an hour of visitors every 30 seconds: exactly 4 alerts, 15 minutes apart", async () => {
    const sent: string[] = [];
    for (let i = 0; i < 120; i++) {
      const at = new Date(Date.parse("2026-12-26T15:03:00.000Z") + i * 30_000).toISOString();
      if ((await claimVisitorAlert(at)).status === "claimed") sent.push(at.slice(11, 16));
    }
    assert.deepEqual(sent, ["15:03", "15:18", "15:33", "15:48"]);
  });

  it("before migration 049: unavailable (the route falls back to quarter-hour windows)", async () => {
    db.missing.add("owner_notification_state");
    assert.equal((await claimVisitorAlert("2026-12-26T15:00:00.000Z")).status, "unavailable");
  });
});

describe("text replies (Roezan message.receive)", () => {
  it("known contact: recorded on the Timeline and in history, pushed once with no text or digits", async () => {
    const r = await text("Is Biscuit still available? Call me at 512-555-0142");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, ignored: "not_keyword" }); // response to Roezan unchanged
    assert.equal(timeline().length, 1);
    assert.equal(timeline()[0].contact_id, "c-jane");
    assert.ok(timeline()[0].description.includes("Is Biscuit still available?"));
    assert.equal(history().length, 1);
    const h = history()[0];
    assert.equal(h.event_type, "sms_reply");
    assert.equal(h.contact_id, "c-jane");
    assert.equal(h.detail.text, null);
    assert.equal(h.detail.roezanUrl, "https://app.roezan.com/admin/conversations?contact=28581");
    assert.equal(pushes.length, 1);
    const p = pushes[0].payload;
    assert.equal(p.body, "New text from Jane.");
    assert.equal(p.url, "/admin/contacts/c-jane");
    assert.ok(!/Biscuit|555|0142/.test(JSON.stringify(p)));
  });

  it("a redelivered text is never recorded or pushed twice", async () => {
    const body = JSON.stringify({ event: "message.receive", content: "hello", from: "+15125550142", received: "2026-12-26T15:00:00Z" });
    await handleRoezanWebhook(body, sign(body));
    const again = await handleRoezanWebhook(body, sign(body));
    assert.equal(again.status, 200);
    assert.equal(history().length, 1);
    assert.equal(timeline().length, 1);
    assert.equal(pushes.length, 1);
  });

  it("3-minute cooldown per contact: later texts are recorded but not pushed; pushes again after 3 quiet minutes", async () => {
    await text("first");
    db.advance(60_000);
    await text("second");
    db.advance(60_000);
    await text("third");
    assert.equal(timeline().length, 3, "every text recorded");
    assert.equal(pushes.length, 1);
    assert.deepEqual(history().map((h) => h.push_status), ["sent", "cooldown", "cooldown"]);
    db.advance(3 * 60_000 + 1);
    await text("fourth");
    assert.equal(pushes.length, 2);
  });

  it("cooldown counts from the last push, not the last text (a steady chat still alerts every 3 minutes)", async () => {
    for (let i = 0; i < 8; i++) {
      await text(`msg ${i}`);
      db.advance(61_000); // a text roughly every minute
    }
    assert.equal(timeline().length, 8);
    assert.equal(pushes.length, 3); // ~0, ~3, ~6 minutes
  });

  it("the cooldown is per contact: another person's text pushes right away", async () => {
    db.rows("contacts").push({ id: "c-sam", first_name: "Sam", phone_normalized: "6095550100", is_archived: false, last_activity_at: null });
    await text("hi", "+15125550142");
    await text("hello", "+16095550100");
    assert.equal(pushes.length, 2);
    assert.equal(pushes[1].payload.body, "New text from Sam.");
  });

  it("unknown number: kept in history with the text for in-app reading; push opens that entry", async () => {
    await text("who is this?", "+17185550199");
    assert.equal(timeline().length, 0);
    const h = history()[0];
    assert.equal(h.contact_id, null);
    assert.equal(h.detail.text, "who is this?");
    assert.equal(h.detail.last4, "0199");
    assert.equal(pushes[0].payload.body, "New text from an unknown number.");
    assert.equal(pushes[0].payload.url, `/admin/notifications#n-${h.id}`);
  });

  it("STOP / HELP style texts are recorded but never pushed", async () => {
    await text("Stop");
    await text(" help ");
    await text("UNSUBSCRIBE!");
    assert.equal(pushes.length, 0);
    assert.equal(timeline().length, 3);
    assert.deepEqual(history().map((h) => h.push_status), ["skipped", "skipped", "skipped"]);
  });

  it("a STOP doesn't start a cooldown for the next real text", async () => {
    await text("STOP");
    await text("actually I still want info");
    assert.equal(pushes.length, 1);
  });

  it("prefers the active contact over an archived one with the same number; never shows the placeholder name", async () => {
    db.tables.contacts = [
      { id: "c-old", first_name: "Old", phone_normalized: "5125550142", is_archived: true, last_activity_at: "2026-12-25T00:00:00Z" },
      { id: "c-new", first_name: "PUPPY Text Lead", phone_normalized: "5125550142", is_archived: false, last_activity_at: "2026-12-01T00:00:00Z" },
    ];
    await text("hello");
    assert.equal(history()[0].contact_id, "c-new");
    assert.equal(pushes[0].payload.body, "New text from a contact.");
  });

  it("before migration 049: nothing recorded or pushed, 200 as before", async () => {
    db.missing.add("owner_notifications");
    const r = await text("hello");
    assert.equal(r.status, 200);
    assert.equal(timeline().length, 0);
    assert.equal(pushes.length, 0);
  });

  it("if the text can't be recorded, Roezan gets a 500 so it redelivers", async () => {
    db.failInsert.add("owner_notifications");
    const r = await text("hello");
    assert.equal(r.status, 500);
    assert.equal(pushes.length, 0);
  });

  it("a Timeline failure doesn't stop the alert", async () => {
    db.failInsert.add("timeline_events");
    const r = await text("hello");
    assert.equal(r.status, 200);
    assert.equal(pushes.length, 1);
  });

  it("the text-messages switch: recorded even when switched off", async () => {
    pushOutcome = { status: "disabled", sent: 0, failed: 0, emailBackupEnabled: true };
    await text("hello");
    assert.equal(timeline().length, 1);
    assert.equal(history()[0].push_status, "disabled");
    assert.equal(emails.length, 0);
  });

  it("only an app.roezan.com link is kept", async () => {
    await text("hi", "+15125550142", { converseUrl: "https://evil.example/phish" });
    assert.equal(history()[0].detail.roezanUrl, null);
  });

  it("PUPPY still goes to the keyword lead path (one keyword alert, no text-reply record)", async () => {
    db.rpcResult = { duplicate: false, contact_id: "c-jane", created: true };
    db.rows("roezan_keyword_events").push({ id: "e1", fingerprint: "will-not-match", contact_id: "c-other", created_at: db.clock() });
    const r = await text("PUPPY");
    assert.equal(r.status, 200);
    assert.equal(pushes.length, 1);
    assert.equal(pushes[0].eventType, "keyword_lead");
    assert.equal(history()[0].event_type, "keyword_lead");
    assert.ok(history()[0].event_key.startsWith("keyword:"));
    assert.equal(timeline().length, 0);
  });
});
