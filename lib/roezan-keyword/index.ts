import "server-only";
import { createAdminClient } from "../supabase/admin";
import { handleDelivery, KEYWORD_SOURCE, PLACEHOLDER_NAME, type KeywordLead, type RecordResult } from "./webhook";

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

export function handleRoezanWebhook(rawBody: string, signature: string | null) {
  const secrets = [process.env.ROEZAN_WEBHOOK_SECRET || "", process.env.ROEZAN_WEBHOOK_SECRET_PREVIOUS || ""].filter(Boolean);
  return handleDelivery(rawBody, signature, { secrets, record: recordLead, log });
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
