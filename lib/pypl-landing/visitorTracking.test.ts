// Webinar-page visitor tracking: the script runs in a sandbox against the
// links of the real rendered webinar page.
// Run: node --import ./scripts/ts-test-loader.mjs --test lib/pypl-landing/visitorTracking.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { landingVisitorTrackingScript } from "./visitorTracking";
import { renderStartPage, renderWebinarPage } from "./render";

const SHOW_AT = "2027-01-14T00:00:00.000Z";
const scriptBody = (html: string) => {
  const tag = landingVisitorTrackingScript();
  return tag.slice("<script>".length, -"</script>".length);
};
const pageHrefs = (html: string) => [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));

function run(opts: { url: string; hrefs: string[]; stored?: Record<string, string>; fetchThrows?: boolean; storageThrows?: boolean; readyState?: string }) {
  const store: Record<string, string> = { ...(opts.stored || {}) };
  const calls: { url: string; init: { body: string; mode: string; credentials: string } }[] = [];
  const anchors = opts.hrefs.map((href) => ({ href: new URL(href, opts.url).toString() }));
  let domReady: (() => void) | null = null;
  const sandbox: Record<string, unknown> = {
    URL,
    URLSearchParams,
    JSON,
    Math,
    Date,
    localStorage: {
      getItem: (k: string) => {
        if (opts.storageThrows) throw new Error("blocked");
        return k in store ? store[k] : null;
      },
      setItem: (k: string, v: string) => {
        if (opts.storageThrows) throw new Error("blocked");
        store[k] = String(v);
      },
    },
    fetch: (url: string, init: { body: string; mode: string; credentials: string }) => {
      if (opts.fetchThrows) throw new Error("network");
      calls.push({ url, init });
      return Promise.resolve({});
    },
    document: {
      readyState: opts.readyState ?? "loading",
      querySelectorAll: () => anchors,
      addEventListener: (_: string, fn: () => void) => {
        domReady = fn;
      },
    },
  };
  sandbox.window = { location: new URL(opts.url), crypto: { randomUUID: () => "11111111-2222-4333-8444-555555555555" } };
  vm.runInNewContext(scriptBody(""), sandbox);
  if (domReady) (domReady as () => void)();
  return { calls, store, hrefs: anchors.map((a) => a.href), payloads: calls.map((c) => JSON.parse(c.init.body)) };
}

test("webinar page includes the tracking script once; /start keeps only its own copy", () => {
  const webinar = renderWebinarPage(SHOW_AT);
  assert.equal(webinar.split(landingVisitorTrackingScript()).length - 1, 1);
  assert.ok(webinar.indexOf(landingVisitorTrackingScript()) > webinar.indexOf("<body"));
  assert.equal(webinar.split("/api/analytics/landing-track").length - 1, 1);
  const start = renderStartPage();
  assert.ok(!start.includes(landingVisitorTrackingScript()));
  assert.equal(start.split("/api/analytics/landing-track").length - 1, 1);
  // The Meta Pixel script is still in the head of both.
  assert.ok(webinar.includes("2374075143384547") && start.includes("2374075143384547"));
});

test("records one page view for '/' with the UTMs and fbclid, and no personal data", () => {
  const hrefs = pageHrefs(renderWebinarPage(SHOW_AT));
  const r = run({ url: "https://pickyourpuppylive.com/?utm_source=facebook&utm_campaign=jan&fbclid=abc", hrefs });
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].url, "https://thepuppyplugs.com/api/analytics/landing-track");
  assert.equal(r.calls[0].init.mode, "cors");
  assert.equal(r.calls[0].init.credentials, "omit");
  const p = r.payloads[0];
  assert.equal(p.path, "/");
  assert.equal(p.utmSource, "facebook");
  assert.equal(p.utmCampaign, "jan");
  assert.equal(p.fbclid, "abc");
  assert.equal(p.landingVisitorId, "11111111-2222-4333-8444-555555555555");
  assert.deepEqual(Object.keys(p).sort(), ["fbclid", "landingSessionId", "landingVisitorId", "path", "utmCampaign", "utmContent", "utmMedium", "utmSource", "utmTerm"]);
  assert.equal(r.store.tpp_landing_visitor_id, p.landingVisitorId);
});

test("a returning visitor (same storage key as /start and the old GHL page) keeps their id", () => {
  const r = run({ url: "https://pickyourpuppylive.com/", hrefs: [], stored: { tpp_landing_visitor_id: "existing-id" } });
  assert.equal(r.payloads[0].landingVisitorId, "existing-id");
});

test("adds pp_lv to the Reserve links only, keeping their other parameters", () => {
  const hrefs = pageHrefs(renderWebinarPage(SHOW_AT));
  const reserve = hrefs.filter((h) => h.startsWith("https://thepuppyplugs.com/inquire?type=pypl"));
  assert.equal(reserve.length, 4);
  const r = run({ url: "https://pickyourpuppylive.com/", hrefs: [...hrefs, "https://example.com/x"] });
  const out = r.hrefs.map((h) => new URL(h));
  const tpp = out.filter((u) => u.hostname === "thepuppyplugs.com");
  assert.ok(tpp.length >= 4);
  for (const u of tpp) assert.equal(u.searchParams.get("pp_lv"), "11111111-2222-4333-8444-555555555555");
  for (const u of tpp.filter((u) => u.pathname === "/inquire")) assert.equal(u.searchParams.get("type"), "pypl");
  for (const u of out.filter((u) => u.hostname !== "thepuppyplugs.com")) assert.equal(u.searchParams.get("pp_lv"), null);
});

test("?pp_test=1 uses a throwaway test_ id that isn't stored", () => {
  const r = run({ url: "https://pickyourpuppylive.com/?pp_test=1", hrefs: [] });
  assert.ok(r.payloads[0].landingVisitorId.startsWith("test_"));
  assert.equal(r.store.tpp_landing_visitor_id, undefined);
});

test("failures never break the page", () => {
  assert.doesNotThrow(() => run({ url: "https://pickyourpuppylive.com/", hrefs: ["https://thepuppyplugs.com/inquire?type=pypl"], fetchThrows: true }));
  const blocked = run({ url: "https://pickyourpuppylive.com/", hrefs: ["https://thepuppyplugs.com/inquire?type=pypl"], storageThrows: true });
  assert.equal(blocked.calls.length, 1);
  assert.ok(new URL(blocked.hrefs[0]).searchParams.get("pp_lv"));
  const late = run({ url: "https://pickyourpuppylive.com/", hrefs: ["https://thepuppyplugs.com/x"], readyState: "complete" });
  assert.ok(new URL(late.hrefs[0]).searchParams.get("pp_lv"));
});
