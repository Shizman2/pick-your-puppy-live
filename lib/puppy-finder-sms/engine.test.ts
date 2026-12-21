/**
 * Puppy Finder -> Roezan tests: consent records, the "Puppy Finder" list and
 * the one confirmation text. Roezan is always mocked: no real API calls, no
 * texts. Run: npm run test:pfsms
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_PF_CONFIG,
  buildRecord,
  idempotencyKeyFor,
  recordAndSync,
  runSyncCycle,
  type NewPfRecord,
  type PfConfig,
  type PfInput,
  type PfRecord,
  type PfStore,
} from "./engine";
import {
  PUPPY_FINDER_OFFERS_LABEL,
  PUPPY_FINDER_OFFERS_RECORD_TEXT,
  PUPPY_FINDER_OFFERS_TEXT,
  PUPPY_FINDER_SMS_CONSENT_VERSION,
  PUPPY_FINDER_UPDATES_LABEL,
  PUPPY_FINDER_UPDATES_RECORD_TEXT,
  PUPPY_FINDER_UPDATES_TEXT,
  confirmationMessage,
} from "./consent";
import { RoezanClient, type FetchLike } from "../pypl-sms/roezan";
import { PUPPY_INQUIRY_PROGRAM, puppyKeyFromSourceUrl } from "../puppy-inquiry-sms/program";
import {
  PUPPY_INQUIRY_OFFERS_TEXT,
  PUPPY_INQUIRY_SMS_CONSENT_VERSION,
  PUPPY_INQUIRY_UPDATES_RECORD_TEXT,
  PUPPY_INQUIRY_UPDATES_TEXT,
  inquiryConfirmationMessage,
} from "../puppy-inquiry-sms/consent";
import { PUPPY_FINDER_PROGRAM, parseOnlyTo } from "./engine";
import { DEFAULT_MARKETING_CONFIG, runMarketingCycle, type MarketingConfig, type MarketingStore } from "../marketing-sms/engine";
import { MARKETING_LIST_NAME, PYPL_MARKETING_SMS_CONSENT_VERSION, marketingConfirmationMessage } from "../marketing-sms/consent";
import { PYPL_MARKETING_PROGRAM } from "../marketing-sms/program";

const API_KEY = "test-key-should-never-leak";
const NOW = new Date("2026-12-20T15:00:00.000Z");
const PHONE = "+16094406809";
const PF_LIST_ID = 9700;
const PYPL_LIST_ID = 9488;
const MIN = 60 * 1000;

/** In-memory PfStore + MarketingStore with the Supabase store's claim/list rules and the table's check constraints. */
class MemoryStore implements PfStore, MarketingStore {
  rows = new Map<string, PfRecord>();
  private n = 0;
  failInsert = false;
  clock = NOW;

  async insert(rec: NewPfRecord) {
    if (this.failInsert) throw new Error("db down");
    for (const r of this.rows.values()) if (rec.inquiryId && r.inquiryId === rec.inquiryId) throw new Error("duplicate key");
    const row: PfRecord = {
      ...rec,
      id: `00000000-0000-4000-8000-${String(++this.n).padStart(12, "0")}`,
      roezanListId: null,
      roezanContactId: null,
      listStatus: null,
      confirmationSentAt: null,
      attempts: 0,
      claimedAt: null,
      lastError: null,
      lastHttpStatus: null,
      marketingListId: null,
      marketingListStatus: null,
      marketingConfirmationSentAt: null,
      marketingAttempts: 0,
      marketingClaimedAt: null,
      marketingLastError: null,
      marketingLastHttpStatus: null,
      createdAt: this.clock.toISOString(),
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
  async listDue(now: Date, staleBefore: Date, limit: number, consentSource: string) {
    return [...this.rows.values()]
      .filter((r) => r.consentSource === consentSource)
      .filter(
        (r) =>
          (r.status === "pending" && !!r.nextAttemptAt && Date.parse(r.nextAttemptAt) <= now.getTime()) ||
          (r.status === "in_progress" && !!r.claimedAt && Date.parse(r.claimedAt) < staleBefore.getTime()),
      )
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
  async update(id: string, patch: Partial<PfRecord>) {
    const r = this.rows.get(id)!;
    Object.assign(r, patch);
    this.check(r);
  }
  async samePhoneRows(phoneE164: string, since: Date, excludeId: string, consentSource: string) {
    return [...this.rows.values()]
      .filter((r) => r.consentSource === consentSource && r.phoneE164 === phoneE164 && Date.parse(r.createdAt) >= since.getTime() && r.id !== excludeId)
      .map((r) => ({ ...r }));
  }
  async claimMarketing(id: string, now: Date, staleBefore: Date) {
    const r = this.rows.get(id);
    if (!r) return null;
    const stale = r.marketingStatus === "in_progress" && !!r.marketingClaimedAt && Date.parse(r.marketingClaimedAt) < staleBefore.getTime();
    if (r.marketingStatus !== "pending" && !stale) return null;
    r.marketingStatus = "in_progress";
    r.marketingClaimedAt = now.toISOString();
    this.check(r);
    return { ...r };
  }
  async listMarketingDue(now: Date, staleBefore: Date, limit: number) {
    return [...this.rows.values()]
      .filter(
        (r) =>
          (r.marketingStatus === "pending" && !!r.marketingNextAttemptAt && Date.parse(r.marketingNextAttemptAt) <= now.getTime()) ||
          (r.marketingStatus === "in_progress" && !!r.marketingClaimedAt && Date.parse(r.marketingClaimedAt) < staleBefore.getTime()),
      )
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
  async marketingRowsForPhone(phoneE164: string, since: Date, excludeId: string) {
    return [...this.rows.values()]
      .filter((r) => r.marketingStatus !== null && r.phoneE164 === phoneE164 && Date.parse(r.createdAt) >= since.getTime() && r.id !== excludeId)
      .map((r) => ({ ...r }));
  }
  /** Mirrors the check constraints in supabase/047 and 048. */
  private check(r: PfRecord) {
    for (const [given, text, version, at] of [
      [r.updatesConsent, r.updatesConsentText, r.updatesConsentVersion, r.updatesConsentedAt],
      [r.offersConsent, r.offersConsentText, r.offersConsentVersion, r.offersConsentedAt],
    ] as const) {
      if (given) assert.ok(text && version && at, `row ${r.id}: consent given without wording/version/time`);
      else assert.ok(!text && !at, `row ${r.id}: consent not given but wording/time stored`);
    }
    if (r.status !== "skipped" && r.status !== "expired") assert.ok(r.updatesConsent && r.phoneE164, `row ${r.id} would violate puppy_finder_sms_send_requires_consent`);
    if (r.marketingStatus !== null && r.marketingStatus !== "skipped" && r.marketingStatus !== "expired")
      assert.ok(r.offersConsent && r.phoneE164, `row ${r.id} would violate puppy_finder_sms_marketing_requires_consent`);
  }
  only() {
    assert.equal(this.rows.size, 1);
    return [...this.rows.values()][0];
  }
}

type Call = { method: string; path: string; headers: Record<string, string>; body: unknown };
type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | "network" | "timeout";
type Route = "lists" | "createList" | "contact" | "contactLists" | "subscribe" | "send";

/** Scripted Roezan with contacts, list memberships, idempotent sends and create-by-name lists. */
class MockRoezan {
  calls: Call[] = [];
  replies: Record<Route, Reply[]> = { lists: [], createList: [], contact: [], contactLists: [], subscribe: [], send: [] };
  lists: { id: number; name: string }[] = [
    { id: PYPL_LIST_ID, name: "Pick Your Puppy Live – December 26, 2026" },
    { id: PF_LIST_ID, name: "Puppy Finder" },
  ];
  contacts = new Map<string, { id: number; opted_in: number; opted_out_at: string | null; deleted: number; invalid: number; lists: number[] }>();
  /** Idempotency-Key -> number of messages actually sent for it. */
  sent = new Map<string, number>();
  private nextId = 500;

  addContact(phone: string, over: Partial<{ opted_in: number; opted_out_at: string | null; deleted: number; invalid: number; lists: number[] }> = {}) {
    const c = { id: this.nextId++, opted_in: 1, opted_out_at: null, deleted: 0, invalid: 0, lists: [], ...over };
    this.contacts.set(phone, c);
    return c;
  }
  private route(method: string, path: string): Route {
    if (method === "GET" && path === "/api/integrations/lists") return "lists";
    if (method === "POST" && path === "/api/integrations/lists") return "createList";
    if (method === "GET" && path === "/api/integrations/contacts") return "contact";
    if (method === "GET" && /^\/api\/integrations\/contacts\/\d+\/lists$/.test(path)) return "contactLists";
    if (method === "POST" && path === "/api/integrations/lists/subscribe") return "subscribe";
    if (method === "POST" && path === "/api/integrations/message/send") return "send";
    throw new Error(`unexpected Roezan call ${method} ${path}`);
  }
  private defaultReply(route: Route, url: URL, body: Record<string, unknown>, headers: Record<string, string>): Reply {
    if (route === "lists") return { status: 200, body: { lists: this.lists } };
    if (route === "createList") {
      const existing = this.lists.find((l) => l.name.toLowerCase() === String(body.name).toLowerCase());
      if (existing) return { status: 200, body: { ...existing, created: false } };
      const l = { id: this.nextId++, name: String(body.name) };
      this.lists.push(l);
      return { status: 201, body: { ...l, created: true } };
    }
    if (route === "contact") {
      const c = this.contacts.get(url.searchParams.get("phone") || "");
      if (!c) return { status: 404, body: { success: false, message: "Contact not found" } };
      return { status: 200, body: { success: true, contact: { id: c.id, opted_in: c.opted_in, opted_out_at: c.opted_out_at, deleted: c.deleted, invalid: c.invalid } } };
    }
    if (route === "contactLists") {
      const id = Number(url.pathname.split("/")[4]);
      const c = [...this.contacts.values()].find((x) => x.id === id);
      return { status: 200, body: { success: true, lists: (c?.lists || []).map((l) => ({ id: l })) } };
    }
    if (route === "subscribe") {
      const c = this.contacts.get(String(body.phone)) ?? this.addContact(String(body.phone));
      if (!c.lists.includes(Number(body.list))) c.lists.push(Number(body.list));
      return { status: 200, body: { message: "Subscribe queued" } };
    }
    const key = headers["Idempotency-Key"];
    if (!this.sent.has(key)) this.sent.set(key, 1); // a replay with the same key sends nothing new
    return { status: 202, body: { success: true } };
  }
  fetch: FetchLike = async (url, init) => {
    const u = new URL(url);
    const headers = init.headers as Record<string, string>;
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const method = String(init.method);
    this.calls.push({ method, path: u.pathname, headers, body });
    const route = this.route(method, u.pathname);
    const reply = this.replies[route].shift() ?? this.defaultReply(route, u, body || {}, headers);
    if (reply === "network") throw new TypeError("fetch failed");
    if (reply === "timeout") throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json", ...(reply.headers || {}) },
    });
  };
  of(path: string) {
    return this.calls.filter((c) => c.path === path);
  }
  sends() {
    return this.of("/api/integrations/message/send");
  }
  subscribes() {
    return this.of("/api/integrations/lists/subscribe");
  }
  textsDelivered() {
    return [...this.sent.values()].reduce((a, b) => a + b, 0);
  }
}

const CFG: PfConfig = { ...DEFAULT_PF_CONFIG, enabled: true };
const input = (over: Partial<PfInput> = {}): PfInput => ({
  inquiryId: `inq-${Math.random().toString(36).slice(2)}`,
  contactId: "contact-1",
  firstName: "Jordan",
  lastName: "Smith",
  email: "jordan@example.com",
  phone: "(609) 440-6809",
  updatesConsent: true,
  offersConsent: false,
  consentVersion: PUPPY_FINDER_SMS_CONSENT_VERSION,
  sourceUrl: "https://thepuppyplugs.com/puppy-finder",
  ip: "203.0.113.9",
  userAgent: "test-agent",
  ...over,
});

let store: MemoryStore;
let roezan: MockRoezan;
let client: RoezanClient;
beforeEach(() => {
  store = new MemoryStore();
  roezan = new MockRoezan();
  client = new RoezanClient(API_KEY, { fetch: roezan.fetch, baseUrl: "https://roezan.test" });
});

describe("consent wording (Roezan template, one use case per box)", () => {
  const template = (useCase: string) =>
    `Please send me ${useCase} text messages. By clicking the checkbox, you agree to receive ${useCase} text messages from The Puppy Plugs. Message & Data Rates May Apply. Message frequency varies. Text HELP for help. Text STOP to stop.`;

  it("uses the exact template for each box, with its own use case", () => {
    assert.equal(PUPPY_FINDER_UPDATES_TEXT, template("Puppy Finder request update"));
    assert.equal(PUPPY_FINDER_OFFERS_TEXT, template("Offers & Puppy Updates marketing"));
    assert.equal(PUPPY_FINDER_UPDATES_LABEL, "Puppy Finder Updates");
    assert.equal(PUPPY_FINDER_OFFERS_LABEL, "Offers & Puppy Updates");
  });

  it("stores each wording with the Privacy Policy and Terms links", () => {
    for (const t of [PUPPY_FINDER_UPDATES_RECORD_TEXT, PUPPY_FINDER_OFFERS_RECORD_TEXT]) {
      assert.match(t, /Privacy Policy \(https:\/\/thepuppyplugs\.com\/privacy\) Terms & Conditions \(https:\/\/thepuppyplugs\.com\/terms\)$/);
    }
  });

  it("the confirmation text carries the opt-in disclosures", () => {
    const m = confirmationMessage("Jordan");
    assert.match(m, /^The Puppy Plugs: Thanks, Jordan!/);
    for (const part of [/Puppy Finder Updates/, /Msg frequency varies/, /Msg & data rates may apply/, /Reply HELP for help/, /STOP to opt out/]) assert.match(m, part);
    assert.ok(m.length <= 306, `two SMS segments at most (${m.length})`);
    assert.equal(confirmationMessage("  <b>Jo$hn</b>  ").startsWith("The Puppy Plugs: Thanks, bJohnb!"), true, "only letters kept in the name");
    assert.match(confirmationMessage(""), /^The Puppy Plugs: Thanks! /);
  });

  it("the form shows both boxes unchecked, optional, each with both links, and the contact box no longer mentions texts", () => {
    const src = readFileSync("app/(public)/puppy-finder/FinderForm.tsx", "utf8");
    assert.match(src, /useState\(false\);\s*const \[smsOffers, setSmsOffers\] = useState\(false\)/);
    assert.doesNotMatch(src, /setError\([^)]*text message box[^)]*\)\s*;\s*return;\s*}\s*if \(!smsUpdates/, "no box is required");
    assert.match(src, /I agree to be contacted by phone or email about my Puppy Finder request\./);
    assert.doesNotMatch(src, /phone, text, or email/);
    assert.equal((src.match(/<SmsConsentBox/g) || []).length, 2);
    assert.match(src, /PUPPY_FINDER_SMS_PRIVACY_URL[\s\S]*PUPPY_FINDER_SMS_TERMS_URL/);
    assert.doesNotMatch(src, /<SmsConsentBox[^>]*required/);
  });
});

describe("consent records", () => {
  it("records each consent independently with its own wording, version, time and source", () => {
    const r = buildRecord(input({ updatesConsent: true, offersConsent: true }), NOW);
    assert.equal(r.updatesConsent, true);
    assert.equal(r.updatesConsentText, PUPPY_FINDER_UPDATES_RECORD_TEXT);
    assert.equal(r.updatesConsentVersion, PUPPY_FINDER_SMS_CONSENT_VERSION);
    assert.equal(r.updatesConsentedAt, NOW.toISOString());
    assert.equal(r.offersConsent, true);
    assert.equal(r.offersConsentText, PUPPY_FINDER_OFFERS_RECORD_TEXT);
    assert.equal(r.offersConsentedAt, NOW.toISOString());
    assert.equal(r.consentSource, "puppy_finder_form");
    assert.equal(r.sourceUrl, "https://thepuppyplugs.com/puppy-finder");
    assert.equal(r.consentIp, "203.0.113.9");
    assert.equal(r.consentUserAgent, "test-agent");
    assert.equal(r.phoneE164, PHONE);
    assert.equal(r.status, "pending");
  });

  it("marketing only: recorded, nothing sent to Roezan", async () => {
    const res = await recordAndSync(store, client, CFG, input({ updatesConsent: false, offersConsent: true }), NOW);
    assert.equal(res.outcome, "skipped");
    const row = store.only();
    assert.equal(row.offersConsent, true);
    assert.equal(row.updatesConsent, false);
    assert.equal(row.skipReason, "not_consented");
    assert.equal(roezan.calls.length, 0);
  });

  it("no SMS consent at all: recorded as skipped, no Roezan calls", async () => {
    const res = await recordAndSync(store, client, CFG, input({ updatesConsent: false }), NOW);
    assert.equal(res.outcome, "skipped");
    assert.equal(store.only().updatesConsentText, null);
    assert.equal(roezan.calls.length, 0);
  });

  it("only literal true counts; a wrong wording version records no consent", async () => {
    for (const v of ["true", 1, "on", null]) assert.equal(buildRecord(input({ updatesConsent: v }), NOW).updatesConsent, false);
    const r = buildRecord(input({ consentVersion: "old_v0", offersConsent: true }), NOW);
    assert.equal(r.updatesConsent, false);
    assert.equal(r.offersConsent, false);
    assert.equal(r.skipReason, "consent_version_mismatch");
  });

  it("consent without a usable number is kept but never sent", async () => {
    await recordAndSync(store, client, CFG, input({ phone: "" }), NOW);
    await recordAndSync(store, client, CFG, input({ phone: "123" }), NOW);
    const reasons = [...store.rows.values()].map((r) => [r.updatesConsent, r.skipReason]);
    assert.deepEqual(reasons, [[true, "no_phone"], [true, "invalid_phone"]]);
    assert.equal(roezan.calls.length, 0);
  });
});

describe("Roezan: list and confirmation", () => {
  it("new customer: subscribed to Puppy Finder, then one confirmation with a stable Idempotency-Key", async () => {
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "sent");
    const row = store.only();
    assert.equal(row.status, "sent");
    assert.equal(row.listStatus, "subscribed");
    assert.equal(row.roezanListId, PF_LIST_ID);
    assert.equal(row.confirmationSentAt, NOW.toISOString());
    assert.equal(roezan.subscribes().length, 1);
    assert.deepEqual(roezan.subscribes()[0].body, { phone: PHONE, list: String(PF_LIST_ID), firstName: "Jordan", lastName: "Smith", email: "jordan@example.com" });
    assert.equal(roezan.sends().length, 1);
    assert.equal(roezan.sends()[0].headers["Idempotency-Key"], idempotencyKeyFor(row));
    assert.equal((roezan.sends()[0].body as { message: string }).message, confirmationMessage("Jordan"));
    assert.equal(roezan.textsDelivered(), 1);
  });

  it("returning customer already on the list: not subscribed again, still one confirmation for the new request", async () => {
    roezan.addContact(PHONE, { lists: [PF_LIST_ID] });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "sent");
    assert.equal(store.only().listStatus, "already_subscribed");
    assert.equal(roezan.subscribes().length, 0);
    assert.equal(roezan.sends().length, 1);
  });

  it("existing Roezan contact not yet on the list: subscribed, then confirmed", async () => {
    roezan.addContact(PHONE, { lists: [PYPL_LIST_ID] });
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().listStatus, "subscribed");
    assert.equal(roezan.subscribes().length, 1);
    assert.equal(roezan.subscribes()[0].body && (roezan.subscribes()[0].body as { list: string }).list, String(PF_LIST_ID));
  });

  for (const [name, over, reason] of [
    ["opted out (opted_in 0)", { opted_in: 0 }, "roezan_opted_out"],
    ["opted out (opted_out_at set)", { opted_out_at: "2026-11-01T00:00:00Z" }, "roezan_opted_out"],
    ["deleted", { deleted: 1 }, "roezan_contact_deleted"],
    ["invalid number", { invalid: 1 }, "roezan_invalid_number"],
  ] as const) {
    it(`respects an existing opt-out: ${name} is never subscribed or texted`, async () => {
      roezan.addContact(PHONE, over);
      const res = await recordAndSync(store, client, CFG, input(), NOW);
      assert.equal(res.outcome, "skipped");
      assert.equal(store.only().skipReason, reason);
      assert.equal(roezan.subscribes().length, 0);
      assert.equal(roezan.sends().length, 0);
    });
  }

  it("never calls Roezan's opt-in endpoint, the Events API, or the Pick Your Puppy Live list", async () => {
    roezan.addContact(PHONE, { opted_in: 0 });
    await recordAndSync(store, client, CFG, input(), NOW);
    await recordAndSync(store, client, CFG, input({ phone: "+16095550101" }), NOW);
    for (const c of roezan.calls) {
      assert.doesNotMatch(c.path, /optin|events/);
      if (c.body && typeof c.body === "object" && "list" in c.body) assert.equal((c.body as { list: string }).list, String(PF_LIST_ID));
    }
    const src = readFileSync("lib/puppy-finder-sms/engine.ts", "utf8");
    assert.doesNotMatch(src, /optin|roezan_list_show_at|pypl_sms_registrations/i);
  });

  it("a second request from the same number within 24 hours is recorded but not texted again", async () => {
    await recordAndSync(store, client, CFG, input(), NOW);
    store.clock = new Date(NOW.getTime() + 10 * MIN);
    const res = await recordAndSync(store, client, CFG, input(), store.clock);
    assert.equal(res.outcome, "skipped");
    const rows = [...store.rows.values()];
    assert.equal(rows[1].skipReason, "confirmation_sent_recently");
    assert.equal(roezan.sends().length, 1);
  });

  it("after 24 hours a new request gets its own confirmation", async () => {
    await recordAndSync(store, client, CFG, input(), NOW);
    store.clock = new Date(NOW.getTime() + 25 * 60 * MIN);
    const res = await recordAndSync(store, client, CFG, input(), store.clock);
    assert.equal(res.outcome, "sent");
    assert.equal(roezan.sends().length, 2);
    assert.notEqual(roezan.sends()[0].headers["Idempotency-Key"], roezan.sends()[1].headers["Idempotency-Key"]);
  });

  it("waits while another request from the same number is mid-flight", async () => {
    const first = await store.insert(buildRecord(input(), NOW));
    await store.claim(first.id, NOW, new Date(NOW.getTime() - 10 * MIN));
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "held");
    assert.equal(roezan.sends().length, 0);
    assert.match(store.rows.get([...store.rows.keys()][1])!.lastError || "", /another request/);
  });
});

describe("failures never affect the submission, and retries never double-send", () => {
  it("Roezan down during the request: nothing thrown, row waits for the scheduler", async () => {
    roezan.replies.lists.push("network");
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(store.only().status, "pending");
  });

  it("a consent record that can't be saved is logged, not thrown", async () => {
    store.failInsert = true;
    const logs: string[] = [];
    const res = await recordAndSync(store, client, CFG, input(), NOW, (_l, m) => logs.push(m));
    assert.equal(res.outcome, "error");
    assert.match(logs[0], /not saved/);
    assert.doesNotMatch(logs.join(" "), /test-key/);
  });

  it("send times out after Roezan accepted it: the retry reuses the key and Roezan replays, so one text", async () => {
    roezan.replies.send.push("timeout");
    const first = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(first.outcome, "retry");
    const row = store.only();
    assert.equal(row.status, "pending");
    assert.equal(row.listStatus, "subscribed");
    // Simulate Roezan having queued the first attempt before the timeout.
    roezan.sent.set(idempotencyKeyFor(row), 1);
    const later = new Date(NOW.getTime() + 3 * MIN);
    const sum = await runSyncCycle(store, client, CFG, { now: later });
    assert.equal(sum.outcomes.sent, 1);
    assert.equal(roezan.subscribes().length, 1, "not subscribed twice: the retry finds them on the list");
    const keys = roezan.sends().map((c) => c.headers["Idempotency-Key"]);
    assert.deepEqual(keys, [idempotencyKeyFor(row), idempotencyKeyFor(row)]);
    assert.equal(roezan.textsDelivered(), 1);
    assert.equal(store.only().listStatus, "subscribed");
  });

  it("409 (same key still in flight) and 5xx are retried with backoff", async () => {
    roezan.replies.send.push({ status: 409, body: { code: "idempotency_in_progress" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    const row = store.only();
    assert.equal(row.status, "pending");
    assert.equal(row.attempts, 1);
    assert.ok(Date.parse(row.nextAttemptAt!) >= NOW.getTime() + 2 * MIN);
  });

  it("422 (refused body) fails permanently: the same key would only replay the refusal", async () => {
    roezan.replies.send.push({ status: 422, body: { code: "from_not_sendable", message: "Pending A2P verification approval" } });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "failed");
    assert.match(store.only().lastError || "", /422 from_not_sendable/);
  });

  it("401/403 stop the pass without using up the row's attempts", async () => {
    roezan.replies.contact.push({ status: 401, body: { message: "Unauthorized" } });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "held");
    assert.equal(store.only().attempts, 0);
    assert.equal(roezan.sends().length, 0);
  });

  it("gives up after the maximum attempts", async () => {
    for (let i = 0; i < 20; i++) roezan.replies.send.push({ status: 503 });
    await recordAndSync(store, client, CFG, input(), NOW);
    let t = NOW.getTime();
    for (let i = 0; i < 10; i++) {
      t += 61 * MIN;
      await runSyncCycle(store, client, { ...CFG, expireAfterMs: 1e12 }, { now: new Date(t) });
    }
    assert.equal(store.only().status, "failed");
    assert.equal(store.only().attempts, CFG.maxAttempts);
  });

  it("rows older than 23 hours expire instead of texting late", async () => {
    await store.insert(buildRecord(input(), NOW));
    const sum = await runSyncCycle(store, client, CFG, { now: new Date(NOW.getTime() + 23 * 60 * MIN) });
    assert.equal(sum.outcomes.expired, 1);
    assert.equal(roezan.sends().length, 0);
  });
});

describe("switches, test allowlist and the list", () => {
  it("disabled: consents recorded, nothing sent; rows go out once enabled", async () => {
    const res = await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(roezan.calls.length, 0);
    const sum = await runSyncCycle(store, client, CFG, { now: new Date(NOW.getTime() + MIN) });
    assert.equal(sum.outcomes.sent, 1);
  });

  it("test allowlist: other numbers wait", async () => {
    const cfg = { ...CFG, onlyTo: ["+16095550199"] };
    const res = await recordAndSync(store, client, cfg, input(), NOW);
    assert.equal(res.outcome, "held");
    assert.equal(roezan.sends().length, 0);
    assert.match(store.only().lastError || "", /PUPPY_FINDER_SMS_ONLY_TO/);
  });

  it("missing list: the request path never creates it; the scheduler creates it once, by name", async () => {
    roezan.lists = roezan.lists.filter((l) => l.id !== PF_LIST_ID);
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(roezan.of("/api/integrations/lists").filter((c) => c.method === "POST").length, 0);
    const sum = await runSyncCycle(store, client, CFG, { now: new Date(NOW.getTime() + MIN) });
    assert.equal(sum.listCreated, true);
    assert.equal(sum.outcomes.sent, 1);
    const created = roezan.of("/api/integrations/lists").filter((c) => c.method === "POST");
    assert.deepEqual(created.map((c) => c.body), [{ name: "Puppy Finder" }]);
    const again = await runSyncCycle(store, client, CFG, { now: new Date(NOW.getTime() + 2 * MIN) });
    assert.equal(again.listCreated, undefined, "found by name the second time");
  });

  it("reuses an existing list whatever its capitalization; refuses two lists with the name", async () => {
    roezan.lists = [{ id: 42, name: " puppy finder " }];
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().roezanListId, 42);
    roezan.lists.push({ id: 43, name: "Puppy Finder" });
    const sum = await runSyncCycle(store, client, CFG, { now: NOW });
    assert.match(sum.skippedReason || "", /more than one Roezan list/);
  });

  it("dry run writes nothing and creates nothing", async () => {
    roezan.lists = [];
    await store.insert(buildRecord(input(), NOW));
    const before = JSON.stringify([...store.rows.values()]);
    const sum = await runSyncCycle(store, client, CFG, { now: NOW, dryRun: true });
    assert.match(sum.skippedReason || "", /doesn't exist yet/);
    assert.equal(JSON.stringify([...store.rows.values()]), before);
    assert.ok(roezan.calls.every((c) => c.method === "GET"));
  });

  it("the API key is sent only as x-api-key and never appears in rows or logs", async () => {
    const logs: string[] = [];
    roezan.replies.subscribe.push({ status: 500, body: { message: "boom" } });
    await recordAndSync(store, client, CFG, input(), NOW, (_l, m) => logs.push(m));
    assert.ok(roezan.calls.every((c) => c.headers["x-api-key"] === API_KEY));
    assert.doesNotMatch(JSON.stringify([...store.rows.values()]) + logs.join(" "), /test-key/);
  });
});

describe("wiring", () => {
  const route = readFileSync("app/api/inquire/route.ts", "utf8");

  it("runs only for Puppy Finder requests, after the request is saved, as best-effort", () => {
    const i = route.indexOf("recordPuppyFinderSms({");
    const block = route.slice(route.lastIndexOf('if (inquiryType === "puppy_finder") {', i), i);
    assert.match(block, /bestEffort\("puppy finder sms"/);
    assert.ok(route.indexOf("const core = await saveInquiryCore") < i, "after the core write");
    assert.equal((route.match(/recordPuppyFinderSms\(/g) || []).length, 1);
  });

  it("Puppy Finder form: 'Stay updated by text' heading before the two optional boxes", () => {
    const form = readFileSync("app/(public)/puppy-finder/FinderForm.tsx", "utf8");
    const h = form.indexOf("Stay updated by text (optional)");
    assert.ok(h > 0 && h < form.indexOf('name="sms_puppy_finder_updates"'));
    assert.match(form, /You can send your request without them\./);
  });

  it("Pick Your Puppy Live text reminders are still only for pypl registrations", () => {
    assert.match(route, /if \(inquiryType === "pypl" && eventSlug\)[\s\S]*recordPyplSmsRegistration/);
  });
});

// ---------------------------------------------------------------------------
// Puppy listing inquiries: same engine, own program ("Puppy Inquiries" list).

const PI_LIST_ID = 9800;
const PI_CFG: PfConfig = { ...DEFAULT_PF_CONFIG, enabled: true, program: PUPPY_INQUIRY_PROGRAM };
const piInput = (over: Partial<PfInput> = {}): PfInput =>
  input({ consentVersion: PUPPY_INQUIRY_SMS_CONSENT_VERSION, puppyName: "Nick", sourceUrl: "https://thepuppyplugs.com/puppies/nick-shipoo/contact", ...over });

describe("puppy listing inquiries", () => {
  beforeEach(() => {
    roezan.lists.push({ id: PI_LIST_ID, name: "Puppy Inquiries" });
  });

  it("consent wording: Roezan template for Puppy Inquiry Updates; Offers identical to Puppy Finder", () => {
    assert.equal(
      PUPPY_INQUIRY_UPDATES_TEXT,
      "Please send me Puppy Inquiry update text messages. By clicking the checkbox, you agree to receive Puppy Inquiry update text messages from The Puppy Plugs. Message & Data Rates May Apply. Message frequency varies. Text HELP for help. Text STOP to stop.",
    );
    assert.equal(PUPPY_INQUIRY_OFFERS_TEXT, PUPPY_FINDER_OFFERS_TEXT);
  });

  it("confirmation names the puppy, carries the disclosures, and never suggests a reservation", () => {
    const m = inquiryConfirmationMessage("Jordan", "Nick");
    assert.match(m, /^The Puppy Plugs: Thanks, Jordan! We got your inquiry about Nick and you're subscribed to Puppy Inquiry Updates\./);
    for (const p of [/Msg frequency varies/, /Msg & data rates may apply/, /Reply HELP for help/, /STOP to opt out/]) assert.match(m, p);
    assert.doesNotMatch(m, /reserv|hold|held|yours|secured/i);
    assert.ok(m.length <= 306, String(m.length));
    assert.match(inquiryConfirmationMessage("Jo", ""), /inquiry about your puppy/);
    assert.match(inquiryConfirmationMessage("Jo", "<script>Max</script>2"), /inquiry about scriptMaxscript and/);
  });

  it("subscribes to Puppy Inquiries (never the Puppy Finder list) and sends the puppy confirmation once", async () => {
    const res = await recordAndSync(store, client, PI_CFG, piInput(), NOW);
    assert.equal(res.outcome, "sent");
    const row = store.only();
    assert.equal(row.consentSource, "puppy_inquiry_form");
    assert.equal(row.updatesConsentText, PUPPY_INQUIRY_UPDATES_RECORD_TEXT);
    assert.equal(row.roezanListId, PI_LIST_ID);
    assert.equal((roezan.subscribes()[0].body as { list: string }).list, String(PI_LIST_ID));
    assert.equal((roezan.sends()[0].body as { message: string }).message, inquiryConfirmationMessage("Jordan", "Nick"));
    assert.equal(roezan.textsDelivered(), 1);
  });

  it("a Puppy Finder consent version on this form records no consent", () => {
    const r = buildRecord(piInput({ consentVersion: PUPPY_FINDER_SMS_CONSENT_VERSION }), NOW, PUPPY_INQUIRY_PROGRAM);
    assert.equal(r.updatesConsent, false);
    assert.equal(r.skipReason, "consent_version_mismatch");
  });

  it("marketing only is recorded, nothing sent", async () => {
    const res = await recordAndSync(store, client, PI_CFG, piInput({ updatesConsent: false, offersConsent: true }), NOW);
    assert.equal(res.outcome, "skipped");
    assert.equal(store.only().offersConsent, true);
    assert.equal(roezan.calls.length, 0);
  });

  it("respects an existing opt-out", async () => {
    roezan.addContact(PHONE, { opted_in: 0 });
    const res = await recordAndSync(store, client, PI_CFG, piInput(), NOW);
    assert.equal(res.outcome, "skipped");
    assert.equal(store.only().skipReason, "roezan_opted_out");
    assert.equal(roezan.sends().length, 0);
  });

  it("duplicates are per number and puppy: same puppy within 24h is not texted again; a different puppy is; Puppy Finder texts don't count", async () => {
    await recordAndSync(store, client, CFG, input(), NOW);
    const at = (m: number) => (store.clock = new Date(NOW.getTime() + m * MIN));
    assert.equal((await recordAndSync(store, client, PI_CFG, piInput(), at(1))).outcome, "sent");
    const again = await recordAndSync(store, client, PI_CFG, piInput({ sourceUrl: "https://thepuppyplugs.com/puppies/Nick-Shipoo/contact?utm_source=fb" }), at(2));
    assert.equal(again.outcome, "skipped");
    assert.equal([...store.rows.values()][2].skipReason, "confirmation_sent_recently");
    const nora = await recordAndSync(store, client, PI_CFG, piInput({ puppyName: "Nora", sourceUrl: "https://thepuppyplugs.com/puppies/nora-poodle/contact" }), at(3));
    assert.equal(nora.outcome, "sent");
    assert.equal(roezan.sends().length, 3);
    assert.match((roezan.sends()[2].body as { message: string }).message, /inquiry about Nora/);
    // A day later the same puppy may be confirmed again.
    assert.equal((await recordAndSync(store, client, PI_CFG, piInput(), at(24 * 60 + 2))).outcome, "sent");
  });

  it("when the puppy can't be read from the page, it counts as the same puppy (never a second text)", async () => {
    assert.equal((await recordAndSync(store, client, PI_CFG, piInput(), NOW)).outcome, "sent");
    store.clock = new Date(NOW.getTime() + MIN);
    const unclear = await recordAndSync(store, client, PI_CFG, piInput({ puppyName: "Nora", sourceUrl: null }), store.clock);
    assert.equal(unclear.outcome, "skipped");
    assert.equal(roezan.sends().length, 1);
  });

  it("puppy key: the listing slug from the page address", () => {
    assert.equal(puppyKeyFromSourceUrl("https://thepuppyplugs.com/puppies/Nick-Shipoo/contact?x=1#f"), "nick-shipoo");
    assert.equal(puppyKeyFromSourceUrl("/puppies/nora-poodle/contact"), "nora-poodle");
    assert.equal(puppyKeyFromSourceUrl("https://thepuppyplugs.com/puppy-finder"), null);
    assert.equal(puppyKeyFromSourceUrl(null), null);
    assert.equal(PUPPY_FINDER_PROGRAM.duplicateKey, undefined, "Puppy Finder stays one per number");
  });

  it("each scheduler only works its own program's rows", async () => {
    await store.insert(buildRecord(input(), NOW));
    await store.insert(buildRecord(piInput({ phone: "+16095550102" }), NOW, PUPPY_INQUIRY_PROGRAM));
    const pf = await runSyncCycle(store, client, CFG, { now: new Date(NOW.getTime() + MIN) });
    assert.equal(pf.considered, 1);
    assert.deepEqual(roezan.subscribes().map((c) => (c.body as { list: string }).list), [String(PF_LIST_ID)]);
    const pi = await runSyncCycle(store, client, PI_CFG, { now: new Date(NOW.getTime() + 2 * MIN) });
    assert.equal(pi.considered, 1);
    assert.deepEqual(roezan.subscribes().map((c) => (c.body as { list: string }).list), [String(PF_LIST_ID), String(PI_LIST_ID)]);
  });

  it("creates the Puppy Inquiries list by name when missing (scheduler only)", async () => {
    roezan.lists = roezan.lists.filter((l) => l.id !== PI_LIST_ID);
    assert.equal((await recordAndSync(store, client, PI_CFG, piInput(), NOW)).outcome, "not_ready");
    const sum = await runSyncCycle(store, client, PI_CFG, { now: new Date(NOW.getTime() + MIN) });
    assert.equal(sum.listCreated, true);
    assert.deepEqual(roezan.of("/api/integrations/lists").filter((c) => c.method === "POST").map((c) => c.body), [{ name: "Puppy Inquiries" }]);
  });
});

describe("fail-safe test allowlist", () => {
  it("unset or blank: no restriction; readable numbers: only those; set but unreadable: everyone waits", () => {
    assert.equal(parseOnlyTo(undefined), undefined);
    assert.equal(parseOnlyTo("  "), undefined);
    assert.deepEqual(parseOnlyTo("(609) 440-6809, +1 215 555 0123"), ["+16094406809", "+12155550123"]);
    assert.deepEqual(parseOnlyTo("my phone"), []);
  });

  it("an unreadable allowlist holds the text and says why", async () => {
    roezan.lists.push({ id: PI_LIST_ID, name: "Puppy Inquiries" });
    const res = await recordAndSync(store, client, { ...PI_CFG, onlyTo: parseOnlyTo("12345") }, piInput(), NOW);
    assert.equal(res.outcome, "held");
    assert.equal(roezan.sends().length, 0);
    assert.match(store.only().lastError || "", /PUPPY_INQUIRY_SMS_ONLY_TO is set but has no readable number/);
  });
});

describe("puppy inquiry wiring", () => {
  const route = readFileSync("app/api/inquire/route.ts", "utf8");
  const panel = readFileSync("app/(public)/puppies/[slug]/contact/PuppyContactPanel.tsx", "utf8");
  const buttons = readFileSync("app/(public)/puppies/[slug]/PuppyContactButtons.tsx", "utf8");

  it("runs only for puppy_interest submissions from the form with the consent boxes, as best-effort", () => {
    assert.match(route, /if \(inquiryType === "puppy_interest" && body\.consentVersion !== undefined\) \{\s*await bestEffort\("puppy inquiry sms"/);
    assert.match(route, /puppyName: typeof body\.puppyName === "string"/);
  });

  it("form: two optional unchecked boxes with both links; still submittable without them", () => {
    assert.match(panel, /const \[smsUpdates, setSmsUpdates\] = useState\(false\);\s*const \[smsOffers, setSmsOffers\] = useState\(false\);/);
    assert.equal((panel.match(/<SmsConsentBox/g) || []).length, 2);
    assert.doesNotMatch(panel, /<SmsConsentBox[^>]*required/);
    assert.doesNotMatch(panel, /if \(!smsUpdates/);
    assert.match(panel, /Stay updated by text \(optional\)/);
    assert.match(panel, /consentVersion: PUPPY_INQUIRY_SMS_CONSENT_VERSION/);
    assert.match(panel, /doesn&rsquo;t reserve \{puppyName\}/);
    assert.match(panel, /PUPPY_INQUIRY_SMS_PRIVACY_URL[\s\S]*PUPPY_INQUIRY_SMS_TERMS_URL/);
  });

  it("listing: I'm Interested links to the puppy's form; Call stays; no sms: link", () => {
    assert.match(buttons, /href=\{`\/puppies\/\$\{slug\}\/contact`\}/);
    assert.match(buttons, /I&rsquo;m Interested in \{label\}/);
    assert.match(buttons, /Call About \{label\}/);
    const component = buttons.slice(buttons.indexOf("export default function PuppyContactButtons"));
    assert.doesNotMatch(component, /sms:|buildSmsHref|Text About/);
  });
});

// ---------------------------------------------------------------------------
// Offers & Puppy Updates -> the shared "Puppy Plugs Marketing" list (lib/marketing-sms).

const MK_LIST_ID = 9900;
const MK_CFG: MarketingConfig = { ...DEFAULT_MARKETING_CONFIG, enabled: true };
const at = (m: number) => new Date(NOW.getTime() + m * MIN);
const mkCycle = (m: number, cfg: MarketingConfig = MK_CFG, dryRun = false) => runMarketingCycle(store, client, cfg, { now: at(m), dryRun });
const pyplInput = (over: Partial<PfInput> = {}): PfInput =>
  input({ updatesConsent: false, offersConsent: true, consentVersion: PYPL_MARKETING_SMS_CONSENT_VERSION, sourceUrl: "https://thepuppyplugs.com/inquire?type=pypl", ...over });
const mkSends = () => roezan.sends().filter((c) => String(c.headers["Idempotency-Key"]).startsWith("mk-confirm-"));
const mkSubscribes = () => roezan.subscribes().filter((c) => (c.body as { list: string }).list === String(MK_LIST_ID));

describe("marketing: consent records", () => {
  it("only Offers & Puppy Updates consent with a usable number is queued; others get no marketing state", () => {
    const both = buildRecord(input({ offersConsent: true }), NOW);
    assert.equal(both.marketingStatus, "pending");
    assert.equal(both.marketingConfirmationText, marketingConfirmationMessage("Jordan"));
    assert.equal(both.status, "pending", "transactional state is separate and unchanged");
    assert.equal(buildRecord(input(), NOW).marketingStatus, null);
    assert.equal(buildRecord(input({ offersConsent: "true" }), NOW).marketingStatus, null, "only literal true counts");
    assert.equal(buildRecord(input({ offersConsent: true, consentVersion: "old" }), NOW).marketingStatus, null);
    const noPhone = buildRecord(input({ offersConsent: true, phone: "" }), NOW);
    assert.deepEqual([noPhone.marketingStatus, noPhone.marketingSkipReason], ["skipped", "no_phone"]);
  });

  it("PYPL registration: marketing-only row, never transactional, offers recorded with its own version", () => {
    const r = buildRecord(pyplInput({ updatesConsent: true }), NOW, PYPL_MARKETING_PROGRAM);
    assert.deepEqual([r.status, r.skipReason, r.updatesConsent], ["skipped", "marketing_only_form", false]);
    assert.equal(r.consentSource, "pypl_registration_form");
    assert.equal(r.offersConsent, true);
    assert.equal(r.offersConsentVersion, PYPL_MARKETING_SMS_CONSENT_VERSION);
    assert.equal(r.offersConsentText, PUPPY_FINDER_OFFERS_RECORD_TEXT);
    assert.equal(r.marketingStatus, "pending");
    assert.equal(buildRecord(pyplInput({ offersConsent: false }), NOW, PYPL_MARKETING_PROGRAM).marketingStatus, null);
  });

  it("confirmation: brand, program, frequency, rates, HELP, STOP; one segment-friendly length", () => {
    const m = marketingConfirmationMessage("Jordan");
    assert.equal(m, "The Puppy Plugs: Thanks, Jordan! You're subscribed to Offers & Puppy Updates marketing texts. Msg frequency varies. Msg & data rates may apply. Reply HELP for help, STOP to opt out.");
    assert.ok(m.length <= 306);
    assert.match(marketingConfirmationMessage(""), /^The Puppy Plugs: Thanks! /);
    assert.equal(MARKETING_LIST_NAME, "Puppy Plugs Marketing");
  });
});

describe("marketing: scheduler", () => {
  beforeEach(() => {
    roezan.lists.push({ id: MK_LIST_ID, name: "Puppy Plugs Marketing" });
  });

  it("the form request itself sends nothing for marketing; the scheduler subscribes and confirms once", async () => {
    await recordAndSync(store, client, CFG, input({ offersConsent: true }), NOW);
    assert.equal(mkSubscribes().length, 0);
    assert.equal(mkSends().length, 0);
    const s = await mkCycle(1);
    assert.equal(s.outcomes.sent, 1);
    const row = store.only();
    assert.deepEqual([row.marketingStatus, row.marketingListId, row.marketingListStatus, row.marketingAttempts], ["sent", MK_LIST_ID, "subscribed", 1]);
    assert.equal(row.status, "sent", "transactional confirmation untouched");
    assert.equal(mkSubscribes().length, 1);
    assert.equal(mkSends().length, 1);
    assert.equal(mkSends()[0].headers["Idempotency-Key"], `mk-confirm-${row.id}`);
    assert.equal((mkSends()[0].body as { message: string }).message, marketingConfirmationMessage("Jordan"));
    assert.equal(roezan.textsDelivered(), 2, "both boxes: the request confirmation and one marketing confirmation");
    assert.equal((await mkCycle(2)).considered, 0, "never again");
  });

  it("marketing only (Offers box, no Updates box): one marketing text, no transactional text", async () => {
    await recordAndSync(store, client, CFG, input({ updatesConsent: false, offersConsent: true }), NOW);
    await mkCycle(1);
    assert.equal(roezan.textsDelivered(), 1);
    assert.equal(mkSends().length, 1);
    assert.deepEqual(roezan.subscribes().map((c) => (c.body as { list: string }).list), [String(MK_LIST_ID)]);
  });

  it("each form's rows go to the same marketing list", async () => {
    await recordAndSync(store, null, CFG, input({ updatesConsent: false, offersConsent: true }), NOW);
    await recordAndSync(store, null, { ...CFG, program: PUPPY_INQUIRY_PROGRAM }, piInput({ updatesConsent: false, offersConsent: true, phone: "+16095550102" }), NOW);
    await store.insert(buildRecord(pyplInput({ phone: "+16095550103" }), NOW, PYPL_MARKETING_PROGRAM));
    const s = await mkCycle(1);
    assert.equal(s.outcomes.sent, 3);
    assert.deepEqual(new Set(roezan.subscribes().map((c) => (c.body as { list: string }).list)), new Set([String(MK_LIST_ID)]));
  });

  it("respects opt-outs, deleted and invalid contacts: no subscribe, no text", async () => {
    for (const [phone, over, reason] of [
      ["+16095550111", { opted_in: 0 }, "roezan_opted_out"],
      ["+16095550112", { opted_out_at: "2026-12-01T00:00:00Z" }, "roezan_opted_out"],
      ["+16095550113", { deleted: 1 }, "roezan_contact_deleted"],
      ["+16095550114", { invalid: 1 }, "roezan_invalid_number"],
    ] as const) {
      roezan.addContact(phone, over);
      await store.insert(buildRecord(pyplInput({ phone }), NOW, PYPL_MARKETING_PROGRAM));
      void reason;
    }
    const s = await mkCycle(1);
    assert.equal(s.outcomes.skipped, 4);
    assert.deepEqual([...store.rows.values()].map((r) => r.marketingSkipReason), ["roezan_opted_out", "roezan_opted_out", "roezan_contact_deleted", "roezan_invalid_number"]);
    assert.equal(roezan.subscribes().length + roezan.sends().length, 0);
    assert.equal(roezan.of("/api/integrations/contacts/optin").length, 0, "never opts anyone back in");
  });

  it("already on the marketing list from an earlier form: not subscribed again, no second confirmation", async () => {
    roezan.addContact(PHONE, { lists: [MK_LIST_ID] });
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    const s = await mkCycle(1);
    assert.equal(s.outcomes.skipped, 1);
    const row = store.only();
    assert.deepEqual([row.marketingSkipReason, row.marketingListStatus], ["already_on_marketing_list", "already_subscribed"]);
    assert.equal(roezan.subscribes().length + roezan.sends().length, 0);
  });

  it("same number from another form within 24h: one subscription, one confirmation (even before Roezan shows the list)", async () => {
    await recordAndSync(store, client, CFG, input({ updatesConsent: false, offersConsent: true }), NOW);
    await mkCycle(1);
    roezan.contacts.get(PHONE)!.lists = []; // Roezan's subscribe is queued: membership may lag
    store.clock = at(2);
    await store.insert(buildRecord(pyplInput(), at(2), PYPL_MARKETING_PROGRAM));
    const s = await mkCycle(3);
    assert.equal(s.outcomes.skipped, 1);
    assert.equal([...store.rows.values()][1].marketingSkipReason, "marketing_confirmed_recently");
    assert.equal(mkSubscribes().length, 1);
    assert.equal(mkSends().length, 1);
  });

  it("a double submit is claimed once: two due rows, one text", async () => {
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    await mkCycle(1);
    assert.equal(mkSends().length, 1);
    assert.deepEqual([...store.rows.values()].map((r) => r.marketingStatus), ["sent", "skipped"]);
  });

  it("retries with backoff after a Roezan failure, without subscribing or texting twice", async () => {
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    roezan.replies.send.push({ status: 503 });
    assert.equal((await mkCycle(1)).outcomes.retry, 1);
    const mid = store.only();
    assert.deepEqual([mid.marketingStatus, mid.marketingListStatus, mid.marketingAttempts], ["pending", "subscribed", 1]);
    assert.equal((await mkCycle(2)).considered, 0, "waits for its backoff");
    assert.equal((await mkCycle(10)).outcomes.sent, 1);
    assert.equal(mkSubscribes().length, 1);
    assert.equal(new Set(mkSends().map((c) => c.headers["Idempotency-Key"])).size, 1);
    assert.equal(roezan.textsDelivered(), 1);
  });

  it("a 401 stops the run without using up attempts", async () => {
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    roezan.replies.contact.push({ status: 401, body: { message: "bad key" } });
    const s = await mkCycle(1);
    assert.match(s.stoppedEarly || "", /Roezan refused/);
    assert.deepEqual([store.only().marketingStatus, store.only().marketingAttempts], ["pending", 0]);
  });

  it("restricted test mode: only listed numbers; an unreadable setting holds everyone", async () => {
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    await store.insert(buildRecord(pyplInput({ phone: "+16095550199" }), NOW, PYPL_MARKETING_PROGRAM));
    const s = await mkCycle(1, { ...MK_CFG, onlyTo: ["+16095550199"] });
    assert.deepEqual([s.outcomes.sent, s.outcomes.held], [1, 1]);
    assert.match(store.rows.get([...store.rows.keys()][0])!.marketingLastError || "", /not in MARKETING_SMS_ONLY_TO/);
    assert.equal(roezan.contacts.has(PHONE), false, "held number never looked up");
    store.clock = at(5);
    await store.insert(buildRecord(pyplInput({ phone: "+16095550188" }), at(5), PYPL_MARKETING_PROGRAM));
    const u = await mkCycle(20, { ...MK_CFG, onlyTo: parseOnlyTo("my phone") });
    assert.equal(u.outcomes.sent, 0);
    assert.match([...store.rows.values()][2].marketingLastError || "", /MARKETING_SMS_ONLY_TO is set but has no readable number/);
  });

  it("switched off: no Roezan calls; consent stays recorded and waiting", async () => {
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    const s = await runMarketingCycle(store, null, { ...MK_CFG, enabled: false }, { now: at(1) });
    assert.match(s.skippedReason || "", /MARKETING_SMS_ENABLED/);
    assert.equal(roezan.calls.length, 0);
    assert.equal(store.only().marketingStatus, "pending");
  });

  it("no backfill: rows recorded before 048 (no marketing state) are never sent", async () => {
    const old = await store.insert(buildRecord(input({ updatesConsent: false, offersConsent: true }), NOW));
    await store.update(old.id, { marketingStatus: null, marketingConfirmationText: null, marketingNextAttemptAt: null });
    const s = await mkCycle(1);
    assert.equal(s.considered, 0);
    assert.equal(roezan.subscribes().length + roezan.sends().length, 0);
  });

  it("expires after 23 hours without sending", async () => {
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    assert.equal((await mkCycle(23 * 60)).outcomes.expired, 1);
    assert.equal(roezan.sends().length, 0);
  });

  it("creates the list by name when missing; dry run writes and creates nothing", async () => {
    roezan.lists = roezan.lists.filter((l) => l.id !== MK_LIST_ID);
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    const before = JSON.stringify([...store.rows.values()]);
    const dry = await mkCycle(1, MK_CFG, true);
    assert.match(dry.skippedReason || "", /doesn't exist yet \(a real run creates it\)/);
    assert.equal(JSON.stringify([...store.rows.values()]), before);
    assert.equal(roezan.of("/api/integrations/lists").filter((c) => c.method === "POST").length, 0);
    const real = await mkCycle(2);
    assert.equal(real.listCreated, true);
    assert.deepEqual(roezan.of("/api/integrations/lists").filter((c) => c.method === "POST").map((c) => c.body), [{ name: "Puppy Plugs Marketing" }]);
    assert.equal(real.outcomes.sent, 1);
  });

  it("transactional schedulers never touch PYPL marketing rows; the marketing run never touches transactional state", async () => {
    await store.insert(buildRecord(pyplInput(), NOW, PYPL_MARKETING_PROGRAM));
    assert.equal((await runSyncCycle(store, client, CFG, { now: at(1) })).considered, 0);
    assert.equal((await runSyncCycle(store, client, { ...CFG, program: PUPPY_INQUIRY_PROGRAM }, { now: at(1) })).considered, 0);
    await mkCycle(2);
    const row = store.only();
    assert.deepEqual([row.status, row.attempts, row.listStatus, row.confirmationSentAt], ["skipped", 0, null, null]);
  });
});

describe("marketing wiring", () => {
  const route = readFileSync("app/api/inquire/route.ts", "utf8");
  const form = readFileSync("components/inquire/InquireForm.tsx", "utf8");

  it("PYPL registration records its marketing consent best-effort; event texts unchanged", () => {
    assert.match(route, /if \(inquiryType === "pypl" && body\.consentVersion !== undefined\) \{\s*await bestEffort\("pypl marketing consent", \(\) =>\s*recordPyplMarketingConsent\(/);
    assert.match(route, /offersConsent: body\.smsMarketingConsent,\s*consentVersion: body\.consentVersion,/);
    assert.match(route, /recordPyplSmsRegistration\(\{[\s\S]*?smsConsent: body\.smsEventConsent,/);
  });

  it("PYPL form: separate optional, unticked Offers & Puppy Updates box with the shared wording and both links", () => {
    assert.match(form, /const \[smsOffers, setSmsOffers\] = useState\(false\);/);
    const box = form.slice(form.indexOf('name="sms_offers_puppy_updates"') - 200, form.indexOf('name="sms_offers_puppy_updates"') + 700);
    assert.doesNotMatch(box, /required/);
    assert.match(box, /\{PUPPY_FINDER_OFFERS_TEXT\}[\s\S]*PYPL_SMS_PRIVACY_URL[\s\S]*PYPL_SMS_TERMS_URL/);
    assert.match(form, /payload\.smsMarketingConsent = smsOffers;\s*payload\.consentVersion = PYPL_MARKETING_SMS_CONSENT_VERSION;/);
    assert.match(form, /name="sms_event_consent"/, "event box still there");
    assert.ok(form.indexOf('name="sms_event_consent"') < form.indexOf('name="sms_offers_puppy_updates"'));
  });

  it("scheduler route is secret-protected and the Netlify function runs every 5 minutes", () => {
    const cron = readFileSync("app/api/cron/marketing-sms/route.ts", "utf8");
    assert.match(cron, /runMarketingSmsCycle/);
    assert.match(cron, /if \(!authorized\(req\)\)/);
    const fn = readFileSync("netlify/functions/marketing-sms-cron.mjs", "utf8");
    assert.match(fn, /\/api\/cron\/marketing-sms/);
    assert.match(fn, /schedule: "\*\/5 \* \* \* \*"/);
  });
});
