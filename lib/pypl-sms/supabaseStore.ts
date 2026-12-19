import "server-only";
import { createAdminClient } from "../supabase/admin";
import type { NewSmsRecord, SmsRecord, SmsShow, SmsStore } from "./engine";
import type { ListUse } from "./listBinding";

/** pypl_sms_registrations (supabase/043 and 044), via the server-only admin client. */

const COLUMNS: Record<keyof SmsRecord, string> = {
  id: "id",
  inquiryId: "inquiry_id",
  eventId: "event_id",
  showAt: "show_at",
  smsConsent: "sms_consent",
  consentText: "consent_text",
  consentVersion: "consent_version",
  consentedAt: "consented_at",
  registrationSource: "registration_source",
  sourceUrl: "source_url",
  consentIp: "consent_ip",
  consentUserAgent: "consent_user_agent",
  phoneE164: "phone_e164",
  firstName: "first_name",
  lastName: "last_name",
  email: "email",
  externalId: "external_id",
  status: "status",
  skipReason: "skip_reason",
  roezanListId: "roezan_list_id",
  roezanContactId: "roezan_contact_id",
  contactCreated: "contact_created",
  attempts: "attempts",
  nextAttemptAt: "next_attempt_at",
  claimedAt: "claimed_at",
  lastError: "last_error",
  lastHttpStatus: "last_http_status",
  syncedAt: "synced_at",
};
const SELECT = Object.values(COLUMNS).join(", ");

function toRow(rec: Partial<SmsRecord>): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    const col = COLUMNS[k as keyof SmsRecord];
    if (col && v !== undefined) row[col] = v;
  }
  return row;
}

function fromRow(row: Record<string, unknown>): SmsRecord {
  const rec: Record<string, unknown> = {};
  for (const [k, col] of Object.entries(COLUMNS)) rec[k] = row[col] ?? null;
  rec.attempts = Number(row.attempts ?? 0);
  return rec as SmsRecord;
}

export class SupabaseSmsStore implements SmsStore {
  private db = createAdminClient();

  async getShow(): Promise<SmsShow | null> {
    // Same single-row convention as the rest of the app.
    const { data, error } = await this.db
      .from("events")
      .select("id, status, show_at, show_timezone, roezan_list_id, roezan_list_show_at")
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`events: ${error.message}`);
    if (!data || !data.show_at) return null;
    return {
      eventId: data.id,
      showAt: data.show_at,
      timeZone: data.show_timezone || "America/New_York",
      published: data.status === "published",
      roezanListId: typeof data.roezan_list_id === "number" ? data.roezan_list_id : null,
      roezanListShowAt: data.roezan_list_show_at ?? null,
    };
  }

  async insert(rec: NewSmsRecord): Promise<SmsRecord> {
    const { data, error } = await this.db.from("pypl_sms_registrations").insert(toRow(rec)).select(SELECT).single();
    if (error) throw new Error(`pypl_sms_registrations insert: ${error.message}`);
    return fromRow(data as unknown as Record<string, unknown>);
  }

  async claim(id: string, now: Date, staleBefore: Date): Promise<SmsRecord | null> {
    const { data, error } = await this.db
      .from("pypl_sms_registrations")
      .update({ status: "in_progress", claimed_at: now.toISOString(), updated_at: now.toISOString() })
      .eq("id", id)
      .or(`status.eq.pending,and(status.eq.in_progress,claimed_at.lt."${staleBefore.toISOString()}")`)
      .select(SELECT);
    if (error) throw new Error(`pypl_sms_registrations claim: ${error.message}`);
    const rows = (data || []) as unknown as Record<string, unknown>[];
    return rows.length ? fromRow(rows[0]) : null;
  }

  async listDue(now: Date, staleBefore: Date, limit: number): Promise<SmsRecord[]> {
    const { data, error } = await this.db
      .from("pypl_sms_registrations")
      .select(SELECT)
      .or(`and(status.eq.pending,next_attempt_at.lte."${now.toISOString()}"),and(status.eq.in_progress,claimed_at.lt."${staleBefore.toISOString()}")`)
      .order("created_at", { ascending: true })
      .limit(limit);
    if (error) throw new Error(`pypl_sms_registrations list: ${error.message}`);
    return ((data || []) as unknown as Record<string, unknown>[]).map(fromRow);
  }

  async update(id: string, patch: Partial<SmsRecord>): Promise<void> {
    const { error } = await this.db
      .from("pypl_sms_registrations")
      .update({ ...toRow(patch), updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) throw new Error(`pypl_sms_registrations update: ${error.message}`);
  }

  async listUses(listId: number): Promise<ListUse[]> {
    return getListUses(listId);
  }

  async samePhoneRows(phoneE164: string, eventId: string, excludeId: string): Promise<SmsRecord[]> {
    const { data, error } = await this.db
      .from("pypl_sms_registrations")
      .select(SELECT)
      .eq("phone_e164", phoneE164)
      .eq("event_id", eventId)
      .neq("id", excludeId)
      .limit(50);
    if (error) throw new Error(`pypl_sms_registrations same phone: ${error.message}`);
    return ((data || []) as unknown as Record<string, unknown>[]).map(fromRow);
  }
}

/** Shows whose registrants were put on this Roezan list (one entry per distinct show). */
export async function getListUses(listId: number): Promise<ListUse[]> {
  const { data, error } = await createAdminClient()
    .from("pypl_sms_registrations")
    .select("event_id, show_at")
    .eq("roezan_list_id", listId)
    .in("status", ["registered", "already_registered"])
    .limit(1000);
  if (error) throw new Error(`pypl_sms_registrations list uses: ${error.message}`);
  const seen = new Map<string, ListUse>();
  for (const r of data || []) seen.set(`${r.event_id}|${r.show_at}`, { eventId: (r.event_id as string) ?? null, showAt: r.show_at as string });
  return [...seen.values()];
}

/** Counts by status for the current show, for the admin page. */
export async function getSmsStatusCounts(eventId: string, showAt: string): Promise<Record<string, number> | null> {
  const { data, error } = await createAdminClient()
    .from("pypl_sms_registrations")
    .select("status")
    .eq("event_id", eventId)
    .eq("show_at", showAt);
  if (error) return null;
  const counts: Record<string, number> = {};
  for (const r of data || []) counts[r.status as string] = (counts[r.status as string] || 0) + 1;
  return counts;
}
