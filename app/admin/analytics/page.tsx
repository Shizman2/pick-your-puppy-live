import AdminSidebar from "../../../components/admin/layout/AdminSidebar";
import MetricCard from "../../../components/admin/analytics/MetricCard";
import MostViewedPuppiesCard from "../../../components/admin/analytics/MostViewedPuppiesCard";
import AnalyticsDateFilter from "../../../components/admin/analytics/AnalyticsDateFilter";
import AnalyticsDeviceExclusion from "../../../components/admin/analytics/AnalyticsDeviceExclusion";
import { VisitorsIcon, OnlineNowIcon, LandingPageIcon } from "../../../components/admin/analytics/icons";
import { getTopMetrics, getMostViewedPuppies, getOnlineNow, type DateRangeKey } from "../../../lib/analytics/queries";
import { getAdminUserEmail } from "../../../lib/getAdminUser";
import { getAnalyticsDashboard, type AnalyticsDashboard } from "../../../lib/analytics/dashboard";
import KpiCards from "../../../components/admin/analytics/dashboard/KpiCards";
import ShowcaseFunnelCard from "../../../components/admin/analytics/dashboard/ShowcaseFunnelCard";
import LeadSourcesCard from "../../../components/admin/analytics/dashboard/LeadSourcesCard";
import CampaignPerformanceCard from "../../../components/admin/analytics/dashboard/CampaignPerformanceCard";
import { VisitorGapNote } from "../../../components/admin/analytics/dashboard/ShowcaseFunnelCard";
import { overlapsVisitorTrackingGap } from "../../../lib/analytics/dashboardMath";
import { getDateWindow } from "../../../lib/analytics/queries";
import { getUnreadConversationCount } from "../../../lib/unreadCount";
import { SINCE_REPORTING_START_LABEL } from "../../../lib/reportingPeriod";
import "../../../components/admin/layout/adminShell.css";
import "../../../components/admin/analytics/analytics.css";
import "../../../components/admin/analytics/dashboard/analyticsDashboard.css";

export const dynamic = "force-dynamic";

function parseRange(value: string | undefined): DateRangeKey {
  if (value === "comeback" || value === "today" || value === "7d" || value === "30d") return value;
  return "comeback"; // default: comeback reporting since Dec 24, 2026 (lib/reportingPeriod.ts)
}

/** No previous-period comparisons (comeback reporting) - each card just says which period it covers. */
const PERIOD_LABEL: Record<DateRangeKey, string> = {
  comeback: SINCE_REPORTING_START_LABEL,
  today: "Today",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
};

/**
 * Analytics Dashboard (top, per the approved mockup - see
 * lib/analytics/dashboard.ts for every number's source), then the
 * existing Website Analytics section, unchanged.
 *
 * Website Analytics was deliberately pared down to exactly 4 things, per the approved
 * simplification: Funnel Page Visitors (real GHL /start visitors - see
 * the Pre-Launch Tracking Fix), Website Visitors (real
 * thepuppyplugs.com visitors), Online Now (real, live
 * analytics_sessions.last_activity_at activity - never estimated, never
 * session-substituted), and Puppy Views ranked by puppy. Every other
 * card previously on this page (Sessions/Page Views/CTA Clicks/Leads/
 * Inquiries/Landing Page Views, Traffic Overview, Traffic Sources, CTA
 * Activity, the live Online Now list, Top Pages, Landing Pages,
 * Campaigns, Funnel, Ad Spend, Device Exclusion) was intentionally
 * removed from this page's UI - none of their underlying query
 * functions or components were deleted, so nothing here is lost if a
 * future task wants any of it back. Ad Spend management still lives on
 * the Business Dashboard (see app/admin/dashboard/page.tsx) - it was
 * never only here. Device Exclusion is the one exception restored at
 * the bottom below - it's a privacy control, not a metric, so it isn't
 * part of the "ONLY 4 things" count.
 */
export default async function AnalyticsPage({ searchParams }: { searchParams: { range?: string } }) {
  const range = parseRange(searchParams?.range);

  const [userEmail, unreadMessageCount, metrics, mostViewedPuppies, onlineNow, dashboard] = await Promise.all([
    getAdminUserEmail(),
    getUnreadConversationCount(),
    getTopMetrics(range),
    getMostViewedPuppies(range),
    getOnlineNow(),
    // A dashboard problem must never take down the Website Analytics below it.
    getAnalyticsDashboard(range).catch((err): AnalyticsDashboard | null => {
      console.error("[analytics] dashboard failed:", err instanceof Error ? err.message : err);
      return null;
    }),
  ]);

  // A range reaching back before Dec 24 is shortened to start there - say so.
  const period = getDateWindow(range);
  const periodLabel = period.shortened ? `${PERIOD_LABEL[range]} (from Dec 24, 2026)` : PERIOD_LABEL[range];

  return (
    <AdminSidebar active="analytics" unreadMessageCount={unreadMessageCount} userEmail={userEmail}>
      <div className="analytics-page">
        <div className="analytics-header-row">
          <div>
            <div className="analytics-header-title">Analytics Dashboard</div>
            <div className="analytics-header-sub">Ads, leads, registrations and sales at a glance.</div>
          </div>
          <AnalyticsDateFilter current={range} />
        </div>

        {dashboard ? (
          <div className="adash">
            <KpiCards data={dashboard} />
            <div className="adash-grid">
              <ShowcaseFunnelCard funnel={dashboard.funnel} visitorsIncomplete={dashboard.visitorsIncomplete} />
              <LeadSourcesCard sources={dashboard.leadSources} />
            </div>
            <CampaignPerformanceCard campaigns={dashboard.campaigns} unassignedSpendCents={dashboard.unassignedSpendCents} metaState={dashboard.metaState} />
          </div>
        ) : (
          <div className="adash adash-card">
            <p className="adash-empty">The dashboard couldn&apos;t load right now. Website Analytics below is unaffected.</p>
          </div>
        )}

        <div className="adash-section">
          <h2 className="adash-section-title">Website Analytics</h2>
          <p className="adash-section-sub">See how visitors are finding and using your website.</p>
          {overlapsVisitorTrackingGap(period.start, period.end) ? <VisitorGapNote /> : null}
        </div>

        <div className="analytics-metric-row">
          <MetricCard
            icon={<LandingPageIcon />}
            colorKey="blue"
            value={metrics.landingVisitors.value}
            label="Funnel Page Visitors"
            changePercent={null}
            compareLabel={periodLabel}
          />
          <MetricCard
            icon={<VisitorsIcon />}
            colorKey="teal"
            value={metrics.visitors.value}
            label="Website Visitors"
            changePercent={null}
            compareLabel={periodLabel}
          />
          <MetricCard
            icon={<OnlineNowIcon />}
            colorKey="red"
            value={onlineNow.count}
            label="Online Now"
            changePercent={null}
            compareLabel="Active in last 2 minutes"
          />
        </div>

        <MostViewedPuppiesCard puppies={mostViewedPuppies} />

        <AnalyticsDeviceExclusion />
      </div>
    </AdminSidebar>
  );
}
