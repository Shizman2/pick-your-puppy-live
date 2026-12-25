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
  visitorCooldownElapsed,
  isComplianceKeyword,
  buildSmsReplyNotification,
  heldByCooldown,
  wantsEmailBackup,
  ownerEmailAllowed,
  pushStatusLabel,
  emailStatusLabel,
  EVENT_TYPE_LABEL,
  EMAIL_BACKUP_TYPES,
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

  it("before migration 049 (columns absent) the new types are on, whatever the other switches say", () => {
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
    assert.equal(adminWantsEvent(allOff, "sms_reply"), true);
  });

  it("after migration 049 each new type follows its own switch", () => {
    assert.equal(adminWantsEvent(prefs({ notify_webinar_registrations: false }), "webinar_registration"), false);
    assert.equal(adminWantsEvent(prefs({ notify_webinar_registrations: false }), "puppy_finder_request"), true);
    assert.equal(adminWantsEvent(prefs({ notify_keyword_leads: false }), "keyword_lead"), false);
    assert.equal(adminWantsEvent(prefs({ notify_sms_replies: false }), "sms_reply"), false);
    assert.equal(adminWantsEvent(prefs({ notify_sms_replies: false }), "keyword_lead"), true);
    assert.equal(adminWantsEvent(prefs({ notify_webinar_registrations: true }), "webinar_registration"), true);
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

describe("webinar registration source label", () => {
  it("adds the campaign when known, nothing otherwise", () => {
    const n = buildInquiryNotification({ inquiryType: "pypl", body: {}, firstName: "Jane", contactId: "c", inquiryId: "i", sourceLabel: "facebook · pypl-jan" })!;
    assert.equal(n.payload.body, "Jane registered for Pick Your Puppy Live (facebook · pypl-jan).");
    assert.equal(buildInquiryNotification({ inquiryType: "pypl", body: {}, firstName: "Jane", contactId: "c", inquiryId: "i", sourceLabel: null })!.payload.body, "Jane registered for Pick Your Puppy Live.");
    const other = buildInquiryNotification({ inquiryType: "puppy_finder", body: {}, firstName: "Jane", contactId: "c", inquiryId: "i", sourceLabel: "facebook" })!;
    assert.ok(!other.payload.body.includes("facebook"));
  });
});

describe("strict visitor cooldown", () => {
  it("elapsed only after a full 15 minutes", () => {
    assert.equal(visitorCooldownElapsed("1970-01-01T00:00:00.000Z", "2026-12-26T15:00:00.000Z"), true);
    assert.equal(visitorCooldownElapsed("2026-12-26T15:00:00.000Z", "2026-12-26T15:14:59.999Z"), false);
    assert.equal(visitorCooldownElapsed("2026-12-26T15:00:00.000Z", "2026-12-26T15:15:00.000Z"), true);
  });
  it("message says 'since the last alert' under the strict cooldown", () => {
    const n = buildFunnelVisitorNotification({ utmSource: null, utmCampaign: null, otherRecentVisitors: 3, sinceLastAlert: true, windowStart: "2026-12-26T15:15:00.000Z" });
    assert.ok(n.body.endsWith("3 other new visitors since the last alert."));
  });
});

describe("text reply notifications", () => {
  it("STOP/HELP-type words, in any case or punctuation; ordinary replies are not", () => {
    for (const w of ["STOP", "stop", " Stop. ", "STOP ALL", "stop-all", "Unsubscribe!", "cancel", "END", "quit", "HELP", "info", "START", "unstop", "opt out"]) {
      assert.equal(isComplianceKeyword(w), true, w);
    }
    for (const w of ["yes", "Stop by tomorrow?", "help me pick a puppy", "is the puppy still available", "", "PUPPY"]) {
      assert.equal(isComplianceKeyword(w), false, w);
    }
  });

  it("push: first name only for a contact, nothing identifying for an unknown number", () => {
    const known = buildSmsReplyNotification({ notificationId: "n1", contactId: "c1", contactFirstName: "Jane", fingerprint: "f".repeat(64) });
    assert.equal(known.eventType, "sms_reply");
    assert.equal(known.payload.body, "New text from Jane.");
    assert.equal(known.payload.url, "/admin/contacts/c1");
    assert.equal(known.payload.tag, `sms_reply:${"f".repeat(24)}`);
    const unknown = buildSmsReplyNotification({ notificationId: "n2", contactId: null, contactFirstName: "Jane", fingerprint: "a" });
    assert.equal(unknown.payload.body, "New text from an unknown number.");
    assert.equal(unknown.payload.url, "/admin/notifications#n-n2");
    assert.equal(buildSmsReplyNotification({ notificationId: "n", contactId: "c", contactFirstName: null, fingerprint: "a" }).payload.body, "New text from a contact.");
  });

  it("cooldown: held back only by an earlier (or same-instant, lower id) alert", () => {
    const mine = { id: "b", created_at: "2026-12-26T15:01:00.000Z" };
    assert.equal(heldByCooldown([], mine), false);
    assert.equal(heldByCooldown([{ id: "a", created_at: "2026-12-26T15:00:00.000Z" }], mine), true);
    assert.equal(heldByCooldown([{ id: "c", created_at: "2026-12-26T15:02:00.000Z" }], mine), false);
    assert.equal(heldByCooldown([{ id: "a", created_at: mine.created_at }], mine), true);
    assert.equal(heldByCooldown([{ id: "c", created_at: mine.created_at }], mine), false);
    assert.equal(heldByCooldown([mine], mine), false);
  });

  it("two texts arriving together: exactly one pushes", () => {
    const x = { id: "x", created_at: "2026-12-26T15:00:00.000Z" };
    const y = { id: "y", created_at: "2026-12-26T15:00:00.000Z" };
    assert.deepEqual([x, y].filter((m) => !heldByCooldown([x, y], m)).map((m) => m.id), ["x"]);
  });
});

describe("backup email rules", () => {
  it("only when switched on, for leads/texts, and no device got the push", () => {
    for (const pushStatus of ["failed", "no_devices", "not_configured"]) assert.equal(wantsEmailBackup({ enabled: true, eventType: "webinar_registration", pushStatus }), true, pushStatus);
    for (const pushStatus of ["sent", "disabled", "cooldown", "skipped", "pending"]) assert.equal(wantsEmailBackup({ enabled: true, eventType: "webinar_registration", pushStatus }), false, pushStatus);
    assert.equal(wantsEmailBackup({ enabled: false, eventType: "webinar_registration", pushStatus: "failed" }), false);
    assert.equal(wantsEmailBackup({ enabled: true, eventType: "funnel_visitor", pushStatus: "failed" }), false);
    assert.ok(EMAIL_BACKUP_TYPES.has("sms_reply") && EMAIL_BACKUP_TYPES.has("keyword_lead") && !EMAIL_BACKUP_TYPES.has("funnel_visitor"));
  });

  it("quota: own cap of 10 a day, and never into the 25% customer reserve", () => {
    assert.equal(ownerEmailAllowed({ ownerSentLast24h: 0, totalSentLast24h: 0, dailyLimit: 100 }), true);
    assert.equal(ownerEmailAllowed({ ownerSentLast24h: 9, totalSentLast24h: 0, dailyLimit: 100 }), true);
    assert.equal(ownerEmailAllowed({ ownerSentLast24h: 10, totalSentLast24h: 0, dailyLimit: 100 }), false);
    assert.equal(ownerEmailAllowed({ ownerSentLast24h: 0, totalSentLast24h: 74, dailyLimit: 100 }), true);
    assert.equal(ownerEmailAllowed({ ownerSentLast24h: 0, totalSentLast24h: 75, dailyLimit: 100 }), false);
    assert.equal(ownerEmailAllowed({ ownerSentLast24h: 0, totalSentLast24h: 2999, dailyLimit: 3000 }), false);
  });
});

describe("history labels", () => {
  it("every event type has a label; statuses read plainly", () => {
    for (const t of ["webinar_registration", "puppy_finder_request", "puppy_inquiry", "reservation_request", "contact_message", "puppy_finder_selection", "keyword_lead", "sms_reply", "funnel_visitor"] as const) {
      assert.ok(EVENT_TYPE_LABEL[t]);
    }
    assert.equal(pushStatusLabel("sent", 1), "Pushed to 1 device");
    assert.equal(pushStatusLabel("sent", 2), "Pushed to 2 devices");
    assert.equal(pushStatusLabel("cooldown", 0), "Not pushed (3-minute cooldown for this contact)");
    assert.equal(emailStatusLabel(null), null);
    assert.equal(emailStatusLabel("limit_reached"), "Backup email skipped (daily email limit)");
  });
});
