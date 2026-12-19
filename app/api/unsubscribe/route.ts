import { NextRequest, NextResponse } from "next/server";
import { unsubscribeByToken } from "../../../lib/pypl-invite/supabaseStore";

/**
 * Invitation unsubscribe.
 *   POST ?t=<token>            one-click from the mail app (RFC 8058, List-Unsubscribe-Post)
 *   POST ?t=<token>&from=page  the button on /unsubscribe (redirects back to it)
 *   GET                        never unsubscribes (link scanners); redirects to the page
 * The token is the invitation's random token. "test" and "preview" (sample
 * links in admin previews and test emails) are accepted and change nothing.
 */
export const dynamic = "force-dynamic";

const SAMPLE_TOKENS = new Set(["test", "preview"]);

export async function POST(req: NextRequest) {
  const token = (req.nextUrl.searchParams.get("t") || "").slice(0, 100);
  const fromPage = req.nextUrl.searchParams.get("from") === "page";
  const page = (q: string) => NextResponse.redirect(new URL(`/unsubscribe?${q}`, req.nextUrl.origin), 303);

  if (!token) return fromPage ? page("") : NextResponse.json({ ok: false, error: "missing token" }, { status: 400 });
  try {
    if (!SAMPLE_TOKENS.has(token)) {
      const r = await unsubscribeByToken(token, fromPage ? "link" : "one_click");
      // Unknown token: answer the same way, so tokens can't be probed.
      if (r) console.log(`[pypl-invite] unsubscribed via ${fromPage ? "page" : "one-click"}`);
    }
    return fromPage ? page("done=1") : NextResponse.json({ ok: true });
  } catch (err) {
    console.error(`[pypl-invite] unsubscribe failed: ${err instanceof Error ? err.message : err}`);
    return fromPage ? page(`t=${encodeURIComponent(token)}&error=1`) : NextResponse.json({ ok: false }, { status: 500 });
  }
}

export function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("t") || "";
  return NextResponse.redirect(new URL(`/unsubscribe${token ? `?t=${encodeURIComponent(token)}` : ""}`, req.nextUrl.origin), 303);
}
