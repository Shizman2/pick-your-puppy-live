import "server-only";
import { createAdminClient } from "../supabase/admin";
import { getDateWindow, countLandingVisitors, countNewContacts, type DateRangeKey } from "./queries";
import { LANDING_TEST_ID_PREFIX } from "./constants";
import { getAdSpendEntriesInRange } from "../adSpend";
import { parseLeadSource } from "../leadSource";
import {
  buildCampaignRows,
  campaignOf,
  overlapsVisitorTrackingGap,
  costPer,
  isAdAttributed,
  summarizeSoldPuppies,
  type AttributedLead,
  type CampaignRow,
  type LandingTouch,
} from "./dashboardMath";

/**
 * Analytics Dashboard data, all from records the site already keeps:
 *   Ad Spend          ad_spend_entries (Business Dashboard -> Ad Spend); null = none recorded
 *   New Leads         new contacts created in the period (same definition as the Business Dashboard)
 *   Registrations     Pick Your Puppy Live registrations (inquiries, type pypl)
 *   Sales Revenue     recorded sale prices of puppies marked sold in the period (NOT payments
 *                     collected, never list prices) - see summarizeSoldPuppies
 *   Funnel            landing-page visitors -> registrations -> attended (not tracked yet) -> registrants who bought
 *   Lead Sources      form submissions by type, plus PUPPY text leads
 *   Campaigns         ad-attributable leads grouped by utm_campaign, with spend recorded under that campaign
 * Ad attribution comes from the UTM/fbclid data saved with each form
 * (lib/leadSource.ts) and the landing visit it links to.
 */
export type AnalyticsDashboard = {
  adSpendCents: number | null;
  newLeads: number;
  adLeads: number;
  costPerLeadCents: number | null;
  registrations: number;
  adRegistrations: number;
  costPerRegistrationCents: number | null;
  salesRevenueCents: number;
  puppiesSold: number;
  /** Puppies marked sold in the period with no recorded sale price. */
  soldWithoutPrice: number;
  funnel: { visitors: number; registered: number; attended: number | null; purchased: number };
  /** The period overlaps the time landing-page visitor tracking was off: visitor counts are incomplete. */
  visitorsIncomplete: boolean;
  leadSources: { key: string; label: string; count: number }[];
  campaigns: CampaignRow[];
  unassignedSpendCents: number;
};

type InquiryRow = { id: string; contact_id: string; inquiry_type: string; created_at: string; source_url: string | null; form_data: Record<string, unknown> | null };

const SOURCE_LABELS: [string, string][] = [
  ["pypl", "Live Showcase"],
  ["puppy_interest", "Puppy Inquiries"],
  ["puppy_finder", "Puppy Finder"],
  ["puppy_reservation", "Reservations"],
  ["general", "Contact Form"],
  ["keyword", "PUPPY Texts"],
];
/** Always shown (the mockup's three); the rest only when they have any. */
const ALWAYS_SHOWN = new Set(["pypl", "puppy_interest", "puppy_finder"]);

export async function getAnalyticsDashboard(range: DateRangeKey, now = new Date()): Promise<AnalyticsDashboard> {
  const admin = createAdminClient();
  const { start, end } = getDateWindow(range);

  const [inquiriesRes, newContactsRes, newLeads, visitors, spendInRange, soldRes, keywordRes] = await Promise.all([
    admin
      .from("inquiries")
      .select("id, contact_id, inquiry_type, created_at, source_url, form_data")
      .gte("created_at", start.toISOString())
      .lt("created_at", end.toISOString())
      .limit(10000),
    admin.from("contacts").select("id").gte("created_at", start.toISOString()).lt("created_at", end.toISOString()).limit(10000),
    countNewContacts(start, end),
    countLandingVisitors(start, end),
    getAdSpendEntriesInRange(start, end),
    admin
      .from("puppies")
      .select("id, sale_price_cents")
      .eq("status", "sold")
      .gte("sold_at", start.toISOString())
      .lt("sold_at", end.toISOString()),
    admin
      .from("roezan_keyword_events")
      .select("id", { count: "exact", head: true })
      .gte("created_at", start.toISOString())
      .lt("created_at", end.toISOString()),
  ]);
  if (inquiriesRes.error) throw new Error(inquiriesRes.error.message);

  const allInquiries = (inquiriesRes.data || []) as InquiryRow[];
  // Compared as instants: the database's "+00:00" timestamps don't sort as text against toISOString()'s "Z".
  const inRange = (iso: string) => Date.parse(iso) >= start.getTime() && Date.parse(iso) < end.getTime();

  // Lead sources from each form's saved page address, plus its landing visit's first touch.
  const sources = new Map(allInquiries.map((q) => [q.id, parseLeadSource(q.form_data?.sourceUrl) || parseLeadSource(q.source_url)]));
  const landingIds = Array.from(new Set([...sources.values()].map((s) => s?.landingVisitorId).filter((v): v is string => !!v)));
  const landing = new Map<string, LandingTouch>();
  if (landingIds.length) {
    const { data } = await admin
      .from("landing_visitors")
      .select("id, utm_source, utm_medium, utm_campaign")
      .in("id", landingIds)
      .not("id", "like", `${LANDING_TEST_ID_PREFIX}%`);
    for (const v of data || []) landing.set(v.id, { utmSource: v.utm_source, utmMedium: v.utm_medium, utmCampaign: v.utm_campaign });
  }
  const touchOf = (q: InquiryRow) => {
    const s = sources.get(q.id) || null;
    return { s, l: (s?.landingVisitorId && landing.get(s.landingVisitorId)) || null };
  };

  const attributed: (AttributedLead & { inRange: boolean })[] = [];
  for (const q of allInquiries) {
    const { s, l } = touchOf(q);
    if (isAdAttributed(s, l)) attributed.push({ contactId: q.contact_id, inquiryType: q.inquiry_type, createdAt: q.created_at, campaign: campaignOf(s, l), inRange: inRange(q.created_at) });
  }
  const attributedInRange = attributed.filter((a) => a.inRange);

  // Leads: new contacts in the period; ad-attributable = those whose form in the period came from an ad.
  const newContactIds = new Set((newContactsRes.data || []).map((c: { id: string }) => c.id));
  const adLeads = new Set(attributedInRange.filter((a) => newContactIds.has(a.contactId)).map((a) => a.contactId)).size;

  const inquiries = allInquiries.filter((q) => inRange(q.created_at));
  const registrationsRows = inquiries.filter((q) => q.inquiry_type === "pypl");
  const adRegistrations = attributedInRange.filter((a) => a.inquiryType === "pypl").length;

  const adSpendCents = spendInRange && spendInRange.length > 0 ? spendInRange.reduce((sum, e) => sum + e.amountCents, 0) : null;

  // Funnel: registrants in the period who have since bought a puppy (same sale statuses as Puppies Sold).
  const firstRegistration = new Map<string, string>();
  for (const r of registrationsRows) {
    const prev = firstRegistration.get(r.contact_id);
    if (!prev || Date.parse(r.created_at) < Date.parse(prev)) firstRegistration.set(r.contact_id, r.created_at);
  }
  let purchased = 0;
  if (firstRegistration.size) {
    const { data: sales } = await admin
      .from("sales")
      .select("contact_id, created_at")
      .in("contact_id", [...firstRegistration.keys()])
      .in("status", ["active", "refunded"]);
    const buyers = new Set((sales || []).filter((s: any) => Date.parse(s.created_at) >= Date.parse(firstRegistration.get(s.contact_id)!)).map((s: any) => s.contact_id));
    purchased = buyers.size;
  }

  const soldPuppies = (soldRes.data || []).map((p: any) => ({ id: p.id as string, salePriceCents: p.sale_price_cents as number | null }));
  let saleRecords: { puppyId: string; salePriceCents: number | null; status: string; createdAt: string }[] = [];
  if (soldPuppies.length) {
    const { data } = await admin
      .from("sales")
      .select("puppy_id, sale_price_cents, status, created_at")
      .in("puppy_id", soldPuppies.map((p) => p.id));
    saleRecords = (data || []).map((r: any) => ({ puppyId: r.puppy_id, salePriceCents: r.sale_price_cents, status: r.status, createdAt: r.created_at }));
  }
  const sold = summarizeSoldPuppies(soldPuppies, saleRecords);

  const byType = new Map<string, number>();
  for (const q of inquiries) byType.set(q.inquiry_type, (byType.get(q.inquiry_type) || 0) + 1);
  byType.set("keyword", keywordRes.count || 0);
  const leadSources = SOURCE_LABELS.map(([key, label]) => ({ key, label, count: byType.get(key) || 0 })).filter(
    (s) => ALWAYS_SHOWN.has(s.key) || s.count > 0,
  );

  // Status stays "unverified" until it can come from Meta Ads.
  const { rows: campaigns, unassignedSpendCents } = buildCampaignRows(attributedInRange, spendInRange || []);

  return {
    adSpendCents,
    newLeads,
    adLeads,
    costPerLeadCents: costPer(adSpendCents, adLeads),
    registrations: registrationsRows.length,
    adRegistrations,
    costPerRegistrationCents: costPer(adSpendCents, adRegistrations),
    salesRevenueCents: sold.revenueCents,
    puppiesSold: sold.puppiesSold,
    soldWithoutPrice: sold.unpriced,
    funnel: { visitors, registered: registrationsRows.length, attended: null, purchased },
    visitorsIncomplete: overlapsVisitorTrackingGap(start, end),
    leadSources,
    campaigns,
    unassignedSpendCents,
  };
}
