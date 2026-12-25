import AdminSidebar from "../../../components/admin/layout/AdminSidebar";
import NotificationHistoryClient from "../../../components/admin/notifications/NotificationHistoryClient";
import { getOwnerNotificationHistory, type OwnerNotificationRow } from "../../../lib/ownerNotificationHistory";
import { getAdminUserEmail } from "../../../lib/getAdminUser";
import { getUnreadConversationCount } from "../../../lib/unreadCount";
import "../../../components/admin/layout/adminShell.css";
import "../../../components/admin/contacts/contacts.css";

export const dynamic = "force-dynamic";

export default async function NotificationsPage() {
  let items: OwnerNotificationRow[] = [];
  let ready = true;
  let loadError: string | null = null;

  try {
    ({ ready, items } = await getOwnerNotificationHistory());
  } catch (err) {
    loadError = err instanceof Error ? err.message : "Unknown error loading notifications.";
  }

  const userEmail = await getAdminUserEmail();
  const unreadMessageCount = await getUnreadConversationCount();

  return (
    <AdminSidebar active="notifications" unreadMessageCount={unreadMessageCount} userEmail={userEmail}>
      <div className="contacts-page">
        <div className="contacts-page-header">
          <div>
            <h1 className="contacts-title">Notifications</h1>
            <p className="contacts-subtitle">Every owner alert from the last 90 days. Tap one to open the contact or request.</p>
          </div>
        </div>

        {loadError ? (
          <div className="contacts-empty" style={{ textAlign: "left" }}>
            <strong>Couldn&apos;t load notifications.</strong>
            <p style={{ marginTop: 8 }}>
              <code>{loadError}</code>
            </p>
          </div>
        ) : !ready ? (
          <div className="contacts-empty" style={{ textAlign: "left" }}>
            <strong>Notification history isn&apos;t set up yet.</strong>
            <p style={{ marginTop: 8 }}>
              Run <code>supabase/049_owner_notifications.sql</code> in the Supabase SQL Editor. Push notifications keep working in
              the meantime.
            </p>
          </div>
        ) : (
          <NotificationHistoryClient items={items} />
        )}
      </div>
    </AdminSidebar>
  );
}
