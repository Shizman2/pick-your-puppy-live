/**
 * Invite to Showcase: who may be invited, how many invitations may go out
 * today, and which invitations led to a registration. Pure (no server
 * imports), shared by the server code, the admin page and the tests.
 *
 * Email only. SMS consent of any kind (event reminders or marketing) is
 * never read here and never treated as permission to invite.
 */
import { normalizeEmail, SAME_SHOW_TOLERANCE_MS, TEST_EMAIL_DOMAIN, WINDOWS } from "../pypl-email/rules";

export const SITE_URL = "https://thepuppyplugs.com";
export const DEFAULT_REGISTRATION_URL = `${SITE_URL}/inquire?type=pypl`;

export type InviteSource = "quick" | "contacts";
export type InviteStatus = "queued" | "sending" | "sent" | "failed" | "cancelled";

export type InviteRecord = {
  id: string;
  eventId: string;
  showAt: string;
  email: string;
  firstName: string | null;
  contactId: string | null;
  source: InviteSource;
  token: string;
  status: InviteStatus;
  attempts: number;
  permanentFailure: boolean;
  claimedAt: string | null;
  sentAt: string | null;
  idempotencyKey: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

/** A Pick Your Puppy Live registration, as far as invitations need it. */
export type ShowRegistration = {
  inquiryId: string;
  contactId: string | null;
  email: string | null;
  createdAt: string;
  showAtSnapshot: string | null;
  /** Page the form was submitted from (carries ?inv=<token> when it came from an invitation). */
  sourceUrl: string | null;
};

export type Candidate = {
  email: string | null;
  firstName: string | null;
  contactId: string | null;
  /** CRM contacts only: the contact-consent box from their form submissions. */
  consentToContact?: boolean | null;
  archived?: boolean;
};

export type ExclusionReason =
  | "no_email"
  | "invalid_email"
  | "test_address"
  | "not_in_test_allowlist"
  | "archived"
  | "no_consent"
  | "unsubscribed"
  | "already_registered"
  | "already_invited"
  | "previous_send_failed"
  | "duplicate_in_selection";

export const EXCLUSION_LABELS: Record<ExclusionReason, string> = {
  no_email: "No email address",
  invalid_email: "Email address isn't valid",
  test_address: "Test address",
  not_in_test_allowlist: "Test mode: not on the test allowlist",
  archived: "Archived contact",
  no_consent: "Never agreed to be contacted",
  unsubscribed: "Unsubscribed from emails",
  already_registered: "Already registered for this showcase",
  already_invited: "Already invited to this showcase",
  previous_send_failed: "Earlier invitation couldn't be delivered",
  duplicate_in_selection: "Same email as another selected contact",
};

export type Eligible = { email: string; firstName: string | null; contactId: string | null };

export const DEFAULT_INVITE_CONFIG = {
  /** Attempts per invitation before it is left as failed. */
  maxAttempts: 4,
  /** A send with no result after this long is treated as abandoned and retried (same idempotency key). */
  staleAfterMs: 10 * 60 * 1000,
  /** Wait before retrying a failed send. */
  retryAfterMs: 5 * 60 * 1000,
  /** Kept free each day for confirmations of new registrations, on top of the reminders due. */
  baseReserve: 20,
  /** Minimum gap between sends (Resend allows 10/s). */
  minIntervalMs: 125,
};
export type InviteConfig = typeof DEFAULT_INVITE_CONFIG;

export function isSameShow(showAtSnapshot: string | null, showAt: string): boolean {
  if (!showAtSnapshot) return false;
  const diff = Math.abs(Date.parse(showAtSnapshot) - Date.parse(showAt));
  return Number.isFinite(diff) && diff <= SAME_SHOW_TOLERANCE_MS;
}

/** An invitation that is done or still on its way: don't invite this address again for this show. */
function blocks(rec: InviteRecord, cfg: InviteConfig): ExclusionReason | null {
  if (rec.status === "failed" && (rec.permanentFailure || rec.attempts >= cfg.maxAttempts)) return "previous_send_failed";
  return "already_invited"; // sent, queued, sending, or failed and retrying automatically
}

/**
 * Splits candidates into those who may be invited to this show and those
 * who may not (with the reason). The first candidate wins for an email that
 * appears more than once.
 */
export function planInvites(input: {
  showAt: string;
  candidates: Candidate[];
  source: InviteSource;
  suppressed: Set<string>;
  invitations: InviteRecord[];
  registrations: ShowRegistration[];
  cfg?: InviteConfig;
  /** Test mode: an address must be on every list given (empty lists are ignored). */
  allowlists?: string[][];
}): { eligible: Eligible[]; excluded: { candidate: Candidate; reason: ExclusionReason }[] } {
  const cfg = input.cfg ?? DEFAULT_INVITE_CONFIG;
  const invitedByEmail = new Map(input.invitations.map((r) => [r.email, r]));
  const registeredEmails = new Set<string>();
  const registeredContacts = new Set<string>();
  for (const r of input.registrations) {
    if (!isSameShow(r.showAtSnapshot, input.showAt)) continue;
    const e = normalizeEmail(r.email);
    if (e) registeredEmails.add(e);
    if (r.contactId) registeredContacts.add(r.contactId);
  }

  const eligible: Eligible[] = [];
  const excluded: { candidate: Candidate; reason: ExclusionReason }[] = [];
  const seen = new Set<string>();
  const allows = (input.allowlists || []).filter((l) => l.length).map((l) => new Set(l.map((e) => e.trim().toLowerCase())));
  for (const c of input.candidates) {
    const out = (reason: ExclusionReason) => excluded.push({ candidate: c, reason });
    if (!(c.email || "").trim()) {
      out("no_email");
      continue;
    }
    const email = normalizeEmail(c.email);
    if (!email) {
      out("invalid_email");
      continue;
    }
    if (TEST_EMAIL_DOMAIN.test(email)) {
      out("test_address");
      continue;
    }
    if (allows.some((a) => !a.has(email))) {
      out("not_in_test_allowlist");
      continue;
    }
    if (input.source === "contacts") {
      if (c.archived) {
        out("archived");
        continue;
      }
      if (c.consentToContact !== true) {
        out("no_consent");
        continue;
      }
    }
    if (input.suppressed.has(email)) {
      out("unsubscribed");
      continue;
    }
    if (registeredEmails.has(email) || (c.contactId && registeredContacts.has(c.contactId))) {
      out("already_registered");
      continue;
    }
    const prior = invitedByEmail.get(email);
    if (prior) {
      out(blocks(prior, cfg)!);
      continue;
    }
    if (seen.has(email)) {
      out("duplicate_in_selection");
      continue;
    }
    seen.add(email);
    eligible.push({ email, firstName: (c.firstName || "").trim().slice(0, 100) || null, contactId: c.contactId });
  }
  return { eligible, excluded };
}

export function countReasons(excluded: { reason: ExclusionReason }[]): Partial<Record<ExclusionReason, number>> {
  const out: Partial<Record<ExclusionReason, number>> = {};
  for (const e of excluded) out[e.reason] = (out[e.reason] || 0) + 1;
  return out;
}

/**
 * How many invitations may still go out today. Resend's limit is a rolling
 * 24 hours shared by every email, so invitations only use what is left
 * after keeping room for:
 *  - every reminder / "we're live" email due to current registrants within
 *    the next 24 hours, and
 *  - a fixed allowance for confirmations of people who register meanwhile.
 */
export function inviteAllowance(input: {
  dailyLimit: number;
  usedLast24h: number;
  registrantCount: number;
  showAt: string;
  now: Date;
  baseReserve: number;
}): { allowance: number; reserve: number; remaining: number } {
  const t = Date.parse(input.showAt);
  const now = input.now.getTime();
  const horizon = now + 24 * 60 * 60 * 1000;
  let kindsAhead = 0;
  for (const kind of ["reminder_24h", "reminder_1h", "live"] as const) {
    const start = t + WINDOWS[kind].start;
    const end = t + WINDOWS[kind].end;
    if (end > now && start <= horizon) kindsAhead++;
  }
  const reserve = input.baseReserve + kindsAhead * input.registrantCount;
  const remaining = Math.max(0, input.dailyLimit - input.usedLast24h);
  return { allowance: Math.max(0, remaining - reserve), reserve, remaining };
}

export function registrationLinkFor(baseUrl: string | null | undefined, token: string): string {
  const base = (baseUrl || "").trim() || DEFAULT_REGISTRATION_URL;
  let url: URL;
  try {
    url = new URL(base, SITE_URL);
  } catch {
    url = new URL(DEFAULT_REGISTRATION_URL);
  }
  url.searchParams.set("inv", token);
  return url.toString();
}

export function unsubscribeLinkFor(token: string): string {
  return `${SITE_URL}/unsubscribe?t=${encodeURIComponent(token)}`;
}

export function oneClickUnsubscribeUrlFor(token: string): string {
  return `${SITE_URL}/api/unsubscribe?t=${encodeURIComponent(token)}`;
}

function invTokenOf(sourceUrl: string | null): string | null {
  if (!sourceUrl) return null;
  try {
    return new URL(sourceUrl, SITE_URL).searchParams.get("inv");
  } catch {
    return null;
  }
}

/**
 * Which sent invitations led to a registration for the same show: the
 * registration came through the invitation's link, or was made afterwards
 * with the same email or by the same CRM contact.
 */
export function attributeRegistrations(invitations: InviteRecord[], registrations: ShowRegistration[]): Map<string, ShowRegistration> {
  const out = new Map<string, ShowRegistration>();
  const regs = [...registrations].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  for (const inv of invitations) {
    if (inv.status !== "sent") continue;
    const since = Date.parse(inv.sentAt || inv.createdAt);
    const match = regs.find((r) => {
      if (!isSameShow(r.showAtSnapshot, inv.showAt)) return false;
      if (invTokenOf(r.sourceUrl) === inv.token) return true;
      if (Date.parse(r.createdAt) < since) return false;
      return normalizeEmail(r.email) === inv.email || (!!inv.contactId && r.contactId === inv.contactId);
    });
    if (match) out.set(inv.id, match);
  }
  return out;
}

export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  return `${user.slice(0, 1)}***@${domain}`;
}
