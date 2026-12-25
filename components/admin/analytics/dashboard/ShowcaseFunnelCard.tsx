import type { AnalyticsDashboard } from "../../../../lib/analytics/dashboard";
import BarRows from "./BarRows";
import { PlayBoxIcon } from "./DashboardIcons";

/**
 * Visitors -> Registered -> Attended -> Purchased. Attendance shows "Not
 * tracked" until real Zoom attendance data exists; visitors are flagged
 * "Incomplete" for periods when landing-page tracking was off.
 */
export default function ShowcaseFunnelCard({ funnel, visitorsIncomplete }: Pick<AnalyticsDashboard, "funnel" | "visitorsIncomplete">) {
  return (
    <section className="adash-card">
      <h2 className="adash-card-title">
        <span className="adash-card-icon"><PlayBoxIcon /></span>
        Showcase Funnel
      </h2>
      <BarRows
        rows={[
          {
            label: "Visitors",
            value: funnel.visitors,
            color: "#e3241b",
            title: "Unique visitors to the Pick Your Puppy Live landing page",
            flag: visitorsIncomplete ? "Incomplete" : undefined,
          },
          { label: "Registered", value: funnel.registered, color: "#f2ad24", title: "Pick Your Puppy Live registrations" },
          { label: "Attended", value: funnel.attended, color: "#a34df0", title: "From Zoom attendance - not connected yet" },
          { label: "Purchased", value: funnel.purchased, color: "#2fbf3a", title: "Registrants from this period who have since bought a puppy" },
        ]}
      />
      {visitorsIncomplete && <VisitorGapNote />}
    </section>
  );
}

/** Shown wherever landing-page visitor counts cover the tracking gap. */
export function VisitorGapNote() {
  return (
    <p className="adash-warning">
      Visitor counts are incomplete for this period: landing-page tracking was off from Dec 2 until it was restored on Dec 25, 2026.
      Registrations and sales are unaffected.
    </p>
  );
}
