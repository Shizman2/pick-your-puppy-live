import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { runInviteQueue } from "../../../../lib/pypl-invite";

/**
 * Invite to Showcase: sends invitations still waiting (they didn't fit in
 * today's room, or the admin's send ran out of time) and retries failures.
 * Called every 5 minutes by netlify/functions/pypl-invite-cron.mjs.
 * Never creates invitations: only an admin does that.
 *
 * POST, Authorization: Bearer <CRON_SECRET>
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
  try {
    const summary = await runInviteQueue();
    return NextResponse.json(summary, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : "unknown error";
    console.error(`[pypl-invite] queue pass failed: ${message}`);
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
