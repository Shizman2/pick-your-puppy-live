import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyMetaError, combineAdSpend, metaErrorDetail, metaSpendNote } from "./adSpendCombine";

const manual = [
  { amountCents: 5000, platform: "meta", campaignName: "PYPL", spendDate: "2026-12-24" },
  { amountCents: 2000, platform: "google", campaignName: "Search", spendDate: "2026-12-24" },
  { amountCents: 700, platform: "other", campaignName: null, spendDate: "2026-12-25" },
];
const metaSpend = [
  { campaignId: "1", campaignName: "PYPL - Comeback", amountCents: 8000 },
  { campaignId: "2", campaignName: "Old", amountCents: 150 },
];

describe("combineAdSpend", () => {
  it("Meta connected: Meta spend + non-Meta manual entries; manual Meta entries not double counted", () => {
    const r = combineAdSpend(manual, { state: "connected", accountTimezone: "America/New_York", spend: metaSpend, campaigns: [] });
    assert.equal(r.metaCents, 8150);
    assert.equal(r.manualCents, 2700);
    assert.equal(r.totalCents, 10850);
    assert.equal(r.ignoredManualMetaCents, 5000);
    assert.equal(r.ignoredManualMetaEntries, 1);
    assert.equal(r.known, true);
    assert.equal(r.lines.filter((l) => l.source === "meta").length, 2);
    assert.ok(!r.lines.some((l) => l.source === "manual" && l.campaignName === "PYPL"));
  });

  it("Meta connected with $0 spend is a real $0 (known)", () => {
    const r = combineAdSpend([], { state: "connected", accountTimezone: null, spend: [], campaigns: [] });
    assert.deepEqual([r.totalCents, r.metaCents, r.known], [0, 0, true]);
  });

  it("Meta not configured: every manual entry counts, as before", () => {
    const r = combineAdSpend(manual, { state: "not_configured" });
    assert.deepEqual([r.totalCents, r.metaCents, r.ignoredManualMetaCents, r.known], [7700, null, 0, true]);
  });

  it("Meta error: falls back to manual entries (including manual Meta) and says so", () => {
    const r = combineAdSpend(manual, { state: "error", message: "x", kind: "token" });
    assert.deepEqual([r.totalCents, r.metaCents, r.known], [7700, null, true]);
    assert.match(metaSpendNote(r.meta)!, /renewing/);
  });

  it("no data anywhere is unknown, not $0", () => {
    assert.equal(combineAdSpend([], { state: "not_configured" }).known, false);
    assert.equal(combineAdSpend([], { state: "error", message: "x", kind: "temporary" }).known, false);
  });

  it("notes and token problem codes", () => {
    assert.equal(metaSpendNote({ state: "not_configured" }), null);
    assert.match(metaSpendNote({ state: "connected", accountTimezone: null })!, /synced automatically/);
    assert.match(metaSpendNote({ state: "error", message: "x", kind: "temporary" })!, /unavailable/);
    assert.match(metaSpendNote({ state: "error", message: "x", kind: "setup" })!, /can't open this ad account/);
    assert.equal(metaErrorDetail({ state: "error", message: "Meta error 100/33: x", kind: "setup" }), "Meta error 100/33: x");
    assert.equal(metaErrorDetail({ state: "connected", accountTimezone: null }), null);
    assert.equal(classifyMetaError(190, 463), "token");
    assert.equal(classifyMetaError(200, null), "token");
    assert.equal(classifyMetaError(10, null), "token");
    assert.equal(classifyMetaError(100, 33), "setup");
    assert.equal(classifyMetaError(803, null), "setup");
    assert.equal(classifyMetaError(100, null), "temporary");
    assert.equal(classifyMetaError(4, 1504022), "temporary");
    assert.equal(classifyMetaError(null, null), "temporary");
  });
});
