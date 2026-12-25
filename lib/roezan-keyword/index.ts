import "server-only";
import { createAdminClient } from "../supabase/admin";
import { handleDelivery, KEYWORD_SOURCE, PLACEHOLDER_NAME, type KeywordLead, type RecordResult } from "./webhook";
import { sendPushToAdmins } from "../push";
import { buildKeywordLeadNotification, isFirstKeywordTextInWindow, KEYWORD_LEAD_REPEAT_WINDOW_MS } from "../adminNotifications";

/**
 * Environment (server-only):
 *   ROEZAN_WEBHOOK_SECRET           signing secret set on the Roezan message.receive subscription.
 *                                   Required: without it every delivery is refused.
 *   ROEZAN_WEBHOOK_SECRET_PREVIOUS  optional, only while rotating the secret.
 */
const log = (level: "info" | "warn" | "error", msg: string) => {
  const line = `[roezan-keyword] ${msg}`;
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};

async function recordLead(lead: KeywordLead): Promise<RecordResult> {
  const { data, error } = await createAdminClient().rpc("record_roezan_keyword_lead", {
    p_fingerprint: lead.fingerprint,
    p_keyword: lead.keyword,
    p_phone: lead.phone,
    p_phone_normalized: lead.phoneNormalized,
    p_first_name: lead.firstName,
    p_last_name: lead.lastName,
    p_email: lead.email,
    p_email_normalized: lead.emailNormalized,
    p_roezan_contact_id: lead.roezanContactId,
    p_received_at: lead.receivedAt,
    p_source: KEYWORD_SOURCE,
    p_placeholder_name: PLACEHOLDER_NAME,
  });
  if (error) throw new Error(`record_roezan_keyword_lead: ${error.code || ""} ${error.message}`);
  const r = data as { duplicate: boolean; contact_id?: string; created?: boolean };
  return r.duplicate ? { duplicate: true } : { duplicate: false, contactId: String(r.contact_id), created: !!r.created };
}

/**
 * Admin push for a newly recorded keyword lead, opening the contact.
 * Duplicates: a redelivery of the same text never gets here (the database
 * reports it as a duplicate), and a repeat text from the same contact
 * within 24 hours doesn't alert again - only the earliest text of the
 * window does, so of two texts recorded at once exactly one alerts.
 */
async function notifyKeywordLead(lead: KeywordLead, recorded: { contactId: string; created: boolean }): Promise<void> {
  const since = new Date(Date.now() - KEYWORD_LEAD_REPEAT_WINDOW_MS).toISOString();
  const { data, error } = await createAdminClient()
    .from("roezan_keyword_events")
    .select("id, fingerprint, created_at")
    .eq("contact_id", recorded.contactId)
    .gte("created_at", since);
  // On a failed lookup, alert rather than risk missing the lead.
  if (error) log("warn", `keyword lead repeat check failed: ${error.message}`);
  else if (!isFirstKeywordTextInWindow(data || [], lead.fingerprint)) {
    log("info", `repeat keyword text from contact ${recorded.contactId} within 24h; no admin alert`);
    return;
  }
  const notification = buildKeywordLeadNotification({
    contactId: recorded.contactId,
    firstName: lead.firstName,
    keyword: lead.keyword,
    created: recorded.created,
    fingerprint: lead.fingerprint,
  });
  await sendPushToAdmins(notification.eventType, notification.payload);
}

export function handleRoezanWebhook(rawBody: string, signature: string | null) {
  const secrets = [process.env.ROEZAN_WEBHOOK_SECRET || "", process.env.ROEZAN_WEBHOOK_SECRET_PREVIOUS || ""].filter(Boolean);
  return handleDelivery(rawBody, signature, { secrets, record: recordLead, notify: notifyKeywordLead, log });
}

/**
 * After a website inquiry matched an existing contact: if that contact was
 * created by a keyword text, fill its placeholder name, a missing email and
 * the contact consent from the form. Other contacts are never changed.
 * Best-effort; a no-op until migration 046 is applied.
 */
export async function completeKeywordLead(
  contactId: string,
  form: { firstName: string; lastName: string | null; email: string | null; emailNormalized: string | null; consentToContact: boolean },
): Promise<void> {
  const { data, error } = await createAdminClient().rpc("complete_keyword_lead", {
    p_contact_id: contactId,
    p_source: KEYWORD_SOURCE,
    p_placeholder_name: PLACEHOLDER_NAME,
    p_first_name: form.firstName,
    p_last_name: form.lastName,
    p_email: form.email,
    p_email_normalized: form.emailNormalized,
    p_consent_to_contact: form.consentToContact,
  });
  if (error) {
    if (error.code === "PGRST202") return; // function not installed yet (migration 046)
    throw new Error(`complete_keyword_lead: ${error.message}`);
  }
  if ((data as { updated?: boolean })?.updated) log("info", `keyword lead ${contactId} completed from a website inquiry`);
}
