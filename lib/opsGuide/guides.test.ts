/**
 * Operations Guide: content checks and checklist progress.
 * Run: npm run test:guide
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { GUIDES, fillTokens, getGuide, guideTokens, parseProgress, progressKey, type GuideShow } from "./guides";

const SHOW: GuideShow = { showAt: "2026-12-26T23:00:00.000Z", timezone: "America/New_York", slug: "abc123", status: "published", roezanListId: 9488 };
const allText = (g = GUIDES) =>
  g.flatMap((x) => [x.title, x.summary, ...x.intro, ...x.steps.flatMap((s) => [s.title, s.verify, ...s.body, ...s.links.flatMap((l) => [l.label, l.href])])]);

describe("guide content", () => {
  it("has the eight requested guides, in order", () => {
    assert.deepEqual(
      GUIDES.map((g) => g.title),
      [
        "Weekly Live Showcase Setup",
        "Advertising Campaign Launch",
        "Go-Live Checklist",
        "Post-Show Follow-Up",
        "Roezan SMS Setup and Management",
        "PUPPY Keyword Management",
        "Email Invitations",
        "Troubleshooting",
      ]
    );
  });

  it("weekly checklists are kept per show date", () => {
    const weekly = GUIDES.filter((g) => g.perShow).map((g) => g.slug);
    assert.deepEqual(weekly, ["weekly-setup", "ad-campaign", "go-live", "post-show", "email-invitations"]);
  });

  it("every step has instructions, at least one link and a verification", () => {
    for (const g of GUIDES) {
      assert.ok(g.steps.length >= 5, `${g.slug} has steps`);
      for (const s of g.steps) {
        assert.ok(s.body.length > 0 && s.body.every((p) => p.trim()), `${g.slug}/${s.id} body`);
        assert.ok(s.links.length > 0, `${g.slug}/${s.id} links`);
        assert.ok(s.verify.trim().length > 20, `${g.slug}/${s.id} verify`);
      }
    }
  });

  it("slugs and step ids are unique", () => {
    assert.equal(new Set(GUIDES.map((g) => g.slug)).size, GUIDES.length);
    for (const g of GUIDES) assert.equal(new Set(g.steps.map((s) => s.id)).size, g.steps.length, g.slug);
  });

  it("internal admin links point at pages that exist", () => {
    const root = process.cwd();
    for (const g of GUIDES)
      for (const s of g.steps)
        for (const l of s.links) {
          if (!l.href.startsWith("/admin")) continue;
          const path = l.href.split(/[?#]/)[0];
          if (path.startsWith("/admin/guide/")) {
            assert.ok(getGuide(path.slice("/admin/guide/".length)), `${g.slug}/${s.id}: ${l.href}`);
            continue;
          }
          assert.ok(existsSync(join(root, "app", path, "page.tsx")), `${g.slug}/${s.id}: ${l.href}`);
        }
  });

  it("other links are the known public pages, the show page or https", () => {
    const publicPaths = new Set(["/", "/pypl", "/inquire?type=pypl", "{{show_page}}"]);
    for (const l of GUIDES.flatMap((g) => g.steps.flatMap((s) => s.links))) {
      if (l.href.startsWith("/admin")) continue;
      assert.ok(publicPaths.has(l.href) || l.href.startsWith("https://"), l.href);
    }
  });

  it("contains no secret values", () => {
    const text = allText().join("\n");
    assert.doesNotMatch(text, /\b[0-9a-f]{32,}\b/i, "long hex string");
    assert.doesNotMatch(text, /[A-Za-z0-9+/_-]{40,}/, "long token-like string");
    assert.doesNotMatch(text, /\b(sk|pk|rk|re|whsec)_[A-Za-z0-9]{8,}/, "API key prefix");
    assert.doesNotMatch(text, /Bearer\s+\S+/i, "bearer token");
    assert.doesNotMatch(text, /sb_secret|service_role/i);
    // Setting names appear only as names, never with a value, except the on/off switch.
    for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]{5,})\s*=\s*(\S+)/g)) assert.fail(`setting with a value: ${m[0]}`);
  });

  it("only uses tokens that exist", () => {
    const tokens = guideTokens(SHOW);
    for (const t of allText()) assert.doesNotMatch(fillTokens(t, tokens), /\{\{/, t);
  });
});

describe("tokens from the current show", () => {
  it("formats the show in its own time zone", () => {
    const t = guideTokens(SHOW);
    assert.equal(t.list_date, "December 26, 2026");
    assert.equal(t.utm_date, "2026-12-26");
    assert.equal(t.show_date, "Saturday, December 26, 2026 at 6:00 PM EST");
    assert.equal(t.show_page_url, "https://thepuppyplugs.com/show/abc123");
    assert.equal(t.show_page, "/show/abc123");
  });

  it("works with no show set up", () => {
    const t = guideTokens({ showAt: null, timezone: null, slug: null, status: null, roezanListId: null });
    assert.equal(t.show_page, "/admin");
    assert.equal(t.utm_date, "YYYY-MM-DD");
    assert.match(t.show_page_url, /attendee link/);
  });

  it("leaves unknown tokens alone", () => {
    assert.equal(fillTokens("a {{nope}} b", guideTokens(SHOW)), "a {{nope}} b");
  });
});

describe("checklist progress", () => {
  const weekly = getGuide("weekly-setup")!;
  const ref = getGuide("troubleshooting")!;

  it("weekly guides start fresh for a new show date", () => {
    const a = progressKey(weekly, "2026-12-26T23:00:00.000Z");
    const b = progressKey(weekly, "2027-01-02T23:00:00.000Z");
    assert.notEqual(a, b);
    assert.equal(a, "pp-ops-guide:v1:weekly-setup:show:2026-12-26T23:00:00.000Z");
  });

  it("reference guides keep one checklist whatever the date", () => {
    assert.equal(progressKey(ref, "2026-12-26T23:00:00.000Z"), progressKey(ref, "2027-01-02T23:00:00.000Z"));
  });

  it("keeps only ids of steps that exist and ignores bad data", () => {
    assert.deepEqual([...parseProgress(JSON.stringify(["date", "gone", 5, "publish"]), weekly)], ["date", "publish"]);
    assert.equal(parseProgress("not json", weekly).size, 0);
    assert.equal(parseProgress('{"a":1}', weekly).size, 0);
    assert.equal(parseProgress(null, weekly).size, 0);
  });
});
