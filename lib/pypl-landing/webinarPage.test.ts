// PickYourPuppyLive.com "/" (redesign): date/time, links, videos and structure.
//   node --import ./scripts/ts-test-loader.mjs --test lib/pypl-landing/webinarPage.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { countdownParts, formatShowcase, REGISTRATION_URL, webinarPageHtml } from "./webinarPage";
import { renderWebinarPage } from "./render";

test("showcase date and time are shown in Eastern time, including daylight saving", () => {
  assert.deepEqual(formatShowcase("2027-01-03T23:00:00.000Z"), { date: "Sunday • Jan 3, 2027", time: "6:00 PM ET", iso: "2027-01-03T23:00:00.000Z" });
  // Summer (EDT, UTC-4).
  assert.equal(formatShowcase("2027-07-11T23:30:00.000Z")?.time, "7:30 PM ET");
  // Late evening ET that is already the next day in UTC.
  assert.equal(formatShowcase("2027-01-04T02:00:00.000Z")?.date, "Sunday • Jan 3, 2027");
  assert.equal(formatShowcase(null), null);
  assert.equal(formatShowcase("not a date"), null);
});

test("the page shows the event's date, or a coming-soon line when there is none", () => {
  const html = renderWebinarPage("2027-01-03T23:00:00.000Z");
  assert.ok(html.includes("Sunday • Jan 3, 2027"));
  assert.ok(html.includes("6:00 PM ET"));
  const none = renderWebinarPage(null);
  assert.ok(none.includes("Next date announced soon"));
  assert.ok(!none.includes(" ET<"));
});

test("every Reserve button goes to the registration screen; other links are on-page or known", () => {
  const html = renderWebinarPage("2027-01-03T23:00:00.000Z");
  const hrefs = Array.from(html.matchAll(/<a [^>]*href="([^"]+)"/g), (m) => m[1]);
  assert.equal(hrefs.filter((h) => h === REGISTRATION_URL).length, 3);
  assert.equal(REGISTRATION_URL, "https://thepuppyplugs.com/inquire?type=pypl");
  for (const h of hrefs) {
    if (h.startsWith("#")) assert.ok(html.includes(`id="${h.slice(1)}"`), `anchor ${h} has a target`);
    else assert.ok([REGISTRATION_URL, "https://thepuppyplugs.com/puppies"].includes(h), h);
  }
  // Registration is the only call to action: no phone button, every button says Reserve Your Free Spot.
  assert.ok(!html.includes("tel:") && !html.includes("Call / Text"));
  const buttons = Array.from(html.matchAll(/<a class="btn-reserve[^"]*" href="([^"]+)">[\s\S]*?<span>([^<]+)<\/span>/g), (m) => [m[1], m[2]]);
  assert.equal(buttons.length, 2);
  for (const [href, label] of buttons) assert.deepEqual([href, label], [REGISTRATION_URL, "Reserve Your Free Spot"]);
});

test("countdown: days, hours, minutes and seconds to the event, zero once it starts", () => {
  assert.deepEqual(countdownParts("2027-01-03T23:00:00.000Z", new Date("2027-01-01T20:58:30.000Z")), [2, 2, 1, 30]);
  assert.deepEqual(countdownParts("2027-01-03T23:00:00.000Z", new Date("2027-01-03T23:00:01.000Z")), [0, 0, 0, 0]);
  const html = webinarPageHtml({ showAt: "2027-01-03T23:00:00.000Z", head: "", bodyEnd: "", now: new Date("2027-01-01T20:58:30.000Z") });
  assert.ok(html.includes('id="pypl-countdown" data-target="2027-01-03T23:00:00.000Z"'));
  for (const [id, v] of [["days", "02"], ["hrs", "02"], ["min", "01"], ["sec", "30"]]) assert.ok(html.includes(`id="pypl-cd-${id}">${v}<`), id);
  assert.ok(!webinarPageHtml({ showAt: null, head: "", bodyEnd: "" }).includes('id="pypl-countdown"'), "no countdown without a date");
});

test("Don't Want to Wait?: one browse button, after the final registration banner and before the footer", () => {
  const html = renderWebinarPage(null);
  const browse = Array.from(html.matchAll(/href="https:\/\/thepuppyplugs\.com\/puppies"/g));
  assert.equal(browse.length, 1, "the browse link appears only once");
  const wait = html.indexOf('class="wait"');
  assert.ok(wait > html.indexOf('class="final"') && wait < html.indexOf('class="foot"'));
  assert.ok(html.includes('<a class="btn-browse" href="https://thepuppyplugs.com/puppies">Browse Available Puppies'));
  assert.ok(html.includes("Already ready to bring a puppy home? Browse our currently available puppies without waiting for the next live showcase."));
});

test("starter bundle: heading, eligibility, the original image and all seven items, before Real Families", () => {
  const html = renderWebinarPage(null);
  assert.ok(html.includes("Complimentary Puppy <span class=\"accent\">Starter Bundle.</span>"));
  assert.ok(html.includes("qualifying full-price puppy purchases"));
  assert.ok(html.includes("/pypl/bundle/bundle-photo.webp"));
  for (const item of ["Health Guarantee", "Shot Records", "Brand-New Crate", "Puppy Food", "Food &amp; Water Bowls", "Training Pads", "Potty Bags"]) assert.ok(html.includes(`<b>${item}</b>`), item);
  assert.ok(html.indexOf('id="bundle"') < html.indexOf('id="families"'));
});

test("videos: the registration intro video (muted autoplay, tap for sound), and the four customer videos filling 9:16 tiles", () => {
  const html = renderWebinarPage(null);
  assert.ok(html.includes('id="pypl-intro-video" src="https://player.vimeo.com/video/1169345712?'));
  assert.ok(!html.includes("1228634294"), "not the /start sales video");
  assert.ok(/autoplay=1&amp;muted=1/.test(html));
  assert.ok(html.includes("aspect-ratio:16/9"));
  assert.ok(html.includes('id="pypl-unmute"'));
  const tiles = Array.from(html.matchAll(/<div class="family"><iframe src="https:\/\/player\.vimeo\.com\/video\/(\d+)\?/g), (m) => m[1]);
  assert.deepEqual(tiles, ["1229371966", "1229369303", "1229371683", "1229370482"]);
  assert.ok(html.includes(".family{position:relative;aspect-ratio:9/16"));
  assert.ok(html.includes(".families{display:grid;grid-template-columns:repeat(2,1fr)"));
  assert.ok(html.includes(".family iframe{position:absolute;inset:0;width:100%;height:100%"));
  assert.ok(!html.includes("translate(-50%,-50%)") && !html.includes("Vimeo.Player"), "no transform or resize script on the players");
});

test("brand assets are self-hosted under /pypl/; the three scams are named", () => {
  const html = renderWebinarPage(null);
  for (const src of ["/pypl/pypl-logo-horizontal.webp", "/pypl/hero-yorkie.webp", "/pypl/cta-puppy.webp", "/pypl/mascot-thumbs-up.webp", "/pypl/fonts/montserrat-latin.woff2"]) assert.ok(html.includes(src), src);
  // The mascot appears once, in the trust section only.
  assert.equal(html.split("mascot-thumbs-up.webp").length - 1, 1);
  assert.ok(html.indexOf("mascot-thumbs-up.webp") > html.indexOf('class="panel trust"'));
  for (const scam of ["The Phantom Puppy", "Deposit Scams", "Bait &amp; Switch"]) assert.ok(html.includes(scam), scam);
});
