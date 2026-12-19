import { notFound } from "next/navigation";
import AdminSidebar from "../../../../components/admin/layout/AdminSidebar";
import OpsGuideView from "../../../../components/admin/guide/OpsGuideView";
import { getGuide } from "../../../../lib/opsGuide/guides";
import { getGuideShow } from "../../../../lib/opsGuide/show";
import { getAdminUserEmail } from "../../../../lib/getAdminUser";
import { getUnreadConversationCount } from "../../../../lib/unreadCount";
import "../../../../components/admin/layout/adminShell.css";
import "../../../../components/admin/guide/guide.css";

export const dynamic = "force-dynamic";

export default async function OpsGuideDetailPage({ params }: { params: { guide: string } }) {
  const guide = getGuide(params.guide);
  if (!guide) notFound();
  const [userEmail, unreadMessageCount, show] = await Promise.all([getAdminUserEmail(), getUnreadConversationCount(), getGuideShow()]);
  return (
    <AdminSidebar active="guide" unreadMessageCount={unreadMessageCount} userEmail={userEmail}>
      <div className="admin-inner" style={{ maxWidth: 720, margin: "0 auto" }}>
        <OpsGuideView slug={guide.slug} show={show} />
      </div>
    </AdminSidebar>
  );
}
