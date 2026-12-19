import { NextRequest, NextResponse } from "next/server";
import { handleRoezanWebhook } from "../../../../lib/roezan-keyword";
import { MAX_BODY_BYTES } from "../../../../lib/roezan-keyword/webhook";

/**
 * Roezan message.receive webhook: records PUPPY keyword texts as CRM leads
 * (see lib/roezan-keyword). Requests must carry a valid
 * X-Roezan-Signature for ROEZAN_WEBHOOK_SECRET. Never sends a message.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function POST(req: NextRequest) {
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > MAX_BODY_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });
  // The signature covers the exact raw body, so read it as text before any parsing.
  const raw = await req.text();
  const r = await handleRoezanWebhook(raw, req.headers.get("x-roezan-signature"));
  return NextResponse.json(r.body, { status: r.status, headers: { "Cache-Control": "no-store" } });
}
