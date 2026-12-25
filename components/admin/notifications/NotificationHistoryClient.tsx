"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { markAllNotificationsRead, markNotificationRead } from "../../../app/admin/notifications/actions";
import type { OwnerNotificationRow } from "../../../lib/ownerNotificationHistory";
import { EVENT_TYPE_LABEL, emailStatusLabel, pushStatusLabel } from "../../../lib/adminNotifications";
import type { NotificationEventType } from "../../../lib/pushTypes";
import { formatRelativeTime } from "../../../lib/formatRelative";

/**
 * Notification history list, in the existing admin card styles. Unread
 * entries carry a dot and a tinted border; opening one marks it read.
 */
export default function NotificationHistoryClient({ items }: { items: OwnerNotificationRow[] }) {
  const router = useRouter();
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [allRead, setAllRead] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [busy, setBusy] = useState(false);

  const isUnread = (n: OwnerNotificationRow) => !n.read_at && !allRead && !readIds.has(n.id);
  const unreadCount = items.filter(isUnread).length;
  const shown = unreadOnly ? items.filter(isUnread) : items;

  function markRead(id: string) {
    setReadIds((prev) => new Set(prev).add(id));
    markNotificationRead(id).catch(() => {});
  }

  async function handleMarkAll() {
    setBusy(true);
    const r = await markAllNotificationsRead();
    setBusy(false);
    if (r.success) {
      setAllRead(true);
      router.refresh();
    }
  }

  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 16 }}>
        <span className="contacts-subtitle" style={{ margin: 0 }}>
          {unreadCount} unread
        </span>
        <label className="settings-checkbox-row" style={{ margin: 0 }}>
          <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
          Unread only
        </label>
        <button type="button" className="admin-btn" onClick={handleMarkAll} disabled={busy || unreadCount === 0} style={{ marginLeft: "auto" }}>
          {busy ? "Marking..." : "Mark all as read"}
        </button>
      </div>

      {shown.length === 0 ? (
        <div className="contacts-empty">{unreadOnly ? "No unread notifications." : "No notifications yet."}</div>
      ) : (
        shown.map((n) => {
          const unread = isUnread(n);
          const email = emailStatusLabel(n.email_status);
          const label = EVENT_TYPE_LABEL[n.event_type as NotificationEventType] || n.event_type;
          const detail = n.detail || {};
          return (
            <div
              key={n.id}
              id={`n-${n.id}`}
              className="profile-card"
              style={unread ? { borderColor: "#1b7bff", boxShadow: "inset 3px 0 0 #1b7bff" } : undefined}
            >
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 6 }}>
                {unread && <span aria-label="Unread" style={{ width: 8, height: 8, borderRadius: 4, background: "#1b7bff", display: "inline-block" }} />}
                <strong>{n.title}</strong>
                <span className="contacts-badge">{label}</span>
                <span className="profile-timeline-time" title={new Date(n.created_at).toLocaleString()} style={{ marginLeft: "auto" }}>
                  {formatRelativeTime(n.created_at)}
                </span>
              </div>

              <p style={{ margin: "0 0 8px", whiteSpace: "pre-line" }}>{n.body}</p>

              {n.event_type === "sms_reply" && (
                <div style={{ margin: "0 0 8px" }}>
                  {!n.contact_id && detail.last4 && <p style={{ margin: "0 0 4px" }}>Number ending {detail.last4}</p>}
                  {detail.text && (
                    <blockquote style={{ margin: "0 0 6px", padding: "6px 10px", borderLeft: "3px solid #d1d5db", whiteSpace: "pre-line" }}>
                      {detail.text}
                    </blockquote>
                  )}
                  {n.contact_id && <p style={{ margin: "0 0 4px", color: "#6b7280" }}>The message is on the contact&apos;s Timeline.</p>}
                </div>
              )}

              <p className="profile-timeline-time" style={{ margin: "0 0 10px" }}>
                {pushStatusLabel(n.push_status, n.push_sent)}
                {email ? ` · ${email}` : ""}
              </p>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {!n.url.startsWith("/admin/notifications") && (
                  <Link href={n.url} className="admin-btn admin-btn--primary" onClick={() => markRead(n.id)}>
                    {n.contact_id ? "Open contact" : "Open"}
                  </Link>
                )}
                {detail.roezanUrl && (
                  <a href={detail.roezanUrl} target="_blank" rel="noopener noreferrer" className="admin-btn" onClick={() => markRead(n.id)}>
                    Open in Roezan
                  </a>
                )}
                {unread && (
                  <button type="button" className="admin-btn" onClick={() => markRead(n.id)}>
                    Mark as read
                  </button>
                )}
              </div>
            </div>
          );
        })
      )}
    </>
  );
}
