import { barPercent } from "../../../../lib/analytics/dashboardMath";

export type BarRow = { label: string; value: number | null; color: string; emptyText?: string; title?: string; flag?: string };

/** Horizontal bar rows (label, bar, number) scaled to the largest value. null = not tracked. */
export default function BarRows({ rows }: { rows: BarRow[] }) {
  const max = Math.max(0, ...rows.map((r) => r.value ?? 0));
  return (
    <div className="adash-bars">
      {rows.map((r) => (
        <div className="adash-bar-row" key={r.label} title={r.title}>
          <span className="adash-bar-label">{r.label}</span>
          <span className="adash-bar-track">
            {r.value !== null && <span className="adash-bar-fill" style={{ width: `${barPercent(r.value, max)}%`, background: r.color }} />}
          </span>
          {r.value === null ? (
            <span className="adash-bar-value adash-bar-value--muted">{r.emptyText || "Not tracked"}</span>
          ) : (
            <span className="adash-bar-value">
              {r.value.toLocaleString("en-US")}
              {r.flag && <span className="adash-flag">{r.flag}</span>}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
