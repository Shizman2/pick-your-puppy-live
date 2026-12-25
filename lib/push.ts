import "server-only";
import webpush from "web-push";
import { createAdminClient } from "./supabase/admin";
import type { AdminNotificationPreferencesRow, NotificationEventType, PushNotificationPayload, PushSubscriptionRow } from "./pushTypes";
import { adminWantsEvent } from "./adminNotifications";

let vapidConfigured = false;

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;

  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const contactEmail = process.env.VAPID_CONTACT_EMAIL;

  if (!publicKey || !privateKey || !contactEmail) {
    console.error("Web Push not configured: missing VAPID env vars. Skipping push send.");
    return false;
  }

  webpush.setVapidDetails(`mailto:${contactEmail}`, publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

/**
 * Sends one payload to a specific list of subscriptions, marking each as
 * used or deleting it if the push service reports it as expired/invalid
 * (404/410). Never throws - errors are logged and swallowed so a push
 * failure can never break whatever triggered it. Shared by the
 * event-driven sender below and by the manual "Send Test Notification"
 * action, which targets a single admin's own devices directly.
 */
export async function sendPushToSubscriptions(
  subscriptions: PushSubscriptionRow[],
  payload: PushNotificationPayload
): Promise<{ sent: number; failed: number }> {
  if (!ensureVapidConfigured() || subscriptions.length === 0) return { sent: 0, failed: 0 };

  const admin = createAdminClient();
  const notificationPayload = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url,
    tag: payload.tag,
  });

  const results = await Promise.allSettled(
    subscriptions.map((sub) =>
      webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_key } },
        notificationPayload
      )
    )
  );

  const expiredIds: string[] = [];
  const usedIds: string[] = [];

  results.forEach((result, i) => {
    const sub = subscriptions[i];
    if (result.status === "fulfilled") {
      usedIds.push(sub.id);
      return;
    }
    const err = result.reason as { statusCode?: number; message?: string };
    if (err?.statusCode === 404 || err?.statusCode === 410) {
      expiredIds.push(sub.id);
    } else {
      console.error(`push: send failed for subscription ${sub.id}`, err?.message || err);
    }
  });

  if (usedIds.length > 0) {
    await admin.from("push_subscriptions").update({ last_used_at: new Date().toISOString() }).in("id", usedIds);
  }
  if (expiredIds.length > 0) {
    await admin.from("push_subscriptions").delete().in("id", expiredIds);
  }

  return { sent: usedIds.length, failed: expiredIds.length + results.filter((r) => r.status === "rejected").length - expiredIds.length };
}

/**
 * What happened to one alert's push:
 *   sent           at least one device accepted it
 *   failed         there were devices for it, and every attempt failed
 *   no_devices     no enabled device is registered
 *   not_configured Web Push isn't configured (VAPID env vars) or couldn't load its data
 *   disabled       devices exist, but this alert type is switched off
 */
export type PushOutcome = {
  status: "sent" | "failed" | "no_devices" | "not_configured" | "disabled";
  sent: number;
  failed: number;
  /** Any admin has backup email switched on (migration 049; off when the column is absent). */
  emailBackupEnabled: boolean;
};

/**
 * Sends a push notification to every enabled admin device subscribed to
 * this event type and reports the outcome. This is an alert layer, not the
 * source of truth - it never throws, so a Web Push failure (missing config,
 * expired subscription, network error) can never break the caller's request.
 */
export async function sendPushForEvent(
  eventType: NotificationEventType,
  payload: PushNotificationPayload
): Promise<PushOutcome> {
  const outcome = (status: PushOutcome["status"], emailBackupEnabled = false, sent = 0, failed = 0): PushOutcome => ({
    status,
    sent,
    failed,
    emailBackupEnabled,
  });
  try {
    const admin = createAdminClient();

    const [{ data: subscriptions, error: subsError }, { data: preferences, error: prefsError }] = await Promise.all([
      admin.from("push_subscriptions").select("*").eq("enabled", true),
      admin.from("admin_notification_preferences").select("*"),
    ]);

    if (subsError) {
      console.error("push: failed to load subscriptions", subsError.message);
      return outcome("not_configured");
    }
    if (prefsError) {
      console.error("push: failed to load notification preferences", prefsError.message);
      return outcome("not_configured");
    }

    const prefRows = (preferences || []) as AdminNotificationPreferencesRow[];
    const prefsByAdmin = new Map<string, AdminNotificationPreferencesRow>(prefRows.map((p) => [p.admin_user_id, p]));
    const emailBackupEnabled = prefRows.some((p) => p.email_backup_enabled === true);
    // Backup email follows the type's switch too: never email an alert type that is switched off.
    const anyoneWants = prefRows.length === 0 || prefRows.some((p) => adminWantsEvent(p, eventType));

    const subs = (subscriptions || []) as PushSubscriptionRow[];
    if (subs.length === 0) return outcome(anyoneWants ? "no_devices" : "disabled", emailBackupEnabled && anyoneWants);

    const eligible = subs.filter((sub) => adminWantsEvent(prefsByAdmin.get(sub.admin_user_id), eventType));
    if (eligible.length === 0) return outcome("disabled");

    if (!ensureVapidConfigured()) return outcome("not_configured", emailBackupEnabled);

    const { sent, failed } = await sendPushToSubscriptions(eligible, payload);
    return outcome(sent > 0 ? "sent" : "failed", emailBackupEnabled, sent, failed);
  } catch (err) {
    console.error("push: unexpected error sending notifications", err);
    return outcome("not_configured");
  }
}

/** Fire-and-report-nothing form of sendPushForEvent, for callers that don't record the alert. */
export async function sendPushToAdmins(eventType: NotificationEventType, payload: PushNotificationPayload): Promise<void> {
  await sendPushForEvent(eventType, payload);
}

export { sanitizeForNotification } from "./adminNotifications";
