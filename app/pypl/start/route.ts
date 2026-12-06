import { renderStartPage } from "../../../lib/pypl-landing/render";

/** "/start" evergreen sales page (recovered from GHL), served as a standalone document. */
export const dynamic = "force-static";

export function GET() {
  return new Response(renderStartPage(), {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
