import AdminSidebar from "../../../components/admin/layout/AdminSidebar";
import OpsGuideIndex from "../../../components/admin/guide/OpsGuideIndex";
import { getGuideShow } from "../../../lib/opsGuide/show";
import { getAdminUserEmail } from "../../../lib/getAdminUser";
import { getUnreadConversationCount } from "../../../lib/unreadCount";
import "../../../components/admin/layout/adminShell.css";
import "../../../components/admin/guide/guide.css";

export const dynamic = "force-dynamic";

/** Operations Guide: step-by-step checklists for running the showcase business. */
export default async function OpsGuidePage() {
  const [userEmail, unreadMessageCount, show] = await Promise.all([getAdminUserEmail(), getUnreadConversationCount(), getGuideShow()]);
  return (
    <AdminSidebar active="guide" unreadMessageCount={unreadMessageCount} userEmail={userEmail}>
      <div className="admin-inner" style={{ maxWidth: 720, margin: "0 auto" }}>
        <OpsGuideIndex show={show} />
      </div>
    </AdminSidebar>
  );
}
