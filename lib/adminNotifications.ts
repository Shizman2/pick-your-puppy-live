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
 * yet = defaults (everything on); a switch whose column doesn't exist yet
 * (migration 049 not applied) counts as on.
 */
export function adminWantsEvent(prefs: AdminNotificationPreferencesRow | undefined, eventType: NotificationEventType): boolean {
  const value = prefs?.[NOTIFICATION_PREFERENCE_KEY[eventType]];
  return typeof value === "boolean" ? value : true;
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
  /** Short campaign label for webinar registrations, e.g. "facebook · pypl-jan" (see lib/leadSource.ts). */
  sourceLabel?: string | null;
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
        body: `${name} registered for Pick Your Puppy Live${input.sourceLabel ? ` (${sanitizeForNotification(input.sourceLabel, 60)})` : ""}.`,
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

/**
 * Strict cooldown (migration 049): the next visitor alert may be claimed
 * once 15 minutes have passed since the last one.
 */
export function visitorCooldownElapsed(lastSentAt: string, nowIso: string): boolean {
  return Date.parse(nowIso) - Date.parse(lastSentAt) >= FUNNEL_ALERT_WINDOW_MS;
}

/** Only included when the data actually exists - never shown as "Unknown"/blank. */
export function buildFunnelVisitorNotification(input: {
  utmSource: string | null;
  utmCampaign: string | null;
  /** Other new visitors not alerted individually (in the last 15 minutes, or since the last alert). */
  otherRecentVisitors: number;
  /** true = otherRecentVisitors counts since the previous alert (strict cooldown). */
  sinceLastAlert?: boolean;
  windowStart: string;
}): PushNotificationPayload {
  const lines = ["Someone just visited your Puppy Plugs funnel."];
  if (input.utmSource) lines.push(`Source: ${input.utmSource}`);
  if (input.utmCampaign) lines.push(`Campaign: ${input.utmCampaign}`);
  if (input.otherRecentVisitors > 0) {
    const n = input.otherRecentVisitors;
    lines.push(`${n} other new visitor${n === 1 ? "" : "s"} ${input.sinceLastAlert ? "since the last alert" : "in the last 15 minutes"}.`);
  }
  return {
    title: "New Funnel Visitor",
    body: lines.join("\n"),
    url: "/admin/analytics",
    tag: `funnel_visitor:${input.windowStart}`,
  };
}

// ---------------------------------------------------------------------------
// Text replies (Roezan message.receive, any text that isn't a keyword)
// ---------------------------------------------------------------------------

/** One push per contact (or unknown number) per 3 minutes; every text is still recorded. */
export const SMS_REPLY_COOLDOWN_MS = 3 * 60 * 1000;

/**
 * Carrier/compliance keywords Roezan answers itself (opt-out, opt-in, help).
 * They're recorded on the contact and in the history, but never pushed.
 */
const COMPLIANCE_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT", "OPTOUT", "REVOKE", "HELP", "INFO", "START", "UNSTOP"]);

export function isComplianceKeyword(text: string): boolean {
  const word = text
    .normalize("NFKC")
    .trim()
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
    .replace(/[\s-]+/g, "")
    .toUpperCase();
  return COMPLIANCE_WORDS.has(word);
}

/**
 * Push for a text reply. Never includes the message itself (it would show
 * on the lock screen) or any digits of the number: just the first name of a
 * known contact. In-app history shows the rest.
 */
export function buildSmsReplyNotification(input: {
  notificationId: string;
  contactId: string | null;
  contactFirstName: string | null;
  fingerprint: string;
}): AdminNotification {
  const name = sanitizeForNotification(input.contactFirstName, 40);
  return {
    eventType: "sms_reply",
    payload: {
      title: "New Text Message",
      body: input.contactId ? `New text from ${name || "a contact"}.` : "New text from an unknown number.",
      url: input.contactId ? contactUrl(input.contactId) : `/admin/notifications#n-${input.notificationId}`,
      tag: `sms_reply:${input.fingerprint.slice(0, 24)}`,
    },
  };
}

/**
 * Per-contact cooldown for text replies. `others` = the same contact's
 * other alert rows from the cooldown window that weren't themselves held
 * back by it. This text is held back if any of them came first. Both rows
 * are written before either looks, so of two texts arriving together
 * exactly one pushes; after a quiet 3 minutes the next text pushes again.
 */
export function heldByCooldown(
  others: { id: string; created_at: string }[],
  mine: { id: string; created_at: string },
): boolean {
  return others.some((o) => o.id !== mine.id && (o.created_at < mine.created_at || (o.created_at === mine.created_at && o.id < mine.id)));
}

// ---------------------------------------------------------------------------
// Backup email
// ---------------------------------------------------------------------------

/** Event types that may get a backup email: real leads and text replies, never visitors. */
export const EMAIL_BACKUP_TYPES: ReadonlySet<NotificationEventType> = new Set([
  "webinar_registration",
  "puppy_finder_request",
  "puppy_inquiry",
  "reservation_request",
  "contact_message",
  "puppy_finder_selection",
  "keyword_lead",
  "sms_reply",
]);

/** Push outcomes where no device received the alert. */
const UNDELIVERED = new Set(["failed", "no_devices", "not_configured"]);

/** At most this many owner alert emails in any 24 hours. */
export const OWNER_EMAIL_DAILY_CAP = 10;
/** Share of the Resend daily limit kept for customer emails (confirmations, reminders, invitations). */
export const CUSTOMER_EMAIL_RESERVE = 0.25;

/**
 * Backup email only when it is switched on (default off), the event is a
 * lead or text reply, and every push attempt failed (or there's no device
 * to push to) - never when a device got it, the switch for that type is
 * off, or the cooldown held it back.
 */
export function wantsEmailBackup(input: { enabled: boolean; eventType: NotificationEventType; pushStatus: string }): boolean {
  return input.enabled && EMAIL_BACKUP_TYPES.has(input.eventType) && UNDELIVERED.has(input.pushStatus);
}

/**
 * Quota safeguard: send only while owner emails are under their own daily
 * cap AND all emails from this Resend account in the last 24 hours
 * (customer + owner) leave the customer reserve untouched.
 */
export function ownerEmailAllowed(input: { ownerSentLast24h: number; totalSentLast24h: number; dailyLimit: number }): boolean {
  const ceiling = Math.floor(input.dailyLimit * (1 - CUSTOMER_EMAIL_RESERVE));
  return input.ownerSentLast24h < OWNER_EMAIL_DAILY_CAP && input.totalSentLast24h < ceiling;
}

// ---------------------------------------------------------------------------
// History page labels
// ---------------------------------------------------------------------------

export const EVENT_TYPE_LABEL: Record<NotificationEventType, string> = {
  webinar_registration: "Webinar Registration",
  puppy_finder_request: "Puppy Finder",
  puppy_inquiry: "Puppy Inquiry",
  reservation_request: "Reservation",
  contact_message: "Contact Form",
  puppy_finder_selection: "Puppy Selected",
  keyword_lead: "PUPPY Text Lead",
  sms_reply: "Text Message",
  funnel_visitor: "Landing Page Visitor",
};

export function pushStatusLabel(status: string, sent: number): string {
  switch (status) {
    case "sent":
      return `Pushed to ${sent} device${sent === 1 ? "" : "s"}`;
    case "failed":
      return "Push failed on every device";
    case "no_devices":
      return "No devices registered";
    case "not_configured":
      return "Push not available";
    case "disabled":
      return "Not pushed (switched off in Settings)";
    case "cooldown":
      return "Not pushed (3-minute cooldown for this contact)";
    case "skipped":
      return "Not pushed (answered automatically by Roezan)";
    default:
      return "Sending…";
  }
}

export function emailStatusLabel(status: string | null): string | null {
  switch (status) {
    case "sent":
      return "Backup email sent";
    case "failed":
      return "Backup email failed";
    case "not_configured":
      return "Backup email not set up (OWNER_ALERT_EMAIL)";
    case "limit_reached":
      return "Backup email skipped (daily email limit)";
    default:
      return null;
  }
}
