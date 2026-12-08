import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runPyplEmailCycle } from "../../../../lib/pypl-email";

/**
 * Pick Your Puppy Live email scheduler, called every 5 minutes by the
 * Netlify scheduled function netlify/functions/pypl-email-cron.mjs.
 *
 * POST, Authorization: Bearer <CRON_SECRET>
 *   ?dryRun=1          report what is due without sending or writing anything
 *   ?dryRun=1&at=ISO   same, as if it were that time (only allowed with dryRun)
 */
export const dynamic = "force-dynamic";
// Event/registration reads must never come from Next's fetch cache.
export const fetchCache = "force-no-store";

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = req.headers.get("authorization") || "";
  const a = Buffer.from(given);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
  const at = req.nextUrl.searchParams.get("at");
  let now = new Date();
  if (at) {
    if (!dryRun) return NextResponse.json({ error: "'at' is only allowed with dryRun=1" }, { status: 400 });
    now = new Date(at);
    if (Number.isNaN(now.getTime())) return NextResponse.json({ error: "Invalid 'at'" }, { status: 400 });
  }

  try {
    const summary = await runPyplEmailCycle({ now, dryRun });
    return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(`[pypl-email] cycle failed: ${message}`);
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
