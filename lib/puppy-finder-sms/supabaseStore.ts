import "server-only";
import { createAdminClient } from "../supabase/admin";
import type { NewPfRecord, PfRecord, PfStore } from "./engine";
import type { MarketingStore } from "../marketing-sms/engine";

/**
 * puppy_finder_sms (supabase/047), via the server-only admin client. Holds the
 * rows of every SMS program (Puppy Finder, puppy listing inquiries), told
 * apart by consent_source, and each row's Offers & Puppy Updates marketing
 * state (048, marketing_* columns; lib/marketing-sms).
 */

const TABLE = "puppy_finder_sms";

const COLUMNS: Record<keyof PfRecord, string> = {
  id: "id",
  inquiryId: "inquiry_id",
  contactId: "contact_id",
  updatesConsent: "updates_consent",
  updatesConsentText: "updates_consent_text",
  updatesConsentVersion: "updates_consent_version",
  updatesConsentedAt: "updates_consented_at",
  offersConsent: "offers_consent",
  offersConsentText: "offers_consent_text",
  offersConsentVersion: "offers_consent_version",
  offersConsentedAt: "offers_consented_at",
  consentSource: "consent_source",
  sourceUrl: "source_url",
  consentIp: "consent_ip",
  consentUserAgent: "consent_user_agent",
  phoneE164: "phone_e164",
  firstName: "first_name",
  lastName: "last_name",
  email: "email",
  status: "status",
  skipReason: "skip_reason",
  roezanListId: "roezan_list_id",
  roezanContactId: "roezan_contact_id",
  listStatus: "list_status",
  confirmationText: "confirmation_text",
  confirmationSentAt: "confirmation_sent_at",
  attempts: "attempts",
  nextAttemptAt: "next_attempt_at",
  claimedAt: "claimed_at",
  lastError: "last_error",
  lastHttpStatus: "last_http_status",
  marketingStatus: "marketing_status",
  marketingSkipReason: "marketing_skip_reason",
  marketingListId: "marketing_list_id",
  marketingListStatus: "marketing_list_status",
  marketingConfirmationText: "marketing_confirmation_text",
  marketingConfirmationSentAt: "marketing_confirmation_sent_at",
  marketingAttempts: "marketing_attempts",
  marketingNextAttemptAt: "marketing_next_attempt_at",
  marketingClaimedAt: "marketing_claimed_at",
  marketingLastError: "marketing_last_error",
  marketingLastHttpStatus: "marketing_last_http_status",
  createdAt: "created_at",
};
const SELECT = Object.values(COLUMNS).join(", ");

function toRow(rec: Partial<PfRecord>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    const col = COLUMNS[k as keyof PfRecord];
    if (col && v !== undefined && k !== "id" && k !== "createdAt") row[col] = v;
  }
  return row;
}

function fromRow(row: Record<string, unknown>): PfRecord {
  const rec: Record<string, unknown> = {};
  for (const [k, col] of Object.entries(COLUMNS)) rec[k] = row[col] ?? null;
  rec.attempts = Number(row.attempts ?? 0);
  rec.marketingAttempts = Number(row.marketing_attempts ?? 0);
  return rec as PfRecord;
}

const rows = (data: unknown) => ((data || []) as Record<string, unknown>[]).map(fromRow);

export class SupabasePfStore implements PfStore, MarketingStore {
  private db = createAdminClient();

  async insert(rec: NewPfRecord): Promise<PfRecord> {
    const { data, error } = await this.db.from(TABLE).insert(toRow(rec)).select(SELECT).single();
    if (error) throw new Error(`${TABLE} insert: ${error.message}`);
    return fromRow(data as unknown as Record<string, unknown>);
  }

  async claim(id: string, now: Date, staleBefore: Date): Promise<PfRecord | null> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ status: "in_progress", claimed_at: now.toISOString(), updated_at: now.toISOString() })
      .eq("id", id)
      .or(`status.eq.pending,and(status.eq.in_progress,claimed_at.lt."${staleBefore.toISOString()}")`)
      .select(SELECT);
    if (error) throw new Error(`${TABLE} claim: ${error.message}`);
    const r = rows(data);
    return r.length ? r[0] : null;
  }

  async listDue(now: Date, staleBefore: Date, limit: number, consentSource: string): Promise<PfRecord[]> {
    const { data, error } = await this.db
      .from(TABLE)
      .select(SELECT)
      .eq("consent_source", consentSource)
      .or(`and(status.eq.pending,next_attempt_at.lte."${now.toISOString()}"),and(status.eq.in_progress,claimed_at.lt."${staleBefore.toISOString()}")`)
      .order("created_at", { ascending: true })
      .limit(limit);
    if (error) throw new Error(`${TABLE} list: ${error.message}`);
    return rows(data);
  }

  async update(id: string, patch: Partial<PfRecord>): Promise<void> {
    const { error } = await this.db.from(TABLE).update({ ...toRow(patch), updated_at: new Date().toISOString() }).eq("id", id);
    if (error) throw new Error(`${TABLE} update: ${error.message}`);
  }

  async claimMarketing(id: string, now: Date, staleBefore: Date): Promise<PfRecord | null> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ marketing_status: "in_progress", marketing_claimed_at: now.toISOString(), updated_at: now.toISOString() })
      .eq("id", id)
      .or(`marketing_status.eq.pending,and(marketing_status.eq.in_progress,marketing_claimed_at.lt."${staleBefore.toISOString()}")`)
      .select(SELECT);
    if (error) throw new Error(`${TABLE} marketing claim: ${error.message}`);
    const r = rows(data);
    return r.length ? r[0] : null;
  }

  async listMarketingDue(now: Date, staleBefore: Date, limit: number): Promise<PfRecord[]> {
    const { data, error } = await this.db
      .from(TABLE)
      .select(SELECT)
      .or(
        `and(marketing_status.eq.pending,marketing_next_attempt_at.lte."${now.toISOString()}"),and(marketing_status.eq.in_progress,marketing_claimed_at.lt."${staleBefore.toISOString()}")`,
      )
      .order("created_at", { ascending: true })
      .limit(limit);
    if (error) throw new Error(`${TABLE} marketing list: ${error.message}`);
    return rows(data);
  }

  async marketingRowsForPhone(phoneE164: string, since: Date, excludeId: string): Promise<PfRecord[]> {
    const { data, error } = await this.db
      .from(TABLE)
      .select(SELECT)
      .eq("phone_e164", phoneE164)
      .not("marketing_status", "is", null)
      .gte("created_at", since.toISOString())
      .neq("id", excludeId)
      .limit(50);
    if (error) throw new Error(`${TABLE} marketing same phone: ${error.message}`);
    return rows(data);
  }

  async samePhoneRows(phoneE164: string, since: Date, excludeId: string, consentSource: string): Promise<PfRecord[]> {
    const { data, error } = await this.db
      .from(TABLE)
      .select(SELECT)
      .eq("phone_e164", phoneE164)
      .eq("consent_source", consentSource)
      .gte("created_at", since.toISOString())
      .neq("id", excludeId)
      .limit(50);
    if (error) throw new Error(`${TABLE} same phone: ${error.message}`);
    return rows(data);
  }
}
