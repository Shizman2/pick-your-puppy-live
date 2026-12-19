/**
 * Pick Your Puppy Live -> Roezan registration tests. Roezan is always mocked:
 * no real API calls, no texts. Run: npm run test:sms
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
  toE164,
  type NewSmsRecord,
  type RegistrationInput,
  type SmsConfig,
  type SmsRecord,
  type SmsShow,
  type SmsStore,
} from "./engine";
import { RoezanClient, type FetchLike } from "./roezan";
import { PYPL_SMS_CONSENT_RECORD_TEXT, PYPL_SMS_CONSENT_TEXT, PYPL_SMS_CONSENT_VERSION } from "./consent";

// ---------------------------------------------------------------------------
// Fixtures

const SHOW_AT = "2026-12-26T00:00:00.000Z"; // Sat Dec 25, 7 PM ET
const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const ROEZAN_EVENT = 4242;
const API_KEY = "test-key-should-never-leak";
const NOW = new Date("2026-12-20T15:00:00.000Z");

/** In-memory SmsStore with the same claim/listDue rules as the Supabase one, and the table's check constraint. */
class MemoryStore implements SmsStore {
  rows = new Map<string, SmsRecord>();
  show: SmsShow | null = { eventId: EVENT_ID, showAt: SHOW_AT, published: true, roezanEventId: ROEZAN_EVENT };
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
      roezanEventId: null,
      roezanContactId: null,
      roezanRegistrantId: null,
      contactCreated: null,
      registrationTextsQueued: null,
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

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };
type Reply = { status: number; body?: unknown; headers?: Record<string, string> } | "network" | "timeout";

/** Scripted Roezan API. Unscripted GET event -> matching event; unscripted POST registrants -> 201. */
class MockRoezan {
  calls: Call[] = [];
  eventReplies: Reply[] = [];
  registerReplies: Reply[] = [];
  event: Record<string, unknown> = {
    id: ROEZAN_EVENT,
    integration: "custom",
    start_time: SHOW_AT,
    status: null,
    reminders_active: false,
    capabilities: { register: { allowed: true, reason: "", message: "" } },
  };
  fetch: FetchLike = async (url, init) => {
    const headers = init.headers as Record<string, string>;
    const call: Call = { method: String(init.method), url, headers, body: init.body ? JSON.parse(String(init.body)) : null };
    this.calls.push(call);
    const isRegister = url.endsWith("/registrants");
    const reply = (isRegister ? this.registerReplies : this.eventReplies).shift() ??
      (isRegister
        ? { status: 201, body: { registrant: { id: 900 + this.posts().length, contact_id: 77, status: "registered" }, already_registered: false, contact_created: true, registration_texts_queued: false } }
        : { status: 200, body: { event: this.event } });
    if (reply === "network") throw new TypeError("fetch failed");
    if (reply === "timeout") throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "content-type": "application/json", ...(reply.headers || {}) },
    });
  };
  posts() {
    return this.calls.filter((c) => c.method === "POST");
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
    assert.ok(PYPL_SMS_CONSENT_RECORD_TEXT.length <= 2000, "Roezan sms_consent_text maxLength 2000");
  });
});

describe("toE164", () => {
  it("normalizes US numbers and rejects unusable ones", () => {
    assert.equal(toE164("609-440-6809"), "+16094406809");
    assert.equal(toE164("(609) 440 6809"), "+16094406809");
    assert.equal(toE164("1 609 440 6809"), "+16094406809");
    assert.equal(toE164("+1 609 440 6809"), "+16094406809");
    assert.equal(toE164("+44 20 7946 0958"), "+442079460958");
    assert.equal(toE164("440-6809"), null);
    assert.equal(toE164("109-440-6809"), null); // area code can't start with 1
    assert.equal(toE164("609-140-6809"), null); // exchange can't start with 1
    assert.equal(toE164(""), null);
    assert.equal(toE164(null), null);
  });
});

describe("consent record", () => {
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
    assert.equal(r.phoneE164, "+16094406809");
    assert.equal(r.externalId, "pypl-reg-aaaaaaaa-0000-4000-8000-000000000001");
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
    assert.equal(buildRecord(input({ consentVersion: "old_v0" }), NOW).smsConsent, false);
    assert.equal(buildRecord(input({ phone: "" }), NOW).skipReason, "no_phone");
    assert.equal(buildRecord(input({ phone: "12345" }), NOW).skipReason, "invalid_phone");
  });

  it("drops an email Roezan would reject rather than failing the registration", () => {
    assert.equal(buildRecord(input({ email: "not-an-email" }), NOW).email, null);
  });
});

describe("registration (immediate attempt)", () => {
  it("registers a consenting attendee on the Roezan event with the documented request", async () => {
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "registered");

    const [get, post] = roezan.calls;
    assert.equal(get.method, "GET");
    assert.equal(get.url, `https://roezan.test/api/integrations/events/${ROEZAN_EVENT}`);
    assert.equal(post.method, "POST");
    assert.equal(post.url, `https://roezan.test/api/integrations/events/${ROEZAN_EVENT}/registrants`);
    assert.equal(post.headers["x-api-key"], API_KEY);
    assert.equal(post.headers["Content-Type"], "application/json");
    assert.equal(post.headers["Idempotency-Key"], `pypl-sms-row-1-ev${ROEZAN_EVENT}`);
    assert.deepEqual(post.body, {
      phone: "+16094406809",
      sms_opted_in: true,
      sms_consent_text: PYPL_SMS_CONSENT_RECORD_TEXT,
      external_id: "pypl-reg-aaaaaaaa-0000-4000-8000-000000000001",
      first_name: "Jordan",
      last_name: "Lee",
      email: "jordan@example.com",
    });

    const row = store.only();
    assert.equal(row.status, "registered");
    assert.equal(row.attempts, 1);
    assert.equal(row.roezanEventId, ROEZAN_EVENT);
    assert.equal(row.roezanContactId, 77);
    assert.equal(row.roezanRegistrantId, 901);
    assert.equal(row.contactCreated, true);
    assert.ok(row.syncedAt);
  });

  it("never contacts Roezan for someone who did not consent", async () => {
    const res = await recordAndSync(store, client, CFG, input({ smsConsent: false }), NOW);
    assert.equal(res.outcome, "skipped");
    assert.equal(roezan.calls.length, 0);
    assert.equal(store.only().status, "skipped");
    // ...nor later, from the scheduler.
    await runSyncCycle(store, client, CFG, { now: later(30 * MIN) });
    assert.equal(roezan.posts().length, 0);
  });

  it("never calls Roezan's opt-in endpoint or anything but the two documented calls", async () => {
    await recordAndSync(store, client, CFG, input(), NOW);
    for (const c of roezan.calls) {
      assert.match(c.url, /\/api\/integrations\/events\/4242(\/registrants)?$/);
      assert.doesNotMatch(c.url, /optin|contacts/);
    }
  });

  it("records consent and waits, with no API calls, while sync is off", async () => {
    const res = await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(roezan.calls.length, 0);
    const row = store.only();
    assert.equal(row.status, "pending");
    assert.equal(row.smsConsent, true);
    assert.equal(row.attempts, 0);
  });

  it("waits, without registering, when no Roezan event ID is set", async () => {
    store.show!.roezanEventId = null;
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(roezan.calls.length, 0);
    assert.equal(store.only().status, "pending");
  });

  it("never registers on a Roezan event whose start time doesn't match the show (e.g. last week's event)", async () => {
    roezan.event.start_time = "2026-12-13T00:00:00.000Z";
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.match(res.reason!, /starts 2026-12-13/);
    assert.equal(roezan.posts().length, 0);
    assert.equal(store.only().status, "pending");
  });

  it("does not register when the Roezan event refuses registrations", async () => {
    roezan.event.capabilities = { register: { allowed: false, reason: "event_over" } };
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "not_ready");
    assert.equal(roezan.posts().length, 0);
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
});

describe("Roezan answers", () => {
  it("200 already_registered: recorded, nothing re-sent", async () => {
    roezan.registerReplies.push({ status: 200, body: { registrant: { id: 5, contact_id: 6 }, already_registered: true, registration_texts_queued: false } });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "already_registered");
    assert.equal(store.only().status, "already_registered");
    assert.equal(store.only().registrationTextsQueued, false);
  });

  it("409 external_id_conflict (same person already registered under another registration): stops, no retry", async () => {
    roezan.registerReplies.push({ status: 409, body: { code: "external_id_conflict", message: "this contact's registration has another external_id" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    const row = store.only();
    assert.equal(row.status, "skipped");
    assert.equal(row.skipReason, "external_id_conflict");
    await runSyncCycle(store, client, CFG, { now: later(2 * 60 * MIN) });
    assert.equal(roezan.posts().length, 1);
  });

  it("422 contact_deleted: a contact deleted in Roezan is left alone", async () => {
    roezan.registerReplies.push({ status: 422, body: { code: "contact_deleted", message: "contact was deleted", field: "phone" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().status, "skipped");
    assert.equal(store.only().skipReason, "roezan_contact_deleted");
  });

  it("other 422: failed for review, not retried", async () => {
    roezan.registerReplies.push({ status: 422, body: { code: "invalid", message: "phone is invalid", field: "phone" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    const row = store.only();
    assert.equal(row.status, "failed");
    assert.equal(row.lastHttpStatus, 422);
    assert.match(row.lastError!, /422 invalid: phone is invalid/);
  });

  it("409 event_over: expired", async () => {
    roezan.registerReplies.push({ status: 409, body: { code: "event_over", message: "over" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().status, "expired");
  });

  it("401/403: held without using up attempts, and the pass stops sending", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    await recordAndSync(store, null, { ...CFG, enabled: false }, input({ inquiryId: "aaaaaaaa-0000-4000-8000-000000000002", phone: "609-440-6810" }), NOW);
    roezan.registerReplies.push({ status: 403, body: { code: "insufficient_scope", message: "contacts:write needed" } });
    const s = await runSyncCycle(store, client, CFG, { now: later(MIN) });
    assert.equal(s.outcomes.held, 2);
    assert.equal(roezan.posts().length, 1, "second row not attempted after the refusal");
    assert.match(s.stoppedEarly!, /insufficient_scope/);
    for (const r of store.rows.values()) {
      assert.equal(r.status, "pending");
      assert.equal(r.attempts, 0);
    }
  });

  it("no secret in any stored error", async () => {
    roezan.registerReplies.push({ status: 500, body: { message: "server error" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    for (const r of store.rows.values()) assert.ok(!JSON.stringify(r).includes(API_KEY));
  });
});

describe("retries", () => {
  it("retries a 5xx with the identical request and Idempotency-Key, then succeeds once", async () => {
    roezan.registerReplies.push({ status: 503, body: { code: "unavailable", message: "try again", retryable: true } });
    const res = await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(res.outcome, "retry");
    let row = store.only();
    assert.equal(row.status, "pending");
    assert.equal(row.attempts, 1);
    assert.equal(row.nextAttemptAt, later(2 * MIN).toISOString());

    // Not due yet: nothing sent.
    await runSyncCycle(store, client, CFG, { now: later(MIN) });
    assert.equal(roezan.posts().length, 1);

    const s = await runSyncCycle(store, client, CFG, { now: later(3 * MIN) });
    assert.equal(s.outcomes.registered, 1);
    const [first, second] = roezan.posts();
    assert.deepEqual(second.body, first.body);
    assert.equal(second.headers["Idempotency-Key"], first.headers["Idempotency-Key"]);
    row = store.only();
    assert.equal(row.status, "registered");
    assert.equal(row.attempts, 2);

    // Later passes leave it alone.
    await runSyncCycle(store, client, CFG, { now: later(60 * MIN) });
    assert.equal(roezan.posts().length, 2);
  });

  it("network errors and timeouts are retried", async () => {
    roezan.registerReplies.push("network");
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().status, "pending");
    assert.match(store.only().lastError!, /no response network_error/);

    roezan.registerReplies.push("timeout");
    await runSyncCycle(store, client, CFG, { now: later(5 * MIN) });
    assert.equal(store.only().attempts, 2);
    assert.match(store.only().lastError!, /timeout/);
  });

  it("429 waits at least Retry-After", async () => {
    roezan.registerReplies.push({ status: 429, body: { code: "rate_limit_exceeded", message: "slow down" }, headers: { "Retry-After": "600" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().nextAttemptAt, later(10 * MIN).toISOString());
  });

  it("409 busy is retried", async () => {
    roezan.registerReplies.push({ status: 409, body: { code: "busy", message: "in progress" } });
    await recordAndSync(store, client, CFG, input(), NOW);
    assert.equal(store.only().status, "pending");
  });

  it("gives up as failed after the maximum attempts", async () => {
    const cfg = { ...CFG, maxAttempts: 3 };
    for (let i = 0; i < 3; i++) roezan.registerReplies.push({ status: 500, body: { message: "down" } });
    await recordAndSync(store, client, cfg, input(), NOW);
    await runSyncCycle(store, client, cfg, { now: later(3 * MIN) });
    await runSyncCycle(store, client, cfg, { now: later(10 * MIN) });
    assert.equal(store.only().status, "failed");
    assert.equal(store.only().attempts, 3);
    await runSyncCycle(store, client, cfg, { now: later(120 * MIN) });
    assert.equal(roezan.posts().length, 3);
  });

  it("a row claimed by another run is not sent twice; an abandoned claim is picked up later", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    const row = store.only();
    assert.ok(await store.claim(row.id, NOW, later(-10 * MIN)), "another run holds it");
    let s = await runSyncCycle(store, client, CFG, { now: later(MIN) });
    assert.equal(roezan.posts().length, 0);
    assert.equal(s.considered, 0);

    s = await runSyncCycle(store, client, CFG, { now: later(11 * MIN) });
    assert.equal(s.outcomes.registered, 1);
    assert.equal(roezan.posts().length, 1);
  });

  it("concurrent immediate attempt and scheduler send one request", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    await Promise.all([runSyncCycle(store, client, CFG, { now: NOW }), runSyncCycle(store, client, CFG, { now: NOW })]);
    assert.equal(roezan.posts().length, 1);
    assert.equal(store.only().status, "registered");
  });

  it("waiting rows go out once sync is switched on", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    const off = await runSyncCycle(store, null, { ...CFG, enabled: false }, { now: later(5 * MIN) });
    assert.match(off.skippedReason!, /sync is off/);
    assert.equal(roezan.calls.length, 0);
    const on = await runSyncCycle(store, client, CFG, { now: later(10 * MIN) });
    assert.equal(on.outcomes.registered, 1);
  });
});

describe("scheduler", () => {
  it("expires rows once the show is over, without calling the registrants endpoint", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    const s = await runSyncCycle(store, client, CFG, { now: new Date(Date.parse(SHOW_AT) + 61 * MIN) });
    assert.equal(s.outcomes.expired, 1);
    assert.equal(roezan.posts().length, 0);
    assert.equal(store.only().status, "expired");
  });

  it("still registers a late joiner within an hour of the start", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    const s = await runSyncCycle(store, client, CFG, { now: new Date(Date.parse(SHOW_AT) + 10 * MIN) });
    assert.equal(s.outcomes.registered, 1);
  });

  it("expires rows that belong to a previous show", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    store.show!.showAt = "2027-01-09T00:00:00.000Z";
    roezan.event.start_time = "2027-01-09T00:00:00.000Z";
    const s = await runSyncCycle(store, client, CFG, { now: later(MIN) });
    assert.equal(s.outcomes.expired, 1);
    assert.equal(roezan.posts().length, 0);
  });

  it("follows a show moved by a few hours (Roezan event moved too)", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    store.show!.showAt = "2026-12-26T01:00:00.000Z";
    roezan.event.start_time = "2026-12-26T01:00:00.000Z";
    const s = await runSyncCycle(store, client, CFG, { now: later(MIN) });
    assert.equal(s.outcomes.registered, 1);
  });

  it("ROEZAN_SMS_ONLY_TO: only listed numbers are sent; others wait", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    await recordAndSync(store, null, { ...CFG, enabled: false }, input({ inquiryId: "aaaaaaaa-0000-4000-8000-000000000002", phone: "6094406810" }), NOW);
    const cfg = { ...CFG, onlyTo: ["+16094406810"] };
    const s = await runSyncCycle(store, client, cfg, { now: later(MIN) });
    assert.equal(s.outcomes.registered, 1);
    assert.equal(s.outcomes.held, 1);
    assert.deepEqual(roezan.posts().map((p) => (p.body as { phone: string }).phone), ["+16094406810"]);
  });

  it("dry run: reports, sends nothing, writes nothing", async () => {
    await recordAndSync(store, null, { ...CFG, enabled: false }, input(), NOW);
    const before = JSON.stringify([...store.rows.values()]);
    const s = await runSyncCycle(store, client, CFG, { now: later(MIN), dryRun: true });
    assert.equal(s.plan!.length, 1);
    assert.equal(s.plan![0].phone, "+1***6809");
    assert.equal(roezan.posts().length, 0);
    assert.equal(JSON.stringify([...store.rows.values()]), before);
  });
});

describe("RoezanClient over real HTTP (local mock server)", () => {
  it("sends the key only in x-api-key, parses errors and Retry-After", async () => {
    const seen: { url?: string; headers?: Record<string, string | string[] | undefined>; body?: string }[] = [];
    const server: Server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        seen.push({ url: req.url, headers: req.headers, body });
        if (req.method === "GET") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ event: { id: 7, start_time: SHOW_AT } }));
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
      const ev = await c.getEvent(7);
      assert.ok(ev.ok && ev.data.event.id === 7);
      const reg = await c.registerByPhone(
        7,
        { phone: "+16094406809", sms_opted_in: true, sms_consent_text: "x", external_id: "pypl-reg-1" },
        "key-1",
      );
      assert.equal(reg.ok, false);
      if (!reg.ok) {
        assert.equal(reg.status, 429);
        assert.equal(reg.code, "burst_limit_exceeded");
        assert.equal(reg.retryAfterSec, 30);
        assert.ok(!reg.message.includes(API_KEY));
      }
      assert.equal(seen[0].url, "/api/integrations/events/7");
      assert.equal(seen[1].url, "/api/integrations/events/7/registrants");
      assert.equal(seen[1].headers!["x-api-key"], API_KEY);
      assert.equal(seen[1].headers!["idempotency-key"], "key-1");
      assert.equal(seen[1].headers!["authorization"], undefined);
      assert.deepEqual(JSON.parse(seen[1].body!), { phone: "+16094406809", sms_opted_in: true, sms_consent_text: "x", external_id: "pypl-reg-1" });
    } finally {
      server.close();
    }
  });
});
