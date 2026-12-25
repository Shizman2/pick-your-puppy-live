/**
 * Admin push notification content and send decisions. No network, no database.
 * Run: node --import ./scripts/ts-test-loader.mjs --test lib/adminNotifications.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  adminWantsEvent,
  buildFunnelVisitorNotification,
  buildInquiryNotification,
  buildKeywordLeadNotification,
  funnelAlertWindowStart,
  isFirstKeywordTextInWindow,
  isFirstVisitorInWindow,
  FUNNEL_ALERT_WINDOW_MS,
} from "./adminNotifications";
import type { AdminNotificationPreferencesRow } from "./pushTypes";

const PRIVATE = { email: "jane@example.com", phone: "(512) 555-0142", lastName: "Doe", notes: "call me at 5125550142" };
const inquiry = (inquiryType: string, inquiryId = "inq-1", body: Record<string, unknown> = {}) =>
  buildInquiryNotification({ inquiryType, body: { ...PRIVATE, ...body }, firstName: "Jane", contactId: "contact-9", inquiryId });

describe("website inquiry notifications", () => {
  const cases: [string, string, string, Record<string, unknown>][] = [
    ["pypl", "webinar_registration", "Jane registered for Pick Your Puppy Live.", {}],
    ["puppy_finder", "puppy_finder_request", "Jane is looking for Female Goldendoodle.", { breed: "Goldendoodle", genderPreference: "Female" }],
    ["puppy_interest", "puppy_inquiry", "Jane asked about Biscuit.", { puppyName: "Biscuit" }],
    ["puppy_reservation", "reservation_request", "Jane wants Biscuit.", { puppyName: "Biscuit" }],
    ["general", "contact_message", "New message from Jane.", {}],
  ];

  for (const [type, eventType, text, extra] of cases) {
    it(`${type}: immediate ${eventType} alert that opens the contact`, () => {
      const n = inquiry(type, "inq-1", extra);
      assert.ok(n);
      assert.equal(n.eventType, eventType);
      assert.equal(n.payload.body, text);
      assert.equal(n.payload.url, "/admin/contacts/contact-9");
      assert.equal(n.payload.tag, `${eventType}:inq-1`);
    });
  }

  it("webinar registrations now notify (they used to return null)", () => {
    assert.equal(inquiry("pypl")?.payload.title, "New Webinar Registration");
  });

  it("two submissions of the same type get different tags, so neither replaces the other", () => {
    for (const [type] of cases) {
      assert.notEqual(inquiry(type, "inq-1")?.payload.tag, inquiry(type, "inq-2")?.payload.tag);
    }
  });

  it("never includes a phone, email, last name or message text", () => {
    for (const [type, , , extra] of cases) {
      const n = inquiry(type, "inq-1", extra)!;
      const all = JSON.stringify(n);
      for (const secret of ["jane@example.com", "555", "Doe", "call me"]) assert.ok(!all.includes(secret), `${type} leaked ${secret}`);
    }
  });

  it("strips newlines and truncates customer text; unknown types don't notify", () => {
    const n = buildInquiryNotification({ inquiryType: "pypl", body: {}, firstName: "Ja\nne" + "x".repeat(80), contactId: "c", inquiryId: "i" })!;
    assert.ok(!n.payload.body.includes("\n"));
    assert.ok(n.payload.body.length < 90);
    assert.equal(inquiry("something_else"), null);
    assert.equal(buildInquiryNotification({ inquiryType: "pypl", body: {}, firstName: "  ", contactId: "c", inquiryId: "i" })!.payload.body, "Someone registered for Pick Your Puppy Live.");
  });
});

describe("preferences", () => {
  const prefs = (over: Partial<AdminNotificationPreferencesRow> = {}): AdminNotificationPreferencesRow => ({
    admin_user_id: "a",
    notify_reservation_requests: true,
    notify_puppy_finder_requests: true,
    notify_contact_messages: true,
    notify_puppy_inquiries: true,
    notify_puppy_finder_selections: true,
    notify_funnel_visitors: true,
    created_at: "",
    updated_at: "",
    ...over,
  });

  it("existing switches still apply", () => {
    assert.equal(adminWantsEvent(prefs({ notify_puppy_finder_requests: false }), "puppy_finder_request"), false);
    assert.equal(adminWantsEvent(prefs({ notify_puppy_finder_requests: false }), "puppy_inquiry"), true);
    assert.equal(adminWantsEvent(prefs({ notify_funnel_visitors: false }), "funnel_visitor"), false);
    assert.equal(adminWantsEvent(prefs({ notify_contact_messages: false }), "contact_message"), false);
    assert.equal(adminWantsEvent(prefs({ notify_reservation_requests: false }), "reservation_request"), false);
    assert.equal(adminWantsEvent(prefs({ notify_puppy_inquiries: false }), "puppy_inquiry"), false);
    assert.equal(adminWantsEvent(prefs({ notify_puppy_finder_selections: false }), "puppy_finder_selection"), false);
  });

  it("no preferences row = everything on", () => {
    assert.equal(adminWantsEvent(undefined, "puppy_finder_request"), true);
    assert.equal(adminWantsEvent(undefined, "webinar_registration"), true);
  });

  it("webinar registrations and keyword leads have no switch yet, so they always send", () => {
    const allOff = prefs({
      notify_reservation_requests: false,
      notify_puppy_finder_requests: false,
      notify_contact_messages: false,
      notify_puppy_inquiries: false,
      notify_puppy_finder_selections: false,
      notify_funnel_visitors: false,
    });
    assert.equal(adminWantsEvent(allOff, "webinar_registration"), true);
    assert.equal(adminWantsEvent(allOff, "keyword_lead"), true);
  });
});

describe("PUPPY keyword lead notifications", () => {
  const row = (fingerprint: string, created_at: string, id = fingerprint) => ({ fingerprint, created_at, id });

  it("opens the contact, has a tag unique to the text, and no phone number", () => {
    const n = buildKeywordLeadNotification({ contactId: "c7", firstName: "Sam", keyword: "PUPPY", created: true, fingerprint: "a".repeat(64) });
    assert.equal(n.eventType, "keyword_lead");
    assert.equal(n.payload.url, "/admin/contacts/c7");
    assert.equal(n.payload.body, "Sam texted PUPPY.");
    assert.equal(n.payload.tag, `keyword_lead:${"a".repeat(24)}`);
    const other = buildKeywordLeadNotification({ contactId: "c7", firstName: "Sam", keyword: "PUPPY", created: true, fingerprint: "b".repeat(64) });
    assert.notEqual(n.payload.tag, other.payload.tag);
    assert.equal(
      buildKeywordLeadNotification({ contactId: "c7", firstName: null, keyword: "PUPPY", created: false, fingerprint: "c" }).payload.body,
      "Someone texted PUPPY (existing contact).",
    );
  });

  it("first text from a contact alerts; a repeat within the window doesn't", () => {
    assert.equal(isFirstKeywordTextInWindow([row("f1", "2026-12-25T10:00:00.000000+00:00")], "f1"), true);
    const both = [row("f2", "2026-12-25T12:00:00.000000+00:00"), row("f1", "2026-12-25T10:00:00.000000+00:00")];
    assert.equal(isFirstKeywordTextInWindow(both, "f1"), true);
    assert.equal(isFirstKeywordTextInWindow(both, "f2"), false);
  });

  it("two texts recorded at the same instant: exactly one alerts", () => {
    const same = [row("f1", "2026-12-25T10:00:00.000000+00:00", "id-b"), row("f2", "2026-12-25T10:00:00.000000+00:00", "id-a")];
    const alerts = ["f1", "f2"].filter((f) => isFirstKeywordTextInWindow(same, f));
    assert.deepEqual(alerts, ["f2"]);
  });

  it("if its own row isn't visible, alert rather than miss the lead", () => {
    assert.equal(isFirstKeywordTextInWindow([], "f1"), true);
  });
});

describe("landing page visitor alerts", () => {
  it("windows are clock-aligned quarter hours", () => {
    assert.equal(funnelAlertWindowStart("2026-12-25T10:14:59.999Z"), "2026-12-25T10:00:00.000Z");
    assert.equal(funnelAlertWindowStart("2026-12-25T10:15:00.000Z"), "2026-12-25T10:15:00.000Z");
    assert.equal(funnelAlertWindowStart("2026-12-25T10:44:10.000Z"), "2026-12-25T10:30:00.000Z");
  });

  it("only the window's earliest visitor alerts", () => {
    assert.equal(isFirstVisitorInWindow({ id: "v1" }, "v1"), true);
    assert.equal(isFirstVisitorInWindow({ id: "v1" }, "v2"), false);
    assert.equal(isFirstVisitorInWindow(null, "v2"), true);
  });

  it("an hour of steady traffic: every visitor recorded, the first alerted at once, then one alert per 15 minutes", () => {
    // Simulates the route: each new visitor is inserted, then alerts only if
    // it is the earliest real visitor of its window.
    const start = Date.parse("2026-12-25T10:03:00.000Z");
    const visitors: { id: string; first_seen_at: string }[] = [];
    const alerts: { id: string; at: string; tag: string; others: number }[] = [];
    for (let i = 0; i < 120; i++) {
      const at = new Date(start + i * 30_000).toISOString(); // one every 30s
      const id = i % 10 === 5 ? `test_${i}` : `v${i}`; // some ?pp_test=1 visits
      visitors.push({ id, first_seen_at: at });
      if (id.startsWith("test_")) continue; // the route never alerts for test visits
      const ws = funnelAlertWindowStart(at);
      const earliest = visitors.filter((v) => !v.id.startsWith("test_") && v.first_seen_at >= ws).sort((a, b) => a.first_seen_at.localeCompare(b.first_seen_at))[0] ?? null;
      if (!isFirstVisitorInWindow(earliest, id)) continue;
      const others = visitors.filter((v) => !v.id.startsWith("test_") && Date.parse(v.first_seen_at) >= Date.parse(at) - FUNNEL_ALERT_WINDOW_MS && v.first_seen_at < at).length;
      const n = buildFunnelVisitorNotification({ utmSource: null, utmCampaign: null, otherRecentVisitors: others, windowStart: ws });
      alerts.push({ id, at, tag: n.tag!, others });
    }
    assert.equal(visitors.length, 120);
    assert.deepEqual(alerts.map((a) => a.at), [
      "2026-12-25T10:03:00.000Z", // first visitor: immediately
      "2026-12-25T10:15:00.000Z",
      "2026-12-25T10:30:00.000Z",
      "2026-12-25T10:45:00.000Z",
      "2026-12-25T11:00:00.000Z",
    ]);
    assert.equal(new Set(alerts.map((a) => a.tag)).size, alerts.length);
    assert.equal(alerts[0].others, 0);
    assert.ok(alerts[1].others > 15);
  });

  it("message: source/campaign only when known, plus how many others weren't alerted", () => {
    const n = buildFunnelVisitorNotification({ utmSource: "facebook", utmCampaign: null, otherRecentVisitors: 6, windowStart: "2026-12-25T10:15:00.000Z" });
    assert.equal(n.body, "Someone just visited your Puppy Plugs funnel.\nSource: facebook\n6 other new visitors in the last 15 minutes.");
    assert.equal(n.url, "/admin/analytics");
    assert.equal(n.tag, "funnel_visitor:2026-12-25T10:15:00.000Z");
    assert.equal(buildFunnelVisitorNotification({ utmSource: null, utmCampaign: null, otherRecentVisitors: 0, windowStart: "x" }).body, "Someone just visited your Puppy Plugs funnel.");
    assert.ok(buildFunnelVisitorNotification({ utmSource: null, utmCampaign: null, otherRecentVisitors: 1, windowStart: "x" }).body.endsWith("1 other new visitor in the last 15 minutes."));
  });
});
