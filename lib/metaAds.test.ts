import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { getMetaAccount, getMetaCampaigns, getMetaDailySpend, metaAdsConfig, spendToCents } from "./metaAds";

const TOKEN = "EAAtesttoken123456";
const realFetch = globalThis.fetch;
let calls: { url: string; init: RequestInit }[] = [];

function respond(body: unknown, status = 200) {
  globalThis.fetch = (async (url: URL | string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(typeof body === "function" ? (body as any)(calls.length) : body), { status });
  }) as typeof fetch;
}

beforeEach(() => {
  calls = [];
  process.env.META_ADS_ACCESS_TOKEN = TOKEN;
  process.env.META_AD_ACCOUNT_ID = "5214890305202722";
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("config: requires token and a numeric account id; accepts act_ prefix", () => {
  assert.deepEqual(metaAdsConfig(), { token: TOKEN, accountId: "5214890305202722" });
  process.env.META_AD_ACCOUNT_ID = "act_5214890305202722";
  assert.equal(metaAdsConfig()?.accountId, "5214890305202722");
  process.env.META_AD_ACCOUNT_ID = "abc";
  assert.equal(metaAdsConfig(), null);
  process.env.META_AD_ACCOUNT_ID = "1";
  process.env.META_ADS_ACCESS_TOKEN = " ";
  assert.equal(metaAdsConfig(), null);
});

test("only GET, token in header and never in the URL", async () => {
  respond({ id: "act_1", name: "A", currency: "USD", timezone_name: "America/New_York", account_status: 1 });
  const r = await getMetaAccount(metaAdsConfig()!);
  assert.equal(r.ok, true);
  assert.equal(calls[0].init.method, "GET");
  assert.ok(!calls[0].url.includes(TOKEN));
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Bearer ${TOKEN}`);
  assert.ok(calls[0].url.startsWith("https://graph.facebook.com/v25.0/act_5214890305202722?"));
});

test("errors are returned with the token scrubbed", async () => {
  respond({ error: { message: `Invalid token ${TOKEN} expired`, code: 190, type: "OAuthException", error_subcode: 463 } }, 400);
  const r = await getMetaAccount(metaAdsConfig()!);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.equal(r.error.code, 190);
  assert.equal(r.error.subcode, 463);
  assert.ok(!r.error.message.includes(TOKEN));
  assert.match(r.error.message, /\[hidden\]/);
});

test("keeps Meta's plain-language explanation and trace id", async () => {
  respond({ error: { message: "Invalid parameter", code: 100, error_subcode: 1815001, type: "OAuthException", error_user_title: "Bad value", error_user_msg: `Param x is wrong ${TOKEN}`, fbtrace_id: "Abc123" } }, 400);
  const r = await getMetaAccount(metaAdsConfig()!);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.deepEqual([r.error.code, r.error.subcode, r.error.userTitle, r.error.traceId], [100, 1815001, "Bad value", "Abc123"]);
  assert.ok(!r.error.userMessage!.includes(TOKEN));
});

test("network failures don't throw", async () => {
  globalThis.fetch = (async () => { throw new Error(`boom ${TOKEN}`); }) as typeof fetch;
  const r = await getMetaAccount(metaAdsConfig()!);
  assert.equal(r.ok, false);
  if (!r.ok) assert.ok(!r.error.message.includes(TOKEN));
});

test("insights follow paging and request daily campaign rows", async () => {
  respond((n: number) =>
    n === 1
      ? { data: [{ campaign_id: "1", campaign_name: "C", spend: "10.50", date_start: "2026-12-24", date_stop: "2026-12-24" }], paging: { cursors: { after: "X" }, next: "https://graph.facebook.com/next" } }
      : { data: [{ campaign_id: "1", campaign_name: "C", spend: "4.25", date_start: "2026-12-25", date_stop: "2026-12-25" }], paging: { cursors: { after: "Y" } } }
  );
  const r = await getMetaDailySpend(metaAdsConfig()!, "2026-12-01", "2026-12-25");
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.data.length, 2);
  assert.equal(calls.length, 2);
  const u = new URL(calls[0].url);
  assert.equal(u.searchParams.get("level"), "campaign");
  assert.equal(u.searchParams.get("time_increment"), "1");
  assert.deepEqual(JSON.parse(u.searchParams.get("time_range")!), { since: "2026-12-01", until: "2026-12-25" });
  assert.equal(new URL(calls[1].url).searchParams.get("after"), "X");
});

test("campaigns: unfiltered list + archived, merged; never requests DELETED", async () => {
  respond((n: number) =>
    n === 1
      ? { data: [{ id: "1", name: "Comeback", status: "ACTIVE", effective_status: "ACTIVE" }, { id: "2", name: "Q4", status: "PAUSED", effective_status: "PAUSED" }] }
      : { data: [{ id: "3", name: "Old", status: "ARCHIVED", effective_status: "ARCHIVED" }] },
  );
  const r = await getMetaCampaigns(metaAdsConfig()!);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(r.data.map((c) => [c.id, c.effective_status]), [["1", "ACTIVE"], ["2", "PAUSED"], ["3", "ARCHIVED"]]);
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[0].url).searchParams.get("effective_status"), null);
  assert.equal(new URL(calls[1].url).searchParams.get("effective_status"), JSON.stringify(["ARCHIVED"]));
  assert.ok(calls.every((c) => !(new URL(c.url).searchParams.get("effective_status") || "").includes("DELETED")));
});

test("campaigns: an error on either request is reported, not hidden", async () => {
  respond((n: number) => (n === 2 ? { error: { message: "expired", code: 190, type: "OAuthException" } } : { data: [] }));
  const r = await getMetaCampaigns(metaAdsConfig()!);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error.code, 190);
});

test("spendToCents", () => {
  assert.equal(spendToCents("12.34"), 1234);
  assert.equal(spendToCents("0.1"), 10);
  assert.equal(spendToCents(undefined), 0);
  assert.equal(spendToCents("x"), 0);
});
