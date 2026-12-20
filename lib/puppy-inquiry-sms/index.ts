import "server-only";
import { RoezanClient } from "../pypl-sms/roezan";
import { DEFAULT_PF_CONFIG, parseOnlyTo, recordAndSync, runSyncCycle, type PfConfig, type PfInput } from "../puppy-finder-sms/engine";
import { SupabasePfStore } from "../puppy-finder-sms/supabaseStore";
import { PUPPY_INQUIRY_PROGRAM } from "./program";

export { PUPPY_INQUIRY_PROGRAM };

/**
 * Puppy listing inquiries -> Roezan: the same engine and table as Puppy Finder
 * (lib/puppy-finder-sms), with its own consent wording, the "Puppy Inquiries"
 * list, a confirmation naming the puppy, and its own switches:
 *
 *   ROEZAN_API_KEY              the same Roezan account API key (secret, never logged).
 *   PUPPY_INQUIRY_SMS_ENABLED   "true" to send puppy inquiries to Roezan. Anything else: both consents are
 *                               still recorded; eligible rows wait (up to 23 hours) and go out once switched on.
 *   PUPPY_INQUIRY_SMS_ONLY_TO   optional comma-separated numbers for a controlled live test; everyone else
 *                               waits. Fail-safe: if it is set but no number in it can be read, everyone waits.
 *   ROEZAN_API_BASE_URL         optional, default https://app.roezan.com.
 */

function config(): PfConfig {
  return {
    ...DEFAULT_PF_CONFIG,
    program: PUPPY_INQUIRY_PROGRAM,
    enabled: !!process.env.ROEZAN_API_KEY && process.env.PUPPY_INQUIRY_SMS_ENABLED === "true",
    onlyTo: parseOnlyTo(process.env.PUPPY_INQUIRY_SMS_ONLY_TO),
  };
}

function client(opts: { timeoutMs: number; budgetMs?: number }): RoezanClient | null {
  const key = process.env.ROEZAN_API_KEY;
  if (!key || process.env.PUPPY_INQUIRY_SMS_ENABLED !== "true") return null;
  return new RoezanClient(key, {
    baseUrl: process.env.ROEZAN_API_BASE_URL || undefined,
    timeoutMs: opts.timeoutMs,
    deadlineAt: opts.budgetMs ? Date.now() + opts.budgetMs : undefined,
  });
}

const log = (level: "info" | "warn" | "error", msg: string) => {
  const line = `[puppy-inquiry-sms] ${msg}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/**
 * Right after a puppy inquiry is saved: record both SMS consents and, when
 * eligible, subscribe to "Puppy Inquiries" and send the confirmation naming
 * the puppy. Bounded and never throws; the scheduler retries the rest.
 */
export async function recordPuppyInquirySms(input: PfInput): Promise<void> {
  const cfg = config();
  const result = await recordAndSync(new SupabasePfStore(), client({ timeoutMs: 2500, budgetMs: 4500 }), cfg, input, new Date(), log);
  if (result.outcome === "not_ready" && cfg.enabled) log("warn", `request ${result.record?.id} waiting: ${result.reason}`);
}

/** One scheduler pass (app/api/cron/puppy-inquiry-sms). */
export function runPuppyInquirySmsCycle(opts: { now?: Date; dryRun?: boolean } = {}) {
  return runSyncCycle(new SupabasePfStore(), client({ timeoutMs: 4000, budgetMs: 10000 }), config(), { now: opts.now ?? new Date(), dryRun: opts.dryRun }, log);
}
