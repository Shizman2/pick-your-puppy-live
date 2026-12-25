import "server-only";
import { createAdminClient } from "./supabase/admin";
import { parseLeadSource, type LeadSource } from "./leadSource";

export type LeadSourceItem = {
  inquiryId: string;
  inquiryType: string;
  createdAt: string;
  source: LeadSource;
  /** The landing-page visit this inquiry came from (pickyourpuppylive.com), when linked. */
  landing: { firstSeenAt: string; utmSource: string | null; utmCampaign: string | null; utmContent: string | null } | null;
};

/**
 * Lead sources for a contact's inquiries, newest first - read-only, from
 * data already saved with each inquiry (see lib/leadSource.ts). Best-effort:
 * any problem returns [] so the contact page always loads.
 */
export async function getLeadSources(contactId: string): Promise<LeadSourceItem[]> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from("inquiries")
      .select("id, inquiry_type, created_at, source_url, form_data")
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .limit(20);
    if (error || !data) return [];

    const items: LeadSourceItem[] = [];
    for (const row of data as { id: string; inquiry_type: string; created_at: string; source_url: string | null; form_data: Record<string, unknown> | null }[]) {
      const source = parseLeadSource(row.form_data?.sourceUrl) || parseLeadSource(row.source_url);
      if (source) items.push({ inquiryId: row.id, inquiryType: row.inquiry_type, createdAt: row.created_at, source, landing: null });
    }

    const landingIds = Array.from(new Set(items.map((i) => i.source.landingVisitorId).filter((v): v is string => !!v)));
    if (landingIds.length) {
      const { data: visits } = await admin
        .from("landing_visitors")
        .select("id, first_seen_at, utm_source, utm_campaign, utm_content")
        .in("id", landingIds);
      const byId = new Map((visits || []).map((v) => [v.id as string, v]));
      for (const item of items) {
        const v = item.source.landingVisitorId ? byId.get(item.source.landingVisitorId) : undefined;
        if (v) item.landing = { firstSeenAt: v.first_seen_at, utmSource: v.utm_source, utmCampaign: v.utm_campaign, utmContent: v.utm_content };
      }
    }
    return items;
  } catch {
    return [];
  }
}
