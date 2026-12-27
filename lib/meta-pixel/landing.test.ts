// PickYourPuppyLive.com pixel script, run in a sandbox against the links
// of the real rendered webinar page.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { metaPixelLandingScript } from "./landing";
import { renderStartPage, renderWebinarPage } from "../pypl-landing/render";

type Anchor = { tagName: "A"; href: string; parentElement: unknown };
type Listener = (ev: { target: unknown }) => void;

function runScript(opts: { url: string; gpc?: boolean; hrefs: string[] }) {
  const u = new URL(opts.url);
  const anchors: Anchor[] = opts.hrefs.map((href) => ({ tagName: "A", href, parentElement: null }));
  const listeners: Record<string, Listener[]> = {};
  const inserted: { src?: string }[] = [];
  const document = {
    readyState: "loading",
    addEventListener: (type: string, fn: Listener) => void (listeners[type] ||= []).push(fn),
    querySelectorAll: () => anchors,
    createElement: () => ({}),
    getElementsByTagName: () => [{ parentNode: { insertBefore: (el: { src?: string }) => void inserted.push(el) } }],
  };
  const window: Record<string, unknown> = { location: { hostname: u.hostname, href: u.href, search: u.search, pathname: u.pathname } };
  window.window = window;
  const context = vm.createContext({ window, document, navigator: { globalPrivacyControl: opts.gpc }, URL, URLSearchParams });
  const code = metaPixelLandingScript().replace(/^<script>/, "").replace(/<\/script>$/, "");
  vm.runInContext(code, context);
  const fire = (type: string, ev: { target: unknown } = { target: null }) => (listeners[type] || []).forEach((fn) => fn(ev));
  fire("DOMContentLoaded");
  // JSON round-trip: arrays made inside the sandbox have another realm's prototype.
  const queue = (): unknown[][] => JSON.parse(JSON.stringify((((window.fbq as { queue?: ArrayLike<unknown>[] }) || {}).queue || []).map((a) => Array.from(a))));
  return { anchors, inserted, queue, click: (a: unknown) => fire("click", { target: a }), window };
}

const webinarHtml = renderWebinarPage("2026-12-28T00:00:00.000Z");
const pageHrefs = Array.from(webinarHtml.matchAll(/<a [^>]*href="([^"]+)"/g), (m) => m[1].replace(/&amp;/g, "&"));

test("rendered pages include the pixel script once, in <head>", () => {
  for (const html of [webinarHtml, renderStartPage()]) {
    const head = html.slice(0, html.indexOf("</head>"));
    assert.equal((html.match(/connect\.facebook\.net\/en_US\/fbevents\.js/g) || []).length, 1);
    assert.ok(head.includes("2374075143384547"));
  }
  // 3 registration links (live banner, menu, closing banner) and the event date in Eastern time.
  assert.equal(pageHrefs.filter((h) => h === "https://thepuppyplugs.com/inquire?type=pypl").length, 3);
  assert.ok(webinarHtml.includes("Sunday • Dec 27, 2026") && webinarHtml.includes("7:00 PM ET"));
});

test("production: base code, autoConfig off, init, one PageView", () => {
  const r = runScript({ url: "https://pickyourpuppylive.com/", hrefs: pageHrefs });
  assert.equal(r.inserted.length, 1);
  assert.equal(r.inserted[0].src, "https://connect.facebook.net/en_US/fbevents.js");
  assert.deepEqual(r.queue(), [
    ["set", "autoConfig", false, "2374075143384547"],
    ["init", "2374075143384547"],
    ["track", "PageView"],
  ]);
});

test("Reserve Your Free Seat clicks send WebinarRegistrationClick (not a registration)", () => {
  const r = runScript({ url: "https://pickyourpuppylive.com/", hrefs: pageHrefs });
  const reserve = r.anchors.filter((a) => a.href.includes("/inquire?type=pypl"));
  assert.equal(reserve.length, 3);
  r.click(reserve[0]);
  r.click(reserve[2]);
  // A click on a child element inside the button still counts.
  r.click({ tagName: "SPAN", parentElement: reserve[1] });
  // Other links do not.
  r.click(r.anchors.find((a) => a.href === "https://thepuppyplugs.com/puppies"));
  const events = r.queue().filter((c) => c[0] === "trackCustom");
  assert.deepEqual(
    events.map((c) => [c[1], (c[2] as { cta_position: number }).cta_position]),
    [["WebinarRegistrationClick", 1], ["WebinarRegistrationClick", 3], ["WebinarRegistrationClick", 2]]
  );
  assert.equal(r.queue().some((c) => c[1] === "CompleteRegistration" || c[1] === "Lead"), false);
});

test("UTMs and fbclid are carried to the registration page; other links untouched", () => {
  const r = runScript({
    url: "https://pickyourpuppylive.com/?utm_source=facebook&utm_medium=paid&utm_campaign=dec%20show&utm_content=vid1&fbclid=IwAR123&other=x",
    hrefs: pageHrefs,
  });
  const reserve = r.anchors.filter((a) => a.href.includes("/inquire"));
  for (const a of reserve) {
    const u = new URL(a.href);
    assert.equal(u.searchParams.get("type"), "pypl");
    assert.equal(u.searchParams.get("utm_source"), "facebook");
    assert.equal(u.searchParams.get("utm_campaign"), "dec show");
    assert.equal(u.searchParams.get("utm_content"), "vid1");
    assert.equal(u.searchParams.get("fbclid"), "IwAR123");
    assert.equal(u.searchParams.has("other"), false, "only attribution params");
  }
  assert.ok(r.anchors.some((a) => a.href === "https://thepuppyplugs.com/puppies"), "non-registration link unchanged");
});

test("no attribution params: links stay exactly as they were", () => {
  const r = runScript({ url: "https://pickyourpuppylive.com/", hrefs: pageHrefs });
  assert.deepEqual(r.anchors.map((a) => a.href), pageHrefs);
});

test("GPC and non-production hosts: no pixel, but links still carry attribution", () => {
  for (const opts of [
    { url: "https://pickyourpuppylive.com/?utm_source=fb", gpc: true },
    { url: "http://localhost:3000/pypl?utm_source=fb" },
    { url: "https://pyplcountdown.netlify.app/pypl?utm_source=fb" },
  ]) {
    const r = runScript({ ...opts, hrefs: pageHrefs });
    assert.equal(r.window.fbq, undefined, opts.url);
    assert.equal(r.inserted.length, 0);
    const reserve = r.anchors.filter((a) => a.href.includes("/inquire"));
    r.click(reserve[0]);
    assert.ok(reserve.every((a) => new URL(a.href).searchParams.get("utm_source") === "fb"));
  }
});
