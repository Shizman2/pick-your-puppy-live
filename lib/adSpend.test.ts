/**
 * getCombinedAdSpend with Meta (fetch) and the database faked: Meta spend
 * replaces manual Meta entries, other platforms still count, Meta failures
 * fall back to manual entries without throwing, and nothing is ever written.
 * Run: node --experimental-test-module-mocks --import ./scripts/ts-test-loader.mjs --test lib/adSpend.test.ts
 */
import { describe, it, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

// next/cache only works inside Next: pass-through here.
// registerHooks exists at runtime (Node 22.15+) but isn't in this project's @types/node yet.
(nodeModule as any).registerHooks({
  resolve(specifier: string, context: unknown, nextResolve: (s: string, c: unknown) => unknown) {
    if (specifier === "next/cache") return { url: "data:text/javascript,export const unstable_cache = (fn) => fn;", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const TOKEN = "EAAtest-secret-token";
let manualRows: any[] = [];
let manualQuery: Record<string, string> = {};
const writes: string[] = [];
const db = {
  from(table: string) {
    assert.equal(table, "ad_spend_entries");
    const q: any = {
      select: () => q,
      gte: (_c: string, v: string) => ((manualQuery.gte = v), q),
      lte: (_c: string, v: string) => ((manualQuery.lte = v), q),
      insert: () => (writes.push("insert"), q),
      update: () => (writes.push("update"), q),
      delete: () => (writes.push("delete"), q),
      then: (res: any) => res({ data: manualRows, error: null }),
    };
    return q;
  },
};
const here = (p: string) => new URL(p, import.meta.url).href;
mock.module(here("./supabase/admin.ts"), { namedExports: { createAdminClient: () => db } });

const { getCombinedAdSpend, getAdSpendTotal } = await import("./adSpend");

const realFetch = globalThis.fetch;
let metaCalls: { url: URL; method: string }[] = [];
function fakeMeta(handler: (url: URL) => { status?: number; body: unknown }) {
  globalThis.fetch = (async (input: URL | string, init: RequestInit) => {
    const url = new URL(String(input));
    metaCalls.push({ url, method: init.method || "GET" });
    const r = handler(url);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as typeof fetch;
}
const healthyMeta = (url: URL) => {
  if (url.pathname.endsWith("/insights"))
    return {
      body: {
        data: [
          { campaign_id: "120253179928730660", campaign_name: "PYPL - Comeback", spend: "40.10", date_start: "2026-12-24", date_stop: "2026-12-24" },
          { campaign_id: "120253179928730660", campaign_name: "PYPL - Comeback", spend: "35.00", date_start: "2026-12-25", date_stop: "2026-12-25" },
        ],
      },
    };
  // Real production behaviour (2026-12-25): DELETED in the status filter is rejected.
  if (url.pathname.endsWith("/campaigns") && (url.searchParams.get("effective_status") || "").includes("DELETED"))
    return { status: 400, body: { error: { message: "Invalid parameter", code: 100, error_subcode: 1815001, type: "OAuthException", error_user_title: "Cannot Request for Deleted Objects" } } };
  if (url.pathname.endsWith("/campaigns")) return { body: { data: [{ id: "120253179928730660", name: "PYPL - Comeback", status: "ACTIVE", effective_status: "ACTIVE" }] } };
  return { body: { id: "act_1", name: "A", currency: "USD", timezone_name: "America/New_York", account_status: 1 } };
};

const start = new Date("2026-12-24T05:00:00Z"); // Dec 24 00:00 New York
const end = new Date("2026-12-26T05:00:00Z");

beforeEach(() => {
  metaCalls = [];
  manualQuery = {};
  manualRows = [
    { amount_cents: 5000, platform: "meta", campaign_name: "PYPL", spend_date: "2026-12-24" },
    { amount_cents: 2000, platform: "google", campaign_name: "Search", spend_date: "2026-12-25" },
  ];
  process.env.META_ADS_ACCESS_TOKEN = TOKEN;
  process.env.META_AD_ACCOUNT_ID = "5214890305202722";
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("getCombinedAdSpend", () => {
  it("connected: Meta spend + Google entry; the manual Meta entry is not double counted", async () => {
    fakeMeta(healthyMeta);
    const r = await getCombinedAdSpend(start, end);
    assert.equal(r.meta.state, "connected");
    assert.equal(r.metaCents, 7510);
    assert.equal(r.manualCents, 2000);
    assert.equal(r.totalCents, 9510);
    assert.equal(r.ignoredManualMetaCents, 5000);
    assert.deepEqual(r.metaCampaigns, [{ id: "120253179928730660", name: "PYPL - Comeback", effectiveStatus: "ACTIVE" }]);
    const insights = metaCalls.find((c) => c.url.pathname.endsWith("/insights"))!;
    assert.deepEqual(JSON.parse(insights.url.searchParams.get("time_range")!), { since: "2026-12-24", until: "2026-12-25" });
    assert.deepEqual(manualQuery, { gte: "2026-12-24", lte: "2026-12-25" });
    assert.ok(metaCalls.every((c) => c.method === "GET"), "read-only");
    assert.ok(metaCalls.every((c) => !c.url.href.includes(TOKEN)), "token never in URL");
    assert.deepEqual(writes, []);
    assert.equal(await getAdSpendTotal(start, end), 9510);
  });

  it("requests the dashboard's own calendar days even when the ad account is on Los Angeles time", async () => {
    fakeMeta((url) => (url.pathname.endsWith("/insights") || url.pathname.endsWith("/campaigns") ? healthyMeta(url) : { body: { timezone_name: "America/Los_Angeles", account_status: 1 } }));
    const r = await getCombinedAdSpend(start, end);
    const insights = metaCalls.find((c) => c.url.pathname.endsWith("/insights"))!;
    // Dec 24 00:00 New York is Dec 23 21:00 in Los Angeles - must NOT pull in Dec 23.
    assert.deepEqual(JSON.parse(insights.url.searchParams.get("time_range")!), { since: "2026-12-24", until: "2026-12-25" });
    assert.deepEqual(r.meta, { state: "connected", accountTimezone: "America/Los_Angeles" });
  });

  it("'Today' is one day", async () => {
    fakeMeta(healthyMeta);
    await getCombinedAdSpend(new Date("2026-12-25T05:00:00Z"), new Date("2026-12-25T19:00:00Z"));
    const insights = metaCalls.find((c) => c.url.pathname.endsWith("/insights"))!;
    assert.deepEqual(JSON.parse(insights.url.searchParams.get("time_range")!), { since: "2026-12-25", until: "2026-12-25" });
  });

  it("expired token: falls back to manual entries (Meta ones included), flags renewal, doesn't throw", async () => {
    fakeMeta(() => ({ status: 400, body: { error: { message: `Error validating access token ${TOKEN}`, code: 190, type: "OAuthException" } } }));
    const r = await getCombinedAdSpend(start, end);
    assert.equal(r.meta.state, "error");
    if (r.meta.state === "error") {
      assert.equal(r.meta.kind, "token");
      assert.ok(!r.meta.message.includes(TOKEN));
      assert.match(r.meta.message, /^Meta error 190 \(OAuthException\) on ad account: Error validating access token \[hidden\]/);
    }
    assert.deepEqual([r.totalCents, r.metaCents, r.known], [7000, null, true]);
  });

  it("ad account not found / not shared: setup error with Meta's code and text", async () => {
    fakeMeta(() => ({ status: 400, body: { error: { message: "Unsupported get request. Object with ID 'act_5214890305202722' does not exist, cannot be loaded due to missing permissions", code: 100, error_subcode: 33, type: "GraphMethodException" } } }));
    const r = await getCombinedAdSpend(start, end);
    assert.equal(r.meta.state, "error");
    if (r.meta.state === "error") {
      assert.equal(r.meta.kind, "setup");
      assert.match(r.meta.message, /^Meta error 100\/33 \(GraphMethodException\) on ad account: Unsupported get request/);
    }
  });

  it("names the failing request and includes Meta's explanation", async () => {
    fakeMeta((url) =>
      url.pathname.endsWith("/insights")
        ? { status: 400, body: { error: { message: "Invalid parameter", code: 100, error_subcode: 1815001, type: "OAuthException", error_user_msg: "Explain", fbtrace_id: "T1" } } }
        : healthyMeta(url),
    );
    const r = await getCombinedAdSpend(start, end);
    assert.equal(r.meta.state, "error");
    if (r.meta.state === "error") assert.equal(r.meta.message, "Meta error 100/1815001 (OAuthException) on insights 2026-12-24..2026-12-25: Invalid parameter - Explain [trace T1]");
  });

  it("network failure: same fallback", async () => {
    globalThis.fetch = (async () => {
      throw new Error("ECONNRESET");
    }) as typeof fetch;
    const r = await getCombinedAdSpend(start, end);
    assert.deepEqual([r.meta.state, r.totalCents], ["error", 7000]);
  });

  it("not configured: manual entries exactly as before, Meta never called", async () => {
    delete process.env.META_ADS_ACCESS_TOKEN;
    fakeMeta(healthyMeta);
    const r = await getCombinedAdSpend(start, end);
    assert.deepEqual([r.meta.state, r.totalCents, metaCalls.length], ["not_configured", 7000, 0]);
  });
});
