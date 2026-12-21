import "server-only";
import { RoezanClient } from "../pypl-sms/roezan";
import { parseOnlyTo } from "../pypl-sms/engine";
import { buildRecord, type PfInput } from "../puppy-finder-sms/engine";
import { SupabasePfStore } from "../puppy-finder-sms/supabaseStore";
import { DEFAULT_MARKETING_CONFIG, runMarketingCycle, type MarketingConfig } from "./engine";
import { PYPL_MARKETING_PROGRAM } from "./program";

/**
 * Offers & Puppy Updates -> the shared Roezan list "Puppy Plugs Marketing"
 * (see engine.ts). Environment (server-only):
 *
 *   ROEZAN_API_KEY          the same Roezan account API key (secret, never logged).
 *   MARKETING_SMS_ENABLED   "true" to subscribe consenting customers and send the one marketing opt-in
 *                           confirmation. Anything else: consent is still recorded; eligible rows wait
 *                           (up to 23 hours) and go out once switched on.
 *   MARKETING_SMS_ONLY_TO   optional comma-separated numbers for a controlled live test; everyone else
 *                           waits. Fail-safe: if it is set but no number in it can be read, everyone waits.
 *   ROEZAN_API_BASE_URL     optional, default https://app.roezan.com.
 *
 * Independent of the transactional switches (PUPPY_FINDER_SMS_*, PUPPY_INQUIRY_SMS_*,
 * ROEZAN_SYNC_ENABLED / ROEZAN_SMS_ONLY_TO).
 */

function config(): MarketingConfig {
  return {
    ...DEFAULT_MARKETING_CONFIG,
    enabled: !!process.env.ROEZAN_API_KEY && process.env.MARKETING_SMS_ENABLED === "true",
    onlyTo: parseOnlyTo(process.env.MARKETING_SMS_ONLY_TO),
  };
}

function client(opts: { timeoutMs: number; budgetMs?: number }): RoezanClient | null {
  const key = process.env.ROEZAN_API_KEY;
  if (!key || process.env.MARKETING_SMS_ENABLED !== "true") return null;
  return new RoezanClient(key, {
    baseUrl: process.env.ROEZAN_API_BASE_URL || undefined,
    timeoutMs: opts.timeoutMs,
    deadlineAt: opts.budgetMs ? Date.now() + opts.budgetMs : undefined,
  });
}

const log = (level: "info" | "warn" | "error", msg: string) => {
  const line = `[marketing-sms] ${msg}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

/**
 * Pick Your Puppy Live registration: records the Offers & Puppy Updates
 * consent (ticked or not). Nothing is sent here; the marketing scheduler picks
 * up consenting rows. Never throws.
 */
export async function recordPyplMarketingConsent(input: Omit<PfInput, "updatesConsent">): Promise<void> {
  try {
    await new SupabasePfStore().insert(buildRecord({ ...input, updatesConsent: false }, new Date(), PYPL_MARKETING_PROGRAM));
  } catch (err) {
    log("error", `PYPL marketing consent for inquiry ${input.inquiryId} not saved: ${err instanceof Error ? err.message : "unknown"}`);
  }
}

/** One scheduler pass (app/api/cron/marketing-sms). */
export function runMarketingSmsCycle(opts: { now?: Date; dryRun?: boolean } = {}) {
  return runMarketingCycle(new SupabasePfStore(), client({ timeoutMs: 4000, budgetMs: 10000 }), config(), { now: opts.now ?? new Date(), dryRun: opts.dryRun }, log);
}
