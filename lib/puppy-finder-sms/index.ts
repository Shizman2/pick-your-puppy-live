import "server-only";
import { RoezanClient } from "../pypl-sms/roezan";
import { DEFAULT_PF_CONFIG, PUPPY_FINDER_PROGRAM, parseOnlyTo, recordAndSync, runSyncCycle, type PfConfig, type PfInput } from "./engine";
import { SupabasePfStore } from "./supabaseStore";

/**
 * Environment (server-only; never sent to the browser):
 *   ROEZAN_API_KEY             the same Roezan account API key Pick Your Puppy Live uses (secret, never logged).
 *   PUPPY_FINDER_SMS_ENABLED   "true" to send Puppy Finder requests to Roezan. Anything else: both consents
 *                              are still recorded; eligible rows wait and go out once it is switched on
 *                              (within 23 hours of the request).
 *   PUPPY_FINDER_SMS_ONLY_TO   optional comma-separated numbers for a controlled live test; everyone else waits.
 *                              Fail-safe: if it is set but no number in it can be read, everyone waits.
 *   ROEZAN_API_BASE_URL        optional, default https://app.roezan.com (local testing against a mock).
 *
 * Independent of ROEZAN_SYNC_ENABLED / ROEZAN_SMS_ONLY_TO, which control Pick Your Puppy Live only.
 */

function config(): PfConfig {
  return {
    ...DEFAULT_PF_CONFIG,
    program: PUPPY_FINDER_PROGRAM,
    enabled: !!process.env.ROEZAN_API_KEY && process.env.PUPPY_FINDER_SMS_ENABLED === "true",
    onlyTo: parseOnlyTo(process.env.PUPPY_FINDER_SMS_ONLY_TO),
  };
}

function client(opts: { timeoutMs: number; budgetMs?: number }): RoezanClient | null {
  const key = process.env.ROEZAN_API_KEY;
  if (!key || process.env.PUPPY_FINDER_SMS_ENABLED !== "true") return null;
  return new RoezanClient(key, {
    baseUrl: process.env.ROEZAN_API_BASE_URL || undefined,
    timeoutMs: opts.timeoutMs,
    deadlineAt: opts.budgetMs ? Date.now() + opts.budgetMs : undefined,
  });
}

const log = (level: "info" | "warn" | "error", msg: string) => {
  const line = `[puppy-finder-sms] ${msg}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/**
 * Right after a Puppy Finder request is saved: record both SMS consents and,
 * when eligible, subscribe to the "Puppy Finder" list and send the
 * confirmation. Bounded (all Roezan requests together 4.5s, 2.5s each) and
 * never throws; anything not finished here is retried by the scheduler.
 */
export async function recordPuppyFinderSms(input: PfInput): Promise<void> {
  const result = await recordAndSync(new SupabasePfStore(), client({ timeoutMs: 2500, budgetMs: 4500 }), config(), input, new Date(), log);
  if (result.outcome === "not_ready" && config().enabled) log("warn", `request ${result.record?.id} waiting: ${result.reason}`);
}

/** One scheduler pass (app/api/cron/puppy-finder-sms). */
export function runPuppyFinderSmsCycle(opts: { now?: Date; dryRun?: boolean } = {}) {
  return runSyncCycle(new SupabasePfStore(), client({ timeoutMs: 4000, budgetMs: 10000 }), config(), { now: opts.now ?? new Date(), dryRun: opts.dryRun }, log);
}
