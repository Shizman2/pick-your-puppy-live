// Meta Pixel: path rules, success detection, and the browser behaviour of
// client.ts against a fake window (fbevents.js never loads here, so every
// fbq call stays in fbq.queue where the tests can read it).
//
// Tests share client.ts module state and run in order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { META_PIXEL_ID, isMetaTrackedPath } from "./config";

type Call = unknown[];

function makeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => (data.has(k) ? data.get(k)! : null),
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
}

const appended: { src?: string }[] = [];
const fakeWindow: Record<string, unknown> = {
  location: { hostname: "thepuppyplugs.com", pathname: "/" },
  navigator: {} as { globalPrivacyControl?: boolean },
  localStorage: makeStorage(),
  setTimeout,
  clearTimeout,
};
const fakeDocument = {
  cookie: "",
  head: { appendChild: (el: { src?: string }) => void appended.push(el) },
  createElement: () => ({}) as { src?: string; async?: boolean },
};
Object.assign(globalThis, { window: fakeWindow, document: fakeDocument });

const client = await import("./client");

const loc = fakeWindow.location as { hostname: string; pathname: string };
const nav = fakeWindow.navigator as { globalPrivacyControl?: boolean };
const queue = (): Call[] => ((fakeWindow.fbq as { queue?: Call[] } | undefined)?.queue ?? []).map((a) => Array.from(a as ArrayLike<unknown>));
const tracked = (name: string) => queue().filter((c) => (c[0] === "track" || c[0] === "trackCustom") && c[1] === name);

test("pixel id defaults to the Puppy Plugs pixel", () => {
  assert.equal(META_PIXEL_ID, "2374075143384547");
});

test("public pages are tracked; admin, portal, waiting room and token URLs are not", () => {
  for (const p of ["/", "/puppies", "/puppies/nick-shipoo", "/puppies/nick-shipoo/contact", "/puppy-finder", "/inquire", "/contact", "/partners/apply", "/thank-you"]) {
    assert.equal(isMetaTrackedPath(p), true, p);
  }
  for (const p of ["/admin", "/admin/dashboard", "/partners", "/partners/login", "/partners/dashboard", "/show/dec-28", "/unsubscribe", "/puppy-finder/results/abc123", "/api/inquire", "/pypl", "/pypl/start", "", null]) {
    assert.equal(isMetaTrackedPath(p), false, String(p));
  }
  assert.equal(isMetaTrackedPath("/administrator-tips"), true, "prefix match is per path segment");
});

test("server-confirmed success: only a saved inquiry counts", () => {
  const ok = { ok: true };
  assert.equal(client.isServerConfirmedInquiry(ok, { success: true, isNewContact: true, eventSlug: "x" }), true);
  assert.equal(client.isServerConfirmedInquiry(ok, { success: true, isNewContact: false }), true);
  assert.equal(client.isServerConfirmedInquiry(ok, { success: true }), false, "honeypot fake success");
  assert.equal(client.isServerConfirmedInquiry({ ok: false }, { success: true, isNewContact: true }), false);
  assert.equal(client.isServerConfirmedInquiry(ok, { error: "Too many submissions" }), false);
  assert.equal(client.isServerConfirmedInquiry(ok, { success: "true", isNewContact: true }), false);
  assert.equal(client.isServerConfirmedInquiry(ok, null), false);
});

test("blocked: Global Privacy Control, excluded device, non-production host, excluded page", () => {
  nav.globalPrivacyControl = true;
  client.metaPageView("/gpc");
  client.metaTrackPyplRegistration("gpc-event");
  nav.globalPrivacyControl = undefined;

  fakeDocument.cookie = "analytics_excluded=true";
  client.metaPageView("/excluded-device");
  client.metaTrackPuppyFinderLead();
  fakeDocument.cookie = "";

  for (const host of ["localhost", "pyplcountdown.netlify.app", "deploy-preview-12--pyplcountdown.netlify.app"]) {
    loc.hostname = host;
    client.metaPageView(`/host-${host}`);
  }
  loc.hostname = "thepuppyplugs.com";

  loc.pathname = "/admin/dashboard";
  client.metaPageView("/admin/dashboard");
  loc.pathname = "/";

  assert.equal(fakeWindow.fbq, undefined, "pixel never created");
  assert.equal(appended.length, 0, "fbevents.js never requested");
  assert.equal((fakeWindow.localStorage as Storage).getItem("tpp_meta_conversions"), null, "blocked conversions are not remembered");
});

test("PageView: base code once, autoConfig off before init, one PageView per route", () => {
  loc.pathname = "/";
  client.metaPageView("/");
  client.metaPageView("/"); // re-mount of the same route
  assert.equal(appended.length, 1);
  assert.equal(appended[0].src, "https://connect.facebook.net/en_US/fbevents.js");
  const q = queue();
  assert.deepEqual(q[0], ["set", "autoConfig", false, "2374075143384547"]);
  assert.deepEqual(q[1], ["init", "2374075143384547"]);
  assert.equal(tracked("PageView").length, 1);

  loc.pathname = "/puppies";
  client.metaPageView("/puppies");
  loc.pathname = "/puppy-finder";
  client.metaPageView("/puppy-finder");
  assert.equal(tracked("PageView").length, 3);
  assert.equal(queue().filter((c) => c[0] === "init").length, 1, "init once");
  assert.equal(appended.length, 1, "script once");
});

test("ViewContent: once per page view of a listing, with listing details only", () => {
  loc.pathname = "/puppies/nick-shipoo";
  client.metaPageView("/puppies/nick-shipoo");
  client.metaTrackPuppyView({ slug: "nick-shipoo", name: "Nick", breed: "Shih Poo" });
  client.metaTrackPuppyView({ slug: "nick-shipoo", name: "Nick", breed: "Shih Poo" });
  assert.equal(tracked("ViewContent").length, 1);
  assert.deepEqual(tracked("ViewContent")[0][2], {
    content_type: "product",
    content_ids: ["nick-shipoo"],
    content_name: "Nick",
    content_category: "Shih Poo",
  });

  loc.pathname = "/puppies";
  client.metaPageView("/puppies");
  loc.pathname = "/puppies/nick-shipoo";
  client.metaPageView("/puppies/nick-shipoo");
  client.metaTrackPuppyView({ slug: "nick-shipoo", name: "Nick", breed: "Shih Poo" });
  assert.equal(tracked("ViewContent").length, 2, "returning to the listing counts again");
});

test("CompleteRegistration: once per event per browser, unique eventID, no personal data", () => {
  loc.pathname = "/inquire";
  client.metaTrackPyplRegistration("dec-28-show");
  client.metaTrackPyplRegistration("dec-28-show"); // double submit / re-render
  const regs = tracked("CompleteRegistration");
  assert.equal(regs.length, 1);
  assert.deepEqual(regs[0][2], { content_name: "Pick Your Puppy Live", content_category: "pypl_registration", status: true });
  assert.match(String((regs[0][3] as { eventID: string }).eventID), /^pypl-reg-/);

  client.metaTrackPyplRegistration("jan-04-show");
  assert.equal(tracked("CompleteRegistration").length, 2, "a later show is a new registration");
  const ids = tracked("CompleteRegistration").map((c) => (c[3] as { eventID: string }).eventID);
  assert.notEqual(ids[0], ids[1]);
});

test("Lead: Puppy Finder vs puppy inquiry are distinguishable and de-duplicated", () => {
  loc.pathname = "/puppy-finder";
  client.metaTrackPuppyFinderLead();
  client.metaTrackPuppyFinderLead();
  loc.pathname = "/puppies/nick-shipoo/contact";
  client.metaTrackPuppyInquiryLead({ slug: "nick-shipoo", name: "Nick" });
  client.metaTrackPuppyInquiryLead({ slug: "nick-shipoo", name: "Nick" });
  client.metaTrackPuppyInquiryLead({ slug: "bella-maltipoo", name: "Bella" });

  const leads = tracked("Lead");
  assert.equal(leads.length, 3, "1 finder + 2 different puppies");
  assert.deepEqual(leads[0][2], { content_name: "Puppy Finder", content_category: "puppy_finder", lead_type: "puppy_finder" });
  assert.deepEqual(leads[1][2], {
    content_category: "puppy_inquiry",
    lead_type: "puppy_inquiry",
    content_type: "product",
    content_ids: ["nick-shipoo"],
    content_name: "Nick",
  });
  for (const l of leads) assert.ok((l[3] as { eventID?: string }).eventID);
});

test("conversion guard is stored in localStorage, so it survives a reload", () => {
  const raw = (fakeWindow.localStorage as Storage).getItem("tpp_meta_conversions");
  const store = JSON.parse(raw!);
  assert.equal(typeof store["pypl_registration:dec-28-show"], "number");
  assert.equal(typeof store["lead:puppy_finder"], "number");
  assert.equal(typeof store["lead:puppy_inquiry:nick-shipoo"], "number");
});

test("stored guard on its own: a recent conversion blocks, an expired one does not", () => {
  const storage = fakeWindow.localStorage as Storage;
  const store = JSON.parse(storage.getItem("tpp_meta_conversions")!);
  store["lead:puppy_inquiry:seen-yesterday"] = Date.now() - 25 * 60 * 60 * 1000;
  store["lead:puppy_inquiry:seen-an-hour-ago"] = Date.now() - 60 * 60 * 1000;
  storage.setItem("tpp_meta_conversions", JSON.stringify(store));
  const before = tracked("Lead").length;
  client.metaTrackPuppyInquiryLead({ slug: "seen-an-hour-ago", name: "A" });
  assert.equal(tracked("Lead").length, before, "submitted earlier (another page load): not counted again");
  client.metaTrackPuppyInquiryLead({ slug: "seen-yesterday", name: "B" });
  assert.equal(tracked("Lead").length, before + 1, "older than 24h: counts");
});

test("in-page guard on its own: once per page load even without localStorage", () => {
  const real = fakeWindow.localStorage;
  fakeWindow.localStorage = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  };
  const before = tracked("Lead").length;
  client.metaTrackPuppyInquiryLead({ slug: "no-storage-pup", name: "C" });
  client.metaTrackPuppyInquiryLead({ slug: "no-storage-pup", name: "C" });
  assert.equal(tracked("Lead").length, before + 1);
  fakeWindow.localStorage = real;
});

test("no fbq call ever carries contact details", () => {
  const text = JSON.stringify(queue());
  for (const banned of ["@", "email", "phone", "firstName", "first_name"]) {
    assert.equal(text.includes(banned), false, banned);
  }
  assert.equal(/"(em|ph|fn|ln|external_id)"/.test(text), false, "no advanced-matching keys");
  assert.equal(queue().some((c) => c[0] === "init" && c.length > 2), false, "init has no user data");
});

test("a broken fbq never throws into the page", () => {
  (fakeWindow as { fbq: unknown }).fbq = () => {
    throw new Error("blocked");
  };
  assert.doesNotThrow(() => {
    loc.pathname = "/faq";
    client.metaPageView("/faq");
    client.metaTrackPuppyInquiryLead({ slug: "another-pup", name: "Max" });
    client.metaTrackPuppyView({ slug: "another-pup", name: "Max" });
  });
});
