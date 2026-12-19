import "server-only";
import { createAdminClient } from "../supabase/admin";
import { SupabaseEmailStore, loadTemplateOverrides } from "../pypl-email/supabaseStore";
import { DEFAULT_TEMPLATES, type TemplateContent } from "../pypl-email/templates";
import type { InviteShow, InviteStore, NewInvite } from "./engine";
import type { InviteConfig, InviteRecord, ShowRegistration } from "./rules";

/** pypl_invitations and email_unsubscribes (supabase/045), via the server-only admin client. */

export const MAILING_ADDRESS_KEY = "business_mailing_address";

const COLUMNS =
  "id, event_id, show_at, email, first_name, contact_id, source, token, status, attempts, permanent_failure, claimed_at, sent_at, idempotency_key, last_error, created_at, updated_at";

type Row = {
  id: string;
  event_id: string;
  show_at: string;
  email: string;
  first_name: string | null;
  contact_id: string | null;
  source: InviteRecord["source"];
  token: string;
  status: InviteRecord["status"];
  attempts: number;
  permanent_failure: boolean;
  claimed_at: string | null;
  sent_at: string | null;
  idempotency_key: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

const toRecord = (r: Row): InviteRecord => ({
  id: r.id,
  eventId: r.event_id,
  showAt: r.show_at,
  email: r.email,
  firstName: r.first_name,
  contactId: r.contact_id,
  source: r.source,
  token: r.token,
  status: r.status,
  attempts: r.attempts,
  permanentFailure: r.permanent_failure,
  claimedAt: r.claimed_at,
  sentAt: r.sent_at,
  idempotencyKey: r.idempotency_key,
  lastError: r.last_error,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** The business mailing address (content_blocks "settings"), or null when not set. */
export async function getMailingAddress(): Promise<string | null> {
  const { data, error } = await createAdminClient()
    .from("content_blocks")
    .select("text_value")
    .eq("page", "settings")
    .eq("section_key", MAILING_ADDRESS_KEY)
    .maybeSingle();
  if (error) throw new Error(`content_blocks: ${error.message}`);
  return (data?.text_value || "").trim() || null;
}

export async function saveMailingAddress(value: string): Promise<void> {
  const admin = createAdminClient();
  const text = value.trim() || null;
  const { data: existing, error: fetchError } = await admin
    .from("content_blocks")
    .select("id")
    .eq("page", "settings")
    .eq("section_key", MAILING_ADDRESS_KEY)
    .maybeSingle();
  if (fetchError) throw new Error(fetchError.message);
  const { error } = existing
    ? await admin.from("content_blocks").update({ text_value: text, updated_at: new Date().toISOString() }).eq("id", existing.id)
    : await admin.from("content_blocks").insert({
        page: "settings",
        section_key: MAILING_ADDRESS_KEY,
        label: "Business Mailing Address",
        content_type: "text",
        text_value: text,
        display_order: 3,
      });
  if (error) throw new Error(error.message);
}

export async function getInvitationTemplate(): Promise<TemplateContent> {
  const overrides = await loadTemplateOverrides();
  return overrides.invitation || DEFAULT_TEMPLATES.invitation;
}

export class SupabaseInviteStore implements InviteStore {
  private db = createAdminClient();

  async getShow(): Promise<InviteShow | null> {
    const { data, error } = await this.db.from("events").select("id, slug, status, show_at, registration_link").limit(1).maybeSingle();
    if (error) throw new Error(`events: ${error.message}`);
    if (!data || !data.show_at || !data.slug) return null;
    return { eventId: data.id, slug: data.slug, showAt: data.show_at, published: data.status === "published", registrationLink: data.registration_link ?? null };
  }

  getTemplate() {
    return getInvitationTemplate();
  }

  getMailingAddress() {
    return getMailingAddress();
  }

  async getSuppressed(emails: string[]): Promise<Set<string>> {
    const out = new Set<string>();
    const unique = [...new Set(emails)];
    for (let i = 0; i < unique.length; i += 200) {
      const { data, error } = await this.db.from("email_unsubscribes").select("email").in("email", unique.slice(i, i + 200));
      if (error) throw new Error(`email_unsubscribes: ${error.message}`);
      for (const r of data || []) out.add(r.email as string);
    }
    return out;
  }

  async getInvitations(show: InviteShow): Promise<InviteRecord[]> {
    const { data, error } = await this.db
      .from("pypl_invitations")
      .select(COLUMNS)
      .eq("event_id", show.eventId)
      .eq("show_at", show.showAt)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (error) throw new Error(`pypl_invitations: ${error.message}`);
    return (data as Row[]).map(toRecord);
  }

  async getRegistrations(show: InviteShow): Promise<ShowRegistration[]> {
    const { data, error } = await this.db
      .from("inquiries")
      .select("id, contact_id, created_at, event_show_at_snapshot, form_data")
      .eq("inquiry_type", "pypl")
      .eq("event_id", show.eventId);
    if (error) throw new Error(`inquiries: ${error.message}`);
    return (data || []).map((r) => {
      const f = (r.form_data && typeof r.form_data === "object" ? r.form_data : {}) as Record<string, unknown>;
      const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
      return {
        inquiryId: r.id,
        contactId: r.contact_id,
        email: text(f.email),
        createdAt: r.created_at,
        showAtSnapshot: r.event_show_at_snapshot,
        sourceUrl: text(f.sourceUrl),
      };
    });
  }

  countSentSince(since: Date): Promise<number> {
    // pypl_email_sends + pypl_invitations: one Resend account, one limit.
    return new SupabaseEmailStore().countSentSince(since);
  }

  async insertQueued(rows: NewInvite[]): Promise<InviteRecord[]> {
    if (!rows.length) return [];
    const { data, error } = await this.db
      .from("pypl_invitations")
      .upsert(
        rows.map((r) => ({
          event_id: r.eventId,
          show_at: r.showAt,
          email: r.email,
          first_name: r.firstName,
          contact_id: r.contactId,
          source: r.source,
          permission_note: r.permissionNote,
          invited_by: r.invitedBy,
          token: r.token,
          status: "queued",
        })),
        { onConflict: "event_id,show_at,email", ignoreDuplicates: true },
      )
      .select(COLUMNS);
    if (error) throw new Error(`pypl_invitations insert: ${error.message}`);
    return (data as Row[]).map(toRecord);
  }

  async listSendable(show: InviteShow, now: Date, cfg: InviteConfig, limit: number): Promise<InviteRecord[]> {
    const stale = new Date(now.getTime() - cfg.staleAfterMs).toISOString();
    const retryDue = new Date(now.getTime() - cfg.retryAfterMs).toISOString();
    const { data, error } = await this.db
      .from("pypl_invitations")
      .select(COLUMNS)
      .eq("event_id", show.eventId)
      .eq("show_at", show.showAt)
      .or(
        `status.eq.queued,and(status.eq.sending,claimed_at.lt."${stale}"),and(status.eq.failed,permanent_failure.eq.false,attempts.lt.${cfg.maxAttempts},updated_at.lt."${retryDue}")`,
      )
      .order("created_at", { ascending: true })
      .limit(limit);
    if (error) throw new Error(`pypl_invitations list: ${error.message}`);
    return (data as Row[]).map(toRecord);
  }

  async claim(rec: InviteRecord, idempotencyKey: string, now: Date): Promise<InviteRecord | null> {
    // Compare-and-swap on the status and attempts read earlier: two runs can't both claim it.
    const iso = now.toISOString();
    const { data, error } = await this.db
      .from("pypl_invitations")
      .update({ status: "sending", attempts: rec.attempts + 1, claimed_at: iso, idempotency_key: idempotencyKey, updated_at: iso })
      .eq("id", rec.id)
      .eq("status", rec.status)
      .eq("attempts", rec.attempts)
      .select(COLUMNS)
      .maybeSingle();
    if (error) throw new Error(`pypl_invitations claim: ${error.message}`);
    return data ? toRecord(data as Row) : null;
  }

  async markSent(id: string, providerMessageId: string | null, now: Date) {
    const iso = now.toISOString();
    const { error } = await this.db
      .from("pypl_invitations")
      .update({ status: "sent", sent_at: iso, provider_message_id: providerMessageId, last_error: null, updated_at: iso })
      .eq("id", id);
    if (error) throw new Error(`pypl_invitations markSent: ${error.message}`);
  }

  async markFailed(id: string, message: string, now: Date, opts: { keepKey: boolean; permanent: boolean }) {
    const patch: Record<string, unknown> = { status: "failed", last_error: message.slice(0, 500), permanent_failure: opts.permanent, updated_at: now.toISOString() };
    if (!opts.keepKey) patch.idempotency_key = null;
    const { error } = await this.db.from("pypl_invitations").update(patch).eq("id", id);
    if (error) throw new Error(`pypl_invitations markFailed: ${error.message}`);
  }

  async release(id: string, attempts: number, message: string, now: Date) {
    const { error } = await this.db
      .from("pypl_invitations")
      .update({ status: "queued", attempts: Math.max(0, attempts), idempotency_key: null, last_error: message.slice(0, 500), updated_at: now.toISOString() })
      .eq("id", id)
      .eq("status", "sending");
    if (error) throw new Error(`pypl_invitations release: ${error.message}`);
  }

  async cancelUnsent(eventId: string, keepShowAt: string | null, reason: string, now: Date): Promise<number> {
    let q = this.db
      .from("pypl_invitations")
      .update({ status: "cancelled", last_error: reason, updated_at: now.toISOString() })
      .eq("event_id", eventId)
      .or("status.in.(queued,sending),and(status.eq.failed,permanent_failure.eq.false)");
    if (keepShowAt) q = q.neq("show_at", keepShowAt);
    const { data, error } = await q.select("id");
    if (error) throw new Error(`pypl_invitations cancel: ${error.message}`);
    return (data || []).length;
  }

  async markCancelled(id: string, reason: string, now: Date) {
    const { error } = await this.db
      .from("pypl_invitations")
      .update({ status: "cancelled", last_error: reason, updated_at: now.toISOString() })
      .eq("id", id)
      .in("status", ["queued", "failed", "sending"]);
    if (error) throw new Error(`pypl_invitations markCancelled: ${error.message}`);
  }
}

/** Unsubscribe by an invitation's token. Returns the masked address, or null for an unknown token. */
export async function unsubscribeByToken(token: string, source: "link" | "one_click"): Promise<{ email: string } | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("pypl_invitations").select("id, email").eq("token", token).maybeSingle();
  if (error) throw new Error(`pypl_invitations: ${error.message}`);
  if (!data) return null;
  const { error: upsertError } = await admin
    .from("email_unsubscribes")
    .upsert({ email: data.email, source, invitation_id: data.id }, { onConflict: "email", ignoreDuplicates: true });
  if (upsertError) throw new Error(`email_unsubscribes: ${upsertError.message}`);
  // Anything still waiting for this address is cancelled right away.
  await admin
    .from("pypl_invitations")
    .update({ status: "cancelled", last_error: "not sent: unsubscribed", updated_at: new Date().toISOString() })
    .eq("email", data.email)
    .in("status", ["queued", "failed"]);
  return { email: data.email };
}
