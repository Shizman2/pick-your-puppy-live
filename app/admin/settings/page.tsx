import AdminSidebar from "../../../components/admin/layout/AdminSidebar";
import NotificationSettingsClient from "../../../components/admin/settings/NotificationSettingsClient";
import { ownerNotificationsReady } from "../../../lib/ownerNotifications";
import SellerSettingsClient from "../../../components/admin/settings/SellerSettingsClient";
import AffiliateProgramSettingsClient from "../../../components/admin/settings/AffiliateProgramSettingsClient";
import { createAdminClient } from "../../../lib/supabase/admin";
import { createServerSupabaseClient } from "../../../lib/supabase/server";
import { getAdminUserEmail } from "../../../lib/getAdminUser";
import { getUnreadConversationCount } from "../../../lib/unreadCount";
import { getSellerPhoneNumber, getSellerSignatureName } from "../../../lib/content";
import { getAffiliateProgramSettings } from "../../../lib/affiliateSettings";
import type { AdminNotificationPreferencesRow, PushSubscriptionRow } from "../../../lib/pushTypes";
import "../../../components/admin/layout/adminShell.css";
import "../../../components/admin/contacts/contacts.css";
import "../../../components/admin/puppies/puppies.css";
import "../../../components/admin/settings/settings.css";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const userEmail = await getAdminUserEmail();
  const unreadMessageCount = await getUnreadConversationCount();
  const sellerPhone = await getSellerPhoneNumber();
  const sellerSignatureName = await getSellerSignatureName();
  const affiliateSettings = await getAffiliateProgramSettings();

  const supabase = createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  let subscriptions: PushSubscriptionRow[] = [];
  let preferences: AdminNotificationPreferencesRow | null = null;
  let loadError: string | null = null;
  // Step B settings (switches for webinar registrations, PUPPY leads, text
  // messages, backup email) only appear once migration 049 is applied.
  let stepBReady = false;
  // Only whether it's set - the address itself is never shown or sent to the browser.
  const backupEmailConfigured = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((process.env.OWNER_ALERT_EMAIL || "").trim());

  if (user) {
    try {
      const admin = createAdminClient();
      const [{ data: subsData, error: subsError }, { data: prefsData, error: prefsError }] = await Promise.all([
        admin
          .from("push_subscriptions")
          .select("*")
          .eq("admin_user_id", user.id)
          .order("created_at", { ascending: false }),
        admin.from("admin_notification_preferences").select("*").eq("admin_user_id", user.id).maybeSingle(),
      ]);

      if (subsError) throw new Error(subsError.message);
      if (prefsError) throw new Error(prefsError.message);

      subscriptions = (subsData || []) as PushSubscriptionRow[];
      preferences = (prefsData as AdminNotificationPreferencesRow | null) || null;
      stepBReady = await ownerNotificationsReady();
    } catch (err) {
      loadError = err instanceof Error ? err.message : "Unknown error loading notification settings.";
    }
  }

  return (
    <AdminSidebar active="settings" unreadMessageCount={unreadMessageCount} userEmail={userEmail}>
      <div className="contacts-page">
        <div className="contacts-page-header">
          <div>
            <h1 className="contacts-title">Settings</h1>
            <p className="contacts-subtitle">Manage admin notifications for ThePuppyPlugs.com.</p>
          </div>
        </div>

        <SellerSettingsClient initialPhone={sellerPhone} initialSignatureName={sellerSignatureName} />
        <AffiliateProgramSettingsClient initial={affiliateSettings} />

        {loadError ? (
          <div className="contacts-empty" style={{ textAlign: "left" }}>
            <strong>Couldn&apos;t load notification settings.</strong>
            <p style={{ marginTop: 8 }}>
              <code>{loadError}</code>
            </p>
            <p style={{ marginTop: 8 }} className="admin-hint">
              If this is a fresh setup, make sure supabase/005_push_notifications.sql has been run.
            </p>
          </div>
        ) : (
          <NotificationSettingsClient
            subscriptions={subscriptions}
            preferences={preferences}
            stepBReady={stepBReady}
            backupEmailConfigured={backupEmailConfigured}
          />
        )}
      </div>
    </AdminSidebar>
  );
}
