import { NextResponse } from "next/server";
import { toZonedTime } from "date-fns-tz";
import { requireAdminUser } from "../../../lib/authz";
import { META_API_VERSION, metaAdsConfig, metaGet } from "../../../lib/metaAds";

export const dynamic = "force-dynamic";

/**
 * TEMPORARY read-only Meta diagnostic (admin only; /admin/* is also
 * role-gated by middleware). Runs the ad account, campaigns and Insights
 * requests separately - minimal parameters first, then adding the ones the
 * dashboards use one at a time - so the parameter Meta rejects can be
 * isolated. GET requests only; the token is never returned. Remove once
 * the connection is verified.
 */
export async function GET() {
  const auth = await requireAdminUser();
  if (!auth.ok) return NextResponse.json({ error: "Not authorized" }, { status: 401 });

  const cfg = metaAdsConfig();
  const env = {
    tokenSet: !!(process.env.META_ADS_ACCESS_TOKEN || "").trim(),
    accountIdSet: !!(process.env.META_AD_ACCOUNT_ID || "").trim(),
    accountIdHadActPrefix: /^act_/.test((process.env.META_AD_ACCOUNT_ID || "").trim()),
    accountIdDigits: cfg ? cfg.accountId.length : null,
  };
  if (!cfg) return NextResponse.json({ env, problem: "Meta environment variables missing or account ID not numeric." }, { headers: { "Cache-Control": "no-store" } });

  const act = `act_${cfg.accountId}`;
  const results: unknown[] = [];
  const probe = async (name: string, path: string, params: Record<string, string>, summarize: (d: any) => unknown = () => "ok") => {
    const r = await metaGet<any>(cfg, path, params);
    results.push({ name, path: path.replace(cfg.accountId, "{account}"), params, ok: r.ok, ...(r.ok ? { result: summarize(r.data) } : { error: r.error }) });
    return r;
  };

  // 1. Ad account
  await probe("account: minimal", act, { fields: "id" });
  const acct = await probe("account: dashboard fields", act, { fields: "id,name,currency,timezone_name,account_status" }, (d) => ({ name: d.name, currency: d.currency, timezone: d.timezone_name, account_status: d.account_status }));
  const tz = acct.ok && acct.data.timezone_name ? acct.data.timezone_name : "America/New_York";
  const day = (d: Date) => {
    const z = toZonedTime(d, tz);
    return `${z.getFullYear()}-${String(z.getMonth() + 1).padStart(2, "0")}-${String(z.getDate()).padStart(2, "0")}`;
  };
  const now = new Date();
  const since = day(new Date(now.getTime() - 29 * 864e5));
  const until = day(now);

  // 2. Campaigns
  const names = (d: any) => (d.data || []).map((c: any) => ({ id: c.id, name: c.name, effective_status: c.effective_status }));
  await probe("campaigns: minimal", `${act}/campaigns`, { fields: "id,name" }, (d) => (d.data || []).length + " campaigns");
  await probe("campaigns: + status fields", `${act}/campaigns`, { fields: "id,name,status,effective_status,objective,start_time,stop_time", limit: "100" }, names);
  await probe("campaigns: + effective_status filter (dashboard request)", `${act}/campaigns`, {
    fields: "id,name,status,effective_status,objective,start_time,stop_time",
    effective_status: JSON.stringify(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "IN_PROCESS", "WITH_ISSUES", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO"]),
    limit: "100",
  }, names);
  await probe("campaigns: basic effective_status filter", `${act}/campaigns`, { fields: "id,name,effective_status", effective_status: JSON.stringify(["ACTIVE", "PAUSED", "ARCHIVED"]) }, names);

  // 3. Insights
  const rows = (d: any) => ({ rows: (d.data || []).length, sample: (d.data || []).slice(0, 3) });
  await probe("insights: minimal (account level, last 7 days)", `${act}/insights`, { fields: "spend", date_preset: "last_7d" }, rows);
  await probe("insights: campaign level", `${act}/insights`, { level: "campaign", fields: "campaign_id,campaign_name,spend", date_preset: "last_7d" }, rows);
  await probe("insights: + time_range", `${act}/insights`, { level: "campaign", fields: "campaign_id,campaign_name,spend", time_range: JSON.stringify({ since, until }) }, rows);
  await probe("insights: + time_increment=1", `${act}/insights`, { level: "campaign", fields: "campaign_id,campaign_name,spend", time_range: JSON.stringify({ since, until }), time_increment: "1" }, rows);
  await probe("insights: dashboard request (+ impressions, clicks, limit)", `${act}/insights`, {
    level: "campaign",
    fields: "campaign_id,campaign_name,spend,impressions,clicks",
    time_range: JSON.stringify({ since, until }),
    time_increment: "1",
    limit: "500",
  }, rows);

  return NextResponse.json({ apiVersion: META_API_VERSION, env, accountTimezone: tz, window: { since, until }, results }, { headers: { "Cache-Control": "no-store" } });
}
