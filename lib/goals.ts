import "server-only";
import { createAdminClient } from "./supabase/admin";
import type { SalesGoalRow, GoalProgress } from "./goalTypes";
import { getPeriodFinancials } from "./businessScorecard";
import { clampToReportingStart } from "./reportingPeriod";

export async function getActiveGoal(): Promise<SalesGoalRow | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("sales_goals")
    .select("*")
    .eq("status", "active")
    .order("start_date", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return null;
  return (data as SalesGoalRow) || null;
}

/**
 * Goal progress counts recorded sales only (a sale record on a puppy
 * marked sold - the Business Dashboard's qualifying sales,
 * getPeriodFinancials), never a puppy merely marked sold.
 *
 * Comeback reporting (lib/reportingPeriod.ts): progress is counted from
 * Dec 24, 2026 or the goal's own start, whichever is later - nothing
 * before Dec 24 counts toward any goal, and pace is worked out over that
 * same shortened period. The goal's saved dates are not changed.
 *
 * Every figure here is recomputed fresh from the goal's saved target
 * and date range - editing the goal (see updateGoal/startNewGoal in
 * app/admin/dashboard/actions.ts) changes what gets calculated without
 * any code change.
 */
export async function getGoalProgress(goal: SalesGoalRow): Promise<GoalProgress> {
  const goalStart = new Date(`${goal.start_date}T00:00:00`);
  // end_date is authoritative when the goal has one; only a goal saved
  // before this field existed falls back to the old duration-based math.
  const endDate = goal.end_date
    ? new Date(`${goal.end_date}T23:59:59`)
    : new Date(goalStart.getTime() + goal.duration_weeks * 7 * 86400000);
  const startDate = clampToReportingStart(goalStart);
  const now = new Date();
  const oneWeekAgo = new Date(now.getTime() - 7 * 86400000);

  const [financials, lastWeek] = await Promise.all([
    getPeriodFinancials(startDate, endDate),
    getPeriodFinancials(clampToReportingStart(oneWeekAgo > startDate ? oneWeekAgo : startDate), now),
  ]);
  const soldInPeriod = financials.puppiesSold;
  const soldThisWeek = lastWeek.puppiesSold;

  const totalDays = Math.max(1, (endDate.getTime() - startDate.getTime()) / 86400000);
  const daysElapsed = Math.min(totalDays, Math.max(0, (now.getTime() - startDate.getTime()) / 86400000));
  const daysLeft = Math.max(0, Math.ceil((endDate.getTime() - now.getTime()) / 86400000));

  const remaining = Math.max(0, goal.target_count - soldInPeriod);
  const weeksRemaining = Math.max(daysLeft / 7, 1 / 7); // never divide by zero on the final day
  const weeklyPaceNeeded = daysLeft > 0 ? Math.round((remaining / weeksRemaining) * 10) / 10 : 0;

  const expectedByNow = goal.target_count * (daysElapsed / totalDays);
  const onPace = soldInPeriod >= expectedByNow * 0.9;

  const percentComplete = goal.target_count > 0 ? Math.min(100, Math.round((soldInPeriod / goal.target_count) * 100)) : 0;

  const revenuePercentComplete =
    goal.revenue_goal_cents && goal.revenue_goal_cents > 0
      ? Math.min(100, Math.round((financials.revenueCents / goal.revenue_goal_cents) * 100))
      : null;
  const profitPercentComplete =
    goal.profit_goal_cents && goal.profit_goal_cents > 0
      ? Math.min(100, Math.round((financials.grossProfitCents / goal.profit_goal_cents) * 100))
      : null;

  // Average Sale/Profit are computed from financials' OWN qualifying-sale
  // totals (sale_price_cents sum, Gross Profit), never from revenueCents
  // (cash collected) or from this function's separately-queried
  // soldInPeriod - per the Job 2 Financial Correction, Average Sale uses
  // completed-sale economics, not payments received, and both numerator
  // and denominator here come from the same transaction set.
  const avgSaleCents =
    financials.puppiesSold > 0 ? Math.round(financials.totalSalePriceCents / financials.puppiesSold) : 0;
  const avgProfitPerPuppyCents =
    financials.puppiesSold > 0 ? Math.round(financials.grossProfitCents / financials.puppiesSold) : 0;

  return {
    goal,
    soldInPeriod,
    soldThisWeek,
    daysLeft,
    weeklyPaceNeeded,
    onPace,
    percentComplete,
    revenueCents: financials.revenueCents,
    profitCents: financials.grossProfitCents,
    revenuePercentComplete,
    profitPercentComplete,
    avgSaleCents,
    avgProfitPerPuppyCents,
  };
}
