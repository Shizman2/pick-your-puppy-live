/**
 * Pick Your Puppy Live -> Roezan list subscription.
 *
 * Each Pick Your Puppy Live registration gets one pypl_sms_registrations row:
 * the SMS consent record (status, exact wording, version, time, source) and
 * the state of sending that person to Roezan. Only a registration with a
 * valid SMS consent and a usable mobile number is ever sent to Roezan;
 * every other row is recorded as "skipped" and never leaves this site.
 *
 * Sending subscribes the person to the Roezan list for the current show
 * (POST /api/integrations/lists/subscribe). That list is connected to the
 * show's Roezan custom event, which sends the confirmation when someone joins
 * the list and the scheduled reminders. No Events API endpoint is used.
 *
 * Before subscribing, each row is checked against Roezan:
 *  - GET /contacts?phone: a contact who opted out (opted_in 0 or
 *    opted_out_at set), was deleted, or has an invalid number is never
 *    subscribed, so nobody who unsubscribed is ever re-opted in. This code
 *    never calls Roezan's opt-in endpoint.
 *  - GET /contacts/{id}/lists: someone already on the list is not subscribed
 *    again, so Roezan has no reason to send a second confirmation.
 *
 * Duplicate safety on this side:
 *  - a row is claimed (status in_progress) before any request, so the
 *    immediate attempt and the scheduler never work on the same row at once.
 *  - a row whose phone number another row of the same show already put on
 *    the list is marked already_registered with no Roezan call; while such a
 *    row is mid-flight, the other waits.
 *  - the subscribe endpoint has no idempotency key, so a retry after a lost
 *    answer re-runs the list check first (and waits at least 2 minutes,
 *    because Roezan queues subscriptions).
 *
 * Safety checks before any subscription (see ./listBinding): sync switched
 * on, a published show with a Roezan list ID that was entered for this
 * show's date, a list never used for another show, and a list in Roezan whose
 * name contains the show's date.
 */
import { PYPL_SMS_CONSENT_RECORD_TEXT, PYPL_SMS_CONSENT_VERSION } from "./consent";
import { isOtherShow, listNameMatchesShow, sameInstant, SAME_SHOW_TOLERANCE_MS, type ListUse } from "./listBinding";
import type { ListSubscribeBody, RoezanClient, RoezanErr } from "./roezan";

export const REGISTRATION_SOURCE = "pypl_registration_form";

/** "registered": subscribed by this site. "already_registered": was already on the list. */
export type SmsStatus = "skipped" | "pending" | "in_progress" | "registered" | "already_registered" | "failed" | "expired";

export type SmsRecord = {
  id: string;
  inquiryId: string | null;
  eventId: string;
  showAt: string;
  smsConsent: boolean;
  consentText: string | null;
  consentVersion: string | null;
  consentedAt: string | null;
  registrationSource: string;
  sourceUrl: string | null;
  consentIp: string | null;
  consentUserAgent: string | null;
  phoneE164: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  externalId: string;
  status: SmsStatus;
  skipReason: string | null;
  roezanListId: number | null;
  roezanContactId: number | null;
  contactCreated: boolean | null;
  attempts: number;
  nextAttemptAt: string | null;
  claimedAt: string | null;
  lastError: string | null;
  lastHttpStatus: number | null;
  syncedAt: string | null;
};

export type NewSmsRecord = Omit<
  SmsRecord,
  "id" | "roezanListId" | "roezanContactId" | "contactCreated" | "attempts" | "claimedAt" | "lastError" | "lastHttpStatus" | "syncedAt"
>;

export type SmsShow = {
  eventId: string;
  showAt: string;
  timeZone: string;
  published: boolean;
  roezanListId: number | null;
  /** The show time the list ID was entered for. */
  roezanListShowAt: string | null;
};

export interface SmsStore {
  getShow(): Promise<SmsShow | null>;
  insert(rec: NewSmsRecord): Promise<SmsRecord>;
  /** Atomically take a row that is pending, or in_progress but abandoned (claimed before staleBefore). */
  claim(id: string, now: Date, staleBefore: Date): Promise<SmsRecord | null>;
  /** Rows to try now: pending and due, or abandoned in_progress. Oldest first. */
  listDue(now: Date, staleBefore: Date, limit: number): Promise<SmsRecord[]>;
  update(id: string, patch: Partial<SmsRecord>): Promise<void>;
  /** Shows whose registrants were already put on this list. */
  listUses(listId: number): Promise<ListUse[]>;
  /** Other rows with this phone number for this show, in any status. */
  samePhoneRows(phoneE164: string, eventId: string, excludeId: string): Promise<SmsRecord[]>;
}

export type SmsConfig = {
  /** ROEZAN_API_KEY present and ROEZAN_SYNC_ENABLED=true. */
  enabled: boolean;
  /**
   * Controlled testing: only these E.164 numbers are sent; others wait.
   * undefined = no restriction. An empty list holds everyone (the setting is
   * filled in but no number in it could be read).
   */
  onlyTo?: string[];
  maxAttempts: number;
  /** Wait before re-checking a row held for a reason outside Roezan's answer (allowlist, config). */
  holdMs: number;
  staleAfterMs: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  /** Registrations are still sent this long after the show starts (late joiners get the link). */
  lateCutoffMs: number;
  /** A row whose recorded show is further than this from the current show belongs to another show. */
  sameShowToleranceMs: number;
  batchLimit: number;
  timeBudgetMs: number;
};

const MIN = 60 * 1000;
export const DEFAULT_SMS_CONFIG: SmsConfig = {
  enabled: false,
  maxAttempts: 8,
  holdMs: 5 * MIN,
  staleAfterMs: 10 * MIN,
  baseBackoffMs: 2 * MIN,
  maxBackoffMs: 60 * MIN,
  lateCutoffMs: 60 * MIN,
  sameShowToleranceMs: SAME_SHOW_TOLERANCE_MS,
  batchLimit: 50,
  timeBudgetMs: 8000,
};

// ---------------------------------------------------------------------------
// Consent record

/** US/Canada numbers as +1XXXXXXXXXX; international only when entered with +. Null if unusable. */
/**
 * Reads a test allowlist setting (e.g. ROEZAN_SMS_ONLY_TO): undefined when unset or blank;
 * otherwise the readable numbers, possibly none. An empty list holds everyone (fail-safe:
 * a filled-in setting never silently turns into "text everyone").
 */
export function parseOnlyTo(raw: string | undefined): string[] | undefined {
  if (!raw || !raw.trim()) return undefined;
  return raw
    .split(",")
    .map((s) => toE164(s))
    .filter((s): s is string => !!s);
}

/** No allowlist: everyone. An allowlist (even an empty, unreadable one): only its numbers. */
export function allowedByOnlyTo(onlyTo: string[] | undefined, phoneE164: string | null): boolean {
  return onlyTo === undefined || onlyTo.includes(phoneE164 || "");
}

export function toE164(raw: string | null | undefined): string | null {
  const t = (raw || "").trim();
  if (!t) return null;
  const digits = t.replace(/\D/g, "");
  if (t.startsWith("+")) {
    if (digits.startsWith("1")) return nanp(digits.slice(1));
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  }
  if (digits.length === 10) return nanp(digits);
  if (digits.length === 11 && digits.startsWith("1")) return nanp(digits.slice(1));
  return null;
}
function nanp(ten: string): string | null {
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? `+1${ten}` : null;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type RegistrationInput = {
  inquiryId: string;
  show: { eventId: string; showAt: string };
  firstName: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  /** The checkbox value exactly as submitted. Only literal true counts. */
  smsConsent: unknown;
  /** The wording version the form showed. */
  consentVersion: unknown;
  sourceUrl?: string | null;
  ip?: string | null;
  userAgent?: string | null;
};

export function externalIdFor(inquiryId: string): string {
  return `pypl-reg-${inquiryId}`;
}

/** Builds the consent record for a registration. Pure. */
export function buildRecord(input: RegistrationInput, now: Date): NewSmsRecord {
  const checked = input.smsConsent === true;
  const versionOk = input.consentVersion === PYPL_SMS_CONSENT_VERSION;
  const consent = checked && versionOk;
  const phoneE164 = toE164(input.phone);
  const text = (v: string | null | undefined, max: number) => {
    const s = (v || "").trim();
    return s ? s.slice(0, max) : null;
  };
  const email = text(input.email, 254);

  let status: SmsStatus = "pending";
  let skipReason: string | null = null;
  if (!checked) [status, skipReason] = ["skipped", "not_consented"];
  else if (!versionOk) [status, skipReason] = ["skipped", "consent_version_mismatch"];
  else if (!(input.phone || "").trim()) [status, skipReason] = ["skipped", "no_phone"];
  else if (!phoneE164) [status, skipReason] = ["skipped", "invalid_phone"];

  return {
    inquiryId: input.inquiryId,
    eventId: input.show.eventId,
    showAt: input.show.showAt,
    smsConsent: consent,
    consentText: consent ? PYPL_SMS_CONSENT_RECORD_TEXT : null,
    consentVersion: typeof input.consentVersion === "string" ? input.consentVersion.slice(0, 50) : null,
    consentedAt: consent ? now.toISOString() : null,
    registrationSource: REGISTRATION_SOURCE,
    sourceUrl: text(input.sourceUrl, 2000),
    consentIp: text(input.ip, 100),
    consentUserAgent: text(input.userAgent, 500),
    phoneE164,
    firstName: text(input.firstName, 100),
    lastName: text(input.lastName, 100),
    email: email && EMAIL_SHAPE.test(email) ? email : null,
    externalId: externalIdFor(input.inquiryId),
    status,
    skipReason,
    nextAttemptAt: status === "pending" ? now.toISOString() : null,
  };
}

/** The subscribe request for a row. Built only from the row, so retries send identical bodies. */
export function subscribeBody(rec: SmsRecord, listId: number): ListSubscribeBody {
  const body: ListSubscribeBody = { phone: rec.phoneE164!, list: String(listId) };
  if (rec.firstName) body.firstName = rec.firstName;
  if (rec.lastName) body.lastName = rec.lastName;
  if (rec.email) body.email = rec.email;
  return body;
}

// ---------------------------------------------------------------------------
// Sending

export type Outcome = "registered" | "already_registered" | "skipped" | "retry" | "failed" | "expired" | "held" | "not_claimed";

export type CycleSummary = {
  ok: boolean;
  dryRun: boolean;
  now: string;
  enabled: boolean;
  skippedReason?: string;
  show: { eventId: string; showAt: string; roezanListId: number | null } | null;
  considered: number;
  outcomes: Record<Outcome, number>;
  stoppedEarly?: string;
  /** Dry run only: what would be checked and sent (phones masked). */
  plan?: { id: string; phone: string; attempts: number }[];
};

type Log = (level: "info" | "warn" | "error", msg: string) => void;

type Ctx = {
  store: SmsStore;
  client: RoezanClient | null;
  cfg: SmsConfig;
  now: Date;
  log: Log;
  show: SmsShow;
  listId: number;
  /** Set when Roezan refuses the account or key: stop sending for the rest of this pass. */
  halt?: string;
};

export function maskPhone(p: string | null): string {
  if (!p) return "";
  return `${p.slice(0, 2)}***${p.slice(-4)}`;
}

function iso(d: Date) {
  return d.toISOString();
}

function backoffMs(attempts: number, cfg: SmsConfig, retryAfterSec: number | null): number {
  const exp = Math.min(cfg.maxBackoffMs, cfg.baseBackoffMs * 2 ** Math.max(0, attempts - 1));
  return Math.max(exp, (retryAfterSec ?? 0) * 1000);
}

function describe(e: RoezanErr, step: string): string {
  return `${step}: ${e.status ?? "no response"}${e.code ? ` ${e.code}` : ""}: ${e.message}`.slice(0, 300);
}

/** Why sending is not possible right now, or null when it is. */
async function readiness(
  store: SmsStore,
  client: RoezanClient | null,
  cfg: SmsConfig,
): Promise<{ ready: false; reason: string; show: SmsShow | null } | { ready: true; show: SmsShow; listId: number }> {
  if (!cfg.enabled || !client) return { ready: false, reason: "Roezan sync is off (ROEZAN_API_KEY and ROEZAN_SYNC_ENABLED=true are both needed)", show: null };
  const show = await store.getShow();
  if (!show || !show.published) return { ready: false, reason: "no published show", show };
  const listId = show.roezanListId;
  if (!listId) return { ready: false, reason: "no Roezan list ID is set for this show", show };
  if (!sameInstant(show.roezanListShowAt, show.showAt)) {
    return { ready: false, reason: `Roezan list ${listId} was entered for a different show time; enter this show's list in the admin`, show };
  }

  const other = (await store.listUses(listId)).find((u) => isOtherShow(u, show.eventId, show.showAt, cfg.sameShowToleranceMs));
  if (other) return { ready: false, reason: `Roezan list ${listId} already holds registrants of the show on ${other.showAt}; enter a new list for this show`, show };

  const res = await client.getLists();
  if (!res.ok) return { ready: false, reason: `Roezan lists could not be read (${describe(res, "GET lists")})`, show };
  const list = (res.data.lists || []).find((l) => Number(l.id) === listId);
  if (!list) return { ready: false, reason: `Roezan list ${listId} was not found in the account`, show };
  if (!listNameMatchesShow(String(list.name || ""), show.showAt, show.timeZone)) {
    return { ready: false, reason: `Roezan list ${listId} ("${String(list.name || "").slice(0, 100)}") is not named for this show's date`, show };
  }
  return { ready: true, show, listId };
}

/** Rows of another show, or past the cutoff, are never sent. */
function expiredReason(rec: SmsRecord, show: SmsShow, now: Date, cfg: SmsConfig): string | null {
  if (isOtherShow({ eventId: rec.eventId, showAt: rec.showAt }, show.eventId, show.showAt, cfg.sameShowToleranceMs)) {
    return "registration belongs to another show";
  }
  if (now.getTime() >= Date.parse(show.showAt) + cfg.lateCutoffMs) return "show already took place";
  return null;
}

async function processRow(rec: SmsRecord, ctx: Ctx): Promise<Outcome> {
  const { store, cfg, now, listId } = ctx;
  if (rec.status !== "pending" && rec.status !== "in_progress") return "not_claimed";

  const exp = expiredReason(rec, ctx.show, now, cfg);
  if (exp) {
    await store.update(rec.id, { status: "expired", lastError: exp, nextAttemptAt: null, claimedAt: null });
    return "expired";
  }
  if (!allowedByOnlyTo(cfg.onlyTo, rec.phoneE164)) {
    const msg = cfg.onlyTo?.length
      ? "waiting: number is not in ROEZAN_SMS_ONLY_TO"
      : "waiting: ROEZAN_SMS_ONLY_TO is set but has no readable number, so everyone waits";
    if (rec.lastError !== msg) {
      await store.update(rec.id, { lastError: msg, nextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
    }
    return "held";
  }
  if (ctx.halt) return "held";

  const staleBefore = new Date(now.getTime() - cfg.staleAfterMs);
  const claimed = await store.claim(rec.id, now, staleBefore);
  if (!claimed) return "not_claimed";

  const release = async (reason: string): Promise<Outcome> => {
    // Waiting for a reason that isn't this row's fault: don't use up its attempts.
    await store.update(claimed.id, { status: "pending", lastError: reason, claimedAt: null, nextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
    return "held";
  };

  // Same number already handled for this show by another registration (e.g. someone who registered twice).
  const siblings = await store.samePhoneRows(claimed.phoneE164!, claimed.eventId, claimed.id);
  const onList = siblings.find((s) => (s.status === "registered" || s.status === "already_registered") && s.roezanListId === listId);
  if (onList) {
    await store.update(claimed.id, {
      status: "already_registered",
      skipReason: "same_phone_already_subscribed",
      roezanListId: listId,
      roezanContactId: onList.roezanContactId,
      lastError: null,
      syncedAt: iso(now),
      nextAttemptAt: null,
      claimedAt: null,
    });
    return "already_registered";
  }
  const inFlight = siblings.find(
    (s) =>
      s.status === "in_progress" &&
      !!s.claimedAt &&
      Date.parse(s.claimedAt) >= staleBefore.getTime() &&
      !isOtherShow({ eventId: s.eventId, showAt: s.showAt }, ctx.show.eventId, ctx.show.showAt, cfg.sameShowToleranceMs),
  );
  if (inFlight) return release("waiting: another registration with this number is being sent");

  const attempts = claimed.attempts + 1;
  const client = ctx.client!;

  const done = async (status: SmsStatus, extra: Partial<SmsRecord>, outcome: Outcome): Promise<Outcome> => {
    await store.update(claimed.id, { status, attempts, roezanListId: listId, lastError: null, nextAttemptAt: null, claimedAt: null, syncedAt: iso(now), ...extra });
    return outcome;
  };
  const onError = async (res: RoezanErr, step: string): Promise<Outcome> => {
    const base = { attempts, lastHttpStatus: res.status, lastError: describe(res, step), claimedAt: null };
    const s = res.status;
    if (s === 401 || s === 403) {
      // Key or scope problem, not this row's: stop the pass, keep its attempts.
      ctx.halt = describe(res, step);
      await store.update(claimed.id, { ...base, attempts: claimed.attempts, status: "pending", nextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
      return "held";
    }
    if (s === null || s === 429 || s >= 500 || s === 404 || s === 409) {
      if (attempts >= cfg.maxAttempts) {
        await store.update(claimed.id, { ...base, status: "failed", nextAttemptAt: null });
        return "failed";
      }
      await store.update(claimed.id, { ...base, status: "pending", nextAttemptAt: iso(new Date(now.getTime() + backoffMs(attempts, cfg, res.retryAfterSec))) });
      return "retry";
    }
    // Other request errors: repeating the same request can't succeed.
    await store.update(claimed.id, { ...base, status: "failed", nextAttemptAt: null });
    return "failed";
  };

  // 1. Is this number already a Roezan contact, and may it be texted?
  const found = await client.getContactByPhone(claimed.phoneE164!);
  let contactId: number | null = null;
  if (found.ok) {
    const c = found.data.contact;
    if (!c || typeof c.id !== "number") return onError({ ok: false, status: 502, code: null, message: "contact lookup returned no contact", retryAfterSec: null }, "GET contact");
    contactId = c.id;
    const skip = (reason: string) => done("skipped", { skipReason: reason, roezanContactId: contactId, lastHttpStatus: found.status, roezanListId: null, syncedAt: null }, "skipped");
    if (c.deleted === 1) return skip("roezan_contact_deleted");
    if (c.invalid === 1) return skip("roezan_invalid_number");
    if (c.opted_in !== 1 || c.opted_out_at) return skip("roezan_opted_out");

    // 2. Already on this show's list? Then don't subscribe again.
    const lists = await client.getContactLists(contactId);
    if (!lists.ok) return onError(lists, "GET contact lists");
    if ((lists.data.lists || []).some((l) => Number(l.id) === listId)) {
      return done("already_registered", { roezanContactId: contactId, contactCreated: false, lastHttpStatus: lists.status }, "already_registered");
    }
  } else if (found.status !== 404) {
    return onError(found, "GET contact");
  }

  // 3. Subscribe. Roezan creates the contact when the number is new.
  const sub = await client.subscribeToList(subscribeBody(claimed, listId));
  if (sub.ok) {
    return done("registered", { roezanContactId: contactId, contactCreated: contactId === null, lastHttpStatus: sub.status }, "registered");
  }
  if (sub.status === 400) {
    return done("skipped", { skipReason: "roezan_invalid_phone", lastHttpStatus: 400, lastError: describe(sub, "subscribe"), roezanListId: null, syncedAt: null }, "skipped");
  }
  return onError(sub, "subscribe");
}

function emptyOutcomes(): Record<Outcome, number> {
  return { registered: 0, already_registered: 0, skipped: 0, retry: 0, failed: 0, expired: 0, held: 0, not_claimed: 0 };
}

/**
 * Records a new registration's consent and, when it qualifies, sends it to
 * Roezan straight away. Never throws: the registration itself is already
 * saved, and anything not sent here is picked up by the scheduler.
 */
export async function recordAndSync(
  store: SmsStore,
  client: RoezanClient | null,
  cfg: SmsConfig,
  input: RegistrationInput,
  now: Date,
  log: Log = () => {},
): Promise<{ record: SmsRecord | null; outcome: Outcome | "not_ready" | "error"; reason?: string }> {
  let record: SmsRecord;
  try {
    record = await store.insert(buildRecord(input, now));
  } catch (err) {
    log("error", `consent record for inquiry ${input.inquiryId} not saved: ${err instanceof Error ? err.message : "unknown"}`);
    return { record: null, outcome: "error" };
  }
  if (record.status !== "pending") return { record, outcome: "skipped", reason: record.skipReason ?? undefined };

  try {
    const r = await readiness(store, client, cfg);
    if (!r.ready) return { record, outcome: "not_ready", reason: r.reason };
    const outcome = await processRow(record, { store, client, cfg, now, log, show: r.show, listId: r.listId });
    if (outcome === "retry" || outcome === "held" || outcome === "failed") log("warn", `registration ${record.id}: ${outcome}`);
    return { record, outcome };
  } catch (err) {
    log("error", `registration ${record.id} not sent yet: ${err instanceof Error ? err.message : "unknown"}`);
    return { record, outcome: "error" };
  }
}

/** One scheduler pass: sends due registrations, retries failures, expires old rows. */
export async function runSyncCycle(
  store: SmsStore,
  client: RoezanClient | null,
  cfg: SmsConfig,
  opts: { now: Date; dryRun?: boolean },
  log: Log = () => {},
): Promise<CycleSummary> {
  const started = Date.now();
  const summary: CycleSummary = {
    ok: true,
    dryRun: !!opts.dryRun,
    now: iso(opts.now),
    enabled: cfg.enabled && !!client,
    show: null,
    considered: 0,
    outcomes: emptyOutcomes(),
  };

  const r = await readiness(store, client, cfg);
  if (r.show) summary.show = { eventId: r.show.eventId, showAt: r.show.showAt, roezanListId: r.show.roezanListId };
  if (!r.ready) {
    summary.skippedReason = r.reason;
    if (cfg.enabled && client) log("warn", `not sending: ${r.reason}`);
    return summary;
  }

  const staleBefore = new Date(opts.now.getTime() - cfg.staleAfterMs);
  const due = await store.listDue(opts.now, staleBefore, cfg.batchLimit);
  summary.considered = due.length;

  if (opts.dryRun) {
    summary.plan = due
      .filter((rec) => !expiredReason(rec, r.show, opts.now, cfg) && allowedByOnlyTo(cfg.onlyTo, rec.phoneE164))
      .map((rec) => ({ id: rec.id, phone: maskPhone(rec.phoneE164), attempts: rec.attempts }));
    return summary;
  }

  const ctx: Ctx = { store, client, cfg, now: opts.now, log, show: r.show, listId: r.listId };
  for (const rec of due) {
    if (Date.now() - started > cfg.timeBudgetMs) {
      summary.stoppedEarly = "time budget reached; the rest go next pass";
      break;
    }
    try {
      summary.outcomes[await processRow(rec, ctx)]++;
    } catch (err) {
      summary.ok = false;
      log("error", `registration ${rec.id}: ${err instanceof Error ? err.message : "unknown"}`);
    }
  }
  if (ctx.halt) {
    summary.stoppedEarly = `Roezan refused: ${ctx.halt}`;
    log("warn", summary.stoppedEarly);
  }
  return summary;
}
