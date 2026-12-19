import "server-only";
import { config as emailConfig, transport } from "../pypl-email";
import { getContactsListData } from "../contactsList";
import { DEFAULT_SEND_CONFIG, invite, notReadyReason, processQueue, type InviteResult, type SendConfig } from "./engine";
import {
  attributeRegistrations,
  DEFAULT_REGISTRATION_URL,
  EXCLUSION_LABELS,
  inviteAllowance,
  isSameShow,
  planInvites,
  type Candidate,
  type ExclusionReason,
  type InviteStatus,
} from "./rules";
import { normalizeEmail } from "../pypl-email/rules";
import { SupabaseInviteStore } from "./supabaseStore";
import type { TemplateContent } from "../pypl-email/templates";

/**
 * Environment (shared with the registrant emails, lib/pypl-email):
 *   RESEND_API_KEY / PYPL_EMAIL_TRANSPORT / PYPL_EMAIL_DAILY_LIMIT / PYPL_EMAIL_ONLY_TO / PYPL_EMAIL_REPLY_TO
 * Invitations only:
 *   PYPL_INVITE_ONLY_TO         test mode: comma-separated addresses; only these can be invited
 *                               (registrant emails are not affected). Remove to invite real contacts.
 *   PYPL_INVITE_RESERVE         emails per day kept free for new registrants' confirmations (default 20),
 *                               on top of the reminders due to current registrants.
 *   PYPL_EMAIL_UNTRACKED_DAILY  emails per day the same Resend account may send that this app doesn't
 *                               log (e.g. Supabase auth emails if its SMTP is Resend). Default 5.
 */
const list = (v: string | undefined) =>
  (v || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v.trim() !== "" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};

export function inviteTestAllowlist(): string[] {
  return list(process.env.PYPL_INVITE_ONLY_TO);
}

function sendConfig(timeBudgetMs: number): SendConfig {
  const e = emailConfig();
  return {
    ...DEFAULT_SEND_CONFIG,
    dailyLimit: e.dailyLimit,
    replyTo: e.replyTo,
    allowlists: [inviteTestAllowlist(), (e.onlyTo || []).map((s) => s.toLowerCase())].filter((l) => l.length),
    baseReserve: num(process.env.PYPL_INVITE_RESERVE, DEFAULT_SEND_CONFIG.baseReserve) + num(process.env.PYPL_EMAIL_UNTRACKED_DAILY, 5),
    timeBudgetMs,
  };
}

const log = (level: "info" | "warn" | "error", msg: string) => {
  const line = `[pypl-invite] ${msg}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

export function inviteOne(input: { email: string; firstName: string; permissionConfirmed: boolean; invitedBy: string }): Promise<InviteResult> {
  return invite(
    new SupabaseInviteStore(),
    transport(),
    { source: "quick", candidates: [{ email: input.email, firstName: input.firstName || null, contactId: null }], permissionConfirmed: input.permissionConfirmed, invitedBy: input.invitedBy },
    sendConfig(6000),
    new Date(),
    log,
  );
}

export async function inviteContacts(input: { contactIds: string[]; invitedBy: string }): Promise<InviteResult> {
  const wanted = new Set(input.contactIds);
  const contacts = (await getContactsListData()).filter((c) => wanted.has(c.id));
  return invite(
    new SupabaseInviteStore(),
    transport(),
    { source: "contacts", candidates: contacts.map(toCandidate), permissionConfirmed: true, invitedBy: input.invitedBy },
    sendConfig(7000),
    new Date(),
    log,
  );
}

/** Scheduler pass (app/api/cron/pypl-invites): sends what is still queued, retries failures. */
export function runInviteQueue() {
  return processQueue(new SupabaseInviteStore(), transport(), sendConfig(8000), new Date(), log);
}

type ContactLike = Awaited<ReturnType<typeof getContactsListData>>[number];

function toCandidate(c: ContactLike): Candidate {
  return {
    email: c.email,
    firstName: c.first_name,
    contactId: c.id,
    consentToContact: (c as { consent_to_contact?: boolean | null }).consent_to_contact ?? null,
    archived: c.is_archived,
  };
}

// ---------------------------------------------------------------------------
// Admin page data

export type InviteContact = {
  id: string;
  name: string;
  email: string | null;
  status: string;
  interestLevel: string | null;
  inquiryTypes: string[];
  createdAt: string;
  /** null = can be invited now. */
  excludedReason: ExclusionReason | null;
};

export type InviteHistoryItem = {
  id: string;
  email: string;
  firstName: string | null;
  source: "quick" | "contacts";
  status: InviteStatus;
  /** failed and will be retried automatically */
  retrying: boolean;
  sentAt: string | null;
  createdAt: string;
  registered: boolean;
  lastError: string | null;
};

export type InvitePageData = {
  show: { showAt: string; published: boolean } | null;
  registrationLink: string;
  notReady: string | null;
  mailingAddress: string | null;
  template: TemplateContent;
  budget: { dailyLimit: number; usedLast24h: number; allowance: number; reserve: number };
  contacts: InviteContact[];
  stats: { sent: number; waiting: number; failed: number; cancelled: number; registered: number };
  history: InviteHistoryItem[];
  exclusionLabels: Record<ExclusionReason, string>;
  /** Test mode: only these addresses can be invited (empty = off). */
  testAllowlist: string[];
  /** Set when the invitations tables are missing (migration 045 not applied). */
  setupError?: string;
};

export async function getInvitePageData(): Promise<InvitePageData> {
  const store = new SupabaseInviteStore();
  const cfg = sendConfig(0);
  const now = new Date();
  const [show, template, mailingAddress] = await Promise.all([store.getShow(), store.getTemplate(), store.getMailingAddress()]);
  const registrationLink = (show?.registrationLink || "").trim() || DEFAULT_REGISTRATION_URL;
  const base: InvitePageData = {
    show: show ? { showAt: show.showAt, published: show.published } : null,
    registrationLink,
    notReady: notReadyReason(show, template, mailingAddress, now),
    mailingAddress,
    template,
    budget: { dailyLimit: cfg.dailyLimit, usedLast24h: 0, allowance: 0, reserve: 0 },
    contacts: [],
    stats: { sent: 0, waiting: 0, failed: 0, cancelled: 0, registered: 0 },
    history: [],
    exclusionLabels: EXCLUSION_LABELS,
    testAllowlist: cfg.allowlists?.flat() ?? [],
  };
  if (!show) return base;

  let invitations, suppressedAll: Set<string>;
  const registrations = (await store.getRegistrations(show)).filter((r) => isSameShow(r.showAtSnapshot, show.showAt));
  const contacts = await getContactsListData();
  try {
    invitations = await store.getInvitations(show);
    suppressedAll = await store.getSuppressed(contacts.map((c) => normalizeEmail(c.email)).filter((e): e is string => !!e));
  } catch (err) {
    return { ...base, setupError: `Invitations aren't set up in the database yet (migration 045). ${err instanceof Error ? err.message : ""}` };
  }

  const used = await store.countSentSince(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const registrantCount = new Set(registrations.map((r) => normalizeEmail(r.email)).filter(Boolean)).size;
  const b = inviteAllowance({ dailyLimit: cfg.dailyLimit, usedLast24h: used, registrantCount, showAt: show.showAt, now, baseReserve: cfg.baseReserve });

  const candidates = contacts.map(toCandidate);
  const plan = planInvites({ showAt: show.showAt, candidates, source: "contacts", suppressed: suppressedAll, invitations, registrations, cfg, allowlists: cfg.allowlists });
  const reasonById = new Map<string, ExclusionReason>();
  for (const x of plan.excluded) if (x.candidate.contactId) reasonById.set(x.candidate.contactId, x.reason);

  const attributed = attributeRegistrations(invitations, registrations);
  const stats = { sent: 0, waiting: 0, failed: 0, cancelled: 0, registered: attributed.size };
  const history: InviteHistoryItem[] = invitations.map((r) => {
    const retrying = r.status === "failed" && !r.permanentFailure && r.attempts < cfg.maxAttempts;
    if (r.status === "sent") stats.sent++;
    else if (r.status === "queued" || r.status === "sending" || retrying) stats.waiting++;
    else if (r.status === "failed") stats.failed++;
    else if (r.status === "cancelled") stats.cancelled++;
    return {
      id: r.id,
      email: r.email,
      firstName: r.firstName,
      source: r.source,
      status: r.status,
      retrying,
      sentAt: r.sentAt,
      createdAt: r.createdAt,
      registered: attributed.has(r.id),
      lastError: r.status === "sent" ? null : r.lastError,
    };
  });

  return {
    ...base,
    budget: { dailyLimit: cfg.dailyLimit, usedLast24h: used, allowance: b.allowance, reserve: b.reserve },
    contacts: contacts
      .filter((c) => !c.is_archived)
      .map((c) => ({
        id: c.id,
        name: [c.first_name, c.last_name].filter(Boolean).join(" ") || c.display_name || "(no name)",
        email: c.email,
        status: c.status,
        interestLevel: c.interest_level,
        inquiryTypes: c.inquiryTypes,
        createdAt: c.created_at,
        excludedReason: reasonById.get(c.id) ?? null,
      })),
    stats,
    history: history.slice(0, 100),
  };
}
