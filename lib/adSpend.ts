import "server-only";
import { toZonedTime } from "date-fns-tz";
import { unstable_cache } from "next/cache";
import { createAdminClient } from "./supabase/admin";
import type { AdSpendEntryRow } from "./adSpendTypes";
import { getMetaAccount, getMetaCampaigns, getMetaDailySpend, metaAdsConfig, spendToCents, type MetaError } from "./metaAds";
import {
  combineAdSpend,
  classifyMetaError,
  type CombinedAdSpend,
  type ManualSpendEntry,
  type MetaCampaignInfo,
  type MetaCampaignSpend,
} from "./adSpendCombine";

/** Same business-local timezone used throughout lib/analytics/queries.ts - spend_date is a plain calendar date an admin picks with a <input type="date">, with no timezone concept of its own, so it must be compared against business-LOCAL calendar days, never raw UTC. */
const BUSINESS_TIME_ZONE = "America/New_York";

function businessLocalDateString(d: Date, timeZone: string = BUSINESS_TIME_ZONE): string {
  const zoned = toZonedTime(d, timeZone);
  const year = zoned.getFullYear();
  const month = String(zoned.getMonth() + 1).padStart(2, "0");
  const day = String(zoned.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Total ad spend for [start, end): Meta Ads spend pulled automatically plus
 * manual entries, without double counting - see getCombinedAdSpend. Used
 * by the Business Scorecard's Ad Spend card and by CPL/CAC/ROAS/Profit
 * After Ads.
 */
export async function getAdSpendTotal(start: Date, end: Date): Promise<number> {
  return (await getCombinedAdSpend(start, end)).totalCents;
}

/**
 * Manual entries whose spend_date falls within [start, end).
 *
 * `end` is frequently "right now" (e.g. a "Last 7 Days" window), not
 * midnight - so the last calendar day to include is whichever day
 * contains the instant just before `end`, used as an INCLUSIVE upper
 * bound. A plain `.lt(businessLocalDateString(end))` would wrongly
 * exclude today's own spend any time this function is called later than
 * midnight (confirmed live: a $100 entry logged "today" was silently
 * dropped from every scorecard figure that reads this function). This
 * end-minus-1ms-then-inclusive approach still correctly excludes the
 * boundary day for adjacent comparison windows where `end` is an exact
 * midnight instant (e.g. the previous-period window's end, which equals
 * the current period's start) - same effective behavior as every other
 * [start, end) timestamp comparison in this codebase, just expressed in
 * calendar-day terms for this one date-typed column.
 */
async function getManualSpendEntries(start: Date, end: Date): Promise<ManualSpendEntry[]> {
  const admin = createAdminClient();
  const lastIncludedDay = businessLocalDateString(new Date(end.getTime() - 1));
  const { data, error } = await admin
    .from("ad_spend_entries")
    .select("amount_cents, platform, campaign_name, spend_date")
    .gte("spend_date", businessLocalDateString(start))
    .lte("spend_date", lastIncludedDay);
  if (error) return [];
  return (data || []).map((r: any) => ({ amountCents: r.amount_cents, platform: r.platform, campaignName: r.campaign_name ?? null, spendDate: r.spend_date }));
}

// ---- Meta Ads (read-only), cached so dashboards don't call Meta on every load ----
// Errors are thrown (never cached) and turned into an "error" state below.

const META_CACHE_SECONDS = 15 * 60;

function throwMeta(error: MetaError): never {
  throw new Error(`META_ERROR:${JSON.stringify(error)}`);
}

const cachedMetaAccountTimezone = unstable_cache(
  async (_accountId: string): Promise<string> => {
    const cfg = metaAdsConfig();
    if (!cfg) throwMeta({ code: null, subcode: null, type: null, message: "not configured" });
    const r = await getMetaAccount(cfg);
    if (!r.ok) throwMeta({ ...r.error, request: "ad account" });
    return r.data.timezone_name || BUSINESS_TIME_ZONE;
  },
  ["meta-ads-account-timezone"],
  { revalidate: 6 * 60 * 60 },
);

const cachedMetaCampaigns = unstable_cache(
  async (_accountId: string): Promise<MetaCampaignInfo[]> => {
    const cfg = metaAdsConfig();
    if (!cfg) throwMeta({ code: null, subcode: null, type: null, message: "not configured" });
    const r = await getMetaCampaigns(cfg);
    if (!r.ok) throwMeta({ ...r.error, request: "campaigns" });
    return r.data.map((c) => ({ id: c.id, name: c.name, effectiveStatus: c.effective_status }));
  },
  ["meta-ads-campaigns"],
  { revalidate: META_CACHE_SECONDS },
);

/** Spend per campaign over [since, until] (calendar days, inclusive; Meta buckets them in the ad account's time zone). */
const cachedMetaSpend = unstable_cache(
  async (_accountId: string, since: string, until: string): Promise<MetaCampaignSpend[]> => {
    const cfg = metaAdsConfig();
    if (!cfg) throwMeta({ code: null, subcode: null, type: null, message: "not configured" });
    const r = await getMetaDailySpend(cfg, since, until);
    if (!r.ok) throwMeta({ ...r.error, request: `insights ${since}..${until}` });
    const byCampaign = new Map<string, MetaCampaignSpend>();
    for (const row of r.data) {
      const g = byCampaign.get(row.campaign_id) || { campaignId: row.campaign_id, campaignName: row.campaign_name, amountCents: 0 };
      g.amountCents += spendToCents(row.spend);
      byCampaign.set(row.campaign_id, g);
    }
    return [...byCampaign.values()];
  },
  ["meta-ads-spend"],
  { revalidate: META_CACHE_SECONDS },
);

function metaErrorOf(err: unknown): MetaError {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.startsWith("META_ERROR:")) {
    try {
      return JSON.parse(msg.slice("META_ERROR:".length)) as MetaError;
    } catch {}
  }
  const token = (process.env.META_ADS_ACCESS_TOKEN || "").trim();
  const clean = (token ? msg.split(token).join("[hidden]") : msg).slice(0, 200);
  return { code: null, subcode: null, type: "unexpected", message: clean || "Unexpected error reading Meta Ads" };
}

/** "Meta error 100/33 (OAuthException): ..." - Meta's own code and text, token already scrubbed. */
function describeMetaError(e: MetaError): string {
  const code = e.code === null ? "" : ` ${e.code}${e.subcode ? `/${e.subcode}` : ""}`;
  const explain = [e.userTitle, e.userMessage].filter(Boolean).join(" - ");
  return `Meta error${code}${e.type ? ` (${e.type})` : ""}${e.request ? ` on ${e.request}` : ""}: ${e.message}${explain ? ` - ${explain}` : ""}${e.traceId ? ` [trace ${e.traceId}]` : ""}`;
}

/**
 * Ad spend for [start, end) from every source, with Meta's state:
 * Meta Ads spend (automatic, by campaign, for the period's calendar days) + manual Ad Spend entries, where manual "Meta" entries are left
 * out while Meta is connected so nothing is counted twice. If Meta can't
 * be reached, manual entries (Meta ones included) are used instead and
 * the state says why. Never throws.
 */
export async function getCombinedAdSpend(start: Date, end: Date): Promise<CombinedAdSpend> {
  const cfg = metaAdsConfig();
  const manualP = getManualSpendEntries(start, end);
  if (!cfg) return combineAdSpend(await manualP, { state: "not_configured" });
  try {
    const timezone = await cachedMetaAccountTimezone(cfg.accountId);
    // Meta's daily buckets are calendar days in the ad account's time zone
    // (America/Los_Angeles here). The dashboards' periods are business-local
    // (New York) calendar days, so request those same calendar dates - the
    // way Ads Manager shows them - rather than converting the instants (New
    // York midnight is the previous evening in Los Angeles, which would add
    // a whole extra day: "Today" would include all of yesterday).
    const since = businessLocalDateString(start);
    // Never ask Meta for future days (a goal period can end later this month).
    const until = businessLocalDateString(new Date(Math.min(end.getTime(), Date.now()) - 1));
    const [spend, campaigns, manual] = await Promise.all([
      until < since ? Promise.resolve([]) : cachedMetaSpend(cfg.accountId, since, until),
      cachedMetaCampaigns(cfg.accountId),
      manualP,
    ]);
    return combineAdSpend(manual, { state: "connected", accountTimezone: timezone, spend, campaigns });
  } catch (err) {
    const e = metaErrorOf(err);
    const message = describeMetaError(e);
    console.error("[adSpend] Meta Ads unavailable:", message);
    return combineAdSpend(await manualP, { state: "error", message, kind: classifyMetaError(e.code, e.subcode) });
  }
}

/**
 * Most recent entries, for the management list on Admin -> Analytics.
 * Fails soft (empty list) rather than throwing - if this page is opened
 * before supabase/030_ad_spend_and_revenue_profit_goals.sql has been run,
 * the table won't exist yet, and that shouldn't take down the whole
 * Analytics page over one not-yet-migrated card.
 */
export async function getRecentAdSpendEntries(limit = 20): Promise<AdSpendEntryRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("ad_spend_entries")
    .select("*")
    .order("spend_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) return [];
  return (data || []) as AdSpendEntryRow[];
}
