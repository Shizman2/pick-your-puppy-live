/**
 * Where a lead came from, read from data already stored with each website
 * inquiry: form_data.sourceUrl is the full address of the form page. On the
 * Pick Your Puppy Live path that address carries the ad's UTM parameters
 * and fbclid (forwarded by lib/meta-pixel/landing.ts) and, since the
 * webinar page's visitor tracking, pp_lv - the landing visitor id that
 * links to landing_visitors (first visit time + first-touch campaign).
 * Pure: no I/O. Nothing here changes how inquiries are saved.
 */
export type LeadSource = {
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  /** utm_id - on Meta ads this is the campaign ID ({{campaign.id}}). */
  utmId: string | null;
  /** fbclid present: arrived from a Facebook/Instagram click (ad or post). */
  facebookClick: boolean;
  /** Landing visitor id (pp_lv), excluding ?pp_test=1 test ids. */
  landingVisitorId: string | null;
};

const clean = (v: string | null, max = 120): string | null => {
  const t = (v || "").replace(/[\r\n\t]+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};

export function parseLeadSource(sourceUrl: unknown): LeadSource | null {
  if (typeof sourceUrl !== "string" || !sourceUrl) return null;
  let params: URLSearchParams;
  try {
    params = new URL(sourceUrl).searchParams;
  } catch {
    return null;
  }
  const lv = clean(params.get("pp_lv"), 128);
  const source: LeadSource = {
    utmSource: clean(params.get("utm_source")),
    utmMedium: clean(params.get("utm_medium")),
    utmCampaign: clean(params.get("utm_campaign")),
    utmContent: clean(params.get("utm_content")),
    utmTerm: clean(params.get("utm_term")),
    utmId: clean(params.get("utm_id"), 40),
    facebookClick: !!clean(params.get("fbclid")),
    landingVisitorId: lv && !lv.startsWith("test_") ? lv : null,
  };
  const hasAny =
    source.utmSource || source.utmMedium || source.utmCampaign || source.utmContent || source.utmTerm || source.utmId || source.facebookClick || source.landingVisitorId;
  return hasAny ? source : null;
}

/** Short label for a notification, e.g. "facebook · pypl-jan", or "Facebook click"; null when unknown. */
export function leadSourceLabel(source: LeadSource | null): string | null {
  if (!source) return null;
  const parts = [source.utmSource, source.utmCampaign].filter(Boolean);
  if (parts.length) return parts.join(" · ");
  return source.facebookClick ? "Facebook click" : null;
}
