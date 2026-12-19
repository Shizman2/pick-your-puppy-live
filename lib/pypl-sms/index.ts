import "server-only";
import { DEFAULT_SMS_CONFIG, recordAndSync, runSyncCycle, toE164, type RegistrationInput, type SmsConfig } from "./engine";
import { RoezanClient } from "./roezan";
import { SupabaseSmsStore } from "./supabaseStore";

/**
 * Environment (server-only; none of these are ever sent to the browser):
 *   ROEZAN_API_KEY         Roezan account API key (secret; never logged). Used for: GET lists,
 *                          GET contacts, GET contacts/{id}/lists, POST lists/subscribe.
 *   ROEZAN_SYNC_ENABLED    "true" to send registrations to Roezan. Anything else: consent is still
 *                          recorded, nothing is sent; rows wait and go out once it is switched on.
 *   ROEZAN_SMS_ONLY_TO     optional comma-separated numbers (any format) for a controlled live test;
 *                          everyone else waits until it is removed.
 *   ROEZAN_API_BASE_URL    optional, default https://app.roezan.com (local testing against a mock).
 */

function config(): SmsConfig {
  const onlyTo = (process.env.ROEZAN_SMS_ONLY_TO || "")
    .split(",")
    .map((s) => toE164(s))
    .filter((s): s is string => !!s);
  return {
    ...DEFAULT_SMS_CONFIG,
    enabled: !!process.env.ROEZAN_API_KEY && process.env.ROEZAN_SYNC_ENABLED === "true",
    onlyTo: onlyTo.length ? onlyTo : undefined,
  };
}

function client(opts: { timeoutMs: number; budgetMs?: number }): RoezanClient | null {
  const key = process.env.ROEZAN_API_KEY;
  if (!key || process.env.ROEZAN_SYNC_ENABLED !== "true") return null;
  return new RoezanClient(key, {
    baseUrl: process.env.ROEZAN_API_BASE_URL || undefined,
    timeoutMs: opts.timeoutMs,
    deadlineAt: opts.budgetMs ? Date.now() + opts.budgetMs : undefined,
  });
}

const log = (level: "info" | "warn" | "error", msg: string) => {
  const line = `[pypl-sms] ${msg}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/**
 * Right after a Pick Your Puppy Live registration is saved: record its SMS
 * consent and, if it qualifies, subscribe it to the show's Roezan list.
 * Bounded (all Roezan requests together get 4.5s, 2.5s each at most) and
 * never throws; anything not sent here is retried by the scheduler.
 */
export async function recordPyplSmsRegistration(input: RegistrationInput): Promise<void> {
  const result = await recordAndSync(new SupabaseSmsStore(), client({ timeoutMs: 2500, budgetMs: 4500 }), config(), input, new Date(), log);
  if (result.outcome === "not_ready" && config().enabled) log("warn", `registration ${result.record?.id} waiting: ${result.reason}`);
}

/**
 * One scheduler pass (app/api/cron/pypl-sms). Rows stop being started after
 * 8s; all Roezan requests together get 10s, 4s each at most.
 */
export function runPyplSmsCycle(opts: { now?: Date; dryRun?: boolean } = {}) {
  return runSyncCycle(new SupabaseSmsStore(), client({ timeoutMs: 4000, budgetMs: 10000 }), config(), { now: opts.now ?? new Date(), dryRun: opts.dryRun }, log);
}
