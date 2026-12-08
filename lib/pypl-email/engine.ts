import { createHash } from "node:crypto";
import { dueKinds, KIND_PRIORITY, selectRecipients, type ExclusionReason } from "./rules";
import { DEFAULT_TEMPLATES, renderEmail, type TemplateContent } from "./templates";
import type { EmailKind, EmailStore, EmailTransport, OutgoingEmail, Recipient, SendRecord, Show } from "./types";

export const SENDER = "Pick Your Puppy Live <live@thepuppyplugs.com>";
const SITE_URL = "https://thepuppyplugs.com";

/**
 * Kinds sent through Resend's batch endpoint (up to 100 emails per API
 * request), so everyone gets "We're live" within seconds of showtime
 * instead of being paced one request at a time.
 */
export const BATCH_KINDS: EmailKind[] = ["live"];
export const BATCH_SIZE = 100;

export type EngineConfig = {
  replyTo?: string;
  /** Daily sending limit of the Resend plan (rolling 24h). */
  dailyLimit: number;
  /** Log a warning once usage passes this share of the limit. */
  warnAtRatio: number;
  maxAttempts: number;
  /** A claim with no result after this long is considered abandoned and retried. */
  staleAfterMs: number;
  /** Stop starting new sends after this long (serverless function time limit). */
  timeBudgetMs: number;
  /** Minimum gap between single (non-batch) requests. Resend allows 10/s; 125 ms = 8/s leaves headroom. */
  minIntervalMs: number;
  /** When set, only these addresses can receive emails (controlled live tests). */
  onlyTo?: string[];
};

export const DEFAULT_CONFIG: EngineConfig = {
  dailyLimit: 100,
  warnAtRatio: 0.8,
  maxAttempts: 5,
  staleAfterMs: 10 * 60 * 1000,
  timeBudgetMs: 8000,
  minIntervalMs: 125,
};

export type CycleOptions = {
  now: Date;
  dryRun?: boolean;
  /** Restrict to one registration (immediate confirmation after signup). */
  inquiryId?: string;
  kinds?: EmailKind[];
};

export type CycleSummary = {
  ok: boolean;
  transport: string;
  dryRun: boolean;
  now: string;
  show: { eventId: string; showAt: string } | null;
  skippedReason?: string;
  disabledTemplates: EmailKind[];
  recipients: number;
  excluded: Record<ExclusionReason, number> | null;
  due: number;
  sent: Record<EmailKind, number>;
  batches: number;
  failed: number;
  /** Failures where Resend may or may not have delivered (idempotency conflict); never retried. */
  unknownOutcome: number;
  alreadyHandled: number;
  deferred: number;
  stoppedEarly?: string;
  usage: { sentLast24h: number; dailyLimit: number; remaining: number };
  warnings: string[];
  /** Dry runs only: what would be sent (addresses masked). */
  plan?: { to: string; kind: EmailKind; delivery: "batch" | "single" }[];
};

const zeroKinds = (): Record<EmailKind, number> => ({ confirmation: 0, reminder_24h: 0, reminder_1h: 0, live: 0 });

export function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  return `${user.slice(0, 1)}***@${domain}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Already sent, in flight, or out of attempts -> nothing to do. */
function handled(rec: SendRecord | undefined, now: Date, cfg: EngineConfig): boolean {
  if (!rec) return false;
  if (rec.status === "sent") return true;
  if (rec.status === "sending") return now.getTime() - Date.parse(rec.claimedAt) < cfg.staleAfterMs;
  return rec.attempts >= cfg.maxAttempts; // failed
}

type Item = { recipient: Recipient; kind: EmailKind };

export async function runCycle(
  store: EmailStore,
  transport: EmailTransport,
  opts: CycleOptions,
  cfg: EngineConfig = DEFAULT_CONFIG,
  log: (level: "info" | "warn" | "error", msg: string) => void = () => {},
): Promise<CycleSummary> {
  const started = Date.now();
  // The cycle's clock: real time in production, simulated time in tests and dry runs.
  const clock = () => new Date(opts.now.getTime() + (Date.now() - started));
  const now = opts.now;
  const summary: CycleSummary = {
    ok: true,
    transport: transport.name,
    dryRun: !!opts.dryRun,
    now: now.toISOString(),
    show: null,
    disabledTemplates: [],
    recipients: 0,
    excluded: null,
    due: 0,
    sent: zeroKinds(),
    batches: 0,
    failed: 0,
    unknownOutcome: 0,
    alreadyHandled: 0,
    deferred: 0,
    usage: { sentLast24h: 0, dailyLimit: cfg.dailyLimit, remaining: cfg.dailyLimit },
    warnings: [],
  };

  const show: Show | null = await store.getShow();
  if (!show) {
    summary.skippedReason = "no published event with a show time";
    return summary;
  }
  summary.show = { eventId: show.eventId, showAt: show.showAt };

  // Templates are read on every run, so dashboard edits apply immediately.
  const overrides = await store.getTemplates();
  const templates = { ...DEFAULT_TEMPLATES, ...overrides } as Record<EmailKind, TemplateContent>;
  summary.disabledTemplates = KIND_PRIORITY.filter((k) => !templates[k].enabled);

  const registrations = await store.getRegistrations(show);
  // All registrations go through selection (so de-duplication sees everyone);
  // a single-registration run then acts only for that person's email.
  const { recipients, excluded, needsAttention } = selectRecipients(show, registrations, { onlyTo: cfg.onlyTo });
  summary.excluded = excluded;
  for (const n of needsAttention) {
    if (opts.inquiryId && n.inquiryId !== opts.inquiryId) continue;
    log(
      "warn",
      n.reason === "missing_registration_details"
        ? `registration ${n.inquiryId} excluded: missing ${n.missing?.join(" and ")} on the registration (no fallback to the contact record)`
        : `registration ${n.inquiryId} excluded: the email entered on the registration is not a valid address`,
    );
  }
  summary.recipients = recipients.length;
  let scoped: Recipient[] = recipients;
  if (opts.inquiryId) {
    const target = registrations.find((r) => r.inquiryId === opts.inquiryId);
    if (!target) {
      summary.skippedReason = "registration not found for the current show";
      return summary;
    }
    const email = target.email?.trim().toLowerCase();
    scoped = recipients.filter((r) => r.email === email);
  }

  const existing = new Map<string, SendRecord>();
  for (const rec of await store.getSends(show)) existing.set(`${rec.recipientEmail}|${rec.kind}`, rec);

  const queue: Item[] = [];
  for (const recipient of scoped) {
    for (const kind of dueKinds(show, recipient, now)) {
      if (opts.kinds && !opts.kinds.includes(kind)) continue;
      if (!templates[kind].enabled) continue;
      if (handled(existing.get(`${recipient.email}|${kind}`), now, cfg)) {
        summary.alreadyHandled++;
        continue;
      }
      queue.push({ recipient, kind });
    }
  }
  queue.sort((a, b) => KIND_PRIORITY.indexOf(a.kind) - KIND_PRIORITY.indexOf(b.kind));
  summary.due = queue.length;

  let used = await store.countSentSince(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const updateUsage = () => {
    summary.usage = { sentLast24h: used, dailyLimit: cfg.dailyLimit, remaining: Math.max(0, cfg.dailyLimit - used) };
  };
  updateUsage();
  const isBatch = (kind: EmailKind) => BATCH_KINDS.includes(kind) && !opts.inquiryId;

  if (opts.dryRun) {
    summary.plan = queue.map((q) => ({ to: maskEmail(q.recipient.email), kind: q.kind, delivery: isBatch(q.kind) ? "batch" : "single" }));
    if (used >= cfg.warnAtRatio * cfg.dailyLimit) summary.warnings.push(`sending limit: ${used} of ${cfg.dailyLimit} emails used in the last 24h`);
    const capacity = Math.max(0, cfg.dailyLimit - used);
    if (queue.length > capacity) summary.warnings.push(`${queue.length - capacity} due email(s) exceed the remaining daily limit`);
    summary.warnings.forEach((w) => log("warn", w));
    return summary;
  }

  const compose = (item: Item): Omit<OutgoingEmail, "idempotencyKey"> => {
    const r = renderEmail({
      kind: item.kind,
      content: templates[item.kind],
      firstName: item.recipient.firstName,
      showAt: show.showAt,
      waitingRoomUrl: `${SITE_URL}/show/${encodeURIComponent(show.slug)}`,
    });
    return {
      from: SENDER,
      to: item.recipient.email,
      replyTo: cfg.replyTo,
      subject: r.subject,
      html: r.html,
      text: r.text,
      tags: [
        { name: "app", value: "pypl" },
        { name: "kind", value: item.kind },
      ],
    };
  };

  const outOfTime = () => Date.now() - started > cfg.timeBudgetMs;
  let stop: string | null = null;
  let claimMisses = 0; // due items another run had already taken

  // ---- Batches ("We're live"): one request per up to 100 recipients ----
  const batchItems = queue.filter((q) => isBatch(q.kind));
  // A batch whose result was unclear is retried as the same batch under the
  // same idempotency key, so Resend can't deliver it twice.
  const groups = new Map<string, Item[]>();
  const fresh: Item[] = [];
  for (const item of batchItems) {
    const key = existing.get(`${item.recipient.email}|${item.kind}`)?.batchKey;
    if (key) groups.set(key, [...(groups.get(key) || []), item]);
    else fresh.push(item);
  }

  const claimAll = async (items: Item[]) => {
    const claimed: { item: Item; rec: SendRecord }[] = [];
    for (const item of items) {
      if (used + claimed.length >= cfg.dailyLimit) break;
      const rec = await store.claim({ show, recipient: item.recipient, kind: item.kind, now }, cfg);
      if (rec) claimed.push({ item, rec });
      else {
        summary.alreadyHandled++;
        claimMisses++;
      }
    }
    return claimed.sort((a, b) => a.item.recipient.email.localeCompare(b.item.recipient.email));
  };

  const sendBatch = async (claimed: { item: Item; rec: SendRecord }[], key: string) => {
    const ids = claimed.map((c) => c.rec.id);
    const kind = claimed[0].item.kind;
    const result = await transport.sendBatch(claimed.map((c) => compose(c.item)), key);
    summary.batches++;
    if (result.ok) {
      for (const [i, c] of claimed.entries()) await store.markSent(c.rec.id, result.messageIds[i] || null, clock());
      summary.sent[kind] += claimed.length;
      used += claimed.length;
      log("info", `batch ${key}: sent ${kind} to ${claimed.length} recipient(s)`);
      return;
    }
    if (result.alreadyProcessed) {
      // Never treated as delivered: Resend only says the key was used before.
      // Recorded as a permanent failure (no retry, so no duplicate) for review.
      for (const c of claimed) await store.markFailed(c.rec.id, "outcome unknown: Resend reports this idempotency key was already used with different content, so delivery cannot be confirmed. Not resent (to avoid a duplicate); check the Resend dashboard.", clock(), { permanent: true, maxAttempts: cfg.maxAttempts });
      summary.failed += claimed.length;
      summary.unknownOutcome += claimed.length;
      summary.ok = false;
      used += claimed.length; // may have been delivered: count it toward the limit to stay conservative
      log("error", `batch ${key}: outcome unknown (idempotency key already used); ${claimed.length} email(s) not resent - check the Resend dashboard`);
      return;
    }
    // Definitely not sent -> unpin so a later run can batch these fresh.
    if (!result.ambiguous) await store.setBatchKey(ids, null);
    for (const c of claimed) await store.markFailed(c.rec.id, result.error, clock(), { maxAttempts: cfg.maxAttempts });
    summary.failed += claimed.length;
    summary.ok = false;
    log("error", `batch ${key}: ${claimed.length} ${kind} email(s) failed${result.ambiguous ? " (result unclear; will retry the same batch)" : ""}: ${result.error}`);
    if (result.stopCycle) stop = `stopped after provider error: ${result.error}`;
  };

  for (const [key, items] of groups) {
    if (stop || outOfTime() || used >= cfg.dailyLimit) break;
    const claimed = await claimAll(items);
    if (claimed.length) await sendBatch(claimed, key);
  }
  for (let i = 0; i < fresh.length && !stop; i += BATCH_SIZE) {
    if (outOfTime() || used >= cfg.dailyLimit) break;
    const claimed = await claimAll(fresh.slice(i, i + BATCH_SIZE));
    if (!claimed.length) continue;
    // Rows + attempt numbers: a batch that was definitely rejected gets a new
    // key on its next attempt; an unclear one keeps its pinned key (above).
    const key = `pypl-batch-${createHash("sha256").update(claimed.map((c) => `${c.rec.id}:${c.rec.attempts}`).sort().join(",")).digest("hex").slice(0, 40)}`;
    await store.setBatchKey(claimed.map((c) => c.rec.id), key);
    await sendBatch(claimed, key);
  }

  // ---- Single sends (confirmations and reminders), paced under the rate limit ----
  const singles = queue.filter((q) => !isBatch(q.kind));
  let lastSendAt = 0;
  for (const item of singles) {
    if (stop || outOfTime() || used >= cfg.dailyLimit) break;
    const claim = await store.claim({ show, recipient: item.recipient, kind: item.kind, now }, cfg);
    if (!claim) {
      summary.alreadyHandled++;
      claimMisses++;
      continue;
    }
    const wait = cfg.minIntervalMs - (Date.now() - lastSendAt);
    if (wait > 0) await sleep(wait);
    lastSendAt = Date.now();

    // Idempotency key: reuse the key pinned by an earlier unclear (or crashed)
    // attempt; otherwise a new key per attempt, pinned before sending.
    const idem = claim.batchKey || `pypl-${claim.id}-${claim.attempts}`;
    if (!claim.batchKey) await store.setBatchKey([claim.id], idem);
    const result = await transport.send({ ...compose(item), idempotencyKey: idem });
    if (result.ok) {
      await store.markSent(claim.id, result.messageId, clock());
      summary.sent[item.kind]++;
      used++;
      log("info", `sent ${item.kind} to ${maskEmail(item.recipient.email)} (attempt ${claim.attempts})`);
    } else if (result.alreadyProcessed) {
      // Never treated as delivered (see the batch case above).
      await store.markFailed(claim.id, "outcome unknown: Resend reports this idempotency key was already used with different content, so delivery cannot be confirmed. Not resent (to avoid a duplicate); check the Resend dashboard.", clock(), { permanent: true, maxAttempts: cfg.maxAttempts });
      summary.failed++;
      summary.unknownOutcome++;
      summary.ok = false;
      used++;
      log("error", `${item.kind} to ${maskEmail(item.recipient.email)}: outcome unknown (idempotency key already used); not resent - check the Resend dashboard`);
    } else {
      // Definitely not sent -> unpin, so the next attempt uses a fresh key.
      if (!result.ambiguous) await store.setBatchKey([claim.id], null);
      await store.markFailed(claim.id, result.error, clock(), { permanent: result.permanent, maxAttempts: cfg.maxAttempts });
      summary.failed++;
      summary.ok = false;
      log("error", `failed ${item.kind} to ${maskEmail(item.recipient.email)} (attempt ${claim.attempts}): ${result.error}`);
      if (result.stopCycle) stop = `stopped after provider error: ${result.error}`;
    }
  }

  // Anything due but not attempted this run is deferred to the next one.
  const attempted = summary.sent.confirmation + summary.sent.reminder_24h + summary.sent.reminder_1h + summary.sent.live + summary.failed;
  summary.deferred = Math.max(0, queue.length - attempted - claimMisses);
  if (stop) summary.stoppedEarly = stop;
  else if (summary.deferred && used >= cfg.dailyLimit) summary.stoppedEarly = "daily sending limit reached";
  else if (summary.deferred && outOfTime()) summary.stoppedEarly = "time budget reached (remaining sends go out next cycle)";

  updateUsage();
  if (used >= cfg.warnAtRatio * cfg.dailyLimit) summary.warnings.push(`sending limit: ${used} of ${cfg.dailyLimit} emails used in the last 24h`);
  summary.warnings.forEach((w) => log("warn", w));
  return summary;
}
