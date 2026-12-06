import { getHomepageEventData } from "../../lib/public-data/homepage";
import { renderWebinarPage } from "../../lib/pypl-landing/render";

/**
 * Pick Your Puppy Live webinar landing page (recovered from GHL), served as
 * a standalone document. The date and countdown come from the events
 * record, refreshed at most once a minute like the homepage countdown.
 */
export const revalidate = 60;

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
