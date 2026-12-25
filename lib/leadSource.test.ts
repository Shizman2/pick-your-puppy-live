/**
 * Lead source parsing from a saved inquiry's page address.
 * Run: node --import ./scripts/ts-test-loader.mjs --test lib/leadSource.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { leadSourceLabel, parseLeadSource } from "./leadSource";

describe("parseLeadSource", () => {
  it("reads UTMs, fbclid and the landing visitor id from a registration address", () => {
    const s = parseLeadSource(
      "https://thepuppyplugs.com/inquire?type=pypl&utm_source=facebook&utm_medium=paid&utm_campaign=pypl-jan&utm_content=video1&utm_term=dogs&utm_id=120253179928730660&fbclid=IwAR123&pp_lv=d0a95533-a9d8-4383-b464-75914aac7df4",
    );
    assert.deepEqual(s, {
      utmSource: "facebook",
      utmMedium: "paid",
      utmCampaign: "pypl-jan",
      utmContent: "video1",
      utmTerm: "dogs",
      utmId: "120253179928730660",
      facebookClick: true,
      landingVisitorId: "d0a95533-a9d8-4383-b464-75914aac7df4",
    });
    assert.equal(leadSourceLabel(s), "facebook · pypl-jan");
  });

  it("nothing useful -> null (no card, no label)", () => {
    assert.equal(parseLeadSource("https://thepuppyplugs.com/inquire?type=pypl"), null);
    assert.equal(parseLeadSource(""), null);
    assert.equal(parseLeadSource("not a url"), null);
    assert.equal(parseLeadSource(undefined), null);
    assert.equal(parseLeadSource(42), null);
    assert.equal(leadSourceLabel(null), null);
  });

  it("fbclid only -> 'Facebook click'", () => {
    const s = parseLeadSource("https://thepuppyplugs.com/inquire?type=pypl&fbclid=abc");
    assert.equal(s?.facebookClick, true);
    assert.equal(leadSourceLabel(s), "Facebook click");
  });

  it("ignores ?pp_test=1 test visitor ids", () => {
    assert.equal(parseLeadSource("https://thepuppyplugs.com/inquire?type=pypl&pp_lv=test_abc"), null);
    assert.equal(parseLeadSource("https://thepuppyplugs.com/inquire?type=pypl&pp_lv=test_abc&utm_source=fb")?.landingVisitorId, null);
  });

  it("cleans and caps values", () => {
    const s = parseLeadSource(`https://x.com/?utm_campaign=${encodeURIComponent("a\nb" + "c".repeat(300))}`);
    assert.ok(s && !s.utmCampaign!.includes("\n") && s.utmCampaign!.length === 120);
  });
});
