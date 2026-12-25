import type { AnalyticsDashboard } from "../../../../lib/analytics/dashboard";
import BarRows from "./BarRows";
import { LayersIcon } from "./DashboardIcons";

const COLORS = ["#e3241b", "#f2ad24", "#a34df0", "#2fbf3a", "#1b7bff", "#14b8a6"];

/** Leads by where they came in: forms by type, plus PUPPY text leads. */
export default function LeadSourcesCard({ sources }: { sources: AnalyticsDashboard["leadSources"] }) {
  return (
    <section className="adash-card">
      <h2 className="adash-card-title">
        <span className="adash-card-icon"><LayersIcon /></span>
        Lead Sources
      </h2>
      <BarRows rows={sources.map((s, i) => ({ label: s.label, value: s.count, color: COLORS[i % COLORS.length] }))} />
    </section>
  );
}
