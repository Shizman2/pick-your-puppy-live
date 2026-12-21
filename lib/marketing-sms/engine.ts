/**
 * Offers & Puppy Updates (marketing) -> the shared Roezan list
 * "Puppy Plugs Marketing", for every form with that box: Puppy Finder, puppy
 * listing inquiries and Pick Your Puppy Live registration.
 *
 * Reuses the consent records in puppy_finder_sms (047): a row whose
 * Offers & Puppy Updates consent was given, with a usable mobile number, gets
 * marketing_status "pending" when it is created (048). Earlier rows have no
 * marketing state and are never sent (no backfill). The marketing columns are
 * separate from the transactional ones, so the two programs never touch each
 * other's state; their scheduled runs can work the same row safely.
 *
 * For a pending row, the scheduler (app/api/cron/marketing-sms), in order:
 *  1. GET /contacts?phone: a contact who opted out, was deleted or has an
 *     invalid number is skipped. Nobody is ever opted back in: this code never
 *     calls Roezan's opt-in endpoint.
 *  2. GET /contacts/{id}/lists: someone already on "Puppy Plugs Marketing"
 *     (subscribed from an earlier form) is not subscribed again and gets no
 *     second confirmation.
 *  3. POST /lists/subscribe: adds them to the list.
 *  4. POST /message/send: one marketing opt-in confirmation, with
 *     Idempotency-Key "mk-confirm-<row id>", so a retry never sends a second
 *     text. It confirms the subscription; it is not a promotion. This site
 *     sends no promotional texts.
 *
 * Duplicates on this side: a row is claimed before any request; a number that
 * got a marketing confirmation in the last 24 hours (from any form) is not
 * subscribed or texted again; while another row for the same number is
 * mid-flight, this one waits. Rows not finished within 23 hours expire
 * (inside Roezan's 24-hour idempotency window).
 *
 * The "Puppy Plugs Marketing" list must have no autoresponse or automation in
 * Roezan: this site sends the confirmation, so a Roezan one would be a second
 * text.
 */
import { MARKETING_LIST_NAME, marketingConfirmationMessage } from "./consent";
import { backoffMs, describe, findOrCreateList, type PfRecord } from "../puppy-finder-sms/engine";
import { allowedByOnlyTo, maskPhone } from "../pypl-sms/engine";
import type { ListSubscribeBody, RoezanClient, RoezanErr, SendMessageBody } from "../pypl-sms/roezan";

export interface MarketingStore {
  /** Atomically take a row whose marketing_status is pending, or in_progress but abandoned. */
  claimMarketing(id: string, now: Date, staleBefore: Date): Promise<PfRecord | null>;
  /** Rows (any form) whose marketing is pending and due, or abandoned in_progress. Oldest first. */
  listMarketingDue(now: Date, staleBefore: Date, limit: number): Promise<PfRecord[]>;
  update(id: string, patch: Partial<PfRecord>): Promise<void>;
  /** Other rows (any form) with this number and a marketing status, created after `since`. */
  marketingRowsForPhone(phoneE164: string, since: Date, excludeId: string): Promise<PfRecord[]>;
}

export type MarketingConfig = {
  /** ROEZAN_API_KEY present and MARKETING_SMS_ENABLED=true. */
  enabled: boolean;
  /** Test allowlist: undefined = everyone; an empty list holds everyone (fail-safe). */
  onlyTo?: string[];
  listName: string;
  maxAttempts: number;
  holdMs: number;
  staleAfterMs: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  expireAfterMs: number;
  duplicateWindowMs: number;
  batchLimit: number;
  timeBudgetMs: number;
};

const MIN = 60 * 1000;
export const DEFAULT_MARKETING_CONFIG: MarketingConfig = {
  enabled: false,
  listName: MARKETING_LIST_NAME,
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

export const ONLY_TO_SETTING = "MARKETING_SMS_ONLY_TO";

export function marketingIdempotencyKey(rec: Pick<PfRecord, "id">): string {
  return `mk-confirm-${rec.id}`;
}

export function marketingSubscribeBody(rec: PfRecord, listId: number): ListSubscribeBody {
  const body: ListSubscribeBody = { phone: rec.phoneE164!, list: String(listId) };
  if (rec.firstName) body.firstName = rec.firstName;
  if (rec.lastName) body.lastName = rec.lastName;
  if (rec.email) body.email = rec.email;
  return body;
}

export function marketingMessageBody(rec: PfRecord): SendMessageBody {
  const body: SendMessageBody = { phone: rec.phoneE164!, message: rec.marketingConfirmationText || marketingConfirmationMessage(rec.firstName) };
  if (rec.firstName) body.firstName = rec.firstName;
  if (rec.lastName) body.lastName = rec.lastName;
  if (rec.email) body.email = rec.email;
  return body;
}

export type MarketingOutcome = "sent" | "skipped" | "retry" | "failed" | "expired" | "held" | "not_claimed";

export type MarketingCycleSummary = {
  ok: boolean;
  dryRun: boolean;
  now: string;
  enabled: boolean;
  skippedReason?: string;
  listId: number | null;
  listCreated?: boolean;
  considered: number;
  outcomes: Record<MarketingOutcome, number>;
  stoppedEarly?: string;
  plan?: { id: string; phone: string; source: string; attempts: number }[];
};

type Log = (level: "info" | "warn" | "error", msg: string) => void;
type Ctx = { store: MarketingStore; client: RoezanClient; cfg: MarketingConfig; now: Date; log: Log; listId: number; halt?: string };

const iso = (d: Date) => d.toISOString();

function expiredReason(rec: PfRecord, now: Date, cfg: MarketingConfig): string | null {
  return now.getTime() - Date.parse(rec.createdAt) >= cfg.expireAfterMs ? "consent too old for a confirmation text" : null;
}

async function processMarketing(rec: PfRecord, ctx: Ctx): Promise<MarketingOutcome> {
  const { store, cfg, now, listId } = ctx;
  if (rec.marketingStatus !== "pending" && rec.marketingStatus !== "in_progress") return "not_claimed";
  if (!rec.offersConsent || !rec.phoneE164) return "not_claimed";

  const exp = expiredReason(rec, now, cfg);
  if (exp) {
    await store.update(rec.id, { marketingStatus: "expired", marketingLastError: exp, marketingNextAttemptAt: null, marketingClaimedAt: null });
    return "expired";
  }
  if (!allowedByOnlyTo(cfg.onlyTo, rec.phoneE164)) {
    const msg = cfg.onlyTo?.length ? `waiting: number is not in ${ONLY_TO_SETTING}` : `waiting: ${ONLY_TO_SETTING} is set but has no readable number, so everyone waits`;
    if (rec.marketingLastError !== msg) await store.update(rec.id, { marketingLastError: msg, marketingNextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
    return "held";
  }
  if (ctx.halt) return "held";

  const staleBefore = new Date(now.getTime() - cfg.staleAfterMs);
  const claimed = await store.claimMarketing(rec.id, now, staleBefore);
  if (!claimed) return "not_claimed";

  const release = async (reason: string): Promise<MarketingOutcome> => {
    await store.update(claimed.id, { marketingStatus: "pending", marketingLastError: reason, marketingClaimedAt: null, marketingNextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
    return "held";
  };

  // Same number from any form recently: one marketing subscription and confirmation.
  const siblings = await store.marketingRowsForPhone(claimed.phoneE164!, new Date(now.getTime() - cfg.duplicateWindowMs), claimed.id);
  const recent = siblings.find(
    (s) => s.marketingStatus === "sent" && s.marketingConfirmationSentAt && now.getTime() - Date.parse(s.marketingConfirmationSentAt) < cfg.duplicateWindowMs,
  );
  if (recent) {
    await store.update(claimed.id, {
      marketingStatus: "skipped",
      marketingSkipReason: "marketing_confirmed_recently",
      marketingListId: recent.marketingListId,
      marketingListStatus: "already_subscribed",
      marketingLastError: null,
      marketingNextAttemptAt: null,
      marketingClaimedAt: null,
    });
    return "skipped";
  }
  const inFlight = siblings.find((s) => s.marketingStatus === "in_progress" && !!s.marketingClaimedAt && Date.parse(s.marketingClaimedAt) >= staleBefore.getTime());
  if (inFlight) return release("waiting: another marketing opt-in from this number is being sent");

  const attempts = claimed.marketingAttempts + 1;
  const client = ctx.client;
  const onError = async (res: RoezanErr, step: string, extra: Partial<PfRecord> = {}): Promise<MarketingOutcome> => {
    const base: Partial<PfRecord> = { ...extra, marketingAttempts: attempts, marketingLastHttpStatus: res.status, marketingLastError: describe(res, step), marketingClaimedAt: null };
    const s = res.status;
    if (s === 401 || s === 403) {
      ctx.halt = describe(res, step);
      await store.update(claimed.id, { ...base, marketingAttempts: claimed.marketingAttempts, marketingStatus: "pending", marketingNextAttemptAt: iso(new Date(now.getTime() + cfg.holdMs)) });
      return "held";
    }
    if (s === null || s === 429 || s >= 500 || s === 404 || s === 409 || (s === 400 && step === "send")) {
      if (attempts >= cfg.maxAttempts) {
        await store.update(claimed.id, { ...base, marketingStatus: "failed", marketingNextAttemptAt: null });
        return "failed";
      }
      await store.update(claimed.id, { ...base, marketingStatus: "pending", marketingNextAttemptAt: iso(new Date(now.getTime() + backoffMs(attempts, cfg, res.retryAfterSec))) });
      return "retry";
    }
    await store.update(claimed.id, { ...base, marketingStatus: "failed", marketingNextAttemptAt: null });
    return "failed";
  };
  const skip = (reason: string, extra: Partial<PfRecord> = {}) =>
    store
      .update(claimed.id, {
        marketingStatus: "skipped",
        marketingSkipReason: reason,
        marketingAttempts: attempts,
        marketingLastError: null,
        marketingNextAttemptAt: null,
        marketingClaimedAt: null,
        ...extra,
      })
      .then(() => "skipped" as const);

  // 1. Existing Roezan contact? May it be texted?
  const found = await client.getContactByPhone(claimed.phoneE164!);
  let onList = false;
  if (found.ok) {
    const c = found.data.contact;
    if (!c || typeof c.id !== "number") return onError({ ok: false, status: 502, code: null, message: "contact lookup returned no contact", retryAfterSec: null }, "GET contact");
    if (c.deleted === 1) return skip("roezan_contact_deleted", { marketingLastHttpStatus: found.status });
    if (c.invalid === 1) return skip("roezan_invalid_number", { marketingLastHttpStatus: found.status });
    if (c.opted_in !== 1 || c.opted_out_at) return skip("roezan_opted_out", { marketingLastHttpStatus: found.status });

    // 2. Already on the marketing list?
    const lists = await client.getContactLists(c.id);
    if (!lists.ok) return onError(lists, "GET contact lists");
    onList = (lists.data.lists || []).some((l) => Number(l.id) === listId);
  } else if (found.status !== 404) {
    return onError(found, "GET contact");
  }

  // Subscribed by an earlier form: no second subscription or confirmation.
  // (A row that subscribed them itself and is retrying its text goes on.)
  if (onList && claimed.marketingListStatus !== "subscribed") {
    return skip("already_on_marketing_list", { marketingListId: listId, marketingListStatus: "already_subscribed", marketingLastHttpStatus: found.status });
  }

  // 3. Subscribe. A retry after this point finds them on the list and skips it.
  if (!onList) {
    const sub = await client.subscribeToList(marketingSubscribeBody(claimed, listId));
    if (!sub.ok) {
      if (sub.status === 400) return skip("roezan_invalid_phone", { marketingLastHttpStatus: 400, marketingLastError: describe(sub, "subscribe") });
      return onError(sub, "subscribe");
    }
    await store.update(claimed.id, { marketingListStatus: "subscribed", marketingListId: listId });
  }

  // 4. The marketing opt-in confirmation. Same Idempotency-Key on every attempt for this row.
  const sent = await client.sendMessage(marketingMessageBody(claimed), marketingIdempotencyKey(claimed));
  if (!sent.ok) {
    const extra = { marketingListStatus: "subscribed" as const, marketingListId: listId };
    return onError(sent, sent.status === 422 ? "send (refused)" : "send", extra);
  }
  await store.update(claimed.id, {
    marketingStatus: "sent",
    marketingAttempts: attempts,
    marketingListStatus: "subscribed",
    marketingListId: listId,
    marketingConfirmationSentAt: iso(now),
    marketingLastHttpStatus: sent.status,
    marketingLastError: null,
    marketingNextAttemptAt: null,
    marketingClaimedAt: null,
  });
  return "sent";
}

function emptyOutcomes(): Record<MarketingOutcome, number> {
  return { sent: 0, skipped: 0, retry: 0, failed: 0, expired: 0, held: 0, not_claimed: 0 };
}

/** One scheduler pass: finds (or creates) "Puppy Plugs Marketing", subscribes and confirms due rows, retries, expires. */
export async function runMarketingCycle(
  store: MarketingStore,
  client: RoezanClient | null,
  cfg: MarketingConfig,
  opts: { now: Date; dryRun?: boolean },
  log: Log = () => {},
): Promise<MarketingCycleSummary> {
  const started = Date.now();
  const summary: MarketingCycleSummary = {
    ok: true,
    dryRun: !!opts.dryRun,
    now: iso(opts.now),
    enabled: cfg.enabled && !!client,
    listId: null,
    considered: 0,
    outcomes: emptyOutcomes(),
  };
  if (!cfg.enabled || !client) {
    summary.skippedReason = "marketing texts are off (ROEZAN_API_KEY and MARKETING_SMS_ENABLED=true are both needed)";
    return summary;
  }

  const r = await findOrCreateList(client, cfg.listName, true, opts.dryRun);
  if (!r.ready) {
    summary.skippedReason = r.reason;
    log("warn", `not sending: ${r.reason}`);
    return summary;
  }
  summary.listId = r.listId;
  if (r.created) {
    summary.listCreated = true;
    log("info", `created Roezan list "${cfg.listName}" (${r.listId})`);
  }

  const staleBefore = new Date(opts.now.getTime() - cfg.staleAfterMs);
  const due = await store.listMarketingDue(opts.now, staleBefore, cfg.batchLimit);
  summary.considered = due.length;

  if (opts.dryRun) {
    summary.plan = due
      .filter((rec) => !expiredReason(rec, opts.now, cfg) && allowedByOnlyTo(cfg.onlyTo, rec.phoneE164))
      .map((rec) => ({ id: rec.id, phone: maskPhone(rec.phoneE164), source: rec.consentSource, attempts: rec.marketingAttempts }));
    return summary;
  }

  const ctx: Ctx = { store, client, cfg, now: opts.now, log, listId: r.listId };
  for (const rec of due) {
    if (Date.now() - started > cfg.timeBudgetMs) {
      summary.stoppedEarly = "time budget reached; the rest go next pass";
      break;
    }
    try {
      summary.outcomes[await processMarketing(rec, ctx)]++;
    } catch (err) {
      summary.ok = false;
      log("error", `marketing ${rec.id}: ${err instanceof Error ? err.message : "unknown"}`);
    }
  }
  if (ctx.halt) {
    summary.stoppedEarly = `Roezan refused: ${ctx.halt}`;
    log("warn", summary.stoppedEarly);
  }
  return summary;
}
