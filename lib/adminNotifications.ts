/**
 * Admin push notification content and send decisions (pure, no I/O), used
 * by app/api/inquire/route.ts, app/api/analytics/landing-track/route.ts and
 * lib/roezan-keyword. Sending lives in lib/push.ts.
 *
 * Notification bodies carry only a first name and request context: never a
 * phone number, email or other customer detail.
 *
 * Tags: a browser replaces a showing notification that has the same tag,
 * usually without sound or a banner. So every lead notification gets a tag
 * unique to that one event (its inquiry, proposal or keyword text), and the
 * visitor alert one per 15-minute window.
 */
import type { AdminNotificationPreferencesRow, NotificationEventType, PushNotificationPayload } from "./pushTypes";
import { NOTIFICATION_PREFERENCE_KEY } from "./pushTypes";

export type AdminNotification = { eventType: NotificationEventType; payload: PushNotificationPayload };

/** Truncates and strips newlines from customer-submitted text before it goes into a notification. */
export function sanitizeForNotification(value: string | null | undefined, maxLength = 60): string {
  if (!value) return "";
  return value.replace(/[\r\n]+/g, " ").trim().slice(0, maxLength);
}

/**
 * Whether an admin's preferences allow this event type. No preferences row
 * yet = defaults (everything on); an event type with no switch yet is
 * always sent.
 */
export function adminWantsEvent(prefs: AdminNotificationPreferencesRow | undefined, eventType: NotificationEventType): boolean {
  const key = NOTIFICATION_PREFERENCE_KEY[eventType];
  if (key === null) return true;
  return prefs ? prefs[key] : true;
}

const contactUrl = (contactId: string) => `/admin/contacts/${contactId}`;

/**
 * Maps a saved website inquiry to its admin push notification, or null for
 * a type that doesn't notify. Every form posts to the one inquire route, so
 * each submission produces exactly one of these.
 */
export function buildInquiryNotification(input: {
  inquiryType: string;
  body: Record<string, unknown>;
  firstName: string;
  contactId: string;
  inquiryId: string;
}): AdminNotification | null {
  const { inquiryType, body, contactId, inquiryId } = input;
  const url = contactUrl(contactId);
  const name = sanitizeForNotification(input.firstName, 40) || "Someone";
  const tag = (eventType: NotificationEventType) => `${eventType}:${inquiryId}`;

  if (inquiryType === "pypl") {
    return {
      eventType: "webinar_registration",
      payload: {
        title: "New Webinar Registration",
        body: `${name} registered for Pick Your Puppy Live.`,
        url,
        tag: tag("webinar_registration"),
      },
    };
  }

  if (inquiryType === "puppy_reservation") {
    const puppyName = sanitizeForNotification(body.puppyName as string, 40) || "a puppy";
    return {
      eventType: "reservation_request",
      payload: { title: "New Reservation Request", body: `${name} wants ${puppyName}.`, url, tag: tag("reservation_request") },
    };
  }

  if (inquiryType === "puppy_finder") {
    const breed = sanitizeForNotification(body.breed as string, 30);
    const gender = sanitizeForNotification(body.genderPreference as string, 20);
    const looking = [gender, breed].filter(Boolean).join(" ") || "a puppy";
    return {
      eventType: "puppy_finder_request",
      payload: {
        title: "New Puppy Finder Request",
        body: `${name} is looking for ${looking}.`,
        url,
        tag: tag("puppy_finder_request"),
      },
    };
  }

  if (inquiryType === "general") {
    return {
      eventType: "contact_message",
      payload: { title: "New Contact Message", body: `New message from ${name}.`, url, tag: tag("contact_message") },
    };
  }

  if (inquiryType === "puppy_interest") {
    const puppyName = sanitizeForNotification(body.puppyName as string, 40) || "a puppy";
    return {
      eventType: "puppy_inquiry",
      payload: { title: "New Puppy Inquiry", body: `${name} asked about ${puppyName}.`, url, tag: tag("puppy_inquiry") },
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// Roezan PUPPY keyword leads
// ---------------------------------------------------------------------------

/** A second keyword text from the same contact within this window doesn't notify again. */
export const KEYWORD_LEAD_REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * True when this keyword text should notify: it is the earliest keyword
 * text recorded for the contact in the repeat window (rows = that contact's
 * keyword events in the window). If two texts are recorded at once, exactly
 * one of them is the earliest, so exactly one notifies. A redelivery of the
 * same text never gets here (the database reports it as a duplicate).
 */
export function isFirstKeywordTextInWindow(
  rows: { fingerprint: string; created_at: string; id: string }[],
  fingerprint: string,
): boolean {
  if (rows.length === 0) return true; // this event not visible yet: notify rather than miss the lead
  const earliest = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0];
  return earliest.fingerprint === fingerprint;
}

export function buildKeywordLeadNotification(input: {
  contactId: string;
  firstName: string | null;
  keyword: string;
  created: boolean;
  fingerprint: string;
}): AdminNotification {
  const name = sanitizeForNotification(input.firstName, 40) || "Someone";
  const keyword = sanitizeForNotification(input.keyword, 20);
  return {
    eventType: "keyword_lead",
    payload: {
      title: `New ${keyword} Text Lead`,
      body: `${name} texted ${keyword}${input.created ? "." : " (existing contact)."}`,
      url: contactUrl(input.contactId),
      tag: `keyword_lead:${input.fingerprint.slice(0, 24)}`,
    },
  };
}

// ---------------------------------------------------------------------------
// Landing page visitors
// ---------------------------------------------------------------------------

/** At most one visitor alert per window: :00-:14, :15-:29, :30-:44, :45-:59. */
export const FUNNEL_ALERT_WINDOW_MS = 15 * 60 * 1000;

export function funnelAlertWindowStart(iso: string): string {
  const ms = Date.parse(iso);
  return new Date(ms - (ms % FUNNEL_ALERT_WINDOW_MS)).toISOString();
}

/**
 * True when this new visitor is the first real visitor of its window, so it
 * alerts immediately and later visitors in the same window don't.
 * `earliest` = the earliest non-test visitor in the window (first_seen_at,
 * then id). Null means the query saw nothing: alert rather than miss it.
 */
export function isFirstVisitorInWindow(earliest: { id: string } | null, visitorId: string): boolean {
  return !earliest || earliest.id === visitorId;
}

/** Only included when the data actually exists - never shown as "Unknown"/blank. */
export function buildFunnelVisitorNotification(input: {
  utmSource: string | null;
  utmCampaign: string | null;
  /** Other new visitors in the 15 minutes before this one (not alerted individually). */
  otherRecentVisitors: number;
  windowStart: string;
}): PushNotificationPayload {
  const lines = ["Someone just visited your Puppy Plugs funnel."];
  if (input.utmSource) lines.push(`Source: ${input.utmSource}`);
  if (input.utmCampaign) lines.push(`Campaign: ${input.utmCampaign}`);
  if (input.otherRecentVisitors > 0) {
    lines.push(`${input.otherRecentVisitors} other new visitor${input.otherRecentVisitors === 1 ? "" : "s"} in the last 15 minutes.`);
  }
  return {
    title: "New Funnel Visitor",
    body: lines.join("\n"),
    url: "/admin/analytics",
    tag: `funnel_visitor:${input.windowStart}`,
  };
}
