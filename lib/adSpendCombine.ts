/**
 * Combines Meta Ads spend (pulled automatically) with manual Ad Spend
 * entries. Pure, no I/O - see getCombinedAdSpend in lib/adSpend.ts.
 *
 * Duplicate protection: while Meta is connected and answering, manual
 * entries with platform "meta" are NOT counted (Meta's own numbers
 * replace them). If Meta isn't configured or can't be reached, manual
 * Meta entries count as before, so nothing silently drops to $0.
 * Manual entries for every other platform (Google, TikTok, Other) always
 * count.
 */

export type ManualSpendEntry = { amountCents: number; platform: string; campaignName: string | null; spendDate: string };
export type MetaCampaignSpend = { campaignId: string; campaignName: string; amountCents: number };
export type MetaCampaignInfo = { id: string; name: string; effectiveStatus: string };

export type MetaSpendState =
  | { state: "connected"; accountTimezone: string | null }
  | { state: "not_configured" }
  /** kind: token = token expired/revoked/lacks permission; setup = ad account not found or not shared with the token; temporary = anything else. message = Meta's own error code and text (token scrubbed). */
  | { state: "error"; message: string; kind: MetaErrorKind };

export type MetaErrorKind = "token" | "setup" | "temporary";

export type SpendLine = { source: "meta" | "manual"; campaignId: string | null; campaignName: string | null; amountCents: number };

export type CombinedAdSpend = {
  meta: MetaSpendState;
  /** Everything counted: Meta (when connected) + manual entries not replaced by Meta. */
  totalCents: number;
  /** Meta's own spend for the period; null when Meta isn't connected. */
  metaCents: number | null;
  /** Manual entries that were counted. */
  manualCents: number;
  /** Manual Meta entries left out because Meta's own numbers replace them. */
  ignoredManualMetaCents: number;
  ignoredManualMetaEntries: number;
  /** True when the total is backed by real data (Meta connected, or manual entries counted). False = unknown, not $0. */
  known: boolean;
  lines: SpendLine[];
  metaCampaigns: MetaCampaignInfo[];
};

export function combineAdSpend(
  manual: ManualSpendEntry[],
  meta:
    | { state: "connected"; accountTimezone: string | null; spend: MetaCampaignSpend[]; campaigns: MetaCampaignInfo[] }
    | { state: "not_configured" }
    | { state: "error"; message: string; kind: MetaErrorKind },
): CombinedAdSpend {
  const connected = meta.state === "connected";
  const lines: SpendLine[] = [];
  let manualCents = 0;
  let ignoredCents = 0;
  let ignoredEntries = 0;
  let countedManualEntries = 0;

  for (const e of manual) {
    if (connected && e.platform === "meta") {
      ignoredCents += e.amountCents;
      ignoredEntries++;
      continue;
    }
    manualCents += e.amountCents;
    countedManualEntries++;
    lines.push({ source: "manual", campaignId: null, campaignName: e.campaignName?.trim() || null, amountCents: e.amountCents });
  }

  let metaCents: number | null = null;
  if (meta.state === "connected") {
    metaCents = 0;
    for (const s of meta.spend) {
      metaCents += s.amountCents;
      lines.push({ source: "meta", campaignId: s.campaignId, campaignName: s.campaignName, amountCents: s.amountCents });
    }
  }

  const state: MetaSpendState =
    meta.state === "connected"
      ? { state: "connected", accountTimezone: meta.accountTimezone }
      : meta.state === "error"
        ? { state: "error", message: meta.message, kind: meta.kind }
        : { state: "not_configured" };

  return {
    meta: state,
    totalCents: (metaCents ?? 0) + manualCents,
    metaCents,
    manualCents,
    ignoredManualMetaCents: ignoredCents,
    ignoredManualMetaEntries: ignoredEntries,
    known: connected || countedManualEntries > 0,
    lines,
    metaCampaigns: meta.state === "connected" ? meta.campaigns : [],
  };
}

/**
 * Sorts a Meta error: 190/102 (expired or invalid token), 10/200/3 and the
 * 2xx permission range (token lacks permission) -> token; 100 with subcode
 * 33 ("object does not exist, cannot be loaded due to missing permissions")
 * or 803 (unknown alias) -> setup (wrong ad account ID, or the ad account
 * isn't assigned to the system user); anything else -> temporary.
 */
export function classifyMetaError(code: number | null, subcode: number | null): MetaErrorKind {
  if (code === 190 || code === 102 || code === 10 || code === 3 || (code !== null && code >= 200 && code <= 299)) return "token";
  if ((code === 100 && subcode === 33) || code === 803) return "setup";
  return "temporary";
}

/** Short plain-English line for the dashboards; null when there's nothing to say. */
export function metaSpendNote(meta: MetaSpendState): string | null {
  if (meta.state === "connected") return "Meta spend synced automatically";
  if (meta.state !== "error") return null;
  if (meta.kind === "token") return "Meta connection needs renewing - showing manual entries only";
  if (meta.kind === "setup") return "Meta can't open this ad account - showing manual entries only";
  return "Meta Ads unavailable right now - showing manual entries only";
}

/** Meta's own error (code and text, token already scrubbed) for admins; null unless there's an error. */
export function metaErrorDetail(meta: MetaSpendState): string | null {
  return meta.state === "error" ? meta.message : null;
}
