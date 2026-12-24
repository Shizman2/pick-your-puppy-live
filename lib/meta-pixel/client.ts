// Meta Pixel for ThePuppyPlugs.com. Client-safe plain functions (no
// "use client" needed), called from components/public/MetaPixel.tsx,
// MetaViewContent.tsx and the inquiry forms' success branches.
//
// Every function here is best-effort: it never throws, never awaits and
// never changes what the page does. If the pixel is blocked, switched off
// or fails to load, the site behaves exactly as before.
//
// The pixel is not loaded at all when:
//   - the host is not production (localhost, *.netlify.app previews), the
//     same rule as the first-party analytics (lib/analytics/environment.ts)
//   - this device is excluded from analytics (admin setting, same cookie
//     as lib/analytics/trackClient.ts)
//   - the browser sends Global Privacy Control (an opt-out of sharing)
//   - the page is excluded (see isMetaTrackedPath in config.ts)
//
// Only event names and non-personal details are ever passed to fbq: no
// names, emails, phone numbers or form contents. Automatic configuration
// is turned off so the pixel does not scrape buttons or form fields.

import { META_PIXEL_ID, META_PIXEL_SCRIPT_URL, isMetaTrackedPath } from "./config";
import { isNonProductionEnvironmentClient } from "../analytics/environment";
import { isDeviceExcluded } from "../analytics/trackClient";

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue?: unknown[];
  push?: unknown;
  loaded?: boolean;
  version?: string;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
    __tppMetaPixelReady?: boolean;
  }
  interface Navigator {
    globalPrivacyControl?: boolean;
  }
}

export function isMetaPixelAllowed(): boolean {
  try {
    if (typeof window === "undefined" || !META_PIXEL_ID) return false;
    if (isNonProductionEnvironmentClient()) return false;
    if (isDeviceExcluded()) return false;
    if (window.navigator.globalPrivacyControl === true) return false;
    return isMetaTrackedPath(window.location.pathname);
  } catch {
    return false;
  }
}

/**
 * Meta's standard base code, run at most once per page load. Returns the
 * fbq function, or null when the pixel must not run here.
 */
function ensurePixel(): Fbq | null {
  if (!isMetaPixelAllowed()) return null;
  try {
    if (!window.fbq) {
      const n = function (...args: unknown[]) {
        if (n.callMethod) n.callMethod(...args);
        else n.queue!.push(args);
      } as Fbq;
      n.push = n;
      n.loaded = true;
      n.version = "2.0";
      n.queue = [];
      window.fbq = n;
      if (!window._fbq) window._fbq = n;
      const script = document.createElement("script");
      script.async = true;
      script.src = META_PIXEL_SCRIPT_URL;
      document.head.appendChild(script);
    }
    if (!window.__tppMetaPixelReady) {
      window.__tppMetaPixelReady = true;
      window.fbq("set", "autoConfig", false, META_PIXEL_ID);
      window.fbq("init", META_PIXEL_ID);
    }
    return window.fbq;
  } catch {
    return null;
  }
}

let lastPageViewPath: string | null = null;
let pageViewSeq = 0;

/**
 * One PageView per route. Called by MetaPixel on every pathname change;
 * the same path twice in a row (e.g. a React re-mount) is ignored.
 */
export function metaPageView(pathname: string): void {
  if (pathname === lastPageViewPath) return;
  lastPageViewPath = pathname;
  pageViewSeq += 1;
  const fbq = ensurePixel();
  if (!fbq) return;
  try {
    fbq("track", "PageView");
  } catch {
    // ignore
  }
}

function newEventId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `${prefix}-${crypto.randomUUID()}`;
    }
  } catch {
    // fall through
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

const CONVERSION_STORE_KEY = "tpp_meta_conversions";
const firedThisPage = new Set<string>();

/**
 * True the first time a conversion key is seen in this browser within the
 * window; false for a repeat. Falls back to once per page load when
 * localStorage is unavailable.
 */
function claimConversion(key: string, windowMs: number): boolean {
  if (firedThisPage.has(key)) return false;
  firedThisPage.add(key);
  try {
    const now = Date.now();
    const raw = window.localStorage.getItem(CONVERSION_STORE_KEY);
    const store: Record<string, number> = raw ? JSON.parse(raw) : {};
    const seen = store[key];
    if (typeof seen === "number" && now - seen < windowMs) return false;
    store[key] = now;
    // Drop entries older than 30 days so the record stays small.
    for (const k of Object.keys(store)) {
      if (typeof store[k] !== "number" || now - store[k] > 30 * 24 * 60 * 60 * 1000) delete store[k];
    }
    window.localStorage.setItem(CONVERSION_STORE_KEY, JSON.stringify(store));
  } catch {
    // Storage unavailable: the in-memory guard above still applies.
  }
  return true;
}

/**
 * True only for a real, saved inquiry: an OK response from /api/inquire
 * whose body carries the fields the route returns after saving. The
 * honeypot's silent fake success ({ success: true } alone) and every
 * error response are rejected, so neither is counted as a conversion.
 */
export function isServerConfirmedInquiry(res: { ok: boolean }, data: unknown): boolean {
  if (!res.ok || !data || typeof data !== "object") return false;
  const body = data as { success?: unknown; isNewContact?: unknown };
  return body.success === true && typeof body.isNewContact === "boolean";
}

const DAY_MS = 24 * 60 * 60 * 1000;

function readConversionStore(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(CONVERSION_STORE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Calls back once Meta's own script has loaded (it sets fbq.callMethod),
 * which is when queued events are actually sent. Gives up after
 * `timeoutMs` - e.g. when the script is blocked - without calling back.
 */
function whenMetaScriptLoaded(fbq: Fbq, onLoaded: () => void, timeoutMs = 15000): void {
  if (fbq.callMethod) {
    onLoaded();
    return;
  }
  const started = Date.now();
  const timer = window.setInterval(() => {
    try {
      if (fbq.callMethod) {
        window.clearInterval(timer);
        onLoaded();
      } else if (Date.now() - started > timeoutMs) {
        window.clearInterval(timer);
      }
    } catch {
      window.clearInterval(timer);
    }
  }, 200);
}

/**
 * CompleteRegistration for one saved Pick Your Puppy Live registration.
 *
 * Deduplicated by the registration itself: `conversionId` is the server's
 * one-way hash of the saved registration (see app/api/inquire/route.ts).
 * It is also sent as Meta's eventID, so Meta drops any repeat. A new
 * registration always has a new id and is always counted; the same one is
 * never counted twice.
 *
 * Nothing is recorded as tracked when the pixel is off (excluded device,
 * GPC, non-production host), and the stored record is written only after
 * Meta's script has loaded and taken the event - so a blocked or failed
 * pixel never marks a registration as tracked.
 */
export function metaTrackPyplRegistration(conversionId: string | null | undefined): void {
  const fbq = ensurePixel();
  if (!fbq) return;
  const id = typeof conversionId === "string" && /^[a-f0-9]{16,64}$/.test(conversionId) ? conversionId : null;
  const key = id ? `pypl_registration:${id}` : null;
  if (key) {
    if (firedThisPage.has(key) || typeof readConversionStore()[key] === "number") return;
    firedThisPage.add(key);
  }
  try {
    fbq(
      "track",
      "CompleteRegistration",
      { content_name: "Pick Your Puppy Live", content_category: "pypl_registration", status: true },
      { eventID: id ? `pypl-reg-${id}` : newEventId("pypl-reg") }
    );
  } catch {
    if (key) firedThisPage.delete(key);
    return;
  }
  if (!key) return;
  whenMetaScriptLoaded(fbq, () => {
    try {
      const now = Date.now();
      const store = readConversionStore();
      store[key] = now;
      for (const k of Object.keys(store)) {
        if (typeof store[k] !== "number" || now - store[k] > 30 * 24 * 60 * 60 * 1000) delete store[k];
      }
      window.localStorage.setItem(CONVERSION_STORE_KEY, JSON.stringify(store));
    } catch {
      // Storage unavailable: the in-page guard above still applies.
    }
  });
}

/** Lead for a saved Puppy Finder request, at most once per browser per 24 hours. */
export function metaTrackPuppyFinderLead(): void {
  const fbq = ensurePixel();
  if (!fbq) return;
  if (!claimConversion("lead:puppy_finder", DAY_MS)) return;
  try {
    fbq(
      "track",
      "Lead",
      { content_name: "Puppy Finder", content_category: "puppy_finder", lead_type: "puppy_finder" },
      { eventID: newEventId("lead-pf") }
    );
  } catch {
    // ignore
  }
}

/** Lead for a saved inquiry about one puppy, at most once per puppy per browser per 24 hours. */
export function metaTrackPuppyInquiryLead(puppy: { slug?: string | null; name?: string | null }): void {
  const fbq = ensurePixel();
  if (!fbq) return;
  const slug = (puppy.slug || "").trim();
  if (!claimConversion(`lead:puppy_inquiry:${slug || "unknown"}`, DAY_MS)) return;
  try {
    const params: Record<string, unknown> = {
      content_category: "puppy_inquiry",
      lead_type: "puppy_inquiry",
      content_type: "product",
    };
    if (slug) params.content_ids = [slug];
    if (puppy.name) params.content_name = puppy.name;
    fbq("track", "Lead", params, { eventID: newEventId("lead-pi") });
  } catch {
    // ignore
  }
}

/** ViewContent for a puppy listing, once per page view of that listing. */
export function metaTrackPuppyView(puppy: { slug: string; name: string; breed?: string | null }): void {
  const key = `view:${puppy.slug}:${pageViewSeq}`;
  if (firedThisPage.has(key)) return;
  const fbq = ensurePixel();
  if (!fbq) return;
  firedThisPage.add(key);
  try {
    const params: Record<string, unknown> = {
      content_type: "product",
      content_ids: [puppy.slug],
      content_name: puppy.name,
    };
    if (puppy.breed) params.content_category = puppy.breed;
    fbq("track", "ViewContent", params);
  } catch {
    // ignore
  }
}
