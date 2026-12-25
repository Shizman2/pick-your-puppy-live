import type { LeadSourceItem } from "./leadSourceData";
import type { KeywordActivity } from "./keywordActivity";
import type { ActivityRow } from "./activityTypes";
import type { PuppyFinderProposalRow } from "./puppyFinderTypes";
import type { ContactAttributionHistoryItem } from "./affiliateAttribution";

export type ContactStatus =
  | "new"
  | "contacted"
  | "interested"
  | "follow_up"
  | "reserved"
  | "customer"
  | "closed";

export type InterestLevel = "low" | "medium" | "high";

export type InquiryType = "puppy_interest" | "puppy_finder" | "pypl" | "general" | "puppy_reservation";

export interface ContactRow {
  id: string;
  first_name: string;
  last_name: string | null;
  display_name: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  address: string | null;
  zip: string | null;
  source: string | null;
  status: ContactStatus;
  closed_reason: string | null;
  interest_level: InterestLevel | null;
  lead_score: number;
  last_activity_at: string | null;
  next_follow_up_at: string | null;
  needs_duplicate_review: boolean;
  is_archived: boolean;
  /** Set when a staff member deletes this contact's thread from Message Center (see deleteMessageThreadsFor in app/admin/messages/actions.ts) - lets getMessageCenterData (lib/messageCenter.ts) tell "old, already-dismissed inquiries" apart from "a genuinely new inquiry since the clear", without ever deleting the inquiries themselves. */
  messages_cleared_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * One badge shown on the Contacts list - can represent either a
 * distinct inquiry type the contact has submitted (e.g. "Puppy
 * Finder", "PYPL Registered") or a still-active specific interest
 * (a named puppy, a breed). Every past inquiry/interest contributes a
 * badge - a new inquiry adds to this list, it never replaces or hides
 * an older one.
 */
export interface ContactBadge {
  key: string;
  label: string;
  icon: string;
  kind: "inquiry_type" | "interest";
}

/**
 * The shaped-for-the-list-page view of a contact, built server-side by
 * combining the contacts row with its inquiries/interests/messages.
 * This is what actually gets sent down to the client component.
 */
export interface ContactListItem extends ContactRow {
  badges: ContactBadge[];
  breeds: string[];
  inquiryTypes: InquiryType[];
  /** Shared unread definition (lib/unread.ts) - always false when archived. */
  hasUnread: boolean;
  /** PUPPY keyword texts (roezan_keyword_events), or null if they never texted it. */
  keywordActivity: KeywordActivity | null;
}

export interface TimelineEventRow {
  id: string;
  contact_id: string;
  event_type: string;
  description: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
}

export interface NoteRow {
  id: string;
  contact_id: string;
  created_by: string | null;
  body: string;
  created_at: string;
}

/**
 * The Contact Profile page's shaped view: the contact row plus badges
 * and everything Phase 1A's profile actually shows (timeline, notes,
 * unread count for the Messages placeholder). Deliberately does NOT
 * include the message thread itself - that's the Message Center's
 * job, not the profile's. See lib/contactProfile.ts.
 */

/** One of the contact's own past Puppy Finder inquiries, shaped for the "link this proposal to a request" picker. */
export interface PuppyFinderInquiryOption {
  id: string;
  breed: string | null;
  created_at: string;
}

export interface ContactProfileData {
  contact: ContactRow;
  badges: ContactBadge[];
  timelineEvents: TimelineEventRow[];
  notes: NoteRow[];
  activities: ActivityRow[];
  /** Shared unread definition (lib/unread.ts) - always false when archived. */
  hasUnread: boolean;
  puppyFinderProposals: PuppyFinderProposalRow[];
  puppyFinderInquiries: PuppyFinderInquiryOption[];
  affiliateAttribution: ContactAttributionHistoryItem[];
  /** Where their form submissions came from (lib/leadSourceData.ts); empty when unknown. */
  leadSources: LeadSourceItem[];
}
