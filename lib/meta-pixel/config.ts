// Meta Pixel settings shared by ThePuppyPlugs.com (React, see client.ts)
// and the PickYourPuppyLive.com landing pages (plain HTML, see
// lib/pypl-landing/render.ts). Pure module: safe on server and client.
//
// Browser pixel only. No Conversions API, no advanced matching, no
// Purchase events.

const DEFAULT_META_PIXEL_ID = "2374075143384547";

/**
 * NEXT_PUBLIC_META_PIXEL_ID is optional. Unset: the default ID above.
 * Set to anything that is not a pixel ID (e.g. "off" or empty): the pixel
 * is switched off on both sites at the next deploy.
 */
function resolvePixelId(raw: string | undefined): string | null {
  const value = (raw === undefined ? DEFAULT_META_PIXEL_ID : raw).trim();
  return /^\d{8,20}$/.test(value) ? value : null;
}

export const META_PIXEL_ID: string | null = resolvePixelId(process.env.NEXT_PUBLIC_META_PIXEL_ID);

export const META_PIXEL_SCRIPT_URL = "https://connect.facebook.net/en_US/fbevents.js";

/**
 * Pages that never load the pixel. Admin and the partner portal are
 * private; /show is the registered attendee's waiting room; and pages
 * whose URL carries a personal token (unsubscribe links, Puppy Finder
 * results) stay out because Meta receives the full page URL.
 */
const EXCLUDED_PREFIXES = ["/admin", "/show", "/unsubscribe", "/puppy-finder/results", "/api", "/pypl"];

export function isMetaTrackedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.toLowerCase();
  const under = (prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
  if (EXCLUDED_PREFIXES.some(under)) return false;
  // The partner portal is private; only the public application page is tracked.
  if (under("/partners") && !under("/partners/apply")) return false;
  return true;
}
