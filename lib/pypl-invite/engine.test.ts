/**
 * Invite to Showcase tests. Email is always mocked: nothing is sent.
 * Run: npm run test:invite
 */
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { invite, processQueue, DEFAULT_SEND_CONFIG, type InviteShow, type InviteStore, type NewInvite, type SendConfig } from "./engine";
import {
  attributeRegistrations,
  inviteAllowance,
  planInvites,
  registrationLinkFor,
  type Candidate,
  type InviteConfig,
  type InviteRecord,
  type ShowRegistration,
} from "./rules";
import { DEFAULT_TEMPLATES, renderEmail, validateTemplate, type TemplateContent } from "../pypl-email/templates";
import { EMAIL_KINDS, type BatchResult, type EmailTransport, type OutgoingEmail, type TransportResult } from "../pypl-email/types";
import { SENDER } from "../pypl-email/engine";

const SHOW_AT = "2026-12-26T23:00:00.000Z"; // Sat Dec 26, 6 PM ET
const EVENT_ID = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-20T15:00:00.000Z");
const ADDRESS = "The Puppy Plugs\n123 Main St\nTrenton, NJ 08601";
const MIN = 60_000;
const later = (ms: number) => new Date(NOW.getTime() + ms);

class MemoryStore implements InviteStore {
  show: InviteShow | null = { eventId: EVENT_ID, slug: "abc123", showAt: SHOW_AT, published: true, registrationLink: null };
  template: TemplateContent = { ...DEFAULT_TEMPLATES.invitation };
  address: string | null = ADDRESS;
  suppressed = new Set<string>();
  registrations: ShowRegistration[] = [];
  rows: (InviteRecord & { permissionNote: string })[] = [];
  /** Registrant emails sent (pypl_email_sends), as send times. */
  otherSends: Date[] = [];
  private n = 0;

  async getShow() {
    return this.show;
  }
  async getTemplate() {
    return this.template;
  }
  async getMailingAddress() {
    return this.address;
  }
  async getSuppressed(emails: string[]) {
    return new Set(emails.filter((e) => this.suppressed.has(e)));
  }
  async getInvitations(show: InviteShow) {
    return this.rows.filter((r) => r.eventId === show.eventId && r.showAt === show.showAt).map((r) => ({ ...r }));
  }
  async getRegistrations() {
    return this.registrations;
  }
  async countSentSince(since: Date) {
    const t = since.getTime();
    // Mirrors countInvitationsSentSince: sent, plus in flight / unclear (key kept), which may have been delivered.
    return (
      this.otherSends.filter((d) => d.getTime() >= t).length +
      this.rows.filter(
        (r) =>
          (r.status === "sent" && Date.parse(r.sentAt!) >= t) ||
          ((r.status === "sending" || r.status === "failed") && !!r.idempotencyKey && Date.parse(r.claimedAt!) >= t),
      ).length
    );
  }
  async insertQueued(rows: NewInvite[]) {
    const out: InviteRecord[] = [];
    for (const r of rows) {
      // The unique index (event_id, show_at, email).
      if (this.rows.some((x) => x.eventId === r.eventId && x.showAt === r.showAt && x.email === r.email)) continue;
      const iso = NOW.toISOString();
      const rec = {
        id: `inv-${++this.n}`,
        eventId: r.eventId,
        showAt: r.showAt,
        email: r.email,
        firstName: r.firstName,
        contactId: r.contactId,
        source: r.source,
        token: r.token,
        status: "queued" as const,
        attempts: 0,
        permanentFailure: false,
        claimedAt: null,
        sentAt: null,
        idempotencyKey: null,
        lastError: null,
        createdAt: iso,
        updatedAt: iso,
        permissionNote: r.permissionNote,
      };
      this.rows.push(rec);
      out.push({ ...rec });
    }
    return out;
  }
  async listSendable(show: InviteShow, now: Date, cfg: InviteConfig, limit: number) {
    const t = now.getTime();
    return this.rows
      .filter(
        (r) =>
          r.eventId === show.eventId &&
          r.showAt === show.showAt &&
          (r.status === "queued" ||
            (r.status === "sending" && Date.parse(r.claimedAt!) < t - cfg.staleAfterMs) ||
            (r.status === "failed" && !r.permanentFailure && r.attempts < cfg.maxAttempts && Date.parse(r.updatedAt) < t - cfg.retryAfterMs)),
      )
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }
  async claim(rec: InviteRecord, key: string, now: Date) {
    const r = this.rows.find((x) => x.id === rec.id)!;
    if (r.status !== rec.status || r.attempts !== rec.attempts) return null;
    Object.assign(r, { status: "sending", attempts: r.attempts + 1, claimedAt: now.toISOString(), idempotencyKey: key, updatedAt: now.toISOString() });
    return { ...r };
  }
  async markSent(id: string, _messageId: string | null, now: Date) {
    Object.assign(this.rows.find((x) => x.id === id)!, { status: "sent", sentAt: now.toISOString(), lastError: null, updatedAt: now.toISOString() });
  }
  async markFailed(id: string, error: string, now: Date, opts: { keepKey: boolean; permanent: boolean }) {
    const r = this.rows.find((x) => x.id === id)!;
    Object.assign(r, { status: "failed", lastError: error, permanentFailure: opts.permanent, updatedAt: now.toISOString() });
    if (!opts.keepKey) r.idempotencyKey = null;
  }
  async release(id: string, attempts: number, error: string, now: Date) {
    const r = this.rows.find((x) => x.id === id)!;
    if (r.status !== "sending") return;
    Object.assign(r, { status: "queued", attempts, idempotencyKey: null, lastError: error, updatedAt: now.toISOString() });
  }
  async cancelUnsent(eventId: string, keepShowAt: string | null, reason: string, now: Date) {
    let n = 0;
    for (const r of this.rows) {
      const unsent = r.status === "queued" || r.status === "sending" || (r.status === "failed" && !r.permanentFailure);
      if (r.eventId !== eventId || !unsent || (keepShowAt && r.showAt === keepShowAt)) continue;
      Object.assign(r, { status: "cancelled", lastError: reason, updatedAt: now.toISOString() });
      n++;
    }
    return n;
  }
  async markCancelled(id: string, reason: string, now: Date) {
    Object.assign(this.rows.find((x) => x.id === id)!, { status: "cancelled", lastError: reason, updatedAt: now.toISOString() });
  }
  byEmail(email: string) {
    return this.rows.find((r) => r.email === email)!;
  }
}

/** Records every email; replies come from a script, then succeed. */
class FakeTransport implements EmailTransport {
  readonly name = "fake";
  sent: OutgoingEmail[] = [];
  replies: TransportResult[] = [];
  async send(email: OutgoingEmail): Promise<TransportResult> {
    this.sent.push(email);
    return this.replies.shift() ?? { ok: true, messageId: `msg-${this.sent.length}` };
  }
  async sendBatch(): Promise<BatchResult> {
    throw new Error("invitations are sent one at a time");
  }
}

const CFG: SendConfig = { ...DEFAULT_SEND_CONFIG, dailyLimit: 100, minIntervalMs: 0, timeBudgetMs: 5000 };
let tokens = 0;
const token = () => `tok${++tokens}`;

let store: MemoryStore;
let mail: FakeTransport;
beforeEach(() => {
  store = new MemoryStore();
  mail = new FakeTransport();
  tokens = 0;
});

const quick = (email: string, firstName = "", permissionConfirmed = true, now = NOW, cfg = CFG) =>
  invite(store, mail, { source: "quick", candidates: [{ email, firstName, contactId: null }], permissionConfirmed, invitedBy: "admin-1" }, cfg, now, () => {}, token);

const contact = (n: number, over: Partial<Candidate> = {}): Candidate => ({
  email: `person${n}@gmail.com`,
  firstName: `Person${n}`,
  contactId: `c${n}`,
  consentToContact: true,
  archived: false,
  ...over,
});
const inviteContacts = (candidates: Candidate[], now = NOW, cfg = CFG) =>
  invite(store, mail, { source: "contacts", candidates, permissionConfirmed: true, invitedBy: "admin-1" }, cfg, now, () => {}, token);

const reg = (over: Partial<ShowRegistration>): ShowRegistration => ({
  inquiryId: "q1",
  contactId: null,
  email: null,
  createdAt: NOW.toISOString(),
  showAtSnapshot: SHOW_AT,
  sourceUrl: null,
  ...over,
});

// ---------------------------------------------------------------------------

describe("the invitation template", () => {
  const vars = { firstName: "Jordan", showAt: SHOW_AT, waitingRoomUrl: "https://thepuppyplugs.com/show/abc123" };
  const render = () =>
    renderEmail({
      kind: "invitation",
      ...vars,
      registrationUrl: registrationLinkFor(null, "tok1"),
      invitation: { unsubscribeUrl: "https://thepuppyplugs.com/unsubscribe?t=tok1", mailingAddress: ADDRESS },
    });

  it("links the button to registration with the invitation code, never to the private show page", () => {
    const r = render();
    assert.ok(r.html.includes("https://thepuppyplugs.com/inquire?type=pypl&amp;inv=tok1"));
    assert.ok(r.text.includes("https://thepuppyplugs.com/inquire?type=pypl&inv=tok1"));
    assert.ok(!r.html.includes("/show/abc123") && !r.text.includes("/show/abc123"));
  });

  it("carries the unsubscribe link and the mailing address in both HTML and text", () => {
    const r = render();
    for (const body of [r.html, r.text]) {
      assert.ok(body.includes("https://thepuppyplugs.com/unsubscribe?t=tok1"));
      assert.ok(body.includes("123 Main St, Trenton, NJ 08601"));
    }
    assert.match(r.subject, /^You're invited: Pick Your Puppy Live, Sat Dec 26 at 6 PM ET$/);
  });

  it("can't be rendered without a mailing address and unsubscribe link", () => {
    assert.throws(() => renderEmail({ kind: "invitation", ...vars, registrationUrl: "https://x" }));
  });

  it("rejects the private show page placeholder in an invitation, and the registration one elsewhere", () => {
    assert.deepEqual(validateTemplate(DEFAULT_TEMPLATES.invitation, "invitation"), []);
    assert.match(validateTemplate({ ...DEFAULT_TEMPLATES.invitation, body: "Join: {{waiting_room_link}}" }, "invitation").join(), /can't be used in an invitation/);
    assert.match(validateTemplate({ ...DEFAULT_TEMPLATES.confirmation, note: "{{registration_link}}" }, "confirmation").join(), /only be used in the invitation/);
  });

  it("is never one of the emails the registrant scheduler sends", () => {
    assert.deepEqual(EMAIL_KINDS, ["confirmation", "reminder_24h", "reminder_1h", "live"]);
  });

  it("keeps the existing registrant emails exactly as before", () => {
    const r = renderEmail({ kind: "confirmation", ...vars });
    assert.ok(r.html.includes("https://thepuppyplugs.com/show/abc123"));
    assert.ok(r.text.includes("You're receiving this because you registered for Pick Your Puppy Live."));
    assert.ok(!/unsubscribe/i.test(r.html));
  });
});

describe("registration link", () => {
  it("adds the invitation code to the site's registration page or the configured link", () => {
    assert.equal(registrationLinkFor(null, "abc"), "https://thepuppyplugs.com/inquire?type=pypl&inv=abc");
    assert.equal(registrationLinkFor("/inquire?type=pypl", "abc"), "https://thepuppyplugs.com/inquire?type=pypl&inv=abc");
    assert.equal(registrationLinkFor("https://pickyourpuppylive.com/", "abc"), "https://pickyourpuppylive.com/?inv=abc");
  });
});

describe("who can be invited", () => {
  const plan = (candidates: Candidate[], extra: Partial<Parameters<typeof planInvites>[0]> = {}) =>
    planInvites({ showAt: SHOW_AT, candidates, source: "contacts", suppressed: new Set(), invitations: [], registrations: [], ...extra });
  const reasons = (p: ReturnType<typeof plan>) => p.excluded.map((x) => x.reason);

  it("excludes contacts without a usable email, test addresses, archived contacts and those who never agreed to contact", () => {
    const p = plan([
      contact(1),
      contact(2, { email: null }),
      contact(3, { email: "not-an-email" }),
      contact(4, { email: "someone@example.com" }),
      contact(5, { archived: true }),
      contact(6, { consentToContact: false }),
      contact(7, { consentToContact: null }),
    ]);
    assert.deepEqual(p.eligible.map((e) => e.email), ["person1@gmail.com"]);
    assert.deepEqual(reasons(p), ["no_email", "invalid_email", "test_address", "archived", "no_consent", "no_consent"]);
  });

  it("never invites an unsubscribed address (any capitalization)", () => {
    const p = plan([contact(1, { email: "  Person1@Gmail.com " })], { suppressed: new Set(["person1@gmail.com"]) });
    assert.deepEqual(reasons(p), ["unsubscribed"]);
  });

  it("skips people already registered for this show, by email or contact; registrations for other shows don't count", () => {
    const p = plan([contact(1), contact(2), contact(3)], {
      registrations: [
        reg({ email: "PERSON1@gmail.com" }),
        reg({ contactId: "c2", email: "other@gmail.com" }),
        reg({ email: "person3@gmail.com", showAtSnapshot: "2026-12-13T00:00:00.000Z" }),
      ],
    });
    assert.deepEqual(reasons(p), ["already_registered", "already_registered"]);
    assert.deepEqual(p.eligible.map((e) => e.email), ["person3@gmail.com"]);
  });

  it("invites each address once per show, and once per selection", () => {
    const prior = (status: InviteRecord["status"], extra: Partial<InviteRecord> = {}): InviteRecord => ({
      id: "x",
      eventId: EVENT_ID,
      showAt: SHOW_AT,
      email: "person1@gmail.com",
      firstName: null,
      contactId: null,
      source: "quick",
      token: "t",
      status,
      attempts: 1,
      permanentFailure: false,
      claimedAt: null,
      sentAt: null,
      idempotencyKey: null,
      lastError: null,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      ...extra,
    });
    for (const status of ["sent", "queued", "sending", "failed", "cancelled"] as const) {
      assert.deepEqual(reasons(plan([contact(1)], { invitations: [prior(status)] })), ["already_invited"], status);
    }
    assert.deepEqual(reasons(plan([contact(1)], { invitations: [prior("failed", { permanentFailure: true })] })), ["previous_send_failed"]);
    assert.deepEqual(reasons(plan([contact(1), contact(9, { email: "Person1@gmail.com" })])), ["duplicate_in_selection"]);
  });

  it("quick invites don't need a CRM consent record (the admin confirms permission instead)", () => {
    const p = planInvites({ showAt: SHOW_AT, candidates: [{ email: "new@gmail.com", firstName: null, contactId: null }], source: "quick", suppressed: new Set(), invitations: [], registrations: [] });
    assert.equal(p.eligible.length, 1);
  });

  it("test mode: only addresses on every configured allowlist can be invited", () => {
    assert.deepEqual(reasons(plan([contact(1), contact(2)], { allowlists: [["Person2@gmail.com"]] })), ["not_in_test_allowlist"]);
    assert.deepEqual(reasons(plan([contact(1), contact(2)], { allowlists: [["person1@gmail.com", "person2@gmail.com"], ["person2@gmail.com"]] })), ["not_in_test_allowlist"]);
    assert.deepEqual(reasons(plan([contact(1)], { allowlists: [[]] })), [], "an empty list is ignored");
  });

  it("never looks at any SMS consent (event reminder texts are not permission to invite)", () => {
    const dir = join(process.cwd(), "lib", "pypl-invite");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
      const src = readFileSync(join(dir, f), "utf8");
      assert.doesNotMatch(src, /pypl-sms|sms_|smsConsent|pypl_sms_registrations/i, f);
    }
  });
});

describe("daily sending room", () => {
  const base = { dailyLimit: 100, showAt: SHOW_AT, now: NOW, baseReserve: 20 };

  it("keeps the base reserve when no reminders are due within 24 hours", () => {
    assert.deepEqual(inviteAllowance({ ...base, usedLast24h: 30, registrantCount: 10 }), { allowance: 50, reserve: 20, remaining: 70 });
  });

  it("also keeps room for every reminder due to registrants in the next 24 hours", () => {
    // 20h before the show: the 1-hour reminder and "we're live" fall within 24h (the 24-hour reminder window has passed).
    const now = new Date(Date.parse(SHOW_AT) - 20 * 60 * MIN);
    assert.deepEqual(inviteAllowance({ ...base, now, usedLast24h: 10, registrantCount: 15 }), { allowance: 40, reserve: 50, remaining: 90 });
    // 23h before: the 24-hour reminder window is open and the other two fall within 24h.
    const now2 = new Date(Date.parse(SHOW_AT) - 23 * 60 * MIN);
    assert.equal(inviteAllowance({ ...base, now: now2, usedLast24h: 0, registrantCount: 15 }).reserve, 20 + 3 * 15);
    // 25h before: "we're live" is just beyond 24h.
    const now3 = new Date(Date.parse(SHOW_AT) - 25 * 60 * MIN);
    assert.equal(inviteAllowance({ ...base, now: now3, usedLast24h: 0, registrantCount: 15 }).reserve, 20 + 2 * 15);
  });

  it("never goes negative", () => {
    assert.equal(inviteAllowance({ ...base, usedLast24h: 95, registrantCount: 0 }).allowance, 0);
  });
});

describe("Quick Invite", () => {
  it("sends one invitation with the unsubscribe headers, from the show sender", async () => {
    const r = await quick("Jordan@Gmail.com ", "Jordan");
    assert.ok(r.ok && r.sent === 1);
    assert.equal(mail.sent.length, 1);
    const e = mail.sent[0];
    assert.equal(e.to, "jordan@gmail.com");
    assert.equal(e.from, SENDER);
    assert.equal(e.headers!["List-Unsubscribe"], "<https://thepuppyplugs.com/api/unsubscribe?t=tok1>");
    assert.equal(e.headers!["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    assert.deepEqual(e.tags, [
      { name: "app", value: "pypl" },
      { name: "kind", value: "invitation" },
    ]);
    assert.ok(e.html.includes("Hi Jordan,"));
    assert.ok(e.html.includes("inv=tok1"));
    const row = store.byEmail("jordan@gmail.com");
    assert.equal(row.status, "sent");
    assert.equal(row.source, "quick");
    assert.match(row.permissionNote, /admin confirmed permission/);
  });

  it("requires the permission confirmation", async () => {
    const r = await quick("jordan@gmail.com", "", false);
    assert.equal(r.ok, false);
    assert.equal(mail.sent.length, 0);
    assert.equal(store.rows.length, 0);
  });

  it("works for someone who isn't in the CRM, with or without a name", async () => {
    const r = await quick("stranger@yahoo.com");
    assert.ok(r.ok && r.sent === 1);
    assert.ok(mail.sent[0].html.includes("Hi there,"));
  });

  it("never invites the same address twice to the same showcase", async () => {
    await quick("jordan@gmail.com");
    const again = await quick("JORDAN@gmail.com");
    assert.equal(again.ok, false);
    if (!again.ok) assert.match(again.error, /Already invited to this showcase/);
    assert.equal(mail.sent.length, 1);
  });

  it("does invite the same address again for the next showcase", async () => {
    await quick("jordan@gmail.com");
    store.show = { ...store.show!, showAt: "2027-01-09T23:00:00.000Z" };
    const next = await quick("jordan@gmail.com");
    assert.ok(next.ok && next.sent === 1);
  });

  it("refuses to send without a mailing address, with the template off, or without an upcoming published show", async () => {
    const cases: [() => void, RegExp][] = [
      [() => (store.address = "  "), /mailing address/],
      [() => (store.template = { ...store.template, enabled: false }), /switched off/],
      [() => (store.show = { ...store.show!, published: false }), /no published showcase/],
      [() => (store.show = { ...store.show!, showAt: "2026-12-20T14:00:00.000Z" }), /already started/],
      [() => (store.show = null), /no published showcase/],
    ];
    for (const [setup, msg] of cases) {
      store = new MemoryStore();
      setup();
      const r = await quick("jordan@gmail.com");
      assert.equal(r.ok, false);
      if (!r.ok) assert.match(r.error, msg);
      assert.equal(store.rows.length, 0);
    }
    assert.equal(mail.sent.length, 0);
  });

  it("won't email an unsubscribed address", async () => {
    store.suppressed.add("jordan@gmail.com");
    const r = await quick("jordan@gmail.com");
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /Unsubscribed/);
    assert.equal(mail.sent.length, 0);
  });
});

describe("Invite Existing Contacts", () => {
  it("sends to the eligible ones and reports who was skipped and why", async () => {
    store.registrations = [reg({ email: "person3@gmail.com" })];
    store.suppressed.add("person4@gmail.com");
    const r = await inviteContacts([contact(1), contact(2), contact(3), contact(4), contact(5, { consentToContact: false })]);
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.sent, 2);
    assert.deepEqual(
      r.excluded.map((x) => x.reason),
      ["already_registered", "unsubscribed", "no_consent"],
    );
    assert.deepEqual(mail.sent.map((e) => e.to), ["person1@gmail.com", "person2@gmail.com"]);
    assert.ok(mail.sent[0].html.includes("Hi Person1,"));
    assert.equal(store.byEmail("person1@gmail.com").contactId, "c1");
  });

  it("stops at today's room and sends the rest automatically later, keeping room for registrants", async () => {
    store.otherSends = Array.from({ length: 70 }, () => later(-60 * MIN)); // 70 of 100 used
    const r = await inviteContacts(Array.from({ length: 15 }, (_, i) => contact(i + 1)));
    assert.ok(r.ok);
    if (!r.ok) return;
    assert.equal(r.sent, 10); // 100 - 70 used - 20 reserve
    assert.equal(r.waiting, 5);
    assert.match(r.note!, /limit reached/);

    // Same day: still no room.
    let s = await processQueue(store, mail, CFG, later(30 * MIN));
    assert.equal(s.sent, 0);
    // A day later the earlier emails have aged out of the 24h window.
    s = await processQueue(store, mail, CFG, later(25 * 60 * MIN));
    assert.equal(s.sent, 5);
    assert.equal(mail.sent.length, 15);
    assert.equal(new Set(mail.sent.map((e) => e.to)).size, 15, "each person once");
  });

  it("an address that unsubscribes or registers while waiting is not emailed", async () => {
    store.otherSends = Array.from({ length: 80 }, () => later(-60 * MIN)); // no room today
    await inviteContacts([contact(1), contact(2), contact(3)]);
    assert.equal(mail.sent.length, 0);
    store.suppressed.add("person1@gmail.com");
    store.registrations = [reg({ contactId: "c2", email: "different@gmail.com", createdAt: later(MIN).toISOString() })];
    await processQueue(store, mail, CFG, later(25 * 60 * MIN));
    assert.deepEqual(mail.sent.map((e) => e.to), ["person3@gmail.com"]);
    assert.equal(store.byEmail("person1@gmail.com").status, "cancelled");
    assert.equal(store.byEmail("person2@gmail.com").status, "cancelled");
  });
});

describe("failures and retries", () => {
  it("an unclear result is retried later with the same idempotency key (Resend won't deliver twice)", async () => {
    mail.replies.push({ ok: false, error: "network error", ambiguous: true });
    const r = await quick("jordan@gmail.com");
    assert.ok(r.ok && r.failed === 1);
    const row = store.byEmail("jordan@gmail.com");
    assert.equal(row.status, "failed");
    const firstKey = mail.sent[0].idempotencyKey;
    assert.equal(row.idempotencyKey, firstKey);

    await processQueue(store, mail, CFG, later(2 * MIN)); // too soon
    assert.equal(mail.sent.length, 1);
    await processQueue(store, mail, CFG, later(6 * MIN));
    assert.equal(mail.sent.length, 2);
    assert.equal(mail.sent[1].idempotencyKey, firstKey);
    assert.equal(store.byEmail("jordan@gmail.com").status, "sent");
  });

  it("a definite rejection is retried with a new key", async () => {
    mail.replies.push({ ok: false, error: "resend 500" });
    await quick("jordan@gmail.com");
    await processQueue(store, mail, CFG, later(6 * MIN));
    assert.notEqual(mail.sent[1].idempotencyKey, mail.sent[0].idempotencyKey);
    assert.equal(store.byEmail("jordan@gmail.com").status, "sent");
  });

  it("an invalid recipient is not retried, and can't be invited again for this show", async () => {
    mail.replies.push({ ok: false, error: "resend 422: invalid to", permanent: true });
    await quick("jordan@gmail.com");
    await processQueue(store, mail, CFG, later(60 * MIN));
    assert.equal(mail.sent.length, 1);
    const again = await quick("jordan@gmail.com", "", true, later(61 * MIN));
    assert.equal(again.ok, false);
    if (!again.ok) assert.match(again.error, /couldn't be delivered/);
  });

  it("gives up after the maximum attempts", async () => {
    for (let i = 0; i < 10; i++) mail.replies.push({ ok: false, error: "resend 500" });
    await quick("jordan@gmail.com");
    for (let m = 6; m < 60; m += 6) await processQueue(store, mail, CFG, later(m * MIN));
    assert.equal(mail.sent.length, CFG.maxAttempts);
    assert.equal(store.byEmail("jordan@gmail.com").permanentFailure, true);
  });

  it("a rate-limit or key error stops the pass; the rest wait", async () => {
    mail.replies.push({ ok: false, error: "resend 429", stopCycle: true });
    const r = await inviteContacts([contact(1), contact(2), contact(3)]);
    assert.ok(r.ok);
    assert.equal(mail.sent.length, 1);
    // All three wait; the refused one is back in the queue with its attempt not counted.
    assert.equal(store.rows.filter((x) => x.status === "queued").length, 3);
    assert.ok(store.rows.every((x) => x.attempts === 0));
  });

  it("an abandoned send is picked up again with the same key", async () => {
    await inviteContacts([contact(1)], NOW, { ...CFG, timeBudgetMs: -1 }); // queued, not sent
    const row = store.byEmail("person1@gmail.com");
    await store.claim(row, "pypl-invite-inv-1-1", NOW); // a run that then crashed
    await processQueue(store, mail, CFG, later(5 * MIN));
    assert.equal(mail.sent.length, 0, "still in flight");
    await processQueue(store, mail, CFG, later(11 * MIN));
    assert.equal(mail.sent.length, 1);
    assert.equal(mail.sent[0].idempotencyKey, "pypl-invite-inv-1-1");
  });

  it("two overlapping passes send each invitation once", async () => {
    await inviteContacts([contact(1), contact(2), contact(3)], NOW, { ...CFG, timeBudgetMs: -1 });
    await Promise.all([processQueue(store, mail, CFG, later(MIN)), processQueue(store, mail, CFG, later(MIN))]);
    assert.deepEqual(mail.sent.map((e) => e.to).sort(), ["person1@gmail.com", "person2@gmail.com", "person3@gmail.com"]);
  });
});

describe("tracking registrations", () => {
  const sentInvite = (over: Partial<InviteRecord>): InviteRecord => ({
    id: "i1",
    eventId: EVENT_ID,
    showAt: SHOW_AT,
    email: "jordan@gmail.com",
    firstName: null,
    contactId: "c1",
    source: "contacts",
    token: "tok1",
    status: "sent",
    attempts: 1,
    permanentFailure: false,
    claimedAt: null,
    sentAt: NOW.toISOString(),
    idempotencyKey: null,
    lastError: null,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...over,
  });

  it("credits a registration made through the invitation link, even with another email", () => {
    const m = attributeRegistrations([sentInvite({})], [reg({ email: "else@gmail.com", sourceUrl: "https://thepuppyplugs.com/inquire?type=pypl&inv=tok1", createdAt: later(MIN).toISOString() })]);
    assert.equal(m.size, 1);
  });

  it("credits a later registration with the same email or contact", () => {
    assert.equal(attributeRegistrations([sentInvite({})], [reg({ email: "Jordan@gmail.com", createdAt: later(MIN).toISOString() })]).size, 1);
    assert.equal(attributeRegistrations([sentInvite({})], [reg({ contactId: "c1", createdAt: later(MIN).toISOString() })]).size, 1);
  });

  it("doesn't credit registrations made before the invitation, for another show, or invitations not sent", () => {
    assert.equal(attributeRegistrations([sentInvite({})], [reg({ email: "jordan@gmail.com", createdAt: later(-MIN).toISOString() })]).size, 0);
    assert.equal(attributeRegistrations([sentInvite({})], [reg({ email: "jordan@gmail.com", createdAt: later(MIN).toISOString(), showAtSnapshot: "2027-01-09T23:00:00.000Z" })]).size, 0);
    assert.equal(attributeRegistrations([sentInvite({ status: "failed" })], [reg({ email: "jordan@gmail.com", createdAt: later(MIN).toISOString() })]).size, 0);
  });
});

// ---------------------------------------------------------------------------
// Pre-commit checks: show changes, the shared daily limit, and test mode.

describe("queued invitations and the showcase", () => {
  // Queue 3 invitations that can't go out today (no room), to test what happens to them later.
  async function queueThree() {
    store.otherSends = Array.from({ length: 80 }, () => later(-60 * MIN));
    const r = await inviteContacts([contact(1), contact(2), contact(3)]);
    assert.ok(r.ok && r.sent === 0 && r.waiting === 3);
    store.otherSends = []; // room again
  }
  const statuses = () => store.rows.map((r) => r.status);

  it("are never sent once the showcase has started, and are cancelled", async () => {
    await queueThree();
    const s = await processQueue(store, mail, CFG, new Date(Date.parse(SHOW_AT) + MIN));
    assert.equal(mail.sent.length, 0);
    assert.equal(s.cancelled, 3);
    assert.deepEqual(statuses(), ["cancelled", "cancelled", "cancelled"]);
    assert.match(store.rows[0].lastError!, /had started/);
  });

  it("stop at the start time even in the middle of a pass", async () => {
    await queueThree();
    const s = await processQueue(store, mail, CFG, new Date(Date.parse(SHOW_AT) - 1)); // 1 ms before the start
    assert.ok(mail.sent.length <= 1);
    assert.match(s.stopped || "", /has started/);
  });

  it("are not sent while the showcase is unpublished; they wait", async () => {
    await queueThree();
    store.show = { ...store.show!, published: false };
    const s = await processQueue(store, mail, CFG, later(25 * 60 * MIN));
    assert.equal(mail.sent.length, 0);
    assert.match(s.skippedReason!, /no published showcase/);
    assert.deepEqual(statuses(), ["queued", "queued", "queued"]);
  });

  it("are cancelled when the showcase date changes, and stay cancelled if it is changed back", async () => {
    await queueThree();
    store.show = { ...store.show!, showAt: "2027-01-09T23:00:00.000Z" };
    let s = await processQueue(store, mail, CFG, later(25 * 60 * MIN));
    assert.equal(s.cancelled, 3);
    assert.equal(mail.sent.length, 0);
    assert.match(store.rows[0].lastError!, /date changed/);

    store.show = { ...store.show!, showAt: SHOW_AT };
    s = await processQueue(store, mail, CFG, later(26 * 60 * MIN));
    assert.equal(mail.sent.length, 0);
  });

  it("a moved show's cancellation doesn't touch invitations already sent", async () => {
    await quick("jordan@gmail.com");
    store.show = { ...store.show!, showAt: "2027-01-09T23:00:00.000Z" };
    await processQueue(store, mail, CFG, later(MIN));
    assert.equal(store.byEmail("jordan@gmail.com").status, "sent");
  });
});

describe("the shared Resend daily limit", () => {
  it("counts the registrant emails and test emails sent by the rest of the site", async () => {
    store.otherSends = Array.from({ length: 75 }, () => later(-60 * MIN)); // confirmations, reminders, test emails
    const r = await inviteContacts(Array.from({ length: 10 }, (_, i) => contact(i + 1)));
    assert.ok(r.ok && r.sent === 5); // 100 - 75 - 20 reserve
  });

  it("counts invitations whose result was unclear (they may have been delivered)", async () => {
    store.otherSends = Array.from({ length: 78 }, () => later(-60 * MIN));
    mail.replies.push({ ok: false, error: "network error", ambiguous: true });
    await quick("jordan@gmail.com"); // 1 unclear
    assert.equal(await store.countSentSince(later(-24 * 60 * MIN)), 79);
    const r = await inviteContacts([contact(1), contact(2), contact(3)]);
    assert.ok(r.ok && r.sent === 1); // 100 - 79 - 20
  });

  it("keeps extra room configured for emails the site can't see", async () => {
    store.otherSends = Array.from({ length: 70 }, () => later(-60 * MIN));
    const r = await inviteContacts(Array.from({ length: 10 }, (_, i) => contact(i + 1)), NOW, { ...CFG, baseReserve: 25 });
    assert.ok(r.ok && r.sent === 5);
  });

  it("a Resend quota or rate-limit refusal pauses sending without using up the invitation's attempts", async () => {
    for (let i = 0; i < 6; i++) mail.replies.push({ ok: false, error: "resend 429 daily_quota_exceeded", stopCycle: true });
    await quick("jordan@gmail.com");
    for (let m = 6; m <= 30; m += 6) await processQueue(store, mail, CFG, later(m * MIN));
    const row = store.byEmail("jordan@gmail.com");
    assert.equal(row.status, "queued");
    assert.equal(row.attempts, 0);
    assert.equal(row.permanentFailure, false);
    await processQueue(store, mail, CFG, later(60 * MIN)); // quota back
    assert.equal(store.byEmail("jordan@gmail.com").status, "sent");
  });
});

describe("test mode (PYPL_INVITE_ONLY_TO)", () => {
  const TEST: SendConfig = { ...CFG, allowlists: [["me@thepuppyplugs.com"]] };

  it("Quick Invite only reaches the allowlisted address", async () => {
    const mine = await quick("Me@ThePuppyPlugs.com", "", true, NOW, TEST);
    assert.ok(mine.ok && mine.sent === 1);
    const other = await quick("customer@gmail.com", "", true, NOW, TEST);
    assert.equal(other.ok, false);
    if (!other.ok) assert.match(other.error, /Test mode/);
    assert.deepEqual(mail.sent.map((e) => e.to), ["me@thepuppyplugs.com"]);
  });

  it("selecting contacts invites none of them", async () => {
    const r = await inviteContacts([contact(1), contact(2)], NOW, TEST);
    assert.equal(r.ok, false);
    assert.equal(mail.sent.length, 0);
    assert.equal(store.rows.length, 0);
  });

  it("invitations queued before test mode was switched on wait instead of sending", async () => {
    store.otherSends = Array.from({ length: 80 }, () => later(-60 * MIN));
    await inviteContacts([contact(1), contact(2)]);
    store.otherSends = [];
    const s = await processQueue(store, mail, TEST, later(MIN));
    assert.equal(mail.sent.length, 0);
    assert.equal(s.held, 2);
    assert.deepEqual(store.rows.map((r) => r.status), ["queued", "queued"]);
    await processQueue(store, mail, CFG, later(2 * MIN)); // test mode off
    assert.equal(mail.sent.length, 2);
  });
});
