/**
 * Pick Your Puppy Live -> Roezan list subscription tests. Roezan is always
 * mocked: no real API calls, no texts. Run: npm run test:sms
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  DEFAULT_SMS_CONFIG,
  buildRecord,
  recordAndSync,
  runSyncCycle,
  parseOnlyTo,
  toE164,
  type NewSmsRecord,
  type RegistrationInput,
  type SmsConfig,
  type SmsRecord,
  type SmsShow,
  type SmsStore,
} from "./engine";
import { RoezanClient, type FetchLike } from "./roezan";
import { decideListBinding, listNameMatchesShow, showDateLabels, type ListUse } from "./listBinding";
import { PYPL_SMS_CONSENT_RECORD_TEXT, PYPL_SMS_CONSENT_TEXT, PYPL_SMS_CONSENT_VERSION } from "./consent";

// ---------------------------------------------------------------------------
// Fixtures: the real December 26 setup (list 9488, 6 PM America/New_York).

const SHOW_AT = "2026-12-26T23:00:00.000Z"; // Sat Dec 26, 6 PM ET
const TZ = "America/New_York";
const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const LIST_ID = 9488;
const LIST_NAME = "Pick Your Puppy Live – December 26, 2026";
const OLD_LIST_ID = 9100;
const OLD_SHOW_AT = "2026-12-13T00:00:00.000Z"; // Dec 12, 7 PM ET
const API_KEY = "test-key-should-never-leak";
const NOW = new Date("2026-12-20T15:00:00.000Z");
const PHONE = "+16094406809";

/** In-memory SmsStore with the same claim/listDue rules as the Supabase one, and the table's check constraint. */
class MemoryStore implements SmsStore {
  rows = new Map<string, SmsRecord>();
  show: SmsShow | null = { eventId: EVENT_ID, showAt: SHOW_AT, timeZone: TZ, published: true, roezanListId: LIST_ID, roezanListShowAt: SHOW_AT };
  /** Uses recorded before these tests (e.g. a previous show's registrants). */
  priorUses: { listId: number; use: ListUse }[] = [];
  private n = 0;
  failInsert = false;

  async getShow() {
    return this.show;
  }
  async insert(rec: NewSmsRecord) {
    if (this.failInsert) throw new Error("db down");
    for (const r of this.rows.values()) {
      if (r.externalId === rec.externalId || (rec.inquiryId && r.inquiryId === rec.inquiryId)) throw new Error("duplicate key");
    }
    const row: SmsRecord = {
      ...rec,
      id: `row-${++this.n}`,
      roezanListId: null,
      roezanContactId: null,
      contactCreated: null,
      attempts: 0,
      claimedAt: null,
      lastError: null,
      lastHttpStatus: null,
      syncedAt: null,
    };
    this.check(row);
    this.rows.set(row.id, row);
    return { ...row };
  }
  async claim(id: string, now: Date, staleBefore: Date) {
    const r = this.rows.get(id);
    if (!r) return null;
    const stale = r.status === "in_progress" && !!r.claimedAt && Date.parse(r.claimedAt) < staleBefore.getTime();
    if (r.status !== "pending" && !stale) return null;
    r.status = "in_progress";
    r.claimedAt = now.toISOString();
    this.check(r);
    return { ...r };
  }
  async listDue(now: Date, staleBefore: Date, limit: number) {
    return [...this.rows.values()]
      .filter(
        (r) =>
          (r.status === "pending" && !!r.nextAttemptAt && Date.parse(r.nextAttemptAt) <= now.getTime()) ||
          (r.status === "in_progress" && !!r.claimedAt && Date.parse(r.claimedAt) < staleBefore.getTime()),
      )
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
  async update(id: string, patch: Partial<SmsRecord>) {
    const r = this.rows.get(id)!;
    Object.assign(r, patch);
    this.check(r);
  }
  async listUses(listId: number) {
    const uses = this.priorUses.filter((u) => u.listId === listId).map((u) => u.use);
    for (const r of this.rows.values()) {
      if (r.roezanListId === listId && (r.status === "registered" || r.status === "already_registered")) uses.push({ eventId: r.eventId, showAt: r.showAt });
    }
    return uses;
  }
  async samePhoneRows(phoneE164: string, eventId: string, excludeId: string) {
    return [...this.rows.values()].filter((r) => r.phoneE164 === phoneE164 && r.eventId === eventId && r.id !== excludeId).map((r) => ({ ...r }));
  }
  /** Mirrors constraint pypl_sms_send_requires_consent in supabase/043. */
  private check(r: SmsRecord) {
    if (r.status === "skipped" || r.status === "expired") return;
    assert.ok(r.smsConsent && r.consentText && r.consentedAt && r.phoneE164, `row ${r.id} would violate pypl_sms_send_requires_consent`);
  }
  only() {
    assert.equal(this.rows.size, 1);
    return [...this.rows.values()][0];
  }
}

type Call = { method: string; url: string; path: string; headers: Record<string, string>; body: unknown };
type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | "network" | "timeout" | "applied-then-timeout";
type Route = "lists" | "contact" | "contactLists" | "subscribe";

/**
 * Scripted Roezan Lists/Contacts API with a little state: contacts by phone
 * and their list memberships. A successful subscribe adds the membership
 * (creating the contact if new), as Roezan's queue would.
 */
class MockRoezan {
  calls: Call[] = [];
  replies: Record<Route, Reply[]> = { lists: [], contact: [], contactLists: [], subscribe: [] };
  lists = [
    { id: LIST_ID, account_id: 1, name: LIST_NAME, subscribed: 0 },
    { id: OLD_LIST_ID, account_id: 1, name: "Pick Your Puppy Live – December 12, 2026", subscribed: 12 },
  ];
  contacts = new Map<string, { id: number; opted_in: number; opted_out_at: string | null; deleted: number; invalid: number; lists: number[] }>();
  private nextContactId = 500;

  addContact(phone: string, over: Partial<{ opted_in: number; opted_out_at: string | null; deleted: number; invalid: number; lists: number[] }> = {}) {
    const c = { id: this.nextContactId++, opted_in: 1, opted_out_at: null, deleted: 0, invalid: 0, lists: [], ...over };
    this.contacts.set(phone, c);
    return c;
  }

  private route(method: string, path: string): Route {
    if (method === "GET" && path === "/api/integrations/lists") return "lists";
    if (method === "GET" && path === "/api/integrations/contacts") return "contact";
    if (method === "GET" && /^\/api\/integrations\/contacts\/\d+\/lists$/.test(path)) return "contactLists";
    if (method === "POST" && path === "/api/integrations/lists/subscribe") return "subscribe";
    throw new Error(`unexpected Roezan call ${method} ${path}`);
  }

  private subscribe(body: { phone: string; list: string }) {
    const c = this.contacts.get(body.phone) ?? this.addContact(body.phone);
    if (!c.lists.includes(Number(body.list))) c.lists.push(Number(body.list));
  }

  private defaultReply(route: Route, url: URL, body: unknown): Reply {
    if (route === "lists") return { status: 200, body: { lists: this.lists, message: "Lists fetched successfully." } };
    if (route === "contact") {
      const c = this.contacts.get(url.searchParams.get("phone") || "");
      if (!c) return { status: 404, body: { success: false, message: "Contact not found" } };
      return { status: 200, body: { success: true, contact: { id: c.id, phone_number: "1" + "x", opted_in: c.opted_in, opted_out_at: c.opted_out_at, deleted: c.deleted, invalid: c.invalid } } };
    }
    if (route === "contactLists") {
      const id = Number(url.pathname.split("/")[4]);
      const c = [...this.contacts.values()].find((x) => x.id === id);
      if (!c) return { status: 404, body: { message: "Contact not found" } };
      return { status: 200, body: { success: true, contact_id: id, lists: c.lists.map((l) => ({ id: l, name: "x", contacts_count: 1 })) } };
    }
    this.subscribe(body as { phone: string; list: string });
    return { status: 200, body: { message: "Subscribe queued" } };
  }

  fetch: FetchLike = async (url, init) => {
    const u = new URL(url);
    const headers = init.headers as Record<string, string>;
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const method = String(init.method);
    this.calls.push({ method, url, path: u.pathname, headers, body });
    const route = this.route(method, u.pathname);
    const reply = this.replies[route].shift() ?? this.defaultReply(route, u, body);
    if (reply === "network") throw new TypeError("fetch failed");
    if (reply === "timeout") throw Object.assign(new Error("aborted"), { name: "AbortError" });
    if (reply === "applied-then-timeout") {
      this.subscribe(body);
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    }
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json", ...(reply.headers || {}) },
    });
  };
  subscribes() {
    return this.calls.filter((c) => c.path === "/api/integrations/lists/subscribe");
  }
  contactCalls() {
    return this.calls.filter((c) => c.path.startsWith("/api/integrations/contacts"));
  }
}

const CFG: SmsConfig = { ...DEFAULT_SMS_CONFIG, enabled: true };

function input(over: Partial<RegistrationInput> = {}): RegistrationInput {
  return {
    inquiryId: "aaaaaaaa-0000-4000-8000-000000000001",
    show: { eventId: EVENT_ID, showAt: SHOW_AT },
    firstName: "Jordan",
    lastName: "Lee",
    email: "jordan@example.com",
    phone: "609-440-6809",
    smsConsent: true,
    consentVersion: PYPL_SMS_CONSENT_VERSION,
    sourceUrl: "https://thepuppyplugs.com/inquire?type=pypl",
    ip: "203.0.113.9",
    userAgent: "test-agent",
    ...over,
  };
}
const second = (over: Partial<RegistrationInput> = {}) => input({ inquiryId: "aaaaaaaa-0000-4000-8000-000000000002", ...over });

let store: MemoryStore;
let roezan: MockRoezan;
let client: RoezanClient;
beforeEach(() => {
  store = new MemoryStore();
  roezan = new MockRoezan();
  client = new RoezanClient(API_KEY, { fetch: roezan.fetch, baseUrl: "https://roezan.test" });
});

const later = (ms: number) => new Date(NOW.getTime() + ms);
const MIN = 60_000;
const OFF: SmsConfig = { ...CFG, enabled: false };

// ---------------------------------------------------------------------------

describe("consent wording", () => {
  it("is Roezan's prescribed template with only use case and brand filled in", () => {
    const useCase = "Pick Your Puppy Live event confirmation and reminder";
    const template =
      "Please send me [insert your use case] text messages. By clicking the checkbox, you agree to receive [use case] text messages from [Your Brand]. Message & Data Rates May Apply. Message frequency varies. Text HELP for help. Text STOP to stop.";
    const filled = template.replace("[insert your use case]", useCase).replace("[use case]", useCase).replace("[Your Brand]", "The Puppy Plugs");
    assert.equal(PYPL_SMS_CONSENT_TEXT, filled);
    assert.ok(PYPL_SMS_CONSENT_RECORD_TEXT.startsWith(PYPL_SMS_CONSENT_TEXT));
    assert.match(PYPL_SMS_CONSENT_RECORD_TEXT, /Privacy Policy \(https:\/\/thepuppyplugs\.com\/privacy\) Terms & Conditions \(https:\/\/thepuppyplugs\.com\/terms\)$/);
  });
});

describe("toE164", () => {
  it("normalizes US numbers and rejects unusable ones", () => {
    assert.equal(toE164("609-440-6809"), PHONE);
    assert.equal(toE164("(609) 440 6809"), PHONE);
    assert.equal(toE164("1 609 440 6809"), PHONE);
    assert.equal(toE164("+1 609 440 6809"), PHONE);
    assert.equal(toE164("+44 20 7946 0958"), "+442079460958");
    assert.equal(toE164("440-6809"), null);
    assert.equal(toE164("109-440-6809"), null);
    assert.equal(toE164("609-140-6809"), null);
    assert.equal(toE164(""), null);
    assert.equal(toE164(null), null);
  });
});

describe("consent record (unchanged)", () => {
  it("stores status, exact wording, version, time and source for a consenting registrant", () => {
    const r = buildRecord(input(), NOW);
    assert.equal(r.status, "pending");
    assert.equal(r.smsConsent, true);
    assert.equal(r.consentText, PYPL_SMS_CONSENT_RECORD_TEXT);
    assert.equal(r.consentVersion, PYPL_SMS_CONSENT_VERSION);
    assert.equal(r.consentedAt, NOW.toISOString());
    assert.equal(r.registrationSource, "pypl_registration_form");
    assert.equal(r.sourceUrl, "https://thepuppyplugs.com/inquire?type=pypl");
    assert.equal(r.consentIp, "203.0.113.9");
    assert.equal(r.phoneE164, PHONE);
  });

  it("records a non-consent with no wording or time, and never marks it for sending", () => {
    for (const smsConsent of [false, undefined, "true", 1, "on"]) {
      const r = buildRecord(input({ smsConsent }), NOW);
      assert.equal(r.status, "skipped");
      assert.equal(r.skipReason, "not_consented");
      assert.equal(r.smsConsent, false);
      assert.equal(r.consentText, null);
      assert.equal(r.consentedAt, null);
    }
  });

  it("skips consent given to unknown wording, a missing number or an unusable number", () => {
    assert.equal(buildRecord(input({ consentVersion: "old_v0" }), NOW).skipReason, "consent_version_mismatch");
    assert.equal(buildRecord(input({ phone: "" }), NOW).skipReason, "no_phone");
    assert.equal(buildRecord(input({ phone: "12345" }), NOW).skipReason, "invalid_phone");
  });
});

describe("list name and date", () => {
  it("reads the show date in the show's time zone", () => {
    assert.ok(showDateLabels(SHOW_AT, TZ).includes("December 26, 2026"));
    // 10 PM ET on Dec 26 is already Dec 27 in UTC.
    assert.ok(showDateLabels("2026-12-27T03:00:00.000Z", TZ).includes("December 26, 2026"));
  });

  it("accepts the list named for the show and refuses other dates", () => {
    assert.equal(listNameMatchesShow(LIST_NAME, SHOW_AT, TZ), true);
    assert.equal(listNameMatchesShow("PYPL - Dec 26, 2026", SHOW_AT, TZ), true);
    assert.equal(listNameMatchesShow("PYPL 12/26/2026", SHOW_AT, TZ), true);
    assert.equal(listNameMatchesShow("pick your puppy live december 26th 2026", SHOW_AT, TZ), true);
    assert.equal(listNameMatchesShow("Pick Your Puppy Live – December 12, 2026", SHOW_AT, TZ), false);
    assert.equal(listNameMatchesShow("Pick Your Puppy Live – December 26, 2025", SHOW_AT, TZ), false);
    assert.equal(listNameMatchesShow("Pick Your Puppy Live", SHOW_AT, TZ), false);
    assert.equal(listNameMatchesShow("Pick Your Puppy Live – December 2, 2026", SHOW_AT, TZ), false);
    assert.equal(listNameMatchesShow(LIST_NAME, "2026-12-02T23:00:00.000Z", TZ), false);
  });
});

describe("list binding (admin save rules)", () => {
  const base = { eventId: EVENT_ID, current: { showAt: SHOW_AT, listId: null as number | null, listShowAt: null as string | null }, newShowAt: SHOW_AT, priorUses: [] as ListUse[] };

  it("binds a newly entered list to the show time it was entered for", () => {
    assert.deepEqual(decideListBinding({ ...base, requestedListId: LIST_ID }), { ok: true, listId: LIST_ID, listShowAt: SHOW_AT });
  });

  it("clears the list when the show date changes without a new list", () => {
    const r = decideListBinding({ ...base, current: { showAt: SHOW_AT, listId: LIST_ID, listShowAt: SHOW_AT }, requestedListId: LIST_ID, newShowAt: "2027-01-09T23:00:00.000Z" });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.listId, null);
      assert.equal(r.listShowAt, null);
      assert.match(r.notice!, /cleared/);
    }
  });

  it("binds a new list entered together with a new date", () => {
    const r = decideListBinding({ ...base, current: { showAt: SHOW_AT, listId: LIST_ID, listShowAt: SHOW_AT }, requestedListId: 9600, newShowAt: "2027-01-09T23:00:00.000Z" });
    assert.deepEqual(r, { ok: true, listId: 9600, listShowAt: "2027-01-09T23:00:00.000Z" });
  });

  it("refuses a list that already received another show's registrants", () => {
    const r = decideListBinding({ ...base, requestedListId: OLD_LIST_ID, priorUses: [{ eventId: EVENT_ID, showAt: OLD_SHOW_AT }] });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /already used for an earlier show/);
  });

  it("allows re-entering this show's own list after a time correction", () => {
    const r = decideListBinding({ ...base, requestedListId: LIST_ID, newShowAt: "2026-12-27T00:00:00.000Z", priorUses: [{ eventId: EVENT_ID, showAt: SHOW_AT }] });
    assert.deepEqual(r, { ok: true, listId: LIST_ID, listShowAt: "2026-12-27T00:00:00.000Z" });
  });

  it("keeps the binding on unrelated saves, and clears it with the list", () => {
    const current = { showAt: SHOW_AT, listId: LIST_ID, listShowAt: SHOW_AT };
    assert.deepEqual(decideListBinding({ ...base, current, requestedListId: LIST_ID }), { ok: true, listId: LIST_ID, listShowAt: SHOW_AT });
    assert.deepEqual(decideListBinding({ ...base, current, requestedListId: undefined }), { ok: true, listId: LIST_ID, listShowAt: SHOW_AT });
    assert.deepEqual(decideListBinding({ ...base, current, requestedListId: null }), { ok: true, listId: null, listShowAt: null });
  });
});

describe("subscription (immediate attempt)", () => {
  it("subscribes a new number to the show's list with the documented request", async () => {
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "registered");

    const [lists, contact, sub] = roezan.calls;
    assert.equal(roezan.calls.length, 3);
    assert.equal(lists.method, "GET");
    assert.equal(lists.url, "https://roezan.test/api/integrations/lists");
    assert.equal(contact.url, "https://roezan.test/api/integrations/contacts?phone=%2B16094406809");
    assert.equal(sub.method, "POST");
    assert.equal(sub.url, "https://roezan.test/api/integrations/lists/subscribe");
    assert.equal(sub.headers["x-api-key"], API_KEY);
    assert.equal(sub.headers["Content-Type"], "application/json");
    assert.deepEqual(sub.body, { phone: PHONE, list: "9488", firstName: "Jordan", lastName: "Lee", email: "jordan@example.com" });

    const row = store.only();
    assert.equal(row.status, "registered");
    assert.equal(row.attempts, 1);
    assert.equal(row.roezanListId, LIST_ID);
    assert.equal(row.contactCreated, true);
    assert.equal(row.lastHttpStatus, 200);
    assert.ok(row.syncedAt);
  });

  it("subscribes an opted-in existing contact who isn't on the list yet", async () => {
    const c = roezan.addContact(PHONE, { lists: [OLD_LIST_ID] });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "registered");
    assert.deepEqual(roezan.calls.map((x) => x.path), ["/api/integrations/lists", "/api/integrations/contacts", `/api/integrations/contacts/${c.id}/lists`, "/api/integrations/lists/subscribe"]);
    assert.equal(store.only().roezanContactId, c.id);
    assert.equal(store.only().contactCreated, false);
  });

  it("does not subscribe someone already on the list (no second confirmation)", async () => {
    roezan.addContact(PHONE, { lists: [LIST_ID] });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "already_registered");
    assert.equal(roezan.subscribes().length, 0);
    assert.equal(store.only().status, "already_registered");
    assert.equal(store.only().roezanListId, LIST_ID);
  });

  it("never re-opts-in an unsubscribed contact", async () => {
    const cases: [Partial<{ opted_in: number; opted_out_at: string | null; deleted: number; invalid: number }>, string][] = [
      [{ opted_in: 0 }, "roezan_opted_out"],
      [{ opted_in: 1, opted_out_at: "2026-11-01T00:00:00.000Z" }, "roezan_opted_out"],
      [{ deleted: 1 }, "roezan_contact_deleted"],
      [{ invalid: 1 }, "roezan_invalid_number"],
    ];
    for (const [state, reason] of cases) {
      store = new MemoryStore();
      roezan = new MockRoezan();
      client = new RoezanClient(API_KEY, { fetch: roezan.fetch, baseUrl: "https://roezan.test" });
      roezan.addContact(PHONE, state);
      const res = await recordAndSync(store, client, CFG, input(), NOW);
      assert.equal(res.outcome, "skipped", JSON.stringify(state));
      assert.equal(store.only().status, "skipped");
      assert.equal(store.only().skipReason, reason);
      assert.equal(roezan.subscribes().length, 0, `no subscribe for ${JSON.stringify(state)}`);
      // ...and the scheduler never tries again.
      await runSyncCycle(store, client, CFG, { now: later(2 * 60 * MIN) });
      assert.equal(roezan.subscribes().length, 0);
    }
  });

  it("never contacts Roezan for someone who did not consent", async () => {
    const res = await recordAndSync(store, client, CFG, input({ smsConsent: false }), NOW);
    assert.equal(res.outcome, "skipped");
    assert.equal(roezan.calls.length, 0);
    await runSyncCycle(store, client, CFG, { now: later(30 * MIN) });
    assert.equal(roezan.contactCalls().length, 0);
    assert.equal(roezan.subscribes().length, 0);
  });

  it("uses only the four documented Lists/Contacts calls: no Events API, no opt-in endpoint", async () => {
    await recordAndSync(store, client, CFG, input(), NOW);
    roezan.addContact("+16094406810", { lists: [] });
    await recordAndSync(store, client, CFG, second({ phone: "609-440-6810" }), NOW);
    for (const c of roezan.calls) {
      assert.doesNotMatch(c.url, /\/events|optin|optout|unsubscribe/);
      assert.match(c.path, /^\/api\/integrations\/(lists|lists\/subscribe|contacts|contacts\/\d+\/lists)$/);
    }
  });

  it("records consent and waits, with no API calls, while sync is off", async () => {
    const res = await recordAndSync(store, null, OFF, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(roezan.calls.length, 0);
    const row = store.only();
    assert.equal(row.status, "pending");
    assert.equal(row.smsConsent, true);
    assert.equal(row.attempts, 0);
  });

  it("waits, without any Roezan call, when no list ID is set", async () => {
    store.show!.roezanListId = null;
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(roezan.calls.length, 0);
    assert.equal(store.only().status, "pending");
  });

  it("never sends to a list entered for a different show time", async () => {
    store.show!.roezanListShowAt = OLD_SHOW_AT;
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.match(res.reason!, /different show time/);
    assert.equal(roezan.calls.length, 0);
  });

  it("never sends to a list that already holds a previous show's registrants", async () => {
    store.priorUses.push({ listId: LIST_ID, use: { eventId: EVENT_ID, showAt: OLD_SHOW_AT } });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.match(res.reason!, /already holds registrants/);
    assert.equal(roezan.calls.length, 0);
  });

  it("never sends to last show's list, even if it was entered for this show by mistake", async () => {
    store.show!.roezanListId = OLD_LIST_ID;
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.match(res.reason!, /not named for this show's date/);
    assert.equal(roezan.contactCalls().length, 0);
    assert.equal(roezan.subscribes().length, 0);
  });

  it("waits when the list doesn't exist in Roezan, or the lists can't be read", async () => {
    store.show!.roezanListId = 1234;
    assert.match((await recordAndSync(store, client, CFG, input(), NOW)).reason!, /not found/);
    store.show!.roezanListId = LIST_ID;
    roezan.replies.lists.push({ status: 401, body: { error: "Unauthorized" } });
    assert.match((await recordAndSync(store, client, CFG, second(), NOW)).reason!, /could not be read/);
    assert.equal(roezan.subscribes().length, 0);
  });

  it("never throws when the database or Roezan is down (registration must still succeed)", async () => {
    store.failInsert = true;
    const a = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(a.outcome, "error");
    assert.equal(roezan.calls.length, 0, "no consent record -> nothing sent");

    store.failInsert = false;
    const throwingClient = new RoezanClient(API_KEY, {
      fetch: async () => {
        throw new Error("boom");
      },
    });
    const b = await recordAndSync(store, throwingClient, CFG, input(), NOW);
    assert.equal(b.outcome, "not_ready");
    assert.equal(store.only().status, "pending");
  });

  it("stays within its time budget: no request is started once the deadline has passed", async () => {
    const late = new RoezanClient(API_KEY, { fetch: roezan.fetch, baseUrl: "https://roezan.test", deadlineAt: Date.now() - 1 });
    const res = await recordAndSync(store, late, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(roezan.calls.length, 0);
    assert.equal(store.only().status, "pending");
  });
});

describe("duplicates", () => {
  it("someone who registers twice is subscribed once", async () => {
    await recordAndSync(store, client, CFG, input(), NOW);
    const res = await recordAndSync(store, client, CFG, second(), later(MIN));
    assert.equal(res.outcome, "already_registered");
    assert.equal(roezan.subscribes().length, 1);
    const row2 = store.rows.get("row-2")!;
    assert.equal(row2.status, "already_registered");
    assert.equal(row2.skipReason, "same_phone_already_subscribed");
    // Second registration made no contact or subscribe calls, only the list check.
    assert.equal(roezan.contactCalls().length, 1);
  });

  it("waits while another registration with the same number is mid-flight", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    await store.claim("row-1", NOW, later(-10 * MIN)); // another run is sending row-1
    const res = await recordAndSync(store, client, CFG, second(), NOW);
    assert.equal(res.outcome, "held");
    assert.equal(roezan.subscribes().length, 0);
    const row2 = store.rows.get("row-2")!;
    assert.equal(row2.status, "pending");
    assert.equal(row2.attempts, 0);
  });

  it("a subscribe whose answer was lost is not repeated once Roezan has it", async () => {
    roezan.replies.subscribe.push("applied-then-timeout");
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "retry");
    assert.equal(store.only().nextAttemptAt, later(2 * MIN).toISOString(), "waits for Roezan's queue");

    const s = await runSyncCycle(store, client, CFG, { now: later(3 * MIN) });
    assert.equal(s.outcomes.already_registered, 1);
    assert.equal(roezan.subscribes().length, 1, "not subscribed a second time");
    assert.equal(store.only().status, "already_registered");
  });

  it("concurrent immediate attempt and scheduler send one subscribe", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    await Promise.all([runSyncCycle(store, client, CFG, { now: NOW }), runSyncCycle(store, client, CFG, { now: NOW })]);
    assert.equal(roezan.subscribes().length, 1);
    assert.equal(store.only().status, "registered");
  });

  it("later passes leave a subscribed row alone", async () => {
    await recordAndSync(store, client, CFG, input(), NOW);
    await runSyncCycle(store, client, CFG, { now: later(30 * MIN) });
    await runSyncCycle(store, client, CFG, { now: later(90 * MIN) });
    assert.equal(roezan.subscribes().length, 1);
    assert.equal(roezan.contactCalls().length, 1);
  });
});

describe("Roezan answers and retries", () => {
  it("400 (phone could not be parsed): skipped, not retried", async () => {
    roezan.replies.subscribe.push({ status: 400, body: { message: "phone could not be parsed" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().status, "skipped");
    assert.equal(store.only().skipReason, "roezan_invalid_phone");
    await runSyncCycle(store, client, CFG, { now: later(2 * 60 * MIN) });
    assert.equal(roezan.subscribes().length, 1);
  });

  it("422: failed for review, not retried", async () => {
    roezan.replies.subscribe.push({ status: 422, body: { message: "phone or list is missing" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().status, "failed");
    assert.match(store.only().lastError!, /subscribe: 422: phone or list is missing/);
  });

  it("retries a 5xx with the identical request, then succeeds once", async () => {
    roezan.replies.subscribe.push({ status: 503, body: { message: "try again" } });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "retry");
    assert.equal(store.only().attempts, 1);
    assert.equal(store.only().nextAttemptAt, later(2 * MIN).toISOString());

    await runSyncCycle(store, client, CFG, { now: later(MIN) }); // not due yet
    assert.equal(roezan.subscribes().length, 1);

    const s = await runSyncCycle(store, client, CFG, { now: later(3 * MIN) });
    assert.equal(s.outcomes.registered, 1);
    const [a, b] = roezan.subscribes();
    assert.deepEqual(b.body, a.body);
    assert.equal(store.only().attempts, 2);
  });

  it("network errors and timeouts on the contact check are retried", async () => {
    roezan.replies.contact.push("network");
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().status, "pending");
    assert.match(store.only().lastError!, /GET contact: no response network_error/);
    roezan.replies.contact.push("timeout");
    await runSyncCycle(store, client, CFG, { now: later(5 * MIN) });
    assert.equal(store.only().attempts, 2);
    assert.match(store.only().lastError!, /timeout/);
    assert.equal(roezan.subscribes().length, 0);
  });

  it("429 waits at least Retry-After", async () => {
    roezan.replies.subscribe.push({ status: 429, body: { code: "burst_limit_exceeded", message: "slow down" }, headers: { "Retry-After": "600" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().nextAttemptAt, later(10 * MIN).toISOString());
  });

  it("401/403: held without using up attempts, and the pass stops sending", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    await recordAndSync(store, null, OFF, second({ phone: "609-440-6810" }), NOW);
    roezan.replies.contact.push({ status: 403, body: { code: "insufficient_scope", message: "contacts:read needed" } });
    const s = await runSyncCycle(store, client, CFG, { now: later(MIN) });
    assert.equal(s.outcomes.held, 2);
    assert.equal(roezan.contactCalls().length, 1, "second row not attempted after the refusal");
    assert.match(s.stoppedEarly!, /insufficient_scope/);
    for (const r of store.rows.values()) {
      assert.equal(r.status, "pending");
      assert.equal(r.attempts, 0);
    }
  });

  it("gives up as failed after the maximum attempts", async () => {
    const cfg = { ...CFG, maxAttempts: 3 };
    for (let i = 0; i < 3; i++) roezan.replies.subscribe.push({ status: 500, body: { message: "down" } });
    await recordAndSync(store, client, cfg, input(), NOW);
    await runSyncCycle(store, client, cfg, { now: later(3 * MIN) });
    await runSyncCycle(store, client, cfg, { now: later(10 * MIN) });
    assert.equal(store.only().status, "failed");
    assert.equal(store.only().attempts, 3);
    await runSyncCycle(store, client, cfg, { now: later(120 * MIN) });
    assert.equal(roezan.subscribes().length, 3);
  });

  it("an abandoned claim is picked up later, once", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    assert.ok(await store.claim("row-1", NOW, later(-10 * MIN)));
    let s = await runSyncCycle(store, client, CFG, { now: later(MIN) });
    assert.equal(s.considered, 0);
    s = await runSyncCycle(store, client, CFG, { now: later(11 * MIN) });
    assert.equal(s.outcomes.registered, 1);
    assert.equal(roezan.subscribes().length, 1);
  });

  it("no secret in any stored row", async () => {
    roezan.replies.subscribe.push({ status: 500, body: { message: "server error" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    for (const r of store.rows.values()) assert.ok(!JSON.stringify(r).includes(API_KEY));
  });
});

describe("scheduler", () => {
  it("waiting rows go out once sync is switched on", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    const off = await runSyncCycle(store, null, OFF, { now: later(5 * MIN) });
    assert.match(off.skippedReason!, /sync is off/);
    assert.equal(roezan.calls.length, 0);
    const on = await runSyncCycle(store, client, CFG, { now: later(10 * MIN) });
    assert.equal(on.outcomes.registered, 1);
  });

  it("expires rows once the show is over, without contacting Roezan about them", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    const s = await runSyncCycle(store, client, CFG, { now: new Date(Date.parse(SHOW_AT) + 61 * MIN) });
    assert.equal(s.outcomes.expired, 1);
    assert.equal(roezan.contactCalls().length, 0);
    assert.equal(roezan.subscribes().length, 0);
  });

  it("still subscribes a late joiner within an hour of the start", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    const s = await runSyncCycle(store, client, CFG, { now: new Date(Date.parse(SHOW_AT) + 10 * MIN) });
    assert.equal(s.outcomes.registered, 1);
  });

  it("never sends a previous show's waiting rows to the next show's list", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    const next = "2027-01-09T23:00:00.000Z";
    store.show = { ...store.show!, showAt: next, roezanListId: 9600, roezanListShowAt: next };
    roezan.lists.push({ id: 9600, account_id: 1, name: "Pick Your Puppy Live – January 9, 2027", subscribed: 0 });
    const s = await runSyncCycle(store, client, CFG, { now: later(MIN) });
    assert.equal(s.outcomes.expired, 1);
    assert.equal(roezan.subscribes().length, 0);
  });

  it("ROEZAN_SMS_ONLY_TO: only listed numbers are sent; others wait", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    await recordAndSync(store, null, OFF, second({ phone: "6094406810" }), NOW);
    const cfg = { ...CFG, onlyTo: ["+16094406810"] };
    const s = await runSyncCycle(store, client, cfg, { now: later(MIN) });
    assert.equal(s.outcomes.registered, 1);
    assert.equal(s.outcomes.held, 1);
    assert.deepEqual(roezan.subscribes().map((p) => (p.body as { phone: string }).phone), ["+16094406810"]);
    assert.ok(!roezan.contactCalls().some((c) => c.url.includes("6809")), "held number never looked up");
  });

  it("ROEZAN_SMS_ONLY_TO filled in but unreadable: everyone waits (fail-safe), and the reason is recorded", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    const cfg = { ...CFG, onlyTo: parseOnlyTo("my phone") };
    assert.deepEqual(cfg.onlyTo, []);
    const s = await runSyncCycle(store, client, cfg, { now: later(MIN) });
    assert.equal(s.outcomes.held, 1);
    assert.equal(roezan.subscribes().length, 0);
    assert.match([...store.rows.values()][0].lastError || "", /ROEZAN_SMS_ONLY_TO is set but has no readable number/);
    const dry = await runSyncCycle(store, client, cfg, { now: later(2 * MIN), dryRun: true });
    assert.equal(dry.plan!.length, 0);
    assert.equal(parseOnlyTo(""), undefined);
    assert.equal(parseOnlyTo(undefined), undefined);
  });

  it("dry run: reports, writes nothing, and only reads the list", async () => {
    await recordAndSync(store, null, OFF, input(), NOW);
    const before = JSON.stringify([...store.rows.values()]);
    const s = await runSyncCycle(store, client, CFG, { now: later(MIN), dryRun: true });
    assert.equal(s.plan!.length, 1);
    assert.equal(s.plan![0].phone, "+1***6809");
    assert.deepEqual(roezan.calls.map((c) => `${c.method} ${c.path}`), ["GET /api/integrations/lists"]);
    assert.equal(JSON.stringify([...store.rows.values()]), before);
  });
});

describe("RoezanClient over real HTTP (local mock server)", () => {
  it("sends the key only in x-api-key, encodes the phone, parses errors and Retry-After", async () => {
    const seen: { method?: string; url?: string; headers?: Record<string, string | string[] | undefined>; body?: string }[] = [];
    const server: Server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, headers: req.headers, body });
        if (req.method === "GET" && req.url === "/api/integrations/lists") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ lists: [{ id: LIST_ID, name: LIST_NAME }] }));
        } else if (req.method === "GET") {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ success: false }));
        } else {
          res.writeHead(429, { "content-type": "application/json", "retry-after": "30" });
          res.end(JSON.stringify({ code: "burst_limit_exceeded", message: "Too many writes", retry_after: 30 }));
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const { port } = server.address() as AddressInfo;
      const c = new RoezanClient(API_KEY, { baseUrl: `http://127.0.0.1:${port}/` });
      const lists = await c.getLists();
      assert.ok(lists.ok && lists.data.lists![0].id === LIST_ID);
      const contact = await c.getContactByPhone(PHONE);
      assert.equal(contact.ok, false);
      if (!contact.ok) assert.equal(contact.status, 404);
      const sub = await c.subscribeToList({ phone: PHONE, list: "9488", firstName: "Jordan" });
      assert.equal(sub.ok, false);
      if (!sub.ok) {
        assert.equal(sub.status, 429);
        assert.equal(sub.code, "burst_limit_exceeded");
        assert.equal(sub.retryAfterSec, 30);
        assert.ok(!sub.message.includes(API_KEY));
      }
      assert.equal(seen[1].url, "/api/integrations/contacts?phone=%2B16094406809");
      assert.equal(seen[2].method, "POST");
      assert.equal(seen[2].url, "/api/integrations/lists/subscribe");
      assert.equal(seen[2].headers!["x-api-key"], API_KEY);
      assert.equal(seen[2].headers!["authorization"], undefined);
      assert.deepEqual(JSON.parse(seen[2].body!), { phone: PHONE, list: "9488", firstName: "Jordan" });
    } finally {
      server.close();
    }
  });
});
