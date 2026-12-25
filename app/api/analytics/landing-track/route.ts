import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "../../../../lib/supabase/admin";
import { isNonProductionEnvironmentServer } from "../../../../lib/analytics/environment";
import { isLikelyBot } from "../../../../lib/analytics/botDetection";
import { LANDING_ALLOWED_ORIGINS, LANDING_TEST_ID_PREFIX, MAX_LANDING_VISITOR_ID_LENGTH } from "../../../../lib/analytics/constants";
import { claimVisitorAlert, notifyOwner } from "../../../../lib/ownerNotifications";
import {
  buildFunnelVisitorNotification,
  FUNNEL_ALERT_WINDOW_MS,
  funnelAlertWindowStart,
  isFirstVisitorInWindow,
} from "../../../../lib/adminNotifications";

export const dynamic = "force-dynamic";

type AdminClient = ReturnType<typeof createAdminClient>;

/**
 * Visitor alerts: at most one per 15 minutes. Every visitor is still
 * recorded; only the push is limited. Returns null when this visitor
 * shouldn't alert.
 *
 * Strict cooldown (migration 049): the first new visitor after 15 quiet
 * minutes claims the alert immediately (compare-and-set in
 * owner_notification_state, so concurrent instances can't both send); the
 * alert counts the visitors held back since the previous one.
 *
 * Without migration 049: one per clock quarter-hour (:00, :15, :30, :45) -
 * the first new visitor of a window alerts, decided from landing_visitors.
 */
async function funnelVisitorAlertFor(
  admin: AdminClient,
  visitorId: string,
  nowIso: string,
  utmSource: string | null,
  utmCampaign: string | null
) {
  const notTest = `${LANDING_TEST_ID_PREFIX}%`;

  const claim = await claimVisitorAlert(nowIso);
  if (claim.status === "cooldown") return null;
  if (claim.status === "claimed") {
    // Visitors held back since the previous alert (they all arrived within
    // its 15 minutes, so the window bound only matters for the very first).
    const fifteenAgo = Date.parse(nowIso) - FUNNEL_ALERT_WINDOW_MS;
    const since = new Date(Math.max(Date.parse(claim.previousSentAt), fifteenAgo)).toISOString();
    const { count } = await admin
      .from("landing_visitors")
      .select("id", { count: "exact", head: true })
      .gte("first_seen_at", since)
      .lt("first_seen_at", nowIso)
      .not("id", "like", notTest);
    return buildFunnelVisitorNotification({ utmSource, utmCampaign, otherRecentVisitors: count ?? 0, sinceLastAlert: true, windowStart: nowIso });
  }

  const windowStart = funnelAlertWindowStart(nowIso);

  const { data: earliest, error } = await admin
    .from("landing_visitors")
    .select("id")
    .gte("first_seen_at", windowStart)
    .not("id", "like", notTest)
    .order("first_seen_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();
  // On a failed lookup, alert rather than risk missing the visitor.
  if (error) console.error("[analytics] funnel visitor alert window lookup failed:", error.message);
  if (!error && !isFirstVisitorInWindow(earliest, visitorId)) return null;

  const { count } = await admin
    .from("landing_visitors")
    .select("id", { count: "exact", head: true })
    .gte("first_seen_at", new Date(Date.parse(nowIso) - FUNNEL_ALERT_WINDOW_MS).toISOString())
    .lt("first_seen_at", nowIso)
    .not("id", "like", notTest);

  return buildFunnelVisitorNotification({ utmSource, utmCampaign, otherRecentVisitors: count ?? 0, windowStart });
}

/**
 * Cross-origin receiver for the GHL /start landing page
 * (pickyourpuppylive.com) - every other analytics endpoint on this site
 * is same-origin only, so this is the one place that needs real CORS
 * handling. Only the exact allowlisted origin(s) get an
 * Access-Control-Allow-Origin header at all; an unrecognized Origin gets
 * neither CORS headers nor a database write - this endpoint is public,
 * so Origin-checking is the only gate it has.
 */
function corsHeadersFor(origin: string | null): HeadersInit | undefined {
  if (!origin || !LANDING_ALLOWED_ORIGINS.includes(origin)) return undefined;
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

export async function OPTIONS(request: NextRequest) {
  const headers = corsHeadersFor(request.headers.get("origin"));
  return new NextResponse(null, { status: 204, headers });
}

/**
 * Fired once per /start page load by the GHL tracking snippet. Always
 * returns 204 with no body (same "never reveal which case happened"
 * posture as /api/analytics/track) - the exceptions are an unrecognized
 * Origin, which gets no CORS headers at all so the calling page can
 * never read the response either way.
 */
export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  const headers = corsHeadersFor(origin);

  if (!headers) {
    return new NextResponse(null, { status: 204 });
  }

  if (isNonProductionEnvironmentServer(request.headers.get("host"))) {
    return new NextResponse(null, { status: 204, headers });
  }
  if (isLikelyBot(request.headers.get("user-agent"))) {
    return new NextResponse(null, { status: 204, headers });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return new NextResponse(null, { status: 204, headers });
  }

  const landingVisitorId = typeof body.landingVisitorId === "string" ? body.landingVisitorId.trim() : "";
  if (!landingVisitorId || landingVisitorId.length > MAX_LANDING_VISITOR_ID_LENGTH) {
    return new NextResponse(null, { status: 204, headers });
  }

  const landingSessionId =
    typeof body.landingSessionId === "string" ? body.landingSessionId.trim().slice(0, 128) || null : null;
  const path = typeof body.path === "string" && body.path.trim() ? body.path.trim().slice(0, 200) : "/start";
  const utmSource = typeof body.utmSource === "string" ? body.utmSource.slice(0, 200) : null;
  const utmMedium = typeof body.utmMedium === "string" ? body.utmMedium.slice(0, 200) : null;
  const utmCampaign = typeof body.utmCampaign === "string" ? body.utmCampaign.slice(0, 200) : null;
  const utmContent = typeof body.utmContent === "string" ? body.utmContent.slice(0, 200) : null;
  const utmTerm = typeof body.utmTerm === "string" ? body.utmTerm.slice(0, 200) : null;
  const fbclid = typeof body.fbclid === "string" ? body.fbclid.slice(0, 200) : null;

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  // Insert-first, not select-then-insert: two near-simultaneous requests
  // for the SAME brand-new landing visitor id (e.g. the tracking beacon
  // firing twice, or a retry) must never both decide "this is new" - the
  // unique constraint on landing_visitors.id is what actually serializes
  // that decision. Whichever request's insert succeeds is the one true
  // "new visitor" (and the only one that may trigger a push below); the
  // other gets a 23505 (unique_violation) and falls back to a normal
  // last_seen_at update, exactly like any other returning visitor. A
  // select-then-insert here would have a race window where both requests
  // see "no existing row" and both insert - impossible with this
  // ordering. utm_*/fbclid stay first-touch-only either way: they're
  // only ever written in the insert branch, never the update branch -
  // see the schema comment in supabase/031_landing_page_attribution.sql.
  const { error: insertError } = await admin.from("landing_visitors").insert({
    id: landingVisitorId,
    first_seen_at: nowIso,
    last_seen_at: nowIso,
    utm_source: utmSource,
    utm_medium: utmMedium,
    utm_campaign: utmCampaign,
    utm_content: utmContent,
    utm_term: utmTerm,
    fbclid,
  });

  let isNewUniqueVisitor = false;

  if (!insertError) {
    isNewUniqueVisitor = true;
  } else if (insertError.code === "23505") {
    // Already exists - a genuine returning visit, or the losing side of
    // the race above. Either way, never a reason to notify again.
    const { error: updateError } = await admin.from("landing_visitors").update({ last_seen_at: nowIso }).eq("id", landingVisitorId);
    if (updateError) console.error("[analytics] failed to update landing_visitors.last_seen_at:", updateError.message);
  } else {
    console.error("[analytics] failed to insert landing_visitors:", insertError.message, insertError.details || "");
    return new NextResponse(null, { status: 204, headers });
  }

  const { error: eventError } = await admin.from("landing_page_events").insert({
    landing_visitor_id: landingVisitorId,
    landing_session_id: landingSessionId,
    path,
    occurred_at: nowIso,
  });
  if (eventError) {
    console.error("[analytics] failed to insert landing_page_events:", eventError.message, eventError.details || "");
  }

  // Admin push notification - only ever for a unique landing visitor
  // (only on the branch that just inserted a brand-new row above), never
  // on a repeat page view, refresh, or losing race; and of those, at most
  // one per 15 minutes (see funnelVisitorAlertFor). Never
  // allowed to affect this response either way - tracking has already
  // fully succeeded by this point regardless of whether the push does.
  // Skipped for ?pp_test=1 verification visits (id prefixed "test_" -
  // see the GHL snippet) for the same reason those are excluded from
  // every Funnel Page Visitors count: verifying the live script should
  // never alert a real admin.
  if (isNewUniqueVisitor && !landingVisitorId.startsWith(LANDING_TEST_ID_PREFIX)) {
    try {
      const notification = await funnelVisitorAlertFor(admin, landingVisitorId, nowIso, utmSource, utmCampaign);
      if (notification) {
        await notifyOwner({ eventType: "funnel_visitor", eventKey: `visitor:${landingVisitorId}`, payload: notification });
      }
    } catch (err) {
      console.error("[analytics] funnel visitor push failed:", err);
    }
  }

  return new NextResponse(null, { status: 204, headers });
}
