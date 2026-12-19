/**
 * Pick Your Puppy Live -> Roezan custom event registration.
 *
 * Each Pick Your Puppy Live registration gets one pypl_sms_registrations row:
 * the SMS consent record (status, exact wording, version, time, source) and
 * the state of sending that person to Roezan. Only a registration with a
 * valid SMS consent and a usable mobile number is ever sent to Roezan;
 * every other row is recorded as "skipped" and never leaves this site.
 *
 * Sending registers the person on the Roezan custom event for the current
 * show (POST /api/integrations/events/{id}/registrants, by phone). Roezan
 * then sends the confirmation and reminder texts configured on that event.
 *
 * Duplicate safety:
 *  - external_id "pypl-reg-<inquiry id>" is unique per registration; Roezan
 *    answers a repeat with 200 already_registered and sends nothing again.
 *  - the Idempotency-Key is fixed per row and Roezan event, and the request
 *    body is built only from the row, so every retry is the identical request.
 *  - a row is claimed (status in_progress) before its request, so the
 *    immediate attempt and the scheduler never send the same row at once.
 *
 * Opt-outs: by phone, Roezan registers an existing contact "as it is: its
 * name, email and opt-in never change, and a contact who opted out is never
 * opted back in" (registerContact docs). This code never calls Roezan's
 * opt-in endpoint. sms_opted_in only applies to a contact Roezan creates.
 *
 * Safety checks before any registration: sync switched on, a Roezan event ID
 * set on the show, and that Roezan event's start time matching the show's
 * (so a stale ID from a previous show is never used).
 */
import { PYPL_SMS_CONSENT_RECORD_TEXT, PYPL_SMS_CONSENT_VERSION } from "./consent";
import type { RegisterByPhoneBody, RoezanClient, RoezanErr } from "./roezan";

export const REGISTRATION_SOURCE = "pypl_registration_form";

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
  roezanEventId: number | null;
  roezanContactId: number | null;
  roezanRegistrantId: number | null;
  contactCreated: boolean | null;
  registrationTextsQueued: boolean | null;
  attempts: number;
  nextAttemptAt: string | null;
  claimedAt: string | null;
  lastError: string | null;
  lastHttpStatus: number | null;
  syncedAt: string | null;
};

export type NewSmsRecord = Omit<
  SmsRecord,
  | "id"
  | "roezanEventId"
  | "roezanContactId"
  | "roezanRegistrantId"
  | "contactCreated"
  | "registrationTextsQueued"
  | "attempts"
  | "claimedAt"
  | "lastError"
  | "lastHttpStatus"
  | "syncedAt"
>;

export type SmsShow = { eventId: string; showAt: string; published: boolean; roezanEventId: number | null };

export interface SmsStore {
  getShow(): Promise<SmsShow | null>;
  insert(rec: NewSmsRecord): Promise<SmsRecord>;
  /** Atomically take a row that is pending, or in_progress but abandoned (claimed before staleBefore). */
  claim(id: string, now: Date, staleBefore: Date): Promise<SmsRecord | null>;
  /** Rows to try now: pending and due, or abandoned in_progress. Oldest first. */
  listDue(now: Date, staleBefore: Date, limit: number): Promise<SmsRecord[]>;
  update(id: string, patch: Partial<SmsRecord>): Promise<void>;
}

export type SmsConfig = {
  /** ROEZAN_API_KEY present and ROEZAN_SYNC_ENABLED=true. */
  enabled: boolean;
  /** Controlled testing: only these E.164 numbers are sent; others wait. */
  onlyTo?: string[];
  maxAttempts: number;
  /** Wait before re-checking a row held for a reason outside Roezan's answer (allowlist, config). */
  holdMs: number;
  staleAfterMs: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  /** How far the Roezan event's start may differ from the show time. */
  startToleranceMs: number;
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
  startToleranceMs: 1 * MIN,
  lateCutoffMs: 60 * MIN,
  sameShowToleranceMs: 6 * 24 * 60 * MIN,
  batchLimit: 50,
  timeBudgetMs: 8000,
};

// ---------------------------------------------------------------------------
// Consent record

/** US/Canada numbers as +1XXXXXXXXXX; international only when entered with +. Null if unusable. */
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

/** The registrants request for a row. Built only from the row, so retries send identical bodies. */
export function registrationBody(rec: SmsRecord): RegisterByPhoneBody {
  const body: RegisterByPhoneBody = {
    phone: rec.phoneE164!,
    sms_opted_in: true,
    sms_consent_text: rec.consentText!,
    external_id: rec.externalId,
  };
  if (rec.firstName) body.first_name = rec.firstName;
  if (rec.lastName) body.last_name = rec.lastName;
  if (rec.email) body.email = rec.email;
  return body;
}

export function idempotencyKeyFor(rec: SmsRecord, roezanEventId: number): string {
  return `pypl-sms-${rec.id}-ev${roezanEventId}`;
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
  show: { eventId: string; showAt: string; roezanEventId: number | null } | null;
  considered: number;
  outcomes: Record<Outcome, number>;
  stoppedEarly?: string;
  /** Dry run only: what would be sent (phones masked). */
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
  roezanEventId: number;
  /** Set when Roezan refuses the account/key/event: stop sending for the rest of this pass. */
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

function describe(e: RoezanErr): string {
  return `${e.status ?? "no response"}${e.code ? ` ${e.code}` : ""}: ${e.message}`.slice(0, 300);
}

/** Why sending is not possible right now (sync off / no event / event check), or null when it is. */
async function readiness(
  store: SmsStore,
  client: RoezanClient | null,
  cfg: SmsConfig,
): Promise<{ ready: false; reason: string; show: SmsShow | null } | { ready: true; show: SmsShow; roezanEventId: number }> {
  if (!cfg.enabled || !client) return { ready: false, reason: "Roezan sync is off (ROEZAN_API_KEY and ROEZAN_SYNC_ENABLED=true are both needed)", show: null };
  const show = await store.getShow();
  if (!show || !show.published) return { ready: false, reason: "no published show", show };
  if (!show.roezanEventId) return { ready: false, reason: "no Roezan event ID is set for this show", show };

  const res = await client.getEvent(show.roezanEventId);
  if (!res.ok) return { ready: false, reason: `Roezan event ${show.roezanEventId} could not be read (${describe(res)})`, show };
  const ev = res.data.event;
  if (!ev || !ev.start_time) return { ready: false, reason: `Roezan event ${show.roezanEventId} has no start time`, show };
  const diff = Math.abs(Date.parse(ev.start_time) - Date.parse(show.showAt));
  if (!Number.isFinite(diff) || diff > cfg.startToleranceMs) {
    return {
      ready: false,
      reason: `Roezan event ${show.roezanEventId} starts ${ev.start_time}, but the show is ${show.showAt}; update the Roezan event ID or its start time`,
      show,
    };
  }
  if (ev.capabilities?.register?.allowed === false) {
    return { ready: false, reason: `Roezan event ${show.roezanEventId} does not accept registrations (${ev.capabilities.register.reason || "not allowed"})`, show };
  }
  return { ready: true, show, roezanEventId: show.roezanEventId };
}

/** Rows of another show, or past the cutoff, are never sent. */
function expiredReason(rec: SmsRecord, show: SmsShow, now: Date, cfg: SmsConfig): string | null {
  if (rec.eventId !== show.eventId || Math.abs(Date.parse(rec.showAt) - Date.parse(show.showAt)) > cfg.sameShowToleranceMs) {
    return "registration belongs to another show";
  }
  if (now.getTime() >= Date.parse(show.showAt) + cfg.lateCutoffMs) return "show already took place";
  return null;
}

async function processRow(rec: SmsRecord, ctx: Ctx): Promise<Outcome> {
  const { store, cfg, now } = ctx;
  if (rec.status !== "pending" && rec.status !== "in_progress") return "not_claimed";

  const exp = expiredReason(rec, ctx.show, now, cfg);
  if (exp) {
    await store.update(rec.id, { status: "expired", lastError: exp, nextAttemptAt: null, claimedAt: null });
    return "expired";
  }
  if (cfg.onlyTo?.length && !cfg.onlyTo.includes(rec.phoneE164 || "")) {
    if (rec.lastError !== "waiting: number is not in ROEZAN_SMS_ONLY_TO") {
      await store.update(rec.id, { lastError: "waiting: number is not in ROEZAN_SMS_ONLY_TO", nextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
    }
    return "held";
  }
  if (ctx.halt) return "held";

  const claimed = await store.claim(rec.id, now, new Date(now.getTime() - cfg.staleAfterMs));
  if (!claimed) return "not_claimed";

  const res = await ctx.client!.registerByPhone(ctx.roezanEventId, registrationBody(claimed), idempotencyKeyFor(claimed, ctx.roezanEventId));
  const attempts = claimed.attempts + 1;

  if (res.ok) {
    const already = res.status === 200 || res.data.already_registered === true;
    await store.update(claimed.id, {
      status: already ? "already_registered" : "registered",
      attempts,
      roezanEventId: ctx.roezanEventId,
      roezanContactId: res.data.registrant?.contact_id ?? null,
      roezanRegistrantId: res.data.registrant?.id ?? null,
      contactCreated: res.data.contact_created ?? null,
      registrationTextsQueued: res.data.registration_texts_queued ?? null,
      lastHttpStatus: res.status,
      lastError: null,
      syncedAt: iso(now),
      nextAttemptAt: null,
      claimedAt: null,
    });
    return already ? "already_registered" : "registered";
  }

  const base = { attempts, roezanEventId: ctx.roezanEventId, lastHttpStatus: res.status, lastError: describe(res), claimedAt: null };
  const terminal = async (status: SmsStatus, skipReason: string | null, outcome: Outcome): Promise<Outcome> => {
    await store.update(claimed.id, { ...base, status, skipReason: skipReason ?? claimed.skipReason, nextAttemptAt: null });
    return outcome;
  };
  const hold = async (reason: string): Promise<Outcome> => {
    // Not this row's fault (key, scope, event): don't use up its attempts.
    ctx.halt = reason;
    await store.update(claimed.id, { ...base, attempts: claimed.attempts, status: "pending", nextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
    return "held";
  };
  const retry = async (): Promise<Outcome> => {
    if (attempts >= cfg.maxAttempts) return terminal("failed", null, "failed");
    await store.update(claimed.id, { ...base, status: "pending", nextAttemptAt: iso(new Date(now.getTime() + backoffMs(attempts, cfg, res.retryAfterSec))) });
    return "retry";
  };

  const s = res.status;
  if (s === null || s === 429 || s >= 500) return retry();
  if (s === 401 || s === 403 || s === 404) return hold(describe(res));
  if (s === 409) {
    if (res.code === "external_id_conflict") return terminal("skipped", "external_id_conflict", "skipped");
    if (res.code === "event_over") return terminal("expired", null, "expired");
    if (res.code === "event_deleted" || res.code === "provider_registration" || res.code === "provider_booking") return hold(describe(res));
    return retry(); // busy, registration_conflict, idempotent request still in flight
  }
  if (s === 422 && res.code === "contact_deleted") return terminal("skipped", "roezan_contact_deleted", "skipped");
  return terminal("failed", null, "failed"); // 415, 422 and other request errors: retrying the same request can't succeed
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
    if (!r.ready) {
      return { record, outcome: "not_ready", reason: r.reason };
    }
    const outcome = await processRow(record, { store, client, cfg, now, log, show: r.show, roezanEventId: r.roezanEventId });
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
  if (r.show) summary.show = { eventId: r.show.eventId, showAt: r.show.showAt, roezanEventId: r.show.roezanEventId };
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
      .filter((rec) => !expiredReason(rec, r.show, opts.now, cfg) && (!cfg.onlyTo?.length || cfg.onlyTo.includes(rec.phoneE164 || "")))
      .map((rec) => ({ id: rec.id, phone: maskPhone(rec.phoneE164), attempts: rec.attempts }));
    return summary;
  }

  const ctx: Ctx = { store, client, cfg, now: opts.now, log, show: r.show, roezanEventId: r.roezanEventId };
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
