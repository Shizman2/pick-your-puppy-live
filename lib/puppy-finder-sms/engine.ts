/**
 * Puppy Finder -> Roezan: consent records, the "Puppy Finder" list, and one
 * confirmation text per new eligible request.
 *
 * Each Puppy Finder request gets one puppy_finder_sms row holding its two SMS
 * consent records (Puppy Finder Updates and Offers & Puppy Updates, each with
 * its own wording, version and time, plus the source, page, IP and browser)
 * and the state of the Roezan work. Only a request with Puppy Finder Updates
 * consent and a usable mobile number is ever sent to Roezan; every other row
 * is "skipped" and never leaves this site. Offers & Puppy Updates (marketing)
 * consent has its own state on the same row (marketing_* columns, 048), worked
 * by lib/marketing-sms into the shared "Puppy Plugs Marketing" list; this
 * engine only sets it up when the row is created.
 *
 * For an eligible row this site, in order:
 *  1. GET /contacts?phone: a contact who opted out, was deleted or has an
 *     invalid number is skipped. Nobody is ever opted back in: this code never
 *     calls Roezan's opt-in endpoint.
 *  2. GET /contacts/{id}/lists: a returning customer already on the
 *     "Puppy Finder" list is not subscribed again.
 *  3. POST /lists/subscribe: adds new subscribers to the list.
 *  4. POST /message/send: the confirmation text, with Idempotency-Key
 *     "pf-confirm-<row id>", so a retry never sends a second text. Returning
 *     subscribers get it too: one confirmation per new request.
 *
 * Duplicates on this side: a row is claimed before any request; a request
 * from a number that got a Puppy Finder confirmation in the last 24 hours is
 * recorded but not texted again; while another request from the same number
 * is mid-flight, the other waits. Rows not finished within 23 hours expire
 * (inside Roezan's 24-hour idempotency window).
 *
 * The "Puppy Finder" list must have no autoresponse or automation in Roezan:
 * this site sends the confirmation, so a Roezan one would be a second text.
 *
 * Programs: the same engine and table serve each form with its own SMS
 * program (SmsProgram): Puppy Finder ("Puppy Finder" list) and puppy listing
 * inquiries ("Puppy Inquiries" list, lib/puppy-inquiry-sms). A row's program
 * is its consent_source; duplicate checks only look at rows of the same
 * program. Each program has its own on/off switch and test allowlist.
 */
import {
  PUPPY_FINDER_LIST_NAME,
  PUPPY_FINDER_OFFERS_RECORD_TEXT,
  PUPPY_FINDER_SMS_CONSENT_VERSION,
  PUPPY_FINDER_UPDATES_RECORD_TEXT,
  confirmationMessage,
} from "./consent";
import { marketingConfirmationMessage } from "../marketing-sms/consent";
import { allowedByOnlyTo, maskPhone, parseOnlyTo, toE164 } from "../pypl-sms/engine";

export { parseOnlyTo };
import type { ListSubscribeBody, RoezanClient, RoezanErr, SendMessageBody } from "../pypl-sms/roezan";

export const CONSENT_SOURCE = "puppy_finder_form";

/** One form's SMS program: its consent wording, Roezan list and confirmation text. */
export type SmsProgram = {
  /** Stored as consent_source; also separates the programs' rows. */
  consentSource: string;
  consentVersion: string;
  updatesRecordText: string;
  offersRecordText: string;
  listName: string;
  /** The Netlify setting holding this program's test allowlist (named in "waiting" notes). */
  onlyToSetting: string;
  confirmation: (input: { firstName: string | null; puppyName?: string | null }) => string;
  /**
   * Narrows the 24-hour duplicate rule: a recent confirmation only blocks this one
   * when both rows have the same key (e.g. the same puppy). A row whose key can't
   * be read counts as the same, so an unclear case never texts twice.
   * Omitted: one confirmation per number per 24 hours.
   */
  duplicateKey?: (rec: Pick<PfRecord, "sourceUrl">) => string | null;
  /** A form with only the marketing box (PYPL registration): its transactional status is always "skipped". */
  marketingOnly?: boolean;
};

export const PUPPY_FINDER_PROGRAM: SmsProgram = {
  consentSource: CONSENT_SOURCE,
  consentVersion: PUPPY_FINDER_SMS_CONSENT_VERSION,
  updatesRecordText: PUPPY_FINDER_UPDATES_RECORD_TEXT,
  offersRecordText: PUPPY_FINDER_OFFERS_RECORD_TEXT,
  listName: PUPPY_FINDER_LIST_NAME,
  onlyToSetting: "PUPPY_FINDER_SMS_ONLY_TO",
  confirmation: ({ firstName }) => confirmationMessage(firstName),
};

/** "sent": on the list and the confirmation was accepted by Roezan. */
export type PfStatus = "skipped" | "pending" | "in_progress" | "sent" | "failed" | "expired";

export type PfRecord = {
  id: string;
  inquiryId: string | null;
  contactId: string | null;
  updatesConsent: boolean;
  updatesConsentText: string | null;
  updatesConsentVersion: string | null;
  updatesConsentedAt: string | null;
  offersConsent: boolean;
  offersConsentText: string | null;
  offersConsentVersion: string | null;
  offersConsentedAt: string | null;
  consentSource: string;
  sourceUrl: string | null;
  consentIp: string | null;
  consentUserAgent: string | null;
  phoneE164: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  status: PfStatus;
  skipReason: string | null;
  roezanListId: number | null;
  roezanContactId: number | null;
  /** "subscribed" by this site, or "already_subscribed" (returning customer). */
  listStatus: "subscribed" | "already_subscribed" | null;
  confirmationText: string | null;
  confirmationSentAt: string | null;
  attempts: number;
  nextAttemptAt: string | null;
  claimedAt: string | null;
  lastError: string | null;
  lastHttpStatus: number | null;
  /**
   * Offers & Puppy Updates -> "Puppy Plugs Marketing" (048), apart from the
   * transactional state above. null status: no marketing consent, or a row
   * from before 048 (never backfilled).
   */
  marketingStatus: PfStatus | null;
  marketingSkipReason: string | null;
  marketingListId: number | null;
  marketingListStatus: "subscribed" | "already_subscribed" | null;
  marketingConfirmationText: string | null;
  marketingConfirmationSentAt: string | null;
  marketingAttempts: number;
  marketingNextAttemptAt: string | null;
  marketingClaimedAt: string | null;
  marketingLastError: string | null;
  marketingLastHttpStatus: number | null;
  createdAt: string;
};

export type NewPfRecord = Omit<
  PfRecord,
  | "id"
  | "roezanListId"
  | "roezanContactId"
  | "listStatus"
  | "confirmationSentAt"
  | "attempts"
  | "claimedAt"
  | "lastError"
  | "lastHttpStatus"
  | "marketingListId"
  | "marketingListStatus"
  | "marketingConfirmationSentAt"
  | "marketingAttempts"
  | "marketingClaimedAt"
  | "marketingLastError"
  | "marketingLastHttpStatus"
  | "createdAt"
>;

export interface PfStore {
  insert(rec: NewPfRecord): Promise<PfRecord>;
  /** Atomically take a row that is pending, or in_progress but abandoned (claimed before staleBefore). */
  claim(id: string, now: Date, staleBefore: Date): Promise<PfRecord | null>;
  /** This program's rows (consent_source) that are pending and due, or abandoned in_progress. Oldest first. */
  listDue(now: Date, staleBefore: Date, limit: number, consentSource: string): Promise<PfRecord[]>;
  update(id: string, patch: Partial<PfRecord>): Promise<void>;
  /** Other rows of the same program (consent_source) with this number created after `since`, any status. */
  samePhoneRows(phoneE164: string, since: Date, excludeId: string, consentSource: string): Promise<PfRecord[]>;
}

export type PfConfig = {
  /** ROEZAN_API_KEY present and PUPPY_FINDER_SMS_ENABLED=true. */
  enabled: boolean;
  /**
   * Controlled testing: only these E.164 numbers are sent; others wait.
   * undefined = no restriction. An empty list holds everyone (fail-safe:
   * the setting is filled in but no number in it could be read).
   */
  onlyTo?: string[];
  program: SmsProgram;
  maxAttempts: number;
  holdMs: number;
  staleAfterMs: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  /** Rows older than this are never sent (a confirmation days later makes no sense; Roezan keeps idempotency keys 24h). */
  expireAfterMs: number;
  /** No second confirmation to the same number within this window. */
  duplicateWindowMs: number;
  batchLimit: number;
  timeBudgetMs: number;
};

const MIN = 60 * 1000;
export const DEFAULT_PF_CONFIG: PfConfig = {
  enabled: false,
  program: PUPPY_FINDER_PROGRAM,
  maxAttempts: 8,
  holdMs: 5 * MIN,
  staleAfterMs: 10 * MIN,
  baseBackoffMs: 2 * MIN,
  maxBackoffMs: 60 * MIN,
  expireAfterMs: 23 * 60 * MIN,
  duplicateWindowMs: 24 * 60 * MIN,
  batchLimit: 50,
  timeBudgetMs: 8000,
};

// ---------------------------------------------------------------------------
// Consent record

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type PfInput = {
  inquiryId: string;
  contactId?: string | null;
  firstName: string;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  /** The puppy asked about (puppy listing inquiries), for the confirmation text. */
  puppyName?: string | null;
  /** Checkbox values exactly as submitted. Only literal true counts. */
  updatesConsent: unknown;
  offersConsent: unknown;
  /** The wording version the form showed. */
  consentVersion: unknown;
  sourceUrl?: string | null;
  ip?: string | null;
  userAgent?: string | null;
};

export function idempotencyKeyFor(rec: Pick<PfRecord, "id">): string {
  return `pf-confirm-${rec.id}`;
}

/** Builds the consent record for a Puppy Finder request. Pure. */
export function buildRecord(input: PfInput, now: Date, program: SmsProgram = PUPPY_FINDER_PROGRAM): NewPfRecord {
  const versionOk = input.consentVersion === program.consentVersion;
  const updates = input.updatesConsent === true && versionOk && !program.marketingOnly;
  const offers = input.offersConsent === true && versionOk;
  const phoneE164 = toE164(input.phone);
  const text = (v: string | null | undefined, max: number) => {
    const s = (v || "").trim();
    return s ? s.slice(0, max) : null;
  };
  const email = text(input.email, 254);
  const version = typeof input.consentVersion === "string" ? input.consentVersion.slice(0, 50) : null;
  const at = now.toISOString();

  let status: PfStatus = "pending";
  let skipReason: string | null = null;
  if (program.marketingOnly) [status, skipReason] = ["skipped", "marketing_only_form"];
  else if (input.updatesConsent !== true) [status, skipReason] = ["skipped", "not_consented"];
  else if (!versionOk) [status, skipReason] = ["skipped", "consent_version_mismatch"];
  else if (!(input.phone || "").trim()) [status, skipReason] = ["skipped", "no_phone"];
  else if (!phoneE164) [status, skipReason] = ["skipped", "invalid_phone"];

  const firstName = text(input.firstName, 100);

  // Marketing: only with Offers & Puppy Updates consent; worked by lib/marketing-sms.
  let marketingStatus: PfStatus | null = null;
  let marketingSkipReason: string | null = null;
  if (offers) {
    if (!(input.phone || "").trim()) [marketingStatus, marketingSkipReason] = ["skipped", "no_phone"];
    else if (!phoneE164) [marketingStatus, marketingSkipReason] = ["skipped", "invalid_phone"];
    else marketingStatus = "pending";
  }
  return {
    inquiryId: input.inquiryId,
    contactId: input.contactId ?? null,
    updatesConsent: updates,
    updatesConsentText: updates ? program.updatesRecordText : null,
    updatesConsentVersion: updates ? version : null,
    updatesConsentedAt: updates ? at : null,
    offersConsent: offers,
    offersConsentText: offers ? program.offersRecordText : null,
    offersConsentVersion: offers ? version : null,
    offersConsentedAt: offers ? at : null,
    consentSource: program.consentSource,
    sourceUrl: text(input.sourceUrl, 2000),
    consentIp: text(input.ip, 100),
    consentUserAgent: text(input.userAgent, 500),
    phoneE164,
    firstName,
    lastName: text(input.lastName, 100),
    email: email && EMAIL_SHAPE.test(email) ? email : null,
    status,
    skipReason,
    confirmationText: status === "pending" ? program.confirmation({ firstName, puppyName: input.puppyName }) : null,
    nextAttemptAt: status === "pending" ? at : null,
    marketingStatus,
    marketingSkipReason,
    marketingConfirmationText: marketingStatus === "pending" ? marketingConfirmationMessage(firstName) : null,
    marketingNextAttemptAt: marketingStatus === "pending" ? at : null,
  };
}

/** Request bodies, built only from the row, so every retry sends identical requests. */
export function subscribeBody(rec: PfRecord, listId: number): ListSubscribeBody {
  const body: ListSubscribeBody = { phone: rec.phoneE164!, list: String(listId) };
  if (rec.firstName) body.firstName = rec.firstName;
  if (rec.lastName) body.lastName = rec.lastName;
  if (rec.email) body.email = rec.email;
  return body;
}

export function messageBody(rec: PfRecord): SendMessageBody {
  const body: SendMessageBody = { phone: rec.phoneE164!, message: rec.confirmationText || confirmationMessage(rec.firstName) };
  if (rec.firstName) body.firstName = rec.firstName;
  if (rec.lastName) body.lastName = rec.lastName;
  if (rec.email) body.email = rec.email;
  return body;
}

// ---------------------------------------------------------------------------
// Sending

export type Outcome = "sent" | "skipped" | "retry" | "failed" | "expired" | "held" | "not_claimed";

export type PfCycleSummary = {
  ok: boolean;
  dryRun: boolean;
  now: string;
  enabled: boolean;
  skippedReason?: string;
  listId: number | null;
  listCreated?: boolean;
  considered: number;
  outcomes: Record<Outcome, number>;
  stoppedEarly?: string;
  plan?: { id: string; phone: string; attempts: number }[];
};

type Log = (level: "info" | "warn" | "error", msg: string) => void;

type Ctx = { store: PfStore; client: RoezanClient; cfg: PfConfig; now: Date; log: Log; listId: number; halt?: string };

const iso = (d: Date) => d.toISOString();

export function backoffMs(attempts: number, cfg: Pick<PfConfig, "baseBackoffMs" | "maxBackoffMs">, retryAfterSec: number | null): number {
  const exp = Math.min(cfg.maxBackoffMs, cfg.baseBackoffMs * 2 ** Math.max(0, attempts - 1));
  return Math.max(exp, (retryAfterSec ?? 0) * 1000);
}

export function describe(e: RoezanErr, step: string): string {
  return `${step}: ${e.status ?? "no response"}${e.code ? ` ${e.code}` : ""}: ${e.message}`.slice(0, 300);
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Finds a Roezan list by name (case-insensitive), creating it only when
 * allowCreate (schedulers) and not a dry run. Roezan returns the existing list
 * when the name is taken, so a retry never makes a second one.
 */
export async function findOrCreateList(
  client: RoezanClient,
  listName: string,
  allowCreate: boolean,
  dryRun = false,
): Promise<{ ready: false; reason: string } | { ready: true; listId: number; created: boolean }> {
  const res = await client.getLists();
  if (!res.ok) return { ready: false, reason: `Roezan lists could not be read (${describe(res, "GET lists")})` };
  const matches = (res.data.lists || []).filter((l) => sameName(String(l.name || ""), listName));
  if (matches.length > 1) return { ready: false, reason: `more than one Roezan list is named "${listName}"; rename or delete the extra one` };
  if (matches.length === 1) return { ready: true, listId: Number(matches[0].id), created: false };
  if (!allowCreate || dryRun) return { ready: false, reason: `Roezan list "${listName}" doesn't exist yet${dryRun ? " (a real run creates it)" : "; the scheduler creates it on its next run"}` };
  const made = await client.createList(listName);
  if (!made.ok || typeof made.data.id !== "number") {
    return { ready: false, reason: made.ok ? "Roezan list creation returned no id" : `Roezan list "${listName}" could not be created (${describe(made, "POST lists")})` };
  }
  return { ready: true, listId: made.data.id, created: made.data.created === true };
}

/**
 * Finds the "Puppy Finder" list. Only the scheduler may create it (allowCreate),
 * so two simultaneous requests never race to make it; Roezan also returns the
 * existing list when the name is taken.
 */
async function readiness(
  client: RoezanClient | null,
  cfg: PfConfig,
  allowCreate: boolean,
  dryRun = false,
): Promise<{ ready: false; reason: string } | { ready: true; listId: number; created: boolean }> {
  if (!cfg.enabled || !client) return { ready: false, reason: "Puppy Finder texts are off (ROEZAN_API_KEY and PUPPY_FINDER_SMS_ENABLED=true are both needed)" };
  return findOrCreateList(client, cfg.program.listName, allowCreate, dryRun);
}

/** No allowlist: everyone. An allowlist (even an empty, unreadable one): only its numbers. */
function allowedByTestList(rec: PfRecord, cfg: PfConfig): boolean {
  return allowedByOnlyTo(cfg.onlyTo, rec.phoneE164);
}

function expiredReason(rec: PfRecord, now: Date, cfg: PfConfig): string | null {
  return now.getTime() - Date.parse(rec.createdAt) >= cfg.expireAfterMs ? "request too old for a confirmation text" : null;
}

async function processRow(rec: PfRecord, ctx: Ctx): Promise<Outcome> {
  const { store, cfg, now, listId } = ctx;
  if (rec.status !== "pending" && rec.status !== "in_progress") return "not_claimed";
  // Another program's row never goes to this program's list.
  if (rec.consentSource !== cfg.program.consentSource) return "not_claimed";

  const exp = expiredReason(rec, now, cfg);
  if (exp) {
    await store.update(rec.id, { status: "expired", lastError: exp, nextAttemptAt: null, claimedAt: null });
    return "expired";
  }
  if (!allowedByTestList(rec, cfg)) {
    const msg = cfg.onlyTo?.length ? `waiting: number is not in ${cfg.program.onlyToSetting}` : `waiting: ${cfg.program.onlyToSetting} is set but has no readable number, so everyone waits`;
    if (rec.lastError !== msg) await store.update(rec.id, { lastError: msg, nextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
    return "held";
  }
  if (ctx.halt) return "held";

  const staleBefore = new Date(now.getTime() - cfg.staleAfterMs);
  const claimed = await store.claim(rec.id, now, staleBefore);
  if (!claimed) return "not_claimed";

  const release = async (reason: string): Promise<Outcome> => {
    await store.update(claimed.id, { status: "pending", lastError: reason, claimedAt: null, nextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
    return "held";
  };

  // Same number recently: one confirmation per person per 24 hours (double submits, quick resubmits),
  // or per person and puppy when the program has a duplicate key.
  const siblings = await store.samePhoneRows(claimed.phoneE164!, new Date(now.getTime() - cfg.duplicateWindowMs), claimed.id, claimed.consentSource);
  const keyOf = cfg.program.duplicateKey;
  const myKey = keyOf ? keyOf(claimed) : null;
  const sameSubject = (s: PfRecord) => {
    if (!keyOf || myKey === null) return true;
    const k = keyOf(s);
    return k === null || k === myKey;
  };
  const recent = siblings.find(
    (s) => s.status === "sent" && s.confirmationSentAt && now.getTime() - Date.parse(s.confirmationSentAt) < cfg.duplicateWindowMs && sameSubject(s),
  );
  if (recent) {
    await store.update(claimed.id, {
      status: "skipped",
      skipReason: "confirmation_sent_recently",
      roezanListId: recent.roezanListId,
      roezanContactId: recent.roezanContactId,
      lastError: null,
      nextAttemptAt: null,
      claimedAt: null,
    });
    return "skipped";
  }
  const inFlight = siblings.find((s) => s.status === "in_progress" && !!s.claimedAt && Date.parse(s.claimedAt) >= staleBefore.getTime());
  if (inFlight) return release("waiting: another request from this number is being sent");

  const attempts = claimed.attempts + 1;
  const client = ctx.client;
  const onError = async (res: RoezanErr, step: string, extra: Partial<PfRecord> = {}): Promise<Outcome> => {
    const base = { ...extra, attempts, lastHttpStatus: res.status, lastError: describe(res, step), claimedAt: null };
    const s = res.status;
    if (s === 401 || s === 403) {
      ctx.halt = describe(res, step);
      await store.update(claimed.id, { ...base, attempts: claimed.attempts, status: "pending", nextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
      return "held";
    }
    if (s === null || s === 429 || s >= 500 || s === 404 || s === 409 || (s === 400 && step === "send")) {
      if (attempts >= cfg.maxAttempts) {
        await store.update(claimed.id, { ...base, status: "failed", nextAttemptAt: null });
        return "failed";
      }
      await store.update(claimed.id, { ...base, status: "pending", nextAttemptAt: iso(new Date(now.getTime() + backoffMs(attempts, cfg, res.retryAfterSec))) });
      return "retry";
    }
    await store.update(claimed.id, { ...base, status: "failed", nextAttemptAt: null });
    return "failed";
  };
  const skip = (reason: string, extra: Partial<PfRecord>) =>
    store.update(claimed.id, { status: "skipped", skipReason: reason, attempts, lastError: null, nextAttemptAt: null, claimedAt: null, ...extra }).then(() => "skipped" as const);

  // 1. Existing Roezan contact? May it be texted?
  const found = await client.getContactByPhone(claimed.phoneE164!);
  let contactId: number | null = null;
  let onList = false;
  if (found.ok) {
    const c = found.data.contact;
    if (!c || typeof c.id !== "number") return onError({ ok: false, status: 502, code: null, message: "contact lookup returned no contact", retryAfterSec: null }, "GET contact");
    contactId = c.id;
    if (c.deleted === 1) return skip("roezan_contact_deleted", { roezanContactId: contactId, lastHttpStatus: found.status });
    if (c.invalid === 1) return skip("roezan_invalid_number", { roezanContactId: contactId, lastHttpStatus: found.status });
    if (c.opted_in !== 1 || c.opted_out_at) return skip("roezan_opted_out", { roezanContactId: contactId, lastHttpStatus: found.status });

    // 2. Returning customer already on the list?
    const lists = await client.getContactLists(contactId);
    if (!lists.ok) return onError(lists, "GET contact lists", { roezanContactId: contactId });
    onList = (lists.data.lists || []).some((l) => Number(l.id) === listId);
  } else if (found.status !== 404) {
    return onError(found, "GET contact");
  }

  // 3. Subscribe new subscribers. A retry finds them on the list and skips this.
  let listStatus = claimed.listStatus;
  if (!onList) {
    const sub = await client.subscribeToList(subscribeBody(claimed, listId));
    if (!sub.ok) {
      if (sub.status === 400) return skip("roezan_invalid_phone", { lastHttpStatus: 400, lastError: describe(sub, "subscribe") });
      return onError(sub, "subscribe", { roezanContactId: contactId });
    }
    listStatus = listStatus ?? "subscribed";
    await store.update(claimed.id, { listStatus, roezanListId: listId, roezanContactId: contactId });
  } else {
    listStatus = listStatus ?? "already_subscribed";
  }

  // 4. The confirmation. Same Idempotency-Key on every attempt for this row.
  const sent = await client.sendMessage(messageBody(claimed), idempotencyKeyFor(claimed));
  if (!sent.ok) {
    if (sent.status === 422) return onError(sent, "send (refused)", { listStatus, roezanListId: listId, roezanContactId: contactId });
    return onError(sent, "send", { listStatus, roezanListId: listId, roezanContactId: contactId });
  }
  await store.update(claimed.id, {
    status: "sent",
    attempts,
    listStatus,
    roezanListId: listId,
    roezanContactId: contactId,
    confirmationSentAt: iso(now),
    lastHttpStatus: sent.status,
    lastError: null,
    nextAttemptAt: null,
    claimedAt: null,
  });
  return "sent";
}

function emptyOutcomes(): Record<Outcome, number> {
  return { sent: 0, skipped: 0, retry: 0, failed: 0, expired: 0, held: 0, not_claimed: 0 };
}

/**
 * Records a new request's consents and, when eligible, does the Roezan work
 * straight away. Never throws: the Puppy Finder request is already saved,
 * and anything not finished here is picked up by the scheduler.
 */
export async function recordAndSync(
  store: PfStore,
  client: RoezanClient | null,
  cfg: PfConfig,
  input: PfInput,
  now: Date,
  log: Log = () => {},
): Promise<{ record: PfRecord | null; outcome: Outcome | "not_ready" | "error"; reason?: string }> {
  let record: PfRecord;
  try {
    record = await store.insert(buildRecord(input, now, cfg.program));
  } catch (err) {
    log("error", `consent record for inquiry ${input.inquiryId} not saved: ${err instanceof Error ? err.message : "unknown"}`);
    return { record: null, outcome: "error" };
  }
  if (record.status !== "pending") return { record, outcome: "skipped", reason: record.skipReason ?? undefined };

  try {
    const r = await readiness(client, cfg, false);
    if (!r.ready) return { record, outcome: "not_ready", reason: r.reason };
    const outcome = await processRow(record, { store, client: client!, cfg, now, log, listId: r.listId });
    if (outcome === "retry" || outcome === "held" || outcome === "failed") log("warn", `request ${record.id}: ${outcome}`);
    return { record, outcome };
  } catch (err) {
    log("error", `request ${record.id} not sent yet: ${err instanceof Error ? err.message : "unknown"}`);
    return { record, outcome: "error" };
  }
}

/** One scheduler pass: finds (or creates) the list, sends due rows, retries failures, expires old rows. */
export async function runSyncCycle(
  store: PfStore,
  client: RoezanClient | null,
  cfg: PfConfig,
  opts: { now: Date; dryRun?: boolean },
  log: Log = () => {},
): Promise<PfCycleSummary> {
  const started = Date.now();
  const summary: PfCycleSummary = {
    ok: true,
    dryRun: !!opts.dryRun,
    now: iso(opts.now),
    enabled: cfg.enabled && !!client,
    listId: null,
    considered: 0,
    outcomes: emptyOutcomes(),
  };

  const r = await readiness(client, cfg, true, opts.dryRun);
  if (!r.ready) {
    summary.skippedReason = r.reason;
    if (cfg.enabled && client) log("warn", `not sending: ${r.reason}`);
    return summary;
  }
  summary.listId = r.listId;
  if (r.created) {
    summary.listCreated = true;
    log("info", `created Roezan list "${cfg.program.listName}" (${r.listId})`);
  }

  const staleBefore = new Date(opts.now.getTime() - cfg.staleAfterMs);
  const due = await store.listDue(opts.now, staleBefore, cfg.batchLimit, cfg.program.consentSource);
  summary.considered = due.length;

  if (opts.dryRun) {
    summary.plan = due
      .filter((rec) => !expiredReason(rec, opts.now, cfg) && allowedByTestList(rec, cfg))
      .map((rec) => ({ id: rec.id, phone: maskPhone(rec.phoneE164), attempts: rec.attempts }));
    return summary;
  }

  const ctx: Ctx = { store, client: client!, cfg, now: opts.now, log, listId: r.listId };
  for (const rec of due) {
    if (Date.now() - started > cfg.timeBudgetMs) {
      summary.stoppedEarly = "time budget reached; the rest go next pass";
      break;
    }
    try {
      summary.outcomes[await processRow(rec, ctx)]++;
    } catch (err) {
      summary.ok = false;
      log("error", `request ${rec.id}: ${err instanceof Error ? err.message : "unknown"}`);
    }
  }
  if (ctx.halt) {
    summary.stoppedEarly = `Roezan refused: ${ctx.halt}`;
    log("warn", summary.stoppedEarly);
  }
  return summary;
}
