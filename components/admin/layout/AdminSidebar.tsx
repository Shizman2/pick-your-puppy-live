"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import SignOutButton from "../SignOutButton";
import AdminRefreshButton from "./AdminRefreshButton";
import { getUnreadNotificationCount } from "../../../app/admin/notifications/actions";

export type AdminNavKey =
  | "dashboard"
  | "contacts"
  | "assistant"
  | "puppies"
  | "sales"
  | "affiliates"
  | "commissions"
  | "payouts"
  | "breeders"
  | "breeds"
  | "messages"
  | "notifications"
  | "tasks"
  | "pypl"
  | "reports"
  | "analytics"
  | "website"
  | "media_manager"
  | "settings"
  | "invite"
  | "guide";

interface NavItem {
  key: AdminNavKey;
  label: string;
  href: string | null; // null = not built yet, shown disabled
  icon: React.ReactNode;
}

function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="20" height="20">
      <path d={path} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const NAV_ITEMS: NavItem[] = [
  { key: "dashboard", label: "Dashboard", href: "/admin/dashboard", icon: <Icon path="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" /> },
  { key: "contacts", label: "Contacts", href: "/admin/contacts", icon: <Icon path="M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6" /> },
  { key: "puppies", label: "Puppies", href: "/admin/puppies", icon: <Icon path="M12 21c4-3 7-6 7-10a5 5 0 00-9.5-2A5 5 0 005 11c0 4 3 7 7 10z" /> },
  { key: "sales", label: "Sales & Payments", href: "/admin/sales", icon: <Icon path="M12 2v20M17 7a4 4 0 00-4-3H10a3 3 0 000 6h4a3 3 0 010 6h-3a4 4 0 01-4-3" /> },
  { key: "affiliates", label: "Affiliates", href: "/admin/affiliates", icon: <Icon path="M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" /> },
  { key: "commissions", label: "Commissions", href: "/admin/commissions", icon: <Icon path="M12 1v22M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6" /> },
  { key: "payouts", label: "Payouts", href: "/admin/payouts", icon: <Icon path="M2 7h20v12a2 2 0 01-2 2H4a2 2 0 01-2-2V7zM2 7l2-4h16l2 4M12 12v4" /> },
  { key: "breeders", label: "Breeders", href: "/admin/breeders", icon: <Icon path="M8 12a3 3 0 100-6 3 3 0 000 6zM16 12a3 3 0 100-6 3 3 0 000 6zM2 20c0-3 3-5 6-5s6 2 6 5M10 20c0-3 3-5 6-5s6 2 6 5" /> },
  { key: "breeds", label: "Breeds", href: "/admin/breeds", icon: <Icon path="M12 21c4-3 7-6 7-10a5 5 0 00-9.5-2A5 5 0 005 11c0 4 3 7 7 10zM9 8h.01M15 8h.01" /> },
  { key: "messages", label: "Messages", href: "/admin/messages", icon: <Icon path="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2v10z" /> },
  { key: "notifications", label: "Notifications", href: "/admin/notifications", icon: <Icon path="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0" /> },
  { key: "assistant", label: "AI Assistant", href: "/admin/assistant", icon: <Icon path="M12 3.5c-5.2 0-9.25 3.5-9.25 7.8 0 2.4 1.25 4.5 3.25 5.9l-.85 3.3 3.75-1.95c1 .3 2 .45 3.1.45 5.2 0 9.25-3.5 9.25-7.7S17.2 3.5 12 3.5zM8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" /> },
  { key: "tasks", label: "Tasks", href: "/admin/tasks", icon: <Icon path="M9 11l3 3L22 4M3 12v7a2 2 0 002 2h14a2 2 0 002-2v-7" /> },
  { key: "pypl", label: "Pick Your Puppy Live", href: "/admin", icon: <Icon path="M12 8a4 4 0 010 8M8.5 5.5a8 8 0 000 13M15.5 5.5a8 8 0 010 13M12 12h.01" /> },
  { key: "invite", label: "Invite to Showcase", href: "/admin/invite", icon: <Icon path="M3 7l9 6 9-6M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1z" /> },
  { key: "guide", label: "Operations Guide", href: "/admin/guide", icon: <Icon path="M4 4.5A1.5 1.5 0 015.5 3H20v15H5.5A1.5 1.5 0 004 19.5v-15zM4 19.5A1.5 1.5 0 005.5 21H20M8 7h8M8 11h6" /> },
  { key: "reports", label: "Reports", href: null, icon: <Icon path="M4 20V10M12 20V4M20 20v-7" /> },
  { key: "analytics", label: "Analytics", href: "/admin/analytics", icon: <Icon path="M4 19h16M7 19V9M12 19V5M17 19v-7" /> },
  { key: "website", label: "Website", href: "/admin/website", icon: <Icon path="M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3a14 14 0 010 18 14 14 0 010-18z" /> },
  { key: "media_manager", label: "Banner & Media Manager", href: "/admin/media", icon: <Icon path="M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1zM3 16l5-5 4 4 3-3 6 6" /> },
  { key: "settings", label: "Settings", href: "/admin/settings", icon: <Icon path="M10.3 3h3.4l.6 2.5 2.3-1.2 2.1 2.1-1.2 2.3L20 9.3v3.4l-2.5.6 1.2 2.3-2.1 2.1-2.3-1.2-.6 2.5h-3.4l-.6-2.5-2.3 1.2-2.1-2.1 1.2-2.3L4 12.7V9.3l2.5-.6-1.2-2.3 2.1-2.1 2.3 1.2z" /> },
];

interface AdminSidebarProps {
  active: AdminNavKey;
  unreadMessageCount?: number;
  userEmail?: string | null;
  children: React.ReactNode;
}

/**
 * Persistent left navigation shell, matching the approved Puppy OS
 * mockup. Wraps every /admin page. Items with href=null point to
 * pages that don't exist yet - shown visibly disabled with a "Soon"
 * tag rather than linking anywhere or pretending to work.
 */
export default function AdminSidebar({ active, unreadMessageCount = 0, userEmail, children }: AdminSidebarProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  // Fetched here rather than passed by every admin page; 0 until it loads,
  // and on any error (e.g. before migration 049).
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    getUnreadNotificationCount()
      .then((n) => {
        if (!cancelled) setUnreadNotificationCount(n);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [active]);

  return (
    <div className="adminshell">
      <button
        type="button"
        className="adminshell-mobile-toggle"
        onClick={() => setMobileOpen(true)}
        aria-label="Open menu"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="22" height="22">
          <path d="M3 6h18M3 12h18M3 18h18" strokeLinecap="round" />
        </svg>
      </button>

      {mobileOpen && (
        <div className="adminshell-mobile-backdrop" onClick={() => setMobileOpen(false)} />
      )}

      <aside className={`adminshell-sidebar${mobileOpen ? " open" : ""}`}>
        <div className="adminshell-brand">
          <div className="adminshell-brand-icon">🐾</div>
          <div>
            <div className="adminshell-brand-name">PUPPY OS</div>
            <div className="adminshell-brand-sub">Business Command Center</div>
          </div>
        </div>

        <nav className="adminshell-nav">
          {NAV_ITEMS.map((item) =>
            item.href ? (
              <Link
                key={item.key}
                href={item.href}
                className={`adminshell-navitem${active === item.key ? " active" : ""}`}
                onClick={() => setMobileOpen(false)}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.key === "messages" && unreadMessageCount > 0 && (
                  <span className="adminshell-navbadge">{unreadMessageCount}</span>
                )}
                {item.key === "notifications" && unreadNotificationCount > 0 && (
                  <span className="adminshell-navbadge">{unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}</span>
                )}
              </Link>
            ) : (
              <div key={item.key} className="adminshell-navitem disabled">
                {item.icon}
                <span>{item.label}</span>
                <span className="adminshell-soon">Soon</span>
              </div>
            )
          )}
        </nav>

        <div className="adminshell-footer">
          <div className="adminshell-user">
            <div className="adminshell-user-avatar">{(userEmail || "A")[0].toUpperCase()}</div>
            <div>
              <div className="adminshell-user-name">{userEmail || "Admin"}</div>
              <div className="adminshell-user-role">Administrator</div>
            </div>
          </div>
          <SignOutButton />
        </div>
      </aside>

      <main className="adminshell-main">
        <div className="adminshell-topbar">
          <AdminRefreshButton />
        </div>
        {children}
      </main>
    </div>
  );
}
