import "server-only";
import { createAdminClient } from "../supabase/admin";
import { TEMPLATE_KINDS, type ClaimInput, type EmailKind, type EmailStore, type Registration, type SendRecord, type Show, type TemplateKind } from "./types";
import type { TemplateContent } from "./templates";

type Row = {
  id: string;
  event_id: string;
  show_at: string;
  recipient_email: string;
  kind: EmailKind;
  status: SendRecord["status"];
  attempts: number;
  claimed_at: string;
  sent_at: string | null;
  provider_message_id: string | null;
  batch_key: string | null;
  last_error: string | null;
};

const COLUMNS = "id, event_id, show_at, recipient_email, kind, status, attempts, claimed_at, sent_at, provider_message_id, batch_key, last_error";

const toRecord = (r: Row): SendRecord => ({
  id: r.id,
  eventId: r.event_id,
  showAt: r.show_at,
  recipientEmail: r.recipient_email,
  kind: r.kind,
  status: r.status,
  attempts: r.attempts,
  claimedAt: r.claimed_at,
  sentAt: r.sent_at,
  providerMessageId: r.provider_message_id,
  batchKey: r.batch_key,
  lastError: r.last_error,
});

type TemplateRow = {
  kind: TemplateKind;
  enabled: boolean;
  subject: string;
  headline: string;
  body: string;
  button_text: string;
  note: string;
};

const toContent = (r: TemplateRow): TemplateContent => ({
  enabled: r.enabled,
  subject: r.subject,
  headline: r.headline,
  body: r.body,
  buttonText: r.button_text,
  note: r.note,
});

/** Admin-edited templates (rows exist only for customized or disabled templates). */
export async function loadTemplateOverrides(): Promise<Partial<Record<TemplateKind, TemplateContent>>> {
  const { data, error } = await createAdminClient()
    .from("pypl_email_templates")
    .select("kind, enabled, subject, headline, body, button_text, note");
  if (error) throw new Error(`pypl_email_templates: ${error.message}`);
  const out: Partial<Record<TemplateKind, TemplateContent>> = {};
  for (const row of (data || []) as TemplateRow[]) if (TEMPLATE_KINDS.includes(row.kind)) out[row.kind] = toContent(row);
  return out;
}

export async function saveTemplateOverride(kind: TemplateKind, t: TemplateContent, userId: string): Promise<void> {
  const { error } = await createAdminClient()
    .from("pypl_email_templates")
    .upsert({
      kind,
      enabled: t.enabled,
      subject: t.subject.trim(),
      headline: t.headline.trim(),
      body: t.body.trim(),
      button_text: t.buttonText.trim(),
      note: t.note.trim(),
      updated_at: new Date().toISOString(),
      updated_by: userId,
    });
  if (error) throw new Error(`pypl_email_templates save: ${error.message}`);
}

/** Restore default = remove the override row. */
export async function deleteTemplateOverride(kind: TemplateKind): Promise<void> {
  const { error } = await createAdminClient().from("pypl_email_templates").delete().eq("kind", kind);
  if (error) throw new Error(`pypl_email_templates restore: ${error.message}`);
}

/** Admin test emails are logged too, so they count toward the daily sending limit. */
export async function logTestSend(input: {
  eventId: string;
  showAt: string;
  to: string;
  testOf: TemplateKind;
  ok: boolean;
  providerMessageId: string | null;
  error: string | null;
}): Promise<void> {
  const now = new Date().toISOString();
  const { error } = await createAdminClient().from("pypl_email_sends").insert({
    event_id: input.eventId,
    show_at: input.showAt,
    recipient_email: input.to,
    kind: "test",
    test_of: input.testOf,
    status: input.ok ? "sent" : "failed",
    sent_at: input.ok ? now : null,
    provider_message_id: input.providerMessageId,
    last_error: input.error,
  });
  if (error) throw new Error(`pypl_email_sends test log: ${error.message}`);
}

/**
 * Invitations that count toward the daily limit since the given time
 * (pypl_invitations, supabase/045): those sent, plus those in flight or
 * whose result was unclear (idempotency key kept), which may have been
 * delivered. 0 while that table doesn't exist yet, so the registrant emails
 * keep working if this code is deployed before the migration; any other
 * error throws.
 */
export async function countInvitationsSentSince(since: Date): Promise<number> {
  const iso = since.toISOString();
  const { count, error } = await createAdminClient()
    .from("pypl_invitations")
    .select("id", { count: "exact" })
    .or(`and(status.eq.sent,sent_at.gte."${iso}"),and(status.in.(sending,failed),idempotency_key.not.is.null,claimed_at.gte."${iso}")`)
    .limit(1);
  if (error?.code === "PGRST205" || error?.code === "42P01") return 0;
  if (error || count === null) throw new Error(`pypl_invitations count failed: ${error?.message || "no count returned"}`);
  return count;
}

/** pypl_email_sends + events/inquiries/contacts, via the server-only admin client. */
export class SupabaseEmailStore implements EmailStore {
  private db = createAdminClient();

  async getShow(): Promise<Show | null> {
    // Same single-row convention as the rest of the app (homepage, /inquire, /api/inquire).
    const { data, error } = await this.db.from("events").select("id, slug, status, show_at").limit(1).maybeSingle();
    if (error) throw new Error(`events: ${error.message}`);
    if (!data || data.status !== "published" || !data.show_at || !data.slug) return null;
    return { eventId: data.id, slug: data.slug, showAt: data.show_at };
  }

  getTemplates() {
    return loadTemplateOverrides();
  }

  async getRegistrations(show: Show): Promise<Registration[]> {
    const { data, error } = await this.db
      .from("inquiries")
      .select("id, contact_id, created_at, event_show_at_snapshot, form_data, contact:contacts(is_archived)")
      .eq("inquiry_type", "pypl")
      .eq("event_id", show.eventId);
    if (error) throw new Error(`inquiries: ${error.message}`);
    return (data || []).map((r) => {
      const c = (Array.isArray(r.contact) ? r.contact[0] : r.contact) as { is_archived: boolean } | null;
      // Recipient details strictly from this registration's submitted form.
      const f = (r.form_data && typeof r.form_data === "object" ? r.form_data : {}) as Record<string, unknown>;
      const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      return {
        inquiryId: r.id,
        contactId: r.contact_id,
        createdAt: r.created_at,
        showAtSnapshot: r.event_show_at_snapshot,
        firstName: text(f.firstName),
        email: text(f.email),
        consentToContact: typeof f.consentToContact === "boolean" ? f.consentToContact : null,
        isArchived: !!c?.is_archived,
      };
    });
  }

  async getSends(show: Show): Promise<SendRecord[]> {
    const { data, error } = await this.db
      .from("pypl_email_sends")
      .select(COLUMNS)
      .eq("event_id", show.eventId)
      .eq("show_at", show.showAt)
      .neq("kind", "test");
    if (error) throw new Error(`pypl_email_sends: ${error.message}`);
    return (data as Row[]).map(toRecord);
  }

  async countSentSince(since: Date): Promise<number> {
    const { count, error } = await this.db
      .from("pypl_email_sends")
      .select("id", { count: "exact", head: true })
      .eq("status", "sent")
      .gte("sent_at", since.toISOString());
    // A count-only (HEAD) request on a missing table returns no error and a
    // null count, so treat null as a failure rather than "zero sent".
    if (error || count === null) throw new Error(`pypl_email_sends count failed: ${error?.message || "no count returned (table missing?)"}`);
    // Invitations and owner alert emails use the same Resend account, so they count toward the same limit.
    return count + (await countInvitationsSentSince(since)) + (await this.countOwnerAlertEmailsSentSince(since));
  }

  /**
   * Owner backup emails (lib/ownerNotifications.ts, migration 049). 0 when
   * that table doesn't exist yet; they're capped at a handful a day anyway.
   */
  private async countOwnerAlertEmailsSentSince(since: Date): Promise<number> {
    const { count, error } = await this.db
      .from("owner_notifications")
      .select("id", { count: "exact", head: true })
      .eq("email_status", "sent")
      .gte("created_at", since.toISOString());
    return error || count === null ? 0 : count;
  }

  async claim({ show, recipient, kind, now }: ClaimInput, opts: { maxAttempts: number; staleAfterMs: number }) {
    const nowIso = now.toISOString();
    const insert = await this.db
      .from("pypl_email_sends")
      .insert({
        event_id: show.eventId,
        show_at: show.showAt,
        recipient_email: recipient.email,
        kind,
        inquiry_id: recipient.inquiryId,
        contact_id: recipient.contactId,
        status: "sending",
        attempts: 1,
        claimed_at: nowIso,
      })
      .select(COLUMNS)
      .single();
    if (!insert.error) return toRecord(insert.data as Row);
    if (insert.error.code !== "23505") throw new Error(`pypl_email_sends insert: ${insert.error.message}`);

    // Row exists: re-claim only a failed row with attempts left, or an
    // abandoned in-flight row. The extra equality filters make this a
    // compare-and-swap, so concurrent runs can't both win.
    const { data: existing, error } = await this.db
      .from("pypl_email_sends")
      .select(COLUMNS)
      .eq("event_id", show.eventId)
      .eq("show_at", show.showAt)
      .eq("recipient_email", recipient.email)
      .eq("kind", kind)
      .single();
    if (error) throw new Error(`pypl_email_sends select: ${error.message}`);
    const row = existing as Row;
    const stale = row.status === "sending" && now.getTime() - Date.parse(row.claimed_at) >= opts.staleAfterMs;
    const retryable = row.status === "failed" && row.attempts < opts.maxAttempts;
    if (!stale && !retryable) return null;

    const { data: updated, error: updateError } = await this.db
      .from("pypl_email_sends")
      .update({ status: "sending", attempts: row.attempts + 1, claimed_at: nowIso, updated_at: nowIso })
      .eq("id", row.id)
      .eq("status", row.status)
      .eq("attempts", row.attempts)
      .select(COLUMNS)
      .maybeSingle();
    if (updateError) throw new Error(`pypl_email_sends reclaim: ${updateError.message}`);
    return updated ? toRecord(updated as Row) : null;
  }

  async markSent(id: string, providerMessageId: string | null, now: Date, note?: string) {
    const iso = now.toISOString();
    const { error } = await this.db
      .from("pypl_email_sends")
      .update({ status: "sent", sent_at: iso, provider_message_id: providerMessageId, last_error: note ?? null, updated_at: iso })
      .eq("id", id);
    if (error) throw new Error(`pypl_email_sends markSent: ${error.message}`);
  }

  async setBatchKey(ids: string[], batchKey: string | null) {
    if (!ids.length) return;
    const { error } = await this.db
      .from("pypl_email_sends")
      .update({ batch_key: batchKey, updated_at: new Date().toISOString() })
      .in("id", ids);
    if (error) throw new Error(`pypl_email_sends setBatchKey: ${error.message}`);
  }

  async markFailed(id: string, message: string, now: Date, opts: { permanent?: boolean; maxAttempts?: number } = {}) {
    const iso = now.toISOString();
    const patch: Record<string, unknown> = { status: "failed", last_error: message.slice(0, 500), updated_at: iso };
    if (opts.permanent && opts.maxAttempts) patch.attempts = opts.maxAttempts;
    const { error } = await this.db.from("pypl_email_sends").update(patch).eq("id", id);
    if (error) throw new Error(`pypl_email_sends markFailed: ${error.message}`);
  }
}
