export interface PushSubscriptionRow {
  id: string;
  admin_user_id: string;
  endpoint: string;
  p256dh: string;
  auth_key: string;
  device_label: string | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

export interface AdminNotificationPreferencesRow {
  admin_user_id: string;
  notify_reservation_requests: boolean;
  notify_puppy_finder_requests: boolean;
  notify_contact_messages: boolean;
  notify_puppy_inquiries: boolean;
  notify_puppy_finder_selections: boolean;
  /** Controls ONLY the new-unique-GHL-funnel-visitor push (see app/api/analytics/landing-track/route.ts) - independent of every other preference here. */
  notify_funnel_visitors: boolean;
  /**
   * Added by supabase/049_owner_notifications.sql - absent until it is
   * applied, so treat undefined as the default (on; backup email off).
   */
  notify_webinar_registrations?: boolean;
  notify_keyword_leads?: boolean;
  notify_sms_replies?: boolean;
  email_backup_enabled?: boolean;
  created_at: string;
  updated_at: string;
}

export type NotificationEventType =
  | "reservation_request"
  | "puppy_finder_request"
  | "contact_message"
  | "puppy_inquiry"
  | "puppy_finder_selection"
  | "funnel_visitor"
  | "webinar_registration"
  | "keyword_lead"
  | "sms_reply";

/** The preference switch for each event type (a missing column counts as on - see adminWantsEvent). */
export const NOTIFICATION_PREFERENCE_KEY: Record<
  NotificationEventType,
  | keyof Pick<
    AdminNotificationPreferencesRow,
    | "notify_reservation_requests"
    | "notify_puppy_finder_requests"
    | "notify_contact_messages"
    | "notify_puppy_inquiries"
    | "notify_puppy_finder_selections"
    | "notify_funnel_visitors"
    | "notify_webinar_registrations"
    | "notify_keyword_leads"
    | "notify_sms_replies"
  >
> = {
  reservation_request: "notify_reservation_requests",
  puppy_finder_request: "notify_puppy_finder_requests",
  contact_message: "notify_contact_messages",
  puppy_inquiry: "notify_puppy_inquiries",
  puppy_finder_selection: "notify_puppy_finder_selections",
  funnel_visitor: "notify_funnel_visitors",
  webinar_registration: "notify_webinar_registrations",
  keyword_lead: "notify_keyword_leads",
  sms_reply: "notify_sms_replies",
};

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag?: string;
}
