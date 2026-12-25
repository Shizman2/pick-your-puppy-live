import "server-only";

/**
 * Read-only Meta Marketing API client (ads_read). Only GET requests are
 * ever made - nothing here can create, edit, pause or delete ads.
 *
 * The token is sent in the Authorization header (never in a URL), and is
 * scrubbed from any error text before it leaves this module, so it can't
 * reach logs, responses or the browser.
 */

export const META_API_VERSION = "v25.0";
const GRAPH = `https://graph.facebook.com/${META_API_VERSION}`;

export type MetaConfig = { token: string; accountId: string };

export function metaAdsConfig(): MetaConfig | null {
  const token = (process.env.META_ADS_ACCESS_TOKEN || "").trim();
  const raw = (process.env.META_AD_ACCOUNT_ID || "").trim().replace(/^act_/, "");
  if (!token || !/^\d+$/.test(raw)) return null;
  return { token, accountId: raw };
}

export type MetaError = {
  code: number | null;
  subcode: number | null;
  type: string | null;
  message: string;
  /** Meta's plain-language explanation (error_user_title / error_user_msg), when given. */
  userTitle?: string | null;
  userMessage?: string | null;
  traceId?: string | null;
  /** Which request failed, e.g. "insights" - set by the caller. */
  request?: string;
};
export type MetaResult<T> = { ok: true; data: T } | { ok: false; error: MetaError };

function scrub(text: string, token: string): string {
  return token ? text.split(token).join("[hidden]") : text;
}

export async function metaGet<T>(cfg: MetaConfig, path: string, params: Record<string, string>): Promise<MetaResult<T>> {
  const url = new URL(`${GRAPH}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${cfg.token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const body = (await res.json().catch(() => null)) as any;
    if (!res.ok || body?.error) {
      const e = body?.error || {};
      return {
        ok: false,
        error: {
          code: typeof e.code === "number" ? e.code : res.status,
          subcode: typeof e.error_subcode === "number" ? e.error_subcode : null,
          type: typeof e.type === "string" ? e.type : null,
          message: scrub(String(e.message || `HTTP ${res.status}`), cfg.token).slice(0, 300),
          userTitle: typeof e.error_user_title === "string" ? scrub(e.error_user_title, cfg.token).slice(0, 200) : null,
          userMessage: typeof e.error_user_msg === "string" ? scrub(e.error_user_msg, cfg.token).slice(0, 400) : null,
          traceId: typeof e.fbtrace_id === "string" ? e.fbtrace_id.slice(0, 64) : null,
        },
      };
    }
    return { ok: true, data: body as T };
  } catch (err) {
    return { ok: false, error: { code: null, subcode: null, type: "network", message: scrub(String((err as Error)?.message || err), cfg.token).slice(0, 300) } };
  }
}

/** Follows paging.next (same host, token still only in the header). */
async function metaGetAll<T>(cfg: MetaConfig, path: string, params: Record<string, string>, maxPages = 20): Promise<MetaResult<T[]>> {
  const out: T[] = [];
  let after: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const r: MetaResult<{ data: T[]; paging?: { cursors?: { after?: string }; next?: string } }> = await metaGet(cfg, path, after ? { ...params, after } : params);
    if (!r.ok) return r;
    out.push(...(r.data.data || []));
    after = r.data.paging?.next ? r.data.paging?.cursors?.after || null : null;
    if (!after) break;
  }
  return { ok: true, data: out };
}

export type MetaAccount = { id: string; name: string; currency: string; timezone_name: string; account_status: number };
export function getMetaAccount(cfg: MetaConfig) {
  return metaGet<MetaAccount>(cfg, `act_${cfg.accountId}`, { fields: "id,name,currency,timezone_name,account_status" });
}

export type MetaCampaign = { id: string; name: string; status: string; effective_status: string; objective?: string; start_time?: string; stop_time?: string };
/**
 * Campaigns with their real Meta status, from two requests verified on
 * production (2026-12-25):
 *   1. no status filter - every campaign that isn't archived or deleted
 *      (active, paused, in review, with issues, ...);
 *   2. effective_status ["ARCHIVED"] - archived campaigns, which can still
 *      carry spend in a past date range.
 * DELETED is never requested: Meta rejects it on this endpoint
 * (100/1815001 "Cannot Request for Deleted Objects").
 */
export async function getMetaCampaigns(cfg: MetaConfig): Promise<MetaResult<MetaCampaign[]>> {
  const path = `act_${cfg.accountId}/campaigns`;
  const fields = "id,name,status,effective_status,objective,start_time,stop_time";
  const [current, archived] = await Promise.all([
    metaGetAll<MetaCampaign>(cfg, path, { fields, limit: "100" }),
    metaGetAll<MetaCampaign>(cfg, path, { fields, effective_status: JSON.stringify(["ARCHIVED"]), limit: "100" }),
  ]);
  if (!current.ok) return current;
  if (!archived.ok) return archived;
  const byId = new Map<string, MetaCampaign>();
  for (const c of [...current.data, ...archived.data]) if (!byId.has(c.id)) byId.set(c.id, c);
  return { ok: true, data: [...byId.values()] };
}

export type MetaDailySpend = { campaign_id: string; campaign_name: string; spend: string; impressions?: string; clicks?: string; date_start: string; date_stop: string };
/** Daily spend per campaign; dates are YYYY-MM-DD in the ad account's timezone. */
export function getMetaDailySpend(cfg: MetaConfig, since: string, until: string) {
  return metaGetAll<MetaDailySpend>(cfg, `act_${cfg.accountId}/insights`, {
    level: "campaign",
    fields: "campaign_id,campaign_name,spend,impressions,clicks",
    time_range: JSON.stringify({ since, until }),
    time_increment: "1",
    limit: "500",
  });
}

/** Meta spend strings are decimal account-currency units ("12.34"). */
export function spendToCents(spend: string | undefined): number {
  const n = Number(spend);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}
