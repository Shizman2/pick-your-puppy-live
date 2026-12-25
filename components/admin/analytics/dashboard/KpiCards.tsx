import Link from "next/link";
import type { AnalyticsDashboard } from "../../../../lib/analytics/dashboard";
import { formatMoney } from "../../../../lib/analytics/dashboardMath";
import { ClipboardCheckIcon, DollarIcon, MegaphoneIcon, PeopleIcon } from "./DashboardIcons";

/** The four color-coded headline cards. Unknown money values say so instead of showing $0. */
export default function KpiCards({ data }: { data: AnalyticsDashboard }) {
  const revenueUnrecorded = data.puppiesSold > 0 && data.salesRevenueCents === 0;
  return (
    <div className="adash-kpis">
      <div className="adash-kpi adash-kpi--red">
        <span className="adash-kpi-icon"><MegaphoneIcon /></span>
        <div className="adash-kpi-label">Ad Spend</div>
        {data.adSpendCents === null ? (
          <>
            <div className="adash-kpi-value adash-kpi-value--muted">Unavailable</div>
            {data.metaState === "error" ? (
              <span className="adash-pill">Meta Ads unavailable</span>
            ) : (
              <Link href="/admin/dashboard" className="adash-pill">No spend recorded</Link>
            )}
          </>
        ) : (
          <div className="adash-kpi-value">{formatMoney(data.adSpendCents)}</div>
        )}
        {data.adSpendNote && <div className="adash-kpi-note">{data.adSpendNote}</div>}
        {data.adSpendErrorDetail && <div className="adash-kpi-note adash-kpi-note--detail">{data.adSpendErrorDetail}</div>}
      </div>

      <div className="adash-kpi adash-kpi--amber">
        <span className="adash-kpi-icon"><PeopleIcon /></span>
        <div className="adash-kpi-label">New Leads</div>
        <div className="adash-kpi-value">{data.newLeads.toLocaleString("en-US")}</div>
        <span className="adash-pill" title={`${data.adLeads} of these came from ads`}>
          {data.costPerLeadCents === null ? "Cost per lead unavailable" : `${formatMoney(data.costPerLeadCents)} per lead`}
        </span>
      </div>

      <div className="adash-kpi adash-kpi--green">
        <span className="adash-kpi-icon"><ClipboardCheckIcon /></span>
        <div className="adash-kpi-label">Registrations</div>
        <div className="adash-kpi-value">{data.registrations.toLocaleString("en-US")}</div>
        <span className="adash-pill" title={`${data.adRegistrations} of these came from ads`}>
          {data.costPerRegistrationCents === null ? "Cost per registration unavailable" : `${formatMoney(data.costPerRegistrationCents)} per registration`}
        </span>
      </div>

      <div className="adash-kpi adash-kpi--purple">
        <span className="adash-kpi-icon"><DollarIcon /></span>
        <div className="adash-kpi-label">Sales Revenue</div>
        {revenueUnrecorded && data.soldWithoutPrice === data.puppiesSold ? (
          <div className="adash-kpi-value adash-kpi-value--muted">Not recorded</div>
        ) : (
          <div className="adash-kpi-value">{formatMoney(data.salesRevenueCents)}</div>
        )}
        <span className="adash-pill">
          {data.puppiesSold} {data.puppiesSold === 1 ? "puppy" : "puppies"} sold
        </span>
        {data.soldWithoutPrice > 0 && (
          <div className="adash-kpi-note">{data.soldWithoutPrice} without a recorded sale price</div>
        )}
      </div>
    </div>
  );
}
