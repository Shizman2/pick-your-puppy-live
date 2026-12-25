import type { AnalyticsDashboard } from "../../../../lib/analytics/dashboard";
import { CAMPAIGN_STATUS_LABEL, formatMoney } from "../../../../lib/analytics/dashboardMath";
import { BarChartIcon } from "./DashboardIcons";

const Unavailable = () => <span className="adash-muted">Unavailable</span>;

/**
 * Campaigns that brought ad-attributable leads or have spend recorded under
 * their name. On phones each row becomes a small card (CSS, via data-label).
 */
export default function CampaignPerformanceCard({
  campaigns,
  unassignedSpendCents,
  metaState,
}: Pick<AnalyticsDashboard, "campaigns" | "unassignedSpendCents" | "metaState">) {
  return (
    <section className="adash-card adash-card--wide">
      <h2 className="adash-card-title">
        <span className="adash-card-icon"><BarChartIcon /></span>
        Campaign Performance
      </h2>
      {campaigns.length === 0 && unassignedSpendCents === 0 ? (
        <p className="adash-empty">No ad campaign leads or campaign spend in this period.</p>
      ) : (
        <table className="adash-table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Spend</th>
              <th>Leads</th>
              <th>Cost per Lead</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => (
              <tr key={c.campaignId ?? c.name}>
                <td data-label="Campaign" className="adash-table-name">{c.name}</td>
                <td data-label="Spend">{c.spendCents === null ? <Unavailable /> : formatMoney(c.spendCents)}</td>
                <td data-label="Leads">{c.leads}</td>
                <td data-label="Cost per Lead">{c.costPerLeadCents === null ? <Unavailable /> : formatMoney(c.costPerLeadCents)}</td>
                <td data-label="Status">
                  <span
                    className={`adash-status adash-status--${c.status}`}
                    title={c.status === "unverified" ? "Not confirmed by Meta Ads" : "Status from Meta Ads"}
                  >
                    {CAMPAIGN_STATUS_LABEL[c.status]}
                  </span>
                </td>
              </tr>
            ))}
            {unassignedSpendCents > 0 && (
              <tr>
                <td data-label="Campaign" className="adash-table-name adash-muted">Spend without a campaign</td>
                <td data-label="Spend">{formatMoney(unassignedSpendCents)}</td>
                <td data-label="Leads">—</td>
                <td data-label="Cost per Lead">—</td>
                <td data-label="Status">—</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      <p className="adash-footnote">
        Leads count people whose form came from an ad (UTM or Facebook click), matched to Meta campaigns by campaign ID.{" "}
        {metaState === "connected"
          ? "Spend and status come from Meta Ads automatically; other platforms come from Business Dashboard → Ad Spend entries."
          : metaState === "error"
            ? "Meta Ads couldn't be reached, so spend shows manual Ad Spend entries only and status isn't verified."
            : "Spend comes from Business Dashboard → Ad Spend entries. Status is shown only when verified by Meta Ads."}
      </p>
    </section>
  );
}
