import { NextResponse } from "next/server";
import { requireAdminUser } from "../../../lib/authz";
import { createAdminClient } from "../../../lib/supabase/admin";
import {
  ACCOUNT_STATUS,
  META_API_VERSION,
  getMetaAccount,
  getMetaCampaigns,
  getMetaDailySpend,
  metaAdsConfig,
  spendToCents,
} from "../../../lib/metaAds";

export const dynamic = "force-dynamic";

/**
 * Read-only Meta Ads connection check (admin only; /admin/* is also
 * role-gated by middleware). Makes GET requests to Meta and reads lead
 * tags from our database. Changes nothing anywhere, and never returns
 * the access token.
 */
export async function GET() {
  const auth = await requireAdminUser();
  if (!auth.ok) return NextResponse.json({ error: "Not authorized" }, { status: 401 });

  const headers = { "Cache-Control": "no-store" };
  const cfg = metaAdsConfig();
  const env = {
    tokenSet: !!(process.env.META_ADS_ACCESS_TOKEN || "").trim(),
    accountIdSet: !!(process.env.META_AD_ACCOUNT_ID || "").trim(),
  };
  if (!cfg) return NextResponse.json({ connected: false, env, problem: "Meta environment variables missing or account ID not numeric." }, { headers });

  const until = new Date();
  const since = new Date(until.getTime() - 60 * 864e5);
  const day = (d: Date) => d.toISOString().slice(0, 10);

  const [account, campaigns, spend] = await Promise.all([
    getMetaAccount(cfg),
    getMetaCampaigns(cfg),
    getMetaDailySpend(cfg, day(since), day(until)),
  ]);

  const spendByCampaign = new Map<string, { name: string; cents: number; days: number; first: string; last: string }>();
  if (spend.ok) {
    for (const r of spend.data) {
      const c = spendToCents(r.spend);
      const g = spendByCampaign.get(r.campaign_id) || { name: r.campaign_name, cents: 0, days: 0, first: r.date_start, last: r.date_start };
      g.cents += c;
      if (c > 0) g.days++;
      if (r.date_start < g.first) g.first = r.date_start;
      if (r.date_start > g.last) g.last = r.date_start;
      spendByCampaign.set(r.campaign_id, g);
    }
  }

  // Our side: campaign tags on leads and landing visits in the same window.
  const admin = createAdminClient();
  const leadTags = new Map<string, number>();
  const { data: inq } = await admin
    .from("inquiries")
    .select("inquiry_type, source_url, form_data")
    .gte("created_at", since.toISOString())
    .limit(5000);
  for (const q of inq || []) {
    const u = q.source_url || (q.form_data as any)?.sourceUrl;
    if (!u) continue;
    try {
      const sp = new URL(u).searchParams;
      if (!sp.get("utm_campaign") && !sp.get("utm_id")) continue;
      const k = JSON.stringify({ type: q.inquiry_type, utm_id: sp.get("utm_id"), utm_campaign: sp.get("utm_campaign"), utm_term: sp.get("utm_term"), utm_content: sp.get("utm_content") });
      leadTags.set(k, (leadTags.get(k) || 0) + 1);
    } catch {}
  }
  const visitTags = new Map<string, number>();
  for (let off = 0; off < 20000; off += 1000) {
    const { data } = await admin
      .from("landing_visitors")
      .select("utm_campaign, utm_term, utm_content")
      .gte("first_seen_at", since.toISOString())
      .not("id", "like", "test_%")
      .range(off, off + 999);
    for (const v of data || []) {
      if (!v.utm_campaign) continue;
      const k = JSON.stringify({ utm_campaign: v.utm_campaign, utm_term: v.utm_term, utm_content: v.utm_content });
      visitTags.set(k, (visitTags.get(k) || 0) + 1);
    }
    if (!data || data.length < 1000) break;
  }

  const norm = (s: string | null | undefined) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
  const metaCampaigns = campaigns.ok ? campaigns.data : [];
  const matchOf = (tag: { utm_id?: string | null; utm_campaign?: string | null }) => {
    const byId = metaCampaigns.find((c) => c.id === tag.utm_id || c.id === tag.utm_campaign);
    if (byId) return { matchedBy: "campaign id", campaign: byId.name, id: byId.id };
    const byName = metaCampaigns.find((c) => norm(c.name) === norm(tag.utm_campaign));
    if (byName) return { matchedBy: "exact name", campaign: byName.name, id: byName.id };
    const loose = (s: string) => norm(s).replace(/[^a-z0-9]/g, "");
    const byLoose = metaCampaigns.find((c) => tag.utm_campaign && loose(c.name) === loose(tag.utm_campaign));
    if (byLoose) return { matchedBy: "name ignoring spaces/punctuation", campaign: byLoose.name, id: byLoose.id };
    return { matchedBy: "no match", campaign: null, id: null };
  };

  return NextResponse.json(
    {
      connected: account.ok,
      apiVersion: META_API_VERSION,
      window: { since: day(since), until: day(until) },
      env,
      account: account.ok
        ? { name: account.data.name, currency: account.data.currency, timezone: account.data.timezone_name, status: ACCOUNT_STATUS[account.data.account_status] || account.data.account_status }
        : { error: account.error },
      campaigns: campaigns.ok
        ? metaCampaigns.map((c) => ({
            id: c.id,
            name: c.name,
            status: c.status,
            effective_status: c.effective_status,
            objective: c.objective,
            spend60d: spendByCampaign.has(c.id) ? (spendByCampaign.get(c.id)!.cents / 100).toFixed(2) : "0.00",
            spendDays: spendByCampaign.get(c.id)?.days || 0,
          }))
        : { error: campaigns.error },
      insights: spend.ok
        ? {
            rows: spend.data.length,
            totalSpend60d: ([...spendByCampaign.values()].reduce((a, g) => a + g.cents, 0) / 100).toFixed(2),
            campaignsWithSpendNotInList: [...spendByCampaign.entries()].filter(([id]) => !metaCampaigns.some((c) => c.id === id)).map(([id, g]) => ({ id, name: g.name, spend: (g.cents / 100).toFixed(2) })),
          }
        : { error: spend.error },
      attribution: {
        leadTags: [...leadTags.entries()].map(([k, n]) => { const t = JSON.parse(k); return { ...t, leads: n, ...matchOf(t) }; }),
        visitTags: [...visitTags.entries()].map(([k, n]) => { const t = JSON.parse(k); return { ...t, visits: n, ...matchOf(t) }; }),
      },
    },
    { headers }
  );
}
