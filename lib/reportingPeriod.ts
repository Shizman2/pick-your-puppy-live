/**
 * Comeback reporting start (owner's decision, 2026-12-25): both the
 * Analytics Dashboard and the Business Dashboard report only activity from
 * December 24, 2026 onward - ad spend, visitors, leads, registrations,
 * sales, revenue and profit. Every period on either dashboard starts no
 * earlier than this, and there are no previous-period comparisons.
 * Historical records stay in the database untouched; they're just outside
 * the reporting period. Pure - safe in client components.
 */

/** Midnight Dec 24, 2026 in the business time zone (America/New_York, UTC-5 in December). */
export const REPORTING_START = new Date("2026-12-24T05:00:00.000Z");
/** The same day as a business-local calendar date (for date-typed columns such as ad spend). */
export const REPORTING_START_DATE = "2026-12-24";
export const REPORTING_START_LABEL = "Dec 24, 2026";
export const SINCE_REPORTING_START_LABEL = `Since ${REPORTING_START_LABEL}`;

/** A period start, moved forward to the reporting start if it's earlier. */
export function clampToReportingStart(start: Date): Date {
  return start.getTime() < REPORTING_START.getTime() ? new Date(REPORTING_START.getTime()) : start;
}

/** True when a period's requested start was earlier than the reporting start (so it was shortened). */
export function startsBeforeReporting(start: Date): boolean {
  return start.getTime() < REPORTING_START.getTime();
}
