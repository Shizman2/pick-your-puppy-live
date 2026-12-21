import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runMarketingSmsCycle } from "../../../../lib/marketing-sms";

/**
 * Offers & Puppy Updates -> Roezan, called every 5 minutes by the Netlify
 * scheduled function netlify/functions/marketing-sms-cron.mjs. Finds (or
 * creates) the "Puppy Plugs Marketing" list, subscribes consenting customers
 * from any form not yet done, sends their one marketing opt-in confirmation,
 * and retries failures. Sends no promotional texts.
 *
 * POST, Authorization: Bearer <CRON_SECRET>
 *   ?dryRun=1   report what would be sent, without writing anything; only reads
 *               Roezan's lists (GET lists)
 */
export const dynamic = "force-dynamic";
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
  try {
    const summary = await runMarketingSmsCycle({ dryRun });
    return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(`[marketing-sms] cycle failed: ${message}`);
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
