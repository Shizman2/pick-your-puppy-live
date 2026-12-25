/**
 * Analytics Dashboard calculations. No network, no database.
 * Run: npm run test:analytics
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { barPercent, buildCampaignRows, campaignIdsOf, campaignKey, campaignOf, campaignStatusFromMeta, costPer, formatMoney, isAdAttributed, overlapsVisitorTrackingGap, summarizeSoldPuppies } from "./dashboardMath";
import { parseLeadSource } from "../leadSource";

const src = (q: string) => parseLeadSource(`https://thepuppyplugs.com/inquire?type=pypl&${q}`);

describe("ad attribution", () => {
  it("Meta ad traffic counts (fbclid, fb/ig sources, paid medium)", () => {
    assert.equal(isAdAttributed(src("fbclid=abc")), true);
    assert.equal(isAdAttributed(src("utm_source=fb&utm_campaign=x")), true);
    assert.equal(isAdAttributed(src("utm_source=ig")), true);
    assert.equal(isAdAttributed(src("utm_source=Facebook")), true);
    assert.equal(isAdAttributed(src("utm_source=newsletter&utm_medium=paid")), true);
    assert.equal(isAdAttributed(src("utm_source=google&utm_medium=cpc")), true);
  });
  it("organic referrals and plain visits don't", () => {
    assert.equal(isAdAttributed(src("utm_source=chatgpt.com")), false);
    assert.equal(isAdAttributed(src("utm_source=newsletter&utm_medium=email")), false);
    assert.equal(isAdAttributed(null), false);
    assert.equal(isAdAttributed(src("pp_lv=abc")), false);
  });
  it("the landing visit's first touch counts too", () => {
    assert.equal(isAdAttributed(src("pp_lv=abc"), { utmSource: "fb", utmMedium: "paid", utmCampaign: "pypl-jan" }), true);
    assert.equal(campaignOf(src("pp_lv=abc"), { utmSource: "fb", utmMedium: null, utmCampaign: "pypl-jan" }), "pypl-jan");
    assert.equal(campaignOf(src("utm_campaign=form-camp"), { utmSource: null, utmMedium: null, utmCampaign: "landing-camp" }), "form-camp");
    assert.equal(campaignOf(src("fbclid=x")), null);
  });
});

describe("costs", () => {
  it("unknown spend is unavailable (null), never $0 and never a cost", () => {
    assert.equal(costPer(null, 10), null);
    assert.equal(costPer(9000, 0), null);
    assert.equal(costPer(9000, 27), 333);
    assert.equal(costPer(0, 5), 0, "recorded $0 spend is a real $0");
  });
  it("money formatting", () => {
    assert.equal(formatMoney(9000), "$90");
    assert.equal(formatMoney(190000), "$1,900");
    assert.equal(formatMoney(333), "$3.33");
    assert.equal(formatMoney(500), "$5");
  });
  it("bars scale to the largest value with a visible sliver for small numbers", () => {
    assert.equal(barPercent(126, 126), 100);
    assert.equal(barPercent(2, 126), 3);
    assert.equal(barPercent(0, 126), 0);
    assert.equal(barPercent(5, 0), 0);
    assert.equal(barPercent(63, 126), 50);
  });
});

describe("campaign rows", () => {
  const lead = (contactId: string, campaign: string | null, inquiryType = "pypl", campaignIds: string[] = []) => ({ contactId, inquiryType, createdAt: "2026-12-25T12:00:00Z", campaign, campaignIds });
  const manual = (amountCents: number, campaignName: string | null) => ({ source: "manual" as const, campaignId: null, campaignName, amountCents });
  const metaLine = (campaignId: string, campaignName: string, amountCents: number) => ({ source: "meta" as const, campaignId, campaignName, amountCents });
  const COMEBACK = { id: "120253179928730660", name: "PYPL - Comeback Campaign", effectiveStatus: "ACTIVE" };
  const OLD = { id: "120251583869790660", name: "PYPL Evergreen", effectiveStatus: "PAUSED" };

  it("without Meta: groups leads by campaign name (distinct people), matches manual spend by name", () => {
    const { rows, unassignedSpendCents } = buildCampaignRows(
      [lead("a", "PYPL Jan"), lead("a", "PYPL Jan", "puppy_finder"), lead("b", "pypl  jan"), lead("c", "Evergreen", "puppy_finder"), lead("d", null)],
      [manual(6000, "PYPL Jan"), manual(3000, null), manual(1500, "Brand Video")],
    );
    assert.equal(unassignedSpendCents, 3000);
    const jan = rows.find((r) => r.name === "PYPL Jan")!;
    assert.deepEqual(jan, { name: "PYPL Jan", campaignId: null, spendCents: 6000, leads: 2, registrations: 2, costPerLeadCents: 3000, costPerRegistrationCents: 3000, status: "unverified" });
    const ever = rows.find((r) => r.name === "Evergreen")!;
    assert.deepEqual([ever.spendCents, ever.costPerLeadCents, ever.status], [null, null, "unverified"]);
    const brand = rows.find((r) => r.name === "Brand Video")!;
    assert.deepEqual([brand.leads, brand.spendCents, brand.costPerLeadCents], [0, 1500, null]);
    assert.equal(rows[0].name, "PYPL Jan", "most leads first");
  });

  it("nothing at all -> no rows", () => {
    assert.deepEqual(buildCampaignRows([], []), { rows: [], unassignedSpendCents: 0 });
  });

  it("status is never Active unless verified by Meta", () => {
    const { rows } = buildCampaignRows([lead("a", "PYPL Jan")], [manual(100, "PYPL Jan")]);
    assert.equal(rows[0].status, "unverified");
  });

  it("matches by campaign ID first, even when the UTM name differs from Meta's name", () => {
    const { rows } = buildCampaignRows(
      [
        lead("a", "PYPL - Comeback Campaign - Ad#1", "pypl", [COMEBACK.id]),
        lead("b", "PYPL - Comeback Campaign - Ad#1", "pypl", [COMEBACK.id]),
        lead("c", "PYPL - Comeback Campaign - Ad#1", "puppy_finder", [COMEBACK.id]),
        // older ads: campaign ID in utm_campaign itself
        lead("d", OLD.id, "pypl", [OLD.id]),
      ],
      [metaLine(COMEBACK.id, COMEBACK.name, 9000), metaLine(OLD.id, OLD.name, 0)],
      [COMEBACK, OLD],
      true,
    );
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      name: "PYPL - Comeback Campaign",
      campaignId: COMEBACK.id,
      spendCents: 9000,
      leads: 3,
      registrations: 2,
      costPerLeadCents: 3000,
      costPerRegistrationCents: 4500,
      status: "active",
    });
    assert.deepEqual([rows[1].name, rows[1].status, rows[1].spendCents], ["PYPL Evergreen", "paused", 0]);
  });

  it("falls back to Meta campaign name when the lead has no campaign ID", () => {
    const { rows } = buildCampaignRows([lead("a", "pypl - comeback  campaign")], [], [COMEBACK], true);
    assert.deepEqual([rows[0].name, rows[0].campaignId, rows[0].spendCents, rows[0].status], [COMEBACK.name, COMEBACK.id, 0, "active"]);
  });

  it("an unknown campaign ID stays unverified with spend unavailable", () => {
    const { rows } = buildCampaignRows([lead("a", "Something", "pypl", ["999999999999"])], [], [COMEBACK], true);
    assert.deepEqual([rows[0].name, rows[0].spendCents, rows[0].status], ["Something", null, "unverified"]);
  });

  it("Meta campaigns that spent but brought no leads are listed", () => {
    const { rows } = buildCampaignRows([], [metaLine(COMEBACK.id, COMEBACK.name, 2500)], [COMEBACK], true);
    assert.deepEqual([rows[0].leads, rows[0].spendCents, rows[0].costPerLeadCents], [0, 2500, null]);
  });

  it("maps Meta effective_status", () => {
    assert.equal(campaignStatusFromMeta("ACTIVE"), "active");
    assert.equal(campaignStatusFromMeta("CAMPAIGN_PAUSED"), "paused");
    assert.equal(campaignStatusFromMeta("ARCHIVED"), "ended");
    assert.equal(campaignStatusFromMeta("WITH_ISSUES"), "issue");
    assert.equal(campaignStatusFromMeta("IN_PROCESS"), "in_review");
    assert.equal(campaignStatusFromMeta("SOMETHING_NEW"), "unverified");
    assert.equal(campaignStatusFromMeta(undefined), "unverified");
  });

  it("campaign ID candidates: utm_id, then numeric utm_campaign", () => {
    const src = (o: Record<string, string | null>) => ({ utmSource: null, utmMedium: null, utmCampaign: null, utmContent: null, utmTerm: null, utmId: null, facebookClick: false, landingVisitorId: null, ...o });
    assert.deepEqual(campaignIdsOf(src({ utmId: COMEBACK.id, utmCampaign: "PYPL - Comeback" })), [COMEBACK.id]);
    assert.deepEqual(campaignIdsOf(src({ utmCampaign: OLD.id })), [OLD.id]);
    assert.deepEqual(campaignIdsOf(src({}), { utmSource: "fb", utmMedium: "paid", utmCampaign: OLD.id }), [OLD.id]);
    assert.deepEqual(campaignIdsOf(src({ utmCampaign: "Ad#1" })), []);
  });
});

describe("sales revenue (recorded sale prices of puppies marked sold)", () => {
  it("uses the sale record's price, else the puppy's recorded sale price; never list price", () => {
    const r = summarizeSoldPuppies(
      [
        { id: "p1", salePriceCents: null },
        { id: "p2", salePriceCents: 95000 },
        { id: "p3", salePriceCents: null },
      ],
      [
        { puppyId: "p1", salePriceCents: 100000, status: "refunded", createdAt: "2026-12-01T00:00:00Z" },
        { puppyId: "p1", salePriceCents: 120000, status: "active", createdAt: "2026-11-01T00:00:00Z" },
        { puppyId: "p3", salePriceCents: 50000, status: "cancelled", createdAt: "2026-12-01T00:00:00Z" },
      ],
    );
    assert.deepEqual(r, { revenueCents: 120000 + 95000, puppiesSold: 3, unpriced: 1 });
  });
  it("puppies sold with no recorded price count as sold, add nothing", () => {
    assert.deepEqual(summarizeSoldPuppies([{ id: "a", salePriceCents: null }], []), { revenueCents: 0, puppiesSold: 1, unpriced: 1 });
    assert.deepEqual(summarizeSoldPuppies([], []), { revenueCents: 0, puppiesSold: 0, unpriced: 0 });
  });
  it("between two sale records of the same status, the newest wins", () => {
    const r = summarizeSoldPuppies([{ id: "a", salePriceCents: null }], [
      { puppyId: "a", salePriceCents: 100, status: "active", createdAt: "2026-12-01T00:00:00Z" },
      { puppyId: "a", salePriceCents: 200, status: "active", createdAt: "2026-12-02T00:00:00.000+00:00" },
    ]);
    assert.equal(r.revenueCents, 200);
  });
});

describe("incomplete visitor tracking", () => {
  const d = (s: string) => new Date(s);
  it("flags any period overlapping Dec 2 - Dec 25, 2026", () => {
    assert.equal(overlapsVisitorTrackingGap(d("2026-11-25T05:00:00Z"), d("2026-12-25T20:00:00Z")), true);
    assert.equal(overlapsVisitorTrackingGap(d("2026-12-19T05:00:00Z"), d("2026-12-25T20:00:00Z")), true);
    assert.equal(overlapsVisitorTrackingGap(d("2026-12-25T05:00:00Z"), d("2026-12-25T20:00:00Z")), true, "today still includes the morning before tracking restarted");
  });
  it("periods entirely before or after are complete", () => {
    assert.equal(overlapsVisitorTrackingGap(d("2026-11-01T04:00:00Z"), d("2026-12-01T05:00:00Z")), false);
    assert.equal(overlapsVisitorTrackingGap(d("2026-12-26T05:00:00Z"), d("2027-01-02T05:00:00Z")), false);
  });
});
