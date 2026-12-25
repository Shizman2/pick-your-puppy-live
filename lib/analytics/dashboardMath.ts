/**
 * Analytics Dashboard calculations (pure, no I/O) - see lib/analytics/dashboard.ts
 * for where the numbers come from.
 *
 * Rules agreed for the dashboard:
 *  - Cost per lead = ad spend / ad-attributable leads; cost per
 *    registration = ad spend / ad-attributable registrations.
 *  - No ad spend recorded for the period = "unavailable" (null), never $0,
 *    and never a cost computed from it.
 *  - Sales revenue = recorded sale prices of puppies marked sold (not
 *    payments collected) - computed in lib/businessScorecard.ts.
 */
import type { LeadSource } from "../leadSource";

/** First-touch campaign data from the linked landing-page visit, when there is one. */
export type LandingTouch = { utmSource: string | null; utmMedium: string | null; utmCampaign: string | null } | null;

const PAID_MEDIUM = /^(paid|cpc|ppc|cpm|ads?|paid[_ -]?social|social[_ -]?paid|paidsocial)$/i;
/** Ad-platform sources, including Meta's {{site_source_name}} values (fb, ig, an, msg). */
const PAID_SOURCE = /^(fb|ig|an|msg|facebook|instagram|meta|facebook_ads|ig_ads|google|google_ads|adwords|tiktok|tiktok_ads)$/i;

/**
 * Whether a lead is attributable to paid ads: a Facebook/Instagram click id,
 * a paid utm_medium, or an ad-platform utm_source - on the form page or on
 * the landing visit it came from. Organic referrals (e.g. utm_source=chatgpt.com)
 * are not.
 */
export function isAdAttributed(source: LeadSource | null, landing: LandingTouch = null): boolean {
  if (source?.facebookClick) return true;
  const mediums = [source?.utmMedium, landing?.utmMedium];
  const sources = [source?.utmSource, landing?.utmSource];
  return mediums.some((m) => !!m && PAID_MEDIUM.test(m.trim())) || sources.some((s) => !!s && PAID_SOURCE.test(s.trim()));
}

/** Campaign name for grouping (form page first, then the landing visit's first touch). */
export function campaignOf(source: LeadSource | null, landing: LandingTouch = null): string | null {
  const name = (source?.utmCampaign || landing?.utmCampaign || "").trim();
  return name || null;
}

/** Same campaign whatever the capitalisation/spacing in UTMs vs the Ad Spend form. */
export function campaignKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** spend / count in cents, or null when spend is unknown or there's nothing to divide by. */
export function costPer(spendCents: number | null, count: number): number | null {
  if (spendCents === null || count <= 0) return null;
  return Math.round(spendCents / count);
}

/**
 * Landing-page visitor tracking was off from when the GHL funnel went down
 * (visits fell to near zero on Dec 2, 2026) until the webinar page's own
 * tracking went live (Step A, Dec 25, 2026 ~13:32 UTC). Visitor counts for
 * any period overlapping this are incomplete and are labelled as such.
 */
export const VISITOR_TRACKING_GAP = { from: "2026-12-02T05:00:00.000Z", to: "2026-12-25T13:33:00.000Z" } as const;

export function overlapsVisitorTrackingGap(start: Date, end: Date): boolean {
  return start.getTime() < Date.parse(VISITOR_TRACKING_GAP.to) && end.getTime() > Date.parse(VISITOR_TRACKING_GAP.from);
}

/**
 * Campaign status is only shown when verified from the ad platform. Until
 * Meta Ads is connected every campaign is "unverified" - never "active"
 * just because it brought recent leads.
 */
export type CampaignStatus = "unverified" | "active" | "paused";

/** Bar width in percent of the largest value; a non-zero value always shows a sliver. */
export function barPercent(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.max(3, Math.min(100, Math.round((value / max) * 100)));
}

/** "$1,900", "$3.33", "$90" - whole dollars unless there are cents. */
export function formatMoney(cents: number): string {
  const dollars = cents / 100;
  const whole = Number.isInteger(dollars);
  return dollars.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

export type CampaignRow = {
  name: string;
  /** null = no spend recorded for this campaign (shown as unavailable). */
  spendCents: number | null;
  leads: number;
  registrations: number;
  costPerLeadCents: number | null;
  status: CampaignStatus;
};

export type AttributedLead = { contactId: string; inquiryType: string; createdAt: string; campaign: string | null };
export type SpendEntry = { amountCents: number; campaignName: string | null; spendDate: string };

/**
 * Campaign Performance rows: every campaign that brought an ad-attributable
 * lead or has spend recorded under its name. Leads = distinct contacts;
 * spend only from entries tagged with that campaign. Spend recorded without
 * a campaign is returned separately (shown as "Unassigned spend").
 * verifiedStatus = statuses confirmed by the ad platform, by campaignKey();
 * anything else is "unverified".
 */
export function buildCampaignRows(
  leads: AttributedLead[],
  spend: SpendEntry[],
  verifiedStatus: ReadonlyMap<string, CampaignStatus> = new Map(),
): { rows: CampaignRow[]; unassignedSpendCents: number } {
  const groups = new Map<string, { key: string; name: string; contacts: Set<string>; registrations: number; spend: number | null }>();
  const group = (name: string) => {
    const key = campaignKey(name);
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, name: name.trim(), contacts: new Set(), registrations: 0, spend: null }));
    return g;
  };

  for (const l of leads) {
    if (!l.campaign) continue;
    const g = group(l.campaign);
    g.contacts.add(l.contactId);
    if (l.inquiryType === "pypl") g.registrations++;
  }
  let unassigned = 0;
  for (const s of spend) {
    if (!s.campaignName || !s.campaignName.trim()) {
      unassigned += s.amountCents;
      continue;
    }
    const g = group(s.campaignName);
    g.spend = (g.spend ?? 0) + s.amountCents;
  }

  const rows = [...groups.values()]
    .map((g) => ({
      name: g.name,
      spendCents: g.spend,
      leads: g.contacts.size,
      registrations: g.registrations,
      costPerLeadCents: costPer(g.spend, g.contacts.size),
      status: verifiedStatus.get(g.key) ?? ("unverified" as const),
    }))
    .sort((a, b) => b.leads - a.leads || (b.spendCents ?? 0) - (a.spendCents ?? 0) || a.name.localeCompare(b.name));
  return { rows, unassignedSpendCents: unassigned };
}

export type SoldPuppy = { id: string; salePriceCents: number | null };
export type SaleRecord = { puppyId: string; salePriceCents: number | null; status: string; createdAt: string };

/**
 * Sales revenue = recorded sale prices of puppies marked sold in the period:
 * the puppy's sale record (active wins over refunded, then the newest;
 * cancelled never counts), otherwise the sale price saved on the puppy.
 * Never the list price, never payments collected. Puppies sold with no
 * recorded price are counted as sold but add nothing to revenue.
 */
export function summarizeSoldPuppies(puppies: SoldPuppy[], sales: SaleRecord[]): {
  revenueCents: number;
  puppiesSold: number;
  unpriced: number;
} {
  const best = new Map<string, SaleRecord>();
  for (const s of sales) {
    if (s.status !== "active" && s.status !== "refunded") continue;
    const cur = best.get(s.puppyId);
    if (
      !cur ||
      (cur.status !== "active" && s.status === "active") ||
      (cur.status === s.status && Date.parse(s.createdAt) > Date.parse(cur.createdAt))
    ) {
      best.set(s.puppyId, s);
    }
  }
  let revenueCents = 0;
  let unpriced = 0;
  for (const p of puppies) {
    const price = best.get(p.id)?.salePriceCents ?? p.salePriceCents;
    if (typeof price === "number" && price > 0) revenueCents += price;
    else unpriced++;
  }
  return { revenueCents, puppiesSold: puppies.length, unpriced };
}
