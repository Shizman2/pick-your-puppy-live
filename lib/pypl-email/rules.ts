import type { EmailKind, Recipient, Registration, Show } from "./types";

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/**
 * When each email may go out, relative to the show start (T).
 *
 *  confirmation  from registration until T
 *  reminder_24h  T-24h .. T-22h, only if registered at least 2h before T-24h
 *  reminder_1h   T-1h  .. T-30m, only if registered at least 30m before T-1h
 *  live          T     .. T+30m
 *
 * A window that is missed (outage, quota) is never sent late, and someone
 * who registers inside or just before a reminder's window skips that
 * reminder - the confirmation they just received already covers it.
 */
export const WINDOWS: Record<EmailKind, { start: number; end: number; registeredBefore: number }> = {
  confirmation: { start: -Infinity, end: 0, registeredBefore: Infinity },
  reminder_24h: { start: -24 * HOUR, end: -22 * HOUR, registeredBefore: -26 * HOUR },
  reminder_1h: { start: -1 * HOUR, end: -30 * MIN, registeredBefore: -90 * MIN },
  live: { start: 0, end: 30 * MIN, registeredBefore: Infinity },
};

/** Most time-sensitive first, so a busy cycle sends "we're live" before anything else. */
export const KIND_PRIORITY: EmailKind[] = ["live", "reminder_1h", "reminder_24h", "confirmation"];

/**
 * A registration belongs to the current show if the show time recorded on
 * it is within 6 days of the current show time. That excludes registrations
 * for earlier shows (a week or more apart) while still covering a show that
 * gets moved by a few days.
 */
export const SAME_SHOW_TOLERANCE_MS = 6 * DAY;

export const TEST_EMAIL_DOMAIN = /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|test|invalid|example|localhost)$/i;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string | null | undefined): string | null {
  const e = (email || "").trim().toLowerCase();
  return EMAIL_SHAPE.test(e) ? e : null;
}

export type ExclusionReason =
  | "missing_registration_details"
  | "no_valid_email"
  | "no_consent"
  | "archived"
  | "test_record"
  | "other_show"
  | "not_in_allowlist"
  | "duplicate_email";

/**
 * Registrations -> recipients for this show. Uses only the details submitted
 * on each registration. Excludes old-show registrations, registrations that
 * didn't record an email or consent (no fallback to the CRM contact), test
 * records, archived contacts and anyone without consent, and keeps one
 * recipient per email address (their earliest registration).
 */
export function selectRecipients(
  show: Show,
  registrations: Registration[],
  opts: { onlyTo?: string[] } = {},
): {
  recipients: Recipient[];
  excluded: Record<ExclusionReason, number>;
  /** Registrations excluded for missing/invalid details, for logging (no personal data). */
  needsAttention: { inquiryId: string; reason: "missing_registration_details" | "no_valid_email"; missing?: string[] }[];
} {
  const needsAttention: { inquiryId: string; reason: "missing_registration_details" | "no_valid_email"; missing?: string[] }[] = [];
  const excluded: Record<ExclusionReason, number> = {
    missing_registration_details: 0,
    no_valid_email: 0,
    no_consent: 0,
    archived: 0,
    test_record: 0,
    other_show: 0,
    not_in_allowlist: 0,
    duplicate_email: 0,
  };
  const showAt = Date.parse(show.showAt);
  const allow = opts.onlyTo?.length ? new Set(opts.onlyTo.map((e) => e.trim().toLowerCase())) : null;
  const byEmail = new Map<string, Recipient>();

  const sorted = [...registrations].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  for (const r of sorted) {
    const snapshot = r.showAtSnapshot ? Date.parse(r.showAtSnapshot) : NaN;
    if (Number.isNaN(snapshot) || Math.abs(snapshot - showAt) > SAME_SHOW_TOLERANCE_MS) {
      excluded.other_show++;
      continue;
    }
    const missing = [!r.email ? "email" : null, r.consentToContact === null ? "consent" : null].filter(Boolean) as string[];
    if (missing.length) {
      excluded.missing_registration_details++;
      needsAttention.push({ inquiryId: r.inquiryId, reason: "missing_registration_details", missing });
      continue;
    }
    const email = normalizeEmail(r.email);
    if (!email) {
      excluded.no_valid_email++;
      needsAttention.push({ inquiryId: r.inquiryId, reason: "no_valid_email" });
      continue;
    }
    if (TEST_EMAIL_DOMAIN.test(email) || /^TEST\b/.test((r.firstName || "").trim())) {
      excluded.test_record++;
      continue;
    }
    if (r.isArchived) {
      excluded.archived++;
      continue;
    }
    if (!r.consentToContact) {
      excluded.no_consent++;
      continue;
    }
    if (allow && !allow.has(email)) {
      excluded.not_in_allowlist++;
      continue;
    }
    if (byEmail.has(email)) {
      excluded.duplicate_email++;
      continue;
    }
    byEmail.set(email, {
      email,
      firstName: r.firstName?.trim() || null,
      inquiryId: r.inquiryId,
      contactId: r.contactId,
      registeredAt: r.createdAt,
    });
  }
  return { recipients: [...byEmail.values()], excluded, needsAttention };
}

/** Is this email due for this recipient right now (ignoring what was already sent)? */
export function isDue(kind: EmailKind, show: Show, recipient: Recipient, now: Date): boolean {
  const t = Date.parse(show.showAt);
  const n = now.getTime();
  const registered = Date.parse(recipient.registeredAt);
  const w = WINDOWS[kind];
  if (registered > n) return false;
  if (n < t + w.start || n >= t + w.end) return false;
  if (registered >= t + w.registeredBefore) return false;
  return true;
}

export function dueKinds(show: Show, recipient: Recipient, now: Date): EmailKind[] {
  return KIND_PRIORITY.filter((k) => isDue(k, show, recipient, now));
}
