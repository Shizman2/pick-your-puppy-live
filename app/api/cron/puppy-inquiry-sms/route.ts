import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runPuppyInquirySmsCycle } from "../../../../lib/puppy-inquiry-sms";

/**
 * Puppy listing inquiries -> Roezan retries, called every 5 minutes by the Netlify
 * scheduled function netlify/functions/puppy-inquiry-sms-cron.mjs. Finds (or
 * creates) the "Puppy Inquiries" list, subscribes consenting inquiries not yet
 * done, sends their one confirmation text, and retries failures.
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
    const summary = await runPuppyInquirySmsCycle({ dryRun });
    return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(`[puppy-inquiry-sms] cycle failed: ${message}`);
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
