import AdminSidebar from "../../../components/admin/layout/AdminSidebar";
import InviteClient from "../../../components/admin/invite/InviteClient";
import { getInvitePageData, type InvitePageData } from "../../../lib/pypl-invite";
import { getAdminUserEmail } from "../../../lib/getAdminUser";
import { getUnreadConversationCount } from "../../../lib/unreadCount";
import "../../../components/admin/layout/adminShell.css";

export const dynamic = "force-dynamic";

/** Invite to Showcase: email invitations to the upcoming Pick Your Puppy Live show. */
export default async function InvitePage() {
  const userEmail = await getAdminUserEmail();
  const unreadMessageCount = await getUnreadConversationCount();
  let data: InvitePageData | null = null;
  let loadError: string | null = null;
  try {
    data = await getInvitePageData();
  } catch (err) {
    console.error(`[pypl-invite] page load failed: ${err instanceof Error ? err.message : err}`);
    loadError = "Couldn't load invitations. Please refresh in a minute.";
  }

  return (
    <AdminSidebar active="invite" unreadMessageCount={unreadMessageCount} userEmail={userEmail}>
      <div className="admin-inner" style={{ maxWidth: 640, margin: "0 auto" }}>
        {data ? <InviteClient data={data} /> : <p className="admin-hint">{loadError}</p>}
      </div>
    </AdminSidebar>
  );
}
