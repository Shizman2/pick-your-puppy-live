/**
 * Comeback reporting: every dashboard period starts no earlier than
 * Dec 24, 2026 (New York midnight), with no previous-period comparison.
 * Run: node --import ./scripts/ts-test-loader.mjs --test lib/reportingPeriod.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

// next/cache only works inside Next: pass-through here.
(nodeModule as any).registerHooks({
  resolve(specifier: string, context: unknown, nextResolve: (s: string, c: unknown) => unknown) {
    if (specifier === "next/cache") return { url: "data:text/javascript,export const unstable_cache = (fn) => fn;", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const { REPORTING_START, clampToReportingStart, startsBeforeReporting } = await import("./reportingPeriod");
const { getDateWindow } = await import("./analytics/queries");
const { resolveDashboardPeriod } = await import("./businessScorecard");

describe("reporting start", () => {
  it("is midnight Dec 24, 2026 in New York", () => {
    assert.equal(REPORTING_START.toISOString(), "2026-12-24T05:00:00.000Z");
  });

  it("clamps earlier starts, leaves later ones alone", () => {
    assert.equal(clampToReportingStart(new Date("2026-10-03T04:00:00Z")).toISOString(), REPORTING_START.toISOString());
    const later = new Date("2026-12-25T05:00:00Z");
    assert.equal(clampToReportingStart(later), later);
    assert.equal(startsBeforeReporting(new Date("2026-12-24T04:59:59Z")), true);
    assert.equal(startsBeforeReporting(REPORTING_START), false);
  });
});

describe("Analytics date windows", () => {
  it("default 'comeback' starts Dec 24 and ends now", () => {
    const w = getDateWindow("comeback");
    assert.equal(w.start.toISOString(), REPORTING_START.toISOString());
    assert.ok(Math.abs(w.end.getTime() - Date.now()) < 5000);
    assert.equal(w.shortened, false);
  });

  it("no range reaches before Dec 24, and there is no comparison window", () => {
    for (const r of ["comeback", "today", "7d", "30d"] as const) {
      const w = getDateWindow(r);
      assert.ok(w.start.getTime() >= REPORTING_START.getTime(), r);
      assert.equal(w.prevStart.getTime(), w.prevEnd.getTime(), `${r}: empty comparison window`);
    }
    // While it's still within 30 days of Dec 24, "Last 30 days" is shortened and says so.
    if (Date.now() < REPORTING_START.getTime() + 29 * 864e5) assert.equal(getDateWindow("30d").shortened, true);
  });
});

describe("Business Dashboard periods", () => {
  const goal: any = { start_date: "2026-10-03", end_date: "2026-12-31", status: "active", target_count: 25 };

  it("'comeback' is labelled and starts Dec 24", () => {
    const p = resolveDashboardPeriod("comeback", goal);
    assert.equal(p.start.toISOString(), REPORTING_START.toISOString());
    assert.equal(p.label, "Since Dec 24, 2026");
  });

  it("goal and rolling periods never start before Dec 24", () => {
    for (const k of ["goal", "7d", "30d", "90d"] as const) {
      const p = resolveDashboardPeriod(k, goal);
      assert.ok(p.start.getTime() >= REPORTING_START.getTime(), k);
    }
    assert.match(resolveDashboardPeriod("goal", goal).label, /^Dec 24, 2026 – Dec 31, 2026$/);
    if (Date.now() < REPORTING_START.getTime() + 89 * 864e5) assert.equal(resolveDashboardPeriod("90d", goal).label, "Last 90 Days (from Dec 24, 2026)");
  });
});
