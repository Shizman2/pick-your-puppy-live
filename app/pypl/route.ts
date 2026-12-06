import { getHomepageEventData } from "../../lib/public-data/homepage";
import { renderWebinarPage } from "../../lib/pypl-landing/render";

/**
 * Pick Your Puppy Live webinar landing page (recovered from GHL), served as
 * a standalone document. The date and countdown come from the events
 * record, read on every request so event edits show up immediately
 * without a deploy. fetchCache is needed too: in Next 14, force-dynamic
 * alone still lets the Supabase read be cached indefinitely.
 */
export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";

export async function GET() {
  let showAt: string | null = null;
  try {
    showAt = (await getHomepageEventData()).showAt;
  } catch {
    // Fall back to the page's original date rather than failing the page.
  }
  return new Response(renderWebinarPage(showAt), {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
