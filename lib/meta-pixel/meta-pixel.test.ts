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
  setInterval,
  clearInterval,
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

const REG_A = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
const REG_B = "0f9e8d7c6b5a49382716f5e4d3c2b1a0";
const REG_C = "1234567890abcdef1234567890abcdef";
const stored = () => JSON.parse((fakeWindow.localStorage as Storage).getItem("tpp_meta_conversions") || "{}");
const fbqObj = () => fakeWindow.fbq as { callMethod?: (...a: unknown[]) => void; queue: unknown[] };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("CompleteRegistration: Meta script not loaded yet -> sent once loaded, recorded only then", async () => {
  loc.pathname = "/inquire";
  assert.equal(fbqObj().callMethod, undefined, "fbevents.js has not loaded in this fake page");
  client.metaTrackPyplRegistration(REG_A);
  client.metaTrackPyplRegistration(REG_A); // double submit / re-render
  const regs = tracked("CompleteRegistration");
  assert.equal(regs.length, 1);
  assert.deepEqual(regs[0][2], { content_name: "Pick Your Puppy Live", content_category: "pypl_registration", status: true });
  assert.deepEqual(regs[0][3], { eventID: `pypl-reg-${REG_A}` }, "eventID is the registration's id, so Meta also drops repeats");
  assert.equal(stored()[`pypl_registration:${REG_A}`], undefined, "not recorded while Meta's script has not taken the event");

  // Meta's script finishes loading: it sets callMethod (queued events are sent).
  fbqObj().callMethod = (...args: unknown[]) => void fbqObj().queue.push(args);
  await wait(450);
  assert.equal(typeof stored()[`pypl_registration:${REG_A}`], "number", "recorded once delivered");
});

test("CompleteRegistration: each confirmed registration counts, even for the same show in the same browser", () => {
  client.metaTrackPyplRegistration(REG_B); // a different person, same show
  const regs = tracked("CompleteRegistration");
  assert.equal(regs.length, 2);
  assert.deepEqual(regs[1][3], { eventID: `pypl-reg-${REG_B}` });
  assert.equal(typeof stored()[`pypl_registration:${REG_B}`], "number", "script loaded: recorded right away");
});

test("CompleteRegistration: a registration already recorded on an earlier page load is not re-sent", () => {
  const storage = fakeWindow.localStorage as Storage;
  const s = stored();
  s[`pypl_registration:${REG_C}`] = Date.now() - 60 * 1000;
  storage.setItem("tpp_meta_conversions", JSON.stringify(s));
  const before = tracked("CompleteRegistration").length;
  client.metaTrackPyplRegistration(REG_C);
  assert.equal(tracked("CompleteRegistration").length, before);
});

test("CompleteRegistration: old browser+show guards (pre-fix) no longer block anything", () => {
  const storage = fakeWindow.localStorage as Storage;
  const s = stored();
  s["pypl_registration:nr7jvrjhbk5c2rxihqswwu"] = Date.now() - 60 * 60 * 1000;
  storage.setItem("tpp_meta_conversions", JSON.stringify(s));
  const before = tracked("CompleteRegistration").length;
  client.metaTrackPyplRegistration("fedcba9876543210fedcba9876543210");
  assert.equal(tracked("CompleteRegistration").length, before + 1);
});

test("CompleteRegistration while the device is excluded: nothing sent, nothing marked; counts once tracking is allowed", () => {
  const REG_X = "99999999aaaaaaaabbbbbbbbcccccccc";
  const before = tracked("CompleteRegistration").length;
  fakeDocument.cookie = "analytics_excluded=true";
  client.metaTrackPyplRegistration(REG_X);
  assert.equal(tracked("CompleteRegistration").length, before, "pixel off: no event");
  assert.equal(stored()[`pypl_registration:${REG_X}`], undefined, "pixel off: not marked as tracked");
  fakeDocument.cookie = "";
  client.metaTrackPyplRegistration(REG_X);
  assert.equal(tracked("CompleteRegistration").length, before + 1, "same registration, pixel on: counted");
});

test("CompleteRegistration: missing/invalid id still counts the confirmed registration, with a random eventID and nothing stored", () => {
  const before = tracked("CompleteRegistration").length;
  const keysBefore = Object.keys(stored()).length;
  client.metaTrackPyplRegistration(undefined);
  client.metaTrackPyplRegistration("not-a-hash<script>");
  const regs = tracked("CompleteRegistration");
  assert.equal(regs.length, before + 2);
  assert.match(String((regs[regs.length - 1][3] as { eventID: string }).eventID), /^pypl-reg-[0-9a-f-]{20,}$/);
  assert.equal(Object.keys(stored()).length, keysBefore);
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
