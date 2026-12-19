/**
 * Invite to Showcase: queue invitations and send them through the existing
 * Pick Your Puppy Live email transport (Resend).
 *
 *  - An invitation is a pypl_invitations row: inserted "queued" (the unique
 *    index on event, show time and email makes a second invitation to the
 *    same address for the same show impossible), then claimed ("sending")
 *    with an idempotency key pinned in the same write, then "sent" or
 *    "failed". A send whose result was unclear keeps its key, so a retry
 *    can't deliver twice. Failed sends are retried automatically (up to
 *    maxAttempts); queued ones left over go out on the next scheduler pass.
 *  - Nothing is sent without: a published, upcoming show; the Invitation
 *    template switched on; and the business mailing address.
 *  - Just before sending, each row is checked again: an address that has
 *    unsubscribed or registered meanwhile is cancelled, not emailed.
 *  - Sending stops at the day's invitation allowance (see inviteAllowance),
 *    which keeps room for registrants' confirmations and reminders.
 *  - Invitations belong to one show time. Once that show starts, or its
 *    date changes, whatever hasn't gone out is cancelled and never sent
 *    (even if the date is later changed back). While the show is
 *    unpublished, nothing is sent; they wait.
 *  - Test mode: with an allowlist set, only listed addresses can be
 *    invited or sent to; anything else already queued waits.
 */
import { randomBytes } from "node:crypto";
import { SENDER } from "../pypl-email/engine";
import { normalizeEmail } from "../pypl-email/rules";
import { renderEmail, type TemplateContent } from "../pypl-email/templates";
import type { EmailTransport, OutgoingEmail } from "../pypl-email/types";
import {
  DEFAULT_INVITE_CONFIG,
  EXCLUSION_LABELS,
  isSameShow,
  inviteAllowance,
  maskEmail,
  oneClickUnsubscribeUrlFor,
  planInvites,
  registrationLinkFor,
  unsubscribeLinkFor,
  type Candidate,
  type ExclusionReason,
  type InviteConfig,
  type InviteRecord,
  type InviteSource,
  type ShowRegistration,
} from "./rules";

export type InviteShow = {
  eventId: string;
  slug: string;
  showAt: string;
  published: boolean;
  /** events.registration_link (null = the site's own registration page). */
  registrationLink: string | null;
};

export type NewInvite = {
  eventId: string;
  showAt: string;
  email: string;
  firstName: string | null;
  contactId: string | null;
  source: InviteSource;
  permissionNote: string;
  invitedBy: string | null;
  token: string;
};

export interface InviteStore {
  getShow(): Promise<InviteShow | null>;
  /** The Invitation template (admin-edited, or the default). */
  getTemplate(): Promise<TemplateContent>;
  getMailingAddress(): Promise<string | null>;
  /** Which of these (normalized) addresses have unsubscribed. */
  getSuppressed(emails: string[]): Promise<Set<string>>;
  getInvitations(show: InviteShow): Promise<InviteRecord[]>;
  getRegistrations(show: InviteShow): Promise<ShowRegistration[]>;
  /** Every email sent since then (registrant emails + invitations): the shared daily limit. */
  countSentSince(since: Date): Promise<number>;
  /** Inserts the rows that don't exist yet (same show + email); returns the inserted ones. */
  insertQueued(rows: NewInvite[]): Promise<InviteRecord[]>;
  /** Rows to send now: queued; sending but abandoned; failed, retryable and due. Oldest first. */
  listSendable(show: InviteShow, now: Date, cfg: InviteConfig, limit: number): Promise<InviteRecord[]>;
  /** Atomically take a sendable row: status sending, attempts + 1, idempotency key pinned. Null if someone else has it. */
  claim(rec: InviteRecord, idempotencyKey: string, now: Date): Promise<InviteRecord | null>;
  markSent(id: string, providerMessageId: string | null, now: Date): Promise<void>;
  markFailed(id: string, error: string, now: Date, opts: { keepKey: boolean; permanent: boolean }): Promise<void>;
  markCancelled(id: string, reason: string, now: Date): Promise<void>;
  /** Back to queued after a refusal that wasn't this row's fault (quota, key): its attempt doesn't count. */
  release(id: string, attempts: number, error: string, now: Date): Promise<void>;
  /**
   * Cancels everything of this event not yet sent (queued, failed, or an
   * abandoned "sending") whose show time is not `keepShowAt`, or all of it
   * when keepShowAt is null. Returns how many.
   */
  cancelUnsent(eventId: string, keepShowAt: string | null, reason: string, now: Date): Promise<number>;
}

export type SendConfig = InviteConfig & {
  dailyLimit: number;
  replyTo?: string;
  /**
   * Test mode: an address must be on every list given (PYPL_INVITE_ONLY_TO,
   * and PYPL_EMAIL_ONLY_TO when that is set) to be invited or sent to.
   */
  allowlists?: string[][];
  /** Stop starting new sends after this long. */
  timeBudgetMs: number;
};

type Log = (level: "info" | "warn" | "error", msg: string) => void;

export function newToken(): string {
  return randomBytes(24).toString("base64url");
}

/** Why invitations can't be sent right now, or null. */
export function notReadyReason(show: InviteShow | null, template: TemplateContent, mailingAddress: string | null, now: Date): string | null {
  if (!show || !show.published) return "There's no published showcase to invite people to.";
  if (now.getTime() >= Date.parse(show.showAt)) return "This showcase has already started. Set the next show date first.";
  if (!template.enabled) return "The Invitation email is switched off in Email templates.";
  if (!(mailingAddress || "").trim()) return "Add your business mailing address before sending invitations.";
  return null;
}

export type ProcessSummary = {
  sent: number;
  failed: number;
  cancelled: number;
  /** Rows still waiting after this pass (daily allowance or time budget). */
  waiting: number;
  allowance: number;
  reserve: number;
  /** Not sent because of the test allowlist (still queued). */
  held: number;
  stopped?: string;
  skippedReason?: string;
};

export function allowedByLists(email: string, allowlists: string[][] | undefined): boolean {
  return (allowlists || []).every((list) => !list.length || list.some((e) => e.trim().toLowerCase() === email));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sends what is queued, within today's allowance and the time budget. */
export async function processQueue(store: InviteStore, transport: EmailTransport, cfg: SendConfig, now: Date, log: Log = () => {}): Promise<ProcessSummary> {
  const started = Date.now();
  const clock = () => new Date(now.getTime() + (Date.now() - started));
  const summary: ProcessSummary = { sent: 0, failed: 0, cancelled: 0, waiting: 0, allowance: 0, reserve: 0, held: 0 };

  const show = await store.getShow();
  if (show) {
    // Invitations are for one show time: a moved show's leftovers are never sent.
    summary.cancelled += await store.cancelUnsent(show.eventId, show.showAt, "not sent: the showcase date changed", now);
    if (now.getTime() >= Date.parse(show.showAt)) {
      summary.cancelled += await store.cancelUnsent(show.eventId, null, "not sent: the showcase had started", now);
    }
  }
  const [template, address] = await Promise.all([store.getTemplate(), store.getMailingAddress()]);
  const notReady = notReadyReason(show, template, address, now);
  if (notReady || !show) {
    summary.skippedReason = notReady ?? "no show";
    return summary;
  }

  // Usually nothing is waiting: then nothing else is read.
  const rows = await store.listSendable(show, now, cfg, 200);
  if (!rows.length) return summary;

  const registrations = (await store.getRegistrations(show)).filter((r) => isSameShow(r.showAtSnapshot, show.showAt));
  const registrantEmails = new Set(registrations.map((r) => normalizeEmail(r.email)).filter(Boolean));
  const used = await store.countSentSince(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const budget = inviteAllowance({ dailyLimit: cfg.dailyLimit, usedLast24h: used, registrantCount: registrantEmails.size, showAt: show.showAt, now, baseReserve: cfg.baseReserve });
  summary.allowance = budget.allowance;
  summary.reserve = budget.reserve;
  const suppressed = await store.getSuppressed(rows.map((r) => r.email));
  const registeredContacts = new Set(registrations.map((r) => r.contactId).filter(Boolean));

  let allowance = budget.allowance;
  let lastSendAt = 0;
  let i = 0;
  for (; i < rows.length; i++) {
    const rec = rows[i];
    if (suppressed.has(rec.email)) {
      await store.markCancelled(rec.id, "not sent: unsubscribed", now);
      summary.cancelled++;
      continue;
    }
    if (registrantEmails.has(rec.email) || (rec.contactId && registeredContacts.has(rec.contactId))) {
      await store.markCancelled(rec.id, "not sent: already registered", now);
      summary.cancelled++;
      continue;
    }
    if (!allowedByLists(rec.email, cfg.allowlists)) {
      summary.held++; // test mode: left queued, sent only once the allowlist is removed
      continue;
    }
    if (clock().getTime() >= Date.parse(show.showAt)) {
      summary.stopped = "the showcase has started";
      break;
    }
    if (allowance <= 0) {
      summary.stopped = "today's invitation limit reached (room is kept for registrants' emails); the rest go out automatically later";
      break;
    }
    if (Date.now() - started > cfg.timeBudgetMs) {
      summary.stopped = "time budget reached; the rest go out within a few minutes";
      break;
    }

    // Reuse a key pinned by an unclear or abandoned attempt; otherwise a new one per attempt.
    const key = rec.idempotencyKey || `pypl-invite-${rec.id}-${rec.attempts + 1}`;
    const claimed = await store.claim(rec, key, now);
    if (!claimed) continue;

    const wait = cfg.minIntervalMs - (Date.now() - lastSendAt);
    if (wait > 0) await sleep(wait);
    lastSendAt = Date.now();

    const result = await transport.send(composeInvitation(claimed, show, template, address!, cfg.replyTo, key));
    if (result.ok) {
      await store.markSent(claimed.id, result.messageId, new Date(now.getTime() + (Date.now() - started)));
      summary.sent++;
      allowance--;
      log("info", `invitation sent to ${maskEmail(claimed.email)}`);
      continue;
    }
    if (result.stopCycle && !result.ambiguous) {
      // Quota, rate limit or key problem: definitely not sent and not this row's fault.
      await store.release(claimed.id, claimed.attempts - 1, result.error, now);
      summary.stopped = `stopped after a provider error (will retry): ${result.error}`;
      log("error", `invitations paused: ${result.error}`);
      break;
    }
    const permanent = !!result.permanent || !!result.alreadyProcessed || claimed.attempts >= cfg.maxAttempts;
    await store.markFailed(
      claimed.id,
      result.alreadyProcessed ? "outcome unknown: Resend reports this idempotency key was already used; not resent (to avoid a duplicate)" : result.error,
      now,
      { keepKey: !!result.ambiguous, permanent },
    );
    summary.failed++;
    if (result.ambiguous || result.alreadyProcessed) allowance--; // may have been delivered: stay conservative
    log("error", `invitation to ${maskEmail(claimed.email)} failed (attempt ${claimed.attempts}): ${result.error}`);
    if (result.stopCycle) {
      summary.stopped = `stopped after a provider error: ${result.error}`;
      i++;
      break;
    }
  }
  summary.waiting = rows.length - i + summary.held;
  return summary;
}

export function composeInvitation(rec: InviteRecord, show: InviteShow, template: TemplateContent, mailingAddress: string, replyTo: string | undefined, idempotencyKey: string): OutgoingEmail {
  const r = renderEmail({
    kind: "invitation",
    content: template,
    firstName: rec.firstName,
    showAt: show.showAt,
    waitingRoomUrl: "",
    registrationUrl: registrationLinkFor(show.registrationLink, rec.token),
    invitation: { unsubscribeUrl: unsubscribeLinkFor(rec.token), mailingAddress },
  });
  return {
    from: SENDER,
    to: rec.email,
    replyTo,
    subject: r.subject,
    html: r.html,
    text: r.text,
    idempotencyKey,
    tags: [
      { name: "app", value: "pypl" },
      { name: "kind", value: "invitation" },
    ],
    headers: {
      "List-Unsubscribe": `<${oneClickUnsubscribeUrlFor(rec.token)}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

export type InviteRequest = {
  source: InviteSource;
  candidates: Candidate[];
  /** Quick invites: the admin ticked "I have permission to email this person". */
  permissionConfirmed: boolean;
  invitedBy: string | null;
};

export type InviteResult =
  | {
      ok: true;
      queued: number;
      sent: number;
      failed: number;
      waiting: number;
      excluded: { email: string | null; contactId: string | null; reason: ExclusionReason }[];
      note?: string;
    }
  | { ok: false; error: string; excluded?: { email: string | null; contactId: string | null; reason: ExclusionReason }[] };

/** Checks, queues and sends invitations (whatever doesn't fit now goes out on the next scheduler pass). */
export async function invite(
  store: InviteStore,
  transport: EmailTransport,
  req: InviteRequest,
  cfg: SendConfig,
  now: Date,
  log: Log = () => {},
  makeToken: () => string = newToken,
): Promise<InviteResult> {
  if (req.source === "quick" && !req.permissionConfirmed) return { ok: false, error: "Confirm you have permission to email this person." };
  const show = await store.getShow();
  const [template, address] = await Promise.all([store.getTemplate(), store.getMailingAddress()]);
  const notReady = notReadyReason(show, template, address, now);
  if (notReady || !show) return { ok: false, error: notReady ?? "No showcase." };

  const emails = req.candidates.map((c) => normalizeEmail(c.email)).filter((e): e is string => !!e);
  const [suppressed, invitations, registrations] = await Promise.all([store.getSuppressed(emails), store.getInvitations(show), store.getRegistrations(show)]);
  const plan = planInvites({ showAt: show.showAt, candidates: req.candidates, source: req.source, suppressed, invitations, registrations, cfg, allowlists: cfg.allowlists });
  const excluded = plan.excluded.map((x) => ({ email: x.candidate.email, contactId: x.candidate.contactId, reason: x.reason }));
  if (!plan.eligible.length) {
    return { ok: false, error: req.source === "quick" && excluded[0] ? `Not sent: ${EXCLUSION_LABELS[excluded[0].reason]}.` : "No one in this selection can be invited.", excluded };
  }

  const permissionNote = req.source === "quick" ? "Quick invite: admin confirmed permission to email this person" : "CRM contact who agreed to be contacted on a website form";
  const inserted = await store.insertQueued(
    plan.eligible.map((e) => ({
      eventId: show.eventId,
      showAt: show.showAt,
      email: e.email,
      firstName: e.firstName,
      contactId: e.contactId,
      source: req.source,
      permissionNote,
      invitedBy: req.invitedBy,
      token: makeToken(),
    })),
  );
  // Someone else invited the same address at the same moment: the unique index kept just one.
  const raced = plan.eligible.length - inserted.length;
  for (const e of plan.eligible.filter((e) => !inserted.some((r) => r.email === e.email))) {
    excluded.push({ email: e.email, contactId: e.contactId, reason: "already_invited" });
  }

  const p = await processQueue(store, transport, cfg, now, log);
  return {
    ok: true,
    queued: inserted.length,
    sent: p.sent,
    failed: p.failed,
    waiting: p.waiting,
    excluded,
    note: p.stopped ?? p.skippedReason ?? (raced ? `${raced} were invited by someone else just now.` : undefined),
  };
}

export const DEFAULT_SEND_CONFIG: SendConfig = { ...DEFAULT_INVITE_CONFIG, dailyLimit: 100, timeBudgetMs: 8000 };
