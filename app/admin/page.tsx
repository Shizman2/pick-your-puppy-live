import AdminSidebar from "../../components/admin/layout/AdminSidebar";
import AdminDashboardForm from "../../components/admin/AdminDashboardForm";
import EmailTemplatesSection from "../../components/admin/EmailTemplatesSection";
import { getEvent } from "./actions";
import { getAdminEmailTemplates } from "./email-template-actions";
import { getSmsStatusCounts } from "../../lib/pypl-sms/supabaseStore";
import { getMailingAddress } from "../../lib/pypl-invite/supabaseStore";
import { getAdminUserEmail } from "../../lib/getAdminUser";
import { getUnreadConversationCount } from "../../lib/unreadCount";
import "../../components/admin/layout/adminShell.css";

export const dynamic = "force-dynamic";

/**
 * This page is the Pick Your Puppy Live event/countdown admin
 * (date/time, banner, homepage display, publish controls). In the
 * sidebar it's labeled "Pick Your Puppy Live", not "Dashboard" - the
 * real business Dashboard (revenue, sales pipeline, recent activity)
 * doesn't exist yet and isn't faked here; its nav item is marked
 * "Coming soon" until it's actually built.
 */
export default async function AdminPage() {
  const event = await getEvent();
  const userEmail = await getAdminUserEmail();
  const unreadMessageCount = await getUnreadConversationCount();
  const emailTemplates = event ? await getAdminEmailTemplates() : null;
  const smsCounts = event ? await getSmsStatusCounts(event.id, event.show_at) : null;
  const mailingAddress = event ? await getMailingAddress().catch(() => null) : null;

  return (
    <AdminSidebar active="pypl" unreadMessageCount={unreadMessageCount} userEmail={userEmail}>
      <div className="admin-inner" style={{ maxWidth: 640, margin: "0 auto" }}>
        <h1 style={{ fontWeight: 800, fontSize: 22, marginBottom: 4 }}>Pick Your Puppy Live</h1>
        <p className="admin-hint" style={{ marginBottom: 12 }}>
          Manage the show date, homepage display, countdown page, and automatic emails.
        </p>
        <p style={{ marginBottom: 20 }}>
          <a href="/admin/invite" className="admin-btn admin-btn--primary" style={{ display: "inline-block", textDecoration: "none" }}>
            Invite to Showcase
          </a>
        </p>

        {event ? (
          <>
            <AdminDashboardForm initialEvent={event} smsCounts={smsCounts} />
            {emailTemplates && (
              <div id="email-templates" style={{ marginTop: 28 }}>
                <EmailTemplatesSection
                  initialTemplates={emailTemplates.templates}
                  loadError={emailTemplates.error}
                  showAt={event.show_at}
                  slug={event.slug}
                  defaultTestEmail={userEmail ?? ""}
                  registrationLink={event.registration_link}
                  mailingAddress={mailingAddress}
                />
              </div>
            )}
          </>
        ) : (
          <p className="admin-hint">
            No event found. Make sure the SQL migration ran successfully and
            created the &quot;sample-show&quot; row.
          </p>
        )}
      </div>
    </AdminSidebar>
  );
}
