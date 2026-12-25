import type { AnalyticsDashboard } from "../../../../lib/analytics/dashboard";
import { formatMoney } from "../../../../lib/analytics/dashboardMath";
import { BarChartIcon } from "./DashboardIcons";

const Unavailable = () => <span className="adash-muted">Unavailable</span>;

/**
 * Campaigns that brought ad-attributable leads or have spend recorded under
 * their name. On phones each row becomes a small card (CSS, via data-label).
 */
export default function CampaignPerformanceCard({ campaigns, unassignedSpendCents }: Pick<AnalyticsDashboard, "campaigns" | "unassignedSpendCents">) {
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
              <tr key={c.name}>
                <td data-label="Campaign" className="adash-table-name">{c.name}</td>
                <td data-label="Spend">{c.spendCents === null ? <Unavailable /> : formatMoney(c.spendCents)}</td>
                <td data-label="Leads">{c.leads}</td>
                <td data-label="Cost per Lead">{c.costPerLeadCents === null ? <Unavailable /> : formatMoney(c.costPerLeadCents)}</td>
                <td data-label="Status">
                  {c.status === "unverified" ? (
                    <span className="adash-status adash-status--unverified" title="Campaign status will show once Meta Ads is connected">Not verified</span>
                  ) : (
                    <span className={`adash-status adash-status--${c.status}`}>{c.status === "active" ? "Active" : "Paused"}</span>
                  )}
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
        Leads count people whose form came from an ad (UTM or Facebook click). Spend comes from Business Dashboard → Ad Spend entries whose
        Campaign matches the ad&apos;s campaign name. Status is shown only when verified by Meta Ads.
      </p>
    </section>
  );
}
