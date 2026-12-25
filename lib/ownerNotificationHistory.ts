import "server-only";
import { createAdminClient } from "./supabase/admin";

/** Notification history (supabase/049_owner_notifications.sql), newest first. */
export type OwnerNotificationRow = {
  id: string;
  event_type: string;
  title: string;
  body: string;
  url: string;
  contact_id: string | null;
  detail: { last4?: string; roezanUrl?: string | null; text?: string | null; compliance?: boolean } | null;
  push_status: string;
  push_sent: number;
  email_status: string | null;
  read_at: string | null;
  created_at: string;
};

const KEEP_DAYS = 90;
const MAX_ROWS = 300;

/**
 * ready=false until migration 049 is applied. Also removes entries older
 * than 90 days (best-effort) so the history stays small.
 */
export async function getOwnerNotificationHistory(): Promise<{ ready: boolean; items: OwnerNotificationRow[] }> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("owner_notifications")
    .select("id, event_type, title, body, url, contact_id, detail, push_status, push_sent, email_status, read_at, created_at")
    .order("created_at", { ascending: false })
    .limit(MAX_ROWS);
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message)) return { ready: false, items: [] };
    throw new Error(error.message);
  }
  const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { error: pruneError } = await admin.from("owner_notifications").delete().lt("created_at", cutoff);
  if (pruneError) console.error("[owner-notifications] pruning old history failed:", pruneError.message);
  return { ready: true, items: (data || []) as OwnerNotificationRow[] };
}
