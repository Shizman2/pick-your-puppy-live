import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "./supabase/admin";
import { sendPushForEvent } from "./push";
import { heldByCooldown, ownerEmailAllowed, visitorCooldownElapsed, wantsEmailBackup } from "./adminNotifications";
import { config as emailConfig, transport as emailTransport } from "./pypl-email";
import { SupabaseEmailStore } from "./pypl-email/supabaseStore";
import type { NotificationEventType, PushNotificationPayload } from "./pushTypes";

/**
 * Owner alerts with history (supabase/049_owner_notifications.sql).
 *
 * notifyOwner() = record the event once (its event_key is unique, so a
 * retried request or redelivered webhook never alerts twice) -> per-contact
 * cooldown (text replies) -> push -> backup email (off by default; only when
 * no device received the push; quota-capped) -> save the outcome.
 *
 * Until migration 049 is applied the history table doesn't exist: alerts
 * then push exactly as in Step A, and text replies aren't handled.
 * Never throws: an alert problem can't affect the request that raised it.
 *
 * Environment (server-only):
 *   OWNER_ALERT_EMAIL  address for backup emails (unset = backup email can't send)
 */

const SITE_URL = "https://thepuppyplugs.com";
const OWNER_ALERT_SENDER = "The Puppy Plugs Alerts <live@thepuppyplugs.com>";
const DAY_MS = 24 * 60 * 60 * 1000;

type DbError = { code?: string; message?: string } | null;

/** The table isn't there (migration 049 not applied yet). */
function isMissingTable(error: DbError): boolean {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /does not exist|schema cache/i.test(error.message || "");
}

export type OwnerEvent = {
  eventType: NotificationEventType;
  /** Unique per real event, e.g. `inquiry:<id>`. */
  eventKey: string;
  payload: PushNotificationPayload;
  contactId?: string | null;
  /** In-app only details (never pushed). */
  detail?: Record<string, unknown> | null;
  /** Text replies: one push per key per cooldownMs. */
  cooldownKey?: string | null;
  cooldownMs?: number;
  /** Record only (e.g. STOP/HELP texts Roezan answers itself). */
  skipPush?: boolean;
  /** Row id, when the notification's own link needs it in advance. */
  id?: string;
};

export type RecordedEvent =
  | { status: "recorded"; id: string; createdAt: string }
  | { status: "duplicate" }
  /** Migration 049 not applied: no history table. */
  | { status: "unavailable" }
  /** The history row couldn't be written (database error). */
  | { status: "error" };

/** Step 1: write the history row (the event's one-time claim). */
export async function recordOwnerEvent(ev: OwnerEvent): Promise<RecordedEvent> {
  const { data, error } = await createAdminClient()
    .from("owner_notifications")
    .insert({
      id: ev.id ?? randomUUID(),
      event_type: ev.eventType,
      event_key: ev.eventKey,
      title: ev.payload.title,
      body: ev.payload.body,
      url: ev.payload.url,
      contact_id: ev.contactId ?? null,
      detail: ev.detail ?? null,
      cooldown_key: ev.cooldownKey ?? null,
      push_status: ev.skipPush ? "skipped" : "pending",
    })
    .select("id, created_at")
    .single();
  if (!error && data) return { status: "recorded", id: data.id as string, createdAt: data.created_at as string };
  if (error?.code === "23505") return { status: "duplicate" };
  if (isMissingTable(error)) return { status: "unavailable" };
  console.error("[owner-notifications] history insert failed:", error?.message);
  return { status: "error" };
}

/** Steps 2-5: cooldown, push, backup email, saved outcome. */
export async function deliverOwnerEvent(ev: OwnerEvent, rec: RecordedEvent): Promise<void> {
  if (rec.status === "duplicate" || ev.skipPush) return;
  if (rec.status === "unavailable" || rec.status === "error") {
    // No history to dedupe or cool down against: alert as in Step A, except
    // text replies, which need the history (see lib/roezan-keyword).
    if (!ev.cooldownKey) await sendPushForEvent(ev.eventType, ev.payload);
    return;
  }

  const admin = createAdminClient();
  const save = async (fields: Record<string, unknown>) => {
    const { error } = await admin.from("owner_notifications").update(fields).eq("id", rec.id);
    if (error) console.error("[owner-notifications] saving outcome failed:", error.message);
  };

  if (ev.cooldownKey && ev.cooldownMs) {
    const since = new Date(Date.parse(rec.createdAt) - ev.cooldownMs).toISOString();
    const { data: others, error } = await admin
      .from("owner_notifications")
      .select("id, created_at")
      .eq("cooldown_key", ev.cooldownKey)
      .gte("created_at", since)
      .not("push_status", "in", "(cooldown,skipped)")
      .neq("id", rec.id);
    // A failed lookup alerts rather than risk a missed text.
    if (error) console.error("[owner-notifications] cooldown lookup failed:", error.message);
    else if (heldByCooldown((others || []) as { id: string; created_at: string }[], { id: rec.id, created_at: rec.createdAt })) {
      await save({ push_status: "cooldown" });
      return;
    }
  }

  const push = await sendPushForEvent(ev.eventType, ev.payload);
  const emailStatus = wantsEmailBackup({ enabled: push.emailBackupEnabled, eventType: ev.eventType, pushStatus: push.status })
    ? await sendBackupEmail(rec.id, ev.payload)
    : null;
  await save({ push_status: push.status, push_sent: push.sent, push_failed: push.failed, email_status: emailStatus });
}

/** Records, then alerts. Never throws. */
export async function notifyOwner(ev: OwnerEvent): Promise<RecordedEvent> {
  try {
    const rec = await recordOwnerEvent(ev);
    await deliverOwnerEvent(ev, rec);
    return rec;
  } catch (err) {
    console.error("[owner-notifications] alert failed:", err instanceof Error ? err.message : err);
    return { status: "error" };
  }
}

// ---------------------------------------------------------------------------
// Backup email
// ---------------------------------------------------------------------------

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * One backup email through the existing Resend account. Quota safeguard:
 * owner emails have their own daily cap and stop while customer emails
 * would lose their reserve; they're also counted by the customer email
 * schedulers (see SupabaseEmailStore.countSentSince), so those never
 * overshoot the plan's daily limit because of them.
 */
async function sendBackupEmail(notificationId: string, payload: PushNotificationPayload): Promise<string> {
  const to = (process.env.OWNER_ALERT_EMAIL || "").trim();
  if (!EMAIL_SHAPE.test(to)) return "not_configured";

  try {
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const { count: ownerSent, error } = await createAdminClient()
      .from("owner_notifications")
      .select("id", { count: "exact", head: true })
      .eq("email_status", "sent")
      .gte("created_at", since);
    if (error || ownerSent === null) return "limit_reached"; // can't verify the quota: don't send
    const totalSent = await new SupabaseEmailStore().countSentSince(new Date(Date.now() - DAY_MS));
    if (!ownerEmailAllowed({ ownerSentLast24h: ownerSent, totalSentLast24h: totalSent, dailyLimit: emailConfig().dailyLimit })) {
      return "limit_reached";
    }
  } catch (err) {
    console.error("[owner-notifications] email quota check failed:", err instanceof Error ? err.message : err);
    return "limit_reached";
  }

  const transport = emailTransport();
  if (transport.name === "disabled") return "not_configured";
  const link = `${SITE_URL}${payload.url}`;
  const note = "You're getting this email because the push notification couldn't be delivered to any of your devices.";
  const result = await transport.send({
    from: OWNER_ALERT_SENDER,
    to,
    subject: `[Puppy Plugs] ${payload.title}`,
    text: `${payload.title}\n\n${payload.body}\n\nOpen: ${link}\n\n${note}`,
    html:
      `<p style="font-size:16px;margin:0 0 8px"><strong>${escapeHtml(payload.title)}</strong></p>` +
      `<p style="margin:0 0 16px;white-space:pre-line">${escapeHtml(payload.body)}</p>` +
      `<p style="margin:0 0 16px"><a href="${escapeHtml(link)}">Open in the admin dashboard</a></p>` +
      `<p style="color:#6b7280;font-size:12px;margin:0">${escapeHtml(note)}</p>`,
    idempotencyKey: `owner-alert-${notificationId}`,
    tags: [{ name: "category", value: "owner_alert" }],
  });
  if (!result.ok) console.error("[owner-notifications] backup email failed:", result.error);
  return result.ok ? "sent" : "failed";
}

// ---------------------------------------------------------------------------
// Visitor alerts: strict 15-minute cooldown
// ---------------------------------------------------------------------------

export type VisitorClaim = { status: "claimed"; previousSentAt: string } | { status: "cooldown" } | { status: "unavailable" };

/**
 * Claims the next visitor alert if 15 minutes have passed since the last
 * one: compare-and-set on owner_notification_state.last_sent_at, so of two
 * instances racing for the same slot exactly one wins.
 */
export async function claimVisitorAlert(nowIso: string): Promise<VisitorClaim> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("owner_notification_state").select("last_sent_at").eq("key", "funnel_visitor").maybeSingle();
  if (error || !data) {
    if (error && !isMissingTable(error)) console.error("[owner-notifications] visitor cooldown read failed:", error.message);
    return { status: "unavailable" };
  }
  const previous = data.last_sent_at as string;
  if (!visitorCooldownElapsed(previous, nowIso)) return { status: "cooldown" };
  const { data: won, error: updateError } = await admin
    .from("owner_notification_state")
    .update({ last_sent_at: nowIso, updated_at: nowIso })
    .eq("key", "funnel_visitor")
    .eq("last_sent_at", previous)
    .select("key");
  if (updateError) {
    console.error("[owner-notifications] visitor cooldown claim failed:", updateError.message);
    return { status: "unavailable" };
  }
  return won && won.length > 0 ? { status: "claimed", previousSentAt: previous } : { status: "cooldown" };
}

/** Whether migration 049 is applied (for screens that show its settings). */
export async function ownerNotificationsReady(): Promise<boolean> {
  // A count-only request on a missing table returns no error and a null count.
  const { error, count } = await createAdminClient().from("owner_notifications").select("id", { head: true, count: "exact" }).limit(1);
  return !error && count !== null;
}
